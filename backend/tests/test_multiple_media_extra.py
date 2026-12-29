from app.core.db import connection
from .test_api import new_project
import os
from pathlib import Path
from uuid import uuid4
import psycopg
from psycopg import sql
import pytest
from .test_jobs import uploaded
from .test_personal_projects import upload


def image_results(api, accounts):
    pid = new_project(api, accounts['manager'])
    rows = []
    with connection() as conn:
        for number in (1, 2):
            conn.execute('UPDATE media_file SET is_current=false WHERE project_id=%s', (pid,))
            mid = conn.execute("""INSERT INTO media_file(project_id,media_kind_code,storage_key,is_current)
                VALUES (%s,'ORIGINAL_IMAGE',%s,true) RETURNING media_file_id""", (pid, f'test/{pid}/{number}.png')).fetchone()['media_file_id']
            oid = conn.execute('''INSERT INTO ocr_document(project_id,media_file_id,document_text)
                VALUES (%s,%s,%s) RETURNING ocr_document_id''', (pid, mid, f'Image {number}')).fetchone()['ocr_document_id']
            rows.append((str(mid), str(oid)))
    return pid, rows, accounts['manager']['headers']


def test_ocr_edits_history_and_export_staleness_stay_with_source(api, accounts):
    pid, rows, headers = image_results(api, accounts)
    for number, (mid, oid) in enumerate(rows, 1):
        current = api.get(f'/api/projects/{pid}/ocr', headers=headers, params={'media_file_id': mid})
        assert current.status_code == 200, current.text
        assert current.json()['text'] == f'Image {number}'
        exported = api.post(f'/api/projects/{pid}/exports', headers=headers,
                            json={'kind': 'TXT', 'source': 'ocr', 'media_file_id': mid})
        assert exported.status_code == 201, exported.text
        downloaded = api.get('/api/exports/' + exported.json()['export_file_id'] + '/download', headers=headers)
        assert f'Image {number}' in downloaded.content.decode('utf-8-sig')
    first, oid = rows[0]
    edited = api.patch('/api/ocr/' + oid, headers=headers, json={'revision': 1, 'text': 'First edited'})
    assert edited.status_code == 200, edited.text
    assert api.patch('/api/ocr/' + oid, headers=headers, json={'revision': 1, 'text': 'Lost update'}).status_code == 409
    for index, (mid, _) in enumerate(rows):
        params = {'media_file_id': mid}
        current = api.get(f'/api/projects/{pid}/ocr', headers=headers, params=params).json()
        assert current['text'] == ('First edited' if index == 0 else 'Image 2')
        history = api.get(f'/api/projects/{pid}/ocr/versions', headers=headers, params=params).json()['items']
        assert {item['text'] for item in history} == ({'Image 1', 'First edited'} if index == 0 else {'Image 2'})
        exports = api.get(f'/api/projects/{pid}/exports', headers=headers, params=params).json()['items']
        assert len(exports) == 1
        assert exports[0]['media_file_id'] == mid
        assert exports[0]['is_stale'] is (index == 0)
    assert api.get(f'/api/projects/{pid}/ocr', headers=headers).json()['media_file_id'] == rows[1][0]


def test_old_source_retry_and_reprocessing_allow_other_source_queue(api, accounts, monkeypatch):
    from app.api import jobs
    monkeypatch.setattr(jobs, 'enqueue', lambda jid: None)
    pid, first, headers = uploaded(api, accounts)
    def start(mid):
        return api.post(f'/api/projects/{pid}/jobs', headers=headers,
                        json={'media_file_id': mid, 'is_minutes_requested': True})
    failed = start(first)
    assert failed.status_code == 201, failed.text
    jid = failed.json()['job_id']
    with connection() as conn:
        conn.execute("UPDATE processing_job SET job_status_code='RUNNING',started_at=now() WHERE job_id=%s", (jid,))
        conn.execute("UPDATE processing_job SET job_status_code='FAILED',finished_at=now() WHERE job_id=%s", (jid,))
    uid = upload(api, headers, pid, 'second.wav')
    completed = api.post('/api/uploads/' + uid + '/complete', headers=headers)
    assert completed.status_code == 200, completed.text
    second = completed.json()['media_file_id']
    assert start(second).status_code == 201
    retry = api.post('/api/jobs/' + jid + '/retry', headers=headers)
    assert retry.status_code == 200, retry.text
    assert start(first).status_code == 409
    assert api.post('/api/jobs/' + jid + '/cancel', headers=headers).status_code == 200
    assert start(first).status_code == 201


