from unittest.mock import patch
import sys
import types

import pytest
from app.services import diarization as d


@pytest.fixture
def np():
    return pytest.importorskip('numpy')


def test_clusters_voice_embeddings_and_keeps_repeat_speaker(np):
    pytest.importorskip('sklearn')
    labels = d.cluster_embeddings(np.array([[1., 0.], [.99, .01], [0., 1.], [.01, .99], [1., 0.]]))
    assert labels == [0, 0, 1, 1, 0]
    assert d.cluster_embeddings(np.array([[1., 0.]])) == [0]
    assert d.cluster_embeddings(np.empty((0, 2))) == []


def test_splits_words_at_speaker_boundary_without_duplicating_text():
    segments = [{'start_ms': 0, 'end_ms': 4000, 'segment_text': 'Xin chào bạn nhé', 'words': [
        {'word_text': 'Xin', 'start_ms': 0, 'end_ms': 500},
        {'word_text': 'chào', 'start_ms': 500, 'end_ms': 1500},
        {'word_text': 'bạn', 'start_ms': 2000, 'end_ms': 2500},
        {'word_text': 'nhé', 'start_ms': 2500, 'end_ms': 3500}]}]
    turns = [{'start_ms': 0, 'end_ms': 2000, 'speaker_label': 'SPEAKER_00'},
             {'start_ms': 2000, 'end_ms': 4000, 'speaker_label': 'SPEAKER_01'}]
    result = d.assign_segments(segments, turns)
    assert [(s['start_ms'], s['end_ms'], s['segment_text'], s['speaker_label']) for s in result] == [
        (0, 1500, 'Xin chào ', 'SPEAKER_00'), (2000, 3500, 'bạn nhé', 'SPEAKER_01')]
    assert len(segments[0]['words']) == 4


def test_unknown_words_stay_unknown_and_no_word_segment_is_not_duplicated():
    segments = [{'start_ms': 0, 'end_ms': 1000, 'segment_text': 'Không rõ', 'words': []},
                {'start_ms': 1000, 'end_ms': 3000, 'segment_text': 'Nội dung', 'words': []}]
    result = d.assign_segments(segments, [
        {'start_ms': 1500, 'end_ms': 3000, 'speaker_label': 'SPEAKER_01'}])
    assert [(s['segment_text'], s['speaker_label']) for s in result] == [('Không rõ', None), ('Nội dung', 'SPEAKER_01')]


def test_segment_without_word_timings_uses_total_overlap_for_each_speaker():
    segments = [{'start_ms': 0, 'end_ms': 5000, 'segment_text': 'Phát biểu', 'words': []}]
    turns = [{'start_ms': 0, 'end_ms': 2000, 'speaker_label': 'SPEAKER_00'},
             {'start_ms': 2000, 'end_ms': 3500, 'speaker_label': 'SPEAKER_01'},
             {'start_ms': 3500, 'end_ms': 5000, 'speaker_label': 'SPEAKER_01'}]
    assert d.assign_segments(segments, turns) == [{**segments[0], 'speaker_label': 'SPEAKER_01'}]


def test_zero_duration_word_at_change_is_preserved():
    result = d.assign_segments([{'start_ms': 0, 'end_ms': 4000, 'segment_text': 'Xin bạn nhé', 'words': [
        {'word_text': 'Xin', 'start_ms': 0, 'end_ms': 1000},
        {'word_text': 'bạn', 'start_ms': 2000, 'end_ms': 2000},
        {'word_text': 'nhé', 'start_ms': 2000, 'end_ms': 3000}]}], [
        {'start_ms': 0, 'end_ms': 2000, 'speaker_label': 'SPEAKER_00'},
        {'start_ms': 2000, 'end_ms': 4000, 'speaker_label': 'SPEAKER_01'}])
    assert [s['segment_text'] for s in result] == ['Xin ', 'bạn nhé']


@pytest.mark.parametrize('text,words,want', [
    ('Xin ... bạn!', ['Xin', 'bạn'], ['Xin ... ', 'bạn!']),
    ('你好世界。', ['你好', '世界'], ['你好', '世界。']),
])
def test_split_preserves_every_original_character(text, words, want):
    segments = [{'start_ms': 0, 'end_ms': 2000, 'segment_text': text, 'words': [
        {'word_text': words[0], 'start_ms': 0, 'end_ms': 900},
        {'word_text': words[1], 'start_ms': 1000, 'end_ms': 1900}]}]
    result = d.assign_segments(segments, [
        {'start_ms': 0, 'end_ms': 1000, 'speaker_label': 'SPEAKER_00'},
        {'start_ms': 1000, 'end_ms': 2000, 'speaker_label': 'SPEAKER_01'}])
    assert [s['segment_text'] for s in result] == want
    assert ''.join(s['segment_text'] for s in result) == text


