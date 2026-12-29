import io
import wave
import pytest
from app.core.db import connection


def create(api, account, **fields):
    response=api.post('/api/projects',headers=account['headers'],json={'project_title':'Private fixture',**fields})
    assert response.status_code==201,response.text
    return response.json()


def upload(api, headers, pid, name='source.wav'):
    stream=io.BytesIO()
    with wave.open(stream,'wb') as wav:
        wav.setnchannels(1);wav.setsampwidth(2);wav.setframerate(16000);wav.writeframes(b'\0'*320)
    data=stream.getvalue()
    response=api.post('/api/uploads/init',headers=headers,json={'project_id':pid,'file_name':name,'expected_size_bytes':len(data)})
    assert response.status_code==201,response.text
    uid=response.json()['upload_id']
    assert api.patch('/api/uploads/'+uid,headers={**headers,'Upload-Offset':'0'},content=data).status_code==200
    return uid


def test_member_personal_default_crud_restore_and_scope_immutable(api,accounts):
    h=accounts['member']['headers']
    p=create(api,accounts['member'])
    pid=p['project_id']
    assert (p['project_scope'],p['project_type'])==('PERSONAL','VIDEO')
    assert p['can_manage'] and p['can_edit'] and not p['can_invite']
    assert api.patch('/api/projects/'+pid,headers=h,json={'project_title':'My source','project_type':'LECTURE'}).status_code==200
    assert api.patch('/api/projects/'+pid,headers=h,json={'project_scope':'TEAM'}).status_code==422
    assert api.post('/api/projects',headers=h,json={'project_title':'Denied','project_scope':'TEAM'}).status_code==403
    assert api.post('/api/projects',headers=accounts['viewer']['headers'],json={'project_title':'Denied','project_scope':'PERSONAL'}).status_code==403
    assert api.delete('/api/projects/'+pid,headers=h).status_code==200
    assert api.get('/api/projects/'+pid,headers=h).status_code==404
    trash=api.get('/api/projects?scope=PERSONAL&owned=true&deleted=true',headers=h).json()
    assert [r['project_id'] for r in trash['items']]==[pid]
    restored=api.post('/api/projects/'+pid+'/restore',headers=h)
    assert restored.status_code==200 and restored.json()['can_manage']


def test_personal_resources_and_aggregate_lists_stay_private(api,accounts,monkeypatch):
    import app.api.jobs
    monkeypatch.setattr(app.api.jobs,'enqueue',lambda jid:None)
    h=accounts['member']['headers']
    p=create(api,accounts['member'],project_type='AUDIO');pid=p['project_id']
    uid=upload(api,h,pid)
    mid=api.post('/api/uploads/'+uid+'/complete',headers=h).json()['media_file_id']
    job=api.post(f'/api/projects/{pid}/jobs',headers=h,json={'media_file_id':mid})
    assert job.status_code==201,job.text
    jid=job.json()['job_id']
    with connection() as conn:
        tid=conn.execute("INSERT INTO transcript(project_id,media_file_id,version_no,transcript_source_code,is_current) VALUES (%s,%s,1,'ASR',true) RETURNING transcript_id",(pid,mid)).fetchone()['transcript_id']
        conn.execute("INSERT INTO transcript_segment(transcript_id,segment_no,start_ms,end_ms,segment_text) VALUES (%s,1,0,1000,'Private words')",(tid,))
        # Even stray membership rows cannot grant access to PERSONAL resources.
        for key in ('outsider','other_manager'):
            conn.execute('INSERT INTO project_member(project_id,user_id,permission) VALUES (%s,%s,\'EDITOR\')',(pid,accounts[key]['user_id']))
    exported=api.post(f'/api/projects/{pid}/exports',headers=h,json={'kind':'TXT','source':'transcript'})
    assert exported.status_code==201,exported.text
    eid=exported.json()['export_file_id']
    for key in ('outsider','other_manager'):
        foreign=accounts[key]['headers']
        for path in (f'/projects/{pid}',f'/projects/{pid}/media',f'/projects/{pid}/jobs',f'/projects/{pid}/activities',
                     f'/media/{mid}',f'/media/{mid}/download',f'/jobs/{jid}',f'/uploads/{uid}',f'/exports/{eid}/download'):
            assert api.get('/api'+path,headers=foreign).status_code==404,path
        assert api.post(f'/api/projects/{pid}/jobs',headers=foreign,json={'media_file_id':mid}).status_code==404
        assert api.post(f'/api/projects/{pid}/exports',headers=foreign,json={'kind':'TXT','source':'transcript'}).status_code==404
        assert pid not in [r['project_id'] for r in api.get('/api/projects',headers=foreign).json()['items']]
        assert pid not in [r['project_id'] for r in api.get('/api/files',headers=foreign).json()['items']]
        dashboard=api.get('/api/dashboard',headers=foreign).json()
        assert dashboard['stats']['projects']==0 and dashboard['stats']['storage_bytes']==0
        assert pid not in [r['entity_id'] for r in dashboard['activities']]
    assert api.get('/api/projects/'+pid,headers=accounts['admin']['headers']).status_code==200


