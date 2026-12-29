from pathlib import Path
from .test_api import new_project
from .test_content import transcript_fixture


def test_viewer_can_download_but_cannot_create_exports(api,accounts):
    pid,_=transcript_fixture(api,accounts)
    api.post(f'/api/projects/{pid}/members',headers=accounts['manager']['headers'],json={'email':accounts['viewer']['email'],'permission':'VIEWER'})
    r=api.post(f'/api/projects/{pid}/exports',headers=accounts['viewer']['headers'],json={'kind':'TXT','source':'transcript'})
    assert r.status_code==403


def test_cancel_rechecks_completed_upload_under_lock(api,accounts,monkeypatch):
    from .test_jobs import uploaded
    from app.core.db import connection
    from app.api import media
    from app.core import config
    pid,mid,h=uploaded(api,accounts)
    with connection() as c:
        row=c.execute('SELECT * FROM upload_session WHERE project_id=%s',(pid,)).fetchone()
        stored=c.execute('SELECT storage_key FROM media_file WHERE media_file_id=%s',(mid,)).fetchone()['storage_key']
    stale={**row,'upload_status_code':'UPLOADING'}
    # A completion can commit between authorization's read and cancellation's row lock.
    monkeypatch.setattr(media,'get_upload',lambda *a,**kw:stale)
    r=api.delete('/api/uploads/'+str(row['upload_id']),headers=h)
    assert r.status_code==409
    assert config.storage_path(stored).is_file()


def test_stale_manager_dependency_cannot_create_project_after_demotion(api,accounts):
    from app.core.security import current_user
    from app.main import app
    from app.core.db import connection
    uid=accounts['manager']['user_id']
    with connection() as c:
        stale=c.execute('SELECT * FROM app_user WHERE user_id=%s',(uid,)).fetchone()
        c.execute("UPDATE app_user SET user_role_code='MEMBER' WHERE user_id=%s",(uid,))
    app.dependency_overrides[current_user]=lambda:stale
    try:
        assert api.post('/api/projects',json={'project_title':'Race'}).status_code==403
    finally:app.dependency_overrides.pop(current_user,None)


def test_restore_requires_active_manager_owner(api,accounts):
    from app.core.db import connection
    pid=new_project(api,accounts['manager']);h=accounts['manager']['headers'];admin=accounts['admin']['headers']
    api.delete('/api/projects/'+pid,headers=h)
    assert api.patch('/api/users/'+accounts['manager']['user_id']+'/role',headers=admin,json={'role':'MEMBER'}).status_code==409
    # An inactive legacy owner is never a valid restore target, even if set outside the API.
    with connection() as conn:
        conn.execute('UPDATE app_user SET is_active=false WHERE user_id=%s',(accounts['manager']['user_id'],))
    assert api.post('/api/projects/'+pid+'/restore',headers=admin).status_code==409


def test_long_minutes_remain_editable_without_losing_source_text():
    from app.services.processors import extract_minutes
    from app.api.documents import MinutesBody
    text=[{'start_ms':i*1000,'segment_text':f'Nội dung đoạn {i}'} for i in range(201)]
    result=extract_minutes(text)
    body=MinutesBody(meeting_title='Họp dài',**result)
    all_text='\n'.join(t.topic_summary for t in body.topics)
    assert len(body.topics)<=100 and 'Nội dung đoạn 200' in all_text


def test_api_capability_can_use_explicit_worker_install(tmp_path,monkeypatch):
    from app.services import processors
    import importlib.util
    (tmp_path/'base.pt').write_bytes(b'local-model-fixture')
    monkeypatch.setenv('WHISPER_MODEL_DIR',str(tmp_path));monkeypatch.setenv('ASR_RUNS_IN_WORKER','true')
    monkeypatch.setattr(processors.shutil,'which',lambda name:'/tools/ffmpeg' if name=='ffmpeg' else None)
    monkeypatch.setattr(importlib.util,'find_spec',lambda name:None)
    assert processors.capabilities()['asr'] is True


def test_ocr_history_contains_previous_unedited_runs(api,accounts):
    from app.core.db import connection
    pid=new_project(api,accounts['manager']);h=accounts['manager']['headers']
    with connection() as c:
        mid=c.execute("INSERT INTO media_file(project_id,media_kind_code,storage_key,is_current) VALUES (%s,'ORIGINAL_IMAGE',%s,true) RETURNING media_file_id",(pid,'test/'+pid+'.png')).fetchone()['media_file_id']
        c.execute("INSERT INTO ocr_document(project_id,media_file_id,document_text,is_current) VALUES (%s,%s,'Kết quả cũ',false)",(pid,mid))
        c.execute("INSERT INTO ocr_document(project_id,media_file_id,document_text,is_current) VALUES (%s,%s,'Kết quả mới',true)",(pid,mid))
    data=api.get(f'/api/projects/{pid}/ocr/versions',headers=h).json()
    assert any(item['text']=='Kết quả cũ' for item in data['items'])
