"""Clock adjustment cannot prevent session revocation."""
import pytest


@pytest.mark.parametrize('operation', ['refresh', 'logout', 'password', 'role', 'disable'])
def test_session_revocation_tolerates_clock_adjustment(api, accounts, operation):
    from app.core.db import connection
    member = accounts['member']
    session = api.post('/api/auth/login', json={'email': member['email'], 'password': 'TestPassword123'}).json()
    headers = {'Authorization': 'Bearer ' + session['access_token']}
    with connection() as conn:
        conn.execute("UPDATE refresh_token SET created_at=now()+interval '3 seconds' WHERE user_id=%s AND revoked_at IS NULL",
                     (member['user_id'],))
    if operation in ('refresh', 'logout'):
        response = api.post('/api/auth/' + operation, headers=headers)
    elif operation == 'password':
        response = api.patch('/api/users/me/password', headers=headers,
                             json={'current_password': 'TestPassword123', 'new_password': 'ChangedPassword123'})
    elif operation == 'role':
        response = api.patch('/api/users/' + member['user_id'] + '/role', headers=accounts['admin']['headers'],
                             json={'role': 'VIEWER'})
    else:
        response = api.patch('/api/users/' + member['user_id'] + '/status', headers=accounts['admin']['headers'],
                             json={'is_active': False})
    assert response.status_code == 200, response.text
    assert api.get('/api/auth/me', headers=headers).status_code == 401
