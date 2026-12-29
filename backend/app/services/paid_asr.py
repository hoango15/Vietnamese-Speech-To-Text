"""Paid transcription adapter. Speaker assignment stays in the project worker."""
import os
import time
from pathlib import Path
from tempfile import TemporaryDirectory

import httpx

MODEL = 'deepgram-nova-3'


class ProviderQuota(RuntimeError):
    pass


def enabled():
    return os.getenv('ASR_PAID_PROVIDER', '').strip().lower() == 'deepgram'


def ready():
    return bool(os.getenv('DEEPGRAM_API_KEY', '').strip())


def available():
    return ready() or any(os.getenv(name, '').strip() for name in ('ASSEMBLYAI_API_KEY', 'GLADIA_API_KEY'))


def transcribe(path, language):
    from .processors import _input_path, _run, _tool

    path = _input_path(path)
    if path.suffix.lower() in {'.wav', '.flac', '.mp3', '.m4a', '.ogg', '.webm', '.weba'}:
        return _with_fallback(path, language)
    with TemporaryDirectory(prefix='thanh-am-deepgram-') as directory:
        flac = Path(directory) / 'source.flac'
        _run([_tool('ffmpeg'), '-nostdin', '-v', 'error', '-protocol_whitelist', 'file,pipe',
              '-i', str(path), '-vn', '-ac', '1', '-c:a', 'flac', str(flac)],
             'FFmpeg', 3600)
        return _with_fallback(flac, language)


def _with_fallback(path, language):
    if ready():
        try:
            return _request(path, language)
        except ProviderQuota:
            pass
    for provider, variable in (('AssemblyAI', 'ASSEMBLYAI_API_KEY'), ('Gladia', 'GLADIA_API_KEY')):
        key = os.getenv(variable, '').strip()
        if not key:
            continue
        try:
            return _batch(provider, key, path, language)
        except ProviderQuota:
            continue
    raise RuntimeError('Các dịch vụ nhận dạng đã hết hạn mức. Hãy thử chạy lại sau.')


def _json(response, provider, *, submission=False):
    if submission and response.status_code in (402, 429):
        raise ProviderQuota(provider)
    if not response.is_success:
        raise RuntimeError(f'{provider} từ chối yêu cầu (HTTP {response.status_code}).')
    return response.json()


def _batch(provider, key, path, language):
    assembly = provider == 'AssemblyAI'
    origin = 'https://api.assemblyai.com/v2' if assembly else 'https://api.gladia.io/v2'
    route = 'transcript' if assembly else 'pre-recorded'
    headers = {'Authorization': key} if assembly else {'x-gladia-key': key}
    try:
        with httpx.Client(headers=headers, timeout=30, follow_redirects=False, trust_env=False) as client:
            with path.open('rb') as source:
                if assembly:
                    upload = client.post(f'{origin}/upload', content=iter(lambda: source.read(65536), b''),
                        headers={'Content-Type': 'application/octet-stream', 'Content-Length': str(path.stat().st_size)})
                else:
                    upload = client.post(f'{origin}/upload', files={'audio': (path.name, source)})
            stored = _json(upload, provider, submission=True)
            if assembly:
                options = {'audio_url': stored['upload_url'], 'speech_models': ['universal-3-pro', 'universal-2']}
                options.update({'language_detection': True} if language == 'auto' else {'language_code': language})
            else:
                options = {'audio_url': stored['audio_url']}
                if language != 'auto':
                    options['language_config'] = {'languages': [language]}
            created = _json(client.post(f'{origin}/{route}', json=options), provider, submission=True)
            deadline = time.monotonic() + 900
            while time.monotonic() < deadline:
                result = _json(client.get(f"{origin}/{route}/{created['id']}"), provider)
                if result['status'] in ('done', 'completed'):
                    return _batch_result(result, assembly, language, provider)
                if result['status'] in ('error', 'failed', 'canceled'):
                    raise RuntimeError(f'{provider} không hoàn tất tác vụ.')
                time.sleep(3)
        raise RuntimeError(f'{provider} chưa trả kết quả trong thời gian chờ.')
    except (httpx.HTTPError, ValueError, KeyError, TypeError, IndexError):
        raise RuntimeError(f'Không nhận được kết quả hợp lệ từ {provider}.') from None


