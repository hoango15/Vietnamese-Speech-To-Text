import sys
import types

import pytest
import psycopg
from billiard.exceptions import SoftTimeLimitExceeded

from app import worker
from app.core import config
from app.services import diarization


def test_partial_speaker_assignment_reports_detected_count(monkeypatch):
    stages = []
    monkeypatch.setattr(worker, 'stage', lambda *args: stages.append(args))
    worker.finish_diarization('job', {'speakers': [{}]}, expected_speaker_count=2)
    assert stages == [('job', 'DIARIZE', 'SUCCEEDED', 'Chỉ gán được 1/2 người nói vào bản ghi.')]


@pytest.mark.parametrize('failure', [
    MemoryError('memory exhausted'), PermissionError('access denied'),
    SoftTimeLimitExceeded(), psycopg.OperationalError('connection lost'),
    RuntimeError('DefaultCPUAllocator: not enough memory'),
])
def test_wrapped_model_system_errors_are_not_treated_as_optional_failure(tmp_path, monkeypatch, failure):
    np = pytest.importorskip('numpy')
    monkeypatch.setattr(config, 'STORAGE_ROOT', tmp_path)
    monkeypatch.setattr(worker, 'stage', lambda *args: None)
    monkeypatch.setattr(diarization, 'decode_audio', lambda path: np.ones(32000, dtype=np.float32))
    monkeypatch.setitem(sys.modules, 'resemblyzer', types.SimpleNamespace(preprocess_wav=lambda audio, **kwargs: audio))
    def encoder():
        raise failure
    monkeypatch.setattr(diarization, '_encoder', encoder)
    with pytest.raises(RuntimeError) as error:
        worker.diarization_result('job', {}, {'storage_key': 'audio.wav'}, {'segments': [
            {'start_ms': 0, 'end_ms': 1000, 'segment_text': 'Nội dung cuộc họp'}]})
    assert error.value is failure or error.value.__cause__ is failure


def test_decode_timeout_cannot_be_treated_as_optional_model_failure(tmp_path, monkeypatch):
    import subprocess
    monkeypatch.setattr(config, 'STORAGE_ROOT', tmp_path)
    monkeypatch.setattr(worker, 'stage', lambda *args: None)
    def decode(path):
        try:
            raise subprocess.TimeoutExpired('ffmpeg', 3600)
        except subprocess.TimeoutExpired as exc:
            raise RuntimeError('FFmpeg timeout') from exc
    monkeypatch.setattr(diarization, 'decode_audio', decode)
    with pytest.raises(RuntimeError, match='timeout'):
        worker.diarization_result('job', {}, {'storage_key': 'audio.wav'}, {'segments': []})
