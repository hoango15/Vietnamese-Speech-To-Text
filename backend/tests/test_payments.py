import hashlib
import hmac
from concurrent.futures import ThreadPoolExecutor
from urllib.parse import parse_qs, urlencode, urlsplit

import pytest

from .test_jobs import uploaded


@pytest.fixture
def billing(monkeypatch):
    from app.core import config
    import app.api.jobs
    values = {
        'VNPAY_ENABLED': True,
        'VNPAY_TMN_CODE': 'TESTCODE',
        'VNPAY_HASH_SECRET': 'test-merchant-secret',
        'VNPAY_URL': 'https://sandbox.vnpayment.vn/paymentv2/vpcpay.html',
        'VNPAY_RETURN_URL': 'http://localhost:8000/api/payments/vnpay/return',
        'VNPAY_FRONTEND_RETURN_URL': 'http://localhost:8080/payment-result',
        'VNPAY_TRANSCRIBE_VND_PER_MINUTE': 1000,
        'VNPAY_MINUTES_VND_PER_MINUTE': 500,
    }
    for key, value in values.items():
        monkeypatch.setattr(config, key, value, raising=False)
    monkeypatch.setattr(app.api.jobs, 'enqueue', lambda job_id: None)
    return values


def order(api, accounts):
    from app.core.db import connection
    pid, mid, headers = uploaded(api, accounts)
    with connection() as conn:
        conn.execute('UPDATE media_file SET duration_ms=61000 WHERE media_file_id=%s', (mid,))
        # These tests exercise legacy per-file payments after the daily free allowance is exhausted.
        conn.execute('''INSERT INTO resource_daily_usage(user_id,usage_date,used)
            VALUES (%s,(CURRENT_TIMESTAMP AT TIME ZONE 'Asia/Ho_Chi_Minh')::date,5)
            ON CONFLICT(user_id,usage_date) DO UPDATE SET used=5''', (accounts['manager']['user_id'],))
    body = {'project_id': pid, 'media_file_id': mid, 'is_minutes_requested': True,
            'requested_exports': ['TXT', 'SRT', 'VTT']}
    return body, headers


def callback(txn_ref, **changes):
    params = {
        'vnp_TmnCode': 'TESTCODE', 'vnp_TxnRef': txn_ref, 'vnp_Amount': '300000',
        'vnp_ResponseCode': '00', 'vnp_TransactionStatus': '00',
        'vnp_TransactionNo': '123456', 'vnp_PayDate': '20261111120000',
        'vnp_OrderInfo': 'Thanh toan xu ly am thanh',
    }
    params.update(changes)
    params['vnp_SecureHash'] = hmac.new(b'test-merchant-secret',
        urlencode(sorted(params.items())).encode(), hashlib.sha512).hexdigest()
    return params


def checkout(api, body, headers):
    response = api.post('/api/payments/create', headers=headers, json=body)
    assert response.status_code == 201, response.text
    return response.json()


def test_quote_uses_verified_duration_and_checkout_is_server_priced(api, accounts, billing):
    body, headers = order(api, accounts)
    response = api.post('/api/payments/quote', headers=headers, json=body)
    assert response.status_code == 200, response.text
    assert response.json()['amount'] == 3000
    assert response.json()['billable_minutes'] == 2
    assert api.post('/api/payments/create', headers=headers, json={**body, 'amount': 1}).status_code == 422
    payment = checkout(api, body, headers)
    params = parse_qs(urlsplit(payment['url']).query)
    assert params['vnp_Amount'] == ['300000']
    assert params['vnp_ReturnUrl'] == ['http://localhost:8000/api/payments/vnpay/return']
    received = params.pop('vnp_SecureHash')[0]
    data = urlencode(sorted((key, value[0]) for key, value in params.items()))
    assert received == hmac.new(b'test-merchant-secret', data.encode(), hashlib.sha512).hexdigest()
    assert checkout(api, body, headers)['payment_id'] == payment['payment_id']
    assert api.post(f"/api/projects/{body['project_id']}/jobs", headers=headers,
                    json={k: v for k, v in body.items() if k != 'project_id'}).status_code == 402


@pytest.mark.parametrize('change,expected', [
    ({'vnp_Amount': '100'}, '04'),
    ({'vnp_Amount': '-100'}, '04'),
    ({'vnp_Amount': 'invalid'}, '04'),
    ({'vnp_TmnCode': 'OTHER'}, '97'),
])
def test_ipn_rejects_wrong_amount_or_merchant(api, accounts, billing, change, expected):
    body, headers = order(api, accounts)
    payment = checkout(api, body, headers)
    result = api.get('/api/payments/vnpay/ipn', params=callback(payment['txn_ref'], **change))
    assert result.json()['RspCode'] == expected
    detail = api.get('/api/payments/' + payment['payment_id'], headers=headers).json()
    assert detail['vnp_payment_status'] == 'PENDING' and detail['job_id'] is None