@pytest.mark.parametrize('text,words', [
    ('Xin lời còn thiếu bạn!', ['Xin', 'bạn']),
    ('Xin bạn!', ['Hello', 'bạn']),
])
def test_incomplete_word_mapping_keeps_original_segment_and_dominant_speaker(text, words):
    segments = [{'start_ms': 0, 'end_ms': 3000, 'segment_text': text, 'words': [
        {'word_text': words[0], 'start_ms': 0, 'end_ms': 900},
        {'word_text': words[1], 'start_ms': 1000, 'end_ms': 1900}]}]
    result = d.assign_segments(segments, [
        {'start_ms': 0, 'end_ms': 1000, 'speaker_label': 'SPEAKER_00'},
        {'start_ms': 1000, 'end_ms': 3000, 'speaker_label': 'SPEAKER_01'}])
    assert len(result) == 1
    assert result[0]['segment_text'] == text
    assert result[0]['speaker_label'] == 'SPEAKER_01'


def test_window_limit_stops_before_encoding_window_4001(monkeypatch, np):
    class Audio:
        def __len__(self): return 1
        def __array__(self, dtype=None, copy=None): return np.ones(1, dtype=np.float32)
        def __getitem__(self, index): return np.ones(16000, dtype=np.float32)
    calls = []
    class Encoder:
        def embed_utterance(self, audio):
            calls.append(1)
            return np.array([1., 0.])
    monkeypatch.setattr(d, 'decode_audio', lambda path: Audio())
    monkeypatch.setattr(d, '_encoder', lambda: Encoder())
    monkeypatch.setitem(sys.modules, 'resemblyzer', types.SimpleNamespace(preprocess_wav=lambda audio, **kwargs: audio))
    with pytest.raises(ValueError, match='quá dài'):
        d.diarize('unused', {'segments': [{'start_ms': 0, 'end_ms': 8002000, 'segment_text': 'text'}]})
    assert len(calls) == 4000


def test_silent_audio_has_no_invented_speaker(tmp_path, np):
    path = tmp_path / 'audio.wav'
    path.write_bytes(b'audio')
    result = {'segments': [{'start_ms': 0, 'end_ms': 2000, 'segment_text': 'Hallucination', 'words': []}], 'duration_ms': 2000}
    with patch.object(d, 'decode_audio', return_value=np.zeros(32000, dtype=np.float32)):
        output = d.diarize(path, result)
    assert output['segments'][0]['speaker_label'] is None
    assert output['speakers'] == []


def test_job_options_default_off_and_validate_count():
    from app.api.jobs import JobBody
    body = JobBody(media_file_id='01900000-0000-7000-8000-000000000001')
    assert getattr(body, 'is_diarization_requested', None) is False
    assert getattr(body, 'expected_speaker_count', 'missing') is None
    for count in (0, 21):
        with pytest.raises(ValueError):
            JobBody(media_file_id=body.media_file_id, expected_speaker_count=count)


def test_audio_requires_at_least_one_processing_option(api, accounts, monkeypatch):
    from app.api import jobs
    from .test_jobs import uploaded
    monkeypatch.setattr(jobs, 'enqueue', lambda jid: None)
    pid, mid, headers = uploaded(api, accounts)
    response = api.post(f'/api/projects/{pid}/jobs', headers=headers, json={
        'media_file_id': mid, 'is_minutes_requested': False, 'is_diarization_requested': False})
    assert response.status_code == 422, response.text
    response = api.post(f'/api/projects/{pid}/jobs', headers=headers, json={
        'media_file_id': mid, 'is_minutes_requested': True, 'is_diarization_requested': False})
    assert response.status_code == 201, response.text


def test_missing_local_model_disables_capability():
    with patch.object(d.importlib.util, 'find_spec', return_value=None):
        assert d.available() is False