def test_list_filters_apply_before_count_and_pagination_including_admin_owned(api,accounts):
    h=accounts['admin']['headers']
    a=create(api,accounts['admin'],project_scope='PERSONAL',project_type='IMAGE')
    create(api,accounts['admin'],project_scope='PERSONAL',project_type='AUDIO')
    create(api,accounts['admin'],project_scope='TEAM',project_type='IMAGE',company_id=accounts['manager']['company_id'])
    create(api,accounts['member'],project_type='IMAGE')
    data=api.get('/api/projects?scope=PERSONAL&project_type=IMAGE&owned=true&page_size=1',headers=h).json()
    assert data['total']==1 and [r['project_id'] for r in data['items']]==[a['project_id']]
    page2=api.get('/api/projects?scope=PERSONAL&project_type=IMAGE&owned=true&page_size=1&page=2',headers=h).json()
    assert page2['total']==1 and page2['items']==[]
    assert api.get('/api/projects?scope=INVALID',headers=h).status_code==422
    assert api.get('/api/projects?project_type=INVALID',headers=h).status_code==422


@pytest.mark.parametrize('role',['member','manager','admin'])
def test_only_admin_can_invite_to_personal_projects(api,accounts,role):
    p=create(api,accounts[role],project_scope='PERSONAL')
    for key in (role,'admin'):
        h=accounts[key]['headers']
        response=api.get('/api/projects/'+p['project_id'],headers=h)
        assert response.json()['can_invite'] is (key=='admin')
        assert api.post('/api/projects/'+p['project_id']+'/members',headers=h,json={'email':accounts['outsider']['email']}).status_code==(201 if key=='admin' else 403)


def test_personal_transfer_restore_and_owner_role_guards(api,accounts):
    admin=accounts['admin']['headers'];manager=accounts['manager'];member=accounts['member'];viewer=accounts['viewer']
    p=create(api,manager,project_scope='PERSONAL');pid=p['project_id']
    assert api.patch('/api/users/'+manager['user_id']+'/role',headers=admin,json={'role':'MEMBER'}).status_code==409
    assert api.patch('/api/users/'+manager['user_id']+'/role',headers=admin,json={'role':'VIEWER'}).status_code==409
    assert api.patch('/api/users/'+manager['user_id']+'/status',headers=admin,json={'is_active':False}).status_code==409
    assert api.patch('/api/projects/'+pid+'/owner',headers=admin,json={'user_id':viewer['user_id']}).status_code==400
    moved=api.patch('/api/projects/'+pid+'/owner',headers=admin,json={'user_id':member['user_id']})
    assert moved.status_code==200,moved.text
    assert api.get('/api/projects/'+pid,headers=member['headers']).json()['can_manage'] is True
    assert api.get('/api/projects/'+pid,headers=accounts['other_manager']['headers']).status_code==404
    assert api.delete('/api/projects/'+pid,headers=member['headers']).status_code==200
    assert api.patch('/api/users/'+member['user_id']+'/role',headers=admin,json={'role':'VIEWER'}).status_code==200
    assert api.post('/api/projects/'+pid+'/restore',headers=admin).status_code==409
    assert api.patch('/api/projects/'+pid+'/owner',headers=admin,json={'user_id':manager['user_id']}).status_code==200
    assert api.post('/api/projects/'+pid+'/restore',headers=admin).status_code==200
    team=create(api,accounts['other_manager'])
    assert team['project_scope']=='TEAM' and team['project_type'] is None and team['can_invite']
    assert api.patch('/api/projects/'+team['project_id']+'/owner',headers=admin,json={'user_id':manager['user_id']}).status_code==400
    assert api.patch('/api/users/'+member['user_id']+'/status',headers=admin,json={'is_active':False}).status_code==200
    assert api.delete('/api/projects/'+pid,headers=admin).status_code==200
    assert api.patch('/api/projects/'+pid+'/owner',headers=admin,json={'user_id':member['user_id']}).status_code==400


