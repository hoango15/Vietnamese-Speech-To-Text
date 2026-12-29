import io
import wave

from .test_companies import accounts, companies


def team(api, account, company_id, **fields):
    response = api.post('/api/projects', headers=account['headers'], json={
        'project_title': 'Company source', 'project_scope': 'TEAM', 'project_type': 'AUDIO',
        'company_id': company_id, **fields,
    })
    assert response.status_code == 201, response.text
    return response.json()


def join(api, owner, company_id, member):
    response = api.post(f'/api/companies/{company_id}/members', headers=owner['headers'], json={'email': member['email']})
    assert response.status_code == 201, response.text


def test_company_owner_manages_all_company_projects_but_not_personal_or_foreign(api, accounts, companies):
    cid = companies['manager']['company_id']
    own = team(api, accounts['admin'], cid)
    foreign = team(api, accounts['other_manager'], companies['other_manager']['company_id'])
    personal = api.post('/api/projects', headers=accounts['member']['headers'], json={'project_title': 'Personal'}).json()
    owner = accounts['manager']['headers']
    assert api.get('/api/projects/' + own['project_id'], headers=owner).json()['can_manage'] is True
    assert api.patch('/api/projects/' + own['project_id'], headers=owner, json={'project_title': 'Managed by company owner'}).status_code == 200
    for row in (foreign, personal):
        assert api.get('/api/projects/' + row['project_id'], headers=owner).status_code == 404
        assert api.patch('/api/projects/' + row['project_id'], headers=owner, json={'project_title': 'Denied'}).status_code == 404
    listed = api.get('/api/projects?scope=TEAM', headers=owner).json()
    assert [row['project_id'] for row in listed['items']] == [own['project_id']]
    assert api.post('/api/projects', headers=owner, json={'project_title': 'Spoof', 'project_scope': 'TEAM', 'company_id': foreign['company_id']}).status_code == 404
    assert api.post('/api/projects', headers=accounts['member']['headers'], json={'project_title': 'Forbidden', 'project_scope': 'TEAM', 'company_id': cid}).status_code == 403
    assert api.post('/api/projects', headers=accounts['member']['headers'], json={'project_title': 'Personal spoof', 'project_scope': 'PERSONAL', 'company_id': cid}).status_code == 422
    result = api.get('/api/projects?company_id=' + cid, headers=accounts['admin']['headers']).json()
    assert result['total'] == 1 and result['items'][0]['company_id'] == cid


def test_blocking_and_removal_revoke_all_company_resource_paths_with_old_token(api, accounts, companies):
    cid = companies['manager']['company_id']
    owner, member = accounts['manager'], accounts['member']
    join(api, owner, cid, member)
    row = team(api, owner, cid)
    pid = row['project_id']
    assigned = api.post(f'/api/projects/{pid}/members', headers=owner['headers'], json={'email': member['email']})
    assert assigned.status_code == 201, assigned.text
    stream = io.BytesIO()
    with wave.open(stream, 'wb') as wav:
        wav.setnchannels(1); wav.setsampwidth(2); wav.setframerate(16000); wav.writeframes(b'\0' * 320)
    data = stream.getvalue()
    upload = api.post('/api/uploads/init', headers=owner['headers'], json={'project_id': pid, 'file_name': 'company.wav', 'expected_size_bytes': len(data)})
    assert upload.status_code == 201, upload.text
    uid = upload.json()['upload_id']
    assert api.patch('/api/uploads/' + uid, headers={**owner['headers'], 'Upload-Offset': '0'}, content=data).status_code == 200
    media = api.post('/api/uploads/' + uid + '/complete', headers=owner['headers'])
    assert media.status_code == 200, media.text
    mid = media.json()['media_file_id']
    assert api.get('/api/media/' + mid, headers=member['headers']).status_code == 200
    path = f'/api/companies/{cid}/members/' + member['user_id']
    assert api.patch(path, headers=owner['headers'], json={'company_projects_enabled': False}).status_code == 200
    for endpoint in (f'/projects/{pid}', f'/projects/{pid}/members', f'/projects/{pid}/activities', f'/projects/{pid}/jobs', f'/media/{mid}', f'/media/{mid}/download', f'/uploads/{uid}'):
        assert api.get('/api' + endpoint, headers=member['headers']).status_code == 404, endpoint
    for endpoint in ('/projects', '/files', '/library/minutes', '/library/subtitles', '/notifications'):
        response = api.get('/api' + endpoint, headers=member['headers'])
        assert response.status_code == 200, response.text
        assert response.json()['total'] == 0, endpoint
    dashboard = api.get('/api/dashboard', headers=member['headers']).json()
    assert dashboard['stats']['projects'] == 0 and dashboard['stats']['storage_bytes'] == 0
    assert all(item['entity_name'] != 'project' for item in dashboard['activities'])
    assert api.patch(path, headers=owner['headers'], json={'company_projects_enabled': True}).status_code == 200
    assert api.get('/api/projects/' + pid, headers=member['headers']).status_code == 200
    assert api.delete(path, headers=owner['headers']).status_code == 200
    assert api.get('/api/projects/' + pid, headers=member['headers']).status_code == 404
    join(api, owner, cid, member)
    assert api.get('/api/projects/' + pid, headers=member['headers']).status_code == 404


def test_company_project_assignment_requires_company_membership(api, accounts, companies):
    cid = companies['manager']['company_id']
    row = team(api, accounts['manager'], cid)
    path = '/api/projects/' + row['project_id'] + '/members'
    assert api.post(path, headers=accounts['manager']['headers'], json={'email': accounts['member']['email']}).status_code == 403
    join(api, accounts['manager'], cid, accounts['member'])
    assert api.post(path, headers=accounts['manager']['headers'], json={'email': accounts['member']['email']}).status_code == 201
    foreign = companies['other_manager']['company_id']
    join(api, accounts['other_manager'], foreign, accounts['outsider'])
    assert api.post(path, headers=accounts['admin']['headers'], json={'email': accounts['outsider']['email']}).status_code == 403
    assert api.patch('/api/projects/' + row['project_id'] + '/owner', headers=accounts['admin']['headers'], json={'user_id': accounts['other_manager']['user_id']}).status_code == 400
