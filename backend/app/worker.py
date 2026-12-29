import hashlib
import json
import logging
import os
import subprocess
from uuid import UUID,uuid4
from celery import Celery
from celery.signals import worker_ready
from billiard.exceptions import SoftTimeLimitExceeded
from fastapi import HTTPException
from psycopg import Error as DatabaseError
from .core import config
from .services import processors
from .services.translation import TARGET_LANGUAGES, translate_ocr
from .core.access import project
from .core.db import connection,one,all_rows
from .api.jobs import event
from .core.sources import project_status

celery=Celery('thanh_am',broker=config.REDIS_URL)
celery.conf.update(task_serializer='json',accept_content=['json'],task_acks_late=True,task_reject_on_worker_lost=True,
                   worker_concurrency=max(1,int(os.getenv('WORKER_CONCURRENCY','2'))),
                   worker_prefetch_multiplier=1,task_publish_retry=False,broker_connection_timeout=2,
                   broker_transport_options={'socket_connect_timeout':2,'socket_timeout':2,'visibility_timeout':14400},
                   task_time_limit=10800,task_soft_time_limit=10500,task_ignore_result=True)


@celery.task(name='thanh_am.caption_preview', time_limit=46, soft_time_limit=43, acks_late=False)
def caption_preview(caption_id, language):
    import redis

    caption_id = UUID(caption_id)
    path = config.storage_path(f'live-captions/{caption_id}.audio')
    try:
        result = processors.transcribe_local(path, language, preview=True)
        text = ' '.join(s['segment_text'] for s in result['segments'])[:4000]
    except (ValueError, RuntimeError, SoftTimeLimitExceeded):
        text = None
    finally:
        path.unlink(missing_ok=True)
    with redis.Redis.from_url(config.REDIS_URL, socket_connect_timeout=1, socket_timeout=2) as client:
        with client.pipeline() as pipe:
            key = f'caption:result:{caption_id}'
            pipe.rpush(key, json.dumps(text))
            pipe.expire(key, 25)
            pipe.execute()

class JobCanceled(RuntimeError):
    pass



def stage(jid,code,status,error_message=None):
    with connection() as conn:
        if not active(conn,jid):return
        conn.execute('''UPDATE job_stage SET stage_status_code=%s,
            attempt_count=attempt_count+CASE WHEN %s='RUNNING' THEN 1 ELSE 0 END,
            started_at=CASE WHEN %s='RUNNING' THEN now() ELSE started_at END,
            finished_at=CASE WHEN %s IN ('SUCCEEDED','SKIPPED','FAILED') THEN now() ELSE NULL END,
            error_message=%s
            WHERE job_id=%s AND job_stage_type_code=%s''',(status,status,status,status,error_message,jid,code))
        event(conn,jid,'STAGE',{'stage':code,'status':status,**({'warning':error_message} if error_message else {})})


def active(conn,jid):
    row=one(conn,'SELECT * FROM processing_job WHERE job_id=%s FOR UPDATE',(jid,))
    if not row or row['job_status_code']!='RUNNING':return None
    p=one(conn,'SELECT * FROM project WHERE project_id=%s',(row['project_id'],))
    return row if p and not p['deleted_at'] else None


def requester_project(conn,job):
    user=one(conn,'SELECT * FROM app_user WHERE user_id=%s AND is_active',(job['requested_by_user_id'],))
    if user:
        try:return project(conn,user,job['project_id'],write=True)
        except HTTPException:pass
    raise RuntimeError('Người yêu cầu không còn quyền xử lý dự án. Hãy tạo tác vụ mới bằng tài khoản có quyền sửa.')


