import logging
import threading
import time
from concurrent.futures import ThreadPoolExecutor
import pytest

from .test_jobs import uploaded
from .test_vietsub import video_transcript


def recognized(*args, **kwargs):
    return {'segments': [
        {'start_ms': 0, 'end_ms': 10, 'segment_text': 'Chúng ta thống nhất kiểm tra hệ thống.', 'words': []},
    ], 'duration_ms': 10, 'language_code': 'vi'}


def test_selected_exports_survive_retry_and_publish_once(api, accounts, monkeypatch):
    import app.api.jobs
    import app.services.processors
    import app.worker
    from app.core import config
    monkeypatch.setattr(app.api.jobs, 'enqueue', lambda jid: None)
    monkeypatch.setattr(app.services.processors, 'transcribe', recognized)
    pid, mid, headers = uploaded(api, accounts)
    response = api.post(f'/api/projects/{pid}/jobs', headers=headers, json={
        'media_file_id': mid, 'is_minutes_requested': True, 'requested_exports': ['TXT', 'SRT', 'VTT'],
    })
    assert response.status_code == 201, response.text
    job = response.json()
    assert job['requested_exports'] == ['TXT', 'SRT', 'VTT']
    original_event = app.worker.event
    failed = []
    def interrupt(conn, jid, event_type, payload):
        if event_type == 'SUCCEEDED' and not failed:
            failed.append(True)
            raise RuntimeError('Interrupted final commit')
        return original_event(conn, jid, event_type, payload)
    monkeypatch.setattr(app.worker, 'event', interrupt)
    before = set(config.storage_path('exports').glob('*'))
    app.worker.process_job.run(job['job_id'])
    assert api.get('/api/jobs/' + job['job_id'], headers=headers).json()['job_status_code'] == 'FAILED'
    assert api.get(f'/api/projects/{pid}/exports', headers=headers).json()['total'] == 0
    assert set(config.storage_path('exports').glob('*')) == before
    assert api.post('/api/jobs/' + job['job_id'] + '/retry', headers=headers).status_code == 200
    app.worker.process_job.run(job['job_id'])
    app.worker.process_job.run(job['job_id'])
    exports = api.get(f'/api/projects/{pid}/exports', headers=headers).json()['items']
    assert sorted(item['export_kind_code'] for item in exports) == ['SRT', 'TXT', 'VTT']
    for item in exports:
        download = api.get('/api/exports/' + item['export_file_id'] + '/download', headers=headers)
        assert download.status_code == 200
        assert 'thống nhất' in download.text
    transcript = api.get(f'/api/projects/{pid}/transcripts/current', headers=headers).json()
    assert {item['transcript_id'] for item in exports} == {transcript['transcript_id']}
    assert api.get(f'/api/projects/{pid}/minutes/latest', headers=headers).status_code == 200
    response = api.get('/api/jobs/' + job['job_id'] + '/results', headers=headers)
    assert response.status_code == 200, response.text
    results = response.json()
    assert results['media']['media_file_id'] == mid
    assert results['transcript']['transcript_id'] == transcript['transcript_id']
    assert results['minutes']['transcript_id'] == transcript['transcript_id']
    assert {item['export_file_id'] for item in results['exports']} == {item['export_file_id'] for item in exports}
    assert api.get('/api/jobs/' + job['job_id'] + '/results', headers=accounts['outsider']['headers']).status_code == 404


def test_canceled_job_never_creates_selected_exports(api, accounts, monkeypatch):
    import app.api.jobs
    import app.worker
    monkeypatch.setattr(app.api.jobs, 'enqueue', lambda jid: None)
    pid, mid, headers = uploaded(api, accounts)
    response = api.post(f'/api/projects/{pid}/jobs', headers=headers, json={
        'media_file_id': mid, 'requested_exports': ['SRT'],
    })
    assert response.status_code == 201, response.text
    jid = response.json()['job_id']
    assert api.post(f'/api/jobs/{jid}/cancel', headers=headers).status_code == 200
    app.worker.process_job.run(jid)
    assert api.get(f'/api/projects/{pid}/exports', headers=headers).json()['total'] == 0


