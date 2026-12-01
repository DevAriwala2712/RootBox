import re
from pathlib import Path
from uuid import uuid4

import psycopg
from psycopg.rows import dict_row
from psycopg.types.json import Jsonb


def migrate(dsn):
    with psycopg.connect(dsn) as conn:
        conn.execute("SELECT pg_advisory_xact_lock(76158021)")
        conn.execute("CREATE TABLE IF NOT EXISTS schema_migrations (name text PRIMARY KEY)")
        for migration in sorted(Path(__file__).with_name("migrations").glob("*.sql")):
            if conn.execute("SELECT 1 FROM schema_migrations WHERE name = %s", (migration.name,)).fetchone():
                continue
            conn.execute(migration.read_text())
            conn.execute("INSERT INTO schema_migrations VALUES (%s)", (migration.name,))


class FileStore:
    def __init__(self, dsn):
        self.dsn = dsn

    def connect(self):
        return psycopg.connect(self.dsn, row_factory=dict_row, connect_timeout=5, client_encoding="UTF8")

    def create(self, owner, files, sign):
        batch_id = uuid4()
        uploads = []
        with self.connect() as conn:
            conn.execute("INSERT INTO upload_batches (id, owner_id) VALUES (%s, %s)", (batch_id, owner))
            for file in files:
                uploads.append(self.add_file(conn, owner, batch_id, file.name, file.size, sign))
        return batch_id, uploads

    def add_file(self, conn, owner, batch_id, name, size, sign, *, revision_of=None):
        file_id = uuid4()
        key = f"raw/{file_id}"
        upload = sign(key, size)
        row = conn.execute(
            """INSERT INTO files (id, batch_id, owner_id, object_key, name, size, revision_of)
            VALUES (%s, %s, %s, %s, %s, %s, %s) RETURNING *""",
            (file_id, batch_id, owner, key, name, size, revision_of),
        ).fetchone()
        return row, upload

    def prepare_revision(self, owner, batch_id, file_id, size, sign):
        with self.connect() as conn:
            if not conn.execute(
                "SELECT 1 FROM upload_batches WHERE owner_id = %s AND id = %s FOR UPDATE", (owner, batch_id),
            ).fetchone():
                return None
            source = conn.execute(
                """SELECT name FROM files WHERE id = %s AND batch_id = %s AND owner_id = %s
                   AND removed_at IS NULL AND status = 'done'""",
                (file_id, batch_id, owner),
            ).fetchone()
            if source is None:
                return None
            count = conn.execute("SELECT count(*) AS total FROM files WHERE batch_id = %s", (batch_id,)).fetchone()
            if count["total"] >= 300:
                raise ValueError("This batch has reached its 300-file limit.")
            return self.add_file(conn, owner, batch_id, source["name"], size, sign, revision_of=file_id)

    def change_batch_file(self, owner, batch_id, file_id, action, name=None):
        with self.connect() as conn:
            batch = conn.execute(
                "SELECT organizer_review FROM upload_batches WHERE id = %s AND owner_id = %s FOR UPDATE",
                (batch_id, owner),
            ).fetchone()
            if batch is None:
                return False
            mutations = {
                "rename": ("name = %s", "removed_at IS NULL", (name,)),
                "delete": ("removed_at = now()", "removed_at IS NULL", ()),
                "restore": ("removed_at = NULL", "removed_at IS NOT NULL", ()),
            }
            clause, condition, values = mutations[action]
            updated = conn.execute(
                f"""UPDATE files SET {clause} WHERE owner_id = %s AND batch_id = %s AND id = %s
                    AND status IN ('done', 'failed') AND {condition} RETURNING id""",
                (*values, owner, batch_id, file_id),
            ).fetchone()
            if updated is None:
                return False
            review = batch["organizer_review"]
            if action == "delete":
                review.get("files", {}).pop(str(file_id), None)
                for item in review.get("checklist", []):
                    if item.get("fileId") == str(file_id):
                        item["fileId"] = None
            conn.execute(
                """UPDATE upload_batches SET organizer_review = %s, organizer_revision = organizer_revision + 1
                   WHERE id = %s AND owner_id = %s""",
                (Jsonb(review), batch_id, owner),
            )
            return True

    def get(self, owner, file_id):
        with self.connect() as conn:
            return conn.execute(
                """SELECT f.*, f.content_sha256 IS NOT NULL AND f.object_key <> b.object_key AS duplicate,
                          COALESCE(b.object_key, f.object_key) AS download_key
                   FROM files f LEFT JOIN content_blobs b ON b.owner_id = f.owner_id AND b.sha256 = f.content_sha256
                   WHERE f.owner_id = %s AND f.id = %s AND f.removed_at IS NULL""", (owner, file_id),
            ).fetchone()

    def complete(self, owner, file_id):
        with self.connect() as conn:
            conn.execute(
                """UPDATE files SET status = 'queued', uploaded_at = now(), queued_at = now()
                WHERE owner_id = %s AND id = %s AND status = 'uploading'""",
                (owner, file_id),
            )
            return conn.execute("SELECT * FROM files WHERE owner_id = %s AND id = %s", (owner, file_id)).fetchone()

    def list(self, owner, limit, cursor):
        with self.connect() as conn:
            if cursor is None:
                return conn.execute(
                    """SELECT id, batch_id, name, size, created_at, uploaded_at, status, detected_type, tags, preview_key,
                        processing_note, processing_error, attempts, extracted_metadata, '' AS extracted_text
                        FROM files WHERE owner_id = %s AND removed_at IS NULL ORDER BY created_at DESC, id DESC LIMIT %s""",
                    (owner, limit),
                ).fetchall()
            return conn.execute(
                """SELECT f.id, f.batch_id, f.name, f.size, f.created_at, f.uploaded_at, f.status, f.detected_type,
                    f.tags, f.preview_key, f.processing_note, f.processing_error, f.attempts,
                    f.extracted_metadata, '' AS extracted_text
                FROM files f JOIN files c ON c.id = %s AND c.owner_id = f.owner_id
                WHERE f.owner_id = %s AND f.removed_at IS NULL AND (f.created_at, f.id) < (c.created_at, c.id)
                ORDER BY f.created_at DESC, f.id DESC LIMIT %s""",
                (cursor, owner, limit),
            ).fetchall()

    def organizer_batch(self, owner, batch_id):
        with self.connect() as conn:
            return self.read_organizer(conn, owner, batch_id)

    def read_organizer(self, conn, owner, batch_id, *, lock=False):
        batch = conn.execute(
            "SELECT organizer_review, organizer_revision FROM upload_batches WHERE id = %s AND owner_id = %s"
            + (" FOR UPDATE" if lock else ""),
            (batch_id, owner),
        ).fetchone()
        if batch is None:
            return None
        files = conn.execute(
            """SELECT f.id, f.name, f.status, f.size, f.removed_at, f.revision_of, f.detected_type,
                      f.extracted_text, f.content_sha256,
                      COALESCE(b.object_key, f.object_key) AS download_key
               FROM files f LEFT JOIN content_blobs b ON b.owner_id = f.owner_id AND b.sha256 = f.content_sha256
               WHERE f.batch_id = %s AND f.owner_id = %s ORDER BY f.created_at, f.id""",
            (batch_id, owner),
        ).fetchall()
        return batch, files

    def update_organizer(self, owner, batch_id, review):
        with self.connect() as conn:
            current = self.read_organizer(conn, owner, batch_id, lock=True)
            if current is None:
                return "missing", None
            batch, rows = current
            if batch["organizer_revision"] != review["revision"]:
                return "conflict", None
            known = {str(row["id"]) for row in rows if row["removed_at"] is None}
            assignments = {item["fileId"] for item in review["checklist"] if item["fileId"]}
            if not (set(review["files"]) | assignments) <= known:
                return "invalid", None
            batch = conn.execute(
                """UPDATE upload_batches SET organizer_review = %s, organizer_revision = organizer_revision + 1
                WHERE id = %s AND owner_id = %s RETURNING organizer_review, organizer_revision""",
                (Jsonb(review), batch_id, owner),
            ).fetchone()
            return "saved", (batch, rows)

    def organizer_batches(self, owner):
        with self.connect() as conn:
            return conn.execute(
                """SELECT b.id, b.created_at, COUNT(f.id) AS total,
                          COUNT(*) FILTER (WHERE f.status = 'done') AS ready,
                          (array_agg(f.name ORDER BY f.created_at, f.id))[1] AS first_file
                FROM (SELECT id, created_at FROM upload_batches WHERE owner_id = %s
                      ORDER BY created_at DESC, id DESC LIMIT 100) b
                LEFT JOIN files f ON f.batch_id = b.id AND f.owner_id = %s AND f.removed_at IS NULL
                GROUP BY b.id, b.created_at ORDER BY b.created_at DESC, b.id DESC""",
                (owner, owner),
            ).fetchall()

    def selected_files(self, conn, owner, ids):
        return conn.execute(
            """SELECT f.id, f.name, f.size, f.content_sha256, f.extracted_text,
                      COALESCE(blob.object_key, f.object_key) AS download_key,
                      batch.organizer_review->'files'->(f.id::text)->>'folder' AS folder
               FROM unnest(%s::uuid[]) WITH ORDINALITY AS picked(id, position)
               JOIN files f ON f.id = picked.id
               JOIN upload_batches batch ON batch.id = f.batch_id AND batch.owner_id = f.owner_id
               LEFT JOIN content_blobs blob ON blob.owner_id = f.owner_id AND blob.sha256 = f.content_sha256
               WHERE f.owner_id = %s AND f.removed_at IS NULL AND f.status = 'done'
               ORDER BY picked.position""", (ids, owner),
        ).fetchall()

    def queue_selection(self, conn, owner, request_id, ids, entries):
        return conn.execute(
            """INSERT INTO batch_exports (id, owner_id, request_id, selected_ids, snapshot)
               VALUES (%s, %s, %s, %s, %s)
               ON CONFLICT (owner_id, request_id) DO UPDATE SET request_id = EXCLUDED.request_id
               RETURNING *""", (uuid4(), owner, request_id, ids, Jsonb(entries)),
        ).fetchone()

    def queue_export(self, conn, owner, batch_id, entries):
        return conn.execute(
            """INSERT INTO batch_exports (id, batch_id, owner_id, snapshot)
            VALUES (%s, %s, %s, %s) RETURNING *""",
            (uuid4(), batch_id, owner, Jsonb(entries)),
        ).fetchone()

    def exports(self, owner, batch_id, export_id=None):
        with self.connect() as conn:
            return conn.execute(
                """SELECT id, status, error, object_key, created_at, expires_at FROM batch_exports
                WHERE owner_id = %s AND batch_id IS NOT DISTINCT FROM %s::uuid AND expires_at > now()
                  AND (%s::uuid IS NULL OR id = %s)
                ORDER BY created_at DESC, id DESC LIMIT 10""",
                (owner, batch_id, export_id, export_id),
            ).fetchall()

    def claim_export(self):
        with self.connect() as conn:
            return conn.execute(
                """UPDATE batch_exports SET status = 'building', attempt_id = %s,
                       lease_until = now() + interval '10 minutes'
                WHERE id = (SELECT id FROM batch_exports WHERE expires_at > now()
                    AND (status = 'queued' OR (status = 'building' AND lease_until <= now()))
                    ORDER BY created_at, id LIMIT 1 FOR UPDATE SKIP LOCKED)
                RETURNING id, attempt_id, snapshot""",
                (uuid4(),),
            ).fetchone()

    def finish_export(self, export_id, attempt, key, error):
        with self.connect() as conn:
            conn.execute(
                """UPDATE batch_exports SET status = %s, object_key = %s, error = %s, lease_until = NULL
                WHERE id = %s AND attempt_id = %s AND status = 'building'""",
                ("failed" if error else "ready", None if error else key, error, export_id, attempt),
            )

    def claim(self, key, size):
        attempt = uuid4()
        with self.connect() as conn:
            row = conn.execute(
                """UPDATE files
                SET status = 'processing', attempts = attempts + 1, attempt_id = %s,
                    started_at = now(), queued_at = COALESCE(queued_at, uploaded_at, now()),
                    lease_until = now() + interval '180 seconds',
                    uploaded_at = CASE WHEN size = %s THEN COALESCE(uploaded_at, now()) ELSE uploaded_at END
                WHERE object_key = %s
                  AND (status IN ('uploading', 'queued')
                    OR (status = 'processing' AND lease_until <= now()))
                RETURNING *""",
                (attempt, size, key),
            ).fetchone()
            if row is not None:
                return row, False
            existing = conn.execute("SELECT status FROM files WHERE object_key = %s", (key,)).fetchone()
            return None, bool(existing and existing["status"] == "processing")

    def finish(self, row, result, error=None):
        with self.connect() as conn:
            owner = conn.execute(
                "SELECT owner_id, object_key, size FROM files WHERE id = %s AND attempt_id = %s AND status = 'processing' FOR UPDATE",
                (row["id"], row["attempt_id"]),
            ).fetchone()
            if owner is None:
                return False
            digest = None if error else result.get("sha256")
            if digest:
                conn.execute(
                    """INSERT INTO content_blobs (owner_id, sha256, object_key, size, source_etag)
                       VALUES (%s, %s, %s, %s, %s) ON CONFLICT (owner_id, sha256) DO NOTHING""",
                    (owner["owner_id"], digest, owner["object_key"], owner["size"], result.get("source_etag")),
                )
            updated = conn.execute(
                """UPDATE files
                SET content_sha256 = %s, status = %s, detected_type = %s, tags = %s, extracted_text = %s,
                    preview_key = %s, extracted_metadata = %s, processing_note = %s, processing_error = %s,
                    processed_at = now(), lease_until = NULL
                WHERE id = %s AND attempt_id = %s AND status = 'processing'""",
                (
                    digest, "failed" if error else "done", result.get("type"), result.get("tags", []),
                    result.get("text", ""), result.get("preview"), Jsonb(result.get("metadata", {})), result.get("note"),
                    error, row["id"], row["attempt_id"],
                ),
            ).rowcount == 1
            if updated and digest and result.get("source_etag"):
                conn.execute(
                    """INSERT INTO duplicate_cleanup (file_id, source_etag)
                       SELECT %s, %s FROM content_blobs
                       WHERE owner_id = %s AND sha256 = %s AND object_key <> %s
                       ON CONFLICT (file_id) DO NOTHING""",
                    (row["id"], result["source_etag"], owner["owner_id"], digest, owner["object_key"]),
                )
            return updated

    def dispatch_duplicate_cleanup(self, remove_duplicate):
        with self.connect() as conn:
            pending = conn.execute(
                """SELECT c.file_id, c.source_etag, f.object_key, f.size, f.content_sha256,
                          b.object_key AS canonical_key, b.source_etag AS canonical_etag
                   FROM duplicate_cleanup c
                   JOIN files f ON f.id = c.file_id AND f.status = 'done'
                   JOIN content_blobs b ON b.owner_id = f.owner_id AND b.sha256 = f.content_sha256
                   WHERE c.reclaimed_at IS NULL AND c.eligible_at <= clock_timestamp()
                     AND f.object_key <> b.object_key
                   ORDER BY c.eligible_at, c.file_id LIMIT 1 FOR UPDATE OF c SKIP LOCKED"""
            ).fetchone()
            if pending is None:
                return False
            # A crash after S3 deletion leaves the row pending for an idempotent retry.
            if remove_duplicate(pending):
                conn.execute("UPDATE duplicate_cleanup SET reclaimed_at = now() WHERE file_id = %s", (pending["file_id"],))
            else:
                conn.execute(
                    "UPDATE duplicate_cleanup SET eligible_at = now() + interval '5 minutes' WHERE file_id = %s",
                    (pending["file_id"],),
                )
            return True

    def release(self, row):
        with self.connect() as conn:
            conn.execute(
                """UPDATE files SET status = CASE WHEN attempt_failures >= 2 THEN 'failed' ELSE 'queued' END,
                    processing_error = CASE WHEN attempt_failures >= 2
                      THEN 'The worker could not finish after three attempts.' ELSE NULL END,
                    attempt_failures = attempt_failures + 1, lease_until = NULL
                WHERE id = %s AND attempt_id = %s AND status = 'processing'""",
                (row["id"], row["attempt_id"]),
            )

    def library(self, owner, limit, cursor, query, kind, tag, sort, direction):
        from psycopg import sql

        columns = {"name": "name", "type": "detected_type", "size": "size", "uploadedAt": "uploaded_at"}
        order = sql.SQL("ASC" if direction == "asc" else "DESC")
        comparison = sql.SQL(">" if direction == "asc" else "<")
        column = sql.Identifier(columns[sort])
        conditions = ["owner_id = %s", "status = 'done'", "removed_at IS NULL"]
        params = [owner]
        excerpt_terms = []
        if query:
            terms = re.findall(r'-?"[^"]*"|\S+', query)
            excerpt_terms = [term.strip('"') for term in terms
                             if not term.startswith("-") and term.lower() != "or" and term.strip('"')]
            text_match = "rootbox_file_search(name, detected_type, tags, extracted_text) @@ websearch_to_tsquery('pg_catalog.simple', %s)"
            params.append(query)
            if excerpt_terms and not re.search(r'(^|\s)-[^\s]|"|(\s|^)or(\s|$)', query, re.IGNORECASE):
                text_match = f"""({text_match} OR NOT EXISTS (
                    SELECT 1 FROM unnest(%s::text[]) AS keyword(term)
                    WHERE strpos(lower(concat_ws(' ', name, detected_type,
                        array_to_string(tags, ' '), extracted_text)), lower(keyword.term)) = 0
                ))"""
                params.append(excerpt_terms)
            conditions.append(text_match)
        for expression, value in (
            ("detected_type = %s", kind),
            ("tags @> ARRAY[%s]::text[]", tag),
        ):
            if value:
                conditions.append(expression)
                params.append(value)
        with self.connect() as conn:
            if cursor:
                row = conn.execute(
                    sql.SQL("SELECT {} AS sort_value FROM files WHERE owner_id = %s AND id = %s AND status = 'done'").format(column),
                    (owner, cursor),
                ).fetchone()
                if row is None or row["sort_value"] is None:
                    return []
                conditions.append(sql.SQL("({}, id) {} (%s, %s)").format(column, comparison))
                params.extend([row["sort_value"], cursor])
            where = sql.SQL(" AND ").join(
                sql.SQL(condition) if isinstance(condition, str) else condition for condition in conditions
            )
            return conn.execute(
                sql.SQL("""SELECT f.id, f.batch_id, f.name, f.size, f.created_at, f.uploaded_at, f.status,
                    f.detected_type, f.tags, f.preview_key, f.processing_note, f.processing_error,
                    f.attempts, f.extracted_metadata, ''::text AS extracted_text,
                    CASE WHEN hit.pos > 0 THEN
                        CASE WHEN hit.pos > 56 THEN '…' ELSE '' END ||
                        substr(f.extracted_text, greatest(hit.pos - 55, 1),
                               least(hit.pos - 1, 55) + hit.width + 75) ||
                        CASE WHEN hit.pos + hit.width + 75 <= char_length(f.extracted_text) THEN '…' ELSE '' END
                    END AS search_excerpt,
                    f.content_sha256 IS NOT NULL AND f.object_key <> b.object_key AS duplicate
                    FROM (SELECT * FROM files WHERE {} ORDER BY {} {}, id {} LIMIT %s) f
                    LEFT JOIN content_blobs b ON b.owner_id = f.owner_id AND b.sha256 = f.content_sha256
                    LEFT JOIN LATERAL (
                        SELECT strpos(lower(f.extracted_text), lower(keyword.term)) AS pos,
                               char_length(keyword.term) AS width
                        FROM unnest(%s::text[]) AS keyword(term)
                        WHERE strpos(lower(f.extracted_text), lower(keyword.term)) > 0
                        ORDER BY pos, width DESC
                        LIMIT 1
                    ) hit ON true
                    ORDER BY f.{} {}, f.id {}""").format(where, column, order, order, column, order, order),
                [*params, limit, excerpt_terms],
            ).fetchall()

    def library_facets(self, owner):
        with self.connect() as conn:
            return conn.execute(
                """SELECT count(*) AS total,
                   array(SELECT DISTINCT detected_type FROM files
                         WHERE owner_id = %s AND status = 'done' AND removed_at IS NULL AND detected_type IS NOT NULL
                         ORDER BY detected_type) AS types,
                   array(SELECT DISTINCT unnest(tags) AS tag FROM files
                         WHERE owner_id = %s AND status = 'done' AND removed_at IS NULL ORDER BY tag) AS tags
                   FROM files WHERE owner_id = %s AND status = 'done' AND removed_at IS NULL""",
                (owner, owner, owner),
            ).fetchone()

    def request_retry(self, owner, file_id):
        with self.connect() as conn:
            row = conn.execute(
                """UPDATE files SET status = 'queued', queued_at = now(), started_at = NULL,
                   processed_at = NULL, processing_error = NULL, attempt_failures = 0
                   WHERE owner_id = %s AND id = %s AND status = 'failed' AND removed_at IS NULL AND uploaded_at IS NOT NULL
                   RETURNING *""", (owner, file_id),
            ).fetchone()
            if row:
                conn.execute(
                    "INSERT INTO retry_outbox (file_id) VALUES (%s) ON CONFLICT DO NOTHING",
                    (file_id,),
                )
            return row

    def dispatch_retry(self, send):
        with self.connect() as conn:
            row = conn.execute(
                """SELECT r.file_id, f.object_key FROM retry_outbox r JOIN files f ON f.id = r.file_id
                   ORDER BY r.created_at LIMIT 1 FOR UPDATE OF r SKIP LOCKED"""
            ).fetchone()
            if row:
                send(row["object_key"])
                conn.execute("DELETE FROM retry_outbox WHERE file_id = %s", (row["file_id"],))

    def heartbeat(self, worker_id):
        with self.connect() as conn:
            conn.execute(
                """INSERT INTO worker_heartbeats VALUES (%s, now())
                   ON CONFLICT (id) DO UPDATE SET observed_at = EXCLUDED.observed_at""", (worker_id,),
            )
            conn.execute("DELETE FROM worker_heartbeats WHERE observed_at < now() - interval '1 day'")

    def metrics(self, owner):
        with self.connect() as conn:
            return conn.execute(
                """SELECT now() AS observed_at,
                   count(*) FILTER (WHERE status = 'queued') AS queued,
                   count(*) FILTER (WHERE status = 'processing' AND lease_until > now()) AS busy,
                   count(*) FILTER (WHERE status = 'done' AND processed_at > now() - interval '60 seconds') AS throughput,
                   avg(EXTRACT(epoch FROM started_at - COALESCE(queued_at, uploaded_at)))
                       FILTER (WHERE started_at > now() - interval '10 minutes') AS wait,
                   (SELECT count(*) FROM worker_heartbeats
                       WHERE observed_at > now() - interval '3 minutes') AS reporting_workers
                   FROM files WHERE owner_id = %s AND removed_at IS NULL""", (owner,),
            ).fetchone()
