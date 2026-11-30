from fastapi.testclient import TestClient

from backend.app import create_app
from backend.auth import StaticToken
from backend.storage import ObjectStore
from test_uploads import service
from test_worker import create_worker


def test_batch_organizer_shows_status_and_suggestions_for_the_owner(service):
    disabled, headers, s3, store, owner = service
    objects = ObjectStore(s3, "rootbox-tests")
    client = TestClient(create_app(store, objects, StaticToken(owner, owner), organizer_enabled=True))
    other = TestClient(create_app(store, objects, StaticToken(owner, "another-owner"), organizer_enabled=True))
    worker = create_worker(s3, store)
    files = [("receipt.txt", b"Office supplies"), ("notes.txt", b"Invoice and contract")]
    response = client.post("/v1/uploads", headers=headers, json={
        "files": [{"name": name, "size": len(content)} for name, content in files],
    })
    assert response.status_code == 201
    batch = response.json()
    url = f"/v1/batches/{batch['batchId']}/organizer"
    assert client.get(url).status_code == 401
    assert other.get(url, headers=headers).status_code == 404
    assert disabled.get(url, headers=headers).status_code == 404

    pending = client.get(url, headers=headers)
    assert pending.status_code == 200
    assert [(row["status"], row["folder"]) for row in pending.json()["files"]] == [
        ("uploading", None), ("uploading", None),
    ]
    for upload in batch["uploads"]:
        row = store.get(owner, upload["file"]["id"])
        s3.put_object(Bucket=objects.bucket, Key=row["object_key"], Body=files[upload["index"]][1])
    for _ in range(5):
        if not worker.run_once(wait=0):
            break

    response = client.get(url, headers=headers)
    assert response.status_code == 200
    assert response.json()["batchId"] == batch["batchId"]
    results = {row["name"]: row for row in response.json()["files"]}
    assert results["receipt.txt"]["folder"] == "Finance"
    assert results["receipt.txt"]["keyword"] == "receipt"
    assert results["notes.txt"]["folder"] == "Needs review"
    assert "Legal (contract)" in results["notes.txt"]["reason"]
    assert all(row["status"] == "done" and "text" not in row for row in results.values())

    listing = client.get("/v1/files", headers=headers, params={"limit": 1}).json()
    second = client.get("/v1/files", headers=headers, params={"cursor": listing["nextCursor"]}).json()
    assert listing["features"]["organizer"] is True
    assert listing["files"][0]["batchId"] == second["files"][0]["batchId"] == batch["batchId"]


def test_hosted_preview_is_only_advertised_to_the_configured_owner(service):
    _, headers, s3, store, owner = service
    objects = ObjectStore(s3, "rootbox-tests")
    allowed = TestClient(create_app(store, objects, StaticToken(owner, owner), organizer_preview_owner=owner))
    excluded = TestClient(create_app(store, objects, StaticToken(owner, "other-owner"), organizer_preview_owner=owner))

    for client in [allowed, excluded]:
        batch = client.post("/v1/uploads", headers=headers, json={
            "files": [{"name": "receipt.txt", "size": 1}],
        }).json()
        organizer = client.get(f"/v1/batches/{batch['batchId']}/organizer", headers=headers)
        listing = client.get("/v1/files", headers=headers).json()
        if client is allowed:
            assert organizer.status_code == 200
            assert listing["features"]["organizer"] is True
        else:
            assert organizer.status_code == 404
            assert "features" not in listing
