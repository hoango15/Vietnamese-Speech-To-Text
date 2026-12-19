from concurrent.futures import ThreadPoolExecutor
from uuid import uuid4

import pytest

PASSWORD = 'TestPassword123'
NEW_PASSWORD = 'Replacement456'


@pytest.fixture(autouse=True)
def clear_auth_limits():
    from app.main import attempts
    attempts.clear()
    yield
    attempts.clear()


def register_body():
    return {'email': f'email-{uuid4().hex}@example.com', 'full_name': 'New member', 'password': PASSWORD}


def test_registration_creates_member_after_verification(api, registration_code):
    from app.core.db import connection
    body = register_body()
    email = body['email']
    assert api.post('/api/auth/register', json=body).status_code == 422
    body['otp'] = registration_code(email)
    assert api.post('/api/auth/register/otp', json={'email': email}).status_code == 429
    with connection() as conn:
        assert not conn.execute("SELECT 1 FROM app_user WHERE email=%s", (email,)).fetchone()
    response = api.post('/api/auth/register', json={**body, 'email': email.upper()})
    assert response.status_code == 201, response.text
    user = response.json()
    assert user['email'] == email
    assert user['user_role_code'] == 'MEMBER'
    assert user['company_id'] is None
    assert 'password_hash' not in user and 'challenge_id' not in user
    with connection() as conn:
        row = conn.execute('SELECT password_hash FROM app_user WHERE user_id=%s', (user['user_id'],)).fetchone()
        assert row['password_hash'].startswith('$argon2')
        assert not conn.execute('SELECT 1 FROM email_challenge WHERE email=%s AND code_hash IS NOT NULL', (email,)).fetchone()
    assert api.post('/api/auth/login', json={'email': email, 'password': PASSWORD}).status_code == 200
    assert api.post('/api/auth/register', json=body).status_code == 400


@pytest.mark.parametrize('path', [
    '/register/resend', '/register/verify', '/forgot-password/verify',
])
def test_email_auth_endpoints_are_unavailable(path):
    from fastapi.testclient import TestClient
    from app.main import app
    assert TestClient(app).post('/api/auth' + path, json={}).status_code == 404


def test_registration_checks_origin_and_password(api):
    body = dict(register_body(), otp='012345')
    assert api.post('/api/auth/register', headers={'Origin': 'https://evil.example'}, json=body).status_code == 403
    assert api.post('/api/auth/register', json={**body, 'password': 'weak'}).status_code == 422


def test_concurrent_registration_creates_account_once(api, registration_code):
    body = register_body()
    body['otp'] = registration_code(body['email'])
    with ThreadPoolExecutor(max_workers=2) as workers:
        statuses = list(workers.map(lambda _: api.post('/api/auth/register', json=body).status_code, range(2)))
    assert sorted(statuses) == [201, 400]


def test_registration_cannot_overwrite_existing_account(api, accounts):
    body = register_body()
    created = api.post('/api/users', headers=accounts['admin']['headers'], json={**body, 'role': 'VIEWER'})
    assert created.status_code == 201, created.text
    assert api.post('/api/auth/register/otp', json={'email':body['email']}).status_code == 409
    login = api.post('/api/auth/login', json={'email': body['email'], 'password': PASSWORD})
    assert login.status_code == 200 and login.json()['user']['user_role_code'] == 'VIEWER'


def test_registration_has_ip_rate_limit(api):
    from app.main import attempts
    import time
    attempts[('testclient', '/api/auth/register')].extend([time.monotonic()] * 30)
    assert api.post('/api/auth/register', json={}).status_code == 429


def test_password_change_requires_current_password_and_revokes_session(api, accounts):
    account = accounts['member']
    body = {'current_password': NEW_PASSWORD, 'new_password': NEW_PASSWORD}
    assert api.patch('/api/users/me/password', json=body).status_code == 401
    assert api.patch('/api/users/me/password', headers=account['headers'], json=body).status_code == 400
    assert api.get('/api/auth/me', headers=account['headers']).status_code == 200
    result = api.patch('/api/users/me/password', headers=account['headers'], json={**body, 'current_password': PASSWORD})
    assert result.status_code == 200
    assert api.get('/api/auth/me', headers=account['headers']).status_code == 401
    assert api.post('/api/auth/login', json={'email': account['email'], 'password': PASSWORD}).status_code == 401
    assert api.post('/api/auth/login', json={'email': account['email'], 'password': NEW_PASSWORD}).status_code == 200


