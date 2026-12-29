from app.core.db import connection, one
from .test_jobs import uploaded
from .test_personal_projects import upload
from uuid import uuid4


def test_transcript_edit_carries_word_timings_only_for_matching_segments(api, accounts):
    from .test_api import new_project
    headers = accounts['manager']['headers']
    pid = new_project(api, accounts['manager'])
    with connection() as conn:
        mid = one(conn, '''INSERT INTO media_file(project_id,media_kind_code,storage_key,file_size_bytes,duration_ms)
            VALUES (%s,'ORIGINAL_AUDIO',%s,1,100) RETURNING media_file_id''', (pid, str(uuid4())))['media_file_id']
        tid = one(conn, '''INSERT INTO transcript(project_id,media_file_id,version_no,transcript_source_code)
            VALUES (%s,%s,1,'ASR') RETURNING transcript_id''', (pid, mid))['transcript_id']
        for i, text in enumerate(('Giữ', 'Sửa', 'Dời', 'Giữ nữa'), 1):
            sid = one(conn, '''INSERT INTO transcript_segment(transcript_id,segment_no,start_ms,end_ms,segment_text)
                VALUES (%s,%s,%s,%s,%s) RETURNING segment_id''', (tid, i, i * 10, i * 10 + 8, text))['segment_id']
            conn.execute('''INSERT INTO transcript_word(segment_id,word_no,word_text,start_ms,end_ms,confidence_score)
                VALUES (%s,1,%s,%s,%s,.9)''', (sid, text, i * 10 + 1, i * 10 + 7))
    speaker = api.post(f'/api/projects/{pid}/speakers', params={'media_file_id': mid},
                       headers=headers, json={'display_name': 'Lan'}).json()
    route = f'/api/transcripts/{tid}'
    original = api.get(route, headers=headers).json()
    segments = [{key: segment[key] for key in ('segment_id', 'start_ms', 'end_ms', 'segment_text', 'speaker_id')}
                for segment in original['segments']]
    segments[0]['speaker_id'] = speaker['speaker_id']
    segments[1]['segment_text'] = 'Đã sửa'
    segments[2]['end_ms'] += 1
    del segments[3]['segment_id']
    edited = api.put(route, headers=headers, json={'revision': original['revision'], 'segments': segments})
    assert edited.status_code == 200, edited.text
    saved = edited.json()
    download_url = f"/api/transcripts/{saved['transcript_id']}/download"
    downloaded = api.get(download_url, headers=headers)
    assert downloaded.status_code == 200
    assert downloaded.headers['content-type'] == 'text/plain; charset=utf-8'
    assert downloaded.headers['content-disposition'] == 'attachment; filename="ban-ghi-v2.txt"'
    assert downloaded.text == 'Giữ\nĐã sửa\nDời\nGiữ nữa'
    assert api.get(download_url, headers=accounts['other_manager']['headers']).status_code == 404
    assert saved['segments'][0]['speaker_id'] == speaker['speaker_id']
    words = api.get(f"/api/transcripts/{saved['transcript_id']}/words", headers=headers).json()['items']
    assert [(word['segment_id'], word['word_text'], word['start_ms'], word['end_ms'], float(word['confidence_score']))
            for word in words] == [
        (saved['segments'][0]['segment_id'], 'Giữ', 11, 17, .9),
        (saved['segments'][3]['segment_id'], 'Giữ nữa', 41, 47, .9),
    ]
    assert api.get(route + '/words', headers=headers).json()['total'] == 4


