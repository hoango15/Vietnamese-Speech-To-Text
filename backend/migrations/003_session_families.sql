ALTER TABLE refresh_token ADD COLUMN session_family_id UUID NOT NULL DEFAULT gen_random_uuid();
CREATE INDEX ix_refresh_session_family ON refresh_token(session_family_id);

