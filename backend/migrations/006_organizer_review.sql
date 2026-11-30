ALTER TABLE upload_batches
    ADD COLUMN organizer_review jsonb NOT NULL DEFAULT '{}',
    ADD COLUMN organizer_revision integer NOT NULL DEFAULT 0;

CREATE INDEX upload_batches_owner_created_idx ON upload_batches (owner_id, created_at DESC, id DESC);
CREATE INDEX files_batch_idx ON files (batch_id, created_at, id);
