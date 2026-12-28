ALTER TABLE notification
    ADD COLUMN job_id uuid UNIQUE REFERENCES processing_job(job_id) ON DELETE CASCADE,
    ADD COLUMN job_status text CHECK (job_status IN ('QUEUED','RUNNING','SUCCEEDED','FAILED','CANCELED'));
