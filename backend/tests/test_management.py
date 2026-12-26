import os
from concurrent.futures import ThreadPoolExecutor
from threading import Event
from uuid import uuid4

import psycopg
import pytest

from app.core.db import connection


def test_admin_can_create_change_lock_and_unlock_accounts(api, accounts):
    headers = accounts['admin']['headers']
    email = f'new-{uuid4().hex}@example.com'
    created = api.post('/api/users', headers=headers, json={
        'email': email, 'full_name': 'Company member', 'password': 'TestPassword123', 'role': 'MEMBER',
    })
    assert created.status_code == 201, created.text
    uid = created.json()['user_id']
    assert 'password_hash' not in created.json()
    result = api.get('/api/users', headers=headers, params={'q': email, 'role': 'MEMBER', 'active': True}).json()
    assert result['total'] == 1 and result['items'][0]['user_id'] == uid
    login = api.post('/api/auth/login', json={'email': email, 'password': 'TestPassword123'})
    old_headers = {'Authorization': 'Bearer ' + login.json()['access_token']}
    changed = api.patch(f'/api/users/{uid}/role', headers=headers, json={'role': 'VIEWER'})
    assert changed.status_code == 200 and changed.json()['user_role_code'] == 'VIEWER'
    assert api.get('/api/auth/me', headers=old_headers).status_code == 401
    login = api.post('/api/auth/login', json={'email': email, 'password': 'TestPassword123'})
    old_headers = {'Authorization': 'Bearer ' + login.json()['access_token']}
    assert api.patch(f'/api/users/{uid}/status', headers=headers, json={'is_active': False}).status_code == 200
    assert api.get('/api/auth/me', headers=old_headers).status_code == 401
    assert api.post('/api/auth/refresh').status_code == 401
    assert api.post('/api/auth/login', json={'email': email, 'password': 'TestPassword123'}).status_code == 401
    result = api.get('/api/users', headers=headers, params={'q': email, 'role': 'VIEWER', 'active': False}).json()
    assert result['total'] == 1 and result['items'][0]['is_active'] is False
    assert api.patch(f'/api/users/{uid}/status', headers=headers, json={'is_active': True}).status_code == 200
    assert api.post('/api/auth/login', json={'email': email, 'password': 'TestPassword123'}).status_code == 200
    with connection() as conn:
        actions = conn.execute('SELECT action_name FROM audit_log WHERE entity_id=%s', (uid,)).fetchall()
    assert {'CREATE_USER', 'CHANGE_ROLE', 'CHANGE_STATUS'} <= {r['action_name'] for r in actions}


def test_manager_cannot_escalate_roles_or_manage_admins_and_managers(api, accounts):
    headers = accounts['manager']['headers']
    for role in ('ADMIN', 'COMPANY_OWNER', 'MEMBER', 'VIEWER'):
        assert api.post('/api/users', headers=headers, json={
            'email': f'blocked-{uuid4().hex}@example.com', 'full_name': 'Blocked',
            'password': 'TestPassword123', 'role': role,
        }).status_code == 403
        assert api.patch('/api/users/' + accounts['member']['user_id'] + '/role', headers=headers, json={'role': role}).status_code == 403
    for key in ('admin', 'manager', 'other_manager'):
        uid = accounts[key]['user_id']
        assert api.patch(f'/api/users/{uid}/status', headers=headers, json={'is_active': False}).status_code == 403
        assert api.patch(f'/api/users/{uid}/role', headers=headers, json={'role': 'MEMBER'}).status_code == 403
    listed = api.get('/api/users', headers=headers, params={'q': accounts['admin']['email']})
    assert listed.status_code == 200 and listed.json()['total'] == 0
    assert api.get('/api/system/stats', headers=headers).status_code == 403
    assert api.patch('/api/organizations/current', headers=headers, json={'organization_name': 'Unauthorized'}).status_code == 403


