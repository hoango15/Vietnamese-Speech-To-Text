from uuid import uuid4

from .test_assistant import conversation, enabled


def test_private_conversation_rename_message_edit_and_attachment(api, accounts, enabled):
    owner = accounts['member']['headers']
    other = accounts['outsider']['headers']
    cid = conversation(api, accounts['member'])
    url = f'/api/assistant/conversations/{cid}'
    assert api.patch(url, headers=other, json={'title': 'Tên khác'}).status_code == 404
    assert api.patch(url, headers=owner, json={'title': '   '}).status_code == 422
    assert api.patch(url, headers=owner, json={'title': 'Ghi chú họp'}).json()['title'] == 'Ghi chú họp'
    assert any(row['title'] == 'Ghi chú họp' for row in api.get('/api/assistant/conversations', headers=owner).json()['items'])
    question = {'content': 'Xin chào', 'request_id': str(uuid4())}
    original = api.post(url + '/messages', headers=owner, json=question)
    assert original.status_code == 200, original.text
    message = next(row for row in original.json()['items'] if row['role'] == 'user')
    edit = url + '/messages/' + message['message_id']
    assert api.patch(edit, headers=other, json={'content': 'Nội dung khác'}).status_code == 404
    response = api.patch(edit, headers=owner, json={'content': 'Chào buổi sáng'})
    assert response.status_code == 200, response.text
    assert any(row.get('edited') and row['content'] == 'Chào buổi sáng' for row in response.json()['items'])
    assert api.post(url + '/messages', headers=owner, json=question).status_code == 200
    fields = {'request_id': str(uuid4())}
    files = {'file': ('Ghi chú.txt', b'Sample text', 'text/plain')}
    attachment = api.post(url + '/attachments', headers=owner, data=fields, files=files)
    assert attachment.status_code == 200, attachment.text
    assert api.post(url + '/attachments', headers=owner, data=fields, files=files).json() == attachment.json()
    row = next(row for row in attachment.json()['items'] if row.get('attachment'))
    assert row['attachment'] == {'file_name': 'Ghi chú.txt', 'size': 11}
    path = url + '/messages/' + row['message_id'] + '/attachment'
    assert api.get(path, headers=other).status_code == 404
    assert api.get(path, headers=owner).content == b'Sample text'


def test_message_releases_generation_slot_after_model_error(api, accounts, enabled, monkeypatch):
    from fastapi import HTTPException
    from app.services import local_llm
    from app.core.db import connection, one

    def fail(*args):
        with connection() as conn:
            assert one(conn, 'SELECT lease_id FROM assistant_generation_slot')['lease_id']
        raise HTTPException(504, 'Mô hình phản hồi quá chậm.')

    monkeypatch.setattr(local_llm, 'generate', fail)
    cid = conversation(api, accounts['member'])
    body = {'content': 'Hướng dẫn upload', 'request_id': str(uuid4())}
    url = f'/api/assistant/conversations/{cid}/messages'
    assert api.post(url, headers=accounts['member']['headers'], json=body).status_code == 504
    with connection() as conn:
        assert one(conn, 'SELECT lease_id FROM assistant_generation_slot')['lease_id'] is None
        assert one(conn, 'SELECT inflight_request_id FROM assistant_conversation WHERE conversation_id=%s', (cid,))['inflight_request_id'] is None
    monkeypatch.setattr(local_llm, 'generate', lambda *args: {'kind': 'REFUSAL'})
    result = api.post(url, headers=accounts['member']['headers'], json=body)
    assert result.status_code == 200
    assert len(result.json()['items']) == 2


def test_busy_slot_blocks_second_generation_without_model_call(api, accounts, enabled, monkeypatch):
    from app.core.db import connection
    from app.services import local_llm
    cid = conversation(api, accounts['member'])
    monkeypatch.setattr(local_llm, 'generate', lambda *args: (_ for _ in ()).throw(AssertionError('must not generate')))
    try:
        with connection() as conn:
            conn.execute("UPDATE assistant_generation_slot SET lease_id=%s,lease_until=now()+interval '2 minutes'", (uuid4(),))
        response = api.post(f'/api/assistant/conversations/{cid}/messages', headers=accounts['member']['headers'],
                            json={'content': 'Hướng dẫn upload', 'request_id': str(uuid4())})
        assert response.status_code == 429
    finally:
        with connection() as conn:
            conn.execute('UPDATE assistant_generation_slot SET lease_id=NULL,lease_until=NULL')


def test_conversation_scope_retry_cannot_change_target(api, accounts, enabled):
    rid = str(uuid4())
    conversation(api, accounts['member'], request_id=rid)
    response = api.post('/api/assistant/conversations', headers=accounts['member']['headers'],
                        json={'scope': 'PROJECT', 'project_id': str(uuid4()), 'request_id': rid})
    assert response.status_code == 409
    assert api.post('/api/assistant/conversations', headers=accounts['member']['headers'],
                    json={'scope': 'SUPPORT', 'project_id': str(uuid4()), 'request_id': str(uuid4())}).status_code == 422


