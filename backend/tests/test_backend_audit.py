import io

import pytest

from .test_jobs import uploaded
from .test_vietsub import video_transcript


@pytest.mark.parametrize('revoked_at', ['queued', 'processing'])
@pytest.mark.parametrize('revocation', ['membership', 'viewer', 'inactive'])
def test_worker_rechecks_requester_before_processing_and_publishing(api, accounts, monkeypatch, revoked_at, revocation):
    from app.api import jobs
    from app.services import processors
    from app import worker
    from app.core.db import connection
    monkeypatch.setattr(jobs, 'enqueue', lambda jid: None)
    pid, mid, owner_headers = uploaded(api, accounts)
    editor = accounts['member']
    assert api.post(f'/api/projects/{pid}/members', headers=owner_headers,
                    json={'email': editor['email'], 'permission': 'EDITOR'}).status_code == 201
    job = api.post(f'/api/projects/{pid}/jobs', headers=editor['headers'],
                   json={'media_file_id': mid, 'is_minutes_requested': True}).json()

    def revoke():
        if revocation == 'membership':
            assert api.delete(f"/api/projects/{pid}/members/{editor['user_id']}", headers=owner_headers).status_code == 200
        elif revocation == 'viewer':
            assert api.patch(f"/api/users/{editor['user_id']}/role", headers=accounts['admin']['headers'],
                             json={'role': 'VIEWER'}).status_code == 200
        else:
            assert api.patch(f"/api/users/{editor['user_id']}/status", headers=accounts['admin']['headers'],
                             json={'is_active': False}).status_code == 200

    called = []
    def recognize(*args, **kwargs):
        called.append(True)
        if revoked_at == 'processing':
            revoke()
        return {'segments': [{'start_ms': 0, 'end_ms': 10, 'segment_text': 'Private result', 'words': []}],
                'duration_ms': 10, 'language_code': 'vi'}
    monkeypatch.setattr(processors, 'transcribe', recognize)
    if revoked_at == 'queued':
        revoke()
    worker.process_job.run(job['job_id'])
    state = api.get('/api/jobs/' + job['job_id'], headers=owner_headers).json()
    assert state['job_status_code'] == 'FAILED'
    assert called == ([] if revoked_at == 'queued' else [True])
    with connection() as conn:
        assert conn.execute('SELECT count(*) AS n FROM transcript WHERE project_id=%s', (pid,)).fetchone()['n'] == 0


@pytest.mark.parametrize('kind', ['TXT', 'DOCX'])
def test_text_exports_honor_speaker_labels_with_saved_transcript(api, video_transcript, kind):
    pid, _, _, headers = video_transcript
    response = api.post(f'/api/projects/{pid}/exports', headers=headers,
                        json={'kind': kind, 'includes_speaker_label': True})
    assert response.status_code == 201, response.text
    content = api.get('/api/exports/' + response.json()['export_file_id'] + '/download', headers=headers).content
    if kind == 'DOCX':
        from docx import Document
        text = '\n'.join(p.text for p in Document(io.BytesIO(content)).paragraphs)
    else:
        text = content.decode('utf-8')
    assert 'Lan: Xin chào <b>Việt Nam</b> & bạn' in text


def test_cancellation_stops_later_minutes_stage_and_preserves_progress(api, accounts, monkeypatch):
    from app.api import jobs
    from app.services import processors
    from app import worker
    monkeypatch.setattr(jobs, 'enqueue', lambda jid: None)
    pid, mid, headers = uploaded(api, accounts)
    job = api.post(f'/api/projects/{pid}/jobs', headers=headers, json={'media_file_id': mid}).json()
    canceled = []
    def recognize(*args, **kwargs):
        canceled.append(api.post('/api/jobs/' + job['job_id'] + '/cancel', headers=headers).json())
        return {'segments': [{'start_ms': 0, 'end_ms': 10, 'segment_text': 'Canceled', 'words': []}],
                'duration_ms': 10, 'language_code': 'vi'}
    monkeypatch.setattr(processors, 'transcribe', recognize)
    minutes_calls = []
    monkeypatch.setattr(processors, 'extract_minutes', lambda segments: minutes_calls.append(segments) or {})
    worker.process_job.run(job['job_id'])
    after = api.get('/api/jobs/' + job['job_id'], headers=headers).json()
    assert after['job_status_code'] == 'CANCELED'
    assert minutes_calls == []
    assert after['progress_percent'] == canceled[0]['progress_percent']