def test_worker_log_omits_exception_content_and_traceback(api, accounts, monkeypatch, caplog):
    import app.api.jobs
    import app.services.processors
    import app.worker
    monkeypatch.setattr(app.api.jobs, 'enqueue', lambda jid: None)
    def fail(*args, **kwargs):
        raise Exception('private transcript bearer-secret-token')
    monkeypatch.setattr(app.services.processors, 'transcribe', fail)
    pid, mid, headers = uploaded(api, accounts)
    jid = api.post(f'/api/projects/{pid}/jobs', headers=headers, json={'media_file_id': mid}).json()['job_id']
    with caplog.at_level(logging.ERROR, logger='app.worker'):
        app.worker.process_job.run(jid)
    assert 'private transcript' not in caplog.text and 'bearer-secret-token' not in caplog.text
    assert all(record.exc_info is None for record in caplog.records if record.name == 'app.worker')
    row = api.get(f'/api/jobs/{jid}', headers=headers).json()
    assert row['job_status_code'] == 'FAILED'
    assert 'private transcript' not in row['error_message']


def test_history_filters_and_paginates_before_counting(api, accounts, monkeypatch):
    import app.api.jobs
    monkeypatch.setattr(app.api.jobs, 'enqueue', lambda jid: None)
    pid, mid, headers = uploaded(api, accounts)
    ids = []
    for _ in range(5):
        response = api.post(f'/api/projects/{pid}/jobs', headers=headers, json={'media_file_id': mid})
        assert response.status_code == 201
        jid = response.json()['job_id']
        ids.append(jid)
        assert api.post(f'/api/jobs/{jid}/cancel', headers=headers).status_code == 200
    response = api.get(f'/api/projects/{pid}/jobs', headers=headers,
                       params={'q': 'test.wav', 'status': 'CANCELED', 'page': 2, 'page_size': 2})
    assert response.status_code == 200, response.text
    result = response.json()
    assert result['total'] == 5 and len(result['items']) == 2
    assert all(item['file_name'] == 'test.wav' for item in result['items'])
    assert api.get(f'/api/projects/{pid}/jobs?q=no-match', headers=headers).json()['total'] == 0
    assert api.get(f'/api/projects/{pid}/jobs?status=FAILED', headers=headers).json()['total'] == 0
    assert api.get(f'/api/projects/{pid}/jobs?q={ids[0]}', headers=headers).json()['total'] == 1
    assert api.get(f'/api/projects/{pid}/jobs?status=INVALID', headers=headers).status_code == 422
    assert api.get(f'/api/projects/{pid}/jobs', headers=accounts['outsider']['headers']).status_code == 404


def test_exports_identify_changed_transcript_and_minutes(api, accounts):
    from .test_content import transcript_fixture
    pid, tid = transcript_fixture(api, accounts)
    headers = accounts['manager']['headers']
    subtitle = api.post(f'/api/projects/{pid}/exports', headers=headers, json={'kind': 'SRT'}).json()
    assert api.get(f'/api/projects/{pid}/exports', headers=headers).json()['items'][0]['is_stale'] is False
    current = api.get(f'/api/projects/{pid}/transcripts/current', headers=headers).json()
    saved = api.put('/api/transcripts/' + tid, headers=headers, json={
        'revision': current['revision'], 'segments': [{'start_ms': 0, 'end_ms': 2000, 'segment_text': 'Nội dung mới.'}],
    })
    assert saved.status_code == 200, saved.text
    assert api.get(f'/api/projects/{pid}/exports', headers=headers).json()['items'][0]['is_stale'] is True
    minutes = api.post(f'/api/projects/{pid}/minutes/generate', headers=headers).json()
    exported = api.post(f'/api/projects/{pid}/exports', headers=headers, json={'kind': 'TXT', 'source': 'minutes'})
    assert exported.status_code == 201, exported.text
    edited = api.patch('/api/minutes/' + minutes['minutes_id'], headers=headers, json={
        'meeting_title': 'Đã rà soát', 'summary_text': 'Tóm tắt mới', 'topics': [], 'decisions': [], 'action_items': [],
    })
    assert edited.status_code == 200, edited.text
    rows = api.get(f'/api/projects/{pid}/exports', headers=headers).json()['items']
    assert all(item['is_stale'] for item in rows)
    assert api.get('/api/exports/' + subtitle['export_file_id'] + '/download', headers=headers).status_code == 200


