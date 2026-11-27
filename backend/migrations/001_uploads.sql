CREATE TABLE upload_batches (
    id uuid PRIMARY KEY,
    owner_id text NOT NULL,
    created_at timestamptz NOT NULL DEFAULT now(),
    UNIQUE (id, owner_id)
);

CREATE TABLE files (
    id uuid PRIMARY KEY,
    batch_id uuid NOT NULL,
    owner_id text NOT NULL,
    object_key text NOT NULL UNIQUE,
    name text NOT NULL,
    size bigint NOT NULL CHECK (size BETWEEN 1 AND 100000000),
    status text NOT NULL DEFAULT 'uploading'
        CHECK (status IN ('uploading', 'queued', 'processing', 'done', 'failed')),
    created_at timestamptz NOT NULL DEFAULT now(),
    uploaded_at timestamptz,
    FOREIGN KEY (batch_id, owner_id) REFERENCES upload_batches (id, owner_id)
);

CREATE INDEX files_owner_created_idx ON files (owner_id, created_at DESC, id DESC);
