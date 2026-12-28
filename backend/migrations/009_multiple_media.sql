-- Each original keeps its own results; is_current on media remains the default selection.
ALTER TABLE transcript ADD COLUMN media_file_id UUID,
 ADD CONSTRAINT fk_transcript_media FOREIGN KEY(project_id,media_file_id) REFERENCES media_file(project_id,media_file_id);
ALTER TABLE speaker ADD COLUMN media_file_id UUID,
 ADD CONSTRAINT fk_speaker_media FOREIGN KEY(project_id,media_file_id) REFERENCES media_file(project_id,media_file_id);
ALTER TABLE export_file ADD COLUMN media_file_id UUID,
 ADD CONSTRAINT fk_export_media FOREIGN KEY(project_id,media_file_id) REFERENCES media_file(project_id,media_file_id);

UPDATE transcript t SET media_file_id=j.media_file_id FROM processing_job j WHERE t.job_id=j.job_id;
UPDATE transcript t SET media_file_id=m.media_file_id FROM media_file m
 WHERE t.project_id=m.project_id AND t.job_id IS NULL AND t.is_current AND m.is_current;

DROP INDEX uq_transcript_current_per_project;
CREATE OR REPLACE FUNCTION fn_single_current_transcript() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF NEW.media_file_id IS NULL THEN
  IF NEW.job_id IS NOT NULL THEN
   SELECT media_file_id INTO NEW.media_file_id FROM processing_job WHERE job_id=NEW.job_id;
  END IF;
 END IF;
 IF NEW.is_current THEN
  UPDATE transcript SET is_current=false WHERE project_id=NEW.project_id
   AND media_file_id IS NOT DISTINCT FROM NEW.media_file_id AND transcript_id<>NEW.transcript_id AND is_current;
 END IF;
 RETURN NEW;
END $$;
-- Preserve restored versions; only initialize sources without a current transcript.
UPDATE transcript t SET is_current=true FROM (
 SELECT DISTINCT ON(project_id,media_file_id) transcript_id FROM transcript candidate
 WHERE media_file_id IS NOT NULL AND NOT EXISTS (
  SELECT 1 FROM transcript selected WHERE selected.project_id=candidate.project_id
   AND selected.media_file_id=candidate.media_file_id AND selected.is_current
 )
 ORDER BY project_id,media_file_id,version_no DESC
) latest WHERE t.transcript_id=latest.transcript_id;
CREATE UNIQUE INDEX uq_transcript_current_source ON transcript(project_id,media_file_id) NULLS NOT DISTINCT WHERE is_current;

DROP INDEX uq_ocr_current;
UPDATE ocr_document SET is_current=false;
UPDATE ocr_document d SET is_current=true FROM (
 SELECT DISTINCT ON(project_id,media_file_id) ocr_document_id FROM ocr_document
 ORDER BY project_id,media_file_id,created_at DESC,ocr_document_id DESC
) latest WHERE d.ocr_document_id=latest.ocr_document_id;
CREATE UNIQUE INDEX uq_ocr_current_source ON ocr_document(project_id,media_file_id) WHERE is_current;

UPDATE speaker s SET media_file_id=links.media_file_id FROM (
 SELECT ts.speaker_id,(array_agg(DISTINCT t.media_file_id))[1] AS media_file_id
 FROM transcript_segment ts JOIN transcript t USING(transcript_id)
 WHERE ts.speaker_id IS NOT NULL GROUP BY ts.speaker_id
 HAVING count(DISTINCT t.media_file_id)=1 AND bool_and(t.media_file_id IS NOT NULL)
) links WHERE s.speaker_id=links.speaker_id;
UPDATE speaker s SET media_file_id=m.media_file_id FROM media_file m
 WHERE s.project_id=m.project_id AND m.is_current AND s.media_file_id IS NULL
 AND NOT EXISTS(SELECT 1 FROM transcript_segment ts WHERE ts.speaker_id=s.speaker_id);
UPDATE export_file e SET media_file_id=t.media_file_id FROM transcript t WHERE e.transcript_id=t.transcript_id;
UPDATE export_file e SET media_file_id=d.media_file_id FROM audit_log a,ocr_document d
 WHERE e.source='ocr' AND a.action_name='EXPORT' AND a.change_detail->>'export_file_id'=e.export_file_id::text
 AND a.change_detail->>'ocr_document_id'=d.ocr_document_id::text AND d.project_id=e.project_id;
CREATE INDEX ix_transcript_media ON transcript(project_id,media_file_id);
CREATE INDEX ix_speaker_media ON speaker(project_id,media_file_id);
CREATE INDEX ix_export_media ON export_file(project_id,media_file_id);
