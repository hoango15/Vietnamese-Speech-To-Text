"""Search must preserve project access; listening notes stay private and source-bound."""
from pathlib import Path
from uuid import uuid4

import pytest

from app.core.db import connection


def listening_project(api, account, text=None, **fields):
    response=api.post('/api/projects',headers=account['headers'],json={'project_title':'Listening fixture',**fields})
    assert response.status_code==201,response.text
    pid=response.json()['project_id']
    with connection() as conn:
        mid=conn.execute("""INSERT INTO media_file(project_id,media_kind_code,storage_key,duration_ms,is_current)
            VALUES (%s,'ORIGINAL_AUDIO',%s,10000,true) RETURNING media_file_id""",(pid,'test/'+uuid4().hex+'.wav')).fetchone()['media_file_id']
        tid=conn.execute("INSERT INTO transcript(project_id,media_file_id,version_no,transcript_source_code) VALUES (%s,%s,1,'ASR') RETURNING transcript_id",(pid,mid)).fetchone()['transcript_id']
        speaker=conn.execute("INSERT INTO speaker(project_id,speaker_label,display_name) VALUES (%s,'SPEAKER_00','Lan') RETURNING speaker_id",(pid,)).fetchone()['speaker_id']
        conn.execute("""INSERT INTO transcript_segment(transcript_id,segment_no,speaker_id,start_ms,end_ms,segment_text)
            VALUES (%s,1,%s,1250,2500,%s)""",(tid,speaker,text or 'Nội dung cuộc họp'))
    return pid,str(mid),str(tid)


def add_viewer(api,accounts,pid):
    response=api.post(f'/api/projects/{pid}/members',headers=accounts['manager']['headers'],
                      json={'email':accounts['viewer']['email'],'permission':'VIEWER'})
    assert response.status_code==201,response.text


def test_search_filters_access_current_source_and_versions_before_pagination(api,accounts):
    term='Tìm kiếm '+uuid4().hex
    pid,mid,tid=listening_project(api,accounts['manager'],term)
    personal,_,_=listening_project(api,accounts['member'],term)
    deleted,_,_=listening_project(api,accounts['manager'],term)
    stale,stale_mid,stale_tid=listening_project(api,accounts['manager'],term)
    add_viewer(api,accounts,pid)
    with connection() as conn:
        conn.execute("INSERT INTO project_member(project_id,user_id) VALUES (%s,%s)",(personal,accounts['viewer']['user_id']))
        conn.execute('UPDATE project SET deleted_at=now() WHERE project_id=%s',(deleted,))
        conn.execute('UPDATE media_file SET is_current=false WHERE media_file_id=%s',(stale_mid,))
        conn.execute("""INSERT INTO media_file(project_id,media_kind_code,storage_key,duration_ms,is_current)
            VALUES (%s,'ORIGINAL_AUDIO',%s,10000,true)""",(stale,'test/'+uuid4().hex+'.wav'))
        job=conn.execute("""INSERT INTO processing_job(project_id,media_file_id,requested_by_user_id,asr_model_name)
            VALUES (%s,%s,%s,'test') RETURNING job_id""",(stale,stale_mid,accounts['manager']['user_id'])).fetchone()['job_id']
        conn.execute('UPDATE transcript SET job_id=%s WHERE transcript_id=%s',(job,stale_tid))
        old=conn.execute("INSERT INTO transcript(project_id,media_file_id,version_no,transcript_source_code,is_current) VALUES (%s,%s,2,'EDITED',false) RETURNING transcript_id",(pid,mid)).fetchone()['transcript_id']
        conn.execute("INSERT INTO transcript_segment(transcript_id,segment_no,start_ms,end_ms,segment_text) VALUES (%s,1,0,1000,%s)",(old,term))
    response=api.get('/api/search',headers=accounts['viewer']['headers'],params={'q':term.upper(),'page_size':1})
    assert response.status_code==200,response.text
    data=response.json()
    assert data['total']==1 and len(data['items'])==1
    item=data['items'][0]
    assert (item['project_id'],item['media_file_id'],item['transcript_id'])==(pid,mid,tid)
    assert (item['start_ms'],item['end_ms'],item['speaker_name'])==(1250,2500,'Lan')
    assert term in item['snippet'] and item['segment_text']==term
    plain_term=term.replace('Tìm kiếm','TIM KIEM')
    assert api.get('/api/search',headers=accounts['viewer']['headers'],params={'q':plain_term}).json()['total']==1
    page2=api.get('/api/search',headers=accounts['viewer']['headers'],params={'q':term,'page_size':1,'page':2}).json()
    assert page2=={'items':[],'total':1}
    assert api.get('/api/search',headers=accounts['outsider']['headers'],params={'q':term}).json()=={'items':[],'total':0}
    admin=api.get('/api/search',headers=accounts['admin']['headers'],params={'q':term}).json()
    assert admin['total']==3 and {row['project_id'] for row in admin['items']}=={pid,personal,stale}


