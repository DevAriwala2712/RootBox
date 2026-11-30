CREATE TABLE batch_exports (
    id uuid PRIMARY KEY,
    batch_id uuid NOT NULL,
    owner_id text NOT NULL,
    snapshot jsonb NOT NULL,
    status text NOT NULL DEFAULT 'queued' CHECK (status IN ('queued', 'building', 'ready', 'failed')),
    attempt_id uuid,
    lease_until timestamptz,
    object_key text,
    error text,
    created_at timestamptz NOT NULL DEFAULT now(),
    expires_at timestamptz NOT NULL DEFAULT now() + interval '1 day',
    FOREIGN KEY (batch_id, owner_id) REFERENCES upload_batches (id, owner_id)
);

CREATE INDEX batch_exports_pending_idx ON batch_exports (created_at, id)
    WHERE status IN ('queued', 'building');
CREATE INDEX batch_exports_batch_idx ON batch_exports (batch_id, created_at DESC, id DESC);
