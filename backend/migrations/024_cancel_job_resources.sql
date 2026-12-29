ALTER TABLE resource_entry DROP CONSTRAINT resource_entry_job_id_key;

CREATE UNIQUE INDEX uq_resource_job_usage ON resource_entry(job_id)
    WHERE entry_kind IN ('PROCESS', 'FREE');
CREATE UNIQUE INDEX uq_resource_job_cancel ON resource_entry(job_id)
    WHERE entry_kind = 'JOB_CANCEL';

ALTER TABLE resource_entry DROP CONSTRAINT ck_resource_entry_amount;
ALTER TABLE resource_entry ADD CONSTRAINT ck_resource_entry_amount CHECK (
    (entry_kind='ADMIN_CREDIT' AND amount>0 AND payment_id IS NULL AND job_id IS NULL
        AND adjustment_request_id IS NOT NULL AND adjustment_actor_id IS NOT NULL AND adjustment_reason IS NOT NULL)
    OR (adjustment_request_id IS NULL AND adjustment_actor_id IS NULL AND adjustment_reason IS NULL AND (
        (entry_kind IN ('TOPUP','REFUND_RELEASE') AND amount>0 AND payment_id IS NOT NULL AND job_id IS NULL)
        OR (entry_kind='REFUND_DEBIT' AND amount<0 AND payment_id IS NOT NULL AND job_id IS NULL)
        OR (entry_kind='PROCESS' AND amount<0 AND job_id IS NOT NULL AND payment_id IS NULL)
        OR (entry_kind='FREE' AND amount=0 AND job_id IS NOT NULL AND payment_id IS NULL)
        OR (entry_kind='JOB_CANCEL' AND amount>=0 AND job_id IS NOT NULL AND payment_id IS NULL))));
