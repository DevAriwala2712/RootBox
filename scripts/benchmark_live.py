"""Measure a batch on a live Rootbox environment and save per-file observations."""

import argparse
import json
import re
import time
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timezone
from pathlib import Path
from uuid import uuid4

from check_live_pipeline import api_client, http, require_s3


def get_with_retry(api, path, failures, deadline):
    for attempt in range(3):
        if time.monotonic() >= deadline:
            return None
        try:
            return api(path)
        except RuntimeError as error:
            transient = re.search(r"returned HTTP (429|502|503|504)\.$", str(error))
            if not transient and not str(error).endswith("could not connect or timed out."):
                raise
            failures.append({"path": path, "kind": transient[1] if transient else "transport"})
            if attempt < 2:
                time.sleep(max(0, min(0.5 * (2 ** attempt), deadline - time.monotonic())))
    return None


def benchmark(args):
    api = api_client(args.api.rstrip("/"))
    corpus = sorted(path for path in args.corpus.iterdir() if path.is_file())
    if not 1 <= len(corpus) <= 300:
        raise RuntimeError("The corpus directory must contain between 1 and 300 files.")
    files = [{"name": path.name, "size": path.stat().st_size} for path in corpus]
    if any(not 1 <= item["size"] <= 100_000_000 for item in files):
        raise RuntimeError("Each input file must be between one byte and 100 MB.")
    if args.output.exists():
        raise RuntimeError("Choose a new output file for this run.")
    run = {
        "runId": uuid4().hex, "condition": args.condition, "clients": args.clients,
        "startedAt": datetime.now(timezone.utc).isoformat(), "files": [], "metrics": [], "readFailures": [],
    }
    start = time.monotonic()
    batch = api("/v1/uploads", {"files": files}, "POST")
    run["sessionSeconds"] = time.monotonic() - start
    if len(batch.get("uploads", [])) != len(files):
        raise RuntimeError("The API did not accept the entire corpus.")
    for item in batch["uploads"]:
        require_s3(item["url"])

    def send(item):
        file = item["file"]
        path = corpus[item["index"]]
        began = time.monotonic()
        result = {"id": file["id"], "name": path.name, "size": files[item["index"]]["size"]}
        try:
            headers = {**item["headers"], "Content-Length": str(result["size"])}
            with path.open("rb") as source:
                http("PUT", item["url"], "AWS S3 upload", source, headers, 180)
            result["transferSeconds"] = time.monotonic() - began
            confirm = time.monotonic()
            api(f"/v1/uploads/{file['id']}/complete", method="POST")
            result["confirmationSeconds"] = time.monotonic() - confirm
            result["status"] = "uploaded"
        except (RuntimeError, OSError) as error:
            result.update(status="upload_failed", error=str(error))
        return result

    with ThreadPoolExecutor(max_workers=args.clients) as pool:
        pending = [pool.submit(send, item) for item in batch["uploads"]]
        deadline = start + args.timeout
        outstanding = {}
        while pending or outstanding:
            ready = [future for future in pending if future.done()]
            for future in ready:
                pending.remove(future)
                result = future.result()
                run["files"].append(result)
                if result["status"] == "uploaded":
                    outstanding[result["id"]] = result
            sample = get_with_retry(api, "/v1/pipeline/metrics", run["readFailures"], deadline)
            if sample is not None:
                run["metrics"].append(sample)
            # Bounded read concurrency keeps observations from flooding the API.
            for file_id in list(outstanding)[:30]:
                row = get_with_retry(api, f"/v1/files/{file_id}", run["readFailures"], deadline)
                if row is not None and row["status"] in {"done", "failed"}:
                    result = outstanding.pop(file_id)
                    for field in ("status", "queuedAt", "startedAt", "processedAt", "attempts"):
                        result[field] = row.get(field)
            if time.monotonic() >= deadline:
                for future in pending:
                    future.cancel()
                break
            if pending or outstanding:
                time.sleep(2)
        for future in pending:
            if not future.cancelled():
                result = future.result()
                result["status"] = "upload_finished_after_deadline"
                run["files"].append(result)
    run["elapsedSeconds"] = time.monotonic() - start
    with args.output.open("x") as output:
        json.dump(run, output, indent=2)
    complete = len(run["files"]) == len(files) and all(file["status"] == "done" for file in run["files"])
    summary = {result["status"]: 0 for result in run["files"]}
    for result in run["files"]:
        summary[result["status"]] += 1
    print(f"Saved {len(run['files'])} file observations to {args.output}. {summary}")
    return complete


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--api", required=True)
    parser.add_argument("--corpus", type=Path, required=True)
    parser.add_argument("--condition", choices=["fixed", "autoscale"], required=True)
    parser.add_argument("--clients", type=int, default=8)
    parser.add_argument("--timeout", type=int, default=1800)
    parser.add_argument("--output", type=Path, required=True)
    args = parser.parse_args()
    if not 1 <= args.clients <= 16 or args.timeout <= 0:
        parser.error("--clients must be 1–16 and --timeout must be positive")
    try:
        finished = benchmark(args)
    except (RuntimeError, OSError) as error:
        parser.exit(1, f"{error}\n")
    if not finished:
        parser.exit(2, "Some files did not finish successfully. Inspect the output.\n")


if __name__ == "__main__":
    main()
