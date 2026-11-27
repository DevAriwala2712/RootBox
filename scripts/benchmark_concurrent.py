"""Measure simultaneous Rootbox clients, each uploading and tracking its own file."""

import argparse
import base64
from collections import Counter
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timezone
from hashlib import sha256
from http.client import HTTPException
import json
import math
import os
from pathlib import Path
import re
from threading import Barrier, BrokenBarrierError
import time
from urllib.parse import urlsplit
from uuid import UUID, uuid4

from check_live_pipeline import http, require_s3


FILE_STATUSES = {"uploading", "queued", "processing", "done", "failed"}
TIMESTAMPS = ("createdAt", "uploadedAt", "queuedAt", "startedAt", "processedAt")


class DeadlineExceeded(Exception):
    pass


class InvalidResponse(Exception):
    pass


def api_origin(value):
    origin = value.rstrip("/")
    try:
        parsed = urlsplit(origin)
        local = parsed.hostname in {"localhost", "127.0.0.1", "::1"}
        port = parsed.port
    except ValueError:
        local, parsed, port = False, None, None
    if (
        parsed is None or not parsed.hostname or parsed.path or parsed.username is not None
        or parsed.password is not None or port == 0 or any(char.isspace() for char in value)
        or "?" in value or "#" in value
        or not (parsed.scheme == "https" or (local and parsed.scheme == "http"))
    ):
        raise RuntimeError("Use an HTTPS Rootbox API origin, or an HTTP loopback origin.")
    return origin, local


def token_subject(token):
    if not re.fullmatch(r"[A-Za-z0-9_-]+(?:\.[A-Za-z0-9_-]+){2}", token):
        raise RuntimeError("The tokens file must contain Cognito access tokens, one per line.")
    payload = token.split(".")[1]
    try:
        claims = json.loads(base64.urlsafe_b64decode(payload + "=" * (-len(payload) % 4)))
        issuer, subject = claims["iss"], claims["sub"]
        if (
            claims["token_use"] == "access" and isinstance(issuer, str)
            and issuer.startswith("https://") and isinstance(subject, str) and subject
        ):
            return issuer, subject
    except (ValueError, KeyError, TypeError):
        pass
    raise RuntimeError("The tokens file must contain Cognito access tokens, one per line.")


def credentials(args, local):
    if args.tokens_file is not None:
        try:
            tokens = [token.strip() for token in args.tokens_file.read_text().splitlines() if token.strip()]
        except (OSError, UnicodeError):
            raise RuntimeError("Could not read the tokens file.") from None
        if len(tokens) != args.clients:
            raise RuntimeError("Provide exactly one access token per client in the tokens file.")
        # Rootbox validates signatures and access-token claims on each real request.
        subjects = {token_subject(token) for token in tokens}
        if len(subjects) != args.clients:
            raise RuntimeError("Each client needs a distinct access-token issuer and subject pair.")
        return tokens, "distinct_cognito_subjects", len(subjects)

    token = os.getenv("ROOTBOX_SMOKE_TOKEN") or (os.getenv("ROOTBOX_DEV_TOKEN") if local else None)
    if not token or not re.fullmatch(r"[!-~]+", token):
        raise RuntimeError("Set ROOTBOX_SMOKE_TOKEN, or ROOTBOX_DEV_TOKEN for a loopback API.")
    return [token] * args.clients, "shared_token", 1


def read_corpus(directory, clients):
    paths = sorted(path for path in directory.iterdir() if path.is_file())
    if len(paths) != clients:
        raise RuntimeError("The corpus must contain exactly one file per client.")
    files = []
    fingerprint = sha256()
    for path in paths:
        with path.open("rb") as source:
            size = os.fstat(source.fileno()).st_size
            if not 1 <= size <= 100_000_000:
                raise RuntimeError("Each input file must be between one byte and 100 MB.")
            content_hash = sha256()
            for block in iter(lambda: source.read(1024 * 1024), b""):
                content_hash.update(block)
        files.append((path, size))
        fingerprint.update(json.dumps([path.name, size, content_hash.hexdigest()]).encode() + b"\n")
    return files, fingerprint.hexdigest()


def response_status(row, file_id):
    status = row["status"]
    if row["id"] != file_id or status not in FILE_STATUSES:
        raise InvalidResponse
    return status


def recorded_timestamp(value):
    if isinstance(value, str):
        try:
            stamp = datetime.fromisoformat(value)
            if stamp.tzinfo is not None:
                return stamp.isoformat()
        except ValueError:
            pass
    return None


