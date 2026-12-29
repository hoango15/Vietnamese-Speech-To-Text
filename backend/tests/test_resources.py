from concurrent.futures import ThreadPoolExecutor
from datetime import timedelta
from uuid import uuid4

import pytest

from .test_jobs import uploaded
from .test_payments import billing, callback


def summary(api, headers):
    response = api.get('/api/payments/resources', headers=headers)
    assert response.status_code == 200, response.text
    return response.json()


def source(api, accounts, duration=60000, personal=True):
    from app.core.db import connection
    pid, mid, headers = uploaded(api, accounts)
    with connection() as conn:
        conn.execute('UPDATE media_file SET duration_ms=%s WHERE media_file_id=%s', (duration, mid))
        if personal:
            conn.execute("UPDATE project SET project_scope='PERSONAL',project_type='AUDIO',company_id=NULL WHERE project_id=%s", (pid,))
    return {'project_id': pid, 'media_file_id': mid, 'is_minutes_requested': True}, headers


def start(api, body, headers):
    return api.post('/api/projects/' + body['project_id'] + '/jobs', headers=headers,
                    json={k: v for k, v in body.items() if k != 'project_id'})


def exhaust_free(api, account):
    from app.core.db import connection
    data = summary(api, account['headers'])
    with connection() as conn:
        conn.execute('''INSERT INTO resource_daily_usage(user_id,usage_date,used) VALUES (%s,%s,%s)
            ON CONFLICT(user_id,usage_date) DO UPDATE SET used=EXCLUDED.used''',
            (account['user_id'], data['usage_date'], data['free_daily_limit']))


def fund(api, account, amount, company=False):
    from app.core.db import connection
    wallet = summary(api, account['headers'])['company' if company else 'personal']
    with connection() as conn:
        conn.execute('UPDATE resource_wallet SET balance=%s WHERE wallet_id=%s', (amount, wallet['wallet_id']))
    return wallet['wallet_id']


def topup(api, headers, code='personal_starter', request_id=None):
    response = api.post('/api/payments/topup', headers=headers,
                        json={'package_code': code, 'request_id': request_id or str(uuid4())})
    assert response.status_code == 201, response.text
    return response.json()


def test_explicit_paid_processing_uses_wallet_without_spending_free_quota(api, accounts, billing, monkeypatch):
    monkeypatch.setenv('DEEPGRAM_API_KEY', 'test-deepgram')
    monkeypatch.setenv('COLAB_NGROK_URL', 'https://colab.example.test')
    body, headers = source(api, accounts)
    fund(api, accounts['manager'], 200)
    before = summary(api, headers)
    url = '/api/payments/resources/quote'
    paid = {**body, 'billing_mode': 'paid'}
    quote = api.post(url, headers=headers, json=paid).json()
    assert quote['is_free'] is False and quote['can_start'] and quote['cost_credits'] > 0
    assert quote['asr_model'] == 'deepgram-nova-3'
    assert start(api, paid, headers).status_code == 402
    assert summary(api, headers)['personal']['balance'] == before['personal']['balance']
    created = start(api, {**paid, 'confirmed_credits': quote['cost_credits']}, headers)
    assert created.status_code == 201 and created.json()['asr_model_name'] == 'deepgram-nova-3'
    after = summary(api, headers)
    assert after['free_remaining'] == before['free_remaining']
    assert after['personal']['balance'] == before['personal']['balance'] - quote['cost_credits']

    long_file, headers = source(api, accounts, duration=51 * 60000)
    free = {**long_file, 'billing_mode': 'free'}
    assert api.post(url, headers=headers, json=free).status_code == 422
    assert start(api, free, headers).status_code == 422
    assert summary(api, headers)['personal']['balance'] == after['personal']['balance']

    eligible, headers = source(api, accounts)
    free = {**eligible, 'billing_mode': 'free'}
    assert api.post(url, headers=headers, json=free).json()['asr_model'] == 'colab-whisper'
    created = start(api, free, headers)
    assert created.status_code == 201 and created.json()['asr_model_name'] == 'colab-whisper'


