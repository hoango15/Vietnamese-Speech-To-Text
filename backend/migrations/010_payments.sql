-- Adapted from docs.zip/008_payments.sql; 008 is already used by companies.
CREATE TABLE payment (
    payment_id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    organization_id UUID NOT NULL DEFAULT fn_current_organization_id() REFERENCES organization(organization_id),
    user_id UUID NOT NULL REFERENCES app_user(user_id),
    project_id UUID REFERENCES project(project_id) ON DELETE SET NULL,
    media_file_id UUID REFERENCES media_file(media_file_id) ON DELETE SET NULL,
    job_id UUID UNIQUE REFERENCES processing_job(job_id) ON DELETE SET NULL,
    job_options JSONB NOT NULL,
    amount BIGINT NOT NULL CHECK (amount >= 100),
    currency TEXT NOT NULL DEFAULT 'VND' CHECK (currency = 'VND'),
    order_info TEXT NOT NULL,
    vnp_txn_ref TEXT NOT NULL UNIQUE,
    payment_url TEXT NOT NULL,
    vnp_transaction_no TEXT,
    vnp_response_code TEXT,
    vnp_payment_status TEXT NOT NULL DEFAULT 'PENDING' CHECK (vnp_payment_status IN ('PENDING', 'SUCCESS', 'FAILED')),
    vnp_pay_date TEXT,
    vnp_bank_code TEXT,
    expires_at TIMESTAMPTZ NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX ix_payment_user_history ON payment(user_id, created_at DESC);
CREATE INDEX ix_payment_source ON payment(media_file_id);
ALTER TABLE payment ENABLE ROW LEVEL SECURITY;
CREATE POLICY pol_payment_tenant ON payment
    USING (organization_id = fn_current_organization_id())
    WITH CHECK (organization_id = fn_current_organization_id());
GRANT SELECT, INSERT, UPDATE ON payment TO role_app_api;
COMMENT ON TABLE payment IS 'VNPAY orders; server-priced processing options and IPN-confirmed status';