def test_company_filters_apply_before_pagination_and_counts(api, accounts):
    headers = accounts['manager']['headers']
    prefix = uuid4().hex
    for index, role, active in ((1, 'MEMBER', True), (2, 'VIEWER', False), (3, 'COMPANY_OWNER', True)):
        with connection() as conn:
            source = conn.execute('SELECT organization_id,password_hash FROM app_user WHERE user_id=%s', (accounts['member']['user_id'],)).fetchone()
            conn.execute('INSERT INTO app_user(organization_id,email,full_name,password_hash,user_role_code,is_active,company_id) VALUES (%s,%s,%s,%s,%s,%s,%s)',
                         (source['organization_id'], f'{prefix}-{index}@example.com', prefix, source['password_hash'], role, active, accounts['manager']['company_id']))
    result = api.get('/api/users', headers=headers, params={'q': prefix, 'role': 'VIEWER', 'active': False, 'page_size': 1}).json()
    assert result['total'] == 1 and result['items'][0]['user_role_code'] == 'VIEWER'
    result = api.get('/api/users', headers=headers, params={'q': prefix, 'role': 'VIEWER', 'active': False, 'page_size': 1, 'page': 2}).json()
    assert result == {'items': [], 'total': 1}
    assert api.get('/api/users?role=INVALID', headers=headers).status_code == 422
    assert api.get('/api/users?active=INVALID', headers=headers).status_code == 422


def test_owner_only_manages_company_team_project_members(api, accounts):
    headers = accounts['manager']['headers']
    def create(key, **body):
        response = api.post('/api/projects', headers=accounts[key]['headers'], json={'project_title': 'Management fixture', **body})
        assert response.status_code == 201, response.text
        return response.json()['project_id']
    own = create('manager')
    other = create('other_manager')
    personal = create('manager', project_scope='PERSONAL')
    other_headers = accounts['other_manager']['headers']
    assert api.post(f'/api/projects/{other}/members', headers=other_headers, json={'email': accounts['manager']['email']}).status_code == 403
    assert api.post(f'/api/projects/{other}/members', headers=headers, json={'email': accounts['member']['email']}).status_code == 404
    assert api.post(f'/api/projects/{personal}/members', headers=headers, json={'email': accounts['member']['email']}).status_code == 403
    member = accounts['member']
    for permission in ('EDITOR', 'VIEWER'):
        added = api.post(f'/api/projects/{own}/members', headers=headers, json={'email': member['email'], 'permission': permission})
        assert added.status_code == 201, added.text
        assert api.get(f'/api/projects/{own}', headers=member['headers']).json()['can_edit'] is (permission == 'EDITOR')
    result = api.get('/api/projects?scope=TEAM&owned=true', headers=headers).json()
    assert [r['project_id'] for r in result['items']] == [own]
    rows = api.get(f'/api/projects/{own}/members', headers=headers).json()['items']
    assert rows[0]['is_active'] is True and rows[0]['user_role_code'] == 'MEMBER'
    assert api.post(f'/api/projects/{own}/members', headers=headers, json={'email': accounts['manager']['email'], 'permission': 'VIEWER'}).status_code == 400
    assert api.delete(f'/api/projects/{own}/members/{accounts["manager"]["user_id"]}', headers=headers).status_code == 400
    assert api.delete(f'/api/projects/{own}/members/{member["user_id"]}', headers=headers).status_code == 200
    assert api.get(f'/api/projects/{own}', headers=member['headers']).status_code == 404
    stats = api.get('/api/management/stats', headers=headers)
    assert stats.status_code == 200 and stats.json()['projects'] == 1


def test_admin_cannot_lock_member_who_owns_an_active_personal_project(api, accounts):
    member = accounts['member']
    response = api.post('/api/projects', headers=member['headers'], json={'project_title': 'Keep owner active'})
    assert response.status_code == 201
    headers = accounts['admin']['headers']
    assert api.patch(f'/api/users/{member["user_id"]}/status', headers=headers, json={'is_active': False}).status_code == 409
    assert api.patch(f'/api/users/{member["user_id"]}/role', headers=headers, json={'role': 'VIEWER'}).status_code == 409
    assert api.get('/api/auth/me', headers=member['headers']).status_code == 200


