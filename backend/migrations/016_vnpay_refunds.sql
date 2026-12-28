ALTER TABLE payment
    ADD COLUMN refund_status TEXT CHECK (refund_status IN ('IN_REVIEW','PROCESSING','SUCCESS','FAILED')),
    ADD COLUMN refund_request_id UUID UNIQUE,
    ADD COLUMN refund_requested_by UUID,
    ADD COLUMN refund_response_id TEXT,
    ADD COLUMN refund_response_code TEXT,
    ADD COLUMN refund_transaction_no TEXT,
    ADD COLUMN refund_updated_at TIMESTAMPTZ,
    ADD CONSTRAINT fk_payment_refund_admin FOREIGN KEY (organization_id,refund_requested_by)
        REFERENCES app_user(organization_id,user_id),
    ADD CONSTRAINT ck_payment_refund CHECK (
        (refund_status IS NULL AND refund_request_id IS NULL AND refund_requested_by IS NULL AND refund_updated_at IS NULL)
        OR (refund_status IS NOT NULL AND refund_request_id IS NOT NULL AND refund_requested_by IS NOT NULL
            AND refund_updated_at IS NOT NULL AND vnp_payment_status='SUCCESS'));

ALTER TABLE resource_entry
    DROP CONSTRAINT resource_entry_payment_id_key,
    DROP CONSTRAINT resource_entry_entry_kind_check,
    DROP CONSTRAINT resource_entry_check,
    ADD CONSTRAINT uq_resource_entry_payment_kind UNIQUE (payment_id,entry_kind),
    ADD CONSTRAINT ck_resource_entry_amount CHECK (
        (entry_kind IN ('TOPUP','REFUND_RELEASE') AND amount>0 AND payment_id IS NOT NULL AND job_id IS NULL)
        OR (entry_kind='REFUND_DEBIT' AND amount<0 AND payment_id IS NOT NULL AND job_id IS NULL)
        OR (entry_kind='PROCESS' AND amount<0 AND job_id IS NOT NULL AND payment_id IS NULL)
        OR (entry_kind='FREE' AND amount=0 AND job_id IS NOT NULL AND payment_id IS NULL));
COMMENT ON TABLE resource_entry IS 'Append-only points ledger for top-ups, refund debits and releases, and job usage';
