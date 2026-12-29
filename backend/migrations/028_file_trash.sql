ALTER TABLE media_file ADD COLUMN trashed_at timestamptz;
ALTER TABLE export_file ADD COLUMN trashed_at timestamptz;
ALTER TABLE media_file ADD CONSTRAINT trashed_media_not_current CHECK (trashed_at IS NULL OR NOT is_current);
GRANT UPDATE (trashed_at) ON export_file TO role_app_api;