def test_corrupt_local_weights_never_advertise_capability(tmp_path, monkeypatch):
    monkeypatch.setenv('ASR_RUNS_IN_WORKER', 'false')
    (tmp_path / 'pretrained.pt').write_bytes(b'corrupt weights')
    monkeypatch.setattr(d.importlib.util, 'find_spec', lambda name: types.SimpleNamespace(origin=str(tmp_path / '__init__.py')))
    monkeypatch.setattr(d.importlib, 'import_module', lambda name: object())
    def broken_encoder():
        raise RuntimeError('invalid model weights')
    monkeypatch.setattr(d, '_encoder', broken_encoder)
    assert d.available() is False


def test_worker_reuses_separate_diarization_checkpoint(tmp_path, monkeypatch):
    from app.core import config
    from app import worker
    from app.services import diarization
    monkeypatch.setattr(config, 'STORAGE_ROOT', tmp_path)
    monkeypatch.setattr(worker, 'stage', lambda *args: None)
    calls = []
    def recognize(*args):
        calls.append(1)
        return {'segments': [], 'speakers': []}
    monkeypatch.setattr(diarization, 'diarize', recognize)
    job = {'expected_speaker_count': 2}
    media = {'storage_key': 'audio.wav'}
    first = getattr(worker, 'diarization_result', lambda *args: None)('job', job, media, {'segments': []})
    second = getattr(worker, 'diarization_result', lambda *args: None)('job', job, media, {'segments': []})
    assert first == second == {'segments': [], 'speakers': []}
    assert calls == [1]


def test_worker_persists_anonymous_speaker_uuid_on_segment():
    from app import worker
    from uuid import UUID
    speaker_id = UUID('01900000-0000-7000-8000-000000000002')
    queries = []
    class Conn:
        def execute(self, sql, params):
            queries.append((sql, params))
    def one(conn, sql, params):
        queries.append((sql, params))
        if 'max(version_no)' in sql: return {'n': 1}
        if 'INSERT INTO transcript(' in sql: return {'transcript_id': 'transcript'}
        if 'INSERT INTO speaker(' in sql: return {'speaker_id': speaker_id}
        if 'INSERT INTO transcript_segment(' in sql: return {'segment_id': 'segment'}
        raise AssertionError(sql)
    result = {'duration_ms': 1000, 'speakers': [{'speaker_label': 'SPEAKER_00', 'display_name': 'Người nói 1'}],
              'segments': [{'start_ms': 0, 'end_ms': 1000, 'segment_text': 'Xin chào', 'speaker_label': 'SPEAKER_00'}]}
    with patch.object(worker, 'one', one):
        worker.persist_result(Conn(), UUID('01900000-0000-7000-8000-000000000003'),
            {'project_id': 'project', 'job_kind': 'TRANSCRIBE', 'asr_model_name': 'base',
             'requested_by_user_id': 'user', 'is_minutes_requested': False},
            {'media_file_id': 'media'}, {}, result)
    segment = next((sql, params) for sql, params in queries if 'INSERT INTO transcript_segment(' in sql)
    assert 'speaker_id' in segment[0]
    assert speaker_id in segment[1]


def test_bundled_model_runs_real_embedding_without_network(np):
    pytest.importorskip('resemblyzer')
    # A synthetic waveform checks inference plumbing only, not real speaker accuracy.
    audio = (.1 * np.sin(np.arange(32000, dtype=np.float32) * .08)).astype(np.float32)
    embedding = d._encoder().embed_utterance(audio)
    assert embedding.shape == (256,)
    assert np.isfinite(embedding).all()
    assert np.linalg.norm(embedding) == pytest.approx(1., abs=1e-5)


def test_api_rejects_requested_diarization_when_worker_not_ready(monkeypatch):
    from app.api import jobs
    from app.services import diarization
    from fastapi import HTTPException
    from uuid import UUID
    pid, mid = UUID(int=1), UUID(int=2)
    monkeypatch.setattr(jobs, 'project', lambda *a, **k: {})
    monkeypatch.setattr(jobs, 'resource', lambda *a, **k: {
        'project_id': pid, 'is_current': True, 'media_kind_code': 'ORIGINAL_AUDIO'})
    monkeypatch.setattr(jobs, 'one', lambda *a: None)
    monkeypatch.setattr(diarization, 'available', lambda: False)
    class Conn:
        def execute(self, *a): pass
    with pytest.raises(HTTPException) as error:
        jobs.create_job(Conn(), {}, pid, jobs.JobBody(media_file_id=mid, is_diarization_requested=True))
    assert error.value.status_code == 422


