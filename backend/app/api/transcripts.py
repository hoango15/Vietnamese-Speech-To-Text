from uuid import UUID
from fastapi import APIRouter,Depends,HTTPException
from fastapi.responses import Response
from pydantic import ConfigDict,Field,model_validator
from psycopg.types.json import Jsonb
from .auth import StrictBody
from ..core.db import connection,one,all_rows,audit
from ..core.security import current_user
from ..core.access import project,resource
from ..core.sources import source_id

router=APIRouter()


class GrammarBody(StrictBody):
    model_config=ConfigDict(str_strip_whitespace=False)
    text:str=Field(min_length=1,max_length=50000)


@router.post('/projects/{project_id}/fix-grammar')
def fix_grammar(project_id:UUID,body:GrammarBody,user=Depends(current_user)):
    from ..services.processors import fix_spelling
    with connection() as conn:project(conn,user,project_id,write=True)
    if not body.text.strip():raise HTTPException(422,'Văn bản cần có nội dung')
    return {'text':fix_spelling(body.text)}


def transcript_data(conn,transcript):
    return {**transcript,'segments':all_rows(conn,'SELECT * FROM transcript_segment WHERE transcript_id=%s ORDER BY segment_no',(transcript['transcript_id'],)),
            'speakers':all_rows(conn,'''SELECT * FROM speaker WHERE project_id=%s
                AND (media_file_id IS NOT DISTINCT FROM %s OR speaker_id IN
                    (SELECT speaker_id FROM transcript_segment WHERE transcript_id=%s))
                ORDER BY speaker_label''',(transcript['project_id'],transcript['media_file_id'],transcript['transcript_id']))}


@router.get('/projects/{project_id}/transcripts')
def versions(project_id:UUID,media_file_id:UUID|None=None,user=Depends(current_user)):
    with connection() as conn:
        project(conn,user,project_id)
        mid=source_id(conn,project_id,media_file_id)
        rows=all_rows(conn,'SELECT * FROM transcript WHERE project_id=%s AND (media_file_id IS NOT DISTINCT FROM %s OR media_file_id IS NULL) ORDER BY version_no DESC',(project_id,mid))
        return {'items':rows,'total':len(rows)}


@router.get('/projects/{project_id}/transcripts/current')
def current(project_id:UUID,media_file_id:UUID|None=None,user=Depends(current_user)):
    with connection() as conn:
        project(conn,user,project_id)
        mid=source_id(conn,project_id,media_file_id)
        t=one(conn,'SELECT * FROM transcript WHERE project_id=%s AND media_file_id IS NOT DISTINCT FROM %s AND is_current',(project_id,mid))
        if not t:raise HTTPException(404,'Chưa có transcript cho nguồn hiện tại')
        return transcript_data(conn,t)


@router.get('/transcripts/{transcript_id}')
def get_transcript(transcript_id:UUID,user=Depends(current_user)):
    with connection() as conn:return transcript_data(conn,resource(conn,user,'transcript','transcript_id',transcript_id))


@router.get('/transcripts/{transcript_id}/download')
def download_transcript(transcript_id: UUID, user=Depends(current_user)):
    with connection() as conn:
        transcript = resource(conn, user, 'transcript', 'transcript_id', transcript_id)
        segments = all_rows(conn, '''SELECT segment_text FROM transcript_segment
            WHERE transcript_id=%s ORDER BY segment_no''', (transcript_id,))
    filename = f'ban-ghi-v{transcript["version_no"]}.txt'
    return Response('\n'.join(segment['segment_text'] for segment in segments),
                    media_type='text/plain',
                    headers={'Content-Disposition': f'attachment; filename="{filename}"'})


class SegmentBody(StrictBody):
    segment_id:UUID|None=None
    source_ids:list[UUID]|None=Field(default=None,max_length=20000)
    start_ms:int=Field(ge=0,le=2147483647)
    end_ms:int=Field(gt=0,le=2147483647)
    segment_text:str=Field(min_length=1,max_length=50000)
    speaker_id:UUID|None=None

    @model_validator(mode='after')
    def times(self):
        if self.end_ms<=self.start_ms:raise ValueError('Thời điểm kết thúc phải sau thời điểm bắt đầu')
        return self


class SaveTranscript(StrictBody):
    revision:int=Field(ge=1)
    segments:list[SegmentBody]=Field(max_length=20000)


