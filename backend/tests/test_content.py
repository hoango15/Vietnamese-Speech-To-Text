import uuid

from .test_api import new_project


def transcript_fixture(api,accounts):
    from app.core.db import connection
    pid=new_project(api,accounts['manager'])
    with connection() as c:
        t=c.execute("INSERT INTO transcript(project_id,version_no,transcript_source_code,is_current) VALUES (%s,1,'ASR',true) RETURNING transcript_id",(pid,)).fetchone()['transcript_id']
        c.execute("INSERT INTO transcript_segment(transcript_id,segment_no,start_ms,end_ms,segment_text) VALUES (%s,1,0,2000,'Chúng ta thống nhất kiểm thử sản phẩm.')",(t,))
    return pid,str(t)


def test_transcript_save_is_versioned_conflict_and_cross_project_guard(api,accounts):
    pid,tid=transcript_fixture(api,accounts);h=accounts['manager']['headers']
    original=api.get(f'/api/projects/{pid}/transcripts/current',headers=h)
    assert original.status_code==200,original.text
    content={'revision':original.json()['revision'],'segments':[{'start_ms':0,'end_ms':2500,'segment_text':'Văn bản đã sửa','speaker_id':None}]}
    saved=api.put('/api/transcripts/'+tid,headers=h,json=content)
    assert saved.status_code==200,saved.text
    assert saved.json()['segments'][0]['segment_text']=='Văn bản đã sửa'
    assert api.put('/api/transcripts/'+tid,headers=h,json=content).status_code==409
    assert api.get('/api/transcripts/'+tid,headers=accounts['outsider']['headers']).status_code==404
    with __import__('app.core.db',fromlist=['connection']).connection() as c:
        assert c.execute('SELECT segment_text FROM transcript_segment WHERE transcript_id=%s',(tid,)).fetchone()['segment_text']=='Chúng ta thống nhất kiểm thử sản phẩm.'


def test_invalid_timestamp_and_export_unicode(api,accounts):
    pid,tid=transcript_fixture(api,accounts);h=accounts['manager']['headers']
    bad=api.put('/api/transcripts/'+tid,headers=h,json={'revision':1,'segments':[{'start_ms':1000,'end_ms':500,'segment_text':'Sai'}]})
    assert bad.status_code==422
    out=api.post(f'/api/projects/{pid}/exports',headers=h,json={'kind':'SRT','source':'transcript'})
    assert out.status_code==201,out.text
    text=api.get('/api/exports/'+out.json()['export_file_id']+'/download',headers=h).content.decode('utf-8-sig')
    assert '00:00:00,000 --> 00:00:02,000' in text and 'thống nhất' in text
    assert api.get('/api/exports/'+out.json()['export_file_id']+'/download',headers=accounts['outsider']['headers']).status_code==404


def test_minutes_and_glossary_crud(api,accounts):
    pid,_=transcript_fixture(api,accounts);h=accounts['manager']['headers']
    m=api.post(f'/api/projects/{pid}/minutes/generate',headers=h)
    assert m.status_code==201,m.text
    body={'meeting_title':'Biên bản đã sửa','summary_text':'Tóm tắt','topics':[],'decisions':[],
          'action_items':[{'item_description':'Kiểm thử','assignee_name':'An','due_date':'2026-12-01','action_item_status_code':'OPEN'}]}
    updated=api.patch('/api/minutes/'+m.json()['minutes_id'],headers=h,json=body)
    assert updated.status_code==200 and updated.json()['action_items'][0]['assignee_name']=='An'
    from io import BytesIO
    from zipfile import ZipFile
    download=api.get('/api/minutes/'+updated.json()['minutes_id']+'/download',headers=h)
    assert download.status_code==200
    assert 'bien-ban-v2.docx' in download.headers['content-disposition']
    with ZipFile(BytesIO(download.content)) as docx:
        document=docx.read('word/document.xml').decode()
        assert all(text in document for text in ('Biên bản đã sửa','Tóm tắt','Kiểm thử'))
    h=accounts['admin']['headers']
    response=api.post('/api/glossaries',headers=h,json={'glossary_name':'Thuật ngữ '+uuid.uuid4().hex[:10]})
    assert response.status_code==201,response.text
    g=response.json()
    term=api.post('/api/glossaries/'+g['glossary_id']+'/terms',headers=h,json={'canonical_text':'Thanh Âm','aliases':['thanh am']})
    assert term.status_code==201,term.text
    assert api.get('/api/glossaries/'+g['glossary_id'],headers=h).json()['terms'][0]['aliases']==['thanh am']
    for keyword in (g['glossary_name'], 'THANH ÂM', 'thanh am'):
        matches=api.get('/api/glossaries',headers=h,params={'q':keyword}).json()['items']
        assert any(row['glossary_id']==g['glossary_id'] and row['terms'][0]['aliases']==['thanh am'] for row in matches)
    assert api.delete('/api/glossary-terms/'+term.json()['glossary_term_id'],headers=h).status_code==200


