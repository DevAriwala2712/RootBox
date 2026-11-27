ALTER TABLE files ADD COLUMN started_at timestamptz,
    ADD COLUMN queued_at timestamptz,
    ADD COLUMN attempt_failures integer NOT NULL DEFAULT 0;

CREATE TABLE retry_outbox (
    file_id uuid PRIMARY KEY REFERENCES files(id),
    created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE worker_heartbeats (
    id uuid PRIMARY KEY,
    observed_at timestamptz NOT NULL
);
