from uuid import uuid4

import pytest

from app.core.db import audit, connection


def sign_in(api, account):
    response = api.post('/api/auth/login', json={'email': account['email'], 'password': 'TestPassword123'})
    assert response.status_code == 200, response.text
    return {'Authorization': 'Bearer ' + response.json()['access_token']}


@pytest.mark.parametrize('keep_membership', [True, False])
def test_company_management_reads_require_ownership_not_just_role(api, accounts, keep_membership):
    owner = accounts['manager']
    actor = accounts['outsider']
    company_id = owner['company_id']
    created = api.post('/api/projects', headers=owner['headers'], json={'project_title': 'Company data stays private'})
    assert created.status_code == 201, created.text
    if not keep_membership:
        with connection() as conn:
            conn.execute('UPDATE app_user SET company_id=NULL WHERE user_id=%s', (actor['user_id'],))
    promoted = api.patch('/api/users/' + actor['user_id'] + '/role', headers=accounts['admin']['headers'],
                         json={'role': 'COMPANY_OWNER'})
    assert promoted.status_code == 200, promoted.text
    headers = sign_in(api, actor)

    for path in ('/api/users', '/api/users/lookup'):
        response = api.get(path, headers=headers, params={'q': accounts['member']['email'], 'company_id': company_id})
        assert response.status_code == 200, response.text
        assert response.json() == {'items': [], 'total': 0}
    stats = api.get('/api/management/stats', headers=headers)
    assert stats.status_code == 200, stats.text
    assert stats.json() == {'users': 0, 'active_users': 0, 'projects': 0, 'storage_bytes': 0}

    listed = api.get('/api/users', headers=owner['headers'], params={'q': accounts['member']['email']})
    assert listed.status_code == 200 and listed.json()['total'] == 1
    assert api.get('/api/management/stats', headers=owner['headers']).json()['projects'] == 1
    assert api.get('/api/projects/' + created.json()['project_id'], headers=headers).status_code == 404


def test_company_audit_requires_ownership_and_limits_others_to_self(api, accounts):
    owner = accounts['manager']
    actor = accounts['outsider']
    promoted = api.patch('/api/users/' + actor['user_id'] + '/role', headers=accounts['admin']['headers'],
                         json={'role': 'COMPANY_OWNER'})
    assert promoted.status_code == 200, promoted.text
    headers = sign_in(api, actor)
    assigned = api.post('/api/projects', headers=owner['headers'], json={'project_title': 'Assigned team'})
    unassigned = api.post('/api/projects', headers=owner['headers'], json={'project_title': 'Unassigned team'})
    personal = api.post('/api/projects', headers=headers,
                        json={'project_title': 'Personal stays visible', 'project_scope': 'PERSONAL'})
    for response in (assigned, unassigned, personal):
        assert response.status_code == 201, response.text
    assigned_id = assigned.json()['project_id']
    shared = api.post(f'/api/projects/{assigned_id}/members', headers=owner['headers'],
                      json={'email': actor['email'], 'permission': 'VIEWER'})
    assert shared.status_code == 201, shared.text
    with connection() as conn:
        audit(conn, owner['user_id'], 'COMPANY_ONLY', 'company', owner['company_id'], company_id=owner['company_id'])
        audit(conn, owner['user_id'], 'UNASSIGNED_TEAM', 'project', unassigned.json()['project_id'])
        audit(conn, owner['user_id'], 'ASSIGNED_TEAM', 'project', assigned_id)
        audit(conn, actor['user_id'], 'PERSONAL_PROJECT', 'project', personal.json()['project_id'])
        audit(conn, actor['user_id'], 'PERSONAL_SELF', 'user', actor['user_id'])

    for path, key in (('/api/audit-logs', 'items'), ('/api/dashboard', 'activities')):
        response = api.get(path, headers=headers)
        assert response.status_code == 200, response.text
        actions = {row['action_name'] for row in response.json()[key]}
        assert {'PERSONAL_PROJECT', 'PERSONAL_SELF'} <= actions
        assert not {'COMPANY_ONLY', 'UNASSIGNED_TEAM', 'ASSIGNED_TEAM'} & actions
    owner_actions = {row['action_name'] for row in api.get('/api/audit-logs', headers=owner['headers']).json()['items']}
    assert {'UNASSIGNED_TEAM', 'ASSIGNED_TEAM'} <= owner_actions
    assert not {'COMPANY_ONLY','PERSONAL_PROJECT','PERSONAL_SELF'} & owner_actions
    assert api.get('/api/projects/' + personal.json()['project_id'], headers=owner['headers']).status_code == 404


def test_management_reads_follow_current_company_owner_after_transfer(api, accounts):
    admin = accounts['admin']
    old_owner = accounts['manager']
    company_id = old_owner['company_id']
    new_email = f'new-owner-{uuid4().hex}@example.com'
    created = api.post('/api/users', headers=admin['headers'], json={
        'email': new_email, 'full_name': 'New company owner', 'password': 'TestPassword123', 'role': 'COMPANY_OWNER',
    })
    assert created.status_code == 201, created.text
    new_owner = created.json()
    project = api.post('/api/projects', headers=old_owner['headers'], json={'project_title': 'Transferred team'})
    assert project.status_code == 201, project.text
    with connection() as conn:
        audit(conn, admin['user_id'], 'TEAM_TRANSFER_SCOPE', 'project', project.json()['project_id'])
        audit(conn, admin['user_id'], 'COMPANY_TRANSFER_SCOPE', 'company', company_id, company_id=company_id)
    transferred = api.patch(f'/api/companies/{company_id}/owner', headers=admin['headers'],
                            json={'owner_user_id': new_owner['user_id']})
    assert transferred.status_code == 200, transferred.text

    for headers, expected_count in ((old_owner['headers'], 0), (sign_in(api, new_owner), 1), (admin['headers'], 1)):
        for path in ('/api/users', '/api/users/lookup'):
            response = api.get(path, headers=headers, params={'q': accounts['member']['email'], 'company_id': company_id})
            assert response.status_code == 200 and response.json()['total'] == expected_count
        if headers != admin['headers']:
            assert api.get('/api/management/stats', headers=headers).json()['projects'] == expected_count
        actions = {row['action_name'] for row in api.get('/api/audit-logs', headers=headers).json()['items']}
        assert ('TEAM_TRANSFER_SCOPE' in actions) is bool(expected_count)
        assert ('COMPANY_TRANSFER_SCOPE' in actions) is (headers == admin['headers'])