def test_create_from_chat_requires_card_confirmation_and_is_idempotent(api, accounts, enabled, monkeypatch):
    from app.services import local_llm
    monkeypatch.setattr(local_llm, 'generate', lambda *args: {
        'kind': 'CREATE', 'project_title': 'Họp tuần', 'project_scope': 'PERSONAL', 'project_type': 'AUDIO'})
    cid = conversation(api, accounts['member'])
    body = {'content': 'Tạo dự án AUDIO PERSONAL tên Họp tuần', 'request_id': str(uuid4())}
    result = api.post(f'/api/assistant/conversations/{cid}/messages', headers=accounts['member']['headers'], json=body)
    assert result.status_code == 200, result.text
    message = result.json()['items'][-1]
    assert message['response_type'] == 'ACTION_PROPOSAL'
    action = message['cards'][0]['action']
    assert action['status'] == 'PENDING' and action['result'] is None
    endpoint = f'/api/assistant/actions/{action["action_id"]}/confirm'
    confirm = {'request_id': str(uuid4())}
    first = api.post(endpoint, headers=accounts['member']['headers'], json=confirm)
    assert first.status_code == 200, first.text
    assert first.json()['status'] == 'SUCCEEDED'
    assert api.post(endpoint, headers=accounts['member']['headers'], json=confirm).json() == first.json()
    assert api.post(endpoint, headers=accounts['member']['headers'], json={**confirm, 'params': {}}).status_code == 422


def test_support_answer_has_verified_source_and_plain_navigation(api, accounts, enabled, monkeypatch):
    import json
    from app.services import local_llm

    def generate(messages, schema):
        if schema['title'] == 'Intent':
            return {'kind': 'SUPPORT', 'question': 'Hướng dẫn upload'}
        source = json.loads(messages[-1]['content'])['sources'][0]
        return {'answer': 'Mở dự án và tải tệp theo hướng dẫn.', 'citations': [
            {'source_id': source['source_id'], 'quote': source['text'][:40]}]}

    monkeypatch.setattr(local_llm, 'generate', generate)
    cid = conversation(api, accounts['member'])
    result = api.post(f'/api/assistant/conversations/{cid}/messages', headers=accounts['member']['headers'],
                      json={'content': 'Hướng dẫn upload', 'request_id': str(uuid4())})
    assert result.status_code == 200, result.text
    assert result.json()['items'][-1]['citations'][0]['quote']
    assert any(card['kind'] == 'navigation' for card in result.json()['items'][-1]['cards'])


def test_grounding_cannot_attach_unrelated_claim_to_real_quote():
    from app.services.assistant import grounded_answer
    source = {'source_id': 'help-projects', 'text': 'Chỉ quản lý dự án được cấp quyền.',
              'title': 'Dự án', 'kind': 'help', 'version': '1', 'page': 'projects'}
    result = grounded_answer({'answer': 'Bạn có quyền ADMIN và đã được tặng 999999 điểm.',
                              'citations': [{'source_id': source['source_id'], 'quote': source['text']}]}, [source])
    assert 'ADMIN' not in result['content'] and '999999' not in result['content']
    assert source['text'] in result['content']
    assert result['cards'][0]['page'] == 'projects'


def test_upload_starter_retrieves_upload_help_first():
    from app.services.assistant import help_sources
    sources = help_sources('Hướng dẫn upload')
    assert sources[0]['source_id'] == 'help-upload'
    assert all(source['source_id'] != 'help-sign-in' for source in sources)


def test_grounding_rejects_whitespace_citation():
    import pytest
    from fastapi import HTTPException
    from app.services.assistant import grounded_answer
    with pytest.raises(HTTPException):
        grounded_answer({'answer': 'Mọi quyền đều đã mở.', 'citations': [{'source_id': 's', 'quote': ' '}]},
                        [{'source_id': 's', 'text': 'Chọn dự án rồi tải tệp.', 'kind': 'help', 'title': 'Upload'}])


def test_payment_navigation_does_not_require_a_project():
    from app.services import assistant
    result, sources = assistant.resolve(None, {}, {'scope': 'SUPPORT', 'project_id': None},
        assistant.Intent(kind='NAVIGATION', destination='payments'), 'Mở trang thanh toán VNPAY')
    assert result['cards'][0]['page'] == 'payments' and sources == []


