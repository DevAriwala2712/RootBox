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


def test_checklist_review_saves_assignments_and_tracks_export_inclusion(service):
    _, headers, s3, store, owner = service
    objects = ObjectStore(s3, "rootbox-tests")
    client = TestClient(create_app(store, objects, StaticToken(owner, owner), organizer_enabled=True))
    other = TestClient(create_app(store, objects, StaticToken(owner, "another-owner"), organizer_enabled=True))
    worker = create_worker(s3, store)
    payload = b"University project report"
    batch = client.post("/v1/uploads", headers=headers, json={
        "files": [{"name": "report.txt", "size": len(payload)}],
    }).json()
    file_id = batch["uploads"][0]["file"]["id"]
    row = store.get(owner, file_id)
    s3.put_object(Bucket=objects.bucket, Key=row["object_key"], Body=payload)
    for _ in range(5):
        if not worker.run_once(wait=0):
            break

    path = f"/v1/batches/{batch['batchId']}/organizer"
    review = client.get(path, headers=headers).json()["review"]
    review["files"][file_id] = {"folder": "Reports", "included": True}
    review["checklist"] = [{"label": "Project report", "required": True, "keywords": ["report"], "fileId": file_id}]
    save = client.put(path + "/review", headers=headers, json=review)
    assert save.status_code == 200
    assert client.put(path + "/review", headers=headers, json=review).status_code == 409
    assert other.put(path + "/review", headers=headers, json=review).status_code == 404
    current = client.get(path, headers=headers).json()
    assert current["checklist"][0]["status"] == "Complete"
    assert current["review"]["files"][file_id]["folder"] == "Reports"

    current["review"]["files"][file_id]["included"] = False
    assert client.put(path + "/review", headers=headers, json=current["review"]).status_code == 200
    reopened = client.get(path, headers=headers).json()
    assert reopened["checklist"][0]["status"] == "Needs review"
    assert reopened["review"]["checklist"][0]["fileId"] == file_id


def test_zip_export_uses_snapshot_and_preserves_name_collisions(service):
    from io import BytesIO
    from urllib.parse import urlparse
    from zipfile import ZipFile

    _, headers, s3, store, owner = service
    objects = ObjectStore(s3, "rootbox-tests")
    client = TestClient(create_app(store, objects, StaticToken(owner, owner), organizer_enabled=True))
    other = TestClient(create_app(store, objects, StaticToken(owner, "another-owner"), organizer_enabled=True))
    worker = create_worker(s3, store)
    files = [b"Version one", b"Version two"]
    batch = client.post("/v1/uploads", headers=headers, json={
        "files": [{"name": "../notes.txt", "size": len(content)} for content in files],
    }).json()
    for upload in batch["uploads"]:
        row = store.get(owner, upload["file"]["id"])
        s3.put_object(Bucket=objects.bucket, Key=row["object_key"], Body=files[upload["index"]])
    for _ in range(6):
        if not worker.run_once(wait=0):
            break
    base = f"/v1/batches/{batch['batchId']}"
    review = client.get(base + "/organizer", headers=headers).json()["review"]
    review["checklist"] = [{"label": "Architecture diagram", "required": True}]
    for upload in batch["uploads"]:
        review["files"][upload["file"]["id"]] = {"folder": "../Project", "included": True}
    saved = client.put(base + "/organizer/review", headers=headers, json=review).json()["review"]
    assert client.post(base + "/exports", headers=headers, json={"revision": saved["revision"]}).status_code == 409
    response = client.post(base + "/exports", headers=headers, json={"revision": saved["revision"], "allowIncomplete": True})
    assert response.status_code == 202
    export = response.json()
    assert export["status"] == "queued"
    key = base + f"/exports/{export['id']}"
    assert other.get(key, headers=headers).status_code == 404

    edited = dict(saved, files={})
    assert client.put(base + "/organizer/review", headers=headers, json=edited).status_code == 200
    worker.run_once(wait=0)
    ready = client.get(key, headers=headers).json()
    assert ready["status"] == "ready"
    archive_key = urlparse(ready["downloadUrl"]).path.removeprefix("/")
    with ZipFile(BytesIO(s3.get_object(Bucket=objects.bucket, Key=archive_key)["Body"].read())) as archive:
        assert set(archive.namelist()) == {"Project/notes.txt", "Project/notes (2).txt"}
        assert {archive.read(name) for name in archive.namelist()} == set(files)


