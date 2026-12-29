import hashlib
import hmac
import json
from concurrent.futures import ThreadPoolExecutor
from urllib.parse import parse_qs, urlsplit

import httpx
import pytest

from .test_payments import billing, callback, checkout, order
from .test_resources import summary, topup


QUERY_FIELDS = (
    'vnp_RequestId', 'vnp_Version', 'vnp_Command', 'vnp_TmnCode', 'vnp_TxnRef',
    'vnp_TransactionDate', 'vnp_CreateDate', 'vnp_IpAddr', 'vnp_OrderInfo',
)
REFUND_FIELDS = (
    'vnp_RequestId', 'vnp_Version', 'vnp_Command', 'vnp_TmnCode', 'vnp_TransactionType',
    'vnp_TxnRef', 'vnp_Amount', 'vnp_TransactionNo', 'vnp_TransactionDate', 'vnp_CreateBy',
    'vnp_CreateDate', 'vnp_IpAddr', 'vnp_OrderInfo',
)
RESPONSE_FIELDS = (
    'vnp_ResponseId', 'vnp_Command', 'vnp_ResponseCode', 'vnp_Message', 'vnp_TmnCode',
    'vnp_TxnRef', 'vnp_Amount', 'vnp_BankCode', 'vnp_PayDate', 'vnp_TransactionNo',
    'vnp_TransactionType', 'vnp_TransactionStatus', 'vnp_OrderInfo',
)


def signature(params, fields):
    data = '|'.join(str(params.get(field, '')) for field in fields)
    return hmac.new(b'test-merchant-secret', data.encode(), hashlib.sha512).hexdigest()


@pytest.fixture
def gateway(monkeypatch, billing):
    from app.core import config

    url = 'https://sandbox.vnpayment.vn/merchant_webapi/api/transaction'
    monkeypatch.setattr(config, 'VNPAY_API_URL', url, raising=False)
    requests = []

    def install(*, changes=None, tamper=False, timeout=False, answer_type=None):
        def handle_request(transport, request):
            assert str(request.url) == url and request.method == 'POST'
            params = json.loads(request.content)
            refund = params['vnp_Command'] == 'refund'
            assert params['vnp_SecureHash'] == signature(params, REFUND_FIELDS if refund else QUERY_FIELDS)
            requests.append(params)
            if timeout:
                raise httpx.ReadTimeout('lost response')
            result = {
                'vnp_ResponseId': 'RESP123', 'vnp_Command': params['vnp_Command'],
                'vnp_ResponseCode': '00', 'vnp_Message': 'Successful request',
                'vnp_TmnCode': 'TESTCODE', 'vnp_TxnRef': params['vnp_TxnRef'], 'vnp_Amount': 5000000,
                'vnp_BankCode': 'NCB', 'vnp_PayDate': '20261121120300',
                'vnp_TransactionNo': 654321 if refund or answer_type == '02' else 123456,
                'vnp_TransactionType': answer_type or ('02' if refund else '01'),
                'vnp_TransactionStatus': '00', 'vnp_OrderInfo': params['vnp_OrderInfo'],
            }
            result.update(changes or {})
            result['vnp_SecureHash'] = signature(
                result, RESPONSE_FIELDS if refund else (*RESPONSE_FIELDS, 'vnp_PromotionCode', 'vnp_PromotionAmount'),
            )
            if tamper:
                result['vnp_Message'] = 'Modified result'
            return httpx.Response(200, json=result, request=request)

        monkeypatch.setattr(httpx.HTTPTransport, 'handle_request', handle_request)
        return requests

    return install


def payment_path(payment, action=''):
    return '/api/payments/' + payment['payment_id'] + action


def test_reconcile_recovers_topup_once_while_ipn_arrives(api, accounts, gateway):
    headers = accounts['manager']['headers']
    payment = topup(api, headers)
    requests = gateway()
    assert api.post(payment_path(payment, '/reconcile')).status_code == 401
    assert api.post(payment_path(payment, '/reconcile'), headers=accounts['outsider']['headers']).status_code == 404
    assert requests == []

    def reconcile():
        result = api.post(payment_path(payment, '/reconcile'), headers=headers)
        assert result.status_code == 200, result.text
        assert result.json()['vnp_payment_status'] == 'SUCCESS'

    with ThreadPoolExecutor(max_workers=3) as pool:
        query = pool.submit(reconcile)
        ipn = pool.submit(api.get, '/api/payments/vnpay/ipn',
                          params=callback(payment['txn_ref'], vnp_Amount='5000000'))
        duplicate = pool.submit(reconcile)
        query.result()
        duplicate.result()
        assert ipn.result().json()['RspCode'] in ('00', '02')
    assert summary(api, headers)['personal']['balance'] == 200000
    assert requests[0]['vnp_TransactionDate'] == parse_qs(urlsplit(payment['url']).query)['vnp_CreateDate'][0]


