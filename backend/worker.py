import json
import logging
import os
import signal
import subprocess
import sys
import time
from pathlib import Path
from tempfile import TemporaryDirectory
from urllib.parse import unquote_plus
from uuid import UUID, uuid4

import boto3
from botocore.config import Config
from botocore.exceptions import BotoCoreError, ClientError

from .exports import build_next_export
from .storage import ObjectStore
from .store import FileStore

logger = logging.getLogger("rootbox.worker")
MAX_EXTRACT_BYTES = 25_000_000
VISIBILITY_TIMEOUT = 180


def event_keys(body, bucket):
    event = json.loads(body)
    if event.get("rootboxRetry") == 1 and event.get("bucket") == bucket:
        file_id = UUID(event["key"].removeprefix("raw/"))
        yield f"raw/{file_id}"
        return
    if event.get("Event") == "s3:TestEvent":
        return
    for record in event["Records"]:
        if record["eventSource"] != "aws:s3" or not record["eventName"].startswith("ObjectCreated:"):
            continue
        detail = record["s3"]
        key = unquote_plus(detail["object"]["key"])
        if detail["bucket"]["name"] == bucket and key.startswith("raw/"):
            yield key


class Worker:
    def __init__(self, store, objects, sqs, queue, *, reclaim_duplicates=False):
        self.store = store
        self.objects = objects
        self.sqs = sqs
        self.queue = queue
        self.reclaim_duplicates = reclaim_duplicates
        self.id = uuid4()

    def classify(self, row, head):
        with TemporaryDirectory(prefix="rootbox-") as temp:
            source, thumb = Path(temp) / "source", Path(temp) / "thumbnail.jpg"
            digest = self.objects.download(row["object_key"], head["ETag"], row["size"], source)
            if row["size"] > MAX_EXTRACT_BYTES:
                return {
                    "type": "Other", "tags": ["general", "file"], "sha256": digest,
                    "note": "Stored with metadata only. Extraction supports files up to 25 MB.",
                }
            try:
                output = subprocess.run(
                    [sys.executable, "-m", "backend.extract", str(source), row["name"], str(thumb)],
                    capture_output=True, text=True, timeout=25, check=True,
                )
            except subprocess.TimeoutExpired:
                return {"error": "File exceeded the extraction time limit."}
            except subprocess.CalledProcessError as exc:
                logger.warning("Extractor exited with code %s", exc.returncode)
                return {"error": "The file could not be decoded within the processing limits."}
            result = json.loads(output.stdout)
            result["sha256"] = digest
            if thumb.exists():
                key = f"previews/{row['id']}/{row['attempt_id']}.jpg"
                self.objects.put_thumbnail(key, thumb)
                result["preview"] = key
            return result

    def process(self, key):
        head = self.objects.head(key)
        if head is None:
            # Expired or removed inputs cannot make progress on redelivery.
            row, busy = self.store.claim(key, -1)
            if row:
                return self.store.finish(row, {}, "The source object is no longer available.")
            return not busy
        row, busy = self.store.claim(key, head["ContentLength"])
        if row is None:
            return not busy
        try:
            result = (
                self.classify(row, head) if head["ContentLength"] == row["size"]
                else {"error": "Stored bytes did not match the declared upload size."}
            )
            if result.get("sha256"):
                result["source_etag"] = head["ETag"]
            if not self.store.finish(row, result, result.get("error")):
                return False
            logger.info("Processed file %s with status %s", row["id"], "failed" if result.get("error") else "done")
            return True
        except Exception:
            self.store.release(row)
            raise

    def reclaim_duplicate(self, pending):
        try:
            return self.objects.remove_duplicate(pending)
        except (BotoCoreError, ClientError, OSError):
            logger.warning("Could not reclaim redundant storage for file %s", pending["file_id"], exc_info=True)
            return False

    def run_once(self, wait=20):
        self.store.heartbeat(self.id)
        build_next_export(self.store, self.objects)
        self.store.dispatch_retry(lambda key: self.sqs.send_message(
            QueueUrl=self.queue,
            MessageBody=json.dumps({"rootboxRetry": 1, "bucket": self.objects.bucket, "key": key}),
        ))
        messages = self.sqs.receive_message(
            QueueUrl=self.queue, MaxNumberOfMessages=1, WaitTimeSeconds=wait,
            VisibilityTimeout=VISIBILITY_TIMEOUT,
        ).get("Messages", [])
        for message in messages:
            try:
                results = [self.process(key) for key in event_keys(message["Body"], self.objects.bucket)]
                if all(results):
                    self.sqs.delete_message(QueueUrl=self.queue, ReceiptHandle=message["ReceiptHandle"])
            except (ValueError, KeyError, TypeError):
                logger.exception("Invalid or undecodable notification. Leaving it for queue redrive.")
            except Exception:
                logger.exception("Worker attempt failed. Leaving it for redelivery.")
        if self.reclaim_duplicates:
            try:
                self.store.dispatch_duplicate_cleanup(self.reclaim_duplicate)
            except Exception:
                logger.exception("Duplicate cleanup could not finish and will retry.")
        return len(messages)


def main():
    logging.basicConfig(level=logging.INFO)
    endpoint = os.getenv("ROOTBOX_S3_ENDPOINT_URL")
    s3 = boto3.client("s3", endpoint_url=endpoint, config=Config(
        connect_timeout=5, read_timeout=10, retries={"total_max_attempts": 2},
        s3={"addressing_style": "path" if endpoint else "virtual"},
    ))
    sqs = boto3.client("sqs", endpoint_url=os.getenv("ROOTBOX_SQS_ENDPOINT_URL"))
    bucket = os.environ["ROOTBOX_BUCKET"]
    reclaim = os.getenv("ROOTBOX_RECLAIM_DUPLICATES") == "1"
    if reclaim and s3.get_bucket_versioning(Bucket=bucket).get("Status"):
        raise RuntimeError("Duplicate storage reclamation requires an unversioned bucket.")
    worker = Worker(FileStore(os.environ["ROOTBOX_DATABASE_URL"]), ObjectStore(s3, bucket),
                    sqs, os.environ["ROOTBOX_QUEUE_URL"], reclaim_duplicates=reclaim)
    stopping = False

    def stop(*_):
        nonlocal stopping
        stopping = True

    signal.signal(signal.SIGTERM, stop)
    signal.signal(signal.SIGINT, stop)
    while not stopping:
        try:
            worker.run_once()
        except Exception:
            logger.exception("Could not poll SQS")
            time.sleep(3)


if __name__ == "__main__":
    main()