def _batch_result(result, assembly, language, provider):
    detected = result.get('language_code')
    languages = []
    if assembly:
        words = [{'word_text': w['text'], 'start_ms': w['start'], 'end_ms': w['end']}
                 for w in (result.get('words') or [])]
        duration = round((result.get('audio_duration') or 0) * 1000)
        segments = []
        for i in range(0, len(words), 12):
            group = words[i:i+12]
            segments.append({'segment_text': ' '.join(w['word_text'] for w in group), 'words': group,
                             'start_ms': group[0]['start_ms'], 'end_ms': group[-1]['end_ms']})
    else:
        transcription = result['result']['transcription']
        languages = transcription.get('languages') or []
        detected = detected or next(iter(languages), None)
        segments = [{'segment_text': u['text'], 'start_ms': round(u['start'] * 1000),
                     'end_ms': round(u['end'] * 1000),
                     'words': [{'word_text': w['word'], 'start_ms': round(w['start'] * 1000),
                                'end_ms': round(w['end'] * 1000)} for w in (u.get('words') or [])]}
                    for u in transcription['utterances']]
        duration = round((result['result'].get('metadata', {}).get('audio_duration') or 0) * 1000)
    return {'segments': segments, 'duration_ms': max(duration, max((s['end_ms'] for s in segments), default=0)),
            'language_code': detected or language, '_detected_languages': languages, 'provider_used': provider}


def _request(path, language):
    key = os.getenv('DEEPGRAM_API_KEY', '').strip()
    if not key:
        raise RuntimeError('Chưa cấu hình khóa Deepgram trên máy chủ.')
    try:
        with path.open('rb') as source, httpx.Client(
            timeout=httpx.Timeout(600, connect=10, write=120, pool=10),
            follow_redirects=False, trust_env=False,
        ) as client:
            response = client.post('https://api.deepgram.com/v1/listen', content=iter(lambda: source.read(65536), b''),
                params={'model': 'nova-3', 'language': 'multi' if language == 'auto' else language,
                        'punctuate': 'true', 'paragraphs': 'true', 'utterances': 'true'},
                headers={'Authorization': f'Token {key}', 'Content-Type': {
                    '.flac': 'audio/flac', '.wav': 'audio/wav', '.mp3': 'audio/mpeg', '.m4a': 'audio/mp4',
                    '.mp4': 'video/mp4', '.ogg': 'audio/ogg', '.weba': 'audio/webm', '.webm': 'audio/webm',
                }[path.suffix.lower()],
                         'Content-Length': str(path.stat().st_size)})
        if response.status_code in (402, 429) or (response.status_code == 403 and response.json().get('err_code') == 'INSUFFICIENT_CREDITS'):
            raise ProviderQuota('Deepgram')
        if response.status_code != 200:
            raise RuntimeError(f'Deepgram không xử lý được yêu cầu (HTTP {response.status_code}). Có thể chạy lại tác vụ.')
        payload = response.json()
        results = payload['results']
        channel = results['channels'][0]
        alternative = channel['alternatives'][0]
        languages = alternative.get('languages') or []
        groups = results.get('utterances') or ([alternative] if alternative.get('words') else [])
        segments = []
        for group in groups:
            words = [{'word_text': word.get('punctuated_word') or word['word'],
                      'start_ms': round(word['start'] * 1000), 'end_ms': round(word['end'] * 1000),
                      'confidence_score': word['confidence']} for word in group.get('words', [])]
            if group is not alternative:
                segments.append({'segment_text': group['transcript'], 'words': words,
                                 'start_ms': round(group['start'] * 1000), 'end_ms': round(group['end'] * 1000)})
            elif words:
                segments.append({'segment_text': group['transcript'], 'words': words,
                                 'start_ms': words[0]['start_ms'], 'end_ms': words[-1]['end_ms']})
        if not any(segment['segment_text'].strip() for segment in segments):
            raise RuntimeError('Deepgram không trả về đoạn lời thoại nào. Hãy kiểm tra âm thanh và ngôn ngữ của tệp.')
        return {'segments': segments, 'duration_ms': round(payload['metadata']['duration'] * 1000),
                'language_code': next(iter(languages), None) or channel.get('detected_language')
                                 or alternative.get('detected_language') or language,
                '_detected_languages': languages}
    except httpx.TimeoutException:
        raise RuntimeError('Deepgram phản hồi quá thời gian chờ. Có thể chạy lại tác vụ.') from None
    except httpx.TransportError as error:
        raise RuntimeError(f'Kết nối tới Deepgram bị gián đoạn ({type(error).__name__}). Có thể chạy lại tác vụ.') from None
    except (ValueError, KeyError, IndexError, TypeError, AttributeError):
        raise RuntimeError('Không nhận được kết quả hợp lệ từ Deepgram. Có thể chạy lại tác vụ.') from None
