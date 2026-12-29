"""Meeting metadata stays versioned and exports the same saved information."""
import io
from copy import deepcopy
from datetime import date
from pathlib import Path

import pytest

from .test_content import transcript_fixture


@pytest.fixture
def extracted_minutes(monkeypatch):
    from app.services import processors
    body = {
        'meeting_title': 'Họp kế hoạch tháng 12', 'meeting_date': '2026-11-20',
        'meeting_time': '09:05', 'participants': ['Lan', 'Minh'],
        'notes_text': 'Cần xác nhận kinh phí bổ sung.', 'summary_text': 'Thảo luận kế hoạch triển khai.',
        'topics': [{'topic_title': 'Kế hoạch', 'topic_summary': 'Kiểm thử trước triển khai.', 'source_start_ms': 0}],
        'decisions': [{'decision_text': 'Thống nhất kiểm thử sản phẩm.', 'source_start_ms': 0}],
        'action_items': [{'item_title': 'Chuẩn bị kiểm thử', 'item_description': 'Cần xây dựng kịch bản kiểm thử.',
                          'source_start_ms': 0}],
    }
    monkeypatch.setattr(processors, 'extract_minutes', lambda segments: deepcopy(body))
    return body


def generated(api, accounts):
    pid, tid = transcript_fixture(api, accounts)
    headers = accounts['manager']['headers']
    response = api.post(f'/api/projects/{pid}/minutes/generate', headers=headers)
    assert response.status_code == 201, response.text
    return pid, tid, headers, response.json()


def test_generated_minutes_store_explicit_metadata_and_unknown_action_status(api, accounts, extracted_minutes):
    from app.core.db import connection
    from datetime import time
    pid, tid, headers, minutes = generated(api, accounts)
    assert minutes['meeting_title'] == 'Họp kế hoạch tháng 12'
    assert minutes['meeting_date'] == '2026-11-20'
    assert minutes['meeting_time'] == '09:05'
    assert minutes['participants'] == ['Lan', 'Minh']
    assert minutes['notes_text'] == 'Cần xác nhận kinh phí bổ sung.'
    assert minutes['transcript_id'] == tid
    action = minutes['action_items'][0]
    assert action['item_title'] == 'Chuẩn bị kiểm thử'
    assert action['action_item_status_code'] is None
    assert action['assignee_name'] is None and action['due_date'] is None
    assert action['source_start_ms'] == 0 and minutes['topics'][0]['source_start_ms'] == 0
    with connection() as conn:
        row = conn.execute('SELECT meeting_time,meeting_date FROM minutes WHERE minutes_id=%s', (minutes['minutes_id'],)).fetchone()
        assert row['meeting_time'] == time(9, 5) and row['meeting_date'] == date(2026, 11, 20)
    for path in [f'/api/minutes/{minutes["minutes_id"]}', f'/api/projects/{pid}/minutes/latest']:
        loaded = api.get(path, headers=headers)
        assert loaded.status_code == 200
        assert loaded.json()['meeting_time'] == '09:05'
        assert loaded.json()['notes_text'] == minutes['notes_text']
    assert api.get(f'/api/projects/{pid}/minutes', headers=headers).json()['items'][0]['participants'] == ['Lan', 'Minh']
    library = api.get('/api/library/minutes', headers=headers, params={'q': 'Họp kế hoạch tháng 12', 'page_size': 100}).json()
    assert any(row['minutes_id'] == minutes['minutes_id'] and row['meeting_time'] == '09:05' for row in library['items'])
    assert api.get(f'/api/minutes/{minutes["minutes_id"]}', headers=accounts['outsider']['headers']).status_code == 404


def test_missing_metadata_uses_project_title_and_leaves_unknown_fields_blank(api, accounts, extracted_minutes):
    for key in ['meeting_title', 'meeting_date', 'meeting_time', 'participants', 'notes_text']:
        extracted_minutes.pop(key)
    extracted_minutes['action_items'][0].pop('item_title')
    pid, _, headers, minutes = generated(api, accounts)
    project = api.get('/api/projects/'+pid, headers=headers).json()
    assert minutes['meeting_title'] == project['project_title']
    assert minutes['meeting_date'] is None and minutes['meeting_time'] is None
    assert minutes['participants'] == [] and minutes['notes_text'] == ''
    assert minutes['action_items'][0]['item_title'] is None
    assert minutes['action_items'][0]['action_item_status_code'] is None


