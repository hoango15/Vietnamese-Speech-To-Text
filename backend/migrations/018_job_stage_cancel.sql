INSERT INTO ref.stage_status(stage_status_code, description)
VALUES ('CANCELED', 'Da huy') ON CONFLICT DO NOTHING;

UPDATE job_stage s
SET stage_status_code = 'CANCELED', finished_at = GREATEST(j.finished_at, s.started_at)
FROM processing_job j
WHERE j.job_id = s.job_id AND j.job_status_code = 'CANCELED'
  AND s.stage_status_code IN ('PENDING', 'RUNNING');