def test_speaker_rename_replaces_voice_profile_provenance(api, accounts):
    from .test_api import new_project
    headers = accounts['manager']['headers']
    pid = new_project(api, accounts['manager'])
    with connection() as conn:
        mid = one(conn, '''INSERT INTO media_file(project_id,media_kind_code,storage_key,file_size_bytes,duration_ms)
            VALUES (%s,'ORIGINAL_AUDIO',%s,1,10000) RETURNING media_file_id''', (pid, str(uuid4())))['media_file_id']
        profile_id = one(conn, '''INSERT INTO voice_profile(project_id,media_file_id,display_name,start_ms,end_ms,
            status,embedding,encoder_version) VALUES (%s,%s,'Lan',0,5000,'READY',array_fill(1::float8,ARRAY[256]),'test')
            RETURNING voice_profile_id''', (pid, mid))['voice_profile_id']
        sid = one(conn, '''INSERT INTO speaker(project_id,media_file_id,speaker_label,display_name,voice_profile_id,
            voice_similarity,name_source) VALUES (%s,%s,'SPEAKER_00','Lan',%s,.9,'profile') RETURNING speaker_id''',
            (pid, mid, profile_id))['speaker_id']
    route = f'/api/speakers/{sid}'
    recolored = api.patch(route, headers=headers, json={'display_name': 'Lan', 'color_hex': '#123456'})
    assert recolored.status_code == 200, recolored.text
    assert recolored.json()['voice_profile_id'] == str(profile_id)
    assert recolored.json()['name_source'] == 'profile'
    renamed = api.patch(route, headers=headers, json={'display_name': 'Linh', 'color_hex': '#123456'})
    assert renamed.status_code == 200, renamed.text
    speaker = renamed.json()
    assert speaker['display_name'] == 'Linh' and speaker['color_hex'] == '#123456'
    assert speaker['name_source'] == 'manual'
    assert speaker['voice_profile_id'] is None and speaker['voice_similarity'] is None


def test_independent_files_keep_results_speakers_exports_and_bookmarks(api, accounts, monkeypatch):
    from app.api import jobs
    from app import worker
    from app.services import processors,diarization
    monkeypatch.setattr(jobs, 'enqueue', lambda jid: None)
    monkeypatch.setattr(diarization, 'available', lambda: True)
    monkeypatch.setattr(processors, 'transcribe', lambda *a, **k: {
        'duration_ms': 100, 'language_code': 'vi', 'segments': [{'start_ms': 0, 'end_ms': 10, 'segment_text': 'Nội dung riêng', 'words': []}]})
    monkeypatch.setattr(diarization, 'diarize', lambda path, result, count: {
        **result, 'speakers': [{'speaker_label': 'SPEAKER_00', 'display_name': 'Người nói 1'}],
        'segments': [{**s, 'speaker_label': 'SPEAKER_00'} for s in result['segments']]})
    pid, first, h = uploaded(api, accounts)
    def start(mid):
        return api.post(f'/api/projects/{pid}/jobs', headers=h, json={
            'media_file_id': mid, 'is_diarization_requested': True, 'is_minutes_requested': True})
    j1 = start(first)
    assert j1.status_code == 201, j1.text
    uid = upload(api, h, pid, 'second.wav')
    response = api.post(f'/api/uploads/{uid}/complete', headers=h)
    assert response.status_code == 200, response.text
    second = response.json()['media_file_id']
    j2 = start(second)
    assert j2.status_code == 201, j2.text
    assert start(first).status_code == 409
    worker.process_job.run(j1.json()['job_id'])
    assert api.get(f'/api/projects/{pid}', headers=h).json()['project_status_code'] == 'PROCESSING'
    worker.process_job.run(j2.json()['job_id'])
    transcripts = []
    for mid in (first, second):
        query = {'media_file_id': mid}
        t = api.get(f'/api/projects/{pid}/transcripts/current', params=query, headers=h).json()
        assert t['media_file_id'] == mid
        assert len(t['speakers']) == 1
        assert api.get(f'/api/projects/{pid}/minutes/latest', params=query, headers=h).status_code == 200
        export = api.post(f'/api/projects/{pid}/exports', headers=h, json={'kind': 'TXT', 'source': 'transcript', **query})
        assert export.status_code == 201, export.text
        assert export.json()['transcript_id'] == t['transcript_id']
        assert export.json()['media_file_id'] == mid
        bookmark = api.post(f'/api/projects/{pid}/bookmarks', headers=h, json={**query, 'timestamp_ms': 0, 'note': mid})
        assert bookmark.status_code == 201, bookmark.text
        transcripts.append(t)
    assert transcripts[0]['speakers'][0]['speaker_id'] != transcripts[1]['speakers'][0]['speaker_id']
    t = transcripts[0]
    foreign = transcripts[1]['speakers'][0]['speaker_id']
    body = {'revision': t['revision'], 'segments': [{'start_ms': 0, 'end_ms': 10, 'segment_text': 'Đã sửa', 'speaker_id': foreign}]}
    assert api.put('/api/transcripts/' + t['transcript_id'], headers=h, json=body).status_code == 422
    body['segments'][0]['speaker_id'] = t['speakers'][0]['speaker_id']
    edited = api.put('/api/transcripts/' + t['transcript_id'], headers=h, json=body)
    assert edited.status_code == 200, edited.text
    for mid, text in ((first, 'Đã sửa'), (second, 'Nội dung riêng')):
        query = {'media_file_id': mid}
        current = api.get(f'/api/projects/{pid}/transcripts/current', params=query, headers=h).json()
        assert current['segments'][0]['segment_text'] == text
        marks = api.get(f'/api/projects/{pid}/bookmarks', params=query, headers=h).json()['items']
        assert len(marks) == 1 and marks[0]['note'] == mid
        files = api.get(f'/api/projects/{pid}/exports', params=query, headers=h).json()['items']
        assert len(files) == 1 and files[0]['media_file_id'] == mid
    assert api.post('/api/transcripts/' + t['transcript_id'] + '/set-current', headers=h).status_code == 200
    results = api.get('/api/search', headers=h, params={'q': 'Nội dung riêng'}).json()['items']
    assert {r['media_file_id'] for r in results if r['project_id'] == pid} == {first, second}
    _, foreign_mid, _ = uploaded(api, accounts)
    for path in ('transcripts/current', 'speakers', 'ocr', 'minutes/latest', 'bookmarks', 'exports'):
        assert api.get(f'/api/projects/{pid}/{path}', params={'media_file_id': foreign_mid}, headers=h).status_code == 422
    with connection() as conn:
        assert one(conn, 'SELECT count(*) AS n FROM transcript WHERE project_id=%s AND is_current', (pid,))['n'] == 2


