ALTER TABLE project
 ADD COLUMN project_scope VARCHAR(10) NOT NULL DEFAULT 'TEAM' CHECK(project_scope IN ('PERSONAL','TEAM')),
 ADD COLUMN project_type VARCHAR(10) CHECK(project_type IN ('VIDEO','IMAGE','LECTURE','AUDIO')),
 ADD CONSTRAINT ck_personal_project_type CHECK(project_scope <> 'PERSONAL' OR project_type IS NOT NULL);

UPDATE project p SET project_type=CASE m.media_kind_code
 WHEN 'ORIGINAL_VIDEO' THEN 'VIDEO'
 WHEN 'ORIGINAL_IMAGE' THEN 'IMAGE'
 WHEN 'ORIGINAL_AUDIO' THEN 'AUDIO' END
FROM media_file m WHERE m.project_id=p.project_id AND m.is_current
 AND m.media_kind_code IN ('ORIGINAL_VIDEO','ORIGINAL_IMAGE','ORIGINAL_AUDIO');