@pytest.mark.parametrize('category,allowed,denied',[
    ('VIDEO',['x.mp4'],['x.wav','x.png']),('IMAGE',['x.png'],['x.mp4','x.wav']),
    ('AUDIO',['x.wav'],['x.mp4','x.png']),('LECTURE',['x.mp4','x.wav'],['x.png'])])
def test_typed_upload_init_accepts_only_matching_source(api,accounts,category,allowed,denied):
    p=create(api,accounts['member'],project_type=category);h=accounts['member']['headers']
    for name in allowed+denied:
        response=api.post('/api/uploads/init',headers=h,json={'project_id':p['project_id'],'file_name':name,'expected_size_bytes':100})
        assert response.status_code==(201 if name in allowed else 422),response.text


def test_type_change_checks_current_source_and_active_jobs(api,accounts,monkeypatch):
    import app.api.jobs
    monkeypatch.setattr(app.api.jobs,'enqueue',lambda jid:None)
    h=accounts['member']['headers'];p=create(api,accounts['member'],project_type='AUDIO');pid=p['project_id']
    uid=upload(api,h,pid)
    source=api.post('/api/uploads/'+uid+'/complete',headers=h)
    assert source.status_code==200,source.text
    mid=source.json()['media_file_id']
    assert api.patch('/api/projects/'+pid,headers=h,json={'project_type':'IMAGE'}).status_code==422
    assert api.patch('/api/projects/'+pid,headers=h,json={'project_type':'LECTURE'}).status_code==200
    job=api.post(f'/api/projects/{pid}/jobs',headers=h,json={'media_file_id':mid}).json()['job_id']
    assert api.patch('/api/projects/'+pid,headers=h,json={'project_title':'Still editable','project_type':'LECTURE'}).status_code==200
    assert api.patch('/api/projects/'+pid,headers=h,json={'project_type':'AUDIO'}).status_code==409
    assert api.post('/api/jobs/'+job+'/cancel',headers=h).status_code==200
    assert api.patch('/api/projects/'+pid,headers=h,json={'project_type':'AUDIO'}).status_code==200


def test_upload_complete_rechecks_type_changed_after_init(api,accounts):
    h=accounts['member']['headers'];p=create(api,accounts['member'],project_type='AUDIO');pid=p['project_id']
    uid=upload(api,h,pid)
    assert api.patch('/api/projects/'+pid,headers=h,json={'project_type':'IMAGE'}).status_code==200
    assert api.post('/api/uploads/'+uid+'/complete',headers=h).status_code==422
    assert api.get(f'/api/projects/{pid}/media',headers=h).json()['items']==[]
    assert api.get('/api/uploads/'+uid,headers=h).json()['upload_status_code']=='UPLOADING'
    assert api.patch('/api/projects/'+pid,headers=h,json={'project_type':'LECTURE'}).status_code==200
    assert api.post('/api/uploads/'+uid+'/complete',headers=h).status_code==200
