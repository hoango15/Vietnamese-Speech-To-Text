from uuid import uuid4

import pytest


@pytest.fixture
def accounts(independent_accounts):
    return independent_accounts


def sign_in(api, account):
    response = api.post('/api/auth/login', json={'email': account['email'], 'password': 'TestPassword123'})
    assert response.status_code == 200, response.text
    return {'Authorization': 'Bearer ' + response.json()['access_token']}


@pytest.fixture
def companies(api, accounts):
    result = {}
    for key in ('manager', 'other_manager'):
        account = accounts[key]
        changed = api.patch('/api/users/' + account['user_id'] + '/role', headers=accounts['admin']['headers'], json={'role': 'COMPANY_OWNER'})
        assert changed.status_code == 200, changed.text
        account['headers'] = sign_in(api, account)
        created = api.post('/api/companies', headers=account['headers'], json={'company_name': 'Company ' + uuid4().hex})
        assert created.status_code == 201, created.text
        result[key] = created.json()
    return result


def test_registration_returns_null_company_without_client_assignment(api, registration_code):
    body = {'email': f'new-{uuid4().hex}@example.com', 'full_name': 'Independent member', 'password': 'TestPassword123'}
    body['otp'] = registration_code(body['email'])
    response = api.post('/api/auth/register', json=body)
    assert response.status_code == 201, response.text
    assert response.json()['company_id'] is None
    assert response.json()['company_projects_enabled'] is True
    response = api.post('/api/auth/register', json={**body, 'email': f'spoof-{uuid4().hex}@example.com', 'company_id': str(uuid4())})
    assert response.status_code == 422


def test_company_creation_and_owner_scope(api, accounts, companies):
    own = companies['manager']['company_id']
    foreign = companies['other_manager']['company_id']
    owner = accounts['manager']['headers']
    assert api.get('/api/auth/me', headers=owner).json()['company_id'] == own
    assert {row['company_id'] for row in api.get('/api/companies', headers=owner).json()['items']} == {own}
    assert {own, foreign} <= {row['company_id'] for row in api.get('/api/companies', headers=accounts['admin']['headers']).json()['items']}
    assert api.post('/api/companies', headers=owner, json={'company_name': 'Second company'}).status_code == 409
    assert api.post('/api/companies', headers=accounts['member']['headers'], json={'company_name': 'Unauthorized'}).status_code == 403
    assert api.patch('/api/companies/' + foreign, headers=owner, json={'company_name': 'Stolen'}).status_code == 404
    renamed = api.patch('/api/companies/' + own, headers=owner, json={'company_name': '  Renamed company  '})
    assert renamed.status_code == 200 and renamed.json()['company_name'] == 'Renamed company'
    assert api.get('/api/auth/me', headers=owner).json()['company_name'] == 'Renamed company'
    login = api.post('/api/auth/login', json={'email': accounts['manager']['email'], 'password': 'TestPassword123'})
    assert login.json()['user']['company_name'] == 'Renamed company'
    profile = api.patch('/api/users/me', headers=owner, json={'full_name': 'Company owner'})
    assert profile.json()['company_name'] == 'Renamed company'
    assert api.post('/api/companies', headers=owner, json={'company_name': 'Spoof', 'organization_id': str(uuid4())}).status_code == 422