def test_ipn_signature_and_return_url_cannot_forge_success(api, accounts, billing):
    body, headers = order(api, accounts)
    payment = checkout(api, body, headers)
    params = callback(payment['txn_ref'])
    params['vnp_ResponseCode'] = '24'
    assert api.get('/api/payments/vnpay/ipn', params=params).json()['RspCode'] == '97'
    returned = api.get('/api/payments/by-reference/' + payment['txn_ref'],
                       headers=headers, params=callback(payment['txn_ref']))
    assert returned.status_code == 200 and returned.json()['vnp_payment_status'] == 'PENDING'
    assert api.get('/api/payments/' + payment['payment_id'], headers=headers).json()['vnp_payment_status'] == 'PENDING'
    duplicate = urlencode(list(callback(payment['txn_ref']).items()) + [('vnp_Amount', '1')])
    assert api.get('/api/payments/vnpay/ipn?' + duplicate).json()['RspCode'] == '97'


def test_success_creates_one_job_and_retry_does_not_charge_again(api, accounts, billing):
    from app.core.db import connection, one
    body, headers = order(api, accounts)
    payment = checkout(api, body, headers)
    params = callback(payment['txn_ref'])
    assert api.get('/api/payments/vnpay/ipn', params=params).json()['RspCode'] == '00'
    assert api.get('/api/payments/vnpay/ipn', params=params).json()['RspCode'] == '02'
    detail = api.get('/api/payments/' + payment['payment_id'], headers=headers).json()
    assert detail['vnp_payment_status'] == 'SUCCESS' and detail['job_id']
    first = api.post('/api/payments/' + payment['payment_id'] + '/start', headers=headers)
    second = api.post('/api/payments/' + payment['payment_id'] + '/start', headers=headers)
    assert first.status_code == second.status_code == 200
    assert first.json()['job_id'] == second.json()['job_id'] == detail['job_id']
    with connection() as conn:
        assert one(conn, 'SELECT count(*) AS n FROM processing_job WHERE media_file_id=%s', (body['media_file_id'],))['n'] == 1
        conn.execute("UPDATE processing_job SET job_status_code='RUNNING' WHERE job_id=%s", (detail['job_id'],))
        conn.execute("UPDATE processing_job SET job_status_code='FAILED' WHERE job_id=%s", (detail['job_id'],))
    retry = api.post('/api/jobs/' + detail['job_id'] + '/retry', headers=headers)
    assert retry.status_code == 200 and retry.json()['job_status_code'] == 'QUEUED'
    assert api.post('/api/jobs/' + detail['job_id'] + '/cancel', headers=headers).status_code == 200
    mismatch = {k: v for k, v in body.items() if k != 'project_id'}
    mismatch.update(payment_id=payment['payment_id'], requested_exports=['TXT'])
    assert api.post(f"/api/projects/{body['project_id']}/jobs", headers=headers, json=mismatch).status_code == 409


def test_paid_order_survives_revoked_access_and_can_resume_without_new_payment(api, accounts, billing):
    from app.core.db import connection
    body, headers = order(api, accounts)
    payment = checkout(api, body, headers)
    with connection() as conn:
        conn.execute('UPDATE project SET deleted_at=now() WHERE project_id=%s', (body['project_id'],))
    assert api.get('/api/payments/vnpay/ipn', params=callback(payment['txn_ref'])).json()['RspCode'] == '00'
    detail = api.get('/api/payments/' + payment['payment_id'], headers=headers).json()
    assert detail['vnp_payment_status'] == 'SUCCESS' and detail['job_id'] is None
    assert api.post('/api/payments/' + payment['payment_id'] + '/start', headers=headers).status_code == 404
    with connection() as conn:
        conn.execute('UPDATE project SET deleted_at=NULL WHERE project_id=%s', (body['project_id'],))
    assert api.post('/api/payments/' + payment['payment_id'] + '/start', headers=headers).status_code == 200


def test_failed_payment_never_starts_job_and_history_is_private(api, accounts, billing):
    body, headers = order(api, accounts)
    payment = checkout(api, body, headers)
    params = callback(payment['txn_ref'], vnp_TransactionStatus='02')
    assert api.post('/api/payments/vnpay/ipn', data=params).json()['RspCode'] == '00'
    detail = api.get('/api/payments/' + payment['payment_id'], headers=headers).json()
    assert detail['vnp_payment_status'] == 'FAILED' and detail['job_id'] is None
    assert api.post('/api/payments/' + payment['payment_id'] + '/start', headers=headers).status_code == 402
    other = accounts['outsider']['headers']
    assert api.get('/api/payments/' + payment['payment_id'], headers=other).status_code == 404
    assert api.post('/api/payments/' + payment['payment_id'] + '/start', headers=other).status_code == 404
    assert api.post('/api/payments/create', headers=other, json=body).status_code == 404
    assert payment['payment_id'] not in [row['payment_id'] for row in api.get('/api/payments/history', headers=other).json()['items']]
    assert payment['payment_id'] in [row['payment_id'] for row in api.get('/api/payments/history?status=FAILED', headers=headers).json()['items']]


