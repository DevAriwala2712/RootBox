ALTER TABLE files
    ADD COLUMN detected_type text,
    ADD COLUMN tags text[] NOT NULL DEFAULT '{}',
    ADD COLUMN extracted_text text NOT NULL DEFAULT '',
    ADD COLUMN preview_key text,
    ADD COLUMN processing_note text,
    ADD COLUMN processing_error text,
    ADD COLUMN attempts integer NOT NULL DEFAULT 0,
    ADD COLUMN attempt_id uuid,
    ADD COLUMN lease_until timestamptz,
    ADD COLUMN processed_at timestamptz;
ALTER TABLE files ADD COLUMN extracted_metadata jsonb NOT NULL DEFAULT '{}';
