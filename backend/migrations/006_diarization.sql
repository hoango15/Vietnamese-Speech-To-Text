ALTER TABLE processing_job ADD COLUMN IF NOT EXISTS is_diarization_requested boolean NOT NULL DEFAULT false;
