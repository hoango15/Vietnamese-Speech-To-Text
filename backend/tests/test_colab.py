import math
from pathlib import Path
import wave

import httpx
import pytest

from app.services import processors

HTTP_CLIENT = httpx.Client


@pytest.fixture
def remote(monkeypatch, tmp_path):
    monkeypatch.setenv('ASR_PROVIDER', 'colab')
    monkeypatch.setenv('TEXT_PROVIDER', 'colab')
    monkeypatch.setenv('COLAB_NGROK_URL', 'https://colab.example.test')
    monkeypatch.setenv('COLAB_AUDIO_PROFILE', 'noisy')
    requests = []
    responses = []
    original = httpx.Client

    def handle(request):
        request.read()
        requests.append(request)
        result = responses.pop(0)
        if isinstance(result, Exception):
            raise result
        return result if isinstance(result, httpx.Response) else httpx.Response(200, json=result)

    monkeypatch.setattr(httpx, 'Client', lambda **kwargs: original(transport=httpx.MockTransport(handle), **kwargs))
    monkeypatch.setattr(processors, '_tool', lambda name: 'ffmpeg')

    def encode(command, *args, **kwargs):
        if 'input' in kwargs:
            # Replace only FFmpeg; retain raw samples to inspect the actual outgoing multipart body.
            Path(command[-1]).write_bytes(b'fLaC' + kwargs['input'])
            return
        with wave.open(command[-1], 'wb') as output:
            output.setnchannels(1)
            output.setsampwidth(2)
            output.setframerate(16000)
            output.writeframes(b'\x00\x00' * (16000 * 181))

    monkeypatch.setattr(processors, '_run', encode)
    source = tmp_path / 'source.mp4'
    source.write_bytes(b'controlled-media')
    return source, responses, requests


def test_colab_asr_chunks_and_offsets_using_local_frame_duration(remote):
    source, responses, requests = remote
    responses.extend([
        {'language': 'vi', 'segments': [{'start': .125, 'end': 1.75, 'text': ' Xin chào '}]},
        {'language': 'vi', 'segments': [{'start': .1, 'end': .9, 'text': 'Đoạn sau'}]},
    ])
    result = processors.transcribe(source, 'vi', 'Thanh Âm')
    assert result == {'duration_ms': 181000, 'language_code': 'vi', 'segments': [
        {'start_ms': 125, 'end_ms': 1750, 'segment_text': 'Xin chào', 'words': []},
        {'start_ms': 180100, 'end_ms': 180900, 'segment_text': 'Đoạn sau', 'words': []},
    ]}
    assert len(requests) == 2
    assert all(str(request.url) == 'https://colab.example.test/transcribe' for request in requests)
    payload = requests[0].content
    assert b'name="audio_profile"\r\n\r\nnoisy' in payload
    assert 'Thanh Âm'.encode() in payload
    assert b'filename="chunk.flac"' in payload
    assert b'audio/flac' in payload and b'fLaC' in payload
    from email.parser import BytesParser
    files = []
    for request in requests:
        body = BytesParser().parsebytes(('Content-Type: ' + request.headers['Content-Type'] + '\r\n\r\n').encode() + request.content)
        files.append(next(part.get_payload(decode=True) for part in body.get_payload() if part.get_filename()))
    assert files == [b'fLaC' + b'\0\0' * (16000 * 180), b'fLaC' + b'\0\0' * 16000]


def test_colab_reports_only_completed_validated_audio_chunks(remote):
    source, responses, requests = remote
    responses.extend([{'segments': []}, {'segments': []}])
    progress = []
    processors.transcribe(source, on_progress=lambda done, total: progress.append((done, total, len(requests))))
    assert progress == [(0, 181000, 0), (180000, 181000, 1), (181000, 181000, 2)]


def test_colab_asr_keeps_provider_word_timings_with_chunk_offsets(remote):
    source, responses, _ = remote
    responses.extend([
        {'segments': [{'start': 0, 'end': 1, 'text': 'Đoạn trước'}]},
        {'segments': [{'start': .1, 'end': .9, 'text': 'Xin chào.', 'words': [
            {'start': .14, 'end': .4, 'word': ' Xin', 'probability': .94},
            {'start': .46, 'end': .88, 'word': ' chào.'},
        ]}]},
    ])
    result = processors.transcribe(source)
    assert result['segments'][0]['words'] == []
    assert result['segments'][1]['words'] == [
        {'start_ms': 180140, 'end_ms': 180400, 'word_text': 'Xin', 'confidence_score': .94},
        {'start_ms': 180460, 'end_ms': 180880, 'word_text': 'chào.'},
    ]