def test_admin_catalog_and_idempotent_manual_credit(api, accounts):
    admin, member = accounts['admin']['headers'], accounts['member']['headers']
    initial = summary(api, member)['personal']['balance']
    code = 'test-' + uuid4().hex
    route = '/api/payments/admin/packages/' + code
    body = {'name':'Test service','audience':'PERSONAL','package_kind':'SERVICE','amount_vnd':12000,'enabled':True}
    assert api.put(route, headers=member, json=body).status_code == 403
    assert api.put(route, headers=admin, json=body).status_code == 200
    catalog = api.get('/api/payments/packages',headers=member).json()['items']
    assert next(p for p in catalog if p['code']==code)['credits'] == 48000
    assert api.put(route,headers=admin,json={**body,'enabled':False}).status_code == 200
    assert code not in {p['code'] for p in api.get('/api/payments/packages',headers=member).json()['items']}

    payload = {'user_id':accounts['member']['user_id'],'amount':1234,'reason':'Test manual credit','request_id':str(uuid4())}
    endpoint = '/api/payments/admin/credits'
    assert api.post(endpoint,headers=member,json=payload).status_code == 403
    for _ in range(2):
        response = api.post(endpoint,headers=admin,json=payload)
        assert response.status_code == 200, response.text
        assert response.json()['balance'] == initial + 1234
    assert summary(api,member)['personal']['balance'] == initial + 1234
    history = api.get('/api/payments/admin/credit-history', headers=admin, params={'q':accounts['member']['email']})
    assert history.status_code == 200, history.text
    assert len([item for item in history.json()['items'] if item['reason']=='Test manual credit']) == 1


def test_admin_gift_credits_company_wallet_once(api, accounts):
    admin, owner, member = (accounts[key] for key in ('admin', 'manager', 'member'))
    before = summary(api, owner['headers'])
    endpoint = '/api/payments/admin/credits'
    payload = {'user_id': owner['user_id'], 'company_id': owner['company_id'], 'amount': 1234,
               'reason': 'Company gift', 'request_id': str(uuid4())}

    assert api.post(endpoint, headers=owner['headers'], json=payload).status_code == 403
    assert api.post(endpoint, headers=admin['headers'], json={
        **payload, 'user_id': member['user_id'],
    }).status_code == 409
    expected = before['company']['balance'] + 1234
    for _ in range(2):
        response = api.post(endpoint, headers=admin['headers'], json=payload)
        assert response.status_code == 200, response.text
        assert response.json()['balance'] == expected
    assert api.post(endpoint, headers=admin['headers'], json={
        **payload, 'company_id': None,
    }).status_code == 409
    assert summary(api, owner['headers'])['personal']['balance'] == before['personal']['balance']
    history = api.get('/api/payments/admin/credit-history', headers=admin['headers'], params={'q': owner['email']})
    gifts = [item for item in history.json()['items'] if item['reason'] == 'Company gift']
    assert len(gifts) == 1
    assert gifts[0]['company_name'] == before['company']['company_name']


def test_package_catalog_uses_personal_four_and_business_ten(api, accounts, billing):
    response = api.get('/api/payments/packages', headers=accounts['manager']['headers'])
    assert response.status_code == 200
    packages = {p['code']: p for p in response.json()['items']}
    assert packages['personal_plus']['amount_vnd'] == 100000
    assert packages['personal_plus']['credits'] == 400000
    assert packages['personal_plus']['video_hours'] == 40
    assert packages['business_growth']['amount_vnd'] == 1000000
    assert packages['business_growth']['credits'] == 10000000
    assert packages['business_growth']['video_hours'] == 1000
    assert len([p for p in packages.values() if p['audience'] == 'PERSONAL']) == 6
    assert len([p for p in packages.values() if p['audience'] == 'BUSINESS']) == 6
    assert packages['personal_day']['video_hours'] == 24
    assert packages['business_year']['video_hours'] == 8760


def test_first_five_owner_runs_are_free_then_balance_is_required(api, accounts, billing):
    from app.core.db import connection, one
    for _ in range(5):
        body, headers = source(api, accounts)
        assert start(api, body, headers).status_code == 201
    body, headers = source(api, accounts)
    assert start(api, body, headers).status_code == 402
    data = summary(api, headers)
    assert data['free_used'] == 5 and data['free_remaining'] == 0
    assert data['free_max_minutes'] == 50 and data['personal']['balance'] == 0
    with connection() as conn:
        assert one(conn, "SELECT count(*) AS n FROM resource_entry WHERE user_id=%s AND entry_kind='FREE'",
                   (accounts['manager']['user_id'],))['n'] == 5
        assert one(conn, 'SELECT count(*) AS n FROM processing_job WHERE media_file_id=%s', (body['media_file_id'],))['n'] == 0