def run_client(number, path, size, token, origin, start, args):
    result = {"client": number, "name": path.name, "size": size, "timings": {}, "statusChecks": 0}
    deadline = start + args.timeout
    headers = {"Authorization": f"Bearer {token}", "Content-Type": "application/json"}
    stage = "session"

    def remaining():
        seconds = deadline - time.monotonic()
        if seconds <= 0:
            raise DeadlineExceeded
        return seconds

    def request(method, url, label, data=None, request_headers=None):
        response = http(method, url, label, data, request_headers, min(args.request_timeout, remaining()))
        remaining()
        return response

    def api(method, route, body=None):
        data = json.dumps(body).encode() if body is not None else None
        row = json.loads(request(method, origin + route, "Rootbox API", data, headers))
        if not isinstance(row, dict):
            raise InvalidResponse
        return row

    result["startOffsetSeconds"] = time.monotonic() - start
    try:
        began = time.monotonic()
        uploads = api("POST", "/v1/uploads", {"files": [{"name": path.name, "size": size}]})["uploads"]
        if len(uploads) != 1 or uploads[0]["index"] != 0:
            raise InvalidResponse
        item = uploads[0]
        file_id = str(UUID(item["file"]["id"]))
        require_s3(item["url"])
        if item["headers"].get("Content-Type") != "application/octet-stream" or item["headers"].get("If-None-Match") != "*":
            raise InvalidResponse
        result["id"] = file_id
        result["timings"][stage] = time.monotonic() - began

        stage = "transfer"
        began = time.monotonic()
        upload_headers = {"Content-Type": "application/octet-stream", "If-None-Match": "*", "Content-Length": str(size)}
        with path.open("rb") as source:
            if os.fstat(source.fileno()).st_size != size:
                raise OSError
            request("PUT", item["url"], "AWS S3 upload", source, upload_headers)
        result["timings"][stage] = time.monotonic() - began

        stage = "confirmation"
        began = time.monotonic()
        confirmed = api("POST", f"/v1/uploads/{file_id}/complete")
        last_status = response_status(confirmed, file_id)
        if last_status == "uploading":
            raise InvalidResponse
        result["lastFileStatus"] = last_status
        result["timings"][stage] = time.monotonic() - began

        stage = "status"
        while True:
            result["statusChecks"] += 1
            row = api("GET", f"/v1/files/{file_id}")
            last_status = response_status(row, file_id)
            result["lastFileStatus"] = last_status
            for field in TIMESTAMPS:
                result[field] = recorded_timestamp(row.get(field))
            if type(row.get("attempts")) is int:
                result["attempts"] = row["attempts"]
            if type(row.get("duplicate")) is bool:
                result["duplicate"] = row["duplicate"]
            if last_status in {"done", "failed"}:
                result["status"] = last_status if last_status == "done" else "worker_failed"
                if last_status == "failed":
                    result.update(failureStage=stage, error="worker_reported_failure")
                break
            time.sleep(min(args.poll_interval, remaining()))
    except DeadlineExceeded:
        result.update(status="deadline_exceeded", failureStage=stage, error="run_deadline")
    except RuntimeError as error:
        if time.monotonic() >= deadline:
            result.update(status="deadline_exceeded", failureStage=stage, error="run_deadline")
        else:
            # The shared HTTP helper reports the status code without the URL or body.
            match = re.fullmatch(r"(?:Rootbox API|AWS S3 upload) returned HTTP ([0-9]{3})\.", str(error))
            result.update(status="request_failed", failureStage=stage, error="http_error" if match else "request_rejected")
            if match:
                result["httpStatus"] = int(match[1])
    except (InvalidResponse, ValueError, KeyError, TypeError, AttributeError, IndexError):
        result.update(status="request_failed", failureStage=stage, error="invalid_response")
    except (HTTPException, OSError):
        result.update(status="request_failed", failureStage=stage, error="file_or_transport_error")

    result["elapsedSeconds"] = time.monotonic() - start
    return result


def latency(timings):
    values = sorted(timings)
    if not values:
        return {"samples": 0, "p50": None, "p95": None, "p99": None}
    return {
        "samples": len(values),
        **{f"p{percent}": values[math.ceil(len(values) * percent / 100) - 1] for percent in (50, 95, 99)},
    }


def elapsed_between(files, first, second):
    for item in files:
        if item.get(first) and item.get(second):
            seconds = (datetime.fromisoformat(item[second]) - datetime.fromisoformat(item[first])).total_seconds()
            if seconds >= 0:
                yield seconds


