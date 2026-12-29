import importlib.util
from concurrent.futures import ThreadPoolExecutor
from threading import Event
from uuid import UUID, uuid4

import pytest
from fastapi import HTTPException

from app.core.db import connection, one


@pytest.fixture
def actions():
    assert importlib.util.find_spec('app.services.assistant_actions'), 'Assistant action service is missing'
    from app.services import assistant_actions
    return assistant_actions


def make_conversation(conn, actor):
    return one(conn, """
        INSERT INTO assistant_conversation(organization_id,user_id,scope,title,expires_at)
        VALUES (%s,%s,'SUPPORT','Actions',now()+interval '30 days') RETURNING *
    """, (actor['organization_id'], actor['user_id']))


def get_actor(conn, account):
    return one(conn, 'SELECT * FROM app_user WHERE user_id=%s', (account['user_id'],))


def test_create_action_confirmed_once_by_two_concurrent_requests(actions, independent_accounts):
    account = independent_accounts['member']
    title = f'Assistant action {uuid4()}'
    with connection() as conn:
        actor = get_actor(conn, account)
        conversation = make_conversation(conn, actor)
        proposal = actions.create_proposal(conn, actor, conversation, 'create_project', {
            'project_title': title, 'project_scope': 'PERSONAL', 'project_type': 'AUDIO',
        })
        assert proposal['status'] == 'PENDING'
        assert one(conn, 'SELECT count(*) AS n FROM project WHERE project_title=%s', (title,))['n'] == 0

    def confirm():
        with connection() as conn:
            return actions.confirm_action(conn, actor, proposal['action_id'], uuid4())

    with ThreadPoolExecutor(max_workers=2) as pool:
        results = list(pool.map(lambda _: confirm(), range(2)))

    assert results[0]['status'] == results[1]['status'] == 'SUCCEEDED'
    pid = results[0]['result']['project_id']
    assert results[1]['result']['project_id'] == pid
    with connection() as conn:
        assert actions.get_action(conn, actor, proposal['action_id'])['result']['project_id'] == pid
        assert one(conn, 'SELECT count(*) AS n FROM project WHERE project_title=%s', (title,))['n'] == 1
        assert one(conn, """
            SELECT count(*) AS n FROM audit_log WHERE action_name='CREATE' AND entity_id=%s
        """, (pid,))['n'] == 1


def test_metadata_conflict_leaves_current_value_and_records_rejection(actions, api, independent_accounts):
    account = independent_accounts['member']
    created = api.post('/api/projects', headers=account['headers'], json={'project_title': 'Before'})
    assert created.status_code == 201
    pid = created.json()['project_id']
    with connection() as conn:
        actor = get_actor(conn, account)
        conversation = make_conversation(conn, actor)
        proposal = actions.create_proposal(conn, actor, conversation, 'update_project_metadata', {
            'project_id': pid, 'project_title': 'Proposed',
        })
        assert proposal['before'] == {'project_title': 'Before'}

    changed = api.patch(f'/api/projects/{pid}', headers=account['headers'], json={'project_title': 'Changed'})
    assert changed.status_code == 200
    with connection() as conn:
        result = actions.confirm_action(conn, actor, proposal['action_id'], uuid4())
        assert result['status'] == 'REJECTED'
        assert result['result']['status_code'] == 409
    with connection() as conn:
        assert actions.get_action(conn, actor, proposal['action_id'])['status'] == 'REJECTED'
        assert one(conn, 'SELECT project_title FROM project WHERE project_id=%s', (pid,))['project_title'] == 'Changed'


def test_private_action_cancel_and_expiry(actions, independent_accounts):
    with connection() as conn:
        actor = get_actor(conn, independent_accounts['member'])
        outsider = get_actor(conn, independent_accounts['outsider'])
        conversation = make_conversation(conn, actor)
        args = (conn, actor, conversation, 'create_project', {
            'project_title': 'Canceled action', 'project_scope': 'PERSONAL', 'project_type': 'AUDIO',
        })
        proposal = actions.create_proposal(*args)
        with pytest.raises(HTTPException) as denial:
            actions.get_action(conn, outsider, proposal['action_id'])
        assert denial.value.status_code == 404
        assert actions.cancel_action(conn, actor, proposal['action_id'])['status'] == 'CANCELED'
        assert actions.confirm_action(conn, actor, proposal['action_id'], uuid4())['status'] == 'CANCELED'

        expiring = actions.create_proposal(*args)
        conn.execute("UPDATE assistant_action SET expires_at=now() WHERE action_id=%s", (expiring['action_id'],))
        assert actions.confirm_action(conn, actor, expiring['action_id'], uuid4())['status'] == 'EXPIRED'