@pytest.mark.parametrize('duration,is_free,cost', [(3000000, True, 0), (3000001, False, 8334), (36000000, False, 100000)])
def test_duration_boundary_and_exact_ten_hour_price(api, accounts, billing, duration, is_free, cost):
    body, headers = source(api, accounts, duration)
    response = api.post('/api/payments/resources/quote', headers=headers, json=body)
    assert response.status_code == 200, response.text
    assert response.json()['is_free'] is is_free
    assert response.json()['cost_credits'] == cost
    result = start(api, body, headers)
    assert result.status_code == (201 if is_free else 402)
    assert summary(api, headers)['free_used'] == (1 if is_free else 0)


def test_previous_day_quota_does_not_consume_today(api, accounts, billing):
    from app.core.db import connection
    body, headers = source(api, accounts)
    data = summary(api, headers)
    from datetime import date
    yesterday = date.fromisoformat(data['usage_date']) - timedelta(days=1)
    with connection() as conn:
        conn.execute('INSERT INTO resource_daily_usage(user_id,usage_date,used) VALUES (%s,%s,3)',
                     (accounts['manager']['user_id'], yesterday))
    assert start(api, body, headers).status_code == 201
    assert summary(api, headers)['free_remaining'] == 4


def test_topup_callbacks_credit_once_without_starting_a_job(api, accounts, billing):
    from app.core.db import connection, one
    headers = accounts['manager']['headers']
    payment = topup(api, headers)
    wrong = callback(payment['txn_ref'], vnp_Amount='100')
    assert api.get('/api/payments/vnpay/ipn', params=wrong).json()['RspCode'] == '04'
    assert summary(api, headers)['personal']['balance'] == 0
    params = callback(payment['txn_ref'], vnp_Amount='5000000')

    def confirm(kind):
        if kind == 'return':
            response = api.get('/api/payments/vnpay/return', params=params, follow_redirects=False)
            assert response.status_code == 303
        else:
            response = api.get('/api/payments/vnpay/ipn', params=params)
            assert response.json()['RspCode'] in ('00', '02')

    with ThreadPoolExecutor(max_workers=3) as pool:
        list(pool.map(confirm, ['return', 'ipn', 'return']))
    assert summary(api, headers)['personal']['balance'] == 200000
    detail = api.get('/api/payments/' + payment['payment_id'], headers=headers).json()
    assert detail['payment_kind'] == 'TOPUP' and detail['credit_amount'] == 200000 and detail['job_id'] is None
    assert api.post('/api/payments/' + payment['payment_id'] + '/start', headers=headers).status_code == 422
    with connection() as conn:
        assert one(conn, 'SELECT count(*) AS n FROM resource_entry WHERE payment_id=%s', (payment['payment_id'],))['n'] == 1


def test_topup_request_replay_is_idempotent_and_rejects_different_package(api, accounts, billing):
    from app.core.db import connection, one
    headers = accounts['manager']['headers']
    request_id = str(uuid4())
    with ThreadPoolExecutor(max_workers=2) as pool:
        payments = list(pool.map(lambda _: topup(api, headers, request_id=request_id), range(2)))
    assert payments[0] == payments[1]
    result = api.post('/api/payments/topup', headers=headers,
                      json={'package_code': 'personal_plus', 'request_id': request_id})
    assert result.status_code == 409
    with connection() as conn:
        assert one(conn, 'SELECT count(*) AS n FROM payment WHERE topup_request_id=%s', (request_id,))['n'] == 1


def test_business_topup_is_owner_only_and_shared_with_current_members(api, accounts, billing):
    from app.core.db import connection
    owner = accounts['manager']
    member = accounts['member']
    assert api.post('/api/payments/topup', headers=member['headers'],
                    json={'package_code': 'business_team', 'request_id': str(uuid4())}).status_code == 403
    payment = topup(api, owner['headers'], 'business_team')
    assert api.get('/api/payments/vnpay/ipn', params=callback(payment['txn_ref'], vnp_Amount='50000000')).json()['RspCode'] == '00'
    assert summary(api, owner['headers'])['company']['balance'] == 5000000
    assert summary(api, member['headers'])['company']['balance'] == 5000000
    assert summary(api, owner['headers'])['personal']['balance'] == 0
    assert summary(api, accounts['other_manager']['headers'])['company']['balance'] == 0
    with connection() as conn:
        conn.execute('UPDATE app_user SET company_id=NULL WHERE user_id=%s', (member['user_id'],))
    assert summary(api, member['headers'])['company'] is None


