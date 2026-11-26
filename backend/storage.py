from contextlib import closing
from hashlib import sha256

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

    def put_thumbnail(self, key, source):
        with source.open("rb") as body:
            self.client.put_object(Bucket=self.bucket, Key=key, Body=body, ContentType="image/jpeg")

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