def test_concurrent_ipns_commit_once(api, accounts, billing):
    from app.core.db import connection, one
    body, headers = order(api, accounts)
    payment = checkout(api, body, headers)
    with ThreadPoolExecutor(max_workers=2) as pool:
        responses = list(pool.map(lambda _: api.get('/api/payments/vnpay/ipn', params=callback(payment['txn_ref'])).json(), range(2)))
    assert sorted(response['RspCode'] for response in responses) == ['00', '02']
    with connection() as conn:
        assert one(conn, 'SELECT count(*) AS n FROM processing_job WHERE media_file_id=%s', (body['media_file_id'],))['n'] == 1


def test_backend_return_confirms_once_and_redirects_to_frontend(api, accounts, billing):
    from app.core.db import connection, one
    body, headers = order(api, accounts)
    payment = checkout(api, body, headers)
    for _ in range(2):
        response = api.get('/api/payments/vnpay/return', params=callback(payment['txn_ref']), follow_redirects=False)
        assert response.status_code == 303
        assert response.headers['location'] == 'http://localhost:8080/payment-result?vnp_TxnRef=' + payment['txn_ref']
    assert api.get('/api/payments/vnpay/ipn', params=callback(payment['txn_ref'])).json()['RspCode'] == '02'
    detail = api.get('/api/payments/' + payment['payment_id'], headers=headers).json()
    assert detail['vnp_payment_status'] == 'SUCCESS' and detail['job_id']
    with connection() as conn:
        assert one(conn, 'SELECT count(*) AS n FROM processing_job WHERE media_file_id=%s', (body['media_file_id'],))['n'] == 1
        assert one(conn, "SELECT count(*) AS n FROM audit_log WHERE entity_id=%s AND action_name='PAYMENT_RETURN'",
                   (payment['payment_id'],))['n'] == 1


@pytest.mark.parametrize('invalid', ['signature', 'amount', 'merchant', 'unknown', 'duplicate', 'missing'])
def test_invalid_backend_returns_do_not_confirm_payment(api, accounts, billing, invalid):
    body, headers = order(api, accounts)
    payment = checkout(api, body, headers)
    changes = {'amount': {'vnp_Amount': '100'}, 'merchant': {'vnp_TmnCode': 'OTHER'},
               'unknown': {'vnp_TxnRef': 'UNKNOWN'}}.get(invalid, {})
    params = callback(payment['txn_ref'], **changes)
    if invalid == 'signature':
        params['vnp_ResponseCode'] = '24'
    if invalid == 'missing':
        params = {}
    query = urlencode(list(params.items()) + ([('vnp_Amount', '1')] if invalid == 'duplicate' else []))
    response = api.get('/api/payments/vnpay/return?' + query, follow_redirects=False)
    assert response.status_code == 303
    assert 'vnp_ResponseCode' not in response.headers['location']
    detail = api.get('/api/payments/' + payment['payment_id'], headers=headers).json()
    assert detail['vnp_payment_status'] == 'PENDING' and detail['job_id'] is None


def test_failed_backend_return_never_starts_job(api, accounts, billing):
    body, headers = order(api, accounts)
    payment = checkout(api, body, headers)
    response = api.get('/api/payments/vnpay/return',
                       params=callback(payment['txn_ref'], vnp_ResponseCode='24', vnp_TransactionStatus='02'),
                       follow_redirects=False)
    assert response.status_code == 303
    detail = api.get('/api/payments/' + payment['payment_id'], headers=headers).json()
    assert detail['vnp_payment_status'] == 'FAILED' and detail['job_id'] is None
    assert api.post('/api/payments/' + payment['payment_id'] + '/start', headers=headers).status_code == 402


