-- Apply once to an existing Thanh Am database. Existing OTP tables are preserved.
BEGIN;
DO $otp$
BEGIN
IF to_regclass('public.email_challenge') IS NULL THEN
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
END IF;
IF to_regclass('public.password_reset') IS NULL THEN
CREATE TABLE password_reset (
    user_id uuid PRIMARY KEY REFERENCES app_user(user_id) ON DELETE CASCADE,
    digest text NOT NULL,
    issued_at timestamptz NOT NULL DEFAULT now(),
    attempts integer NOT NULL DEFAULT 0,
    window_start timestamptz NOT NULL DEFAULT now(),
    requests integer NOT NULL DEFAULT 1
);
ALTER TABLE password_reset ENABLE ROW LEVEL SECURITY;
CREATE POLICY reset_owner ON password_reset USING (
    EXISTS (SELECT 1 FROM app_user u WHERE u.user_id=password_reset.user_id
            AND u.organization_id=current_setting('app.current_organization_id')::uuid)
);
GRANT SELECT,INSERT,UPDATE,DELETE ON password_reset TO role_app_api;
END IF;
END
$otp$;
COMMIT;