def test_company_points_cannot_pay_for_a_personal_project(api, accounts, billing):
    body, headers = source(api, accounts)
    exhaust_free(api, accounts['manager'])
    fund(api, accounts['manager'], 100000, company=True)
    assert start(api, body, headers).status_code == 402
    assert summary(api, headers)['company']['balance'] == 100000


def test_concurrent_owner_runs_cannot_exceed_five_free_uses(api, accounts, billing):
    bodies = [source(api, accounts)[0] for _ in range(6)]
    headers = accounts['manager']['headers']
    with ThreadPoolExecutor(max_workers=4) as pool:
        responses = list(pool.map(lambda b: start(api, b, headers), bodies))
    assert sorted(r.status_code for r in responses) == [201] * 5 + [402]
    assert summary(api, headers)['free_used'] == 5


def test_concurrent_runs_cannot_overdraw_wallet(api, accounts, billing):
    from app.core.db import connection, one
    bodies = [source(api, accounts)[0] for _ in range(2)]
    headers = accounts['manager']['headers']
    exhaust_free(api, accounts['manager'])
    wallet_id = fund(api, accounts['manager'], 167)
    with ThreadPoolExecutor(max_workers=2) as pool:
        responses = list(pool.map(lambda b: start(api, b, headers), bodies))
    assert sorted(r.status_code for r in responses) == [201, 402]
    assert summary(api, headers)['personal']['balance'] == 0
    with connection() as conn:
        entry = one(conn, "SELECT count(*) AS n, sum(amount) AS total FROM resource_entry WHERE wallet_id=%s AND entry_kind='PROCESS'", (wallet_id,))
        assert entry['n'] == 1 and entry['total'] == -167


def test_failed_job_transaction_rolls_back_free_use(api, accounts, billing, monkeypatch):
    import app.api.jobs
    from app.core.db import connection, one
    body, headers = source(api, accounts)

    def fail(*args):
        raise RuntimeError('Controlled job event failure')

    monkeypatch.setattr(app.api.jobs, 'event', fail)
    assert start(api, body, headers).status_code == 503
    assert summary(api, headers)['free_used'] == 0
    with connection() as conn:
        assert one(conn, 'SELECT count(*) AS n FROM processing_job WHERE media_file_id=%s', (body['media_file_id'],))['n'] == 0


@pytest.mark.parametrize('paid', [False, True])
def test_cancel_returns_job_resources_once(api, accounts, billing, paid, monkeypatch):
    monkeypatch.setenv('DEEPGRAM_API_KEY', 'test-deepgram')
    body, headers = source(api, accounts)
    fund(api, accounts['manager'], 500)
    if paid:
        body = {**body, 'billing_mode': 'paid', 'confirmed_credits': 167}
    before = summary(api, headers)
    created = start(api, body, headers)
    assert created.status_code == 201, created.text
    job_id = created.json()['job_id']
    used = summary(api, headers)
    assert used['personal']['balance'] == 500 - (167 if paid else 0)
    assert used['free_used'] == before['free_used'] + (0 if paid else 1)
    route = f'/api/jobs/{job_id}/cancel'
    assert api.post(route, headers=headers).status_code == 200
    assert api.post(route, headers=headers).status_code == 409
    after = summary(api, headers)
    assert after['personal']['balance'] == 500
    assert after['free_used'] == before['free_used']
    usage = api.get('/api/payments/resources/usage', headers=headers).json()['items']
    assert [item['refunded_credits'] for item in usage if item['job_id'] == job_id] == [167 if paid else 0]


def test_retry_does_not_debit_points_twice(api, accounts, billing):
    from app.core.db import connection, one
    body, headers = source(api, accounts)
    exhaust_free(api, accounts['manager'])
    wallet_id = fund(api, accounts['manager'], 500)
    response = start(api, body, headers)
    assert response.status_code == 201, response.text
    job_id = response.json()['job_id']
    with connection() as conn:
        conn.execute("UPDATE processing_job SET job_status_code='RUNNING' WHERE job_id=%s", (job_id,))
        conn.execute("UPDATE processing_job SET job_status_code='FAILED' WHERE job_id=%s", (job_id,))
    assert api.post('/api/jobs/' + job_id + '/retry', headers=headers).status_code == 200
    assert summary(api, headers)['personal']['balance'] == 333
    with connection() as conn:
        assert one(conn, 'SELECT count(*) AS n FROM resource_entry WHERE wallet_id=%s', (wallet_id,))['n'] == 1