def test_company_owner_can_create_glossary_and_terms_while_member_can_read(api, accounts):
    admin = accounts['admin']['headers']
    owner = accounts['manager']['headers']
    member = accounts['member']['headers']
    other = accounts['other_manager']['headers']
    glossary = {'glossary_name': 'Từ điển kiểm thử ' + uuid.uuid4().hex}
    assert api.post('/api/glossaries', headers=member, json=glossary).status_code == 403
    created = api.post('/api/glossaries', headers=owner, json=glossary)
    assert created.status_code == 201, created.text
    assert created.json()['company_id'] == accounts['manager']['company_id']
    shared = api.post('/api/glossaries', headers=admin, json=glossary)
    assert shared.status_code == 201, shared.text
    assert shared.json()['company_id'] is None
    path = '/api/glossaries/' + created.json()['glossary_id']
    shared_path = '/api/glossaries/' + shared.json()['glossary_id']
    term = {'canonical_text': 'Thanh Âm', 'aliases': []}
    assert api.post(path + '/terms', headers=member, json=term).status_code == 403
    added = api.post(path + '/terms', headers=owner, json=term)
    assert added.status_code == 201, added.text
    assert api.get(path, headers=member).json()['terms'][0]['canonical_text'] == 'Thanh Âm'
    assert api.get(path, headers=other).status_code == 404
    assert api.get(path, headers=admin).status_code == 404
    assert api.get(shared_path, headers=other).status_code == 200
    assert api.post(shared_path + '/terms', headers=owner, json=term).status_code == 403
    assert api.patch(path, headers=other, json=glossary).status_code == 404
    term_path = '/api/glossary-terms/' + added.json()['glossary_term_id']
    assert api.patch(term_path, headers=other, json=term).status_code == 404
    assert api.patch(term_path, headers=owner, json={**term, 'canonical_text': 'Đã sửa'}).status_code == 200
    result = api.get('/api/glossaries', headers=member, params={'scope': 'company', 'q': glossary['glossary_name']})
    assert [row['glossary_id'] for row in result.json()['items']] == [created.json()['glossary_id']]
    assert api.get('/api/glossaries', headers=other, params={'scope': 'company', 'q': glossary['glossary_name']}).json()['total'] == 0


def test_ocr_revision_and_no_subtitles(api,accounts):
    from app.core.db import connection
    pid=new_project(api,accounts['manager']);h=accounts['manager']['headers']
    with connection() as c:
        mid=c.execute("INSERT INTO media_file(project_id,media_kind_code,storage_key,is_current) VALUES (%s,'ORIGINAL_IMAGE',%s,true) RETURNING media_file_id",(pid,'test/'+pid+'.png')).fetchone()['media_file_id']
        oid=c.execute("INSERT INTO ocr_document(project_id,media_file_id,document_text) VALUES (%s,%s,'Tiếng Việt') RETURNING ocr_document_id",(pid,mid)).fetchone()['ocr_document_id']
    data=api.get(f'/api/projects/{pid}/ocr',headers=h).json()
    edited=api.patch('/api/ocr/'+str(oid),headers=h,json={'revision':data['revision'],'text':'Chữ đã sửa'})
    assert edited.status_code==200 and edited.json()['text']=='Chữ đã sửa'
    assert api.patch('/api/ocr/'+str(oid),headers=h,json={'revision':1,'text':'Ghi đè'}).status_code==409
    assert api.post(f'/api/projects/{pid}/exports',headers=h,json={'kind':'SRT','source':'ocr'}).status_code==422