def summarize(files, elapsed):
    completed = [item for item in files if item["status"] == "done"]
    transferred = [item for item in files if "transfer" in item["timings"]]
    return {
        "statusCounts": dict(Counter(item["status"] for item in files)),
        "failureStageCounts": dict(Counter(item["failureStage"] for item in files if "failureStage" in item)),
        "httpStatusCounts": dict(Counter(str(item["httpStatus"]) for item in files if "httpStatus" in item)),
        "transferred": len(transferred),
        "confirmed": sum("confirmation" in item["timings"] for item in files),
        "completed": len(completed),
        "duplicates": sum(item.get("duplicate") is True for item in completed),
        "transferredBytes": sum(item["size"] for item in transferred),
        "processedBytes": sum(item["size"] for item in completed),
        "completionThroughputFilesPerSecond": len(completed) / elapsed if elapsed else 0,
        "latencySeconds": {
            **{
                stage: latency(item["timings"][stage] for item in files if stage in item["timings"])
                for stage in ("session", "transfer", "confirmation")
            },
            "startOffset": latency(item["startOffsetSeconds"] for item in files),
            "queueWait": latency(elapsed_between(files, "queuedAt", "startedAt")),
            "workerProcessing": latency(elapsed_between(files, "startedAt", "processedAt")),
            "endToEnd": latency(item["elapsedSeconds"] for item in completed),
        },
    }


def benchmark(args):
    origin, local = api_origin(args.api)
    tokens, mode, subjects = credentials(args, local)
    files, fingerprint = read_corpus(args.corpus, args.clients)
    clocks = {}

    def release_clients():
        clocks["start"] = time.monotonic()
        clocks["startedAt"] = datetime.now(timezone.utc).isoformat()

    gate = Barrier(args.clients, action=release_clients, timeout=30)

    def send(number, path, size, token):
        gate.wait()
        return run_client(number, path, size, token, origin, clocks["start"], args)

    with args.output.open("x") as output:
        try:
            with ThreadPoolExecutor(max_workers=args.clients) as pool:
                try:
                    jobs = [
                        pool.submit(send, number, path, size, token)
                        for number, ((path, size), token) in enumerate(zip(files, tokens), 1)
                    ]
                except RuntimeError:
                    gate.abort()
                    raise
                observations = [job.result() for job in jobs]
        except (BrokenBarrierError, RuntimeError):
            raise RuntimeError("Could not start or finish the concurrent client pool.") from None
        elapsed = time.monotonic() - clocks["start"]
        summary = summarize(observations, elapsed)
        report = {
            "runId": uuid4().hex,
            "condition": args.condition,
            "clients": args.clients,
            "credentialMode": mode,
            "distinctCredentialSubjects": subjects,
            "startedAt": clocks["startedAt"],
            "elapsedSeconds": elapsed,
            "timeoutSeconds": args.timeout,
            "requestTimeoutSeconds": args.request_timeout,
            "pollIntervalSeconds": args.poll_interval,
            "corpusSha256": fingerprint,
            "corpusBytes": sum(size for _, size in files),
            "summary": summary,
            "files": observations,
        }
        json.dump(report, output, indent=2)
        output.write("\n")
    print(f"Saved {summary['completed']}/{args.clients} successful client observations to {args.output} ({mode}).")
    return summary["completed"] == args.clients


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--api", required=True, help="Rootbox API origin")
    parser.add_argument("--corpus", type=Path, required=True, help="Directory with exactly one file per client")
    parser.add_argument("--clients", type=int, default=300, help="Number of simultaneous clients (1–300)")
    parser.add_argument("--condition", choices=["fixed", "autoscale"], required=True, help="Label for the deployed worker condition")
    parser.add_argument("--output", type=Path, required=True, help="New JSON report path")
    parser.add_argument("--timeout", type=float, default=1800, help="Common deadline in seconds from client release")
    parser.add_argument("--request-timeout", type=float, default=30, help="Maximum socket timeout in seconds")
    parser.add_argument("--poll-interval", type=float, default=2, help="Seconds between a client's status checks")
    identity = parser.add_mutually_exclusive_group(required=True)
    identity.add_argument("--tokens-file", type=Path, help="One Cognito access token per line, with a distinct subject per client")
    identity.add_argument("--shared-token", action="store_true", help="Use one token from the environment for every client")
    args = parser.parse_args()
    if not 1 <= args.clients <= 300:
        parser.error("--clients must be between 1 and 300")
    if not all(math.isfinite(value) and value > 0 for value in (args.timeout, args.request_timeout, args.poll_interval)):
        parser.error("All time limits and the poll interval must be positive and finite.")
    try:
        finished = benchmark(args)
    except FileExistsError:
        parser.exit(1, "Choose a new output file for this run.\n")
    except OSError:
        parser.exit(1, "Could not read the corpus or write the report.\n")
    except RuntimeError as error:
        parser.exit(1, f"{error}\n")
    if not finished:
        parser.exit(2, "Some clients did not finish successfully. Inspect the JSON report.\n")


if __name__ == "__main__":
    main()
