CREATE TABLE email_challenge (
    challenge_id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    organization_id UUID NOT NULL DEFAULT fn_current_organization_id() REFERENCES organization(organization_id),
    email TEXT NOT NULL,
    purpose TEXT NOT NULL CHECK (purpose IN ('REGISTER', 'PASSWORD_RESET')),
    user_id UUID REFERENCES app_user(user_id),
    full_name TEXT,
    password_hash TEXT,
    code_hash TEXT,
    delivery_id UUID,
    expires_at TIMESTAMPTZ,
    consumed_at TIMESTAMPTZ,
    failed_attempts INTEGER NOT NULL DEFAULT 0 CHECK (failed_attempts >= 0),
    sent_count INTEGER NOT NULL DEFAULT 0 CHECK (sent_count >= 0),
    window_started_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    last_sent_at TIMESTAMPTZ,
    reset_token_hash TEXT,
    reset_expires_at TIMESTAMPTZ,
    UNIQUE (organization_id, email, purpose)
);
ALTER TABLE email_challenge ENABLE ROW LEVEL SECURITY;
CREATE POLICY pol_email_challenge_tenant ON email_challenge
    USING (organization_id = fn_current_organization_id())
    WITH CHECK (organization_id = fn_current_organization_id());
GRANT SELECT, INSERT, UPDATE ON email_challenge TO role_app_api;