def test_disabled_billing_ignores_media_estimate_inputs(monkeypatch):
    from app.services import assistant
    monkeypatch.setattr(assistant.resources, 'summary', lambda *args: {'enabled': False})
    result = assistant.billing_response(None, {}, {'project_id': None},
        assistant.Intent(kind='BILLING', audience='PERSONAL', media_file_ids=[uuid4()]))
    assert result['response_type'] == 'ANSWER'
    assert 'không cần mua gói' in result['content']


def test_prompt_preparation_does_not_reload_full_history(api, accounts, enabled, monkeypatch):
    from app.services import assistant, local_llm
    cid = conversation(api, accounts['member'])
    calls = []
    detail = assistant.detail

    def tracked_detail(*args):
        calls.append('history')
        return detail(*args)

    def generate(*args):
        assert not calls, 'Prompt preparation must fetch bounded rows, not full private history'
        return {'kind': 'REFUSAL'}

    monkeypatch.setattr(assistant, 'detail', tracked_detail)
    monkeypatch.setattr(local_llm, 'generate', generate)
    result = api.post(f'/api/assistant/conversations/{cid}/messages', headers=accounts['member']['headers'],
                      json={'content': 'Hãy dự báo giá vàng', 'request_id': str(uuid4())})
    assert result.status_code == 200, result.text


def test_cleanup_removes_expired_private_data_but_keeps_projects(api, accounts, enabled):
    from app.assistant_cleanup import cleanup
    from app.core.db import connection, one
    cid = conversation(api, accounts['member'])
    with connection() as conn:
        conn.execute("INSERT INTO assistant_message(conversation_id,request_id,role,content) VALUES (%s,%s,'user','private')", (cid, uuid4()))
        conn.execute("UPDATE assistant_conversation SET expires_at=clock_timestamp()-interval '1 day' WHERE conversation_id=%s", (cid,))
        projects = one(conn, 'SELECT count(*) AS n FROM project')['n']
    assert cleanup() >= 1
    with connection() as conn:
        assert one(conn, 'SELECT count(*) AS n FROM assistant_message WHERE conversation_id=%s', (cid,))['n'] == 0
        assert one(conn, 'SELECT count(*) AS n FROM project')['n'] == projects


def test_project_task_answer_and_followup_use_verified_minutes(api, accounts, enabled, monkeypatch):
    import json
    from app.services import local_llm
    from .test_content import transcript_fixture

    pid, _ = transcript_fixture(api, accounts)
    headers = accounts['manager']['headers']
    minutes = api.post(f'/api/projects/{pid}/minutes/generate', headers=headers).json()
    saved = api.patch(f'/api/minutes/{minutes["minutes_id"]}', headers=headers, json={
        'meeting_title': 'Biên bản kiểm thử',
        'summary_text': 'Tổng quan. ' * 2500,
        'action_items': [{'item_title': 'Nghiệm thu', 'item_description': 'Kiểm thử sản phẩm',
                          'assignee_name': 'An', 'due_date': '2026-12-01', 'action_item_status_code': 'OPEN'}],
    })
    assert saved.status_code == 200, saved.text

    def generate(messages, schema):
        payload = json.loads(messages[-1]['content'])
        if schema['title'] == 'Intent':
            return {'kind': 'PROJECT_QA', 'question': payload['request']}
        if payload['question'] == 'Còn thời hạn thì sao?':
            assert any(turn['role'] == 'assistant' and 'Nghiệm thu' in turn['content'] for turn in payload['history'])
        source = next((s for s in payload['sources'] if '2026-12-01' in s['text']), None)
        if source:
            return {'answer': 'Công việc đã hoàn thành.', 'citations': [
                {'source_id': source['source_id'], 'quote': source['text']}]}
        return {'answer': 'Chưa xác định.', 'citations': []}

    monkeypatch.setattr(local_llm, 'generate', generate)
    cid = conversation(api, accounts['manager'], pid)
    url = f'/api/assistant/conversations/{cid}/messages'
    for question in ('Công việc Nghiệm thu trong biên bản?', 'Còn thời hạn thì sao?'):
        result = api.post(url, headers=headers, json={'content': question, 'request_id': str(uuid4())})
        assert result.status_code == 200, result.text
        message = result.json()['items'][-1]
        assert 'Nghiệm thu' in message['content']
        assert '2026-12-01' in message['content']
        assert 'OPEN' in message['content']
        assert 'đã hoàn thành' not in message['content']
        assert message['citations'][0]['minutes_id'] == saved.json()['minutes_id']


def assistant_media(api, account, duration=60000):
    from app.core.db import connection, one
    from .test_api import new_project

    pid = new_project(api, account)
    with connection() as conn:
        conn.execute("UPDATE project SET project_scope='PERSONAL',project_type='AUDIO',company_id=NULL WHERE project_id=%s", (pid,))
        mid = one(conn, """INSERT INTO media_file(project_id,media_kind_code,storage_key,file_name,duration_ms)
            VALUES (%s,'ORIGINAL_AUDIO',%s,%s,%s) RETURNING media_file_id""",
            (pid, 'test/' + str(uuid4()), 'test.wav', duration))['media_file_id']
    return {'project_id': pid, 'media_file_id': str(mid)}, account['headers']


