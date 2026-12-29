from datetime import datetime, timedelta, timezone
from uuid import uuid4

import jwt
import pytest

from app.core.db import connection
from .test_api import new_project


@pytest.fixture
def playback_source(api, accounts):
    from app.core import config
    pid = new_project(api, accounts['manager'])
    key = 'test/' + uuid4().hex + '.wav'
    data = b'0123456789abcdefghijklmnopqrstuvwxyz'
    path = config.storage_path(key)
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_bytes(data)
    with connection() as conn:
        mid = conn.execute("""INSERT INTO media_file(project_id,media_kind_code,storage_key,mime_type,file_name)
            VALUES (%s,'ORIGINAL_AUDIO',%s,'audio/wav','source.wav') RETURNING media_file_id""", (pid, key)).fetchone()['media_file_id']
    return pid, str(mid), data


def grant(api, mid, headers):
    response = api.post(f'/api/media/{mid}/playback', headers=headers)
    assert response.status_code == 200, response.text
    return response


def test_playback_grant_scopes_cookie_and_streams_ranges(api, accounts, playback_source):
    from app.core import config
    _, mid, data = playback_source
    response = grant(api, mid, accounts['manager']['headers'])
    url = f'/api/media/{mid}/stream'
    assert response.json() == {'url': url, 'expires_in': 300}
    cookie = response.headers['set-cookie']
    assert 'HttpOnly' in cookie and 'Max-Age=300' in cookie and 'SameSite=lax' in cookie
    assert f'Path={url}' in cookie
    assert ('; Secure' in cookie) == config.COOKIE_SECURE
    streamed = api.get(url, headers={'Range': 'bytes=5-9'})
    assert streamed.status_code == 206, streamed.text
    assert streamed.content == b'56789'
    assert streamed.headers['content-range'] == f'bytes 5-9/{len(data)}'
    assert streamed.headers['accept-ranges'] == 'bytes'
    assert 'no-store' in streamed.headers['cache-control']
    assert api.get(url).content == data
    assert api.get(url, headers={'Range': 'bytes=999-'}).status_code == 416


def test_playback_requires_bearer_and_same_origin(api, accounts, playback_source):
    _, mid, _ = playback_source
    assert api.post(f'/api/media/{mid}/playback').status_code == 401
    assert api.post(f'/api/media/{mid}/playback', headers={**accounts['manager']['headers'], 'Origin': 'https://evil.example'}).status_code == 403
    assert api.post(f'/api/media/{mid}/playback', headers=accounts['other_manager']['headers']).status_code == 404
    assert api.get(f'/api/media/{mid}/stream', headers=accounts['manager']['headers']).status_code == 401


def test_playback_cookie_cannot_authenticate_other_media_or_bearer_api(api, accounts, playback_source):
    _, mid, _ = playback_source
    response = grant(api, mid, accounts['manager']['headers'])
    cookie = response.cookies.get('media_playback')
    assert cookie
    assert api.get(f'/api/media/{uuid4()}/stream', headers={'Cookie': f'media_playback={cookie}'}).status_code == 401
    assert api.get('/api/auth/me', headers={'Authorization': f'Bearer {cookie}'}).status_code == 401
    access = accounts['manager']['headers']['Authorization'][7:]
    assert api.get(f'/api/media/{mid}/stream', headers={'Cookie': f'media_playback={access}'}).status_code == 401


@pytest.mark.parametrize('invalid', ['expired', 'tampered'])
def test_playback_rejects_invalid_cookie(api, accounts, playback_source, invalid):
    from app.core import config
    _, mid, _ = playback_source
    cookie = grant(api, mid, accounts['manager']['headers']).cookies.get('media_playback')
    if invalid == 'expired':
        payload = jwt.decode(cookie, options={'verify_signature': False})
        payload['exp'] = datetime.now(timezone.utc) - timedelta(seconds=1)
        cookie = jwt.encode(payload, config.JWT_SECRET, algorithm='HS256')
    else:
        cookie = cookie[:-8] + 'aaaaaaaa'
    assert api.get(f'/api/media/{mid}/stream', headers={'Cookie': f'media_playback={cookie}'}).status_code == 401


@pytest.mark.parametrize('revocation', ['membership', 'logout', 'inactive', 'deleted', 'session_expired'])
def test_stream_rechecks_current_access_on_every_range(api, accounts, playback_source, revocation):
    pid, mid, _ = playback_source
    owner = accounts['manager']['headers']
    member = accounts['member']
    assert api.post(f'/api/projects/{pid}/members', headers=owner, json={'email': member['email'], 'permission': 'VIEWER'}).status_code == 201
    grant(api, mid, member['headers'])
    url = f'/api/media/{mid}/stream'
    assert api.get(url, headers={'Range': 'bytes=0-1'}).status_code == 206
    if revocation == 'membership':
        assert api.delete(f'/api/projects/{pid}/members/{member["user_id"]}', headers=owner).status_code == 200
    elif revocation == 'logout':
        assert api.post('/api/auth/logout', headers=member['headers']).status_code == 200
    elif revocation == 'inactive':
        assert api.patch(f'/api/users/{member["user_id"]}/status', headers=accounts['admin']['headers'], json={'is_active': False}).status_code == 200
    elif revocation == 'deleted':
        assert api.delete(f'/api/projects/{pid}', headers=owner).status_code == 200
    else:
        with connection() as conn:
            conn.execute("UPDATE refresh_token SET expires_at=now()-interval '1 second' WHERE user_id=%s", (member['user_id'],))
    expected = 404 if revocation in ('membership', 'deleted') else 401
    assert api.get(url, headers={'Range': 'bytes=2-3'}).status_code == expected


