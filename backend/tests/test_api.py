def new_project(api, account):
    r=api.post('/api/projects',headers=account['headers'],json={'project_title':'Dự án kiểm thử','language_code':'vi'})
    assert r.status_code == 201, r.text
    return r.json()['project_id']


def test_registration_session_rotation_and_logout(api, registration_code):
    import uuid
    email=f'register-{uuid.uuid4().hex}@example.com'
    otp=registration_code(email)
    r=api.post('/api/auth/register',json={'otp':otp,'email':email,'full_name':'Người mới','password':'TestPassword123','role':'ADMIN'})
    assert r.status_code == 422
    r=api.post('/api/auth/register',json={'otp':otp,'email':email,'full_name':'Người mới','password':'TestPassword123'})
    assert r.status_code == 201 and r.json()['user_role_code']=='MEMBER'
    login=api.post('/api/auth/login',json={'email':email,'password':'TestPassword123'})
    old_token=login.json()['access_token']
    refresh=api.post('/api/auth/refresh')
    assert refresh.status_code == 200
    assert api.get('/api/auth/me',headers={'Authorization':'Bearer '+old_token}).status_code==401
    h={'Authorization':'Bearer '+refresh.json()['access_token']}
    assert api.get('/api/auth/me',headers=h).status_code==200
    assert api.post('/api/auth/logout',headers=h).status_code==200
    assert api.get('/api/auth/me',headers=h).status_code==401


def test_profile_avatar_upload_is_private_and_replaces_previous_image(api, accounts):
    from io import BytesIO
    from PIL import Image

    route = '/api/users/me/avatar'
    headers = accounts['member']['headers']
    assert api.get(route, headers=headers).status_code == 204
    for color in ('red', 'blue'):
        image = BytesIO()
        Image.new('RGB', (512, 256), color).save(image, 'JPEG')
        response = api.put(route, headers=headers, files={'file': ('avatar.jpg', image.getvalue(), 'image/jpeg')})
        assert response.status_code == 204, response.text
        response = api.get(route, headers=headers)
        assert response.status_code == 200
        assert response.headers['content-type'] == 'image/png'
        with Image.open(BytesIO(response.content)) as thumbnail:
            assert thumbnail.size == (256, 128)
            red, _, blue, alpha = thumbnail.getpixel((0, 0))
            assert (red > blue) == (color == 'red')
            assert alpha == 255

    assert api.get(route, headers=accounts['outsider']['headers']).status_code == 204
    assert api.get(route).status_code == 401
    assert api.put(route, headers=headers, files={'file': ('avatar.png', b'fake PNG', 'image/png')}).status_code == 422
    assert api.get(route, headers=headers).status_code == 200


def test_project_membership_and_role_boundaries(api,accounts):
    pid=new_project(api,accounts['manager'])
    assert api.post('/api/projects',headers=accounts['member']['headers'],json={'project_title':'No','project_scope':'TEAM'}).status_code==403
    for key in ['outsider','other_manager']:
        assert api.get('/api/projects/'+pid,headers=accounts[key]['headers']).status_code==404
    assert api.post(f'/api/projects/{pid}/members',headers=accounts['manager']['headers'],json={'email':accounts['member']['email'],'permission':'EDITOR'}).status_code==201
    assert api.get('/api/projects/'+pid,headers=accounts['member']['headers']).json()['can_edit'] is True
    assert api.delete('/api/projects/'+pid,headers=accounts['member']['headers']).status_code==403
    assert api.post(f'/api/projects/{pid}/members',headers=accounts['manager']['headers'],json={'email':accounts['viewer']['email'],'permission':'EDITOR'}).status_code==201
    assert api.get('/api/projects/'+pid,headers=accounts['viewer']['headers']).json()['can_edit'] is False
    assert api.post('/api/uploads/init',headers=accounts['viewer']['headers'],json={'project_id':pid,'file_name':'x.wav','mime_type':'audio/wav','expected_size_bytes':4}).status_code==403


def test_upload_offset_revoked_download_and_trash(api,accounts):
    pid=new_project(api,accounts['manager']); h=accounts['manager']['headers']
    api.post(f'/api/projects/{pid}/members',headers=h,json={'email':accounts['member']['email'],'permission':'EDITOR'})
    import io,wave
    stream=io.BytesIO()
    with wave.open(stream,'wb') as wav:
        wav.setnchannels(1);wav.setsampwidth(2);wav.setframerate(16000);wav.writeframes(b'\x00'*320)
    data=stream.getvalue()
    up=api.post('/api/uploads/init',headers=h,json={'project_id':pid,'file_name':'record.wav','mime_type':'audio/wav','expected_size_bytes':len(data)}).json()['upload_id']
    assert api.patch('/api/uploads/'+up,headers={**h,'Upload-Offset':'4','Content-Type':'application/octet-stream'},content=data).status_code==409
    assert api.patch('/api/uploads/'+up,headers={**h,'Upload-Offset':'0','Content-Type':'application/octet-stream'},content=data).status_code==200
    done=api.post(f'/api/uploads/{up}/complete',headers=h)
    assert done.status_code==200,done.text
    mid=done.json()['media_file_id']
    url='/api/media/'+mid+'/download'
    assert api.get(url,headers=accounts['member']['headers']).content==data
    assert api.get(url,headers=accounts['outsider']['headers']).status_code==404
    api.delete(f'/api/projects/{pid}/members/'+accounts['member']['user_id'],headers=h)
    assert api.get(url,headers=accounts['member']['headers']).status_code==404
    assert api.delete('/api/projects/'+pid,headers=h).status_code==200
    assert api.get(url,headers=h).status_code==404
    assert api.post(f'/api/projects/{pid}/restore',headers=h).status_code==200


def test_manager_cannot_demote_owner_without_transfer(api,accounts):
    pid=new_project(api,accounts['manager']); admin=accounts['admin']['headers']
    uid=accounts['manager']['user_id']
    assert api.patch(f'/api/users/{uid}/role',headers=admin,json={'role':'MEMBER'}).status_code==409
    assert api.patch(f'/api/projects/{pid}/owner',headers=admin,json={'user_id':accounts['other_manager']['user_id']}).status_code==400
    target=api.post('/api/users',headers=admin,json={'email':__import__('uuid').uuid4().hex+'@example.com','full_name':'New owner','password':'TestPassword123','role':'COMPANY_OWNER'}).json()['user_id']
    cid=accounts['manager']['company_id']
    assert api.patch(f'/api/companies/{cid}/owner',headers=admin,json={'owner_user_id':target}).status_code==200
    assert api.patch(f'/api/users/{uid}/role',headers=admin,json={'role':'MEMBER'}).status_code==200


def test_locked_user_session_revoked(api,accounts):
    uid=accounts['member']['user_id']; h=accounts['member']['headers']
    assert api.patch(f'/api/users/{uid}/status',headers=accounts['admin']['headers'],json={'is_active':False}).status_code==200
    assert api.get('/api/auth/me',headers=h).status_code==401