def save_transcript(conn,user,transcript_id,body):
    old=resource(conn,user,'transcript','transcript_id',transcript_id,write=True)
    pid=old['project_id']
    conn.execute('SELECT project_id FROM project WHERE project_id=%s FOR UPDATE',(pid,))
    old=one(conn,'SELECT * FROM transcript WHERE transcript_id=%s FOR UPDATE',(transcript_id,))
    if old['revision']!=body.revision or not old['is_current']:
        raise HTTPException(409,'Transcript đã thay đổi. Hãy tải lại trước khi lưu để tránh ghi đè.')
    old_data=transcript_data(conn,old)
    speakers={str(s['speaker_id']) for s in old_data['speakers']}
    old_by_id={s['segment_id']:s for s in old_data['segments']}
    old_by_content={}
    for s in old_data['segments']:
        key=(s['start_ms'],s['end_ms'],s['segment_text'])
        # An older client can omit IDs. Duplicate content is ambiguous in that case.
        old_by_content[key]=None if key in old_by_content else s['segment_id']
    duration=one(conn,'SELECT duration_ms FROM media_file WHERE project_id=%s AND media_file_id=%s',(pid,old['media_file_id']))
    for segment in body.segments:
        if segment.speaker_id and str(segment.speaker_id) not in speakers:raise HTTPException(422,'Người nói không thuộc dự án')
        if duration and duration['duration_ms'] and segment.end_ms>duration['duration_ms']+1000:
            raise HTTPException(422,'Timestamp vượt quá thời lượng media')
    version=one(conn,'SELECT COALESCE(max(version_no),0)+1 AS n FROM transcript WHERE project_id=%s',(pid,))['n']
    conn.execute('UPDATE transcript SET is_current=false WHERE project_id=%s AND media_file_id IS NOT DISTINCT FROM %s AND is_current',(pid,old['media_file_id']))
    row=one(conn,'''INSERT INTO transcript(project_id,job_id,media_file_id,version_no,transcript_source_code,revision,created_by_user_id,language_code)
        VALUES (%s,%s,%s,%s,'EDITED',%s,%s,%s) RETURNING *''',
        (pid,old['job_id'],old['media_file_id'],version,old['revision']+1,user['user_id'],old['language_code']))
    for i,s in enumerate(body.segments,1):
        key=(s.start_ms,s.end_ms,s.segment_text)
        # Split and merged segments reference only sources in this saved revision.
        ids = s.source_ids if s.source_ids is not None else [s.segment_id or old_by_content.get(key)]
        originals = [old_by_id.get(source_id, {}).get('original_text') for source_id in dict.fromkeys(ids)]
        original = ' '.join(filter(None, originals)) or None
        sid=one(conn,'''INSERT INTO transcript_segment(transcript_id,segment_no,speaker_id,start_ms,end_ms,segment_text,original_text,is_edited)
            VALUES (%s,%s,%s,%s,%s,%s,%s,true) RETURNING segment_id''',
            (row['transcript_id'],i,s.speaker_id,s.start_ms,s.end_ms,s.segment_text,original))['segment_id']
        previous=old_by_id.get(s.segment_id)
        source_segment_id=old_by_content.get(key) if s.segment_id is None else None
        if previous and key==(previous['start_ms'],previous['end_ms'],previous['segment_text']):
            source_segment_id=s.segment_id
        if source_segment_id:
            conn.execute('''INSERT INTO transcript_word(segment_id,word_no,word_text,start_ms,end_ms,confidence_score)
                SELECT %s,word_no,word_text,start_ms,end_ms,confidence_score FROM transcript_word WHERE segment_id=%s''',
                (sid,source_segment_id))
    audit(conn,user['user_id'],'EDIT_TRANSCRIPT','project',pid,{'version':version})
    return transcript_data(conn,row)


@router.put('/transcripts/{transcript_id}')
def save(transcript_id:UUID,body:SaveTranscript,user=Depends(current_user)):
    with connection() as conn:return save_transcript(conn,user,transcript_id,body)


@router.post('/transcripts/{transcript_id}/set-current')
def set_current(transcript_id:UUID,user=Depends(current_user)):
    with connection() as conn:
        t=resource(conn,user,'transcript','transcript_id',transcript_id,write=True)
        conn.execute('SELECT project_id FROM project WHERE project_id=%s FOR UPDATE',(t['project_id'],))
        conn.execute('UPDATE transcript SET is_current=false WHERE project_id=%s AND media_file_id IS NOT DISTINCT FROM %s AND is_current',(t['project_id'],t['media_file_id']))
        t=one(conn,'UPDATE transcript SET is_current=true,revision=revision+1 WHERE transcript_id=%s RETURNING *',(transcript_id,))
        audit(conn,user['user_id'],'RESTORE_TRANSCRIPT','project',t['project_id'])
        return transcript_data(conn,t)


