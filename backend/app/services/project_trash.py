import logging

import psycopg

from ..core import config
from ..core.db import all_rows, audit, connection

logger = logging.getLogger(__name__)


def purge_project(conn, project_id, user_id=None):
    """Remove a trashed project whose row is locked in the current transaction."""
    conn.execute('''INSERT INTO project_file_cleanup(storage_key)
        SELECT storage_key FROM media_file WHERE project_id=%s
        UNION SELECT storage_key FROM export_file WHERE project_id=%s
        UNION SELECT storage_key FROM upload_session WHERE project_id=%s AND storage_key IS NOT NULL
        UNION SELECT s.output_storage_key FROM job_stage s JOIN processing_job j USING (job_id)
            WHERE j.project_id=%s AND s.output_storage_key IS NOT NULL
        UNION SELECT 'jobs/' || j.job_id::text || '/' || files.name
            FROM processing_job j CROSS JOIN
                (VALUES ('recognition.json'), ('diarization.json'), ('minutes.json'), ('subtitles.srt')) AS files(name)
            WHERE j.project_id=%s
        ON CONFLICT DO NOTHING''', (project_id,) * 5)

    # Delete dependents in foreign-key order before cascading from the project.
    conn.execute('DELETE FROM notification WHERE project_id=%s', (project_id,))
    conn.execute('''DELETE FROM ocr_version v USING ocr_document d
        WHERE d.project_id=%s AND d.ocr_document_id=v.ocr_document_id''', (project_id,))
    conn.execute('DELETE FROM ocr_document WHERE project_id=%s', (project_id,))
    conn.execute('DELETE FROM export_file WHERE project_id=%s', (project_id,))
    conn.execute('DELETE FROM minutes WHERE project_id=%s', (project_id,))
    conn.execute('''DELETE FROM transcript_snapshot s USING transcript t
        WHERE t.project_id=%s AND t.transcript_id=s.transcript_id''', (project_id,))
    conn.execute('DELETE FROM transcript WHERE project_id=%s', (project_id,))
    conn.execute('DELETE FROM processing_job WHERE project_id=%s', (project_id,))
    audit(conn, user_id, 'PURGE_PROJECT', 'project', project_id)
    conn.execute('DELETE FROM project WHERE project_id=%s', (project_id,))


def purge_expired_projects():
    with connection() as conn:
        rows = all_rows(conn, """SELECT p.project_id FROM project p
            WHERE p.deleted_at <= now() - interval '360 hours'
            AND NOT EXISTS (SELECT 1 FROM processing_job j WHERE j.project_id=p.project_id
                AND j.job_status_code IN ('QUEUED','RUNNING'))
            ORDER BY p.deleted_at, p.project_id LIMIT 32 FOR UPDATE OF p SKIP LOCKED""")
        for row in rows:
            try:
                with conn.transaction():
                    purge_project(conn, row['project_id'])
            except psycopg.IntegrityError:
                logger.exception('Could not purge project %s', row['project_id'])


def cleanup_project_files():
    with connection() as conn:
        rows = all_rows(conn, '''SELECT storage_key FROM project_file_cleanup
            WHERE retry_at <= now()
            ORDER BY retry_at, storage_key LIMIT 512 FOR UPDATE SKIP LOCKED''')
        for row in rows:
            key = row['storage_key']
            try:
                config.storage_path(key).unlink(missing_ok=True)
            except (OSError, ValueError) as error:
                logger.warning('Project file cleanup deferred for %s (%s)', key, type(error).__name__)
                conn.execute("""UPDATE project_file_cleanup SET retry_at=now()+interval '5 minutes'
                    WHERE storage_key=%s""", (key,))
                continue
            conn.execute('DELETE FROM project_file_cleanup WHERE storage_key=%s', (key,))