def test_search_treats_percent_underscore_and_backslash_as_literal_text(api,accounts):
    term=uuid4().hex
    pid,_,tid=listening_project(api,accounts['manager'],term+' 100%_\\ chi phí')
    with connection() as conn:
        conn.execute("INSERT INTO transcript_segment(transcript_id,segment_no,start_ms,end_ms,segment_text) VALUES (%s,2,3000,4000,%s)",(tid,term+' 100XX chi phí'))
    response=api.get('/api/search',headers=accounts['manager']['headers'],params={'q':term+' 100%_\\'})
    assert response.status_code==200,response.text
    assert response.json()['total']==1
    assert response.json()['items'][0]['project_id']==pid


@pytest.mark.parametrize('params',[{'q':''},{'q':'   '},{'q':'x'*301},{'q':'x','page':0},{'q':'x','page_size':101},
                                   {'q':'x','page':2147483648}])
def test_search_rejects_unbounded_or_empty_queries(api,accounts,params):
    assert api.get('/api/search',headers=accounts['member']['headers'],params=params).status_code==422


def test_viewer_can_manage_only_own_bookmarks_and_loses_access_with_membership(api,accounts):
    pid,mid,_=listening_project(api,accounts['manager'])
    add_viewer(api,accounts,pid)
    path=f'/api/projects/{pid}/bookmarks'
    headers=accounts['viewer']['headers']
    response=api.post(path,headers=headers,json={'media_file_id':mid,'timestamp_ms':1250,'note':'Ý chính'})
    assert response.status_code==201,response.text
    row=response.json();bid=row['bookmark_id']
    assert (row['timestamp_ms'],row['note'],row['media_file_id'],row['user_id'])==(1250,'Ý chính',mid,accounts['viewer']['user_id'])
    assert api.get(path,headers=headers).json()['items']==[row]
    for role in ('manager','admin','outsider'):
        other=accounts[role]['headers']
        if role!='outsider':assert api.get(path,headers=other).json()=={'items':[],'total':0}
        assert api.patch(path+'/'+bid,headers=other,json={'note':'Đọc trộm'}).status_code==404
        assert api.delete(path+'/'+bid,headers=other).status_code==404
    edited=api.patch(path+'/'+bid,headers=headers,json={'note':'Ghi chú đã sửa','timestamp_ms':2200})
    assert edited.status_code==200,edited.text
    assert (edited.json()['note'],edited.json()['timestamp_ms'])==('Ghi chú đã sửa',2200)
    assert api.patch(path+'/'+bid,headers=headers,json={'note':''}).json()['note']==''
    with connection() as conn:
        conn.execute('DELETE FROM project_member WHERE project_id=%s AND user_id=%s',(pid,accounts['viewer']['user_id']))
    assert api.get(path,headers=headers).status_code==404
    assert api.patch(path+'/'+bid,headers=headers,json={'note':'Không còn quyền'}).status_code==404
    with connection() as conn:
        conn.execute("INSERT INTO project_member(project_id,user_id,permission) VALUES (%s,%s,'VIEWER')",(pid,accounts['viewer']['user_id']))
    assert api.delete(path+'/'+bid,headers=headers).status_code==200
    assert api.get(path,headers=headers).json()=={'items':[],'total':0}