def test_missing_worker_readiness_never_advertises_diarization(tmp_path, monkeypatch):
    from app.core import config
    monkeypatch.setattr(config, 'STORAGE_ROOT', tmp_path)
    monkeypatch.setenv('ASR_RUNS_IN_WORKER', 'true')
    assert d.available() is False
    path = d._ready_path()
    path.parent.mkdir(parents=True)
    path.write_text('{"ready": true}', encoding='utf-8')
    assert d.available() is True


def test_hkdn_job_endpoint_records_diarization_options_and_queues(monkeypatch):
    from contextlib import nullcontext
    from unittest.mock import Mock
    from uuid import UUID
    from fastapi import FastAPI
    from fastapi.testclient import TestClient
    from app.api import jobs
    from app.core import config

    pid, mid, jid, uid = (UUID(int=i) for i in range(1, 5))
    conn = Mock()
    saved = {}

    def one(_conn, sql, params):
        if sql.startswith('INSERT INTO processing_job'):
            saved.update(job_id=jid, is_diarization_requested=params[-2], expected_speaker_count=params[-1])
            return saved
        if sql.startswith('SELECT * FROM processing_job'):
            return saved
        return None

    monkeypatch.setattr(jobs, 'connection', lambda: nullcontext(conn))
    monkeypatch.setattr(jobs, 'project', Mock())
    monkeypatch.setattr(jobs, 'resource', lambda *args, **kwargs: {
        'project_id': pid, 'media_kind_code': 'ORIGINAL_AUDIO'})
    monkeypatch.setattr(jobs, 'one', one)
    monkeypatch.setattr(jobs, 'job_data', lambda _, row: row)
    monkeypatch.setattr(jobs, 'audit', Mock())
    events, enqueue = Mock(), Mock()
    monkeypatch.setattr(jobs, 'event', events)
    monkeypatch.setattr(jobs, 'enqueue', enqueue)
    monkeypatch.setattr(config, 'VNPAY_ENABLED', False)
    monkeypatch.setattr(d, 'available', lambda: True)
    app = FastAPI()
    app.include_router(jobs.router, prefix='/api')
    app.dependency_overrides[jobs.current_user] = lambda: {'user_id': uid}

    with TestClient(app) as client:
        response = client.post(f'/api/projects/{pid}/jobs', json={
            'media_file_id': str(mid), 'is_minutes_requested': False,
            'is_diarization_requested': True, 'expected_speaker_count': 2})
    assert response.status_code == 201, response.text
    assert response.json() == {'job_id': str(jid), 'is_diarization_requested': True, 'expected_speaker_count': 2}
    events.assert_any_call(conn, jid, 'OPTIONS', {'requested_exports': [], 'diarize': True, 'expected_speakers': 2})
    enqueue.assert_called_once_with(jid)


