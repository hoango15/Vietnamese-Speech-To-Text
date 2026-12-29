"""Offline anonymous speaker clustering using Resemblyzer's bundled voice model."""

import importlib.util
import json
import logging
import os
from functools import lru_cache
from pathlib import Path


class SpeakerClusteringError(ValueError):
    pass


def _model_path():
    spec = importlib.util.find_spec('resemblyzer')
    origin = getattr(spec, 'origin', None)
    return Path(origin).parent / 'pretrained.pt' if origin else None


def _ready_path():
    from ..core import config
    return config.STORAGE_ROOT / 'runtime' / 'diarization.json'


def available():
    if os.getenv('ASR_RUNS_IN_WORKER', 'false').lower() == 'true':
        try:
            return json.loads(_ready_path().read_text(encoding='utf-8')).get('ready') is True
        except (OSError, ValueError, AttributeError):
            return False
    try:
        model = _model_path()
        if not model or not model.is_file():
            return False
        for name in ('torch', 'librosa', 'webrtcvad', 'sklearn.cluster'):
            importlib.import_module(name)
        _encoder()
        return True
    except Exception:
        return False


@lru_cache(maxsize=1)
def _encoder():
    from resemblyzer import VoiceEncoder
    return VoiceEncoder(device='cpu', verbose=False)


def publish_readiness():
    """Publish only after the worker has loaded its real packaged weights and dependencies."""
    path = _ready_path()
    try:
        import sklearn.cluster
        import webrtcvad
        import librosa
        _encoder()
        path.parent.mkdir(parents=True, exist_ok=True)
        temp = path.with_suffix('.tmp')
        temp.write_text(json.dumps({'ready': True, 'model': 'resemblyzer-0.1.4'}), encoding='utf-8')
        temp.replace(path)
        return True
    except Exception:
        logging.getLogger(__name__).exception('Could not initialize the worker speaker model')
        path.unlink(missing_ok=True)
        return False


def decode_audio(path):
    import numpy as np
    from .processors import _input_path, _tool, _run
    decoded = _run([_tool('ffmpeg'), '-nostdin', '-v', 'error', '-protocol_whitelist', 'file,pipe',
                    '-i', str(_input_path(path)), '-vn', '-ac', '1', '-ar', '16000', '-f', 'f32le', 'pipe:1'],
                   'FFmpeg', 3600, binary=True)
    return np.frombuffer(decoded.stdout, dtype=np.float32).copy()


def cluster_embeddings(embeddings, expected_speaker_count=None):
    from sklearn.cluster import AgglomerativeClustering
    if not len(embeddings):
        return []
    if expected_speaker_count and expected_speaker_count > len(embeddings):
        raise SpeakerClusteringError('Chưa đủ đoạn giọng nói để chia theo số người đã chọn. Giảm số người hoặc để tự động.')
    if len(embeddings) == 1:
        return [0]
    options = {'n_clusters': expected_speaker_count, 'metric': 'cosine', 'linkage': 'average'}
    if expected_speaker_count is None:
        options['distance_threshold'] = 0.30
    labels = AgglomerativeClustering(**options).fit_predict(embeddings)
    # Cluster numbers are arbitrary: display anonymous speakers in first-occurrence order.
    order = {}
    result = [order.setdefault(int(label), len(order)) for label in labels]
    if len(order) > 20:
        raise SpeakerClusteringError('Âm thanh tạo quá nhiều nhóm giọng. Chọn số người dự kiến hoặc dùng nguồn ít nhiễu hơn.')
    return result