def asr_progress(jid,processed_ms,total_ms):
    with connection() as conn:
        if not active(conn,jid):return False
        row=one(conn,'''UPDATE processing_job SET progress_percent=LEAST(99,(
            SELECT COALESCE(SUM(CASE
                WHEN s.stage_status_code IN ('SUCCEEDED','SKIPPED') THEN t.progress_weight
                WHEN s.job_stage_type_code='ASR' THEN floor(t.progress_weight*%s::numeric/%s)
                ELSE 0 END),0)
            FROM job_stage s JOIN ref.job_stage_type t USING(job_stage_type_code)
            WHERE s.job_id=%s)) WHERE job_id=%s RETURNING progress_percent''',
            (processed_ms,total_ms,jid,jid))
        event(conn,jid,'PROGRESS',{'processed_audio_ms':processed_ms,'total_audio_ms':total_ms,
                                 'progress_percent':row['progress_percent']})
    return True


def report_asr_progress(jid, processed_ms, total_ms):
    if asr_progress(jid, processed_ms, total_ms) is False:
        raise JobCanceled('Tác vụ đã dừng.')


def check_asr_canceled(jid):
    with connection() as conn:
        if not active(conn, jid):
            raise JobCanceled('Tác vụ đã dừng.')


def has_timed_speech(result):
    return any(s['segment_text'].strip() and 0 <= s['start_ms'] < s['end_ms']
               for s in result['segments'])


def recognition(jid,job,media,p,*,requires_timed_speech=False):
    cache=config.storage_path(f'jobs/{jid}/recognition.json')
    target=p['language_code']
    automatic=job['job_kind']=='TRANSCRIBE' and target in ('vi','en','auto')
    terms=[]
    if job['job_kind']=='TRANSCRIBE' and job['glossary_id']:
        from .services.glossaries import visible_glossary
        with connection() as conn:
            requester=one(conn,'SELECT * FROM app_user WHERE user_id=%s AND is_active',(job['requested_by_user_id'],))
            if not requester:
                raise RuntimeError('Người yêu cầu không còn quyền sử dụng từ điển.')
            visible_glossary(conn,requester,job['glossary_id'])
            terms=all_rows(conn,'SELECT term_text FROM glossary_term WHERE glossary_id=%s ORDER BY term_text',(job['glossary_id'],))
    if cache.exists():
        try:
            saved = json.loads(cache.read_text(encoding='utf-8'))
            if (not automatic or saved.get('_asr_input_language')=='auto') and (
                    not requires_timed_speech or has_timed_speech(saved)):
                return saved
        except (ValueError,OSError):pass
        if automatic or requires_timed_speech:
            cache.with_name('diarization.json').unlink(missing_ok=True)
    stage(jid,'ASR','RUNNING')
    if job['job_kind']=='OCR':result={'text':processors.ocr_image(config.storage_path(media['storage_key']))}
    else:
        path=config.storage_path(media['storage_key'])
        language='auto' if automatic else target
        prompt=', '.join(t['term_text'] for t in terms)[:5000]
        progress=lambda done,total:report_asr_progress(jid,done,total)
        from .services import colab, paid_asr
        if job.get('asr_model_name')==paid_asr.MODEL:
            result=paid_asr.transcribe(path,language)
        elif job.get('asr_model_name')=='colab-whisper':
            result=colab.transcribe(path,language,prompt,on_progress=progress,explicit=True)
        else:
            result=processors.transcribe(path,language,prompt,on_progress=progress,
                                         check_canceled=lambda:check_asr_canceled(jid))
        result['_asr_input_language']=language
    cache.parent.mkdir(parents=True,exist_ok=True)
    temp=cache.with_suffix('.tmp');temp.write_text(json.dumps(result,ensure_ascii=False),encoding='utf-8');temp.replace(cache)
    with connection() as conn:
        conn.execute("UPDATE job_stage SET output_storage_key=%s WHERE job_id=%s AND job_stage_type_code='ASR'",(str(cache.relative_to(config.STORAGE_ROOT)).replace('\\','/'),jid))
    return result


def recoverable_diarization_error(error):
    # Model loaders wrap failures; system errors must still fail the job.
    seen=set()
    while error is not None and id(error) not in seen:
        seen.add(id(error))
        if isinstance(error,(MemoryError,OSError,DatabaseError,SoftTimeLimitExceeded,subprocess.TimeoutExpired)):
            return False
        if isinstance(error,RuntimeError) and any(marker in str(error).casefold() for marker in (
                'out of memory','not enough memory','cannot allocate memory',"can't allocate memory")):
            return False
        error=error.__cause__ or error.__context__
    return True


