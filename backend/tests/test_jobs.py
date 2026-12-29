import io,wave
from .test_api import new_project


def uploaded(api,accounts):
    pid=new_project(api,accounts['manager']);h=accounts['manager']['headers']
    f=io.BytesIO()
    with wave.open(f,'wb') as w:w.setnchannels(1);w.setsampwidth(2);w.setframerate(16000);w.writeframes(b'\x00'*320)
    data=f.getvalue()
    up=api.post('/api/uploads/init',headers=h,json={'project_id':pid,'file_name':'test.wav','expected_size_bytes':len(data)}).json()['upload_id']
    api.patch('/api/uploads/'+up,headers={**h,'Upload-Offset':'0'},content=data)
    mid=api.post('/api/uploads/'+up+'/complete',headers=h).json()['media_file_id']
    return pid,mid,h


def test_job_transcribes_real_result_persists_and_cancel_is_terminal(api,accounts,monkeypatch):
    import app.api.jobs,app.services.processors
    monkeypatch.setattr(app.api.jobs,'enqueue',lambda job_id:None)
    pid,mid,h=uploaded(api,accounts)
    assert api.patch(f'/api/projects/{pid}',headers=h,json={'language_code':'auto'}).status_code==200
    response=api.post(f'/api/projects/{pid}/jobs',headers=h,json={'media_file_id':mid,'is_minutes_requested':True})
    assert response.status_code==201,response.text
    jid=response.json()['job_id']
    assert api.get('/api/jobs/'+jid,headers=accounts['outsider']['headers']).status_code==404
    # Only the external ML boundary is replaced; worker persistence/stages/content are real PostgreSQL.
    def transcribe(path, language, prompt, **kwargs):
        assert language == 'auto'
        return {'segments':[{'start_ms':0,'end_ms':100,'segment_text':'Bonjour','words':[]}],
                'duration_ms':100,'language_code':'fr'}
    monkeypatch.setattr(app.services.processors,'transcribe',transcribe)
    from app.worker import process_job
    process_job.run(jid)
    job=api.get('/api/jobs/'+jid,headers=h).json()
    assert job['job_status_code']=='SUCCEEDED' and job['progress_percent']==100
    stages = {item['job_stage_type_code']: item for item in job['stages']}
    for code in ('VAD', 'POSTPROCESS'):
        assert stages[code]['stage_status_code'] == 'SUCCEEDED'
        assert stages[code]['attempt_count'] == 1
    assert next(item for item in job['stages'] if item['job_stage_type_code']=='ALIGN')['stage_status_code']=='SKIPPED'
    transcript=api.get(f'/api/projects/{pid}/transcripts/current',headers=h).json()
    assert transcript['segments'][0]['segment_text']=='Bonjour'
    assert transcript['language_code']=='fr'
    assert api.get(f'/api/projects/{pid}/minutes/latest',headers=h).status_code==200
    updated=api.put(f"/api/transcripts/{transcript['transcript_id']}",headers=h,
                    json={'revision':transcript['revision'],'segments':[{'start_ms':0,'end_ms':100,'segment_text':'Bonjour !'}]})
    assert updated.status_code==200 and updated.json()['language_code']=='fr'
    again=api.post(f'/api/projects/{pid}/jobs',headers=h,json={'media_file_id':mid}).json()['job_id']
    assert api.post('/api/jobs/'+again+'/cancel',headers=h).json()['job_status_code']=='CANCELED'
    process_job.run(again)
    assert api.get('/api/jobs/'+again,headers=h).json()['job_status_code']=='CANCELED'


def test_missing_tool_job_fails_and_can_retry(api,accounts,monkeypatch):
    import app.api.jobs,app.services.processors
    monkeypatch.setattr(app.api.jobs,'enqueue',lambda job_id:None)
    pid,mid,h=uploaded(api,accounts)
    jid=api.post(f'/api/projects/{pid}/jobs',headers=h,json={'media_file_id':mid}).json()['job_id']
    def fail(*a,**k):raise RuntimeError('Thiếu FFmpeg trong worker')
    monkeypatch.setattr(app.services.processors,'transcribe',fail)
    from app.worker import process_job
    process_job.run(jid)
    row=api.get('/api/jobs/'+jid,headers=h).json()
    assert row['job_status_code']=='FAILED' and 'FFmpeg' in row['error_message']
    retried=api.post('/api/jobs/'+jid+'/retry',headers=h)
    assert retried.status_code==200 and retried.json()['job_status_code']=='QUEUED'