@router.get('/transcripts/{transcript_id}/segments')
def segments(transcript_id:UUID,user=Depends(current_user)):
    with connection() as conn:
        t=resource(conn,user,'transcript','transcript_id',transcript_id)
        rows=transcript_data(conn,t)['segments'];return {'items':rows,'total':len(rows)}


@router.get('/transcripts/{transcript_id}/words')
def words(transcript_id:UUID,user=Depends(current_user)):
    with connection() as conn:
        resource(conn,user,'transcript','transcript_id',transcript_id)
        rows=all_rows(conn,'''SELECT w.* FROM transcript_word w JOIN transcript_segment s ON s.segment_id=w.segment_id
            WHERE s.transcript_id=%s ORDER BY s.segment_no,w.word_no''',(transcript_id,))
        return {'items':rows,'total':len(rows)}


@router.get('/projects/{project_id}/transcripts/search')
def search(project_id:UUID,q:str='',media_file_id:UUID|None=None,user=Depends(current_user)):
    with connection() as conn:
        project(conn,user,project_id)
        mid=source_id(conn,project_id,media_file_id)
        rows=all_rows(conn,'''SELECT s.* FROM transcript_segment s JOIN transcript t ON t.transcript_id=s.transcript_id
            WHERE t.project_id=%s AND t.media_file_id IS NOT DISTINCT FROM %s AND t.is_current AND s.segment_text ILIKE %s ORDER BY s.segment_no LIMIT 100''',(project_id,mid,'%'+q[:300]+'%'))
        return {'items':rows,'total':len(rows)}


class SpeakerBody(StrictBody):
    display_name:str=Field(min_length=1,max_length=200)
    color_hex:str=Field(default='#0d9488',pattern=r'^#[0-9a-fA-F]{6}$')


@router.get('/projects/{project_id}/speakers')
def speakers(project_id:UUID,media_file_id:UUID|None=None,user=Depends(current_user)):
    with connection() as conn:
        project(conn,user,project_id)
        mid=source_id(conn,project_id,media_file_id)
        rows=all_rows(conn,'''SELECT * FROM speaker WHERE project_id=%s AND
            (media_file_id IS NOT DISTINCT FROM %s OR speaker_id IN (
                SELECT s.speaker_id FROM transcript_segment s JOIN transcript t USING(transcript_id)
                WHERE t.project_id=%s AND t.media_file_id IS NOT DISTINCT FROM %s))
            ORDER BY speaker_label''',(project_id,mid,project_id,mid))
        return {'items':rows,'total':len(rows)}


@router.post('/projects/{project_id}/speakers',status_code=201)
def add_speaker(project_id:UUID,body:SpeakerBody,media_file_id:UUID|None=None,user=Depends(current_user)):
    with connection() as conn:
        project(conn,user,project_id,write=True)
        conn.execute('SELECT project_id FROM project WHERE project_id=%s FOR UPDATE',(project_id,))
        mid=source_id(conn,project_id,media_file_id)
        from uuid import uuid4
        return one(conn,'''INSERT INTO speaker(project_id,media_file_id,speaker_label,display_name,color_hex) VALUES (%s,%s,%s,%s,%s) RETURNING *''',
                   (project_id,mid,'SPEAKER_'+uuid4().hex[:12],body.display_name,body.color_hex))


@router.get('/speakers/{speaker_id}')
def get_speaker(speaker_id:UUID,user=Depends(current_user)):
    with connection() as conn:return resource(conn,user,'speaker','speaker_id',speaker_id)


@router.patch('/speakers/{speaker_id}')
def edit_speaker(speaker_id:UUID,body:SpeakerBody,user=Depends(current_user)):
    with connection() as conn:
        row=resource(conn,user,'speaker','speaker_id',speaker_id,write=True)
        conn.execute('SELECT project_id FROM project WHERE project_id=%s FOR UPDATE',(row['project_id'],))
        return one(conn,'''UPDATE speaker SET display_name=%(name)s::text,color_hex=%(color)s,
            voice_profile_id=CASE WHEN display_name<>%(name)s THEN NULL ELSE voice_profile_id END,
            voice_similarity=CASE WHEN display_name<>%(name)s THEN NULL ELSE voice_similarity END,
            name_source=CASE WHEN display_name<>%(name)s THEN 'manual' ELSE name_source END
            WHERE speaker_id=%(id)s RETURNING *''',
            {'name':body.display_name,'color':body.color_hex,'id':speaker_id})