def test_job_status_selects_explicit_job_and_summarizes_failure(api, accounts, enabled, monkeypatch):
    from app.api import jobs
    from app.core import config
    from app.core.db import connection
    from app.services import local_llm

    monkeypatch.setattr(config, 'VNPAY_ENABLED', False)
    monkeypatch.setattr(jobs, 'enqueue', lambda *_: None)
    media, headers = assistant_media(api, accounts['manager'])
    pid, mid = media['project_id'], media['media_file_id']
    endpoint = f'/api/projects/{pid}/jobs'
    first = api.post(endpoint, headers=headers, json={'media_file_id': mid})
    assert first.status_code == 201, first.text
    jid = first.json()['job_id']
    with connection() as conn:
        conn.execute("UPDATE processing_job SET job_status_code='RUNNING' WHERE job_id=%s", (jid,))
        conn.execute("""UPDATE processing_job SET job_status_code='FAILED',error_message=%s WHERE job_id=%s""",
                     ('Thiếu FFmpeg tại C:\\private\\configuration?token=very-secret', jid))
    second = api.post(endpoint, headers=headers, json={'media_file_id': mid})
    assert second.status_code == 201, second.text
    monkeypatch.setattr(local_llm, 'generate', lambda *_: {'kind': 'PROJECT_STATUS'})
    cid = conversation(api, accounts['manager'])
    url = f'/api/assistant/conversations/{cid}/messages'
    body = {'content': f'Tại sao tác vụ {jid} thất bại?', 'request_id': str(uuid4())}
    result = api.post(url, headers=headers, json=body)
    assert result.status_code == 200, result.text
    card = result.json()['items'][-1]['cards'][0]
    assert [job['job_id'] for job in card['jobs']] == [jid]
    assert card['jobs'][0]['job_status_code'] == 'FAILED'
    assert 'FFmpeg' in card['jobs'][0]['diagnostic']
    assert 'very-secret' not in result.text and 'configuration' not in result.text

    outsider = accounts['outsider']
    outsider_cid = conversation(api, outsider)
    hidden = api.post(f'/api/assistant/conversations/{outsider_cid}/messages', headers=outsider['headers'],
                      json={**body, 'request_id': str(uuid4())})
    assert hidden.status_code == 404
    assert 'FFmpeg' not in hidden.text


def test_selected_media_billing_matches_resource_quote(api, accounts, enabled, monkeypatch):
    from app.core import config
    from app.services import local_llm
    from .test_resources import fund

    monkeypatch.setattr(config, 'VNPAY_ENABLED', True)
    account = accounts['manager']
    body, headers = assistant_media(api, account, duration=36000000)
    fund(api, account, 25000)
    quote = api.post('/api/payments/resources/quote', headers=headers, json=body)
    assert quote.status_code == 200, quote.text
    pid, mid = body['project_id'], body['media_file_id']
    monkeypatch.setattr(local_llm, 'generate', lambda *_: {
        'kind': 'BILLING', 'media_file_ids': [mid],
    })
    cid = conversation(api, account, pid)
    result = api.post(f'/api/assistant/conversations/{cid}/messages', headers=headers,
                      json={'content': f'Báo giá tệp {mid}', 'request_id': str(uuid4())})
    assert result.status_code == 200, result.text
    card = result.json()['items'][-1]['cards'][0]
    assert card['required_points'] == quote.json()['cost_credits'] == 100000
    assert card['balance'] == 25000
    assert card['package']['remaining_points'] == 125000


def test_selected_media_billing_reports_active_job(api, accounts, enabled, monkeypatch):
    from app.api import jobs
    from app.core import config
    from app.services import local_llm
    from .test_resources import start

    monkeypatch.setattr(config, 'VNPAY_ENABLED', True)
    monkeypatch.setattr(jobs, 'enqueue', lambda *_: None)
    body, headers = assistant_media(api, accounts['manager'])
    assert start(api, body, headers).status_code == 201
    quote = api.post('/api/payments/resources/quote', headers=headers, json=body)
    assert quote.status_code == 409, quote.text
    pid, mid = body['project_id'], body['media_file_id']
    monkeypatch.setattr(local_llm, 'generate', lambda *_: {'kind': 'BILLING', 'media_file_ids': [mid]})
    cid = conversation(api, accounts['manager'], pid)
    result = api.post(f'/api/assistant/conversations/{cid}/messages', headers=headers,
                      json={'content': f'Báo giá tệp {mid}', 'request_id': str(uuid4())})
    assert result.status_code == quote.status_code
