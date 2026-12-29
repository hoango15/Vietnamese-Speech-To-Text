from uuid import uuid4

from app.core.db import connection
from .test_personal_projects import create, upload


def test_admin_personal_sharing_grants_updates_and_revokes_all_access(api, accounts):
    owner = accounts['member']['headers']
    admin = accounts['admin']['headers']
    guest = accounts['outsider']
    headers = guest['headers']
    p = create(api, accounts['member'], project_type='AUDIO')
    pid = p['project_id']
    upload_id = upload(api, owner, pid)
    media_id = api.post(f'/api/uploads/{upload_id}/complete', headers=owner).json()['media_file_id']
    term = 'Shared personal ' + uuid4().hex
    with connection() as conn:
        tid = conn.execute("INSERT INTO transcript(project_id,media_file_id,version_no,transcript_source_code,is_current) VALUES (%s,%s,1,'ASR',true) RETURNING transcript_id", (pid,media_id)).fetchone()['transcript_id']
        conn.execute('INSERT INTO transcript_segment(transcript_id,segment_no,start_ms,end_ms,segment_text) VALUES (%s,1,0,10,%s)', (tid, term))
        # Legacy rows must remain private until ADMIN explicitly authorizes each member.
        for key in ('outsider', 'other_manager'):
            conn.execute("INSERT INTO project_member(project_id,user_id,permission) VALUES (%s,%s,'EDITOR')", (pid, accounts[key]['user_id']))
    exported = api.post(f'/api/projects/{pid}/exports', headers=owner, json={'kind': 'SRT', 'source': 'transcript'})
    assert exported.status_code == 201, exported.text
    export_id = exported.json()['export_file_id']
    minutes = api.post(f'/api/projects/{pid}/minutes/generate', headers=owner)
    assert minutes.status_code == 201, minutes.text
    minutes_id = minutes.json()['minutes_id']
    direct = (f'/projects/{pid}', f'/projects/{pid}/media', f'/projects/{pid}/jobs', f'/projects/{pid}/activities',
              f'/media/{media_id}', f'/media/{media_id}/download', f'/transcripts/{tid}',
              f'/exports/{export_id}/download', f'/minutes/{minutes_id}', f'/projects/{pid}/bookmarks')
    for path in direct:
        assert api.get('/api' + path, headers=headers).status_code == 404, path
    added = api.post(f'/api/projects/{pid}/members', headers=admin, json={'email': guest['email'], 'permission': 'VIEWER'})
    assert added.status_code == 201, added.text
    for path in direct:
        assert api.get('/api' + path, headers=headers).status_code == 200, path
    access = api.get(f'/api/projects/{pid}', headers=headers).json()
    assert access['project_scope'] == 'PERSONAL'
    assert not access['can_manage'] and not access['can_invite'] and not access['can_edit']
    assert access['member_count'] == 1
    assert api.get(f'/api/projects/{pid}', headers=accounts['other_manager']['headers']).status_code == 404
    assert api.get(f'/api/projects/{pid}/members', headers=admin).json()['total'] == 1
    for path in ('/projects?scope=PERSONAL', '/files', '/library/subtitles', '/library/minutes', '/notifications'):
        data = api.get('/api' + path, headers=headers).json()
        assert pid in [r['project_id'] for r in data['items']], path
    assert pid in [r['project_id'] for r in api.get('/api/search', headers=headers, params={'q': term}).json()['items']]
    dashboard = api.get('/api/dashboard', headers=headers).json()
    assert dashboard['stats']['projects'] == 1 and dashboard['stats']['storage_bytes'] > 0
    # Being invited does not reveal the admin's activity to the recipient.
    assert pid not in [r['entity_id'] for r in dashboard['activities']]
    assert all(r['user_id'] == guest['user_id'] for r in dashboard['activities'])
    body = {'revision': 1, 'segments': [{'start_ms': 0, 'end_ms': 10, 'segment_text': term}]}
    assert api.put(f'/api/transcripts/{tid}', headers=headers, json=body).status_code == 403
    assert api.patch(f'/api/projects/{pid}', headers=headers, json={'project_title': 'Denied'}).status_code == 403
    assert api.post(f'/api/projects/{pid}/members', headers=headers, json={'email': accounts['viewer']['email']}).status_code == 403
    assert api.post(f'/api/projects/{pid}/exports', headers=headers, json={'kind': 'TXT', 'source': 'transcript'}).status_code == 403
    assert api.get(f'/api/uploads/{upload_id}', headers=headers).status_code == 403
    bookmark = api.post(f'/api/projects/{pid}/bookmarks', headers=headers, json={'media_file_id': media_id, 'timestamp_ms': 0, 'note': 'Personal note'})
    assert bookmark.status_code == 201, bookmark.text
    assert api.post(f'/api/projects/{pid}/members', headers=admin, json={'email': guest['email'], 'permission': 'EDITOR'}).status_code == 201
    assert api.get(f'/api/projects/{pid}', headers=headers).json()['can_edit'] is True
    assert api.put(f'/api/transcripts/{tid}', headers=headers, json=body).status_code == 200
    assert api.delete(f'/api/projects/{pid}/members/{guest["user_id"]}', headers=admin).status_code == 200
    for path in direct:
        assert api.get('/api' + path, headers=headers).status_code == 404, path
    for path in ('/projects', '/files', '/library/subtitles', '/library/minutes', '/notifications'):
        assert pid not in [r['project_id'] for r in api.get('/api' + path, headers=headers).json()['items']], path
    assert api.get('/api/search', headers=headers, params={'q': term}).json()['total'] == 0
    assert api.get('/api/dashboard', headers=headers).json()['stats']['projects'] == 0
    assert api.get(f'/api/projects/{pid}', headers=owner).json()['can_manage'] is True


def test_shared_personal_members_cannot_reinvite_or_bypass_global_viewer_or_deleted_project(api, accounts):
    admin = accounts['admin']['headers']
    p = create(api, accounts['manager'], project_scope='PERSONAL')
    pid = p['project_id']
    for key in ('other_manager', 'viewer'):
        added = api.post(f'/api/projects/{pid}/members', headers=admin, json={'email': accounts[key]['email'], 'permission': 'EDITOR'})
        assert added.status_code == 201, added.text
        h = accounts[key]['headers']
        data = api.get(f'/api/projects/{pid}', headers=h).json()
        assert data['can_edit'] is (key == 'other_manager')
        assert data['can_manage'] is False and data['can_invite'] is False
        assert api.post(f'/api/projects/{pid}/members', headers=h, json={'email': accounts['member']['email']}).status_code == 403
        assert api.delete(f'/api/projects/{pid}/members/{accounts["viewer"]["user_id"]}', headers=h).status_code == 403
    # Even the non-admin owner cannot manage PERSONAL sharing.
    assert api.delete(f'/api/projects/{pid}/members/{accounts["viewer"]["user_id"]}', headers=accounts['manager']['headers']).status_code == 403
    assert api.post(f'/api/projects/{pid}/members', headers=admin, json={'email': accounts['member']['email'], 'personal_access_granted': True}).status_code == 422
    assert api.get(f'/api/projects/{pid}', headers=accounts['member']['headers']).status_code == 404
    assert api.delete(f'/api/projects/{pid}', headers=accounts['manager']['headers']).status_code == 200
    assert api.get(f'/api/projects/{pid}', headers=accounts['viewer']['headers']).status_code == 404
    assert api.post(f'/api/projects/{pid}/restore', headers=accounts['manager']['headers']).status_code == 200
    assert api.get(f'/api/projects/{pid}', headers=accounts['viewer']['headers']).status_code == 200
