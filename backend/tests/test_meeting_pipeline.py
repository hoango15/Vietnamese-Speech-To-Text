"""Keep the real extractor, worker, storage, editing and export path connected."""
import io
from datetime import date, time

from .test_jobs import uploaded


def test_meeting_metadata_survives_worker_edit_and_document_exports(api, accounts, monkeypatch):
    from app import worker
    from app.api import jobs
    from app.core.db import connection
    from app.services import processors
    monkeypatch.setenv('TEXT_PROVIDER', 'local')
    monkeypatch.setattr(jobs, 'enqueue', lambda job_id: None)
    transcript = [
        'Tên cuộc họp: Kế hoạch quý IV.',
        'Cuộc họp diễn ra ngày 20/11/2026 lúc 09:30.',
        'Thành phần tham gia: Lan, Minh.',
        'Đề xuất mua máy chủ mới.',
        'Chúng ta thống nhất ngân sách dự án là 50 triệu đồng.',
        'Giao Lan chuẩn bị báo cáo, hạn 2026-11-25.',
        'Chưa xác định địa điểm; cần xác nhận lại với khách hàng.',
    ]
    # Only recognition and queue dispatch leave the real application path.
    monkeypatch.setattr(processors, 'transcribe', lambda *args, **kwargs: {
        'segments': [{'start_ms': index*1000, 'end_ms': (index+1)*1000,
                      'segment_text': text, 'words': []} for index, text in enumerate(transcript)],
        'duration_ms': 7000, 'language_code': 'vi'})
    pid, media_id, headers = uploaded(api, accounts)
    queued = api.post(f'/api/projects/{pid}/jobs', headers=headers,
                      json={'media_file_id': media_id, 'is_minutes_requested': True})
    assert queued.status_code == 201, queued.text
    job_id = queued.json()['job_id']
    worker.process_job.run(job_id)
    state = api.get('/api/jobs/'+job_id, headers=headers).json()
    assert state['job_status_code'] == 'SUCCEEDED', state
    original = api.get(f'/api/projects/{pid}/minutes/latest', headers=headers).json()
    assert original['meeting_title'] == 'Kế hoạch quý IV'
    assert original['meeting_date'] == '2026-11-20' and original['meeting_time'] == '09:30'
    assert original['participants'] == ['Lan', 'Minh']
    assert 'Đề xuất mua máy chủ mới.' in original['notes_text']
    assert 'Chưa xác định địa điểm' in original['notes_text']
    assert len(original['decisions']) == 1
    assert original['decisions'][0]['decision_text'] == 'Chúng ta thống nhất ngân sách dự án là 50 triệu đồng.'
    assert original['decisions'][0]['source_start_ms'] == 4000
    assert len(original['action_items']) == 1
    action = original['action_items'][0]
    assert action['item_title'] == 'Giao Lan chuẩn bị báo cáo, hạn 2026-11-25'
    assert action['item_description'] == 'Giao Lan chuẩn bị báo cáo, hạn 2026-11-25.'
    assert action['assignee_name'] == 'Lan' and action['due_date'] == '2026-11-25'
    assert action['action_item_status_code'] is None and action['source_start_ms'] == 5000
    with connection() as conn:
        saved = conn.execute('SELECT meeting_date,meeting_time,participants FROM minutes WHERE minutes_id=%s',
                             (original['minutes_id'],)).fetchone()
        assert saved == {'meeting_date': date(2026, 11, 20), 'meeting_time': time(9, 30), 'participants': ['Lan', 'Minh']}
    results = api.get('/api/jobs/'+job_id+'/results', headers=headers).json()
    assert results['minutes']['minutes_id'] == original['minutes_id']
    assert results['minutes']['meeting_time'] == '09:30'
    assert results['transcript']['transcript_id'] == original['transcript_id']
    assert results['transcript']['segments'][5]['segment_text'] == transcript[5]

    first_export = api.post(f'/api/projects/{pid}/exports', headers=headers,
                            json={'kind': 'TXT', 'source': 'minutes', 'media_file_id': media_id})
    assert first_export.status_code == 201, first_export.text
    first_download = '/api/exports/'+first_export.json()['export_file_id']+'/download'
    first_text = api.get(first_download, headers=headers).content.decode('utf-8')
    assert '09:30' in first_text and 'Lan, Minh' in first_text and '2026-11-25' in first_text

    edit_body = {
        'meeting_title': 'Kế hoạch quý IV đã rà soát', 'meeting_date': '2026-11-21', 'meeting_time': '14:15',
        'participants': ['Lan', 'Minh', 'Hà'], 'summary_text': original['summary_text'],
        'notes_text': original['notes_text']+'\nĐịa điểm đã xác nhận: phòng số 2.',
        'topics': [{key: topic[key] for key in ('topic_title', 'topic_summary', 'source_start_ms')}
                   for topic in original['topics']],
        'decisions': [{'decision_text': original['decisions'][0]['decision_text'], 'source_start_ms': 4000}],
        'action_items': [{'item_title': 'Chuẩn bị báo cáo đã rà soát',
                          'item_description': action['item_description'], 'assignee_name': 'Lan',
                          'due_date': '2026-11-25', 'action_item_status_code': None, 'source_start_ms': 5000}],
    }
    edited_response = api.patch('/api/minutes/'+original['minutes_id'], headers=headers, json=edit_body)
    assert edited_response.status_code == 200, edited_response.text
    edited = edited_response.json()
    assert edited['version_no'] == original['version_no']+1
    assert edited['minutes_id'] != original['minutes_id'] and edited['transcript_id'] == original['transcript_id']
    assert edited['meeting_time'] == '14:15' and edited['participants'] == ['Lan', 'Minh', 'Hà']
    assert edited['action_items'][0]['action_item_status_code'] is None
    assert edited['action_items'][0]['source_start_ms'] == 5000
    unchanged = api.get('/api/minutes/'+original['minutes_id'], headers=headers).json()
    assert unchanged['meeting_title'] == 'Kế hoạch quý IV'
    assert unchanged['meeting_time'] == '09:30' and unchanged['participants'] == ['Lan', 'Minh']
    assert 'phòng số 2' not in unchanged['notes_text']
    exports = api.get(f'/api/projects/{pid}/exports', headers=headers).json()['items']
    assert next(row for row in exports if row['export_file_id'] == first_export.json()['export_file_id'])['is_stale'] is True

    outsider = accounts['outsider']['headers']
    for kind in ['TXT', 'DOCX']:
        response = api.post(f'/api/projects/{pid}/exports', headers=headers,
                            json={'kind': kind, 'source': 'minutes', 'media_file_id': media_id})
        assert response.status_code == 201, response.text
        path = '/api/exports/'+response.json()['export_file_id']+'/download'
        content = api.get(path, headers=headers).content
        if kind == 'DOCX':
            from docx import Document
            text = '\n'.join(paragraph.text for paragraph in Document(io.BytesIO(content)).paragraphs)
        else:
            text = content.decode('utf-8')
        for fact in ['Kế hoạch quý IV đã rà soát', '2026-11-21', '14:15', 'Lan, Minh, Hà',
                     'Địa điểm đã xác nhận: phòng số 2.', 'Chuẩn bị báo cáo đã rà soát', '2026-11-25']:
            assert fact in text
        assert 'OPEN' not in text and 'None' not in text
        assert api.get(path, headers=outsider).status_code == 404
    for path in ['/api/jobs/'+job_id+'/results', '/api/minutes/'+original['minutes_id'],
                 '/api/minutes/'+edited['minutes_id'], first_download]:
        assert api.get(path, headers=outsider).status_code == 404