def test_bookmarks_validate_timestamps_notes_and_current_media(api,accounts):
    pid,mid,_=listening_project(api,accounts['member'])
    other,other_mid,_=listening_project(api,accounts['member'])
    headers=accounts['member']['headers'];path=f'/api/projects/{pid}/bookmarks'
    for changes in ({'timestamp_ms':-1},{'timestamp_ms':10001},{'timestamp_ms':1.5},{'timestamp_ms':True},
                    {'timestamp_ms':2147483648},{'note':'x'*2001},{'user_id':accounts['admin']['user_id']}):
        response=api.post(path,headers=headers,json={'media_file_id':mid,'timestamp_ms':10000,'note':'',**changes})
        assert response.status_code==422,response.text
    assert api.post(path,headers=headers,json={'media_file_id':other_mid,'timestamp_ms':0}).status_code==409
    saved=api.post(path,headers=headers,json={'media_file_id':mid,'timestamp_ms':10000})
    assert saved.status_code==201,saved.text
    bid=saved.json()['bookmark_id']
    assert api.patch(path+'/'+bid,headers=headers,json={}).status_code==422
    assert api.patch(path+'/'+bid,headers=headers,json={'timestamp_ms':10001}).status_code==422
    assert api.patch(path+'/'+bid,headers=headers,json={'note':None}).status_code==422
    assert api.delete(f'/api/projects/{other}/bookmarks/{bid}',headers=headers).status_code==404
    with connection() as conn:
        conn.execute('UPDATE media_file SET is_current=false WHERE media_file_id=%s',(mid,))
        current=conn.execute("""INSERT INTO media_file(project_id,media_kind_code,storage_key,duration_ms,is_current)
            VALUES (%s,'ORIGINAL_AUDIO',%s,NULL,true) RETURNING media_file_id""",(pid,'test/'+uuid4().hex+'.wav')).fetchone()['media_file_id']
    assert api.get(path,headers=headers).json()=={'items':[],'total':0}
    assert api.patch(path+'/'+bid,headers=headers,json={'note':'Nguồn cũ'}).status_code==200
    assert api.post(path,headers=headers,json={'media_file_id':mid,'timestamp_ms':1}).status_code==201
    assert len(api.get(path,headers=headers,params={'media_file_id':mid}).json()['items'])==2
    assert api.post(path,headers=headers,json={'media_file_id':str(current),'timestamp_ms':0}).status_code==201
    assert api.delete(path+'/'+bid,headers=headers).status_code==200
    with connection() as conn:conn.execute('UPDATE project SET deleted_at=now() WHERE project_id=%s',(pid,))
    assert api.get(path,headers=headers).status_code==404


def test_listening_requires_login_and_rejects_image_bookmarks(api,accounts):
    pid,mid,_=listening_project(api,accounts['manager'])
    assert api.get('/api/search',params={'q':'hello'}).status_code==401
    assert api.get(f'/api/projects/{pid}/bookmarks').status_code==401
    with connection() as conn:conn.execute("UPDATE media_file SET media_kind_code='ORIGINAL_IMAGE' WHERE media_file_id=%s",(mid,))
    response=api.post(f'/api/projects/{pid}/bookmarks',headers=accounts['manager']['headers'],json={'media_file_id':mid,'timestamp_ms':0})
    assert response.status_code==409,response.text


def test_listening_migration_is_safe_to_repeat(api):
    import psycopg
    from app.core import config
    migration=Path(__file__).resolve().parents[1]/'migrations/005_listening.sql'
    with psycopg.connect(config.MIGRATION_DATABASE_URL) as conn:
        conn.execute(migration.read_text(encoding='utf-8'))
        conn.execute(migration.read_text(encoding='utf-8'))