def finish_diarization(jid, output, expected_speaker_count=None):
    count = len(output.get('speakers') or [])
    if not count:
        stage(jid,'DIARIZE','SKIPPED','Không tìm được đoạn giọng nói đủ rõ để gán nhãn người nói.')
        return
    warning = None
    if expected_speaker_count and count < expected_speaker_count:
        warning = f'Chỉ gán được {count}/{expected_speaker_count} người nói vào bản ghi.'
    stage(jid,'DIARIZE','SUCCEEDED',warning)


def diarization_result(jid,job,media,result):
    from .services import diarization
    cache=config.storage_path(f'jobs/{jid}/diarization.json')
    expected_speaker_count=job.get('expected_speaker_count')
    stage(jid,'DIARIZE','RUNNING')
    if cache.exists():
        try:
            output=json.loads(cache.read_text(encoding='utf-8'))
            from .services.voice_profiles import ENCODER_VERSION
            needs_embeddings = False
            if job.get('project_id') and output.get('_encoder_version') != ENCODER_VERSION:
                with connection() as conn:
                    needs_embeddings = bool(one(conn, """SELECT 1 FROM voice_profile
                        WHERE project_id=%s AND enabled AND status='READY' LIMIT 1""", (job['project_id'],)))
            if not needs_embeddings:
                finish_diarization(jid,output,expected_speaker_count)
                return output
        except (ValueError,OSError):pass
    path=config.storage_path(media['storage_key'])
    try:
        output=diarization.diarize(path,result,expected_speaker_count)
    except (ValueError,RuntimeError,ImportError) as exc:
        if not recoverable_diarization_error(exc):raise
        logging.getLogger(__name__).warning('Speaker diarization failed for job %s',jid,exc_info=True)
        reason = str(exc) if isinstance(exc, diarization.SpeakerClusteringError) else 'Không thể chạy phân tách người nói trên worker.'
        stage(jid,'DIARIZE','SKIPPED',reason)
        return {**result,'segments':[{**s,'speaker_label':None} for s in result['segments']],'speakers':[]}
    cache.parent.mkdir(parents=True,exist_ok=True)
    temp=cache.with_suffix('.tmp');temp.write_text(json.dumps(output,ensure_ascii=False),encoding='utf-8');temp.replace(cache)
    finish_diarization(jid,output,expected_speaker_count)
    return output


def minutes_result(jid,result):
    cache=config.storage_path(f'jobs/{jid}/minutes.json')
    source_hash=hashlib.sha256(json.dumps(result['segments'],ensure_ascii=False,sort_keys=True).encode()).hexdigest()
    model=processors.minutes_model()
    version=processors.MINUTES_EXTRACTOR_VERSION
    if cache.exists():
        try:
            saved=json.loads(cache.read_text(encoding='utf-8'))
            if (isinstance(saved,dict) and saved.get('source_hash')==source_hash
                    and saved.get('extractor_version')==version and saved.get('model')==model
                    and isinstance(saved.get('body'),dict)):
                return saved
        except (ValueError,OSError):pass
    output={'body':processors.extract_minutes(result['segments']),'model':model,
            'source_hash':source_hash,'extractor_version':version}
    cache.parent.mkdir(parents=True,exist_ok=True)
    temp=cache.with_suffix('.tmp');temp.write_text(json.dumps(output,ensure_ascii=False),encoding='utf-8');temp.replace(cache)
    return output