@pytest.mark.parametrize('words', [
    'invalid',
    [{'start': .1, 'end': .5, 'word': 'Ngoài'}],
    [{'start': .4, 'end': .5, 'word': ' '}],
    [{'start': .4, 'end': .5, 'word': 'Tin cậy', 'probability': True}],
    [{'start': .4, 'end': .5, 'word': 'Tin cậy', 'probability': 1.1}],
    [{'start': .4, 'end': .5, 'word': 'Tin cậy', 'probability': math.nan}],
    [{'start': .4, 'end': math.inf, 'word': 'Vô hạn'}],
    [{'start': .4, 'end': .5, 'word': 'Một'}, {'start': .45, 'end': .6, 'word': 'Hai'}],
])
def test_colab_asr_rejects_invalid_provider_word_timings(remote, words):
    import json
    source, responses, _ = remote
    responses.append(httpx.Response(200, content=json.dumps({'segments': [
        {'start': .3, 'end': .8, 'text': 'Nội dung', 'words': words},
    ]})))
    responses.append({'segments': []})
    with pytest.raises(RuntimeError, match='Colab'):
        processors.transcribe(source)


def test_colab_does_not_count_an_invalid_chunk_as_completed(remote):
    source, responses, _ = remote
    responses.extend([{'segments': []}, {'segments': [{'start': -1, 'end': 1, 'text': 'invalid'}]}])
    progress = []
    with pytest.raises(RuntimeError, match='Colab'):
        processors.transcribe(source, on_progress=lambda done, total: progress.append((done, total)))
    assert progress == [(0, 181000), (180000, 181000)]


@pytest.mark.parametrize('segment', [
    {'start': -1, 'end': 1, 'text': 'x'},
    {'start': -.0001, 'end': 1, 'text': 'x'},
    {'start': 2, 'end': 1, 'text': 'x'},
    {'start': math.nan, 'end': 1, 'text': 'x'},
    {'start': 0, 'end': math.inf, 'text': 'x'},
    {'start': 0, 'end': 999, 'text': 'x'},
    {'start': 0, 'end': 1e308, 'text': 'x'},
    {'start': True, 'end': 1, 'text': 'x'},
    {'start': 0, 'end': 1, 'text': {'wrong': 'shape'}},
])
def test_colab_asr_rejects_invalid_remote_segments(remote, segment):
    source, responses, _ = remote
    # A raw JSON body permits NaN/Infinity fixtures to exercise boundary validation.
    import json
    responses.append(httpx.Response(200, content=json.dumps({'segments': [segment]})))
    with pytest.raises(RuntimeError, match='Colab'):
        processors.transcribe(source)


@pytest.mark.parametrize('payload', [[], {}, {'segments': 'invalid'}, {'segments': [{'text': 'no timings'}]}])
def test_colab_asr_rejects_missing_or_malformed_segments(remote, payload):
    source, responses, _ = remote
    responses.append(payload)
    with pytest.raises(RuntimeError, match='Colab'):
        processors.transcribe(source)


def test_colab_retries_transient_failures_with_bounded_attempts(remote, monkeypatch):
    from app.services import colab
    _, responses, requests = remote
    monkeypatch.setattr(colab.time, 'sleep', lambda seconds: None)
    responses.extend([httpx.Response(503), httpx.Response(429), {'result': 'Đã sửa.'}])
    assert colab.process_text('da sua', 'fix_grammar') == 'Đã sửa.'
    assert len(requests) == 3
    responses.extend([httpx.Response(503)] * 3)
    with pytest.raises(RuntimeError, match='Colab'):
        colab.process_text('da sua', 'fix_grammar')
    assert len(requests) == 6


def test_colab_timeout_and_invalid_json_are_actionable(remote, monkeypatch):
    from app.services import colab
    _, responses, _ = remote
    monkeypatch.setattr(colab.time, 'sleep', lambda seconds: None)
    responses.extend([httpx.ReadTimeout('timeout')] * 3)
    with pytest.raises(RuntimeError, match='Colab'):
        colab.process_text('văn bản', 'summarize')
    responses.append(httpx.Response(200, text='<html>offline</html>'))
    with pytest.raises(RuntimeError, match='Colab'):
        colab.process_text('văn bản', 'summarize')


def test_colab_asr_reports_an_offline_ngrok_tunnel_with_recovery_steps(remote):
    source, responses, _ = remote
    responses.append(httpx.Response(404, headers={'ngrok-error-code': 'ERR_NGROK_3200'},
                                    text='<html>Offline tunnel</html>'))
    with pytest.raises(RuntimeError, match='ERR_NGROK_3200.*COLAB_NGROK_URL'):
        processors.transcribe(source)