@pytest.mark.parametrize('revocation', ['logout', 'password'])
def test_playback_survives_refresh_until_session_family_is_revoked(api, accounts, playback_source, revocation):
    _, mid, _ = playback_source
    # Use this account's refresh cookie; the shared account fixture last logs in another user.
    login = api.post('/api/auth/login', json={'email': accounts['manager']['email'], 'password': 'TestPassword123'})
    assert login.status_code == 200, login.text
    original = {'Authorization': 'Bearer ' + login.json()['access_token']}
    cookie = grant(api, mid, original).cookies.get('media_playback')
    streamed = {'Cookie': f'media_playback={cookie}', 'Range': 'bytes=2-3'}
    refreshed = api.post('/api/auth/refresh')
    assert refreshed.status_code == 200, refreshed.text
    assert api.get('/api/auth/me', headers=original).status_code == 401
    response = api.get(f'/api/media/{mid}/stream', headers=streamed)
    assert response.status_code == 206, response.text
    assert response.content == b'23'
    current = {'Authorization': 'Bearer ' + refreshed.json()['access_token']}
    if revocation == 'logout':
        assert api.post('/api/auth/logout', headers=current).status_code == 200
    else:
        assert api.patch('/api/users/me/password', headers=current, json={
            'current_password': 'TestPassword123', 'new_password': 'ChangedPassword456'}).status_code == 200
    assert api.get(f'/api/media/{mid}/stream', headers=streamed).status_code == 401


def test_files_include_original_export_and_unknown_source_ids(api, accounts, playback_source):
    pid, first, _ = playback_source
    with connection() as conn:
        second = conn.execute("""INSERT INTO media_file(project_id,media_kind_code,storage_key)
            VALUES (%s,'ORIGINAL_AUDIO',%s) RETURNING media_file_id""", (pid, 'test/' + uuid4().hex)).fetchone()['media_file_id']
        derived = conn.execute("""INSERT INTO media_file(project_id,media_kind_code,storage_key)
            VALUES (%s,'AUDIO_WAV',%s) RETURNING media_file_id,storage_key""", (pid, 'test/' + uuid4().hex)).fetchone()
        unknown = conn.execute("""INSERT INTO media_file(project_id,media_kind_code,storage_key)
            VALUES (%s,'AUDIO_WAV',%s) RETURNING media_file_id""", (pid, 'test/' + uuid4().hex)).fetchone()['media_file_id']
        job = conn.execute("""INSERT INTO processing_job(project_id,media_file_id,requested_by_user_id,asr_model_name)
            VALUES (%s,%s,%s,'test') RETURNING job_id""", (pid, first, accounts['manager']['user_id'])).fetchone()['job_id']
        conn.execute("UPDATE job_stage SET output_storage_key=%s WHERE job_id=%s AND job_stage_type_code='EXTRACT_AUDIO'", (derived['storage_key'], job))
        exports = []
        for source in (first, second, None):
            eid = conn.execute("""INSERT INTO export_file(project_id,media_file_id,export_kind_code,storage_key)
                VALUES (%s,%s,'TXT',%s) RETURNING export_file_id""", (pid, source, 'test/' + uuid4().hex)).fetchone()['export_file_id']
            exports.append((str(eid), str(source) if source else None))
    response = api.get('/api/files', headers=accounts['manager']['headers'], params={'page_size': 100})
    assert response.status_code == 200, response.text
    rows = {row['id']: row for row in response.json()['items'] if row['project_id'] == pid}
    expected = {first: first, str(second): str(second), str(derived['media_file_id']): first, str(unknown): None, **dict(exports)}
    assert {key: rows[key].get('media_file_id', 'missing') for key in expected} == expected


def test_available_company_owners_filter_before_pagination(api, accounts):
    prefix = 'owner-lookup-' + uuid4().hex
    expected = set()
    with connection() as conn:
        for index in range(7):
            eligible = index < 3 or index == 5
            row = conn.execute("""INSERT INTO app_user(organization_id,email,full_name,password_hash,user_role_code,is_active,created_at)
                SELECT organization_id,%s,%s,password_hash,%s,%s,now()+(%s * interval '1 second') FROM app_user WHERE user_id=%s RETURNING user_id""",
                (f'{prefix}-{index}@example.com', prefix, 'COMPANY_OWNER' if index != 5 else 'MEMBER', index != 6, index, accounts['manager']['user_id'])).fetchone()
            if eligible:
                expected.add(str(row['user_id']))
            elif index in (3, 4):
                conn.execute('UPDATE app_user SET company_id=%s WHERE user_id=%s', (accounts['manager']['company_id'], row['user_id']))
    found = []
    for page in (1, 2):
        response = api.get('/api/users', headers=accounts['admin']['headers'], params={'q': prefix, 'available_company_owner': True, 'page': page, 'page_size': 2})
        assert response.status_code == 200, response.text
        assert response.json()['total'] == 4
        found.extend(row['user_id'] for row in response.json()['items'])
    assert len(found) == 4 and set(found) == expected
