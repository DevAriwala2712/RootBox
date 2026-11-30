import os
from types import SimpleNamespace
from uuid import uuid4

import pytest
from fastapi.testclient import TestClient

from backend.app import create_app
from backend.auth import StaticToken
from backend.store import FileStore, migrate


def test_full_text_pagination_and_deduplication_against_postgresql():
    dsn = os.getenv("ROOTBOX_TEST_DATABASE_URL")
    if not dsn:
        pytest.skip("Set ROOTBOX_TEST_DATABASE_URL to an isolated PostgreSQL database")
    migrate(dsn)
    store = FileStore(dsn)
    owner = str(uuid4())
    another = str(uuid4())

    def processed(user, name, text, digest):
        _, ((record, _),) = store.create(user, [SimpleNamespace(name=name, size=7)], lambda *_: {})
        row, busy = store.claim(record["object_key"], 7)
        assert not busy and store.finish(row, {
            "type": "Document", "text": text, "tags": ["finance"], "sha256": digest,
        })
        return record["id"]

    first = processed(owner, "a.docx", "quarterly procurement", "a" * 64)
    second = processed(owner, "b.docx", "quarterly procurement", "a" * 64)
    processed(owner, "c.docx", "quarterly operations", "b" * 64)
    sleeper = processed(owner, "sample.txt", "Intro. " * 30 + "The cat is a lovely sleeper. " + "More. " * 30, "c" * 64)
    outsider = processed(another, "outside.docx", "quarterly procurement", "a" * 64)
    api = TestClient(create_app(store, None, StaticToken(owner, owner)))
    headers = {"Authorization": f"Bearer {owner}"}
    params = {"q": "procurement", "kind": "Document", "tag": "finance", "limit": 1, "sort": "name", "direction": "asc"}
    one = api.get("/v1/library", params=params, headers=headers).json()
    two = api.get("/v1/library", params={**params, "cursor": one["nextCursor"]}, headers=headers).json()
    assert one["files"][0]["id"] == str(first)
    assert two["files"][0]["id"] == str(second)
    assert not one["files"][0]["duplicate"]
    assert two["files"][0]["duplicate"]
    assert two["nextCursor"] is None
    assert one["total"] == 4
    assert "finance" in one["tags"]
    assert api.get(f"/v1/files/{outsider}", headers=headers).status_code == 404
    assert store.get(another, outsider)["duplicate"] is False
    with store.connect() as conn:
        blob = conn.execute("SELECT count(*) AS total FROM content_blobs WHERE owner_id = %s", (owner,)).fetchone()
    assert blob["total"] == 3
    partial = api.get("/v1/library", params={**params, "q": "SLEEP"}, headers=headers).json()["files"]
    assert [file["id"] for file in partial] == [str(sleeper)]
    assert "lovely sleeper" in partial[0]["searchExcerpt"]
    assert len(partial[0]["searchExcerpt"]) < 160
    assert partial[0]["text"] == ""
    assert not api.get("/v1/library", params={**params, "q": "%"}, headers=headers).json()["files"]
    for query in ("cat sleep", "sleep CAT", "sample sleep", "eep cat"):
        matches = api.get("/v1/library", params={**params, "q": query}, headers=headers).json()["files"]
        assert [file["id"] for file in matches] == [str(sleeper)]
        assert "lovely sleeper" in matches[0]["searchExcerpt"]
    for query in ("cat unknown", '"cat sleep"', "-cat sleeper", "-"):
        assert not api.get("/v1/library", params={**params, "q": query}, headers=headers).json()["files"]
    quoted = api.get("/v1/library", params={**params, "q": '"lovely sleeper"'}, headers=headers).json()["files"]
    assert len(quoted) == 1 and "lovely sleeper" in quoted[0]["searchExcerpt"]



def test_retry_is_durable_and_metrics_report_real_postgresql_state():
    dsn = os.getenv("ROOTBOX_TEST_DATABASE_URL")
    if not dsn:
        pytest.skip("Set ROOTBOX_TEST_DATABASE_URL to an isolated PostgreSQL database")
    migrate(dsn)
    store = FileStore(dsn)
    owner = str(uuid4())
    _, ((record, _),) = store.create(owner, [SimpleNamespace(name="retry.txt", size=7)], lambda *_: {})
    first, busy = store.claim(record["object_key"], 7)
    assert not busy and store.finish(first, {}, "Worker could not finish.")
    api = TestClient(create_app(FileStore(dsn), None, StaticToken(owner, owner)))
    headers = {"Authorization": f"Bearer {owner}"}
    endpoint = f"/v1/files/{record['id']}/retry"
    assert api.post(endpoint, headers=headers).status_code == 202
    assert api.post(endpoint, headers=headers).status_code == 409
    assert api.get("/v1/pipeline/metrics", headers=headers).json()["queueDepth"] == 1
    with store.connect() as conn:
        dispatch = conn.execute("SELECT file_id FROM retry_outbox WHERE file_id = %s", (record["id"],)).fetchone()
    assert dispatch["file_id"] == record["id"]
    second, busy = store.claim(record["object_key"], 7)
    assert not busy and second["attempts"] == 2
    assert not store.finish(first, {"type": "Text"})
    assert store.finish(second, {"type": "Text"})
    actual = api.get("/v1/pipeline/metrics", headers=headers).json()
    assert actual["throughput"] == 1 and actual["queueDepth"] == 0
