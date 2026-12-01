ALTER TABLE batch_exports ALTER COLUMN batch_id DROP NOT NULL,
    ADD COLUMN request_id uuid,
    ADD COLUMN selected_ids uuid[],
    ADD CONSTRAINT export_scope CHECK (
        (batch_id IS NOT NULL AND request_id IS NULL AND selected_ids IS NULL)
        OR (batch_id IS NULL AND request_id IS NOT NULL AND cardinality(selected_ids) > 0 AND selected_ids IS NOT NULL)
    ),
    ADD UNIQUE (owner_id, request_id);
