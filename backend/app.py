import logging
import os
from pathlib import Path
from uuid import UUID
from typing import Literal

import boto3
import psycopg
from botocore.config import Config
from botocore.exceptions import BotoCoreError, ClientError
from fastapi import Depends, FastAPI, HTTPException, Query, Request
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer
from pydantic import BaseModel, Field

from .auth import CognitoToken, StaticToken, unauthorized
from .exports import ExportError, snapshot_files, snapshot_selection
from .organizer import suggest_folder
from .review import OrganizerReview, checklist_status
from .storage import ObjectStore
from .store import FileStore

MAX_FILE_SIZE = 100_000_000
MAX_EDIT_BYTES = 100_000
logger = logging.getLogger(__name__)


class UploadFileSpec(BaseModel):
    name: str = Field(min_length=1, max_length=255)
    size: int = Field(strict=True)


class UploadBatch(BaseModel):
    files: list[UploadFileSpec] = Field(min_length=1, max_length=300)


class ExportRequest(BaseModel):
    revision: int = Field(ge=0)
    allow_incomplete: bool = Field(default=False, alias="allowIncomplete")


class Selection(BaseModel):
    ids: list[UUID] = Field(min_length=1, max_length=300)


class SelectionExport(Selection):
    request_id: UUID = Field(alias="requestId")


class RenameRequest(BaseModel):
    name: str = Field(min_length=1, max_length=255)


class RevisionRequest(BaseModel):
    size: int = Field(strict=True, ge=1, le=MAX_EDIT_BYTES)


def is_editable_text(row):
    return (row["status"] == "done" and row["size"] <= MAX_EDIT_BYTES
            and row["detected_type"] in {"Text", "CSV", "JSON"}
            and Path(row["name"]).suffix.lower() in {".txt", ".md", ".csv", ".json"})


def present(row):
    return {
        "id": str(row["id"]), "name": row["name"], "size": row["size"],
        **({"batchId": str(row["batch_id"])} if row.get("batch_id") else {}),
        "status": row["status"], "type": row["detected_type"],
        "tags": row["tags"], "text": row["extracted_text"],
        **({"searchExcerpt": row["search_excerpt"]} if row.get("search_excerpt") else {}),
        "note": row["processing_note"], "error": row["processing_error"],
        "attempts": row["attempts"], "metadata": row["extracted_metadata"],
        "hasPreview": bool(row["preview_key"]), "duplicate": bool(row.get("duplicate")),
        "createdAt": row["created_at"].isoformat(),
        "uploadedAt": row["uploaded_at"].isoformat() if row["uploaded_at"] else None,
    }


