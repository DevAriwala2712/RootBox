ALTER TABLE content_blobs ADD COLUMN source_etag text;

CREATE TABLE duplicate_cleanup (
    file_id uuid PRIMARY KEY REFERENCES files(id),
    source_etag text NOT NULL,
    eligible_at timestamptz NOT NULL DEFAULT (clock_timestamp() + interval '6 minutes'),
    reclaimed_at timestamptz
);

CREATE INDEX duplicate_cleanup_due_idx ON duplicate_cleanup (eligible_at, file_id)
    WHERE reclaimed_at IS NULL;
