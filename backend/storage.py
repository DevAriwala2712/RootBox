from contextlib import closing
from hashlib import sha256
from pathlib import Path
from tempfile import TemporaryDirectory

from botocore.exceptions import ClientError


class ObjectStore:
    def __init__(self, client, bucket):
        self.client = client
        self.bucket = bucket

    def sign(self, key, size):
        url = self.client.generate_presigned_url(
            "put_object",
            Params={
                "Bucket": self.bucket, "Key": key, "ContentLength": size,
                "ContentType": "application/octet-stream", "IfNoneMatch": "*",
            },
            ExpiresIn=300,
        )
        return {
            "url": url,
            "headers": {"Content-Type": "application/octet-stream", "If-None-Match": "*"},
        }

    def head(self, key):
        try:
            info = self.client.head_object(Bucket=self.bucket, Key=key)
        except ClientError as exc:
            if exc.response["Error"]["Code"] in {"404", "NoSuchKey", "NotFound"}:
                return None
            raise
        return info

    def matches(self, key, size):
        info = self.head(key)
        return info is not None and info["ContentLength"] == size

    def download(self, key, etag, size, destination):
        result = self.client.get_object(Bucket=self.bucket, Key=key, IfMatch=etag)
        written = 0
        digest = sha256()
        with closing(result["Body"]) as stream, destination.open("wb") as target:
            for chunk in stream.iter_chunks(chunk_size=256 * 1024):
                written += len(chunk)
                if written > size:
                    raise OSError("Object exceeded its verified size.")
                target.write(chunk)
                digest.update(chunk)
        if written != size:
            raise OSError("Object download did not match its verified size.")
        return digest.hexdigest()

    def remove_duplicate(self, row):
        canonical = self.head(row["canonical_key"])
        if canonical is None or canonical["ContentLength"] != row["size"]:
            return False
        etag = canonical["ETag"]
        if row["canonical_etag"]:
            if etag != row["canonical_etag"]:
                return False
        else:
            # Blobs recorded before the ETag migration need a byte-level check.
            with TemporaryDirectory(prefix="rootbox-canonical-") as temp:
                digest = self.download(row["canonical_key"], etag, row["size"], Path(temp) / "canonical")
            if digest != row["content_sha256"]:
                return False
        duplicate = self.head(row["object_key"])
        if duplicate is None:
            return True
        if duplicate["ETag"] != row["source_etag"]:
            return False
        try:
            self.client.delete_object(Bucket=self.bucket, Key=row["object_key"], IfMatch=row["source_etag"])
        except ClientError as exc:
            if exc.response["Error"]["Code"] in {"412", "PreconditionFailed", "ConditionalRequestConflict"}:
                return False
            raise
        return True

    def put_thumbnail(self, key, source):
        with source.open("rb") as body:
            self.client.put_object(Bucket=self.bucket, Key=key, Body=body, ContentType="image/jpeg")

    def put_archive(self, key, source):
        with source.open("rb") as body:
            self.client.put_object(Bucket=self.bucket, Key=key, Body=body, ContentType="application/zip")

    def read_text(self, key, maximum):
        result = self.client.get_object(Bucket=self.bucket, Key=key)
        with closing(result["Body"]) as stream:
            data = stream.read(maximum + 1)
        if len(data) > maximum or b"\x00" in data:
            raise ValueError("Source is not editable text.")
        return data.decode("utf-8")

    def preview_url(self, key):
        return self.client.generate_presigned_url(
            "get_object", Params={"Bucket": self.bucket, "Key": key}, ExpiresIn=120,
        )


    def download_url(self, key, name):
        from urllib.parse import quote

        disposition = "attachment; filename*=UTF-8''" + quote(name, safe="")
        return self.client.generate_presigned_url(
            "get_object",
            Params={"Bucket": self.bucket, "Key": key, "ResponseContentDisposition": disposition},
            ExpiresIn=120,
        )