def test_jobs_in_different_projects_can_process_at_the_same_time(api, accounts, monkeypatch):
    from concurrent.futures import ThreadPoolExecutor
    from threading import Barrier

    from app.api import jobs
    from app.services import processors
    from app.worker import process_job

    monkeypatch.setattr(jobs, 'enqueue', lambda jid: None)
    pending = []
    for _ in range(2):
        pid, mid, headers = uploaded(api, accounts)
        response = api.post(f'/api/projects/{pid}/jobs', headers=headers, json={'media_file_id': mid})
        assert response.status_code == 201, response.text
        pending.append((pid, response.json()['job_id']))

    recognition_started = Barrier(2, timeout=10)

    def transcribe(*args, **kwargs):
        recognition_started.wait()
        return {'segments': [{'start_ms': 0, 'end_ms': 100, 'segment_text': 'Xin chào', 'words': []}],
                'duration_ms': 100, 'language_code': 'vi'}

    monkeypatch.setattr(processors, 'transcribe', transcribe)
    with ThreadPoolExecutor(max_workers=2) as workers:
        futures = [workers.submit(process_job.run, jid) for _, jid in pending]
        for future in futures:
            future.result()

    for pid, jid in pending:
        assert api.get(f'/api/jobs/{jid}', headers=headers).json()['job_status_code'] == 'SUCCEEDED'
        assert api.get(f'/api/projects/{pid}/transcripts/current', headers=headers).json()['segments'][0]['segment_text'] == 'Xin chào'


def test_job_publishes_chunk_progress_and_clears_it_on_retry(api,accounts,monkeypatch):
    import app.api.jobs,app.services.processors,app.worker
    monkeypatch.setattr(app.api.jobs,'enqueue',lambda jid:None)
    pid,mid,h=uploaded(api,accounts)
    jid=api.post(f'/api/projects/{pid}/jobs',headers=h,json={'media_file_id':mid,'is_minutes_requested':True}).json()['job_id']
    seen=[]
    def transcribe(*args,**kwargs):
        report=kwargs['on_progress']
        for done in (0,180000):
            report(done,360000)
            seen.append(api.get('/api/jobs/'+jid+'/progress',headers=h).json())
        raise RuntimeError('Controlled interruption after one chunk')
    monkeypatch.setattr(app.services.processors,'transcribe',transcribe)
    app.worker.process_job.run(jid)
    # POSTPROCESS contributes its weight only after recognition finishes.
    assert [r['progress_percent'] for r in seen]==[25,47]
    assert seen[1]['asr_progress']=={'processed_audio_ms':180000,'total_audio_ms':360000}
    failed=api.get('/api/jobs/'+jid,headers=h).json()
    assert failed['job_status_code']=='FAILED' and failed['finished_at']
    retry=api.post('/api/jobs/'+jid+'/retry',headers=h).json()
    assert retry['progress_percent']==0 and retry['asr_progress'] is None
    assert retry['started_at'] is None and retry['finished_at'] is None
    monkeypatch.setattr(app.services.processors,'transcribe',lambda *a,**k:{'segments':[],'duration_ms':360000,'language_code':'vi'})
    app.worker.process_job.run(jid)
    done=api.get('/api/jobs/'+jid,headers=h).json()
    assert done['job_status_code']=='SUCCEEDED' and done['progress_percent']==100
    assert done['asr_progress'] is None


def test_worker_progress_cannot_change_canceled_jobs(api,accounts,monkeypatch):
    import app.api.jobs,app.worker
    from app.core.db import connection,one
    monkeypatch.setattr(app.api.jobs,'enqueue',lambda jid:None)
    pid,mid,h=uploaded(api,accounts)
    jid=api.post(f'/api/projects/{pid}/jobs',headers=h,json={'media_file_id':mid}).json()['job_id']
    with connection() as conn:
        conn.execute("UPDATE processing_job SET job_status_code='RUNNING' WHERE job_id=%s",(jid,))
        conn.execute("UPDATE job_stage SET stage_status_code='RUNNING' WHERE job_id=%s AND job_stage_type_code='ASR'",(jid,))
    before=api.post('/api/jobs/'+jid+'/cancel',headers=h).json()
    assert next(item for item in before['stages'] if item['job_stage_type_code']=='ASR')['stage_status_code']=='CANCELED'
    app.worker.asr_progress(jid,180000,360000)
    after=api.get('/api/jobs/'+jid,headers=h).json()
    assert after['job_status_code']=='CANCELED' and after['progress_percent']==before['progress_percent']
    with connection() as conn:
        assert one(conn,"SELECT count(*) AS n FROM job_event WHERE job_id=%s AND event_type='PROGRESS'",(jid,))['n']==0


def test_progress_reserves_100_percent_until_finalization_succeeds(api,accounts,monkeypatch):
    import app.api.jobs
    from app.core.db import connection
    monkeypatch.setattr(app.api.jobs,'enqueue',lambda jid:None)
    pid,mid,h=uploaded(api,accounts)
    jid=api.post(f'/api/projects/{pid}/jobs',headers=h,json={'media_file_id':mid}).json()['job_id']
    with connection() as conn:
        conn.execute("UPDATE processing_job SET job_status_code='RUNNING' WHERE job_id=%s",(jid,))
        conn.execute("UPDATE job_stage SET stage_status_code='SUCCEEDED' WHERE job_id=%s",(jid,))
    assert api.get('/api/jobs/'+jid,headers=h).json()['progress_percent']==99
    with connection() as conn:
        conn.execute("UPDATE processing_job SET job_status_code='FAILED' WHERE job_id=%s",(jid,))
    assert api.get('/api/jobs/'+jid,headers=h).json()['progress_percent']==99


