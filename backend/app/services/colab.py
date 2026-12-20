"""Colab processing contract from be.zip, adapted to the persistent backend."""
import os
from pathlib import Path
from tempfile import TemporaryDirectory
import time
from typing import Callable
from urllib.parse import urlsplit
import wave

import httpx


def provider(name: str) -> str:
    value = os.getenv(name, 'local').strip().lower()
    if value not in {'local', 'colab'}:
        raise RuntimeError(f'{name} phải là local hoặc colab.')
    return value


def _url() -> str:
    value = os.getenv('COLAB_NGROK_URL', '').strip().rstrip('/')
    try:
        parts = urlsplit(value)
        valid = (parts.scheme in {'http', 'https'} and parts.hostname and parts.port != 0
                 and not parts.username and not parts.password and not parts.query and not parts.fragment)
    except ValueError:
        valid = False
    if not valid:
        raise RuntimeError('Đặt COLAB_NGROK_URL tới URL HTTP(S) của dịch vụ Colab, không kèm thông tin đăng nhập hoặc query.')
    return value


def configured(name: str) -> bool:
    try:
        return provider(name) == 'colab' and bool(_url())
    except RuntimeError:
        return False


def asr_endpoint_configured() -> bool:
    try:
        return bool(_url())
    except RuntimeError:
        return False


def _post(client: httpx.Client, endpoint: str, *, deadline: float | None = None, **kwargs):
    for attempt in range(3):
        if deadline is not None:
            remaining=deadline-time.monotonic()
            if remaining<=0:
                raise RuntimeError('Colab xử lý quá thời gian chờ. Hãy thử lại sau.')
            kwargs['timeout']=httpx.Timeout(min(60,remaining),connect=min(10,remaining))
        try:
            for _, file, *_ in kwargs.get('files', {}).values():
                file.seek(0)
            response = client.post(endpoint, **kwargs)
        except httpx.RequestError as exc:
            if attempt < 2:
                time.sleep(2 ** attempt)
                continue
            raise RuntimeError('Không kết nối được Colab hoặc đã quá thời gian chờ. Kiểm tra dịch vụ rồi chạy lại.') from exc
        if deadline is not None and time.monotonic()>=deadline:
            raise RuntimeError('Colab xử lý quá thời gian chờ. Hãy thử lại sau.')
        if response.headers.get('ngrok-error-code') == 'ERR_NGROK_3200':
            raise RuntimeError('Colab/ngrok đang ngoại tuyến (ERR_NGROK_3200). Chạy lại server/ngrok trong Colab; '
                               'cập nhật COLAB_NGROK_URL nếu URL thay đổi rồi chạy lại tác vụ.')
        if response.status_code == 429 or response.status_code >= 500:
            if attempt < 2:
                time.sleep(2 ** attempt)
                continue
        if not 200 <= response.status_code < 300:
            raise RuntimeError(f'Colab trả HTTP {response.status_code}. Kiểm tra cấu hình và dịch vụ rồi chạy lại.')
        try:
            return response.json()
        except ValueError as exc:
            raise RuntimeError('Colab trả dữ liệu JSON không hợp lệ.') from exc


def process_text(text: str, task_type: str, *, deadline: float | None = None) -> str:
    if provider('TEXT_PROVIDER') != 'colab':
        raise RuntimeError('Bật TEXT_PROVIDER=colab và cấu hình COLAB_NGROK_URL để xử lý văn bản.')
    if task_type not in {'fix_grammar', 'summarize'}:
        raise ValueError('Tác vụ văn bản không được hỗ trợ.')
    limit = 50000 if task_type == 'fix_grammar' else 2000000
    if not isinstance(text, str) or not text.strip() or len(text) > limit:
        raise ValueError(f'Văn bản phải có nội dung và không quá {limit} ký tự.')
    url = _url() + '/process-text'
    # Synchronous editor requests share nginx's 300-second budget; late results must never be saved.
    deadline=min(deadline, time.monotonic()+240) if deadline is not None else time.monotonic()+240
    with httpx.Client(timeout=60, follow_redirects=False, trust_env=False) as client:
        result = _post(client, url, deadline=deadline, json={'text': text, 'task_type': task_type})
    if isinstance(result, dict):
        result = next((result[key] for key in ('result', 'text', 'processed_text', 'corrected_text', 'summary')
                       if isinstance(result.get(key), str) and result[key].strip()), None)
    if not isinstance(result, str) or not result.strip() or len(result) > (50000 if task_type == 'fix_grammar' else 100000):
        raise RuntimeError('Colab trả kết quả văn bản rỗng hoặc không hợp lệ.')
    return result.strip()


def _words(items, offset_ms: int, segment_start: float, segment_end: float, end_ms: int) -> list[dict]:
    if items is None:
        return []
    if not isinstance(items, list) or len(items) > 50000:
        raise RuntimeError('Colab trả danh sách từ không hợp lệ.')
    words = []
    previous_end = segment_start
    for item in items:
        if not isinstance(item, dict):
            raise RuntimeError('Colab trả từ không hợp lệ.')
        start, end, text = item.get('start'), item.get('end'), item.get('word')
        confidence = item.get('probability')
        if (type(start) not in (int, float) or type(end) not in (int, float)
                or not previous_end <= start <= end <= segment_end
                or not isinstance(text, str) or not text.strip() or len(text) > 50000
                or (confidence is not None and
                    (type(confidence) not in (int, float) or not 0 <= confidence <= 1))):
            raise RuntimeError('Colab trả timestamp, nội dung hoặc độ tin cậy của từ không hợp lệ.')
        previous_end = end
        start_ms, word_end_ms = round(start * 1000), min(round(end * 1000), end_ms)
        if start_ms > word_end_ms:
            raise RuntimeError('Colab trả từ nằm ngoài thời lượng nguồn.')
        word = {'start_ms': offset_ms + start_ms, 'end_ms': offset_ms + word_end_ms, 'word_text': text.strip()}
        if confidence is not None:
            word['confidence_score'] = confidence
        words.append(word)
    return words