@pytest.mark.parametrize('operation', ['start', 'retry'])
def test_project_deletion_cannot_race_a_new_job(api, accounts, monkeypatch, operation):
    import threading
    import time
    from concurrent.futures import ThreadPoolExecutor
    from app.api import jobs
    from app import projects
    from app.core.db import connection
    monkeypatch.setattr(jobs, 'enqueue', lambda jid: None)
    pid, mid, headers = uploaded(api, accounts)
    path = f'/api/projects/{pid}/jobs'
    payload = {'media_file_id': mid}
    if operation == 'retry':
        job = api.post(path, headers=headers, json=payload).json()
        with connection() as conn:
            conn.execute("UPDATE processing_job SET job_status_code='RUNNING' WHERE job_id=%s", (job['job_id'],))
            conn.execute("UPDATE processing_job SET job_status_code='FAILED' WHERE job_id=%s", (job['job_id'],))
        path, payload = '/api/jobs/' + job['job_id'] + '/retry', None
    checked, release, starting = threading.Event(), threading.Event(), threading.Event()
    query = projects.one
    def pause_delete_check(conn, sql, params=()):
        row = query(conn, sql, params)
        if sql.startswith('SELECT 1 FROM processing_job'):
            checked.set()
            assert release.wait(10)
        return row
    monkeypatch.setattr(projects, 'one', pause_delete_check)
    create = jobs.create_job
    def start(*args, **kwargs):
        starting.set()
        return create(*args, **kwargs)
    monkeypatch.setattr(jobs, 'create_job', start)
    resource = jobs.resource
    def read_resource(*args, **kwargs):
        if operation == 'retry':starting.set()
        return resource(*args, **kwargs)
    monkeypatch.setattr(jobs, 'resource', read_resource)
    with ThreadPoolExecutor(max_workers=2) as pool:
        deleting = pool.submit(api.delete, f'/api/projects/{pid}', headers=headers)
        assert checked.wait(5)
        queued = pool.submit(api.post, path, headers=headers, json=payload)
        try:
            assert starting.wait(5)
            deadline = time.monotonic() + 5
            while not queued.done() and time.monotonic() < deadline:
                with connection() as conn:
                    if conn.execute("SELECT 1 FROM pg_stat_activity WHERE datname=current_database() AND wait_event_type='Lock'").fetchone():
                        break
                time.sleep(0.02)
        finally:
            release.set()
        assert deleting.result(timeout=5).status_code == 200
        response = queued.result(timeout=5)
        assert response.status_code == 404, response.text
    with connection() as conn:
        assert conn.execute("SELECT count(*) AS n FROM processing_job WHERE project_id=%s AND job_status_code IN ('QUEUED','RUNNING')", (pid,)).fetchone()['n'] == 0


def test_file_library_filters_and_paginates_in_database(api, accounts, monkeypatch):
    from app.api import documents
    from app.core.db import connection
    from .test_api import new_project
    pid = new_project(api, accounts['manager'])
    with connection() as conn:
        for i in range(6):
            conn.execute("""INSERT INTO media_file(project_id,media_kind_code,storage_key,file_name,created_at)
                VALUES (%s,'ORIGINAL_AUDIO',%s,%s,now()+(%s*interval '1 second'))""",
                         (pid, f'audit/{pid}/{i}', f'MATCH%{i}.wav' if i < 3 else f'unrelated{i}.wav', i))
        for i in range(2):
            conn.execute("""INSERT INTO export_file(project_id,export_kind_code,storage_key,file_name,created_at)
                VALUES (%s,'TXT',%s,%s,now()+(%s*interval '1 second'))""",
                         (pid, f'audit/{pid}/export{i}', f'MATCH%{i}.txt', i + 6))
    fetched = []
    read = documents.all_rows
    def observe(conn, sql, params=()):
        rows = read(conn, sql, params)
        if rows and 'download_url' in rows[0]:
            fetched.append(len(rows))
        return rows
    monkeypatch.setattr(documents, 'all_rows', observe)
    response = api.get('/api/files', headers=accounts['manager']['headers'],
                       params={'q': 'match%', 'page': 2, 'page_size': 2})
    assert response.status_code == 200, response.text
    assert response.json()['total'] == 5
    assert [row['file_name'] for row in response.json()['items']] == ['MATCH%2.wav', 'MATCH%1.wav']
    assert fetched and max(fetched) <= 2
    filtered = api.get('/api/files', headers=accounts['manager']['headers'],
                       params={'q': 'match%', 'kind': 'TXT', 'page_size': 1}).json()
    assert filtered['total'] == 2 and filtered['items'][0]['file_name'] == 'MATCH%1.txt'
    assert api.get('/api/files?q=match%25', headers=accounts['outsider']['headers']).json()['total'] == 0