def create_app(store, objects, verify_token, origins=(), *, organizer_enabled=False, organizer_preview_owner=None):
    app = FastAPI(title="Rootbox API")
    app.add_middleware(
        CORSMiddleware, allow_origins=list(origins),
        allow_methods=["GET", "POST", "PUT"], allow_headers=["Authorization", "Content-Type"],
    )
    bearer = HTTPBearer(auto_error=False)

    def owner(credentials: HTTPAuthorizationCredentials | None = Depends(bearer)):
        if credentials is None:
            raise unauthorized()
        return verify_token(credentials.credentials)

    def can_organize(user):
        if organizer_preview_owner:
            return user == organizer_preview_owner
        return organizer_enabled

    async def unavailable(_request: Request, exc: Exception):
        logger.warning("Rootbox dependency failed: %s", type(exc).__name__)
        return JSONResponse({"detail": "Storage or database unavailable. Try again."}, status_code=503)

    for error in (psycopg.OperationalError, BotoCoreError, ClientError):
        app.add_exception_handler(error, unavailable)

    @app.get("/healthz", include_in_schema=False)
    def healthy():
        return {"status": "ok"}

    def validated_uploads(files):
        accepted, rejected = [], []
        for index, file in enumerate(files):
            if not file.name.strip() or any(ord(char) < 32 for char in file.name):
                rejected.append({"index": index, "reason": "Invalid file name."})
            elif not 0 < file.size <= MAX_FILE_SIZE:
                rejected.append({"index": index, "reason": "File must be between 1 byte and 100 MB."})
            else:
                accepted.append((index, file))
        return accepted, rejected

    @app.post("/v1/uploads", status_code=201)
    def create_upload(body: UploadBatch, user: str = Depends(owner)):
        accepted, rejected = validated_uploads(body.files)
        if not accepted:
            return {"batchId": None, "uploads": [], "rejected": rejected}
        batch, uploads = store.create(user, [file for _, file in accepted], objects.sign)
        return {
            "batchId": str(batch),
            "uploads": [
                {"index": index, "file": present(row), **upload}
                for (index, _), (row, upload) in zip(accepted, uploads, strict=True)
            ],
            "rejected": rejected,
        }

    @app.post("/v1/uploads/{file_id}/complete")
    def complete(file_id: UUID, user: str = Depends(owner)):
        row = store.get(user, file_id)
        if row is None:
            raise HTTPException(404, "File not found.")
        return present(complete_upload(row))

    def complete_upload(row):
        if row["status"] == "uploading":
            if not objects.matches(row["object_key"], row["size"]):
                raise HTTPException(409, "The stored upload is missing or has the wrong size.")
            row = store.complete(row["owner_id"], row["id"])
        if row["uploaded_at"] is None:
            raise HTTPException(409, "The stored upload is missing or has the wrong size.")
        return row

    @app.post("/v1/files/{file_id}/retry", status_code=202)
    def retry(file_id: UUID, user: str = Depends(owner)):
        row = store.request_retry(user, file_id)
        if row is None:
            existing = store.get(user, file_id)
            if existing is None:
                raise HTTPException(404, "File not found.")
            raise HTTPException(409, "This file is not eligible for retry.")
        return present(row)

    @app.get("/v1/pipeline/metrics")
    def metrics(user: str = Depends(owner)):
        row = store.metrics(user)
        return {
            "observedAt": row["observed_at"].isoformat(),
            "queueDepth": row["queued"], "processing": row["busy"],
            "throughput": row["throughput"], "averageWait": row["wait"],
            "reportingWorkers": row["reporting_workers"],
        }

    @app.get("/v1/library")
    def library(
        q: str = Query("", max_length=200), kind: str = Query("", max_length=50),
        tag: str = Query("", max_length=50), cursor: UUID | None = None,
        limit: int = Query(12, ge=1, le=100),
        sort: Literal["name", "type", "size", "uploadedAt"] = "uploadedAt",
        direction: Literal["asc", "desc"] = "desc",
        user: str = Depends(owner),
    ):
        rows = store.library(user, limit + 1, cursor, q.strip(), kind, tag, sort, direction)
        return {
            "files": [present(row) for row in rows[:limit]],
            "nextCursor": str(rows[limit - 1]["id"]) if len(rows) > limit else None,
            **store.library_facets(user),
        }

    @app.get("/v1/files/{file_id}/download")
    def original(file_id: UUID, user: str = Depends(owner)):
        row = store.get(user, file_id)
        if row is None:
            raise HTTPException(404, "File not found.")
        if row["status"] != "done":
            raise HTTPException(409, "The original is available once processing completes.")
        return {"url": objects.download_url(row["download_key"], row["name"])}

    @app.get("/v1/files/{file_id}")
    def get_file(file_id: UUID, user: str = Depends(owner)):
        row = store.get(user, file_id)
        if row is None:
            raise HTTPException(404, "File not found.")
        file = present(row)
        if row["preview_key"]:
            file["previewUrl"] = objects.preview_url(row["preview_key"])
        for field, key in (("queuedAt", "queued_at"), ("startedAt", "started_at"), ("processedAt", "processed_at")):
            file[field] = row[key].isoformat() if row[key] else None
        return file

    @app.get("/v1/files")
    def list_files(cursor: UUID | None = None, limit: int = Query(50, ge=1, le=100), user: str = Depends(owner)):
        rows = store.list(user, limit + 1, cursor)
        next_cursor = str(rows[limit - 1]["id"]) if len(rows) > limit else None
        return {
            "files": [present(row) for row in rows[:limit]], "nextCursor": next_cursor,
            **({"features": {"organizer": True}} if can_organize(user) else {}),
        }

    @app.get("/v1/batches/{batch_id}/organizer")
    def batch_organizer(batch_id: UUID, user: str = Depends(owner)):
        current = store.organizer_batch(user, batch_id) if can_organize(user) else None
        if current is None:
            raise HTTPException(404, "Batch not found.")
        return present_organizer(batch_id, current)

    def saved_review(batch):
        return OrganizerReview.model_validate({
            **batch["organizer_review"], "revision": batch["organizer_revision"],
        }).model_dump(mode="json", by_alias=True)

    def present_organizer(batch_id, current):
        batch, rows = current
        review = saved_review(batch)
        files = []
        removed = []
        for row in rows:
            if row["removed_at"]:
                removed.append({"id": str(row["id"]), "name": row["name"]})
                continue
            folder = keyword = None
            if row["status"] == "done":
                folder, keyword, reason = suggest_folder(row["name"], row["extracted_text"])
            elif row["status"] == "failed":
                reason = "Processing failed. Retry the file from Upload."
            else:
                reason = "A suggestion will be available after processing."
            files.append({
                "id": str(row["id"]), "name": row["name"], "status": row["status"],
                "size": row["size"], "sha256": row["content_sha256"],
                "revisionOf": str(row["revision_of"]) if row["revision_of"] else None,
                "editableText": is_editable_text(row),
                "folder": folder, "keyword": keyword, "reason": reason,
            })
        return {
            "batchId": str(batch_id), "files": files, "removed": removed,
            "review": review, "checklist": checklist_status(review, [row for row in rows if row["removed_at"] is None]),
        }

    @app.put("/v1/batches/{batch_id}/organizer/review")
    def save_batch_review(batch_id: UUID, review: OrganizerReview, user: str = Depends(owner)):
        if not can_organize(user):
            raise HTTPException(404, "Batch not found.")
        status, current = store.update_organizer(user, batch_id, review.model_dump(mode="json", by_alias=True))
        if status == "missing":
            raise HTTPException(404, "Batch not found.")
        if status == "conflict":
            raise HTTPException(409, "This review changed in another tab. Reload the batch and try again.")
        if status == "invalid":
            raise HTTPException(422, "All assigned files must belong to this batch.")
        return present_organizer(batch_id, current)

    @app.get("/v1/batches")
    def list_batches(user: str = Depends(owner)):
        if not can_organize(user):
            raise HTTPException(404, "Organizer is unavailable for this account.")
        return {"batches": [{
            "id": str(row["id"]), "createdAt": row["created_at"].isoformat(),
            "name": row["first_file"] or "Empty batch", "total": row["total"], "ready": row["ready"],
        } for row in store.organizer_batches(user)]}

    def editable_file(user, batch_id, file_id):
        row = store.get(user, file_id) if can_organize(user) else None
        if row is None or row["batch_id"] != batch_id:
            raise HTTPException(404, "File not found.")
        if not is_editable_text(row):
            raise HTTPException(409, "Edit text is available for processed TXT, Markdown, CSV, and JSON files up to 100 KB.")
        return row

    @app.get("/v1/batches/{batch_id}/organizer/files/{file_id}/text")
    def edit_text(batch_id: UUID, file_id: UUID, user: str = Depends(owner)):
        row = editable_file(user, batch_id, file_id)
        try:
            return {"text": objects.read_text(row["download_key"], MAX_EDIT_BYTES)}
        except (UnicodeError, ValueError) as exc:
            raise HTTPException(409, "The source is not editable UTF-8 text.") from exc

    @app.post("/v1/batches/{batch_id}/organizer/files/{file_id}/revisions", status_code=201)
    def create_revision(batch_id: UUID, file_id: UUID, body: RevisionRequest, user: str = Depends(owner)):
        editable_file(user, batch_id, file_id)
        try:
            result = store.prepare_revision(user, batch_id, file_id, body.size, objects.sign)
        except ValueError as exc:
            raise HTTPException(409, str(exc)) from exc
        if result is None:
            raise HTTPException(404, "File not found.")
        row, upload = result
        return {"file": present(row), **upload}

    @app.post("/v1/batches/{batch_id}/organizer/files/{file_id}/rename")
    def rename_file(batch_id: UUID, file_id: UUID, body: RenameRequest, user: str = Depends(owner)):
        name = body.name.strip()
        if not name or name in {".", ".."} or any(ord(char) < 32 or char in "/\\"
                                                   for char in name):
            raise HTTPException(422, "Enter a file name without path separators.")
        if not can_organize(user) or not store.change_batch_file(user, batch_id, file_id, "rename", name):
            raise HTTPException(404, "File not found.")
        return {"ok": True}

    @app.post("/v1/batches/{batch_id}/organizer/files/{file_id}/{action}")
    def remove_or_restore_file(batch_id: UUID, file_id: UUID, action: Literal["delete", "restore"], user: str = Depends(owner)):
        if not can_organize(user) or not store.change_batch_file(user, batch_id, file_id, action):
            raise HTTPException(404, "File not found.")
        return {"ok": True}

    def present_export(row):
        return {
            "id": str(row["id"]), "status": row["status"], "error": row["error"],
            "createdAt": row["created_at"].isoformat(), "expiresAt": row["expires_at"].isoformat(),
            "downloadUrl": objects.download_url(row["object_key"], "rootbox-batch.zip") if row["object_key"] else None,
        }

    def selection_snapshot(conn, user, ids):
        if not can_organize(user):
            raise HTTPException(404, "Export unavailable.")
        if len(set(ids)) != len(ids):
            raise HTTPException(422, "Select each file once.")
        rows = store.selected_files(conn, user, ids)
        if len(rows) != len(ids):
            raise HTTPException(404, "One or more selected files are unavailable.")
        try:
            return snapshot_selection(rows, {str(row["id"]): row for row in rows})
        except ExportError as exc:
            raise HTTPException(409, str(exc)) from exc

    @app.post("/v1/selection-exports/preview")
    def preview_selection(body: Selection, user: str = Depends(owner)):
        with store.connect() as conn:
            entries = selection_snapshot(conn, user, body.ids)
            return {"paths": [entry["path"] for entry in entries]}

    @app.post("/v1/selection-exports", status_code=202)
    def export_selection(body: SelectionExport, user: str = Depends(owner)):
        with store.connect() as conn:
            entries = selection_snapshot(conn, user, body.ids)
            job = store.queue_selection(conn, user, body.request_id, body.ids, entries)
            if job["selected_ids"] != body.ids:
                raise HTTPException(409, "Request ID already used for another selection.")
            return present_export(job)

    @app.get("/v1/selection-exports")
    def selection_exports(user: str = Depends(owner)):
        if not can_organize(user):
            raise HTTPException(404, "Export unavailable.")
        return {"exports": [present_export(row) for row in store.exports(user, None)]}

    @app.get("/v1/selection-exports/{export_id}")
    def selection_export(export_id: UUID, user: str = Depends(owner)):
        rows = store.exports(user, None, export_id) if can_organize(user) else []
        if not rows:
            raise HTTPException(404, "Export unavailable or expired.")
        return present_export(rows[0])

    @app.post("/v1/batches/{batch_id}/exports", status_code=202)
    def create_export(batch_id: UUID, body: ExportRequest, user: str = Depends(owner)):
        if not can_organize(user):
            raise HTTPException(404, "Batch not found.")
        with store.connect() as conn:
            current = store.read_organizer(conn, user, batch_id, lock=True)
            if current is None:
                raise HTTPException(404, "Batch not found.")
            batch, rows = current
            if batch["organizer_revision"] != body.revision:
                raise HTTPException(409, "The review changed. Reload before creating an export.")
            pending = conn.execute(
                """SELECT 1 FROM batch_exports WHERE batch_id = %s AND expires_at > now()
                   AND status IN ('queued', 'building') LIMIT 1""", (batch_id,),
            ).fetchone()
            if pending:
                raise HTTPException(409, "This batch already has an export in progress.")
            try:
                entries = snapshot_files([row for row in rows if row["removed_at"] is None],
                                         saved_review(batch), body.allow_incomplete)
            except ExportError as exc:
                raise HTTPException(409, str(exc)) from exc
            return present_export(store.queue_export(conn, user, batch_id, entries))

    @app.get("/v1/batches/{batch_id}/exports")
    def list_exports(batch_id: UUID, user: str = Depends(owner)):
        if not can_organize(user):
            raise HTTPException(404, "Batch not found.")
        return {"exports": [present_export(row) for row in store.exports(user, batch_id)]}

    @app.get("/v1/batches/{batch_id}/exports/{export_id}")
    def get_export(batch_id: UUID, export_id: UUID, user: str = Depends(owner)):
        rows = store.exports(user, batch_id, export_id) if can_organize(user) else []
        if not rows:
            raise HTTPException(404, "Export not found or expired.")
        return present_export(rows[0])

    return app


def app_from_env():
    issuer = os.getenv("ROOTBOX_COGNITO_ISSUER")
    if issuer:
        verify = CognitoToken(issuer, os.environ["ROOTBOX_COGNITO_CLIENT_ID"])
    else:
        verify = StaticToken(os.environ["ROOTBOX_DEV_TOKEN"])
    endpoint = os.getenv("ROOTBOX_S3_ENDPOINT_URL")
    client = boto3.client(
        "s3", endpoint_url=endpoint,
        config=Config(signature_version="s3v4", s3={"addressing_style": "path" if endpoint else "virtual"}),
    )
    origins = os.getenv("ROOTBOX_CORS_ORIGINS", "http://127.0.0.1:5173,http://localhost:5173")
    return create_app(
        FileStore(os.environ["ROOTBOX_DATABASE_URL"]),
        ObjectStore(client, os.environ["ROOTBOX_BUCKET"]), verify,
        [origin.strip() for origin in origins.split(",") if origin.strip()],
        organizer_enabled=not issuer and os.getenv("ROOTBOX_ENABLE_ORGANIZER") == "1",
        organizer_preview_owner=os.getenv("ROOTBOX_ORGANIZER_PREVIEW_OWNER"),
    )