@pytest.mark.parametrize('changes,tamper', [
    ({}, True),
    ({'vnp_TmnCode': 'WRONG'}, False),
    ({'vnp_TxnRef': 'WRONG'}, False),
    ({'vnp_Amount': 100}, False),
    ({'vnp_TransactionNo': 0}, False),
    ({'vnp_Command': 'refund'}, False),
])
def test_reconcile_rejects_unbound_evidence(api, accounts, gateway, changes, tamper):
    headers = accounts['manager']['headers']
    payment = topup(api, headers)
    gateway(changes=changes, tamper=tamper)
    assert api.post(payment_path(payment, '/reconcile'), headers=headers).status_code == 502
    assert api.get(payment_path(payment), headers=headers).json()['vnp_payment_status'] == 'PENDING'
    assert summary(api, headers)['personal']['balance'] == 0


def test_reconcile_starts_legacy_processing_from_signed_success(api, accounts, gateway):
    body, headers = order(api, accounts)
    payment = checkout(api, body, headers)
    gateway(changes={'vnp_Amount': 300000})
    assert api.post(payment_path(payment, '/reconcile'), headers=headers).status_code == 200
    detail = api.get(payment_path(payment), headers=headers).json()
    assert detail['vnp_payment_status'] == 'SUCCESS'
    assert detail['job_id']
    assert api.post(payment_path(payment, '/refund'), headers=accounts['admin']['headers']).status_code == 409


def paid_topup(api, headers):
    payment = topup(api, headers)
    assert api.get('/api/payments/vnpay/ipn',
                   params=callback(payment['txn_ref'], vnp_Amount='5000000')).json()['RspCode'] == '00'
    return payment


def test_full_refund_is_admin_only_and_reserved_once(api, accounts, gateway):
    payer = accounts['manager']['headers']
    admin = accounts['admin']['headers']
    payment = paid_topup(api, payer)
    requests = gateway()
    path = payment_path(payment, '/refund')
    assert api.post(path, headers=payer).status_code == 403
    assert requests == []
    with ThreadPoolExecutor(max_workers=3) as pool:
        results = list(pool.map(lambda _: api.post(path, headers=admin), range(3)))
    assert all(result.status_code == 200 for result in results)
    assert len(requests) == 1 and requests[0]['vnp_Amount'] == '5000000'
    assert requests[0]['vnp_TransactionNo'] == '123456'
    assert api.post(path, headers=admin).json()['refund_status'] == 'SUCCESS'
    assert summary(api, payer)['personal']['balance'] == 0
    assert api.get(payment_path(payment), headers=payer).json()['refund_status'] == 'SUCCESS'


def test_uncertain_refund_stays_held_and_can_reconcile_without_resending(api, accounts, gateway):
    payer = accounts['manager']['headers']
    admin = accounts['admin']['headers']
    payment = paid_topup(api, payer)
    requests = gateway(timeout=True)
    path = payment_path(payment, '/refund')
    assert api.post(path, headers=admin).json()['refund_status'] == 'IN_REVIEW'
    assert api.post(path, headers=admin).json()['refund_status'] == 'IN_REVIEW'
    assert len(requests) == 1
    assert summary(api, payer)['personal']['balance'] == 0
    gateway(answer_type='02')
    result = api.post(payment_path(payment, '/reconcile'), headers=admin)
    assert result.status_code == 200, result.text
    assert result.json()['refund_status'] == 'SUCCESS'
    assert summary(api, payer)['personal']['balance'] == 0


def test_signed_refund_rejection_releases_points_once(api, accounts, gateway):
    payer = accounts['manager']['headers']
    admin = accounts['admin']['headers']
    payment = paid_topup(api, payer)
    requests = gateway(changes={'vnp_TransactionStatus': '09'})
    path = payment_path(payment, '/refund')
    assert api.post(path, headers=admin).json()['refund_status'] == 'FAILED'
    assert api.post(path, headers=admin).json()['refund_status'] == 'FAILED'
    assert len(requests) == 1
    assert summary(api, payer)['personal']['balance'] == 200000


def test_refund_requires_remaining_wallet_points(api, accounts, gateway):
    from app.core.db import connection

    payer = accounts['manager']['headers']
    payment = paid_topup(api, payer)
    wallet = summary(api, payer)['personal']['wallet_id']
    with connection() as conn:
        conn.execute('UPDATE resource_wallet SET balance=balance-1 WHERE wallet_id=%s', (wallet,))
    requests = gateway()
    result = api.post(payment_path(payment, '/refund'), headers=accounts['admin']['headers'])
    assert result.status_code == 409
    assert requests == []
