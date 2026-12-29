CREATE TABLE voice_profile (
    voice_profile_id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    project_id UUID NOT NULL REFERENCES project(project_id) ON DELETE CASCADE,
    media_file_id UUID NOT NULL REFERENCES media_file(media_file_id) ON DELETE CASCADE,
    display_name TEXT NOT NULL CHECK (length(display_name) BETWEEN 1 AND 200),
    start_ms INTEGER NOT NULL CHECK (start_ms >= 0),
    end_ms INTEGER NOT NULL,
    enabled BOOLEAN NOT NULL DEFAULT true,
    status TEXT NOT NULL DEFAULT 'PENDING' CHECK (status IN ('PENDING','READY','FAILED')),
    registration_version INTEGER NOT NULL DEFAULT 1,
    embedding DOUBLE PRECISION[],
    encoder_version TEXT,
    error_message TEXT,
    created_by_user_id UUID REFERENCES app_user(user_id) ON DELETE SET NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    CHECK (end_ms - start_ms BETWEEN 5000 AND 30000),
    CHECK (status <> 'READY' OR (embedding IS NOT NULL AND array_length(embedding, 1) = 256 AND encoder_version IS NOT NULL))
);
CREATE INDEX voice_profile_project_idx ON voice_profile(project_id);
ALTER TABLE voice_profile ENABLE ROW LEVEL SECURITY;
CREATE POLICY voice_profile_workspace ON voice_profile
    USING (EXISTS (SELECT 1 FROM project p WHERE p.project_id = voice_profile.project_id
                  AND p.organization_id = fn_current_organization_id()))
    WITH CHECK (EXISTS (SELECT 1 FROM project p WHERE p.project_id = voice_profile.project_id
                       AND p.organization_id = fn_current_organization_id()));
GRANT SELECT, INSERT, UPDATE, DELETE ON voice_profile TO role_app_api;

ALTER TABLE speaker
    ADD COLUMN voice_profile_id UUID REFERENCES voice_profile(voice_profile_id) ON DELETE SET NULL,
    ADD COLUMN voice_similarity DOUBLE PRECISION CHECK (voice_similarity BETWEEN 0 AND 1),
    ADD COLUMN name_source TEXT NOT NULL DEFAULT 'manual' CHECK (name_source IN ('manual','anonymous','profile'));