def test_cancel_stops_recognition_at_the_next_progress_callback(api, accounts, monkeypatch):
    from app.api import jobs
    from app.services import processors
    from app.worker import process_job

    monkeypatch.setattr(jobs, 'enqueue', lambda jid: None)
    pid, mid, headers = uploaded(api, accounts)
    jid = api.post(f'/api/projects/{pid}/jobs', headers=headers, json={'media_file_id': mid}).json()['job_id']
    continued = []
    def transcribe(*args, **kwargs):
        kwargs['on_progress'](0, 360000)
        assert api.post(f'/api/jobs/{jid}/cancel', headers=headers).status_code == 200
        kwargs['on_progress'](180000, 360000)
        continued.append(True)
        return {'segments': [], 'duration_ms': 360000, 'language_code': 'vi'}
    monkeypatch.setattr(processors, 'transcribe', transcribe)
    process_job.run(jid)
    assert continued == []
    assert api.get(f'/api/jobs/{jid}', headers=headers).json()['job_status_code'] == 'CANCELED'
    assert api.get(f'/api/projects/{pid}/transcripts/current', headers=headers).status_code == 404


def test_finalization_failure_rolls_back_results_and_retry_uses_checkpoint(api,accounts,monkeypatch):
    import app.api.jobs,app.worker,app.services.processors
    from app.core.db import connection
    monkeypatch.setattr(app.api.jobs,'enqueue',lambda jid:None)
    pid,mid,h=uploaded(api,accounts)
    jid=api.post(f'/api/projects/{pid}/jobs',headers=h,json={'media_file_id':mid,'is_minutes_requested':True}).json()['job_id']
    calls=[]
    def recognition(*a,**k):
        calls.append(1)
        return {'segments':[{'start_ms':0,'end_ms':100,'segment_text':'Checkpoint','words':[]}],'duration_ms':100,'language_code':'vi'}
    monkeypatch.setattr(app.services.processors,'transcribe',recognition)
    original=app.worker.event
    failed=[]
    def fail_final(conn,jid,event_type,payload):
        if event_type=='SUCCEEDED' and not failed:
            failed.append(True);raise RuntimeError('Simulated final transaction failure')
        return original(conn,jid,event_type,payload)
    monkeypatch.setattr(app.worker,'event',fail_final)
    app.worker.process_job.run(jid)
    assert api.get('/api/jobs/'+jid,headers=h).json()['job_status_code']=='FAILED'
    with connection() as c:
        assert c.execute('SELECT count(*) AS n FROM transcript WHERE project_id=%s',(pid,)).fetchone()['n']==0
    assert api.post('/api/jobs/'+jid+'/retry',headers=h).status_code==200
    app.worker.process_job.run(jid)
    assert api.get('/api/jobs/'+jid,headers=h).json()['job_status_code']=='SUCCEEDED'
    assert len(calls)==1
    app.worker.process_job.run(jid)
    with connection() as c:
        assert c.execute('SELECT count(*) AS n FROM transcript WHERE project_id=%s',(pid,)).fetchone()['n']==1


def test_burn_in_retry_uses_new_output_after_finalization_failure(api,accounts,monkeypatch):
    import app.api.jobs,app.worker,app.services.processors
    from app.core.db import connection
    monkeypatch.setattr(app.api.jobs,'enqueue',lambda jid:None)
    pid,mid,h=uploaded(api,accounts)
    with connection() as c:
        c.execute("UPDATE media_file SET media_kind_code='ORIGINAL_VIDEO' WHERE media_file_id=%s",(mid,))
        tid=c.execute("INSERT INTO transcript(project_id,media_file_id,version_no,transcript_source_code) VALUES (%s,%s,1,'ASR') RETURNING transcript_id",(pid,mid)).fetchone()['transcript_id']
        c.execute("INSERT INTO transcript_segment(transcript_id,segment_no,start_ms,end_ms,segment_text) VALUES (%s,1,0,1000,'Phụ đề')",(tid,))
    jid=api.post(f'/api/projects/{pid}/subtitles/burn-in',headers=h,json={}).json()['job_id']
    outputs=[]
    def bounded_external_tool(video,subtitle,output):
        if output.exists():raise ValueError('Output already exists')
        output.write_bytes(b'controlled-ffmpeg-output');outputs.append(output)
    monkeypatch.setattr(app.services.processors,'burn_subtitles',bounded_external_tool)
    event=app.worker.event;failed=[]
    def failing_final(conn,jid,event_type,payload):
        if event_type=='SUCCEEDED' and not failed:
            failed.append(True);raise RuntimeError('Controlled finalization failure')
        return event(conn,jid,event_type,payload)
    monkeypatch.setattr(app.worker,'event',failing_final)
    app.worker.process_job.run(jid)
    assert api.get('/api/jobs/'+jid,headers=h).json()['job_status_code']=='FAILED'
    assert api.post('/api/jobs/'+jid+'/retry',headers=h).status_code==200
    app.worker.process_job.run(jid)
    assert api.get('/api/jobs/'+jid,headers=h).json()['job_status_code']=='SUCCEEDED'
    assert len(outputs)==2 and outputs[0]!=outputs[1]