@pytest.mark.parametrize('url', ['', 'file:///etc/passwd', 'https://user:password@example.test', 'https://example.test?token=x'])
def test_colab_requires_explicit_valid_configuration_before_network(remote, monkeypatch, url):
    from app.services import colab
    _, _, requests = remote
    monkeypatch.setenv('COLAB_NGROK_URL', url)
    with pytest.raises(RuntimeError, match='COLAB_NGROK_URL'):
        colab.process_text('nội dung', 'summarize')
    assert requests == []


@pytest.mark.parametrize('payload', ['Đã sửa.', {'result': 'Đã sửa.'}, {'text': 'Đã sửa.'},
                                     {'corrected_text': 'Đã sửa.'}, {'processed_text': 'Đã sửa.'}])
def test_colab_text_normalizes_the_processing_response(remote, payload):
    from app.services import colab
    _, responses, requests = remote
    responses.append(payload)
    assert colab.process_text('da sua', 'fix_grammar') == 'Đã sửa.'
    assert str(requests[0].url) == 'https://colab.example.test/process-text'
    import json
    assert json.loads(requests[0].content) == {'text': 'da sua', 'task_type': 'fix_grammar'}


def test_colab_summary_retains_source_backed_minutes_details(remote):
    _, responses, _ = remote
    responses.append({'summary': 'Chúng ta thống nhất kiểm thử.'})
    result = processors.extract_minutes([
        {'start_ms': 500, 'segment_text': 'Chúng ta thống nhất kiểm thử.'},
        {'start_ms': 1500, 'segment_text': 'Giao Lan chuẩn bị báo cáo.'},
    ])
    assert 'Chúng ta thống nhất kiểm thử.' in result['summary_text']
    assert result['decisions'] == [{'decision_text': 'Chúng ta thống nhất kiểm thử.', 'source_start_ms': 500}]
    assert result['action_items'][-1] == {'item_title': 'Giao Lan chuẩn bị báo cáo',
        'item_description': 'Giao Lan chuẩn bị báo cáo.', 'assignee_name': 'Lan', 'due_date': None,
        'action_item_status_code': None, 'source_start_ms': 1500}
    assert processors.minutes_model() == 'colab'


def test_capabilities_advertise_configured_colab_without_a_local_whisper_model(remote, monkeypatch):
    monkeypatch.setattr(processors.shutil, 'which', lambda name: 'ffmpeg' if name == 'ffmpeg' else None)
    capabilities = processors.capabilities()
    assert capabilities['asr'] is True
    assert capabilities['asr_model'] == 'colab-whisper'
    assert capabilities['asr_provider'] == 'colab'
    assert capabilities['text_provider'] == 'colab'
    assert capabilities['grammar'] is True and capabilities['llm'] is True


def test_text_processing_stays_disabled_by_default(remote, monkeypatch):
    from app.services import colab
    _, _, requests = remote
    monkeypatch.delenv('TEXT_PROVIDER')
    with pytest.raises(RuntimeError, match='TEXT_PROVIDER'):
        colab.process_text('nội dung', 'summarize')
    assert processors.minutes_model() == 'local-extractive'
    assert requests == []


def test_synchronous_text_retries_stop_before_the_proxy_budget(remote, monkeypatch):
    from app.services import colab
    _, responses, requests = remote
    now = [0.0]
    monkeypatch.setattr(colab.time, 'monotonic', lambda: now[0])
    monkeypatch.setattr(colab.time, 'sleep', lambda seconds: now.__setitem__(0, now[0] + seconds))
    def slow(request):
        request.read()
        requests.append(request)
        now[0] += 85
        return httpx.Response(503) if len(requests) < 3 else httpx.Response(200, json={'text': 'Late result'})
    # The fake HTTP transport advances time; the actual retry/deadline handling remains real.
    monkeypatch.setattr(httpx, 'Client', lambda **kwargs: HTTP_CLIENT(transport=httpx.MockTransport(slow), **kwargs))
    with pytest.raises(RuntimeError, match='thời gian'):
        colab.process_text('nội dung', 'summarize')
    assert len(requests) == 3
    assert all(request.extensions['timeout']['read'] <= 60 for request in requests)


def test_minutes_chunks_share_one_total_provider_deadline(remote, monkeypatch):
    import json
    from app.services import colab
    _, _, requests = remote
    now = [0.0]
    monkeypatch.setattr(colab.time, 'monotonic', lambda: now[0])
    def slow(request):
        request.read()
        requests.append(request)
        now[0] += 130
        source = json.loads(request.content)['text'].splitlines()[0]
        return httpx.Response(200, json={'summary': source})
    monkeypatch.setattr(httpx, 'Client', lambda **kwargs: HTTP_CLIENT(transport=httpx.MockTransport(slow), **kwargs))
    result = processors.extract_minutes([{'start_ms': i * 1000,
        'segment_text': ('Ngân sách cần rà soát. ' * 350)} for i in range(4)])
    assert len(requests) == 2
    assert 'Colab' in result['notes_text']