@pytest.mark.parametrize('kind,expected', [('TRANSCRIBE', 422), ('OCR', 200), ('BURN_IN', 200)])
def test_retry_rechecks_legacy_transcribe_options_but_exempts_other_jobs(api, accounts, monkeypatch, kind, expected):
    from app.api import jobs
    monkeypatch.setattr(jobs, 'enqueue', lambda jid: None)
    pid, mid, headers = uploaded(api, accounts)
    response = api.post(f'/api/projects/{pid}/jobs', headers=headers,
                        json={'media_file_id': mid, 'is_minutes_requested': True})
    assert response.status_code == 201, response.text
    jid = response.json()['job_id']
    with connection() as conn:
        conn.execute("UPDATE processing_job SET job_status_code='RUNNING',started_at=now() WHERE job_id=%s", (jid,))
        conn.execute("""UPDATE processing_job SET job_status_code='FAILED',finished_at=now(),
            job_kind=%s,is_minutes_requested=false,is_diarization_requested=false WHERE job_id=%s""", (kind, jid))
        if kind != 'TRANSCRIBE':
            conn.execute('UPDATE media_file SET media_kind_code=%s WHERE media_file_id=%s',
                         ('ORIGINAL_IMAGE' if kind == 'OCR' else 'ORIGINAL_VIDEO', mid))
    retried = api.post('/api/jobs/' + jid + '/retry', headers=headers)
    assert retried.status_code == expected, retried.text
    detail = api.get('/api/jobs/' + jid, headers=headers).json()
    assert detail['job_status_code'] == ('FAILED' if expected == 422 else 'QUEUED')


def test_foreign_source_queries_are_rejected_and_revoked_company_access_stays_denied(api, accounts):
    pid, rows, headers = image_results(api, accounts)
    _, foreign_rows, _ = image_results(api, accounts)
    paths = ('transcripts/current', 'transcripts', 'speakers', 'ocr', 'ocr/versions',
             'minutes', 'minutes/latest', 'bookmarks', 'exports')
    for path in paths:
        response = api.get(f'/api/projects/{pid}/{path}', headers=headers,
                           params={'media_file_id': foreign_rows[0][0]})
        assert response.status_code == 422, (path, response.text)
    member = accounts['member']
    assigned = api.post(f'/api/projects/{pid}/members', headers=headers, json={'email': member['email']})
    assert assigned.status_code == 201, assigned.text
    for mid, _ in rows:
        assert api.get(f'/api/projects/{pid}/ocr', headers=member['headers'], params={'media_file_id': mid}).status_code == 200
    blocked = api.patch(f"/api/companies/{accounts['manager']['company_id']}/members/{member['user_id']}",
                        headers=headers, json={'company_projects_enabled': False})
    assert blocked.status_code == 200, blocked.text
    for mid, oid in rows:
        for path in paths:
            assert api.get(f'/api/projects/{pid}/{path}', headers=member['headers'], params={'media_file_id': mid}).status_code == 404
        assert api.patch('/api/ocr/' + oid, headers=member['headers'], json={'revision': 1, 'text': 'Denied'}).status_code == 404
        assert api.post(f'/api/projects/{pid}/exports', headers=member['headers'],
                        json={'kind': 'TXT', 'source': 'ocr', 'media_file_id': mid}).status_code == 404


