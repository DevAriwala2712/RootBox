from io import BytesIO
from urllib.parse import urlparse
from zipfile import ZipFile

import boto3
from botocore.config import Config
from PIL import Image

from backend.storage import ObjectStore
from backend.worker import Worker
from test_uploads import service  # shared PostgreSQL and Moto fixture


def create_worker(s3, store):
    sqs = boto3.client("sqs", region_name="us-east-1", config=Config(signature_version="s3v4"))
    queue = sqs.create_queue(QueueName="rootbox-ingest")["QueueUrl"]
    arn = sqs.get_queue_attributes(QueueUrl=queue, AttributeNames=["QueueArn"])["Attributes"]["QueueArn"]
    s3.put_bucket_notification_configuration(
        Bucket="rootbox-tests", NotificationConfiguration={"QueueConfigurations": [{
            "QueueArn": arn, "Events": ["s3:ObjectCreated:Put"],
            "Filter": {"Key": {"FilterRules": [{"Name": "prefix", "Value": "raw/"}]}},
        }]},
    )
    return Worker(store, ObjectStore(s3, "rootbox-tests"), sqs, queue)


def test_s3_notification_processes_file_before_browser_completion(service):
    client, headers, s3, store, owner = service
    worker = create_worker(s3, store)
    payload = b"Invoice for office supplies"
    result = client.post("/v1/uploads", headers=headers, json={"files": [
        {"name": "notes.txt", "size": len(payload)}
    ]}).json()
    file_id = result["uploads"][0]["file"]["id"]
    key = store.get(owner, file_id)["object_key"]
    s3.put_object(Bucket="rootbox-tests", Key=key, Body=payload)
    for _ in range(3):
        if not worker.run_once(wait=0):
            break
    row = client.get(f"/v1/files/{file_id}", headers=headers).json()
    assert row["status"] == "done"
    assert row["text"] == payload.decode()
    assert "finance" in row["tags"]
    assert row["uploadedAt"]
    assert client.post(f"/v1/uploads/{file_id}/complete", headers=headers).json()["status"] == "done"
    s3.put_object(Bucket="rootbox-tests", Key=key, Body=payload)
    worker.run_once(wait=0)
    assert client.get(f"/v1/files/{file_id}", headers=headers).json()["attempts"] == 1


def test_classification_handles_corrupt_documents_and_unsupported_binary(tmp_path):
    from backend.extract import extract
    import pytest
    from backend.extract import InvalidFile

    source = tmp_path / "content"
    source.write_bytes(b"%PDF-1.7\nbroken")
    with pytest.raises(InvalidFile):
        extract(source, "report.pdf", tmp_path / "thumb.jpg")
    source.write_bytes(b"\x00\xff\x00")
    result = extract(source, "unknown.bin", tmp_path / "thumb.jpg")
    assert result["type"] == "Other"
    assert result["text"] == ""


def test_mixed_batch_continues_after_corrupt_file_and_publishes_thumbnail(service):
    client, headers, s3, store, owner = service
    worker = create_worker(s3, store)
    with BytesIO() as buffer:
        Image.new("RGB", (640, 480), "#faf9f7").save(buffer, format="PNG")
        png = buffer.getvalue()
    files = [("broken.pdf", b"%PDF-1.7 invalid"), ("picture.png", png), ("archive.bin", b"\xff\x00")]
    result = client.post("/v1/uploads", headers=headers, json={"files": [
        {"name": name, "size": len(content)} for name, content in files
    ]}).json()
    ids = {}
    for upload in result["uploads"]:
        name, content = files[upload["index"]]
        file_id = upload["file"]["id"]
        ids[name] = file_id
        s3.put_object(Bucket="rootbox-tests", Key=store.get(owner, file_id)["object_key"], Body=content)
    for _ in range(5):
        if not worker.run_once(wait=0):
            break
    broken = client.get(f"/v1/files/{ids['broken.pdf']}", headers=headers).json()
    assert broken["status"] == "failed"
    assert broken["error"]
    picture_id = ids["picture.png"]
    picture = client.get(f"/v1/files/{picture_id}", headers=headers).json()
    assert picture["status"] == "done"
    assert picture["metadata"] == {"width": 640, "height": 480, "format": "PNG"}
    assert picture["hasPreview"] and "previews/" in urlparse(picture["previewUrl"]).path
    preview = store.get(owner, picture_id)["preview_key"]
    image = s3.get_object(Bucket="rootbox-tests", Key=preview)["Body"].read()
    with Image.open(BytesIO(image)) as thumbnail:
        assert thumbnail.size == (320, 240)
    other = client.get(f"/v1/files/{ids['archive.bin']}", headers=headers).json()
    assert other["status"] == "done" and "metadata only" in other["note"]


def test_word_preview_uses_document_content(tmp_path):
    from backend.extract import extract

    source = tmp_path / "document"
    with ZipFile(source, "w") as archive:
        archive.writestr("word/document.xml", """
            <w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">
              <w:body><w:p><w:r><w:t>Research notes from the field</w:t></w:r></w:p></w:body>
            </w:document>
        """)
    result = extract(source, "upload.docx", tmp_path / "thumb.jpg")
    assert result["type"] == "Document"
    assert result["text"] == "Research notes from the field"
    assert "research" in result["tags"]