@router.delete('/speakers/{speaker_id}')
def delete_speaker(speaker_id:UUID,user=Depends(current_user)):
    with connection() as conn:
        row=resource(conn,user,'speaker','speaker_id',speaker_id,write=True)
        conn.execute('SELECT project_id FROM project WHERE project_id=%s FOR UPDATE',(row['project_id'],))
        conn.execute('DELETE FROM speaker WHERE speaker_id=%s',(speaker_id,))
    return {'ok':True}


class MergeSpeaker(StrictBody):target_speaker_id:UUID


@router.post('/speakers/{speaker_id}/merge')
def merge_speaker(speaker_id:UUID,body:MergeSpeaker,user=Depends(current_user)):
    with connection() as conn:
        source=resource(conn,user,'speaker','speaker_id',speaker_id,write=True)
        target=resource(conn,user,'speaker','speaker_id',body.target_speaker_id,write=True)
        if source['project_id']!=target['project_id'] or source['media_file_id']!=target['media_file_id'] or speaker_id==body.target_speaker_id:raise HTTPException(422,'Hai người nói phải khác nhau và thuộc cùng tệp')
        conn.execute('SELECT project_id FROM project WHERE project_id=%s FOR UPDATE',(source['project_id'],))
        conn.execute('UPDATE transcript_segment SET speaker_id=%s WHERE speaker_id=%s',(body.target_speaker_id,speaker_id))
        conn.execute('UPDATE action_item SET assignee_speaker_id=%s WHERE assignee_speaker_id=%s',(body.target_speaker_id,speaker_id))
        conn.execute('DELETE FROM speaker WHERE speaker_id=%s',(speaker_id,))
        return target


@router.get('/projects/{project_id}/ocr')
def ocr_current(project_id:UUID,media_file_id:UUID|None=None,user=Depends(current_user)):
    with connection() as conn:
        project(conn,user,project_id)
        mid=source_id(conn,project_id,media_file_id)
        row=one(conn,'SELECT *,document_text AS text FROM ocr_document WHERE project_id=%s AND media_file_id=%s AND is_current',(project_id,mid))
        if not row:raise HTTPException(404,'Chưa có kết quả OCR cho nguồn hiện tại')
        return row


class OCRBody(StrictBody):
    revision:int=Field(ge=1)
    text:str=Field(max_length=2000000)


@router.patch('/ocr/{ocr_id}')
def edit_ocr(ocr_id:UUID,body:OCRBody,user=Depends(current_user)):
    with connection() as conn:
        row=resource(conn,user,'ocr_document','ocr_document_id',ocr_id,write=True)
        conn.execute('SELECT project_id FROM project WHERE project_id=%s FOR UPDATE',(row['project_id'],))
        row=one(conn,'SELECT * FROM ocr_document WHERE ocr_document_id=%s FOR UPDATE',(ocr_id,))
        if row['revision']!=body.revision or not row['is_current']:raise HTTPException(409,'OCR đã thay đổi. Hãy tải lại trước khi lưu.')
        conn.execute('''INSERT INTO ocr_version(ocr_document_id,revision,document_text,created_by_user_id) VALUES (%s,%s,%s,%s)''',
                     (ocr_id,row['revision'],row['document_text'],user['user_id']))
        out=one(conn,'UPDATE ocr_document SET document_text=%s,revision=revision+1 WHERE ocr_document_id=%s RETURNING *,document_text AS text',(body.text,ocr_id))
        audit(conn,user['user_id'],'EDIT_OCR','project',row['project_id'])
        return out


@router.get('/projects/{project_id}/ocr/versions')
def ocr_versions(project_id:UUID,media_file_id:UUID|None=None,user=Depends(current_user)):
    with connection() as conn:
        project(conn,user,project_id)
        mid=source_id(conn,project_id,media_file_id)
        rows=all_rows(conn,'''SELECT v.ocr_version_id,v.revision,v.document_text AS text,v.created_at,d.ocr_document_id
            FROM ocr_version v JOIN ocr_document d ON d.ocr_document_id=v.ocr_document_id
            WHERE d.project_id=%s AND d.media_file_id=%s
            UNION ALL SELECT d.ocr_document_id AS ocr_version_id,d.revision,d.document_text AS text,d.created_at,d.ocr_document_id
            FROM ocr_document d WHERE d.project_id=%s AND d.media_file_id=%s ORDER BY created_at DESC''',(project_id,mid,project_id,mid))
        return {'items':rows,'total':len(rows)}