def assign_segments(segments, turns):
    def label(start, end):
        overlaps = {}
        for turn in turns:
            duration = min(end, turn['end_ms']) - max(start, turn['start_ms'])
            if duration > 0:
                speaker = turn['speaker_label']
                overlaps[speaker] = overlaps.get(speaker, 0) + duration
        return max(overlaps, key=overlaps.get, default=None)

    output = []
    for segment in segments:
        words = segment.get('words') or []
        text = segment['segment_text']
        offsets, cursor = [], 0
        for word in words:
            token = word['word_text'].strip()
            offset = text.find(token, cursor) if token else -1
            if offset < 0 or any(char.isalnum() for char in text[cursor:offset]):
                break
            offsets.append(offset)
            cursor = offset + len(token)
        if len(offsets) != len(words) or any(char.isalnum() for char in text[cursor:]):
            output.append({**segment, 'speaker_label': label(segment['start_ms'], segment['end_ms'])})
            continue
        groups = []
        for index, word in enumerate(words):
            start = max(segment['start_ms'], min(word['start_ms'], segment['end_ms'] - 1))
            speaker = label(start, max(start + 1, word['end_ms']))
            if not groups or groups[-1][0] != speaker:
                groups.append((speaker, [], offsets[index]))
            groups[-1][1].append(word)
        if len(groups) <= 1:
            output.append({**segment, 'speaker_label': groups[0][0] if groups else
                           label(segment['start_ms'], segment['end_ms'])})
            continue
        cursor = 0
        for index, (speaker, group, _) in enumerate(groups):
            start = max(segment['start_ms'], min(group[0]['start_ms'], segment['end_ms'] - 1))
            end = min(segment['end_ms'], max(start + 1, group[-1]['end_ms']))
            if end > start:
                boundary = groups[index + 1][2] if index + 1 < len(groups) else len(text)
                output.append({**segment, 'start_ms': start, 'end_ms': end,
                               'segment_text': text[cursor:boundary],
                               'words': group, 'speaker_label': speaker})
                cursor = boundary
    return output


def diarize(path, result, expected_speaker_count=None):
    import numpy as np
    audio = decode_audio(path)
    segments = result.get('segments', [])
    turns, embeddings = [], []
    if len(audio) and np.max(np.abs(audio)) > 1e-5 and segments:
        try:
            from resemblyzer import preprocess_wav
            encoder = _encoder()
            for segment in segments:
                if not segment['segment_text'].strip():
                    continue
                # 2-second windows preserve source timestamps; VAD trims only the embedding input.
                start = max(0, segment['start_ms'])
                while start < segment['end_ms']:
                    end = min(start + 2000, segment['end_ms'])
                    clip = audio[round(start * 16):round(end * 16)]
                    if len(clip) >= 8000 and np.max(np.abs(clip)) > 1e-5:
                        speech = preprocess_wav(clip)  # FFmpeg already decoded at the model's 16 kHz rate.
                        if len(speech) >= 8000:
                            # shortcut: quadratic clustering is bounded to 4000 windows; use streaming clustering for longer sources.
                            if len(embeddings) >= 4000:
                                raise SpeakerClusteringError('Âm thanh quá dài để phân người nói cục bộ. Chia nguồn thành các phần ngắn hơn.')
                            embedding = encoder.embed_utterance(speech)
                            if np.isfinite(embedding).all() and np.linalg.norm(embedding) > 0:
                                turns.append({'start_ms': start, 'end_ms': end})
                                embeddings.append(embedding)
                    start = end
            labels = cluster_embeddings(np.asarray(embeddings), expected_speaker_count)
        except (ValueError, RuntimeError):
            raise
        except Exception as exc:
            raise RuntimeError('Không tải được model phân người nói cục bộ. Cài phụ thuộc worker theo README rồi thử lại.') from exc
        for turn, number in zip(turns, labels):
            turn['speaker_label'] = f'SPEAKER_{number:02}'
    output = assign_segments(segments, turns)
    labels = list(dict.fromkeys(s['speaker_label'] for s in output if s['speaker_label']))
    from .voice_profiles import ENCODER_VERSION, normalize_embedding
    centroids = {}
    for label in labels:
        vectors = [embedding for turn, embedding in zip(turns, embeddings) if turn['speaker_label'] == label]
        if vectors:
            centroids[label] = normalize_embedding(np.mean(vectors, axis=0).tolist())
    return {**result, 'segments': output, 'speakers': [
        {'speaker_label': label, 'display_name': f'Người nói {i}', **({'embedding': centroids[label]} if label in centroids else {})}
        for i, label in enumerate(labels, 1)], '_encoder_version': ENCODER_VERSION}
