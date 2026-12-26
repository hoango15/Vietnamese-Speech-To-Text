"""Run local Whisper in an isolated process that the worker can cancel."""
import json
from importlib import import_module
import os
from pathlib import Path
import signal
import subprocess
import sys
import tempfile
from time import monotonic
from types import SimpleNamespace
from unittest.mock import patch


def _stop(process):
    if process.poll() is not None:
        return
    if os.name == 'nt':
        # FFmpeg may still be decoding in a descendant process.
        subprocess.run(['taskkill', '/PID', str(process.pid), '/T', '/F'],
                       capture_output=True, check=False)
        if process.poll() is None:
            process.kill()
    else:
        try:
            os.killpg(process.pid, signal.SIGKILL)
        except ProcessLookupError:
            pass
    process.wait()


def transcribe(path, language, prompt, *, on_progress, check_canceled):
    check_canceled()
    with tempfile.TemporaryDirectory(prefix='thanh-am-whisper-') as directory:
        work = Path(directory)
        (work / 'request.json').write_text(json.dumps([str(path.resolve()), language, prompt]), encoding='utf-8')
        progress_path = work / 'progress.jsonl'
        backend = str(Path(__file__).resolve().parents[2])
        python_path = os.pathsep.join(filter(None, (backend, os.environ.get('PYTHONPATH'))))
        process = subprocess.Popen(
            [sys.executable, '-m', 'app.services.whisper_process', directory],
            env={**os.environ, 'PYTHONPATH': python_path}, stdin=subprocess.DEVNULL,
            start_new_session=os.name != 'nt',
        )
        reported = 0
        try:
            while True:
                try:
                    process.wait(timeout=1)
                except subprocess.TimeoutExpired:
                    pass
                check_canceled()
                if on_progress and progress_path.exists():
                    with progress_path.open('r', encoding='utf-8') as progress:
                        progress.seek(reported)
                        while line := progress.readline():
                            if not line.endswith('\n'):
                                break
                            on_progress(*json.loads(line))
                            reported = progress.tell()
                if process.returncode is not None:
                    break
            result_path = work / 'result.json'
            if not result_path.is_file():
                raise RuntimeError('Tiến trình Whisper đã dừng trước khi trả kết quả.')
            payload = json.loads(result_path.read_text(encoding='utf-8'))
            if 'error' in payload:
                raise RuntimeError(payload['error'])
            return payload['result']
        finally:
            _stop(process)


def _run_child(work):
    from .processors import transcribe_local

    path, language, prompt = json.loads((work / 'request.json').read_text(encoding='utf-8'))

    duration_ms = 0

    def progress(done, total):
        nonlocal duration_ms
        duration_ms = total
        with (work / 'progress.jsonl').open('a', encoding='utf-8') as stream:
            stream.write(json.dumps([done, total]) + '\n')

    def frames_processed(done, total):
        if duration_ms and 0 < done < total:
            progress(round(duration_ms * done / total), duration_ms)

    # Whisper's pinned transcribe implementation reports decoded frames to tqdm.
    # Replace that module binding only inside this dedicated subprocess.
    whisper = import_module('whisper.transcribe')
    try:
        with patch.object(whisper, 'tqdm', SimpleNamespace(
            tqdm=lambda *, total, **_: FrameProgress(total, frames_processed),
        )):
            result = transcribe_local(Path(path), language, prompt, on_progress=progress)
        payload = {'result': result}
    except (ValueError, RuntimeError) as error:
        payload = {'error': str(error)}
    (work / 'result.json').write_text(json.dumps(payload, ensure_ascii=False), encoding='utf-8')


class FrameProgress:
    def __init__(self, total, publish):
        self.total = total
        self.publish = publish
        self.done = 0
        self.reported = 0
        self.last_report = float('-inf')

    def __enter__(self):
        return self

    def __exit__(self, *args):
        return False

    def update(self, frames):
        self.done = max(0, min(self.total, self.done + frames))
        now = monotonic()
        if self.done > self.reported and now - self.last_report >= 1:
            self.publish(self.done, self.total)
            self.reported = self.done
            self.last_report = now


if __name__ == '__main__':
    _run_child(Path(sys.argv[1]))