def test_delete_and_restore_keep_real_project_and_business_audit(actions, api, independent_accounts):
    account = independent_accounts['member']
    response = api.post('/api/projects', headers=account['headers'], json={'project_title': 'Recoverable'})
    assert response.status_code == 201
    pid = response.json()['project_id']
    with connection() as conn:
        actor = get_actor(conn, account)
        conversation = make_conversation(conn, actor)
        deletion = actions.create_proposal(conn, actor, conversation, 'soft_delete_project', {'project_id': pid})
        assert actions.confirm_action(conn, actor, deletion['action_id'], uuid4())['status'] == 'SUCCEEDED'
    assert api.get(f'/api/projects/{pid}', headers=account['headers']).status_code == 404
    with connection() as conn:
        assert actions.get_action(conn, actor, deletion['action_id'])['status'] == 'SUCCEEDED'
        restoration = actions.create_proposal(conn, actor, conversation, 'restore_project', {'project_id': pid})
        assert actions.confirm_action(conn, actor, restoration['action_id'], uuid4())['status'] == 'SUCCEEDED'
        assert one(conn, 'SELECT deleted_at FROM project WHERE project_id=%s', (UUID(pid),))['deleted_at'] is None
        audit = one(conn, """
            SELECT count(*) AS n FROM audit_log WHERE entity_id=%s AND action_name IN ('DELETE','RESTORE')
        """, (pid,))
        assert audit['n'] == 2


def test_confirmation_checks_deadline_even_in_an_older_transaction(actions, independent_accounts):
    with connection() as conn:
        actor = get_actor(conn, independent_accounts['member'])
        conversation = make_conversation(conn, actor)
        proposal = actions.create_proposal(conn, actor, conversation, 'create_project', {
            'project_title': 'Expired before confirmation', 'project_scope': 'PERSONAL', 'project_type': 'AUDIO',
        })
        conn.execute("""
            UPDATE assistant_action SET expires_at=clock_timestamp() WHERE action_id=%s
        """, (proposal['action_id'],))

        assert actions.confirm_action(conn, actor, proposal['action_id'], uuid4())['status'] == 'EXPIRED'


def test_confirmation_rechecks_session_after_waiting_for_conversation(actions, api, independent_accounts, monkeypatch):
    from app.core.security import current_user

    account = independent_accounts['member']
    actor = current_user(account['headers']['Authorization'])
    title = f'Revoked approval {uuid4()}'
    with connection() as conn:
        conversation = make_conversation(conn, actor)
        proposal = actions.create_proposal(conn, actor, conversation, 'create_project', {
            'project_title': title, 'project_scope': 'PERSONAL', 'project_type': 'AUDIO',
        })

    reached_conversation = Event()
    read_conversation = actions._conversation

    def observe_conversation(*args, **kwargs):
        reached_conversation.set()
        return read_conversation(*args, **kwargs)

    monkeypatch.setattr(actions, '_conversation', observe_conversation)

    def confirm():
        with connection() as conn:
            return actions.confirm_action(conn, actor, proposal['action_id'], uuid4())

    with ThreadPoolExecutor(max_workers=1) as pool:
        with connection() as conn:
            conn.execute('SELECT 1 FROM assistant_conversation WHERE conversation_id=%s FOR UPDATE',
                         (conversation['conversation_id'],))
            confirmation = pool.submit(confirm)
            assert reached_conversation.wait(5)
            logout = api.post('/api/auth/logout', headers=account['headers'])
            assert logout.status_code == 200
        with pytest.raises(HTTPException) as denial:
            confirmation.result(timeout=5)

    assert denial.value.status_code == 401
    with connection() as conn:
        assert not one(conn, 'SELECT 1 FROM project WHERE project_title=%s', (title,))


def test_confirmation_rechecks_deadline_after_waiting_for_project(actions, api, independent_accounts, monkeypatch):
    account = independent_accounts['member']
    created = api.post('/api/projects', headers=account['headers'], json={'project_title': 'Before deadline'})
    assert created.status_code == 201
    pid = created.json()['project_id']
    with connection() as conn:
        actor = get_actor(conn, account)
        conversation = make_conversation(conn, actor)
        proposal = actions.create_proposal(conn, actor, conversation, 'update_project_metadata', {
            'project_id': pid, 'project_title': 'After deadline',
        })
        expiry = one(conn, """
            UPDATE assistant_action SET expires_at=clock_timestamp()+interval '4 seconds'
            WHERE action_id=%s RETURNING expires_at
        """, (proposal['action_id'],))['expires_at']

    reached_project = Event()
    lock_project = actions.lock_project

    def observe_project(*args, **kwargs):
        reached_project.set()
        return lock_project(*args, **kwargs)

    monkeypatch.setattr(actions, 'lock_project', observe_project)

    def confirm():
        with connection() as conn:
            return actions.confirm_action(conn, actor, proposal['action_id'], uuid4())

    with ThreadPoolExecutor(max_workers=1) as pool:
        with connection() as conn:
            lock_project(conn, pid)
            confirmation = pool.submit(confirm)
            assert reached_project.wait(5)
            conn.execute('SELECT pg_sleep(GREATEST(0, EXTRACT(EPOCH FROM (%s-clock_timestamp()))))', (expiry,))
        assert confirmation.result(timeout=5)['status'] == 'EXPIRED'

    with connection() as conn:
        assert one(conn, 'SELECT project_title FROM project WHERE project_id=%s', (pid,))['project_title'] == 'Before deadline'
