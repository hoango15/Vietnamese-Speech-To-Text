CREATE TABLE IF NOT EXISTS bookmark (
 bookmark_id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
 project_id UUID NOT NULL REFERENCES project(project_id) ON DELETE CASCADE,
 media_file_id UUID NOT NULL,
 user_id UUID NOT NULL REFERENCES app_user(user_id) ON DELETE CASCADE,
 timestamp_ms dom_ms NOT NULL,
 note TEXT NOT NULL DEFAULT '' CHECK(char_length(note)<=2000),
 created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
 updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
 FOREIGN KEY(project_id,media_file_id) REFERENCES media_file(project_id,media_file_id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS ix_bookmark_user_source ON bookmark(user_id,project_id,media_file_id,timestamp_ms);

ALTER TABLE bookmark ENABLE ROW LEVEL SECURITY;
DO $$
BEGIN
 IF NOT EXISTS(SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='bookmark' AND policyname='pol_bookmark_org') THEN
  CREATE POLICY pol_bookmark_org ON bookmark USING (
   EXISTS(SELECT 1 FROM project p JOIN app_user u ON u.organization_id=p.organization_id
    WHERE p.project_id=bookmark.project_id AND u.user_id=bookmark.user_id
    AND p.organization_id=fn_current_organization_id())) WITH CHECK (
   EXISTS(SELECT 1 FROM project p JOIN app_user u ON u.organization_id=p.organization_id
    WHERE p.project_id=bookmark.project_id AND u.user_id=bookmark.user_id
    AND p.organization_id=fn_current_organization_id()));
 END IF;
END $$;

GRANT SELECT,INSERT,UPDATE,DELETE ON bookmark TO role_app_api;