def _segments(payload, offset_ms: int, duration_ms: int) -> list[dict]:
    if not isinstance(payload, dict) or not isinstance(payload.get('segments'), list) or len(payload['segments']) > 20000:
        raise RuntimeError('Colab trả danh sách đoạn không hợp lệ.')
    segments = []
    previous_end = 0
    for item in payload['segments']:
        if not isinstance(item, dict):
            raise RuntimeError('Colab trả đoạn không hợp lệ.')
        start, end, text = item.get('start'), item.get('end'), item.get('text')
        if (type(start) not in (int, float) or type(end) not in (int, float)
                or not 0 <= start < end <= (duration_ms + 500) / 1000
                or not isinstance(text, str) or len(text) > 50000):
            raise RuntimeError('Colab trả timestamp hoặc nội dung đoạn không hợp lệ.')
        start_ms, end_ms = round(start * 1000), round(end * 1000)
        if start_ms < previous_end or end_ms <= start_ms or end_ms > duration_ms + 500:
            raise RuntimeError('Colab trả timestamp âm, chồng lấn hoặc vượt thời lượng nguồn.')
        end_ms = min(end_ms, duration_ms)
        if end_ms <= start_ms:
            raise RuntimeError('Colab trả đoạn nằm ngoài thời lượng nguồn.')
        previous_end = end_ms
        words = _words(item.get('words'), offset_ms, start, end, end_ms)
        if text.strip():
            segments.append({'start_ms': offset_ms + start_ms, 'end_ms': offset_ms + end_ms,
                             'segment_text': text.strip(), 'words': words})
    return segments


def transcribe(path: Path, language: str = 'vi', prompt: str = '', *,
               on_progress: Callable[[int, int], None] | None = None, explicit: bool = False) -> dict:
    from .processors import _input_path, _run, _tool
    path = _input_path(path)
    if not explicit and provider('ASR_PROVIDER') != 'colab':
        raise RuntimeError('Bật ASR_PROVIDER=colab để dùng nhận dạng Colab.')
    url = _url() + '/transcribe'
    profile = os.getenv('COLAB_AUDIO_PROFILE', 'default')
    if profile not in {'default', 'noisy', 'whisper'}:
        raise RuntimeError('COLAB_AUDIO_PROFILE phải là default, noisy hoặc whisper.')
    ffmpeg = _tool('ffmpeg')
    with TemporaryDirectory(prefix='thanh-am-colab-') as directory:
        wav = Path(directory) / 'source.wav'
        _run([ffmpeg, '-nostdin', '-v', 'error', '-protocol_whitelist', 'file,pipe',
              '-i', str(path), '-vn', '-ac', '1', '-ar', '16000', '-c:a', 'pcm_s16le', str(wav)], 'FFmpeg', 3600)
        timeout = httpx.Timeout(connect=20, read=900, write=180, pool=30)
        with wave.open(str(wav), 'rb') as audio, httpx.Client(timeout=timeout, follow_redirects=False, trust_env=False) as client:
            rate, frames = audio.getframerate(), audio.getnframes()
            if rate <= 0 or frames <= 0:
                raise ValueError('Tệp không chứa âm thanh có thể nhận dạng.')
            duration_ms = round(frames * 1000 / rate)
            if duration_ms > 2147483647:
                raise ValueError('Âm thanh vượt thời lượng hỗ trợ.')
            if on_progress:
                on_progress(0, duration_ms)
            segments = []
            detected = language
            for start in range(0, frames, rate * 180):
                count = min(rate * 180, frames - start)
                chunk = Path(directory) / 'chunk.flac'
                # Lossless compression cuts uploads without changing the PCM samples sent for recognition.
                _run([ffmpeg, '-nostdin', '-v', 'error', '-protocol_whitelist', 'file,pipe',
                      '-f', 's16le', '-ar', str(rate), '-ac', str(audio.getnchannels()), '-i', 'pipe:0',
                      '-c:a', 'flac', str(chunk)], 'FFmpeg', 180, binary=True, input=audio.readframes(count))
                with chunk.open('rb') as content:
                    result = _post(client, url, files={'file': ('chunk.flac', content, 'audio/flac')},
                                   data={'audio_profile': profile, 'initial_prompt': prompt or '',
                                         'language': detected})
                segments.extend(_segments(result, round(start * 1000 / rate), round(count * 1000 / rate)))
                if len(segments) > 20000:
                    raise RuntimeError('Colab trả quá nhiều đoạn; chia nhỏ nguồn rồi xử lý lại.')
                if detected == 'auto' and segments and isinstance(result.get('language'), str):
                    detected = result['language'][:32]
                chunk.unlink()
                if on_progress:
                    on_progress(round((start + count) * 1000 / rate), duration_ms)
    return {'segments': segments, 'duration_ms': duration_ms, 'language_code': detected}
