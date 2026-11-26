"""Upload a synthetic file and verify the result using the connected Rootbox API."""

import argparse
import json
import os
import time
from urllib.error import HTTPError, URLError
from urllib.parse import urlsplit
from urllib.request import HTTPRedirectHandler, Request, build_opener
from uuid import uuid4


class NoRedirects(HTTPRedirectHandler):
    def redirect_request(self, _req, _fp, _code, _msg, _headers, _newurl):
        return None


client = build_opener(NoRedirects)


def http(method, url, label, data=None, headers=None, default_timeout=20):
    request = Request(url, data=data, method=method, headers=headers or {})
    try:
        with client.open(request, timeout=default_timeout) as response:
            return response.read()
    except HTTPError as exc:
        raise RuntimeError(f"{label} returned HTTP {exc.code}.") from None
    except (URLError, TimeoutError, OSError):
        raise RuntimeError(f"{label} could not connect or timed out.") from None


def api_client(base):
    api_url = urlsplit(base)
    local = api_url.hostname in {"localhost", "127.0.0.1", "::1"}
    if api_url.scheme != "https" and not (local and api_url.scheme == "http"):
        raise RuntimeError("Use HTTPS for remote Rootbox API connections.")
    token = os.getenv("ROOTBOX_SMOKE_TOKEN") or (os.getenv("ROOTBOX_DEV_TOKEN") if local else None)
    if not token:
        raise RuntimeError("Set ROOTBOX_SMOKE_TOKEN in the environment.")
    headers = {"Authorization": f"Bearer {token}", "Content-Type": "application/json"}

    def api(path, body=None, method="GET"):
        data = json.dumps(body).encode() if body is not None else None
        return json.loads(http(method, base + path, f"Rootbox {path}", data, headers))

    return api


def require_s3(url):
    target = urlsplit(url)
    host = target.hostname or ""
    parts = host.split(".")
    aws_domain = parts[-2:] == ["amazonaws", "com"] or parts[-3:] == ["amazonaws", "com", "cn"]
    service = any(part == "s3" or part.startswith("s3-") for part in parts)
    if target.scheme != "https" or not aws_domain or not service or target.username or target.password:
        raise RuntimeError("The upload URL does not point to an AWS S3 HTTPS endpoint.")



def check(base, timeout):
    api = api_client(base)
    marker = uuid4().hex
    name = f"rootbox-smoke-{marker}.txt"
    text = f"Invoice for Rootbox connection verification. Run marker: {marker}."
    payload = text.encode("utf-8")
    session = api("/v1/uploads", {"files": [{"name": name, "size": len(payload)}]}, "POST")
    if len(session.get("uploads", [])) != 1:
        raise RuntimeError("Rootbox did not create an upload session.")
    item = session["uploads"][0]
    require_s3(item["url"])

    file_id = item["file"]["id"]
    print(f"Upload session created for {name} ({file_id}).", flush=True)
    http("PUT", item["url"], "AWS S3 upload", payload, item["headers"], default_timeout=40)
    api(f"/v1/uploads/{file_id}/complete", method="POST")
    print("AWS S3 accepted the upload and Rootbox verified the stored object.", flush=True)
    deadline = time.monotonic() + timeout
    last_status = "unknown"
    while time.monotonic() < deadline:
        row = api(f"/v1/files/{file_id}")
        last_status = row.get("status", "unknown")
        if last_status == "failed":
            raise RuntimeError(f"Worker reported failure for file {file_id}. Check the file details and worker logs.")
        if last_status == "done":
            if row.get("text") != text or "finance" not in row.get("tags", []):
                raise RuntimeError("Processing completed with unexpected extracted content or tags.")
            print("The worker processed the upload and the API returned its saved text and finance tag.")
            return
        time.sleep(2)
    raise RuntimeError(f"Processing timed out. Last status was {last_status}. Check S3 notification delivery and worker logs.")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--api", required=True, help="Rootbox API origin")
    parser.add_argument("--timeout", type=int, default=120, help="Worker wait in seconds")
    args = parser.parse_args()
    if args.timeout <= 0:
        parser.error("--timeout must be positive")
    try:
        check(args.api.rstrip("/"), args.timeout)
    except RuntimeError as exc:
        parser.exit(1, f"{exc}\n")


if __name__ == "__main__":
    main()
