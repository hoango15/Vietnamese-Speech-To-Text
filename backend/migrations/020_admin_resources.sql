CREATE TABLE resource_package_override (
    organization_id UUID NOT NULL DEFAULT fn_current_organization_id() REFERENCES organization(organization_id),
    code TEXT NOT NULL,
    name TEXT NOT NULL,
    audience TEXT NOT NULL CHECK (audience IN ('PERSONAL','BUSINESS')),
    package_kind TEXT NOT NULL CHECK (package_kind IN ('TOPUP','SERVICE')),
    amount_vnd BIGINT NOT NULL CHECK (amount_vnd BETWEEN 1000 AND 100000000),
    enabled BOOLEAN NOT NULL DEFAULT true,
    PRIMARY KEY (organization_id,code)
);
ALTER TABLE resource_package_override ENABLE ROW LEVEL SECURITY;
CREATE POLICY resource_package_tenant ON resource_package_override
    USING (organization_id=fn_current_organization_id()) WITH CHECK (organization_id=fn_current_organization_id());
GRANT SELECT,INSERT,UPDATE ON resource_package_override TO role_app_api;

ALTER TABLE resource_entry ADD COLUMN adjustment_request_id UUID,
    ADD COLUMN adjustment_actor_id UUID,
    ADD COLUMN adjustment_reason TEXT,
    ADD CONSTRAINT resource_adjustment_actor FOREIGN KEY (organization_id,adjustment_actor_id)
        REFERENCES app_user(organization_id,user_id),
    ADD CONSTRAINT resource_adjustment_request UNIQUE (organization_id,adjustment_request_id),
    DROP CONSTRAINT ck_resource_entry_amount;
ALTER TABLE resource_entry ADD CONSTRAINT ck_resource_entry_amount CHECK (
    (entry_kind='ADMIN_CREDIT' AND amount>0 AND payment_id IS NULL AND job_id IS NULL
        AND adjustment_request_id IS NOT NULL AND adjustment_actor_id IS NOT NULL AND adjustment_reason IS NOT NULL)
    OR (adjustment_request_id IS NULL AND adjustment_actor_id IS NULL AND adjustment_reason IS NULL AND (
        (entry_kind IN ('TOPUP','REFUND_RELEASE') AND amount>0 AND payment_id IS NOT NULL AND job_id IS NULL)
        OR (entry_kind='REFUND_DEBIT' AND amount<0 AND payment_id IS NOT NULL AND job_id IS NULL)
        OR (entry_kind='PROCESS' AND amount<0 AND job_id IS NOT NULL AND payment_id IS NULL)
        OR (entry_kind='FREE' AND amount=0 AND job_id IS NOT NULL AND payment_id IS NULL))));
