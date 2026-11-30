ALTER TABLE files
    ADD COLUMN removed_at timestamptz,
    ADD COLUMN revision_of uuid REFERENCES files(id);