def test_company_add_block_remove_preserves_account_and_personal_project(api, accounts, companies):
    cid = companies['manager']['company_id']
    owner = accounts['manager']['headers']
    member = accounts['member']
    personal = api.post('/api/projects', headers=member['headers'], json={'project_title': 'Always personal'})
    assert personal.status_code == 201, personal.text
    pid = personal.json()['project_id']
    path = f'/api/companies/{cid}/members'
    added = api.post(path, headers=owner, json={'email': '  ' + member['email'].upper() + '  '})
    assert added.status_code == 201, added.text
    assert added.json()['company_id'] == cid
    assert api.post(path, headers=owner, json={'email': 'not-an-email'}).status_code == 422
    assert api.post(path, headers=owner, json={'email': f'missing-{uuid4().hex}@example.com'}).status_code == 404
    assert api.get('/api/auth/me', headers=member['headers']).json()['company_id'] == cid
    assert {row['user_id'] for row in api.get(path, headers=owner).json()['items']} == {member['user_id']}
    blocked = api.patch(path + '/' + member['user_id'], headers=owner, json={'company_projects_enabled': False})
    assert blocked.status_code == 200, blocked.text
    assert api.get('/api/auth/me', headers=member['headers']).json()['company_projects_enabled'] is False
    assert api.get('/api/projects/' + pid, headers=member['headers']).status_code == 200
    assert api.get('/api/projects/' + pid, headers=owner).status_code == 404
    assert api.patch('/api/users/' + member['user_id'] + '/status', headers=owner, json={'is_active': False}).status_code == 403
    assert api.patch('/api/users/' + member['user_id'] + '/role', headers=owner, json={'role': 'ADMIN'}).status_code == 403
    assert api.delete(path + '/' + member['user_id'], headers=owner).status_code == 200
    me = api.get('/api/auth/me', headers=member['headers'])
    assert me.status_code == 200 and me.json()['company_id'] is None and me.json()['company_projects_enabled'] is True
    assert api.get('/api/projects/' + pid, headers=member['headers']).status_code == 200


def test_cannot_steal_members_or_change_company_owner(api, accounts, companies):
    own = companies['manager']['company_id']
    foreign = companies['other_manager']['company_id']
    member = accounts['member']
    assert api.post(f'/api/companies/{foreign}/members', headers=accounts['other_manager']['headers'], json={'email': member['email']}).status_code == 201
    response = api.post(f'/api/companies/{own}/members', headers=accounts['manager']['headers'], json={'email': member['email']})
    assert response.status_code == 409, response.text
    assert api.patch(f'/api/companies/{foreign}/members/' + member['user_id'], headers=accounts['manager']['headers'], json={'company_projects_enabled': False}).status_code == 404
    assert api.delete(f'/api/companies/{foreign}/members/' + member['user_id'], headers=accounts['manager']['headers']).status_code == 404
    assert api.post(f'/api/companies/{own}/members', headers=accounts['manager']['headers'], json={'email': accounts['admin']['email']}).status_code == 403
    assert api.delete(f'/api/companies/{own}/members/' + accounts['manager']['user_id'], headers=accounts['manager']['headers']).status_code == 403
    assert api.patch('/api/users/' + accounts['manager']['user_id'] + '/role', headers=accounts['admin']['headers'], json={'role': 'MEMBER'}).status_code == 409
    assert api.patch('/api/users/' + accounts['manager']['user_id'] + '/status', headers=accounts['admin']['headers'], json={'is_active': False}).status_code == 409


def test_admin_can_create_company_for_owner_and_transfer_ownership(api, accounts):
    admin = accounts['admin']['headers']
    for key in ('manager', 'other_manager'):
        response = api.patch('/api/users/' + accounts[key]['user_id'] + '/role', headers=admin, json={'role': 'COMPANY_OWNER'})
        assert response.status_code == 200, response.text
    created = api.post('/api/companies', headers=admin, json={'company_name': 'Assigned company', 'owner_user_id': accounts['manager']['user_id']})
    assert created.status_code == 201, created.text
    cid = created.json()['company_id']
    changed = api.patch(f'/api/companies/{cid}/owner', headers=admin, json={'owner_user_id': accounts['other_manager']['user_id']})
    assert changed.status_code == 200, changed.text
    assert changed.json()['owner_user_id'] == accounts['other_manager']['user_id']
    old = sign_in(api, accounts['manager'])
    assert api.get('/api/auth/me', headers=old).json()['company_id'] is None
    assert api.get('/api/companies/' + cid, headers=old).status_code == 404