def test_organizer_file_actions_are_owner_only_and_recoverable(service):
    _, headers, s3, store, owner = service
    objects = ObjectStore(s3, "rootbox-tests")
    client = TestClient(create_app(store, objects, StaticToken(owner, owner), organizer_enabled=True))
    other = TestClient(create_app(store, objects, StaticToken(owner, "other-owner"), organizer_enabled=True))
    worker = create_worker(s3, store)
    content = b"First version"
    batch = client.post("/v1/uploads", headers=headers, json={"files": [{"name": "file.txt", "size": len(content)}]}).json()
    file_id = batch["uploads"][0]["file"]["id"]
    row = store.get(owner, file_id)
    s3.put_object(Bucket=objects.bucket, Key=row["object_key"], Body=content)
    for _ in range(5):
        if not worker.run_once(wait=0):
            break
    base = f"/v1/batches/{batch['batchId']}/organizer/files/{file_id}"
    assert other.get(base + "/text", headers=headers).status_code == 404
    assert client.get(base + "/text", headers=headers).json()["text"] == "First version"
    renamed = client.post(base + "/rename", headers=headers, json={"name": "new-file.txt"})
    assert renamed.status_code == 200
    assert client.get("/v1/library", headers=headers).json()["files"][0]["name"] == "new-file.txt"
    revised = client.post(base + "/revisions", headers=headers, json={"size": 15})
    assert revised.status_code == 201
    assert revised.json()["file"]["name"] == "new-file.txt"
    assert revised.json()["file"]["id"] != file_id
    assert client.post(base + "/delete", headers=headers).status_code == 200
    assert client.get(f"/v1/files/{file_id}/download", headers=headers).status_code == 404
    assert client.get("/v1/library", headers=headers).json()["files"] == []
    assert client.post(base + "/restore", headers=headers).status_code == 200
    assert client.get(f"/v1/files/{file_id}", headers=headers).json()["name"] == "new-file.txt"


def test_selection_zip_across_batches(service):
    from io import BytesIO
    from urllib.parse import urlparse
    from uuid import uuid4
    from zipfile import ZipFile

    disabled, headers, s3, store, owner = service
    objects = ObjectStore(s3, "rootbox-tests")
    client = TestClient(create_app(store, objects, StaticToken(owner, owner), organizer_enabled=True))
    other = TestClient(create_app(store, objects, StaticToken(owner, "other"), organizer_enabled=True))
    worker = create_worker(s3, store)
    path = "/v1/selection-exports"
    ids = []
    for data in [b"invoice one", b"invoice two"]:
        batch = client.post("/v1/uploads", headers=headers, json={"files": [
            {"name": "notes.txt", "size": len(data)}, {"name": "extra.txt", "size": 1},
        ]}).json()
        for item in batch["uploads"]:
            file_id = item["file"]["id"]
            row = store.get(owner, file_id)
            s3.put_object(Bucket=objects.bucket, Key=row["object_key"], Body=data if item["index"] == 0 else data[-1:])
            if item["index"] == 0:
                ids.append(file_id)
    for _ in range(12):
        if not worker.run_once(wait=0):
            break
    body = {"ids": ids, "requestId": str(uuid4())}
    expected = ["Finance/notes.txt", "Finance/notes (2).txt"]
    assert client.post(path + "/preview", headers=headers, json=body).json()["paths"] == expected
    assert other.post(path, headers=headers, json=body).status_code == 404
    assert disabled.post(path, headers=headers, json=body).status_code == 404
    assert client.post(path, headers=headers, json=dict(body, ids=[ids[0], ids[0]])).status_code == 422
    job = client.post(path, headers=headers, json=body).json()
    assert job["status"] == "queued"
    assert client.post(path, headers=headers, json=body).json()["id"] == job["id"]
    assert client.post(path, headers=headers, json=dict(body, ids=ids[::-1])).status_code == 409
    worker.run_once(wait=0)
    job_path = path + "/" + job["id"]
    assert other.get(job_path, headers=headers).status_code == 404
    assert other.get(path, headers=headers).json()["exports"] == []
    ready = client.get(job_path, headers=headers).json()
    assert ready["status"] == "ready"
    key = urlparse(ready["downloadUrl"]).path.lstrip("/")
    with ZipFile(BytesIO(s3.get_object(Bucket=objects.bucket, Key=key)["Body"].read())) as archive:
        assert archive.namelist() == expected
        assert [archive.read(name) for name in expected] == [b"invoice one", b"invoice two"]
