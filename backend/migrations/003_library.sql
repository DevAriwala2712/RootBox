CREATE TABLE content_blobs (
    owner_id text NOT NULL,
    sha256 text NOT NULL CHECK (sha256 ~ '^[0-9a-f]{64}$'),
    object_key text NOT NULL UNIQUE,
    size bigint NOT NULL CHECK (size > 0),
    PRIMARY KEY (owner_id, sha256)
);

ALTER TABLE files ADD COLUMN content_sha256 text,
    ADD FOREIGN KEY (owner_id, content_sha256) REFERENCES content_blobs (owner_id, sha256);
CREATE INDEX files_owner_completed_idx ON files (owner_id, uploaded_at DESC, id DESC) WHERE status = 'done';

CREATE FUNCTION rootbox_file_search(name text, kind text, tags text[], body text)
RETURNS tsvector LANGUAGE sql IMMUTABLE PARALLEL SAFE AS $$
    SELECT to_tsvector('pg_catalog.simple',
        coalesce(name, '') || ' ' || coalesce(kind, '') || ' ' ||
        coalesce(array_to_string(tags, ' '), '') || ' ' || coalesce(body, ''))
$$;
CREATE INDEX files_search_idx ON files USING gin (
    rootbox_file_search(name, detected_type, tags, extracted_text)
) WHERE status = 'done';