def test_otp_reset_is_private_single_use_and_revokes_sessions(api, monkeypatch, registration_code):
    import re
    from app.services import mailer
    from app.core.db import connection
    body = register_body()
    body['otp'] = registration_code(body['email'])
    sent = []
    monkeypatch.setattr(mailer, "configured", lambda: True)
    monkeypatch.setattr(mailer, "send", lambda *args: sent.append(args))
    api.post('/api/auth/register', json=body).raise_for_status()
    email = body['email']
    session = api.post('/api/auth/login', json={'email':email,'password':PASSWORD}).json()
    request = '/api/auth/forgot-password'
    reset = '/api/auth/reset-password'
    unknown = api.post(request, json={'email':register_body()['email']})
    assert not sent
    response = api.post(request, json={'email':email})
    assert response.status_code == unknown.status_code == 202
    assert response.json() == unknown.json()
    api.post(request, json={'email':email})
    assert len(sent) == 1 and sent[0][0] == email
    code = re.search(r'\b[0-9]{6}\b',sent[0][2])[0]
    data = {'email':email,'otp':code,'new_password':NEW_PASSWORD}
    assert api.post(reset,json={**data,'new_password':'weak'}).status_code == 422
    wrong = str((int(code)+1)%1000000).zfill(6)
    for _ in range(5):
        assert api.post(reset,json={**data,'otp':wrong}).status_code == 400
    assert api.post(reset,json=data).status_code == 400
    with connection() as conn:
        conn.execute("""UPDATE password_reset SET issued_at=now()-interval '6 minutes', attempts=0
            WHERE user_id=(SELECT user_id FROM app_user WHERE email=%s)""",(email,))
    assert api.post(reset,json=data).status_code == 400
    api.post(request,json={'email':email})
    data['otp'] = re.search(r'\b[0-9]{6}\b',sent[-1][2])[0]
    assert api.post(reset,json=data).status_code == 200
    assert api.post(reset,json=data).status_code == 400
    assert api.get('/api/auth/me',headers={'Authorization':'Bearer '+session['access_token']}).status_code == 401
    assert api.post('/api/auth/login',json={'email':email,'password':NEW_PASSWORD}).status_code == 200


def test_otp_email_html(monkeypatch):
    from unittest.mock import MagicMock
    from app.services import mailer
    smtp = MagicMock()
    monkeypatch.setattr(mailer.smtplib, "SMTP_SSL", smtp)
    monkeypatch.setattr(mailer, "SENDER", "sender@example.org")
    monkeypatch.setattr(mailer, "PASSWORD", "test")
    code = "012345"
    mailer.send("user@example.org", "OTP", code, mailer.reset_html(code))
    msg = smtp.return_value.__enter__.return_value.send_message.call_args.args[0]
    plain, html = msg.iter_parts()
    assert code in plain.get_content()
    assert html.get_content_type() == "text/html"
    assert code in html.get_content() and "5 phút" in html.get_content()


def test_registration_limits_and_expiry(api, registration_code):
    from app.core.db import connection
    body = register_body()
    code = registration_code(body["email"])
    for _ in range(5):
        wrong = "000001" if code == "000000" else "000000"
        assert api.post("/api/auth/register", json=dict(body, otp=wrong)).status_code == 400
    assert api.post("/api/auth/register", json=dict(body, otp=code)).status_code == 400
    with connection() as conn:
        conn.execute("UPDATE email_challenge SET last_sent_at=now()-interval '2 minutes' WHERE email=%s", (body["email"],))
    code = registration_code(body["email"])
    with connection() as conn:
        conn.execute("UPDATE email_challenge SET expires_at=now() WHERE email=%s", (body["email"],))
    assert api.post("/api/auth/register", json=dict(body, otp=code)).status_code == 400


@pytest.fixture
def registration_code(api, monkeypatch):
    import re
    from app.services import mailer
    sent = []
    monkeypatch.setattr(mailer, "configured", lambda: True)
    monkeypatch.setattr(mailer, "send", lambda *args: sent.append(args))

    def issue(email):
        response = api.post("/api/auth/register/otp", json={"email": email})
        assert response.status_code == 202, response.text
        recipient, subject, text, html = sent[-1]
        code = re.search(r"[0-9]{6}", text)[0]
        assert recipient == email.lower() and code in html and "đăng ký" in subject
        return code
    return issue


def test_no_mail_configuration_blocks_otp(api, monkeypatch):
    from app.services import mailer
    monkeypatch.setattr(mailer, 'configured', lambda: False)
    for path in ('register/otp', 'forgot-password'):
        assert api.post('/api/auth/' + path, json={'email': register_body()['email']}).status_code == 503


def test_delivery_failure_invalidates_registration_code(api, monkeypatch):
    from app.services import mailer
    from app.core.db import connection
    body = register_body()
    monkeypatch.setattr(mailer, 'configured', lambda: True)
    def fail(*args):
        raise OSError('mock delivery failure')
    monkeypatch.setattr(mailer, 'send', fail)
    assert api.post('/api/auth/register/otp', json={'email': body['email']}).status_code == 503
    with connection() as conn:
        row = conn.execute("SELECT code_hash,expires_at FROM email_challenge WHERE email=%s AND purpose='REGISTER'",
                           (body['email'],)).fetchone()
        assert row['code_hash'] is None and row['expires_at'] is None
