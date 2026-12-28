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

-- Only new notifications are eligible. Never send historical inbox items.
ALTER TABLE notification ADD COLUMN mail_due timestamptz,
                         ADD COLUMN mail_attempts integer NOT NULL DEFAULT 0;
CREATE INDEX ix_notification_mail_due ON notification(mail_due) WHERE mail_due IS NOT NULL;
CREATE FUNCTION schedule_notification_mail() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    NEW.mail_attempts := 0;
    NEW.mail_due := CASE WHEN NEW.job_status IS NULL OR NEW.job_status IN ('SUCCEEDED','FAILED','CANCELED')
                         THEN clock_timestamp() END;
    RETURN NEW;
END $$;
CREATE TRIGGER schedule_notification_mail BEFORE INSERT OR UPDATE OF job_status ON notification
FOR EACH ROW EXECUTE FUNCTION schedule_notification_mail();