@pytest.mark.parametrize('extra', [{'amount': 1}, {'credit_amount': 999999999}, {'wallet_id': str(uuid4())}])
def test_client_cannot_override_topup_amount_or_wallet(api, accounts, billing, extra):
    assert api.post('/api/payments/topup', headers=accounts['manager']['headers'],
                    json={'package_code': 'personal_starter', 'request_id': str(uuid4()), **extra}).status_code == 422


def test_nonmember_admin_processes_without_spending_company_wallet(api, accounts, billing):
    body, _ = source(api, accounts, personal=False)
    admin = accounts['admin']
    exhaust_free(api, admin)
    fund(api, accounts['manager'], 500, company=True)
    quote = api.post('/api/payments/resources/quote', headers=admin['headers'], json=body)
    assert quote.status_code == 200 and quote.json()['unlimited'] and quote.json()['cost_credits'] == 0
    assert start(api, body, admin['headers']).status_code == 201
    assert summary(api, accounts['manager']['headers'])['company']['balance'] == 500


def test_company_members_compete_for_shared_balance(api, accounts, billing):
    from app.core.db import connection
    bodies = [source(api, accounts, personal=False)[0] for _ in range(2)]
    members = [accounts['member'], accounts['outsider']]
    for body, member in zip(bodies, members):
        response = api.post('/api/projects/' + body['project_id'] + '/members', headers=accounts['manager']['headers'],
                            json={'email': member['email'], 'permission': 'EDITOR'})
        assert response.status_code == 201, response.text
        exhaust_free(api, member)
    fund(api, accounts['manager'], 167, company=True)
    with ThreadPoolExecutor(max_workers=2) as pool:
        responses = list(pool.map(lambda pair: start(api, pair[0], pair[1]['headers']), zip(bodies, members)))
    assert sorted(r.status_code for r in responses) == [201, 402]
    assert summary(api, accounts['manager']['headers'])['company']['balance'] == 0
    with connection() as conn:
        conn.execute('UPDATE app_user SET company_projects_enabled=false WHERE user_id=%s', (members[0]['user_id'],))
    assert summary(api, members[0]['headers'])['company'] is None


def test_failed_paid_job_rolls_back_points_and_ledger(api, accounts, billing, monkeypatch):
    import app.api.jobs
    from app.core.db import connection, one
    body, headers = source(api, accounts)
    exhaust_free(api, accounts['manager'])
    wallet_id = fund(api, accounts['manager'], 500)

    def fail(*args):
        raise RuntimeError('Controlled job event failure')

    monkeypatch.setattr(app.api.jobs, 'event', fail)
    assert start(api, body, headers).status_code == 503
    assert summary(api, headers)['personal']['balance'] == 500
    with connection() as conn:
        assert one(conn, 'SELECT count(*) AS n FROM resource_entry WHERE wallet_id=%s', (wallet_id,))['n'] == 0
        assert one(conn, 'SELECT count(*) AS n FROM processing_job WHERE media_file_id=%s', (body['media_file_id'],))['n'] == 0


def test_duplicate_source_start_spends_only_once(api, accounts, billing):
    body, headers = source(api, accounts)
    exhaust_free(api, accounts['manager'])
    fund(api, accounts['manager'], 500)
    with ThreadPoolExecutor(max_workers=2) as pool:
        responses = list(pool.map(lambda _: start(api, body, headers), range(2)))
    assert sorted(r.status_code for r in responses) == [201, 409]
    assert summary(api, headers)['personal']['balance'] == 333


def test_topup_uses_order_snapshot_and_failed_signature_never_credits(api, accounts, billing, monkeypatch):
    from app.services import resources
    headers = accounts['manager']['headers']
    payment = topup(api, headers)
    params = callback(payment['txn_ref'], vnp_Amount='5000000')
    params['vnp_SecureHash'] = 'invalid'
    assert api.get('/api/payments/vnpay/ipn', params=params).json()['RspCode'] == '97'
    assert summary(api, headers)['personal']['balance'] == 0
    monkeypatch.setattr(resources, 'PACKAGES', ())
    assert api.get('/api/payments/vnpay/ipn', params=callback(payment['txn_ref'], vnp_Amount='5000000')).json()['RspCode'] == '00'
    assert summary(api, headers)['personal']['balance'] == 200000
