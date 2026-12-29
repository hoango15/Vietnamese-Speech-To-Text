import pytest

from .test_api import new_project
from .test_jobs import uploaded


def test_grammar_requires_editor_access_and_returns_an_unsaved_result(api, accounts, monkeypatch):
    from app.services import colab
    monkeypatch.setenv('TEXT_PROVIDER', 'colab')
    calls = []
    def fix(text, task):
        calls.append((text, task))
        return 'Xin chào.'
    monkeypatch.setattr(colab, 'process_text', fix)
    pid = new_project(api, accounts['manager'])
    route = f'/api/projects/{pid}/fix-grammar'
    assert api.post(route, json={'text': 'xin chao'}).status_code == 401
    assert api.post(route, headers=accounts['outsider']['headers'], json={'text': 'xin chao'}).status_code == 404
    assert api.post(f'/api/projects/{pid}/members', headers=accounts['manager']['headers'],
                    json={'email': accounts['viewer']['email'], 'permission': 'VIEWER'}).status_code == 201
    assert api.post(route, headers=accounts['viewer']['headers'], json={'text': 'xin chao'}).status_code == 403
    assert calls == []
    response = api.post(route, headers=accounts['manager']['headers'], json={'text': 'xin chao'})
    assert response.status_code == 200, response.text
    assert response.json() == {'text': 'Xin chào.'}
    assert calls == [('xin chao', 'fix_grammar')]
    assert api.get(f'/api/projects/{pid}/transcripts/current', headers=accounts['manager']['headers']).status_code == 404


@pytest.mark.parametrize('text', ['', '  ', 'x' * 50001])
def test_grammar_rejects_empty_or_oversized_input_before_processing(api, accounts, monkeypatch, text):
    from app.services import colab
    def unexpected(*args):
        pytest.fail('Invalid input reached Colab')
    monkeypatch.setattr(colab, 'process_text', unexpected)
    pid = new_project(api, accounts['manager'])
    response = api.post(f'/api/projects/{pid}/fix-grammar', headers=accounts['manager']['headers'], json={'text': text})
    assert response.status_code == 422, response.text


def test_local_grammar_fixes_punctuation_spacing_without_rewriting_text(api, accounts, monkeypatch):
    monkeypatch.delenv('TEXT_PROVIDER', raising=False)
    pid = new_project(api, accounts['manager'])
    headers = accounts['manager']['headers']
    response = api.post(f'/api/projects/{pid}/fix-grammar', headers=headers,
                        json={'text': '  Xin chào , Lan !\r\n\tGiá 1.500 đồng .\n  example.com'})
    assert response.status_code == 200, response.text
    assert response.json() == {'text': '  Xin chào, Lan!\r\n\tGiá 1.500 đồng.\n  example.com'}
    capabilities = api.get('/api/system/capabilities', headers=headers).json()
    assert capabilities['grammar'] is True and capabilities['llm'] is False


def test_grammar_reports_missing_colab_configuration(api, accounts, monkeypatch):
    monkeypatch.setenv('TEXT_PROVIDER', 'colab')
    monkeypatch.delenv('COLAB_NGROK_URL', raising=False)
    pid = new_project(api, accounts['manager'])
    response = api.post(f'/api/projects/{pid}/fix-grammar', headers=accounts['manager']['headers'], json={'text': 'xin chao'})
    assert response.status_code == 503
    assert 'COLAB_NGROK_URL' in response.json()['detail']


def test_minutes_checkpoint_survives_failed_commit_and_records_the_provider(api, accounts, monkeypatch):
    from app.api import jobs
    from app.services import processors
    from app import worker
    from app.core.db import connection
    monkeypatch.setattr(jobs, 'enqueue', lambda jid: None)
    pid, mid, headers = uploaded(api, accounts)
    jid = api.post(f'/api/projects/{pid}/jobs', headers=headers,
                   json={'media_file_id': mid, 'is_minutes_requested': True}).json()['job_id']
    calls = []
    monkeypatch.setattr(processors, 'transcribe', lambda *a, **kwargs: {
        'duration_ms': 100, 'language_code': 'vi',
        'segments': [{'start_ms': 0, 'end_ms': 100, 'segment_text': 'Nội dung thật.', 'words': []}]})
    def summarize(segments):
        calls.append(segments)
        return {'summary_text': 'Tóm tắt đã xử lý.', 'topics': [], 'decisions': [], 'action_items': []}
    monkeypatch.setattr(processors, 'extract_minutes', summarize)
    monkeypatch.setattr(processors, 'minutes_model', lambda: 'colab')
    original = worker.event
    failures = []
    def fail_final(conn, job_id, kind, payload):
        if kind == 'SUCCEEDED' and not failures:
            failures.append(True)
            raise RuntimeError('Controlled commit failure')
        return original(conn, job_id, kind, payload)
    monkeypatch.setattr(worker, 'event', fail_final)
    worker.process_job.run(jid)
    assert api.get('/api/jobs/' + jid, headers=headers).json()['job_status_code'] == 'FAILED'
    with connection() as conn:
        assert conn.execute('SELECT count(*) AS n FROM minutes WHERE project_id=%s', (pid,)).fetchone()['n'] == 0
    assert api.post('/api/jobs/' + jid + '/retry', headers=headers).status_code == 200
    worker.process_job.run(jid)
    assert api.get('/api/jobs/' + jid, headers=headers).json()['job_status_code'] == 'SUCCEEDED'
    assert len(calls) == 1
    minutes = api.get(f'/api/projects/{pid}/minutes/latest', headers=headers).json()
    assert minutes['summary_text'] == 'Tóm tắt đã xử lý.'
    assert minutes['llm_model_name'] == 'colab'
    regenerated = api.post(f'/api/projects/{pid}/minutes/generate', headers=headers)
    assert regenerated.status_code == 201, regenerated.text
    assert regenerated.json()['llm_model_name'] == 'colab'


def test_job_records_colab_asr_model(api, accounts, monkeypatch):
    from app.api import jobs
    monkeypatch.setattr(jobs, 'enqueue', lambda jid: None)
    monkeypatch.setenv('ASR_PROVIDER', 'colab')
    pid, mid, headers = uploaded(api, accounts)
    response = api.post(f'/api/projects/{pid}/jobs', headers=headers, json={'media_file_id': mid})
    assert response.status_code == 201, response.text
    assert response.json()['asr_model_name'] == 'colab-whisper'
