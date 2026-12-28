CREATE TABLE resource_wallet (
    wallet_id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    organization_id UUID NOT NULL DEFAULT fn_current_organization_id() REFERENCES organization(organization_id),
    user_id UUID UNIQUE,
    company_id UUID UNIQUE,
    balance BIGINT NOT NULL DEFAULT 0 CHECK (balance >= 0),
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    UNIQUE (organization_id, wallet_id),
    CHECK ((user_id IS NOT NULL) <> (company_id IS NOT NULL)),
    FOREIGN KEY (organization_id,user_id) REFERENCES app_user(organization_id,user_id),
    FOREIGN KEY (organization_id,company_id) REFERENCES company(organization_id,company_id)
);

CREATE TABLE resource_daily_usage (
    organization_id UUID NOT NULL DEFAULT fn_current_organization_id() REFERENCES organization(organization_id),
    user_id UUID NOT NULL,
    usage_date DATE NOT NULL,
    used INTEGER NOT NULL DEFAULT 0 CHECK (used BETWEEN 0 AND 3),
    PRIMARY KEY (user_id,usage_date),
    FOREIGN KEY (organization_id,user_id) REFERENCES app_user(organization_id,user_id)
);

ALTER TABLE payment
    ADD COLUMN payment_kind TEXT NOT NULL DEFAULT 'PROCESSING' CHECK (payment_kind IN ('PROCESSING','TOPUP')),
    ADD COLUMN wallet_id UUID,
    ADD COLUMN package_code TEXT,
    ADD COLUMN credit_amount BIGINT,
    ADD COLUMN topup_request_id UUID,
    ADD CONSTRAINT uq_topup_request UNIQUE (user_id,topup_request_id),
    ADD CONSTRAINT fk_payment_wallet FOREIGN KEY (organization_id,wallet_id)
        REFERENCES resource_wallet(organization_id,wallet_id),
    ADD CONSTRAINT ck_payment_resources CHECK (
        (payment_kind='PROCESSING' AND wallet_id IS NULL AND package_code IS NULL AND credit_amount IS NULL AND topup_request_id IS NULL)
        OR (payment_kind='TOPUP' AND wallet_id IS NOT NULL AND package_code IS NOT NULL AND credit_amount>0
            AND credit_amount IS NOT NULL AND topup_request_id IS NOT NULL
            AND project_id IS NULL AND media_file_id IS NULL AND job_id IS NULL));

CREATE TABLE resource_entry (
    entry_id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    organization_id UUID NOT NULL DEFAULT fn_current_organization_id() REFERENCES organization(organization_id),
    wallet_id UUID NOT NULL,
    user_id UUID NOT NULL,
    payment_id UUID UNIQUE REFERENCES payment(payment_id),
    job_id UUID UNIQUE REFERENCES processing_job(job_id),
    entry_kind TEXT NOT NULL CHECK (entry_kind IN ('TOPUP','PROCESS','FREE')),
    amount BIGINT NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    FOREIGN KEY (organization_id,wallet_id) REFERENCES resource_wallet(organization_id,wallet_id),
    FOREIGN KEY (organization_id,user_id) REFERENCES app_user(organization_id,user_id),
    CHECK ((entry_kind='TOPUP' AND amount>0 AND payment_id IS NOT NULL AND job_id IS NULL)
        OR (entry_kind='PROCESS' AND amount<0 AND job_id IS NOT NULL AND payment_id IS NULL)
        OR (entry_kind='FREE' AND amount=0 AND job_id IS NOT NULL AND payment_id IS NULL))
);
CREATE INDEX ix_resource_history ON resource_entry(wallet_id,created_at DESC);

ALTER TABLE resource_wallet ENABLE ROW LEVEL SECURITY;
CREATE POLICY pol_resource_wallet_tenant ON resource_wallet
    USING (organization_id=fn_current_organization_id()) WITH CHECK (organization_id=fn_current_organization_id());
ALTER TABLE resource_daily_usage ENABLE ROW LEVEL SECURITY;
CREATE POLICY pol_resource_daily_tenant ON resource_daily_usage
    USING (organization_id=fn_current_organization_id()) WITH CHECK (organization_id=fn_current_organization_id());
ALTER TABLE resource_entry ENABLE ROW LEVEL SECURITY;
CREATE POLICY pol_resource_entry_tenant ON resource_entry
    USING (organization_id=fn_current_organization_id()) WITH CHECK (organization_id=fn_current_organization_id());
GRANT SELECT,INSERT,UPDATE ON resource_wallet,resource_daily_usage TO role_app_api;
GRANT SELECT,INSERT ON resource_entry TO role_app_api;
COMMENT ON TABLE resource_wallet IS 'Durable Redis-points balance: personal or shared company wallet';
COMMENT ON TABLE resource_entry IS 'Append-only points ledger; one credit per payment and one usage per job';
