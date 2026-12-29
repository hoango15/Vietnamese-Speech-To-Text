ALTER TABLE organization ADD COLUMN season text NOT NULL DEFAULT 'default'
    CHECK (season IN ('default', 'tet', 'christmas'));