def persist_result(conn,jid,job,media,p,result):
    pid=job['project_id']
    if job['job_kind']=='OCR':
        conn.execute('UPDATE ocr_document SET is_current=false WHERE project_id=%s AND media_file_id=%s AND is_current',(pid,media['media_file_id']))
        document=one(conn,'''INSERT INTO ocr_document(project_id,media_file_id,document_text,language_code)
            VALUES (%s,%s,%s,%s) RETURNING ocr_document_id''',
            (pid,media['media_file_id'],result['text'],result.get('language_code') or 'vie+eng'))
        event(conn,jid,'RESULT',{'ocr_document_id':str(document['ocr_document_id'])})
        return
    version=one(conn,'SELECT COALESCE(max(version_no),0)+1 AS n FROM transcript WHERE project_id=%s',(pid,))['n']
    conn.execute('UPDATE transcript SET is_current=false WHERE project_id=%s AND media_file_id=%s AND is_current',(pid,media['media_file_id']))
    language = result.get('language_code')
    language_code = language.strip().lower() if isinstance(language, str) else ''
    tid=one(conn,'''INSERT INTO transcript(project_id,job_id,media_file_id,version_no,transcript_source_code,asr_model_name,created_by_user_id,language_code)
        VALUES (%s,%s,%s,%s,'ASR',%s,%s,%s) RETURNING transcript_id''',
        (pid,jid,media['media_file_id'],version,job['asr_model_name'],job['requested_by_user_id'],
         language_code if language_code != 'auto' and 0 < len(language_code) <= 32 else None))['transcript_id']
    speakers={}
    for speaker in result.get('speakers',[]):
        label=speaker['speaker_label']
        from .services.voice_profiles import ENCODER_VERSION, match_enabled
        matched = None
        if speaker.get('embedding') and result.get('_encoder_version') == ENCODER_VERSION:
            matched = match_enabled(conn, pid, speaker['embedding'])
        # A cluster is anonymous within this job; never equate it with an older run's person.
        row=one(conn,'''INSERT INTO speaker(project_id,media_file_id,speaker_label,display_name,color_hex,
            voice_profile_id,voice_similarity,name_source) VALUES (%s,%s,%s,%s,%s,%s,%s,%s) RETURNING speaker_id''',
            (pid,media['media_file_id'],f'{UUID(str(jid)).hex}_{label}',
             matched['display_name'] if matched else speaker['display_name'],'#0d9488',
             matched['voice_profile_id'] if matched else None, matched['similarity'] if matched else None,
             'profile' if matched else 'anonymous'))
        speakers[label]=row['speaker_id']
    for i,s in enumerate(result['segments'],1):
        if not s['segment_text'].strip() or s['end_ms']<=s['start_ms']:continue
        sid=one(conn,'''INSERT INTO transcript_segment(transcript_id,segment_no,start_ms,end_ms,segment_text,original_text,speaker_id)
            VALUES (%s,%s,%s,%s,%s,%s,%s) RETURNING segment_id''',(tid,i,s['start_ms'],s['end_ms'],s['segment_text'],s.get('original_text'),speakers.get(s.get('speaker_label'))))['segment_id']
        for wi,w in enumerate(s.get('words',[]),1):
            start=max(s['start_ms'],w['start_ms']);end=min(s['end_ms'],max(start,w['end_ms']))
            if end<start:continue
            conn.execute('''INSERT INTO transcript_word(segment_id,word_no,word_text,start_ms,end_ms,confidence_score)
                VALUES (%s,%s,%s,%s,%s,%s)''',(sid,wi,w['word_text'][:100],start,end,w.get('confidence_score')))
    conn.execute('UPDATE media_file SET duration_ms=%s WHERE media_file_id=%s',(result['duration_ms'],media['media_file_id']))
    if job['is_minutes_requested']:
        from .api.documents import insert_minutes
        minutes=result['minutes']
        insert_minutes(conn,pid,tid,p['project_title'],minutes['body'],model=minutes['model'])


