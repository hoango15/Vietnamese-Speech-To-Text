import os
from pathlib import Path
from uuid import uuid4

import psycopg
from psycopg import sql
from psycopg.conninfo import make_conninfo
import pytest


def test_multiple_media_migration_preserves_restored_current_transcript():
    url = os.getenv('TEST_DATABASE_URL')
    if not url:
        pytest.skip('Set TEST_DATABASE_URL to a disposable PostgreSQL database')
    root = Path(__file__).resolve().parents[2]
    database = 'migration9_test_' + uuid4().hex
    with psycopg.connect(url, autocommit=True) as owner:
        owner.execute(sql.SQL("CREATE DATABASE {} TEMPLATE template0 ENCODING 'UTF8' LC_COLLATE 'C' LC_CTYPE 'C'").format(sql.Identifier(database)))
        try:
            with psycopg.connect(make_conninfo(url, dbname=database), autocommit=True) as conn:
                conn.execute((root / 'database' / 'stt_full_database_v2.sql').read_text(encoding='utf-8'))
                for migration in sorted((root / 'backend/migrations').glob('*.sql')):
                    if int(migration.name.split('_')[0]) < 9:
                        conn.execute(migration.read_text(encoding='utf-8'))
                organization, user, project = uuid4(), uuid4(), uuid4()
                first, second = uuid4(), uuid4()
                conn.execute('INSERT INTO organization(organization_id,organization_name) VALUES (%s,%s)', (organization, 'Migration test'))
                conn.execute("INSERT INTO app_user(user_id,organization_id,email,full_name,password_hash,user_role_code) VALUES (%s,%s,'migration@example.com','Owner','unused','MEMBER')", (user, organization))
                conn.execute("INSERT INTO project(project_id,organization_id,owner_user_id,project_title,project_scope,project_type) VALUES (%s,%s,%s,'Restored transcript','PERSONAL','AUDIO')", (project, organization, user))
                transcripts = []
                for version, media in enumerate((first, first, second, second), 1):
                    if version in (1, 3):
                        conn.execute("INSERT INTO media_file(media_file_id,project_id,media_kind_code,storage_key,is_current) VALUES (%s,%s,'ORIGINAL_AUDIO',%s,%s)", (media, project, str(media), media == first))
                    job = conn.execute("INSERT INTO processing_job(project_id,media_file_id,requested_by_user_id,asr_model_name) VALUES (%s,%s,%s,'base') RETURNING job_id", (project, media, user)).fetchone()[0]
                    transcript = conn.execute("INSERT INTO transcript(project_id,job_id,version_no,transcript_source_code,is_current) VALUES (%s,%s,%s,'ASR',false) RETURNING transcript_id", (project, job, version)).fetchone()[0]
                    transcripts.append(transcript)
                conn.execute('UPDATE transcript SET is_current=true WHERE transcript_id=%s', (transcripts[0],))
                conn.execute((root / 'backend/migrations/009_multiple_media.sql').read_text(encoding='utf-8'))
                selected = dict(conn.execute('SELECT media_file_id,transcript_id FROM transcript WHERE is_current').fetchall())
                assert selected == {first: transcripts[0], second: transcripts[3]}
        finally:
            owner.execute(sql.SQL('DROP DATABASE {} WITH (FORCE)').format(sql.Identifier(database)))
