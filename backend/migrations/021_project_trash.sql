-- Keep the original job identifier in the accounting ledger after project deletion.
ALTER TABLE resource_entry DROP CONSTRAINT resource_entry_job_id_fkey;
COMMENT ON COLUMN resource_entry.job_id IS 'Historical job identifier retained after project deletion';

CREATE INDEX ix_project_trash_expiry ON project(organization_id, deleted_at, project_id)
    WHERE deleted_at IS NOT NULL;

CREATE TABLE project_file_cleanup (
    organization_id UUID NOT NULL DEFAULT fn_current_organization_id() REFERENCES organization(organization_id),
    storage_key TEXT NOT NULL,
    retry_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    PRIMARY KEY (organization_id, storage_key)
);
ALTER TABLE project_file_cleanup ENABLE ROW LEVEL SECURITY;
CREATE POLICY pol_project_file_cleanup_org ON project_file_cleanup
    USING (organization_id=fn_current_organization_id());
GRANT SELECT, INSERT, UPDATE, DELETE ON project_file_cleanup TO role_app_api;
