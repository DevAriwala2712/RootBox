import os
from urllib.parse import parse_qs, urlparse
from uuid import uuid4

import boto3
from botocore.config import Config
import pytest
from fastapi.testclient import TestClient
from moto import mock_aws

from backend.app import create_app
from backend.auth import StaticToken
from backend.store import FileStore, migrate
from backend.storage import ObjectStore


@pytest.fixture
def service(monkeypatch):
    monkeypatch.setenv("AWS_CONFIG_FILE", os.devnull)
    monkeypatch.setenv("AWS_SHARED_CREDENTIALS_FILE", os.devnull)
    monkeypatch.delenv("AWS_PROFILE", raising=False)
    monkeypatch.delenv("AWS_DEFAULT_PROFILE", raising=False)
    dsn = os.getenv("ROOTBOX_TEST_DATABASE_URL")
    if not dsn:
        pytest.skip("Set ROOTBOX_TEST_DATABASE_URL to an isolated PostgreSQL database")
    migrate(dsn)
    with mock_aws():
        s3 = boto3.client("s3", region_name="us-east-1", config=Config(signature_version="s3v4"))
        s3.create_bucket(Bucket="rootbox-tests")
        token = str(uuid4())
        headers = {"Authorization": f"Bearer {token}"}
        store = FileStore(dsn)
        app = create_app(store, ObjectStore(s3, "rootbox-tests"), StaticToken(token, token))
        yield TestClient(app), headers, s3, store, token


def test_upload_completion_survives_new_api_and_rejects_missing_bytes(service):
    client, headers, s3, store, token = service
    payload = {"files": [{"name": "report.txt", "size": 7}, {"name": "large.txt", "size": 100_000_001}]}
    assert client.post("/v1/uploads", json=payload).status_code == 401
    response = client.post("/v1/uploads", headers=headers, json=payload)
    assert response.status_code == 201
    result = response.json()
    assert len(result["rejected"]) == 1
    upload = result["uploads"][0]
    signed = parse_qs(urlparse(upload["url"]).query)
    assert signed["X-Amz-Expires"] == ["300"]
    assert {"content-length", "if-none-match"} <= set(signed["X-Amz-SignedHeaders"][0].split(";"))
    file = upload["file"]
    assert file["status"] == "uploading"
    endpoint = f"/v1/uploads/{file['id']}/complete"
    assert client.post(endpoint, headers=headers).status_code == 409
    key = store.get(token, file["id"])["object_key"]
    s3.put_object(Bucket="rootbox-tests", Key=key, Body=b"short")
    assert client.post(endpoint, headers=headers).status_code == 409
    s3.put_object(Bucket="rootbox-tests", Key=key, Body=b"rootbox")
    for _ in range(2):
        assert client.post(endpoint, headers=headers).json()["status"] == "queued"
    new_app = create_app(FileStore(store.dsn), ObjectStore(s3, "rootbox-tests"), StaticToken(token, token))
    assert TestClient(new_app).get("/v1/files", headers=headers).json()["files"][0]["id"] == file["id"]

    other_app = create_app(FileStore(store.dsn), ObjectStore(s3, "rootbox-tests"), StaticToken(token, "different-user"))
    other_client = TestClient(other_app)
    assert other_client.get("/v1/files", headers=headers).json()["files"] == []
    assert other_client.post(endpoint, headers=headers).status_code == 404


def test_pagination_is_stable_for_a_batch(service):
    client, headers, _, _, _ = service
    payload = {"files": [{"name": name, "size": 1} for name in ["a", "b", "c"]]}
    client.post("/v1/uploads", headers=headers, json=payload)
    first = client.get("/v1/files", headers=headers, params={"limit": 2}).json()
    second = client.get("/v1/files", headers=headers, params={"limit": 2, "cursor": first["nextCursor"]}).json()
    assert len(first["files"]) == 2
    assert len(second["files"]) == 1
    assert len({file["id"] for file in first["files"] + second["files"]}) == 3
    assert second["nextCursor"] is None
