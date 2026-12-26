from concurrent.futures import ThreadPoolExecutor
from threading import Event
from uuid import uuid4

import pytest
from fastapi import HTTPException

from app.core.db import connection, one
from .test_api import new_project


def insert_log(conn, actor, action, entity='user', entity_id=None, company_id=None):
    return conn.execute('''INSERT INTO audit_log(user_id,action_name,entity_name,entity_id,company_id)
        VALUES (%s,%s,%s,%s,%s) RETURNING audit_log_id''',
        (actor['user_id'], action, entity, str(entity_id or actor['user_id']), company_id)).fetchone()['audit_log_id']


def test_activity_pagination_counts_all_rows_and_breaks_timestamp_ties(api, accounts):
    actor = accounts['member']
    marker = 'PAGE_' + uuid4().hex
    with connection() as conn:
        ids = [insert_log(conn, actor, marker) for _ in range(105)]
    first = api.get('/api/audit-logs', headers=actor['headers'], params={'q': marker, 'page_size': 7}).json()
    second = api.get('/api/audit-logs', headers=actor['headers'], params={'q': marker, 'page_size': 7, 'page': 2}).json()
    last = api.get('/api/audit-logs', headers=actor['headers'], params={'q': marker, 'page_size': 7, 'page': 15}).json()
    assert first['total'] == second['total'] == last['total'] == 105
    assert first['deletable_total'] == 105
    assert [r['audit_log_id'] for r in first['items']] == ids[-1:-8:-1]
    assert [r['audit_log_id'] for r in second['items']] == ids[-8:-15:-1]
    assert [r['audit_log_id'] for r in last['items']] == ids[6::-1]
    assert all(r['can_delete'] for r in first['items'])
    assert api.get('/api/audit-logs', headers=actor['headers'], params={'q': marker, 'page': 99}).json()['items'] == []


@pytest.mark.parametrize('path', ['/api/audit-logs', '/api/admin/audit'])
def test_activity_filters_and_admin_metadata_share_contract(api, accounts, path):
    actor = accounts['admin']
    marker = uuid4().hex
    with connection() as conn:
        wanted = insert_log(conn, accounts['member'], 'KEEP', 'user', marker)
        insert_log(conn, accounts['member'], 'DROP', 'user', marker)
        insert_log(conn, accounts['member'], 'KEEP', 'company', marker)
        insert_log(conn, accounts['member'], 'KEEP', 'user', uuid4())
    response = api.get(path, headers=actor['headers'], params={'q': marker, 'entity': 'user', 'action': 'KEEP'})
    assert response.status_code == 200, response.text
    assert response.json()['total'] == response.json()['deletable_total'] == 1
    assert [(r['audit_log_id'], r['can_delete']) for r in response.json()['items']] == [(wanted, True)]


def test_project_collaborator_visibility_never_grants_deletion(api, accounts):
    owner, actor = accounts['manager'], accounts['member']
    project_id = new_project(api, owner)
    assert api.post(f'/api/projects/{project_id}/members', headers=owner['headers'],
                    json={'email': actor['email'], 'permission': 'EDITOR'}).status_code == 201
    marker = 'COLLAB_' + uuid4().hex
    with connection() as conn:
        other_id = insert_log(conn, owner, marker, 'project', project_id, owner['company_id'])
        own_id = insert_log(conn, actor, marker, 'project', project_id, owner['company_id'])
    listing = api.get('/api/audit-logs', headers=actor['headers'], params={'q': marker}).json()
    assert listing['total'] == 1 and listing['deletable_total'] == 1
    assert {r['audit_log_id']: r['can_delete'] for r in listing['items']} == {own_id: True}
    for account, expected in ((actor, {own_id}), (owner, {own_id, other_id}), (accounts['admin'], {own_id, other_id})):
        rows = api.get(f'/api/projects/{project_id}/activities', headers=account['headers']).json()['items']
        assert {r['audit_log_id'] for r in rows if r['action_name'] == marker} == expected
    assert api.delete(f'/api/audit-logs/{other_id}', headers=actor['headers']).status_code == 404
    assert api.delete(f'/api/audit-logs/{own_id}', headers=actor['headers']).status_code == 200
    assert api.delete(f'/api/audit-logs/{own_id}', headers=actor['headers']).status_code == 404
    assert api.get('/api/audit-logs', headers=actor['headers'], params={'q': marker}).json()['total'] == 0


def test_clear_activity_deletes_all_matching_pages_and_keeps_collaborator_rows(api, accounts):
    owner, actor = accounts['manager'], accounts['member']
    project_id = new_project(api, owner)
    assert api.post(f'/api/projects/{project_id}/members', headers=owner['headers'],
                    json={'email': actor['email'], 'permission': 'VIEWER'}).status_code == 201
    marker = uuid4().hex
    with connection() as conn:
        for _ in range(25):
            insert_log(conn, actor, 'REMOVE', 'project', project_id, owner['company_id'])
        insert_log(conn, owner, 'REMOVE', 'project', project_id, owner['company_id'])
        keep = insert_log(conn, actor, 'KEEP', 'user', marker)
    response = api.delete('/api/audit-logs', headers=actor['headers'], params={'q': project_id, 'entity': 'project', 'action': 'REMOVE'})
    assert response.status_code == 200, response.text
    assert response.json() == {'ok': True, 'deleted': 25}
    remaining = api.get('/api/audit-logs', headers=actor['headers'], params={'q': project_id, 'action': 'REMOVE'}).json()
    assert remaining['total'] == 0 and remaining['deletable_total'] == 0
    assert api.delete('/api/audit-logs', headers=actor['headers'], params={'q': project_id, 'action': 'REMOVE'}).json() == {'ok': True, 'deleted': 0}
    with connection() as conn:
        assert one(conn, 'SELECT 1 FROM audit_log WHERE audit_log_id=%s', (keep,))