def test_all_sources_count_in_dashboard_and_restrict_type_change(api, accounts):
    from .test_api import new_project
    h=accounts['manager']['headers']
    before=api.get('/api/dashboard',headers=h).json()['stats']
    pid=new_project(api,accounts['manager'])
    with connection() as conn:
        conn.execute("""INSERT INTO media_file(project_id,media_kind_code,storage_key,file_size_bytes,duration_ms,is_current)
            VALUES (%s,'ORIGINAL_AUDIO',%s,13,1000,false),(%s,'ORIGINAL_IMAGE',%s,7,NULL,true)""",
            (pid,'test/'+uuid4().hex,pid,'test/'+uuid4().hex))
    after=api.get('/api/dashboard',headers=h).json()['stats']
    assert after['storage_bytes']-before['storage_bytes']==20
    assert after['duration_ms']-before['duration_ms']==1000
    assert api.patch('/api/projects/'+pid,headers=h,json={'project_type':'IMAGE'}).status_code==422


def test_source_with_manually_created_results_cannot_be_deleted(api,accounts):
    from .test_api import new_project
    h=accounts['manager']['headers'];pid=new_project(api,accounts['manager'])
    with connection() as conn:
        mid=conn.execute("""INSERT INTO media_file(project_id,media_kind_code,storage_key,is_current)
            VALUES (%s,'ORIGINAL_AUDIO',%s,true) RETURNING media_file_id""",(pid,'test/'+uuid4().hex)).fetchone()['media_file_id']
        conn.execute("INSERT INTO transcript(project_id,media_file_id,version_no,transcript_source_code) VALUES (%s,%s,1,'EDITED')",(pid,mid))
    response=api.delete('/api/media/'+str(mid),headers=h)
    assert response.status_code==409,response.text