def test_job_terminal_updates_tolerate_clock_adjustment(api, accounts, monkeypatch):
    import app.api.jobs
    import app.services.processors
    import app.worker
    from app.core.db import connection
    monkeypatch.setattr(app.api.jobs, 'enqueue', lambda jid: None)
    pid, mid, headers = uploaded(api, accounts)
    jid = api.post(f'/api/projects/{pid}/jobs', headers=headers,
                   json={'media_file_id': mid, 'is_minutes_requested': True}).json()['job_id']
    def adjusted_clock(*args, **kwargs):
        with connection() as conn:
            conn.execute("UPDATE processing_job SET started_at=now()+interval '1 second' WHERE job_id=%s", (jid,))
        return recognized()
    monkeypatch.setattr(app.services.processors, 'transcribe', adjusted_clock)
    app.worker.process_job.run(jid)
    assert api.get(f'/api/jobs/{jid}', headers=headers).json()['job_status_code'] == 'SUCCEEDED'
    jid = api.post(f'/api/projects/{pid}/jobs', headers=headers, json={'media_file_id': mid}).json()['job_id']
    with connection() as conn:
        conn.execute("UPDATE processing_job SET job_status_code='RUNNING',started_at=now()+interval '1 second' WHERE job_id=%s", (jid,))
    response = api.post(f'/api/jobs/{jid}/cancel', headers=headers)
    assert response.status_code == 200 and response.json()['job_status_code'] == 'CANCELED'


def test_external_provider_requires_explicit_endpoint(monkeypatch):
    from app.services import colab
    monkeypatch.delenv('COLAB_NGROK_URL', raising=False)
    monkeypatch.setenv('ASR_PROVIDER', 'colab')
    assert colab.configured('ASR_PROVIDER') is False


def test_ocr_history_retains_each_runs_document_and_exports(api, accounts, monkeypatch):
    from app.api import jobs
    from app.services import processors
    from app import worker
    from app.core.db import connection
    monkeypatch.setattr(jobs, 'enqueue', lambda jid: None)
    pid, mid, headers = uploaded(api, accounts)
    with connection() as conn:
        conn.execute("UPDATE media_file SET media_kind_code='ORIGINAL_IMAGE' WHERE media_file_id=%s", (mid,))
    completed = []
    for text in ('Lần đầu nhận dạng.', 'Lần thứ hai nhận dạng.'):
        monkeypatch.setattr(processors, 'ocr_image', lambda *args: text)
        job = api.post(f'/api/projects/{pid}/jobs', headers=headers,
                       json={'media_file_id': mid, 'requested_exports': ['TXT']}).json()
        worker.process_job.run(job['job_id'])
        document = api.get(f'/api/projects/{pid}/ocr', headers=headers).json()
        manual = api.post(f'/api/projects/{pid}/exports', headers=headers, json={'kind': 'TXT', 'source': 'ocr'}).json()
        completed.append((job['job_id'], document['ocr_document_id'], text, manual['export_file_id']))
    for jid, oid, text, manual_id in completed:
        result = api.get(f'/api/jobs/{jid}/results', headers=headers).json()
        assert result['ocr']['ocr_document_id'] == oid and result['ocr']['document_text'] == text
        assert len(result['exports']) == 2
        assert manual_id in {item['export_file_id'] for item in result['exports']}
        for item in result['exports']:
            assert text in api.get('/api/exports/' + item['export_file_id'] + '/download', headers=headers).text