def test_company_deletion_follows_actual_ownership_and_not_role_or_membership(api, accounts):
    owner, pretender = accounts['manager'], accounts['outsider']
    marker = 'COMPANY_' + uuid4().hex
    with connection() as conn:
        conn.execute("UPDATE app_user SET user_role_code='COMPANY_OWNER' WHERE user_id=%s", (pretender['user_id'],))
        company_log = insert_log(conn, accounts['member'], marker, company_id=owner['company_id'])
        foreign_company = insert_log(conn, accounts['other_manager'], marker, company_id=accounts['other_manager']['company_id'])
        private_log = insert_log(conn, accounts['member'], marker)
        own_log = insert_log(conn, owner, marker)
    assert api.delete(f'/api/audit-logs/{company_log}', headers=pretender['headers']).status_code == 404
    assert api.delete(f'/api/audit-logs/{foreign_company}', headers=owner['headers']).status_code == 404
    assert api.delete(f'/api/audit-logs/{private_log}', headers=owner['headers']).status_code == 404
    listing = api.get('/api/audit-logs', headers=owner['headers'], params={'q': marker}).json()
    assert listing['deletable_total'] == 0 and listing['items'] == []
    assert api.delete('/api/audit-logs', headers=owner['headers'], params={'q': marker}).json() == {'ok': True, 'deleted': 0}
    with connection() as conn:
        assert one(conn, 'SELECT 1 FROM audit_log WHERE audit_log_id=%s', (private_log,))


def test_admin_deletion_excludes_foreign_tenant_and_null_user_logs(api, accounts):
    import psycopg
    from app.core import config
    marker = 'TENANT_' + uuid4().hex
    foreign_org, foreign_user = uuid4(), uuid4()
    with psycopg.connect(config.MIGRATION_DATABASE_URL) as conn:
        conn.execute('INSERT INTO organization(organization_id,organization_name) VALUES (%s,%s)', (foreign_org, marker))
        conn.execute('''INSERT INTO app_user(user_id,organization_id,email,full_name,password_hash,user_role_code)
            VALUES (%s,%s,%s,%s,'unused','MEMBER')''', (foreign_user, foreign_org, marker + '@example.com', marker))
        foreign_id = conn.execute('''INSERT INTO audit_log(user_id,action_name,entity_name,entity_id)
            VALUES (%s,%s,'user',%s) RETURNING audit_log_id''', (foreign_user, marker, str(foreign_user))).fetchone()[0]
        null_id = conn.execute('''INSERT INTO audit_log(action_name,entity_name,entity_id)
            VALUES (%s,'user','orphan') RETURNING audit_log_id''', (marker,)).fetchone()[0]
    with connection() as conn:
        local_id = insert_log(conn, accounts['member'], marker)
    headers = accounts['admin']['headers']
    for log_id in (foreign_id, null_id):
        assert api.delete(f'/api/audit-logs/{log_id}', headers=headers).status_code == 404
    assert api.delete('/api/audit-logs', headers=headers, params={'q': marker}).json() == {'ok': True, 'deleted': 1}
    with psycopg.connect(config.MIGRATION_DATABASE_URL) as conn:
        assert conn.execute('SELECT audit_log_id FROM audit_log WHERE audit_log_id=ANY(%s) ORDER BY audit_log_id', ([foreign_id, null_id, local_id],)).fetchall() == [(foreign_id,), (null_id,)]


@pytest.mark.parametrize('mutation', ['demote', 'disable', 'transfer'])
def test_activity_delete_waits_for_management_change_and_rechecks_actor(api, accounts, mutation):
    from app import projects
    owner = accounts['manager']
    actor = accounts['admin'] if mutation != 'transfer' else owner
    with connection() as conn:
        authenticated = one(conn, 'SELECT * FROM app_user WHERE user_id=%s', (actor['user_id'],))
        log_id = insert_log(conn, accounts['member'], 'RACE_DELETE', company_id=owner['company_id'])
    started, done = Event(), Event()

    def delete():
        started.set()
        try:
            return projects.delete_audit_log(log_id, user=authenticated)
        except HTTPException as error:
            return error
        finally:
            done.set()

    with ThreadPoolExecutor(max_workers=1) as pool:
        with connection() as conn:
            conn.execute('SELECT pg_advisory_xact_lock(72363412)')
            if mutation == 'demote':
                conn.execute("UPDATE app_user SET user_role_code='MEMBER' WHERE user_id=%s", (actor['user_id'],))
            elif mutation == 'disable':
                conn.execute('UPDATE app_user SET is_active=false WHERE user_id=%s', (actor['user_id'],))
            else:
                conn.execute('UPDATE company SET owner_user_id=%s WHERE company_id=%s', (accounts['outsider']['user_id'], owner['company_id']))
            future = pool.submit(delete)
            assert started.wait(5)
            finished_before_commit = done.wait(0.2)
        result = future.result(timeout=10)
    assert not finished_before_commit, 'Deletion bypassed pending management authorization change'
    assert isinstance(result, HTTPException)
    assert result.status_code == (403 if mutation == 'disable' else 404)
    with connection() as conn:
        assert one(conn, 'SELECT 1 FROM audit_log WHERE audit_log_id=%s', (log_id,))