def test_requested_job_keeps_transcript_and_minutes_when_diarization_fails(api, accounts, monkeypatch):
    from app.api import jobs
    from app.services import processors
    from app import worker
    from .test_jobs import uploaded
    monkeypatch.setattr(jobs, 'enqueue', lambda jid: None)
    monkeypatch.setattr(d, 'available', lambda: True)
    pid, mid, headers = uploaded(api, accounts)
    old_speaker = api.post(f'/api/projects/{pid}/speakers', headers=headers,
                          json={'display_name': 'Tên đã sửa'}).json()
    calls = []
    def transcribe(*args, **kwargs):
        calls.append('asr')
        return {'duration_ms': 1000, 'segments': [
            {'start_ms': 0, 'end_ms': 1000, 'segment_text': 'Xin chào', 'words': []}]}
    def fails(*args):
        raise RuntimeError('private-model-error-detail')
    monkeypatch.setattr(processors, 'transcribe', transcribe)
    monkeypatch.setattr(d, 'diarize', fails)
    response = api.post(f'/api/projects/{pid}/jobs', headers=headers, json={
        'media_file_id': mid, 'is_diarization_requested': True,
        'expected_speaker_count': 1, 'is_minutes_requested': True})
    assert response.status_code == 201, response.text
    jid = response.json()['job_id']
    worker.process_job.run(jid)
    completed = api.get('/api/jobs/' + jid, headers=headers).json()
    assert completed['job_status_code'] == 'SUCCEEDED'
    assert next(s for s in completed['stages'] if s['job_stage_type_code'] == 'ASR')['stage_status_code'] == 'SUCCEEDED'
    skipped = next(s for s in completed['stages'] if s['job_stage_type_code'] == 'DIARIZE')
    assert skipped['stage_status_code'] == 'SKIPPED'
    assert skipped['error_message'] and 'private-model-error-detail' not in skipped['error_message']
    from app.core.db import connection, one
    with connection() as conn:
        warning = one(conn, "SELECT event_payload FROM job_event WHERE job_id=%s AND event_type='STAGE' AND event_payload->>'stage'='DIARIZE' AND event_payload->>'status'='SKIPPED' ORDER BY job_event_id DESC LIMIT 1", (jid,))
    assert warning['event_payload']['warning'] == skipped['error_message']
    transcript = api.get(f'/api/projects/{pid}/transcripts/current', headers=headers).json()
    assert transcript['segments'][0]['segment_text'] == 'Xin chào'
    assert transcript['segments'][0]['speaker_id'] is None
    assert api.get(f'/api/projects/{pid}/minutes/latest', headers=headers).status_code == 200
    results = api.get('/api/jobs/' + jid + '/results', headers=headers).json()
    assert results['transcript']['segments'][0]['speaker_id'] is None
    assert results['minutes']['participants'] == []
    def recognized(path, result, count):
        assert count == 1
        return {**result, 'segments': [{**s, 'speaker_label': 'SPEAKER_00'} for s in result['segments']],
                'speakers': [{'speaker_label': 'SPEAKER_00', 'display_name': 'Người nói 1'}]}
    monkeypatch.setattr(d, 'diarize', recognized)
    next_job = api.post(f'/api/projects/{pid}/jobs', headers=headers, json={
        'media_file_id': mid, 'is_diarization_requested': True,
        'expected_speaker_count': 1, 'is_minutes_requested': True}).json()['job_id']
    worker.process_job.run(next_job)
    assert calls == ['asr', 'asr']
    completed = api.get('/api/jobs/' + next_job, headers=headers).json()
    assert completed['job_status_code'] == 'SUCCEEDED'
    assert next(s for s in completed['stages'] if s['job_stage_type_code'] == 'DIARIZE')['stage_status_code'] == 'SUCCEEDED'
    transcript = api.get(f'/api/projects/{pid}/transcripts/current', headers=headers).json()
    segment = transcript['segments'][0]
    assert segment['speaker_id'] is not None
    speaker = next(s for s in transcript['speakers'] if s['speaker_id'] == segment['speaker_id'])
    assert speaker['display_name'] == 'Người nói 1'
    assert next(s for s in transcript['speakers'] if s['speaker_id'] == old_speaker['speaker_id'])['display_name'] == 'Tên đã sửa'


@pytest.mark.parametrize('interrupt', ['cancel', 'revoke', 'memory'])
def test_diarization_fallback_cannot_publish_after_interruption(api, accounts, monkeypatch, interrupt):
    from app import worker
    from app.api import jobs
    from app.core.db import connection, one
    from app.services import processors
    from .test_jobs import uploaded
    monkeypatch.setattr(jobs, 'enqueue', lambda jid: None)
    monkeypatch.setattr(d, 'available', lambda: True)
    pid, mid, headers = uploaded(api, accounts)
    jid = api.post(f'/api/projects/{pid}/jobs', headers=headers, json={
        'media_file_id': mid, 'is_diarization_requested': True, 'is_minutes_requested': True}).json()['job_id']
    monkeypatch.setattr(processors, 'transcribe', lambda *a, **k: {
        'duration_ms': 1000, 'segments': [{'start_ms': 0, 'end_ms': 1000, 'segment_text': 'Xin chào'}]})
    def fail(*args):
        if interrupt == 'cancel':
            assert api.post('/api/jobs/' + jid + '/cancel', headers=headers).status_code == 200
        elif interrupt == 'revoke':
            with connection() as conn:
                conn.execute('UPDATE app_user SET is_active=false WHERE user_id=%s', (accounts['manager']['user_id'],))
        else:
            raise MemoryError('Worker memory exhausted')
        raise RuntimeError('Model unavailable')
    monkeypatch.setattr(d, 'diarize', fail)
    worker.process_job.run(jid)
    with connection() as conn:
        job = one(conn, 'SELECT * FROM processing_job WHERE job_id=%s', (jid,))
        assert job['job_status_code'] == ('CANCELED' if interrupt == 'cancel' else 'FAILED')
        assert one(conn, 'SELECT count(*) AS n FROM transcript WHERE project_id=%s', (pid,))['n'] == 0
        assert one(conn, 'SELECT count(*) AS n FROM minutes WHERE project_id=%s', (pid,))['n'] == 0
        if interrupt == 'revoke':
            assert 'quyền' in job['error_message']