def test_burn_history_links_its_exact_pinned_transcript_and_video(api, video_transcript, monkeypatch):
    from app.services import processors
    from app import worker
    pid, mid, tid, headers = video_transcript
    monkeypatch.setattr(processors, 'burn_subtitles', lambda source, subtitles, output: output.write_bytes(b'video-result'))
    completed = []
    for _ in range(2):
        jid = api.post(f'/api/projects/{pid}/subtitles/burn-in', headers=headers, json={}).json()['job_id']
        worker.process_job.run(jid)
        completed.append(jid)
    export_ids = []
    for jid in completed:
        result = api.get(f'/api/jobs/{jid}/results', headers=headers).json()
        assert result['media']['media_file_id'] == mid
        assert result['transcript']['transcript_id'] == tid
        assert len(result['exports']) == 1 and result['exports'][0]['export_kind_code'] == 'BURNED_VIDEO'
        export_ids.append(result['exports'][0]['export_file_id'])
    assert export_ids[0] != export_ids[1]


def test_speaker_rename_marks_labelled_subtitles_stale(api, video_transcript):
    pid, _, tid, headers = video_transcript
    files = []
    for labels in (False, True):
        files.append(api.post(f'/api/projects/{pid}/exports', headers=headers,
                              json={'kind': 'SRT', 'includes_speaker_label': labels}).json())
    speaker = api.get(f'/api/projects/{pid}/speakers', headers=headers).json()['items'][0]
    assert api.patch('/api/speakers/' + speaker['speaker_id'], headers=headers,
                     json={'display_name': 'Tên đã sửa'}).status_code == 200
    rows = {item['export_file_id']: item for item in api.get(f'/api/projects/{pid}/exports', headers=headers).json()['items']}
    assert rows[files[0]['export_file_id']]['is_stale'] is False
    assert rows[files[1]['export_file_id']]['is_stale'] is True


@pytest.mark.parametrize('source', ['transcript', 'ocr'])
def test_export_metadata_cannot_overtake_a_concurrent_edit(api, video_transcript, monkeypatch, source):
    from app.services import processors
    from app.core.db import connection
    pid, mid, _, headers = video_transcript
    if source == 'ocr':
        with connection() as conn:
            oid = str(conn.execute('INSERT INTO ocr_document(project_id,media_file_id,document_text) VALUES (%s,%s,%s) RETURNING ocr_document_id',
                                  (pid, mid, 'Nội dung trước khi sửa')).fetchone()['ocr_document_id'])
        edit_path, edit_body = '/api/ocr/' + oid, {'revision': 1, 'text': 'Nội dung sau khi sửa'}
    else:
        speaker = api.get(f'/api/projects/{pid}/speakers', headers=headers).json()['items'][0]
        edit_path, edit_body = '/api/speakers/' + speaker['speaker_id'], {'display_name': 'Tên sau khi sửa'}
    rendered, release = threading.Event(), threading.Event()
    render = processors.render_export
    def pause(*args, **kwargs):
        result = render(*args, **kwargs)
        rendered.set()
        assert release.wait(30)
        return result
    monkeypatch.setattr(processors, 'render_export', pause)
    with ThreadPoolExecutor(max_workers=2) as pool:
        exporting = pool.submit(api.post, f'/api/projects/{pid}/exports', headers=headers,
                                json={'kind': 'SRT' if source == 'transcript' else 'TXT', 'source': source, 'includes_speaker_label': source == 'transcript'})
        assert rendered.wait(5)
        editing = pool.submit(api.patch, edit_path, headers=headers, json=edit_body)
        try:
            waiting = False
            deadline = time.monotonic() + 10
            while not editing.done() and time.monotonic() < deadline:
                with connection() as conn:
                    waiting = bool(conn.execute("SELECT 1 FROM pg_locks l JOIN pg_stat_activity a USING(pid) WHERE a.datname=current_database() AND NOT l.granted").fetchone())
                if waiting:
                    break
                time.sleep(0.02)
            assert waiting and not editing.done(), 'Source edit must wait until export bytes and metadata are saved'
        finally:
            release.set()
        exported = exporting.result(timeout=5)
        assert exported.status_code == 201, exported.text
        assert editing.result(timeout=5).status_code == 200
    row = next(item for item in api.get(f'/api/projects/{pid}/exports', headers=headers).json()['items']
               if item['export_file_id'] == exported.json()['export_file_id'])
    assert row['is_stale'] is True