def test_concurrent_return_and_ipn_confirm_and_start_only_once(api, accounts, billing):
    from app.core.db import connection, one
    body, headers = order(api, accounts)
    payment = checkout(api, body, headers)
    params = callback(payment['txn_ref'])

    def call(kind):
        if kind == 'return':
            result = api.get('/api/payments/vnpay/return', params=params, follow_redirects=False)
            assert result.status_code == 303
        else:
            result = api.get('/api/payments/vnpay/ipn', params=params) if kind == 'get' else api.post('/api/payments/vnpay/ipn', data=params)
            assert result.json()['RspCode'] in ('00', '02')

    with ThreadPoolExecutor(max_workers=4) as pool:
        list(pool.map(call, ['return', 'get', 'return', 'post']))
    detail = api.get('/api/payments/' + payment['payment_id'], headers=headers).json()
    assert detail['vnp_payment_status'] == 'SUCCESS' and detail['job_id']
    with connection() as conn:
        assert one(conn, 'SELECT count(*) AS n FROM processing_job WHERE media_file_id=%s', (body['media_file_id'],))['n'] == 1
        assert one(conn, "SELECT count(*) AS n FROM audit_log WHERE entity_id=%s AND action_name IN ('PAYMENT_RETURN','PAYMENT_IPN')",
                   (payment['payment_id'],))['n'] == 1


def test_double_checkout_and_start_reuse_payment_and_job(api, accounts, billing):
    from app.core.db import connection, one
    body, headers = order(api, accounts)
    with ThreadPoolExecutor(max_workers=2) as pool:
        payments = list(pool.map(lambda _: checkout(api, body, headers), range(2)))
    assert payments[0] == payments[1]
    payment_id = payments[0]['payment_id']
    with connection() as conn:
        assert one(conn, 'SELECT count(*) AS n FROM payment WHERE media_file_id=%s', (body['media_file_id'],))['n'] == 1
        conn.execute("UPDATE payment SET vnp_payment_status='SUCCESS' WHERE payment_id=%s", (payment_id,))
    with ThreadPoolExecutor(max_workers=2) as pool:
        responses = list(pool.map(lambda _: api.post('/api/payments/' + payment_id + '/start', headers=headers), range(2)))
    assert all(response.status_code == 200 for response in responses)
    assert responses[0].json()['job_id'] == responses[1].json()['job_id']
    with connection() as conn:
        assert one(conn, 'SELECT count(*) AS n FROM processing_job WHERE media_file_id=%s', (body['media_file_id'],))['n'] == 1


@pytest.mark.parametrize('setting,value', [
    ('VNPAY_RETURN_URL', 'http://localhost:8080/payment-result'),
    ('VNPAY_RETURN_URL', '/api/payments/vnpay/return'),
    ('VNPAY_FRONTEND_RETURN_URL', 'http://localhost:8000/api/payments/vnpay/return'),
    ('VNPAY_FRONTEND_RETURN_URL', 'javascript:alert(1)'),
])
def test_invalid_return_configuration_rejects_checkout(api, accounts, billing, monkeypatch, setting, value):
    from app.core import config
    body, headers = order(api, accounts)
    monkeypatch.setattr(config, setting, value)
    assert api.post('/api/payments/create', headers=headers, json=body).status_code == 503


def test_missing_configuration_fails_before_taking_payment(api, accounts, billing, monkeypatch):
    from app.core import config
    body, headers = order(api, accounts)
    monkeypatch.setattr(config, 'VNPAY_HASH_SECRET', '')
    assert api.post('/api/payments/create', headers=headers, json=body).status_code == 503


def test_changed_prices_do_not_reuse_a_checkout_with_a_different_amount(api, accounts, billing, monkeypatch):
    from app.core import config
    body, headers = order(api, accounts)
    payment = checkout(api, body, headers)
    monkeypatch.setattr(config, 'VNPAY_TRANSCRIBE_VND_PER_MINUTE', 2000)
    assert api.post('/api/payments/quote', headers=headers, json=body).json()['amount'] == 5000
    response = api.post('/api/payments/create', headers=headers, json=body)
    assert response.status_code == 409
    assert api.get('/api/payments/' + payment['payment_id'], headers=headers).json()['amount'] == 3000


def test_vnpay_helper_handles_vietnamese_and_rejects_modified_params():
    from app.payment_vnpay import VNPay
    client = VNPay('TESTCODE', 'test-merchant-secret', 'https://sandbox.vnpayment.vn/paymentv2/vpcpay.html', 'http://localhost:8080/payment-result')
    url = client.create_payment_url({'amount': 3000, 'txn_ref': 'REF1', 'order_info': 'Biên bản cuộc họp', 'ip_addr': '127.0.0.1'})
    params = {key: values[0] for key, values in parse_qs(urlsplit(url).query).items()}
    assert client.verify_ipn(params)
    params['vnp_Amount'] = '100'
    assert not client.verify_ipn(params)


def test_payment_ipn_has_distinct_openapi_operation_ids():
    from app.main import app
    path = app.openapi()['paths']['/api/payments/vnpay/ipn']
    assert path['get']['operationId'] != path['post']['operationId']