def test_minutes_email_tags_notify_only_new_participants_with_project_access(api, accounts):
    pid, _, headers, minutes = generated(api, accounts)
    member = accounts['member']
    outsider = accounts['outsider']
    added = api.post(f'/api/projects/{pid}/members', headers=accounts['admin']['headers'],
                     json={'email': member['email'], 'permission': 'VIEWER'})
    assert added.status_code == 201, added.text

    body = {'meeting_title': 'Họp kế hoạch', 'participants': [member['email'].upper(), outsider['email']]}
    first = api.patch(f'/api/minutes/{minutes["minutes_id"]}', headers=headers, json=body)
    assert first.status_code == 200, first.text
    body['participants'][0] = member['email']
    repeat = api.patch(f'/api/minutes/{first.json()["minutes_id"]}', headers=headers, json=body)
    assert repeat.status_code == 200, repeat.text

    title = 'Bạn được gắn thẻ trong biên bản'
    for account, count in [(member, 1), (outsider, 0)]:
        items = api.get('/api/notifications', headers=account['headers']).json()['items']
        assert sum(item['title'] == title and item['project_id'] == pid for item in items) == count


def test_edit_minutes_versions_metadata_and_preserves_old_values(api, accounts, extracted_minutes):
    _, tid, headers, original = generated(api, accounts)
    body = {**extracted_minutes, 'meeting_title': 'Biên bản xác nhận', 'meeting_date': '2026-11-21',
            'meeting_time': '14:30', 'participants': ['Hà'], 'notes_text': 'Chờ phê duyệt.',
            'action_items': [{'item_title': 'Kiểm thử', 'item_description': 'Thực hiện kiểm thử',
                              'action_item_status_code': 'DONE', 'source_start_ms': 0}]}
    response = api.patch('/api/minutes/'+original['minutes_id'], headers=headers, json=body)
    assert response.status_code == 200, response.text
    edited = response.json()
    assert edited['minutes_id'] != original['minutes_id'] and edited['version_no'] == original['version_no']+1
    assert edited['transcript_id'] == tid and edited['llm_model_name'] == 'edited'
    assert edited['meeting_time'] == '14:30' and edited['participants'] == ['Hà']
    assert edited['meeting_date'] == '2026-11-21' and edited['notes_text'] == 'Chờ phê duyệt.'
    assert edited['action_items'][0]['item_title'] == 'Kiểm thử'
    assert edited['action_items'][0]['action_item_status_code'] == 'DONE'
    saved = api.get('/api/minutes/'+original['minutes_id'], headers=headers).json()
    assert saved['participants'] == ['Lan', 'Minh'] and saved['meeting_time'] == '09:05'
    assert saved['action_items'][0]['action_item_status_code'] is None

    from docx import Document
    for version, expected in [(original, 'Cần xác nhận kinh phí bổ sung.'), (edited, 'Chờ phê duyệt.')]:
        path = f'/api/minutes/{version["minutes_id"]}/download'
        download = api.get(path, headers=headers)
        assert download.status_code == 200, download.text
        assert f'bien-ban-v{version["version_no"]}.docx' in download.headers['content-disposition']
        paragraphs = Document(io.BytesIO(download.content)).paragraphs
        assert expected in [paragraph.text for paragraph in paragraphs]
        assert api.get(path, headers=accounts['outsider']['headers']).status_code == 404


@pytest.mark.parametrize('invalid', [
    {'meeting_time': '25:10'}, {'meeting_time': '09:05:30'}, {'meeting_time': '9:05'},
    {'participants': 'Lan'}, {'participants': ['']}, {'participants': [None]},
    {'action_items': [{'item_title': 'x'*301, 'item_description': 'Task'}]},
    {'action_items': [{'item_description': 'Task', 'action_item_status_code': 'UNKNOWN'}]},
])
def test_minutes_metadata_rejects_invalid_input(invalid):
    from pydantic import ValidationError
    from app.api.documents import MinutesBody
    with pytest.raises(ValidationError):
        MinutesBody.model_validate({'meeting_title': 'Họp', **invalid})


def test_edit_can_clear_metadata_and_keep_explicit_null_status(api, accounts, extracted_minutes):
    _, _, headers, original = generated(api, accounts)
    body = {'meeting_title': 'Đã bỏ dữ kiện chưa xác nhận', 'meeting_date': None, 'meeting_time': None,
            'participants': [], 'notes_text': '', 'action_items': [{'item_title': None,
                'item_description': 'Cần kiểm tra lại', 'action_item_status_code': None}]}
    response = api.patch('/api/minutes/'+original['minutes_id'], headers=headers, json=body)
    assert response.status_code == 200, response.text
    edited = response.json()
    assert edited['meeting_date'] is None and edited['meeting_time'] is None
    assert edited['participants'] == [] and edited['notes_text'] == ''
    assert edited['action_items'][0]['item_title'] is None and edited['action_items'][0]['action_item_status_code'] is None