def test_deleting_default_file_selects_another_original(api,accounts):
    from .test_api import new_project
    h=accounts['manager']['headers'];pid=new_project(api,accounts['manager'])
    with connection() as conn:
        first=conn.execute("""INSERT INTO media_file(project_id,media_kind_code,storage_key,is_current)
            VALUES (%s,'ORIGINAL_AUDIO',%s,false) RETURNING media_file_id""",(pid,'test/'+uuid4().hex)).fetchone()['media_file_id']
        second=conn.execute("""INSERT INTO media_file(project_id,media_kind_code,storage_key,is_current)
            VALUES (%s,'ORIGINAL_AUDIO',%s,true) RETURNING media_file_id""",(pid,'test/'+uuid4().hex)).fetchone()['media_file_id']
    assert api.delete('/api/media/'+str(second),headers=h).status_code==200
    media=api.get(f'/api/projects/{pid}/media',headers=h).json()['items']
    assert len(media)==1 and media[0]['is_current'] and media[0]['media_file_id']==str(first)


def test_editing_unbound_legacy_transcript_never_replaces_a_known_source(api,accounts):
    from .test_api import new_project
    h=accounts['manager']['headers'];pid=new_project(api,accounts['manager'])
    with connection() as conn:
        legacy=conn.execute("""INSERT INTO transcript(project_id,version_no,transcript_source_code,is_current)
            VALUES (%s,1,'EDITED',false) RETURNING transcript_id""",(pid,)).fetchone()['transcript_id']
        mid=conn.execute("""INSERT INTO media_file(project_id,media_kind_code,storage_key,is_current)
            VALUES (%s,'ORIGINAL_AUDIO',%s,true) RETURNING media_file_id""",(pid,'test/'+uuid4().hex)).fetchone()['media_file_id']
        known=conn.execute("""INSERT INTO transcript(project_id,media_file_id,version_no,transcript_source_code)
            VALUES (%s,%s,2,'ASR') RETURNING transcript_id""",(pid,mid)).fetchone()['transcript_id']
    restored=api.post('/api/transcripts/'+str(legacy)+'/set-current',headers=h).json()
    edited=api.put('/api/transcripts/'+str(legacy),headers=h,json={
        'revision':restored['revision'],'segments':[{'start_ms':0,'end_ms':10,'segment_text':'Nguồn chưa xác định'}]})
    assert edited.status_code==200,edited.text
    assert edited.json()['media_file_id'] is None
    current=api.get(f'/api/projects/{pid}/transcripts/current',headers=h).json()
    assert current['transcript_id']==str(known)


def test_unknown_source_history_remains_discoverable_with_known_files(api,accounts):
    from .test_api import new_project
    h=accounts['manager']['headers'];pid=new_project(api,accounts['manager'])
    with connection() as conn:
        legacy=conn.execute("""INSERT INTO transcript(project_id,version_no,transcript_source_code,is_current)
            VALUES (%s,1,'EDITED',false) RETURNING transcript_id""",(pid,)).fetchone()['transcript_id']
        conn.execute("""INSERT INTO export_file(project_id,transcript_id,export_kind_code,storage_key)
            VALUES (%s,%s,'TXT',%s)""",(pid,legacy,'test/'+uuid4().hex))
        conn.execute("""INSERT INTO minutes(project_id,transcript_id,version_no,meeting_title)
            VALUES (%s,%s,1,'Legacy')""",(pid,legacy))
        mid=conn.execute("""INSERT INTO media_file(project_id,media_kind_code,storage_key,is_current)
            VALUES (%s,'ORIGINAL_AUDIO',%s,true) RETURNING media_file_id""",(pid,'test/'+uuid4().hex)).fetchone()['media_file_id']
    for path in ('transcripts','exports','minutes'):
        response=api.get(f'/api/projects/{pid}/{path}',headers=h,params={'media_file_id':str(mid)})
        assert response.status_code==200,response.text
        assert len(response.json()['items'])==1
