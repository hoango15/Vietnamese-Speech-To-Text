-- Do not guess ownership for installations with legacy team data.
DO $$ BEGIN
 IF EXISTS(SELECT 1 FROM project WHERE project_scope='TEAM') OR
    EXISTS(SELECT 1 FROM app_user WHERE user_role_code='MANAGER') THEN
  RAISE EXCEPTION 'Map legacy TEAM projects and MANAGER accounts to companies before applying migration 008';
 END IF;
END $$;

INSERT INTO ref.user_role VALUES ('COMPANY_OWNER','Chu cong ty') ON CONFLICT DO NOTHING;
CREATE TABLE company (
 company_id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
 organization_id UUID NOT NULL REFERENCES organization(organization_id),
 company_name VARCHAR(200) NOT NULL CHECK(length(trim(company_name))>0),
 owner_user_id UUID NOT NULL UNIQUE REFERENCES app_user(user_id),
 created_at TIMESTAMPTZ NOT NULL DEFAULT now(), updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
 UNIQUE(organization_id,company_id),
 FOREIGN KEY(organization_id,owner_user_id) REFERENCES app_user(organization_id,user_id)
);
ALTER TABLE app_user
 ADD COLUMN company_id UUID,
 ADD COLUMN company_projects_enabled BOOLEAN NOT NULL DEFAULT true,
 ADD CONSTRAINT fk_user_company FOREIGN KEY(organization_id,company_id) REFERENCES company(organization_id,company_id),
 ADD CONSTRAINT uq_user_company UNIQUE(company_id,user_id);
ALTER TABLE company ADD CONSTRAINT fk_company_owner_membership
 FOREIGN KEY(company_id,owner_user_id) REFERENCES app_user(company_id,user_id) DEFERRABLE INITIALLY DEFERRED;
ALTER TABLE project ADD COLUMN company_id UUID,
 ADD CONSTRAINT fk_project_company FOREIGN KEY(organization_id,company_id) REFERENCES company(organization_id,company_id),
 ADD CONSTRAINT ck_project_company CHECK((project_scope='PERSONAL' AND company_id IS NULL) OR (project_scope='TEAM' AND company_id IS NOT NULL));
ALTER TABLE audit_log ADD COLUMN company_id UUID REFERENCES company(company_id);
CREATE INDEX ix_user_company ON app_user(company_id);
CREATE INDEX ix_project_company ON project(company_id,created_at DESC);
CREATE INDEX ix_audit_company ON audit_log(company_id,occurred_at DESC);
CREATE TRIGGER trg_company_updated BEFORE UPDATE ON company FOR EACH ROW EXECUTE FUNCTION fn_set_updated_at();
ALTER TABLE company ENABLE ROW LEVEL SECURITY;
CREATE POLICY pol_company_workspace ON company USING(organization_id=fn_current_organization_id())
 WITH CHECK(organization_id=fn_current_organization_id());
GRANT SELECT,INSERT,UPDATE,DELETE ON company TO role_app_api;

CREATE OR REPLACE FUNCTION fn_member_same_org() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF NOT EXISTS(SELECT 1 FROM project p JOIN app_user u ON u.organization_id=p.organization_id
  WHERE p.project_id=NEW.project_id AND u.user_id=NEW.user_id
  AND (p.project_scope='PERSONAL' OR (u.company_id=p.company_id AND u.company_projects_enabled))) THEN
  RAISE EXCEPTION 'Thanh vien phai cung cong ty va duoc phep tham gia du an';
 END IF;
 RETURN NEW;
END $$;
