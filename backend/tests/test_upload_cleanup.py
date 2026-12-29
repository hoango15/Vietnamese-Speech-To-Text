from app.core import config
from app.core.db import connection, one

from .test_api import new_project


def test_expired_upload_reports_expired_and_cleanup_removes_only_partial_file(api, accounts):
    user = accounts['manager']
    project_id = new_project(api, user)
    headers = user['headers']
    body = {'project_id': project_id, 'expected_size_bytes': 3, 'file_name': 'trial.wav'}
    expired = api.post('/api/uploads/init', headers=headers, json=body).json()['upload_id']
    live = api.post('/api/uploads/init', headers=headers, json=body).json()['upload_id']
    assert api.patch(f'/api/uploads/{expired}', headers={**headers, 'Upload-Offset': '0'}, content=b'a').status_code == 200
    with connection() as conn:
        conn.execute("UPDATE upload_session SET expires_at=now()-interval '1 minute' WHERE upload_id=%s", (expired,))
        expired_file = config.storage_path(one(conn, 'SELECT storage_key FROM upload_session WHERE upload_id=%s', (expired,))['storage_key'])
        live_file = config.storage_path(one(conn, 'SELECT storage_key FROM upload_session WHERE upload_id=%s', (live,))['storage_key'])
    status = api.get(f'/api/uploads/{expired}', headers=headers).json()
    assert status['upload_status_code'] == 'EXPIRED'
    from app.upload_cleanup import cleanup
    cleanup()
    cleanup()
    assert not expired_file.exists()
    assert live_file.exists()
    with connection() as conn:
        assert one(conn, 'SELECT upload_status_code FROM upload_session WHERE upload_id=%s', (expired,))['upload_status_code'] == 'EXPIRED'
