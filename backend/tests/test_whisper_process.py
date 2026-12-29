import subprocess
import sys
from pathlib import Path
from types import SimpleNamespace

import pytest

from app.services import whisper_process


def test_reports_completed_frames_without_regressing(monkeypatch):
    ticks = iter((1, 1.1, 2.1, 3.1))
    monkeypatch.setattr(whisper_process, 'monotonic', lambda: next(ticks))
    reports = []
    progress = whisper_process.FrameProgress(100, lambda done, total: reports.append((done, total)))
    progress.update(10)
    progress.update(10)
    progress.update(-15)
    progress.update(50)
    assert reports == [(10, 100), (55, 100)]


def test_cancellation_terminates_running_whisper_subprocess(monkeypatch):
    children = []

    def start(_command, **options):
        child = subprocess.Popen([sys.executable, '-c', 'import time; time.sleep(60)'], **options)
        children.append(child)
        return child

    def check_canceled():
        if children:
            assert children[0].poll() is None
            raise RuntimeError('Canceled by user')

    monkeypatch.setattr(whisper_process, 'subprocess', SimpleNamespace(
        Popen=start, DEVNULL=subprocess.DEVNULL, TimeoutExpired=subprocess.TimeoutExpired,
        run=subprocess.run,
    ))
    with pytest.raises(RuntimeError, match='Canceled by user'):
        whisper_process.transcribe(Path('audio.wav'), 'th', '',
                                   on_progress=None, check_canceled=check_canceled)
    assert len(children) == 1 and children[0].poll() is not None
