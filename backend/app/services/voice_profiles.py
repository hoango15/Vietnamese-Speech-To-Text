"""Project-scoped voice samples, using the installed offline speaker encoder."""
import logging
import math
from datetime import datetime, timezone, timedelta

from ..core import config
from ..core.access import project
from ..core.db import all_rows, connection, one

ENCODER_VERSION = 'resemblyzer-0.1.4'
logger = logging.getLogger(__name__)
PUBLIC_FIELDS = (
    'voice_profile_id', 'project_id', 'media_file_id', 'display_name', 'start_ms', 'end_ms',
    'enabled', 'status', 'error_message', 'registration_version', 'created_at', 'updated_at',
)


def public_profile(row):
    result = {key: row[key] for key in PUBLIC_FIELDS}
    result['can_retry'] = row['enabled'] and (row['status'] == 'FAILED' or stale_registration(row))
    if stale_registration(row):
        result['error_message'] = 'Mẫu đang chờ worker quá lâu. Bạn có thể thử gửi lại.'
    return result


def stale_registration(row):
    return row['status'] == 'PENDING' and row['updated_at'] < datetime.now(timezone.utc) - timedelta(minutes=5)


def authorize_project(conn, actor, project_id):
    project(conn, actor, project_id, write=True)
    conn.execute('SELECT project_id FROM project WHERE project_id=%s FOR SHARE', (project_id,))
    project(conn, actor, project_id, write=True)


def normalize_embedding(values):
    if not isinstance(values, (list, tuple)) or len(values) != 256:
        raise ValueError('Mẫu giọng không hợp lệ.')
    if any(isinstance(value, bool) or not isinstance(value, (float, int)) or not math.isfinite(value) for value in values):
        raise ValueError('Mẫu giọng không hợp lệ.')
    norm = math.sqrt(sum(value * value for value in values))
    if not math.isfinite(norm) or norm < 1e-8:
        raise ValueError('Mẫu giọng không hợp lệ.')
    return [float(value / norm) for value in values]


def match_profile(embedding, profiles):
    sample = normalize_embedding(embedding)
    candidates = []
    for row in profiles:
        try:
            vector = normalize_embedding(row['embedding'])
        except (ValueError, KeyError):
            continue
        similarity = max(-1.0, min(1.0, sum(a * b for a, b in zip(sample, vector))))
        candidates.append((similarity, row))
    candidates.sort(key=lambda item: item[0], reverse=True)
    if not candidates or candidates[0][0] < .85:
        return None
    if len(candidates) > 1 and candidates[0][0] - candidates[1][0] < .10:
        return None
    return {**candidates[0][1], 'similarity': candidates[0][0]}


def match_enabled(conn, project_id, embedding):
    profiles = all_rows(conn, """SELECT * FROM voice_profile
        WHERE project_id=%s AND enabled AND status='READY' AND encoder_version=%s
        ORDER BY voice_profile_id FOR SHARE""", (project_id, ENCODER_VERSION))
    return match_profile(embedding, profiles)


def sample_embedding(path, start_ms, end_ms):
    import numpy as np
    from resemblyzer import preprocess_wav
    from .diarization import _encoder
    from .processors import _input_path, _run, _tool

    if start_ms < 0 or not 5000 <= end_ms - start_ms <= 30000:
        raise ValueError('Chọn đoạn giọng nói dài 5–30 giây.')
    audio = _run([
        _tool('ffmpeg'), '-nostdin', '-v', 'error', '-protocol_whitelist', 'file,pipe',
        '-ss', str(start_ms / 1000), '-i', str(_input_path(path)), '-t', str((end_ms - start_ms) / 1000),
        '-vn', '-ac', '1', '-ar', '16000', '-f', 'f32le', 'pipe:1',
    ], 'FFmpeg', 45, binary=True)
    samples = np.frombuffer(audio.stdout, dtype=np.float32).copy()
    if not len(samples) or not np.isfinite(samples).all() or np.max(np.abs(samples)) < 1e-5:
        raise ValueError('Đoạn mẫu không có đủ giọng nói.')
    speech = preprocess_wav(samples, source_sr=16000)
    if len(speech) < 48000:
        raise ValueError('Đoạn mẫu cần ít nhất 3 giây có giọng nói.')
    return normalize_embedding(_encoder().embed_utterance(speech).tolist())


def validate_sample(conn, actor, project_id, media_file_id, start_ms, end_ms):
    from fastapi import HTTPException

    authorize_project(conn, actor, project_id)
    media = one(conn, 'SELECT * FROM media_file WHERE trashed_at IS NULL AND media_file_id=%s AND project_id=%s',
                (media_file_id, project_id))
    if not media:
        raise HTTPException(404, 'Không tìm thấy tệp mẫu trong dự án.')
    if media['media_kind_code'] not in ('ORIGINAL_AUDIO', 'ORIGINAL_VIDEO'):
        raise HTTPException(422, 'Chọn tệp âm thanh hoặc video của dự án.')
    if not media['duration_ms'] or end_ms > media['duration_ms'] or start_ms < 0 or not 5000 <= end_ms - start_ms <= 30000:
        raise HTTPException(422, 'Chọn đoạn mẫu dài 5–30 giây nằm trong tệp nguồn.')
    return media


def process_profile(profile_id, version):
    lease_key = f'{profile_id}:{version}'
    with connection() as lease:
        acquired = one(lease, 'SELECT pg_try_advisory_lock(hashtextextended(%s,1)) AS locked',
                       (lease_key,))['locked']
        if not acquired:
            return
        try:
            with connection() as conn:
                row = one(conn, 'SELECT * FROM voice_profile WHERE voice_profile_id=%s', (profile_id,))
                if not row or not row['enabled'] or row['registration_version'] != version or row['status'] != 'PENDING':
                    return
                actor = one(conn, 'SELECT * FROM app_user WHERE user_id=%s AND is_active', (row['created_by_user_id'],))
                if not actor:
                    raise ValueError('Người đăng ký không còn quyền xử lý mẫu.')
                media = validate_sample(conn, actor, row['project_id'], row['media_file_id'], row['start_ms'], row['end_ms'])
            embedding = sample_embedding(config.storage_path(media['storage_key']), row['start_ms'], row['end_ms'])
            with connection() as conn:
                validate_sample(conn, actor, row['project_id'], row['media_file_id'], row['start_ms'], row['end_ms'])
                conn.execute("""UPDATE voice_profile SET embedding=%s,encoder_version=%s,status='READY',
                    error_message=NULL,updated_at=now()
                    WHERE voice_profile_id=%s AND registration_version=%s AND enabled AND status='PENDING'""",
                    (embedding, ENCODER_VERSION, profile_id, version))
        except Exception as error:
            logger.warning('Voice registration failed for %s (%s)', profile_id, type(error).__name__)
            with connection() as conn:
                conn.execute("""UPDATE voice_profile SET status='FAILED',embedding=NULL,
                    error_message=%s,updated_at=now() WHERE voice_profile_id=%s AND registration_version=%s AND status='PENDING'""",
                    ('Không xử lý được mẫu giọng. Kiểm tra đoạn mẫu, quyền truy cập và model rồi thử lại.', profile_id, version))
        finally:
            lease.execute('SELECT pg_advisory_unlock(hashtextextended(%s,1))', (lease_key,))