def test_migration_preserves_legacy_history_and_restores_current_per_source(api):
    # The actual migration runs in an isolated transactional schema, then rolls back.
    with psycopg.connect(os.environ['TEST_DATABASE_URL']) as conn:
        try:
            schema = 'multifile_' + uuid4().hex
            conn.execute(sql.SQL('CREATE SCHEMA {}').format(sql.Identifier(schema)))
            conn.execute(sql.SQL('SET LOCAL search_path TO {}').format(sql.Identifier(schema)))
            conn.execute('''
                CREATE TABLE media_file(project_id uuid,media_file_id uuid,is_current bool,UNIQUE(project_id,media_file_id));
                CREATE TABLE processing_job(job_id uuid,media_file_id uuid);
                CREATE TABLE transcript(transcript_id uuid PRIMARY KEY,project_id uuid,job_id uuid,version_no int,is_current bool);
                CREATE UNIQUE INDEX uq_transcript_current_per_project ON transcript(project_id) WHERE is_current;
                CREATE TABLE speaker(speaker_id uuid,project_id uuid);
                CREATE TABLE transcript_segment(transcript_id uuid,speaker_id uuid);
                CREATE TABLE ocr_document(ocr_document_id uuid,project_id uuid,media_file_id uuid,created_at timestamp,is_current bool);
                CREATE UNIQUE INDEX uq_ocr_current ON ocr_document(project_id) WHERE is_current;
                CREATE TABLE export_file(export_file_id uuid,project_id uuid,transcript_id uuid,source text);
                CREATE TABLE audit_log(action_name text,change_detail jsonb);
            ''')
            pid, first, second, job1, job2, t1, t2, unknown, shared, orphan, export = [uuid4() for _ in range(11)]
            conn.execute('INSERT INTO media_file VALUES (%s,%s,false),(%s,%s,true)', (pid, first, pid, second))
            conn.execute('INSERT INTO processing_job VALUES (%s,%s),(%s,%s)', (job1, first, job2, second))
            conn.execute('INSERT INTO transcript VALUES (%s,%s,%s,1,false),(%s,%s,%s,2,true),(%s,%s,NULL,3,false)',
                         (t1, pid, job1, t2, pid, job2, unknown, pid))
            conn.execute('INSERT INTO speaker VALUES (%s,%s),(%s,%s)', (shared, pid, orphan, pid))
            conn.execute('INSERT INTO transcript_segment VALUES (%s,%s),(%s,%s)', (t1, shared, t2, shared))
            conn.execute("INSERT INTO export_file VALUES (%s,%s,%s,'transcript')", (export, pid, t1))
            conn.execute('INSERT INTO ocr_document VALUES (%s,%s,%s,now(),false),(%s,%s,%s,now(),true)',
                         (uuid4(), pid, first, uuid4(), pid, second))
            migration = Path(__file__).resolve().parents[1] / 'migrations/009_multiple_media.sql'
            conn.execute(migration.read_text(encoding='utf-8'))
            transcripts = {row[0]: row[1:] for row in conn.execute('SELECT transcript_id,media_file_id,is_current,version_no FROM transcript')}
            assert transcripts == {t1: (first, True, 1), t2: (second, True, 2), unknown: (None, False, 3)}
            assert dict(conn.execute('SELECT speaker_id,media_file_id FROM speaker')) == {shared: None, orphan: second}
            assert conn.execute('SELECT count(*) FROM transcript_segment WHERE speaker_id=%s', (shared,)).fetchone()[0] == 2
            assert conn.execute('SELECT media_file_id FROM export_file WHERE export_file_id=%s', (export,)).fetchone()[0] == first
            assert {row[0] for row in conn.execute('SELECT media_file_id FROM ocr_document WHERE is_current')} == {first, second}
        finally:
            conn.rollback()

