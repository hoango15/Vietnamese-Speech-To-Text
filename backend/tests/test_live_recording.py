import hashlib
from unittest.mock import patch

from app.core import config
from app.core.db import connection
from .test_media_validation import pipe_webm
from .test_personal_projects import create


def init_recording(api, account, tmp_path):
    project = create(api, account, project_type='AUDIO')
    path = pipe_webm(tmp_path)
    raw = path.read_bytes()
    headers = account['headers']
    response = api.post('/api/uploads/init', headers=headers, json={
        'project_id': project['project_id'], 'file_name': 'cuoc-hop.weba',
        'mime_type': 'audio/webm;codecs=opus', 'expected_size_bytes': len(raw),
    })
    assert response.status_code == 201, response.text
    uid = response.json()['upload_id']
    assert api.patch('/api/uploads/' + uid, headers={**headers, 'Upload-Offset': '0'}, content=raw).status_code == 200
    return uid, raw


def test_browser_audio_upload_is_downloadable_and_completion_is_idempotent(api, accounts, tmp_path):
    account = accounts['member']
    uid, raw = init_recording(api, account, tmp_path)
    response = api.post(f'/api/uploads/{uid}/complete', headers=account['headers'])
    assert response.status_code == 200, response.text
    media = response.json()
    assert media['media_kind_code'] == 'ORIGINAL_AUDIO'
    assert media['mime_type'] == 'audio/webm'
    assert 900 <= media['duration_ms'] <= 1200
    downloaded = api.get(f"/api/media/{media['media_file_id']}/download", headers=account['headers'])
    assert downloaded.status_code == 200
    assert downloaded.content != raw
    assert media['file_size_bytes'] == len(downloaded.content)
    assert media['checksum_sha256'] == hashlib.sha256(downloaded.content).hexdigest()
    again = api.post(f'/api/uploads/{uid}/complete', headers=account['headers'])
    assert again.status_code == 200, again.text
    assert again.json()['media_file_id'] == media['media_file_id']
    assert api.get(f"/api/media/{media['media_file_id']}/download", headers=accounts['outsider']['headers']).status_code == 404


def test_failed_recording_completion_keeps_original_upload_retryable(api, accounts, tmp_path):
    account = accounts['member']
    uid, raw = init_recording(api, account, tmp_path)
    before = set(config.STORAGE_ROOT.rglob('recording-*.weba'))
    with patch('app.api.media.audit', side_effect=RuntimeError('simulated transaction rollback')):
        failed = api.post(f'/api/uploads/{uid}/complete', headers=account['headers'])
        assert failed.status_code == 503, failed.text
    with connection() as conn:
        upload = conn.execute('SELECT * FROM upload_session WHERE upload_id=%s', (uid,)).fetchone()
    assert upload['upload_status_code'] == 'UPLOADING'
    assert upload['expected_size_bytes'] == len(raw)
    assert config.storage_path(upload['storage_key']).read_bytes() == raw
    assert set(config.STORAGE_ROOT.rglob('recording-*.weba')) == before
    response = api.post(f'/api/uploads/{uid}/complete', headers=account['headers'])
    assert response.status_code == 200, response.text
