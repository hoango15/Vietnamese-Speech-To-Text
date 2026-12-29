INSERT INTO ref.user_role VALUES ('MANAGER','Quan ly du an') ON CONFLICT DO NOTHING;
INSERT INTO ref.media_kind VALUES ('ORIGINAL_AUDIO','Audio goc'),('ORIGINAL_IMAGE','Anh goc') ON CONFLICT DO NOTHING;
INSERT INTO ref.export_kind VALUES ('TXT','Van ban thuan') ON CONFLICT DO NOTHING;

ALTER TABLE media_file ADD COLUMN file_name VARCHAR(512) NOT NULL DEFAULT 'media',
  ADD COLUMN is_current BOOLEAN NOT NULL DEFAULT false;
CREATE UNIQUE INDEX uq_media_current_source ON media_file(project_id) WHERE is_current;
ALTER TABLE transcript ADD COLUMN revision INTEGER NOT NULL DEFAULT 1;
ALTER TABLE processing_job ADD COLUMN job_kind VARCHAR(20) NOT NULL DEFAULT 'TRANSCRIBE'
  CHECK (job_kind IN ('TRANSCRIBE','OCR','BURN_IN'));
ALTER TABLE export_file ALTER COLUMN transcript_id DROP NOT NULL;
ALTER TABLE export_file ADD COLUMN file_name VARCHAR(512) NOT NULL DEFAULT 'export',
  ADD COLUMN source VARCHAR(20) NOT NULL DEFAULT 'transcript' CHECK(source IN ('transcript','minutes','ocr'));

CREATE TABLE project_member (
  project_id UUID NOT NULL REFERENCES project(project_id) ON DELETE CASCADE,
  user_id UUID NOT NULL REFERENCES app_user(user_id) ON DELETE CASCADE,
  permission VARCHAR(10) NOT NULL DEFAULT 'EDITOR' CHECK(permission IN ('EDITOR','VIEWER')),
  added_by_user_id UUID REFERENCES app_user(user_id), created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY(project_id,user_id)
);
CREATE INDEX ix_project_member_user ON project_member(user_id,project_id);
CREATE FUNCTION fn_member_same_org() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF NOT EXISTS(SELECT 1 FROM project p JOIN app_user u ON u.organization_id=p.organization_id
   WHERE p.project_id=NEW.project_id AND u.user_id=NEW.user_id) THEN
  RAISE EXCEPTION 'Thanh vien va du an phai cung to chuc';
 END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER trg_member_same_org BEFORE INSERT OR UPDATE ON project_member
FOR EACH ROW EXECUTE FUNCTION fn_member_same_org();

CREATE TABLE ocr_document (
 ocr_document_id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
 project_id UUID NOT NULL REFERENCES project(project_id), media_file_id UUID NOT NULL REFERENCES media_file(media_file_id),
 revision INTEGER NOT NULL DEFAULT 1 CHECK(revision>0), document_text TEXT NOT NULL,
 language_code VARCHAR(20) NOT NULL DEFAULT 'vie+eng', created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
 is_current BOOLEAN NOT NULL DEFAULT true,
 FOREIGN KEY(project_id,media_file_id) REFERENCES media_file(project_id,media_file_id)
);
CREATE UNIQUE INDEX uq_ocr_current ON ocr_document(project_id) WHERE is_current;
CREATE TABLE ocr_version (
 ocr_version_id UUID PRIMARY KEY DEFAULT gen_random_uuid(), ocr_document_id UUID NOT NULL REFERENCES ocr_document(ocr_document_id),
 revision INTEGER NOT NULL, document_text TEXT NOT NULL, created_by_user_id UUID REFERENCES app_user(user_id),
 created_at TIMESTAMPTZ NOT NULL DEFAULT now(), UNIQUE(ocr_document_id,revision)
);
CREATE TABLE transcript_snapshot (
 snapshot_id UUID PRIMARY KEY DEFAULT gen_random_uuid(), transcript_id UUID NOT NULL REFERENCES transcript(transcript_id),
 revision INTEGER NOT NULL, segments JSONB NOT NULL, created_by_user_id UUID REFERENCES app_user(user_id),
 created_at TIMESTAMPTZ NOT NULL DEFAULT now(), UNIQUE(transcript_id,revision)
);
CREATE TABLE notification (
 notification_id UUID PRIMARY KEY DEFAULT gen_random_uuid(), user_id UUID NOT NULL REFERENCES app_user(user_id),
 project_id UUID REFERENCES project(project_id), title VARCHAR(200) NOT NULL, body TEXT NOT NULL DEFAULT '',
 is_read BOOLEAN NOT NULL DEFAULT false, created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX ix_notification_user ON notification(user_id,created_at DESC);

ALTER TABLE project_member ENABLE ROW LEVEL SECURITY;
CREATE POLICY pol_project_member_org ON project_member USING (
 EXISTS(SELECT 1 FROM project p WHERE p.project_id=project_member.project_id
 AND p.organization_id=fn_current_organization_id())) WITH CHECK (
 EXISTS(SELECT 1 FROM project p WHERE p.project_id=project_member.project_id
 AND p.organization_id=fn_current_organization_id()));
ALTER TABLE ocr_document ENABLE ROW LEVEL SECURITY;
CREATE POLICY pol_ocr_org ON ocr_document USING (
 EXISTS(SELECT 1 FROM project p WHERE p.project_id=ocr_document.project_id
 AND p.organization_id=fn_current_organization_id()));
ALTER TABLE ocr_version ENABLE ROW LEVEL SECURITY;
CREATE POLICY pol_ocr_version_org ON ocr_version USING (
 EXISTS(SELECT 1 FROM ocr_document d WHERE d.ocr_document_id=ocr_version.ocr_document_id));
ALTER TABLE transcript_snapshot ENABLE ROW LEVEL SECURITY;
CREATE POLICY pol_snapshot_org ON transcript_snapshot USING (
 EXISTS(SELECT 1 FROM transcript t WHERE t.transcript_id=transcript_snapshot.transcript_id));
ALTER TABLE notification ENABLE ROW LEVEL SECURITY;
CREATE POLICY pol_notification_org ON notification USING (
 EXISTS(SELECT 1 FROM app_user u WHERE u.user_id=notification.user_id
 AND u.organization_id=fn_current_organization_id()));

GRANT SELECT,INSERT,UPDATE,DELETE ON organization,app_user,project,project_member,media_file,upload_session,
 processing_job,job_stage,job_event,speaker,transcript,transcript_segment,transcript_word,transcript_snapshot,
 minutes,minutes_topic,minutes_decision,action_item,minutes_source_segment,export_file,glossary,glossary_term,
 glossary_term_alias,refresh_token,ocr_document,ocr_version,notification TO role_app_api;
GRANT SELECT,INSERT ON audit_log TO role_app_api;
GRANT USAGE ON ALL SEQUENCES IN SCHEMA public TO role_app_api;