@pytest.mark.parametrize('account_key', ['member', 'viewer'])
def test_admin_company_creation_promotes_selected_account_and_revokes_old_sessions(api, accounts, account_key):
    from app.core.db import connection, one

    target = accounts[account_key]
    old_headers = target['headers']
    candidates = api.get('/api/users', headers=accounts['admin']['headers'],
                         params={'q': target['email'], 'available_company_owner': True})
    assert candidates.status_code == 200
    assert [row['user_id'] for row in candidates.json()['items']] == [target['user_id']]
    created = api.post('/api/companies', headers=accounts['admin']['headers'],
                       json={'company_name': 'Email-selected company', 'owner_user_id': target['user_id']})
    assert created.status_code == 201, created.text
    assert created.json()['owner_email'] == target['email']
    assert api.get('/api/auth/me', headers=old_headers).status_code == 401
    headers = sign_in(api, target)
    current = api.get('/api/auth/me', headers=headers).json()
    assert current['user_role_code'] == 'COMPANY_OWNER'
    assert current['company_id'] == created.json()['company_id']
    assert api.get('/api/companies/' + created.json()['company_id'], headers=headers).status_code == 200
    with connection() as conn:
        assert one(conn, "SELECT count(*) AS n FROM audit_log WHERE user_id=%s AND action_name='CHANGE_ROLE' AND entity_id=%s",
                   (accounts['admin']['user_id'], target['user_id']))['n'] == 1


def test_admin_cannot_assign_existing_company_member_or_admin_as_new_owner(api, accounts, companies):
    from app.core.db import connection, one

    member = accounts['member']
    company_id = companies['manager']['company_id']
    assert api.post(f'/api/companies/{company_id}/members', headers=accounts['manager']['headers'],
                    json={'email': member['email']}).status_code == 201
    response = api.post('/api/companies', headers=accounts['admin']['headers'],
                        json={'company_name': 'Cannot take member', 'owner_user_id': member['user_id']})
    assert response.status_code == 409, response.text
    response = api.post('/api/companies', headers=accounts['admin']['headers'],
                        json={'company_name': 'Cannot downgrade admin', 'owner_user_id': accounts['admin']['user_id']})
    assert response.status_code == 400, response.text
    with connection() as conn:
        assert one(conn, 'SELECT user_role_code FROM app_user WHERE user_id=%s', (member['user_id'],))['user_role_code'] == 'MEMBER'
    assert api.get('/api/auth/me', headers=member['headers']).status_code == 200


def test_company_owner_cannot_promote_another_account_by_creating_company(api, accounts):
    response = api.post('/api/companies', headers=accounts['manager']['headers'],
                        json={'company_name': 'Wrong owner', 'owner_user_id': accounts['member']['user_id']})
    assert response.status_code == 403


def test_owner_can_transfer_only_to_an_active_member_of_their_company(api, accounts, companies):
    owner = accounts['manager']['headers']
    successor = accounts['member']
    company_id = companies['manager']['company_id']
    transfer = f'/api/companies/{company_id}/owner'
    body = {'owner_user_id': successor['user_id']}
    foreign = companies['other_manager']['company_id']
    assert api.patch(f'/api/companies/{foreign}/owner', headers=owner, json=body).status_code == 404
    assert api.patch(transfer, headers=owner, json=body).status_code == 400
    assert api.post(f'/api/companies/{company_id}/members', headers=owner, json={'email': successor['email']}).status_code == 201
    result = api.patch(transfer, headers=owner, json=body)
    assert result.status_code == 200, result.text
    assert result.json()['owner_user_id'] == successor['user_id']
    assert api.get(f'/api/companies/{company_id}', headers=owner).status_code == 404
    assert api.get('/api/auth/me', headers=successor['headers']).status_code == 401
    new_owner = sign_in(api, successor)
    assert api.patch(f'/api/companies/{company_id}', headers=new_owner, json={'company_name': 'Sau chuyển giao'}).status_code == 200


def test_transfer_rechecks_management_role_after_waiting_for_lock(monkeypatch):
    from contextlib import nullcontext
    from fastapi import HTTPException
    from app import companies as module
    monkeypatch.setattr(module, 'connection', lambda: nullcontext(None))
    monkeypatch.setattr(module, 'lock_management', lambda conn, user: {'user_role_code': 'MEMBER'})
    def forbidden_company_read(*args, **kwargs):
        pytest.fail('A downgraded actor reached company transfer logic')
    monkeypatch.setattr(module, 'company', forbidden_company_read)
    with pytest.raises(HTTPException) as error:
        module.transfer_owner(uuid4(), module.OwnerBody(owner_user_id=uuid4()), {'user_role_code': 'ADMIN'})
    assert error.value.status_code == 403
