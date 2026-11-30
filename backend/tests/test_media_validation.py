import io
import json
import subprocess
import wave
import shutil
from unittest.mock import patch

import pytest
from fastapi import HTTPException

from app.api.media import verify_file, source_kind


def wav_file(tmp_path):
    stream = io.BytesIO()
    with wave.open(stream, 'wb') as audio:
        audio.setnchannels(1)
        audio.setsampwidth(2)
        audio.setframerate(16000)
        audio.writeframes(b'\0' * 320)
    path = tmp_path / 'source.wav'
    path.write_bytes(stream.getvalue())
    return path


def probe_result(streams=None, duration='0.01'):
    return subprocess.CompletedProcess([], 0, json.dumps({
        'streams': streams if streams is not None else [{'codec_type': 'audio', 'codec_name': 'pcm_s16le'}],
        'format': {'duration': duration},
    }), '')


def test_probe_preserves_duration_and_uses_safe_bounded_arguments(tmp_path):
    path = wav_file(tmp_path)
    with patch('shutil.which', return_value='ffprobe'), \
            patch('subprocess.run', return_value=probe_result()) as probe:
        assert verify_file(path, 'ORIGINAL_AUDIO') == {'duration_ms': 10}
    command = probe.call_args.args[0]
    assert command[0] == 'ffprobe' and command[-1] == str(path)
    assert command[command.index('-protocol_whitelist') + 1] == 'file,pipe'
    assert probe.call_args.kwargs['timeout'] == 30
    assert not probe.call_args.kwargs.get('shell')


@pytest.mark.parametrize('reply', [
    probe_result(streams=[]),
    probe_result(streams=[{'codec_type': 'video', 'codec_name': 'h264'}]),
    probe_result(duration='nan'),
    probe_result(duration='-1'),
    probe_result(duration='14401'),
    subprocess.CompletedProcess([], 0, '{invalid', ''),
])
def test_probe_rejects_invalid_or_excessive_audio(tmp_path, reply):
    with patch('shutil.which', return_value='ffprobe'), \
            patch('subprocess.run', return_value=reply), \
            pytest.raises(HTTPException) as error:
        verify_file(wav_file(tmp_path), 'ORIGINAL_AUDIO')
    assert error.value.status_code == 422


@pytest.mark.parametrize('failure', [
    subprocess.CalledProcessError(1, 'ffprobe', stderr='private-media-content'),
    subprocess.TimeoutExpired('ffprobe', 30),
    OSError('private-path'),
])
def test_probe_errors_are_safe_and_actionable(tmp_path, failure):
    with patch('shutil.which', return_value='ffprobe'), \
            patch('subprocess.run', side_effect=failure), \
            pytest.raises(HTTPException) as error:
        verify_file(wav_file(tmp_path), 'ORIGINAL_AUDIO')
    assert error.value.status_code in (422, 503)
    assert 'private' not in error.value.detail


def test_missing_probe_reports_configuration_failure(tmp_path):
    with patch('shutil.which', return_value=None), pytest.raises(HTTPException) as error:
        verify_file(wav_file(tmp_path), 'ORIGINAL_AUDIO')
    assert error.value.status_code == 503
    assert 'FFprobe' in error.value.detail


def test_header_only_forged_audio_is_rejected_by_real_probe(tmp_path):
    if not shutil.which('ffprobe'):
        pytest.skip('Requires real FFprobe (included in API/worker images)')
    path = tmp_path / 'forged.wav'
    path.write_bytes(b'RIFF' + b'\0' * 4 + b'WAVE' + b'private-not-audio')
    with pytest.raises(HTTPException) as error:
        verify_file(path, 'ORIGINAL_AUDIO')
    assert error.value.status_code == 422


def pipe_webm(tmp_path, video=False):
    if not shutil.which('ffmpeg') or not shutil.which('ffprobe'):
        pytest.skip('Requires FFmpeg and FFprobe')
    command = ['ffmpeg', '-v', 'error', '-f', 'lavfi', '-i', 'sine=frequency=440:duration=1']
    if video:
        command += ['-f', 'lavfi', '-i', 'color=c=black:s=32x32:d=1', '-c:v', 'libvpx', '-shortest']
    command += ['-c:a', 'libopus', '-f', 'webm', 'pipe:1']
    raw = subprocess.run(command, capture_output=True, check=True, timeout=30).stdout
    path = tmp_path / 'recording.weba'
    path.write_bytes(raw)
    return path


def test_browser_webm_is_audio_and_normalizes_missing_duration_without_changing_raw_upload(tmp_path):
    from app.api.media import normalize_web_audio
    original = pipe_webm(tmp_path)
    raw = original.read_bytes()
    normalized, metadata = normalize_web_audio(original)
    try:
        assert source_kind('recording.weba') == 'ORIGINAL_AUDIO'
        assert original.read_bytes() == raw
        assert 900 <= metadata['duration_ms'] <= 1200
        assert verify_file(normalized, 'ORIGINAL_AUDIO') == metadata
    finally:
        normalized.unlink()


def test_disguised_video_recording_is_rejected_and_candidate_is_cleaned(tmp_path):
    from app.api.media import normalize_web_audio
    original = pipe_webm(tmp_path, video=True)
    before = set(tmp_path.iterdir())
    with pytest.raises(HTTPException) as error:
        normalize_web_audio(original)
    assert error.value.status_code == 422
    assert set(tmp_path.iterdir()) == before


@pytest.mark.parametrize('failure', [subprocess.TimeoutExpired('ffmpeg', 30), subprocess.CalledProcessError(1, 'ffmpeg')])
def test_web_audio_normalization_failure_retains_upload_and_cleans_candidate(tmp_path, failure):
    from app.api.media import normalize_web_audio
    original = tmp_path / 'recording.weba'
    original.write_bytes(b'\x1aE\xdf\xa3' + b'original-upload')
    with patch('shutil.which', return_value='ffmpeg'), patch('subprocess.run', side_effect=failure), pytest.raises(HTTPException) as error:
        normalize_web_audio(original)
    assert error.value.status_code == 422
    assert list(tmp_path.iterdir()) == [original]
    assert original.read_bytes().endswith(b'original-upload')