def test_foreign_company_accounts_and_projects_stay_inaccessible(api, accounts):
    org, uid, pid = uuid4(), uuid4(), uuid4()
    email = f'foreign-{uid.hex}@example.com'
    with psycopg.connect(os.environ['TEST_DATABASE_URL']) as conn:
        conn.execute('INSERT INTO organization(organization_id,organization_name) VALUES (%s,%s)', (org, 'Foreign fixture ' + org.hex))
        source = conn.execute('SELECT password_hash FROM app_user WHERE user_id=%s', (accounts['member']['user_id'],)).fetchone()[0]
        conn.execute("INSERT INTO app_user(user_id,organization_id,email,full_name,password_hash,user_role_code) VALUES (%s,%s,%s,'Foreign member',%s,'MEMBER')", (uid, org, email, source))
        conn.execute("INSERT INTO project(project_id,organization_id,owner_user_id,project_title,project_scope,project_type) VALUES (%s,%s,%s,'Foreign project','PERSONAL','VIDEO')", (pid, org, uid))
    own = api.post('/api/projects', headers=accounts['manager']['headers'], json={'project_title': 'Local project'}).json()['project_id']
    for key in ('manager', 'admin'):
        headers = accounts[key]['headers']
        for path in (f'/api/users?q={email}', f'/api/users/lookup?q={email}'):
            response = api.get(path, headers=headers)
            assert response.status_code == 200 and response.json()['total'] == 0
        assert api.patch(f'/api/users/{uid}/status', headers=headers, json={'is_active': False}).status_code == (404 if key == 'admin' else 403)
        assert api.patch(f'/api/users/{uid}/role', headers=headers, json={'role': 'VIEWER'}).status_code == (404 if key == 'admin' else 403)
        assert api.post(f'/api/projects/{own}/members', headers=headers, json={'email': email}).status_code == 404
        assert api.get(f'/api/projects/{pid}/members', headers=headers).status_code == 404
        assert api.delete(f'/api/projects/{pid}/members/{uid}', headers=headers).status_code == 404
    with psycopg.connect(os.environ['TEST_DATABASE_URL']) as conn:
        row = conn.execute('SELECT is_active,user_role_code FROM app_user WHERE user_id=%s', (uid,)).fetchone()
    assert row == (True, 'MEMBER')


@pytest.mark.parametrize('key', ['member', 'viewer'])
def test_ordinary_accounts_cannot_access_management(api, accounts, key):
    headers = accounts[key]['headers']
    assert api.get('/api/users', headers=headers).status_code == 403
    assert api.get('/api/management/stats', headers=headers).status_code == 403
    assert api.post('/api/users', headers=headers, json={
        'email': f'blocked-{uuid4().hex}@example.com', 'full_name': 'Blocked', 'password': 'TestPassword123',
    }).status_code == 403


@pytest.mark.parametrize('operation', ['add', 'remove'])
def test_membership_mutation_waits_for_transfer_and_rechecks_ownership(api, accounts, operation):
    headers = accounts['manager']['headers']
    pid = api.post('/api/projects', headers=headers, json={'project_title': 'Transfer race'}).json()['project_id']
    member = accounts['member']
    if operation == 'remove':
        assert api.post(f'/api/projects/{pid}/members', headers=headers, json={'email': member['email']}).status_code == 201
    target = api.post('/api/users', headers=accounts['admin']['headers'], json={
        'email': f'new-owner-{uuid4().hex}@example.com', 'full_name': 'New owner', 'password': 'TestPassword123', 'role': 'COMPANY_OWNER',
    }).json()['user_id']
    done = Event()
    def mutate():
        try:
            if operation == 'add':return api.post(f'/api/projects/{pid}/members', headers=headers, json={'email': member['email']})
            return api.delete(f'/api/projects/{pid}/members/{member["user_id"]}', headers=headers)
        finally:done.set()
    with ThreadPoolExecutor(max_workers=1) as pool:
        with connection() as conn:
            cid = accounts['manager']['company_id']
            conn.execute('SELECT pg_advisory_xact_lock(72363412)')
            conn.execute('UPDATE app_user SET company_id=%s WHERE user_id=%s', (cid, target))
            conn.execute('UPDATE company SET owner_user_id=%s WHERE company_id=%s', (target, cid))
            conn.execute('UPDATE app_user SET company_id=NULL WHERE user_id=%s', (accounts['manager']['user_id'],))
            future = pool.submit(mutate)
            finished_before_transfer = done.wait(1)
        response = future.result(timeout=10)
    assert not finished_before_transfer, 'Former owner mutated members during an uncommitted transfer'
    assert response.status_code == 404, response.text


def test_membership_mutation_rechecks_a_concurrently_disabled_manager(api, accounts):
    headers = accounts['manager']['headers']
    pid = api.post('/api/projects', headers=headers, json={'project_title': 'Disabled actor race'}).json()['project_id']
    done = Event()
    def mutate():
        try:return api.post(f'/api/projects/{pid}/members', headers=headers, json={'email': accounts['member']['email']})
        finally:done.set()
    with ThreadPoolExecutor(max_workers=1) as pool:
        with connection() as conn:
            conn.execute('UPDATE app_user SET is_active=false WHERE user_id=%s', (accounts['manager']['user_id'],))
            future = pool.submit(mutate)
            finished_before_disable = done.wait(1)
        response = future.result(timeout=10)
    assert not finished_before_disable, 'Disabled manager changed members using an earlier authorization read'
    assert response.status_code in (401, 403), response.text