def do_burn(jid,job,media,p):
    with connection() as conn:
        from .api.documents import source_data
        options=one(conn,"SELECT event_payload FROM job_event WHERE job_id=%s AND event_type='OPTIONS' ORDER BY job_event_id DESC LIMIT 1",(jid,))
        options=options['event_payload'] if options else {}
        tid,text,segments,speakers=source_data(conn,job['project_id'],'transcript',options.get('transcript_id'))
    if 'segment_speaker_labels' in options:
        # Segment keys preserve the queued labels even when a speaker is renamed or deleted.
        segments=[{**segment,'speaker_id':str(segment['segment_id'])} for segment in segments]
        speakers=[{'speaker_id':sid,'display_name':label} for sid,label in options['segment_speaker_labels'].items()]
    content,_,_=processors.render_export('SRT',p['project_title'],segments=segments,speakers=speakers,
                                         max_chars_per_line=options.get('max_chars_per_line',42),
                                         includes_speaker_label=options.get('includes_speaker_label',False))
    subtitle=config.storage_path(f'jobs/{jid}/subtitles.srt');subtitle.parent.mkdir(parents=True,exist_ok=True);subtitle.write_bytes(content)
    # Each attempt owns a new output; an interrupted FFmpeg file cannot poison a retry.
    output=config.storage_path(f'exports/{jid}-{uuid4().hex}.mp4');output.parent.mkdir(parents=True,exist_ok=True)
    stage(jid,'ASR','RUNNING')
    processors.burn_subtitles(config.storage_path(media['storage_key']),subtitle,output)
    return tid,output