@pytest.mark.parametrize('kind', ['TXT', 'DOCX', 'PDF'])
def test_minutes_exports_include_metadata_notes_and_blank_unknown_status(api, accounts, extracted_minutes, kind, monkeypatch):
    from app.services import processors
    pid, _, headers, _ = generated(api, accounts)
    rendered_text = []
    real_render = processors.render_export
    def render(*args, **kwargs):
        rendered_text.append(args[2])
        return real_render(*args, **kwargs)
    monkeypatch.setattr(processors, 'render_export', render)
    response = api.post(f'/api/projects/{pid}/exports', headers=headers, json={'kind': kind, 'source': 'minutes'})
    assert response.status_code == 201, response.text
    download = api.get('/api/exports/'+response.json()['export_file_id']+'/download', headers=headers)
    assert download.status_code == 200
    if kind == 'DOCX':
        from docx import Document
        text = '\n'.join(paragraph.text for paragraph in Document(io.BytesIO(download.content)).paragraphs)
    elif kind == 'PDF':
        assert download.content.startswith(b'%PDF-') and b'/FontFile2' in download.content
        try:
            from pypdf import PdfReader
        except ImportError:
            # The reader is optional; still exercise real rendering and its complete input.
            text = rendered_text[0]
        else:
            text = '\n'.join(page.extract_text() for page in PdfReader(io.BytesIO(download.content)).pages)
    else:
        text = download.content.decode('utf-8')
    for value in ['Họp kế hoạch tháng 12', '2026-11-20', '09:05', 'Lan, Minh',
                  'Cần xác nhận kinh phí bổ sung.', 'Chuẩn bị kiểm thử', 'Cần xây dựng kịch bản kiểm thử.']:
        assert value in text
    assert 'None' not in text and 'OPEN' not in text
    task_line = next(line.strip() for line in text.splitlines() if 'Cần xây dựng kịch bản kiểm thử.' in line)
    assert task_line.endswith('|')


def test_generate_rejects_revision_changed_during_extraction(api, accounts, monkeypatch):
    from app.services import processors
    from app.core.db import connection
    pid, tid = transcript_fixture(api, accounts)
    headers = accounts['manager']['headers']
    def restore_while_extracting(segments):
        # Restoration keeps the ID but increments the revision used for editing.
        response = api.post('/api/transcripts/'+tid+'/set-current', headers=headers)
        assert response.status_code == 200, response.text
        return {'summary_text': 'A result based on the old revision.'}
    monkeypatch.setattr(processors, 'extract_minutes', restore_while_extracting)
    response = api.post(f'/api/projects/{pid}/minutes/generate', headers=headers)
    assert response.status_code == 409, response.text
    with connection() as conn:
        assert not conn.execute('SELECT 1 FROM minutes WHERE project_id=%s', (pid,)).fetchone()


def test_migration_preserves_legacy_open_status_and_adds_blank_defaults(api):
    import os
    import psycopg
    migration = Path(__file__).resolve().parents[1]/'migrations/014_meeting_workflow.sql'
    with psycopg.connect(os.environ['TEST_DATABASE_URL']) as conn:
        # Temporary tables exercise the actual additive migration without touching fixture data.
        conn.execute('CREATE TEMP TABLE minutes (minutes_id INTEGER PRIMARY KEY)')
        conn.execute("CREATE TEMP TABLE action_item (item_description TEXT,action_item_status_code VARCHAR(20) NOT NULL DEFAULT 'OPEN')")
        conn.execute('INSERT INTO minutes VALUES (1)')
        conn.execute("INSERT INTO action_item(item_description) VALUES ('Legacy task')")
        conn.execute(migration.read_text(encoding='utf-8'))
        row = conn.execute('SELECT meeting_time,participants,notes_text FROM minutes').fetchone()
        assert row == (None, [], '')
        assert conn.execute('SELECT action_item_status_code,item_title FROM action_item').fetchone() == ('OPEN', None)
        conn.execute("INSERT INTO action_item(item_description) VALUES ('Unconfirmed task')")
        assert conn.execute("SELECT action_item_status_code FROM action_item WHERE item_description='Unconfirmed task'").fetchone() == (None,)