@celery.task(name='thanh_am.process_job')
def process_job(job_id):
    jid=UUID(str(job_id))
    # A session lock spans CPU work without holding row locks; crash releases it for safe redelivery.
    with connection() as lease:
        locked=one(lease,"SELECT pg_try_advisory_lock(hashtextextended(%s,0)) AS locked",(str(jid),))['locked']
        if not locked:return
        output=None
        unpublished=[]
        committed=False
        try:
            with connection() as conn:
                job=one(conn,'SELECT * FROM processing_job WHERE job_id=%s FOR UPDATE',(jid,))
                if not job or job['job_status_code'] in ('SUCCEEDED','CANCELED','FAILED'):return
                if job['job_status_code']=='RUNNING':
                    conn.execute("UPDATE processing_job SET job_status_code='FAILED',finished_at=GREATEST(now(),started_at),error_message='Khôi phục sau gián đoạn worker' WHERE job_id=%s",(jid,))
                    conn.execute("UPDATE processing_job SET job_status_code='QUEUED' WHERE job_id=%s",(jid,))
                job=one(conn,"UPDATE processing_job SET job_status_code='RUNNING',started_at=now(),finished_at=NULL,error_message=NULL WHERE job_id=%s RETURNING *",(jid,))
                media=one(conn,'SELECT * FROM media_file WHERE media_file_id=%s',(job['media_file_id'],))
                p=one(conn,'SELECT * FROM project WHERE project_id=%s',(job['project_id'],))
                options=one(conn,"SELECT event_payload FROM job_event WHERE job_id=%s AND event_type='OPTIONS' ORDER BY job_event_id DESC LIMIT 1",(jid,))
                requested=options['event_payload'].get('requested_exports',[]) if options else []
                conn.execute("UPDATE job_stage SET stage_status_code='PENDING',error_message=NULL WHERE job_id=%s",(jid,))
                event(conn,jid,'RUNNING',{})
            with connection() as conn:
                if not active(conn,jid):return
                p=requester_project(conn,job)
            transcribing = job['job_kind']=='TRANSCRIBE'
            translate_image = job['job_kind']=='OCR' and p['language_code'] in TARGET_LANGUAGES
            postprocessing = transcribing or translate_image or (job['job_kind']=='OCR' and bool(requested))
            if not transcribing:stage(jid,'VAD','SKIPPED')
            if not postprocessing:stage(jid,'POSTPROCESS','SKIPPED')
            if not job.get('is_diarization_requested') or job['job_kind']!='TRANSCRIBE':stage(jid,'DIARIZE','SKIPPED')
            if job['job_kind']=='BURN_IN':
                stage(jid,'EXTRACT_AUDIO','SKIPPED');stage(jid,'ALIGN','SKIPPED');stage(jid,'MINUTES','SKIPPED')
                tid,output=do_burn(jid,job,media,p)
            else:
                stage(jid,'EXTRACT_AUDIO','RUNNING' if job['job_kind']=='TRANSCRIBE' else 'SKIPPED')
                if not job['is_minutes_requested']:stage(jid,'MINUTES','SKIPPED')
                if transcribing:
                    def audio_ready():
                        check_asr_canceled(jid)
                        stage(jid,'EXTRACT_AUDIO','SUCCEEDED')
                        stage(jid,'VAD','RUNNING')
                    has_speech = processors.detect_speech(config.storage_path(media['storage_key']),
                                                         audio_ready, lambda:check_asr_canceled(jid))
                    stage(jid,'VAD','SUCCEEDED',None if has_speech else
                          'Không phát hiện đoạn giọng nói rõ. Tác vụ vẫn thử nhận dạng âm thanh gốc.')
                    check_asr_canceled(jid)
                requires_timed_speech = transcribing and any(kind in ('SRT','VTT') for kind in requested)
                result=recognition(jid,job,media,p,requires_timed_speech=requires_timed_speech)
                with connection() as conn:
                    if not active(conn,jid):return
                    requester_project(conn,job)
                if job['job_kind']=='TRANSCRIBE':
                    if requires_timed_speech and not has_timed_speech(result):
                        message = 'Không nhận dạng được đoạn lời thoại có mốc thời gian để xuất phụ đề.'
                        config.storage_path(f'jobs/{jid}/recognition.json').unlink(missing_ok=True)
                        stage(jid,'ASR','FAILED',message)
                        raise ValueError(message)
                stage(jid,'ASR','SUCCEEDED')
                if job['job_kind']=='TRANSCRIBE':
                    stage(jid,'ALIGN','SUCCEEDED' if result['segments'] and all(s.get('words') for s in result['segments']) else 'SKIPPED')
                else:stage(jid,'ALIGN','SKIPPED')
                if job.get('is_diarization_requested') and job['job_kind']=='TRANSCRIBE':
                    result=diarization_result(jid,job,media,result)
                    with connection() as conn:
                        if not active(conn,jid):return
                        requester_project(conn,job)
                if postprocessing:stage(jid,'POSTPROCESS','RUNNING')
                if transcribing:
                    from .services.translation import translate_transcript
                    result=translate_transcript(processors.finalize_transcript(result),p['language_code'],
                                                lambda:check_asr_canceled(jid))
                elif translate_image:
                    result=translate_ocr(result,p['language_code'],lambda:check_asr_canceled(jid))
                if job['is_minutes_requested']:
                    stage(jid,'MINUTES','RUNNING')
                    result={**result,'minutes':minutes_result(jid,result)}
            with connection() as conn:
                p=requester_project(conn,job)
                # Serialize result and status writes per project without locking during inference.
                conn.execute('SELECT project_id FROM project WHERE project_id=%s FOR UPDATE',(job['project_id'],))
                if not active(conn,jid):return
                if job['job_kind']=='BURN_IN':
                    settings=options['event_payload'] if options else {}
                    exported=one(conn,'''INSERT INTO export_file(project_id,media_file_id,transcript_id,export_kind_code,storage_key,file_name,file_size_bytes,source,created_by_user_id,includes_speaker_label)
                        VALUES (%s,%s,%s,'BURNED_VIDEO',%s,%s,%s,'transcript',%s,%s) RETURNING *''',
                        (job['project_id'],job['media_file_id'],tid,str(output.relative_to(config.STORAGE_ROOT)).replace('\\','/'),'video-phu-de.mp4',output.stat().st_size,job['requested_by_user_id'],settings.get('includes_speaker_label',False)))
                    event(conn,jid,'RESULT',{'transcript_id':str(tid),'export_file_id':str(exported['export_file_id'])})
                    from .api.documents import record_export
                    record_export(conn,p,job['requested_by_user_id'],exported,settings.get('segment_speaker_labels'))
                else:
                    persist_result(conn,jid,job,media,p,result)
                    if requested:
                        from .api.documents import ExportBody,persist_export
                        for kind in requested:
                            persist_export(conn,p,job['requested_by_user_id'],ExportBody(kind=kind,media_file_id=job['media_file_id'],
                                source='ocr' if job['job_kind']=='OCR' else 'transcript'),unpublished)
                    if postprocessing:
                        untranslated = result.get('_untranslated_segments', [])
                        warning = None
                        if untranslated:
                            positions = ', '.join(map(str, untranslated[:12]))
                            if len(untranslated) > 12:
                                positions += ', …'
                            warning = f'Mô hình không dịch được {len(untranslated)} đoạn. Đã giữ lời gốc ở các đoạn {positions}.'
                        conn.execute("UPDATE job_stage SET stage_status_code='SUCCEEDED',finished_at=now(),error_message=%s WHERE job_id=%s AND job_stage_type_code='POSTPROCESS'",(warning,jid))
                        event(conn,jid,'STAGE',{'stage':'POSTPROCESS','status':'SUCCEEDED',**({'warning':warning} if warning else {})})
                conn.execute("UPDATE job_stage SET stage_status_code='SUCCEEDED',finished_at=now() WHERE job_id=%s AND job_stage_type_code='ASR'",(jid,))
                if job['is_minutes_requested']:
                    conn.execute("UPDATE job_stage SET stage_status_code='SUCCEEDED',finished_at=now() WHERE job_id=%s AND job_stage_type_code='MINUTES'",(jid,))
                conn.execute("UPDATE processing_job SET job_status_code='SUCCEEDED',finished_at=GREATEST(now(),started_at) WHERE job_id=%s",(jid,))
                project_status(conn,job['project_id'],'READY')
                event(conn,jid,'SUCCEEDED',{'progress_percent':100})
            committed=True
        except JobCanceled:
            pass
        except Exception as exc:
            logging.getLogger(__name__).error('Processing failed for job %s (%s)',jid,type(exc).__name__)
            message=str(exc)[:1000] if isinstance(exc,(ValueError,RuntimeError)) else 'Worker xử lý thất bại. Kiểm tra nhật ký máy chủ và chạy lại.'
            with connection() as conn:
                conn.execute('SELECT p.project_id FROM project p JOIN processing_job j USING(project_id) WHERE j.job_id=%s FOR UPDATE OF p',(jid,))
                row=one(conn,'SELECT * FROM processing_job WHERE job_id=%s FOR UPDATE',(jid,))
                if row and row['job_status_code']=='RUNNING':
                    conn.execute("UPDATE processing_job SET job_status_code='FAILED',finished_at=GREATEST(now(),started_at),error_message=%s WHERE job_id=%s",(message,jid))
                    conn.execute("UPDATE job_stage SET stage_status_code='FAILED',error_message=%s WHERE job_id=%s AND stage_status_code='RUNNING'",(message,jid))
                    project_status(conn,row['project_id'],'FAILED')
                    event(conn,jid,'FAILED',{'error':message})
        finally:
            if not committed:
                for path in unpublished:
                    try:path.unlink(missing_ok=True)
                    except OSError:logging.getLogger(__name__).warning('Could not remove unpublished export for job %s',jid)
            if output is not None and not committed:
                try:output.unlink(missing_ok=True)
                except OSError:logging.getLogger(__name__).warning('Could not remove unpublished render for job %s',jid,exc_info=True)
            lease.execute('SELECT pg_advisory_unlock(hashtextextended(%s,0))',(str(jid),))


@celery.task(name='thanh_am.register_voice_profile', time_limit=90, soft_time_limit=85)
def register_voice_profile(profile_id, version):
    from .services.voice_profiles import process_profile
    process_profile(UUID(str(profile_id)), int(version))


@worker_ready.connect
def recover_jobs(sender=None,**kwargs):
    from .services import diarization
    if not diarization.publish_readiness():
        logging.getLogger(__name__).warning('Local speaker model is unavailable; diarization disabled')
    with connection() as conn:
        rows=all_rows(conn,"SELECT job_id FROM processing_job WHERE job_status_code IN ('QUEUED','RUNNING')")
        profiles=all_rows(conn,"SELECT voice_profile_id,registration_version FROM voice_profile WHERE status='PENDING' AND enabled")
    for row in rows:process_job.delay(str(row['job_id']))
    from .api.voice_profiles import enqueue_profile
    for row in profiles:enqueue_profile(row['voice_profile_id'], row['registration_version'])
