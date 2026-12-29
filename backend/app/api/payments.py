"""Server-priced VNPAY orders with backend Return/IPN handling adapted from HKDN_."""
import logging
from threading import Lock
from time import monotonic
from datetime import datetime, timedelta, timezone
from ipaddress import ip_address
from re import fullmatch
from typing import Literal
from uuid import UUID, uuid4
from urllib.parse import parse_qs, urlencode, urlsplit, urlunsplit

import psycopg
from pydantic import Field
from fastapi import APIRouter, BackgroundTasks, Depends, HTTPException, Query, Request
from fastapi.responses import RedirectResponse
from psycopg.types.json import Jsonb

from . import jobs
from .auth import StrictBody
from .jobs import JobBody, billing_asr_model, create_job, job_data, prepare_job
from ..core import config
from ..core.access import visible_project_ids
from ..core.db import all_rows, audit, connection, one
from ..core.security import current_user, require_role
from ..payment_vnpay import VNPay, VNPayEvidenceError
from ..services import resources

router = APIRouter(prefix='/payments', tags=['Thanh toán'])


class PaymentCreateRequest(JobBody):
    project_id: UUID
    payment_id: None = None


class TopupRequest(StrictBody):
    package_code: str
    request_id: UUID


def vnpay_client():
    if not config.VNPAY_ENABLED:
        raise HTTPException(503, 'Thanh toán VNPAY chưa được bật')
    if not all((config.VNPAY_TMN_CODE, config.VNPAY_HASH_SECRET, config.VNPAY_RETURN_URL,
                config.VNPAY_FRONTEND_RETURN_URL)):
        raise HTTPException(503, 'Chưa cấu hình mã merchant, khóa ký hoặc URL trả về VNPAY')
    try:
        gateway = urlsplit(config.VNPAY_URL)
        callback = urlsplit(config.VNPAY_RETURN_URL)
        frontend = urlsplit(config.VNPAY_FRONTEND_RETURN_URL)
    except ValueError:
        raise HTTPException(503, 'URL thanh toán VNPAY không hợp lệ')
    if (gateway.scheme != 'https' or not gateway.netloc
            or callback.scheme not in ('http', 'https') or not callback.netloc
            or callback.path != '/api/payments/vnpay/return' or callback.query or callback.fragment
            or frontend.scheme not in ('http', 'https') or not frontend.netloc
            or frontend.path == '/api/payments/vnpay/return'):
        raise HTTPException(503, 'URL thanh toán VNPAY không hợp lệ')
    return VNPay(config.VNPAY_TMN_CODE, config.VNPAY_HASH_SECRET, config.VNPAY_URL, config.VNPAY_RETURN_URL)


def job_options(body):
    return JobBody.model_validate(body.model_dump(include=set(JobBody.model_fields))).model_dump(
        mode='json', exclude={'payment_id','confirmed_credits','admin_asr_provider','billing_mode'})


def quote_data(conn, user, body):
    media, kind, _ = prepare_job(conn, user, body.project_id, body)
    if kind != 'TRANSCRIBE':
        raise HTTPException(422, 'Thanh toán chỉ áp dụng xử lý âm thanh hoặc video')
    duration = media['duration_ms']
    if not duration or duration <= 0:
        raise HTTPException(422, 'Tệp chưa có thời lượng hợp lệ để tính phí')
    if config.VNPAY_TRANSCRIBE_VND_PER_MINUTE < 100 or config.VNPAY_MINUTES_VND_PER_MINUTE < 0:
        raise HTTPException(503, 'Đơn giá xử lý chưa hợp lệ')
    units = (duration + 59999) // 60000
    base = units * config.VNPAY_TRANSCRIBE_VND_PER_MINUTE
    minutes = units * config.VNPAY_MINUTES_VND_PER_MINUTE if body.is_minutes_requested else 0
    return {'amount': base + minutes, 'currency': 'VND', 'billable_minutes': units,
            'duration_ms': duration, 'base_amount': base, 'minutes_amount': minutes, 'file_name': media['file_name']}


def public_payment(row):
    # The signed checkout URL is returned only by the create endpoint.
    internal = {'payment_url', 'refund_request_id', 'refund_requested_by', 'refund_response_id'}
    return {key: value for key, value in row.items() if key not in internal}


@router.get('/packages')
def package_catalog(user=Depends(current_user)):
    with connection() as conn:
        return {'items': resources.packages(conn)}


# Short-lived demo sessions for the single API process. Never create a payment or wallet entry.
_demos = {}
_demo_lock = Lock()


class DemoRequest(StrictBody):
    package_code: str = Field(min_length=1, max_length=120)


def _demo_state(token, confirm=False):
    with _demo_lock:
        demo = _demos.get(token)
        if not demo or demo['deadline'] <= monotonic():
            _demos.pop(token, None)
            raise HTTPException(410, 'Mã QR đã hết hạn hoặc không tồn tại')
        if confirm:
            demo['confirmed'] = True
        return {'name': demo['name'], 'amount': demo['amount'], 'confirmed': demo['confirmed'],
                'seconds': max(0, int(demo['deadline'] - monotonic() + 0.999))}


@router.post('/demo-qr')
def create_demo(body: DemoRequest, user=Depends(current_user)):
    with connection() as conn:
        item = resources.package(body.package_code, conn)
    token = uuid4()
    with _demo_lock:
        now = monotonic()
        while _demos and next(iter(_demos.values()))['deadline'] <= now:
            del _demos[next(iter(_demos))]
        if len(_demos) >= 2000:
            raise HTTPException(429, 'Quá nhiều mã thử đang hoạt động')
        _demos[token] = dict(name=item['name'], amount=item['amount_vnd'], confirmed=False, deadline=now+300)
    return {'token': token, **_demo_state(token)}


@router.get('/demo-qr/{token}')
def read_demo(token: UUID):
    return _demo_state(token)


@router.post('/demo-qr/{token}/confirm')
def confirm_demo(token: UUID):
    return _demo_state(token, confirm=True)


class ManagedPackage(StrictBody):
    name: str = Field(min_length=1, max_length=120)
    audience: Literal['PERSONAL','BUSINESS']
    package_kind: Literal['TOPUP','SERVICE']
    amount_vnd: int = Field(ge=1000, le=100000000)
    enabled: bool


class ManualCredit(StrictBody):
    user_id: UUID
    company_id: UUID | None = None
    amount: int = Field(gt=0, le=1000000000)
    reason: str = Field(min_length=3, max_length=500)
    request_id: UUID


@router.get('/admin/packages')
def managed_packages(user=Depends(current_user)):
    require_role(user, 'ADMIN')
    with connection() as conn:
        return {'items': resources.packages(conn, include_disabled=True)}


@router.put('/admin/packages/{code}')
def save_managed_package(code: str, body: ManagedPackage, user=Depends(current_user)):
    require_role(user, 'ADMIN')
    if not fullmatch(r'[a-z0-9][a-z0-9_-]{2,47}', code):
        raise HTTPException(422, 'Mã gói cần 3–48 ký tự chữ thường, số, gạch ngang hoặc gạch dưới.')
    with connection() as conn:
        existing = next((p for p in resources.packages(conn, include_disabled=True) if p['code'] == code), None)
        if existing and existing['audience'] != body.audience:
            raise HTTPException(409, 'Tạo mã gói mới nếu muốn đổi loại ví.')
        saved = one(conn, '''INSERT INTO resource_package_override(code,name,audience,package_kind,amount_vnd,enabled)
            VALUES (%s,%s,%s,%s,%s,%s) ON CONFLICT (organization_id,code) DO UPDATE
            SET name=EXCLUDED.name,package_kind=EXCLUDED.package_kind,amount_vnd=EXCLUDED.amount_vnd,enabled=EXCLUDED.enabled
            WHERE resource_package_override.audience=EXCLUDED.audience RETURNING code''',
            (code,body.name,body.audience,body.package_kind,body.amount_vnd,body.enabled))
        if not saved:
            raise HTTPException(409, 'Mã gói đã được dùng cho loại ví khác.')
        audit(conn,user['user_id'],'SAVE_RESOURCE_PACKAGE','resource_package',code,body.model_dump())
        return saved


@router.post('/admin/credits')
def add_manual_credit(body: ManualCredit, user=Depends(current_user)):
    require_role(user, 'ADMIN')
    with connection() as conn:
        if body.company_id:
            company = one(conn, 'SELECT owner_user_id FROM company WHERE company_id=%s FOR SHARE', (body.company_id,))
            if not company:
                raise HTTPException(404, 'Không tìm thấy công ty.')
            if company['owner_user_id'] != body.user_id:
                raise HTTPException(409, 'Công ty đã đổi chủ. Hãy tải lại và chọn người nhận hiện tại.')
        target = one(conn,'SELECT user_id FROM app_user WHERE user_id=%s AND is_active FOR SHARE',(body.user_id,))
        if not target:
            raise HTTPException(404,'Không tìm thấy người dùng đang hoạt động.')
        wallet = resources.wallet(conn,user_id=body.user_id,company_id=body.company_id,lock=True)
        entry = one(conn, '''INSERT INTO resource_entry(wallet_id,user_id,entry_kind,amount,adjustment_request_id,
                adjustment_actor_id,adjustment_reason) VALUES (%s,%s,'ADMIN_CREDIT',%s,%s,%s,%s)
            ON CONFLICT (organization_id,adjustment_request_id) DO NOTHING RETURNING entry_id''',
            (wallet['wallet_id'],body.user_id,body.amount,body.request_id,user['user_id'],body.reason))
        if not entry:
            previous = one(conn,'''SELECT wallet_id,user_id,amount,adjustment_actor_id,adjustment_reason FROM resource_entry
                WHERE adjustment_request_id=%s''',(body.request_id,))
            if previous != {'wallet_id':wallet['wallet_id'],'user_id':body.user_id,'amount':body.amount,
                            'adjustment_actor_id':user['user_id'],'adjustment_reason':body.reason}:
                raise HTTPException(409,'Mã yêu cầu đã được dùng cho thao tác khác.')
            return {'balance':wallet['balance']}
        balance = one(conn,'''UPDATE resource_wallet SET balance=balance+%s,updated_at=now()
            WHERE wallet_id=%s RETURNING balance''',(body.amount,wallet['wallet_id']))
        audit(conn,user['user_id'],'ADMIN_CREDIT','user',body.user_id,
              {'credits':body.amount,'reason':body.reason,'entry_id':str(entry['entry_id'])},company_id=body.company_id)
        return balance


@router.get('/admin/credit-history')
def admin_credit_history(q: str = Query('',max_length=200), page: int = Query(1,ge=1,le=10000), user=Depends(current_user)):
    require_role(user, 'ADMIN')
    with connection() as conn:
        source = """FROM (
            SELECT payment_id AS id,user_id,amount AS amount_vnd,credit_amount AS credits,package_code,
                vnp_payment_status AS status,refund_status,created_at,NULL::text AS reason,wallet_id
                FROM payment WHERE payment_kind='TOPUP'
            UNION ALL
            SELECT entry_id,user_id,NULL,amount,NULL,'ADMIN_CREDIT',NULL,created_at,adjustment_reason,wallet_id
                FROM resource_entry WHERE entry_kind='ADMIN_CREDIT'
            ) h JOIN app_user u USING(user_id) JOIN resource_wallet w USING(wallet_id)
            LEFT JOIN company c ON c.company_id=w.company_id
            WHERE concat_ws(' ',u.email,u.full_name,c.company_name) ILIKE %s"""
        pattern = '%'+q+'%'
        items = all_rows(conn,'SELECT h.*,u.email,u.full_name,c.company_name '+source+
                         ' ORDER BY h.created_at DESC,h.id LIMIT 20 OFFSET %s',(pattern,(page-1)*20))
        return {'items':items,'total':one(conn,'SELECT count(*) AS total '+source,(pattern,))['total']}


@router.get('/resources')
def resource_summary(user=Depends(current_user)):
    with connection() as conn:
        return resources.summary(conn, user)


@router.post('/resources/quote')
def resource_quote(body: PaymentCreateRequest, user=Depends(current_user)):
    with connection() as conn:
        media, kind, model = prepare_job(conn, user, body.project_id, body)
        if kind != 'TRANSCRIBE':
            raise HTTPException(422, 'Điểm tài nguyên áp dụng cho âm thanh hoặc video')
        from ..services import paid_asr
        quote = resources.quote(conn, user, body.project_id, media, body.billing_mode)
        if body.billing_mode == 'free':
            model = billing_asr_model('free', model)
        if body.billing_mode == 'paid' or (paid_asr.enabled() and quote['cost_credits'] > 0):
            model = paid_asr.MODEL
            quote['provider_ready'] = paid_asr.available()
            quote['can_start'] = quote['can_start'] and quote['provider_ready']
        return {**quote, 'asr_model': model,
                'asr_provider': 'Deepgram' if model == paid_asr.MODEL else 'Colab' if model == 'colab-whisper' else 'Whisper cục bộ',
                'diarization_requested': body.is_diarization_requested}


@router.get('/resources/usage')
def resource_usage(user=Depends(current_user)):
    with connection() as conn:
        return {'items': all_rows(conn, '''
            SELECT j.job_id, j.project_id, m.file_name, m.duration_ms, j.asr_model_name,
                   CASE j.asr_model_name WHEN 'deepgram-nova-3' THEN 'Deepgram'
                        WHEN 'colab-whisper' THEN 'Colab' ELSE 'Whisper cục bộ' END AS asr_provider,
                   j.is_diarization_requested, j.job_status_code, j.created_at,
                   -e.amount-COALESCE(refund.amount,0) AS charged_credits,
                   refund.amount AS refunded_credits
            FROM processing_job j
            JOIN media_file m ON m.media_file_id=j.media_file_id
            LEFT JOIN resource_entry e ON e.job_id=j.job_id AND e.entry_kind IN ('PROCESS','FREE')
            LEFT JOIN resource_entry refund ON refund.job_id=j.job_id AND refund.entry_kind='JOB_CANCEL'
            WHERE j.requested_by_user_id=%s AND j.job_kind='TRANSCRIBE'
              AND j.project_id=ANY(%s::uuid[])
            ORDER BY j.created_at DESC, j.job_id DESC LIMIT 20
            ''', (user['user_id'], visible_project_ids(conn, user)))}


@router.post('/topup', status_code=201)
def create_topup(body: TopupRequest, request: Request, user=Depends(current_user)):
    client = vnpay_client()
    with connection() as conn:
        payer = resources.actor(conn, user)
        previous = one(conn,'SELECT * FROM payment WHERE user_id=%s AND topup_request_id=%s',(payer['user_id'],body.request_id))
        if previous:
            if previous['package_code'] != body.package_code:
                raise HTTPException(409,'Mã yêu cầu đã được dùng cho gói khác.')
            owner = one(conn,'SELECT company_id FROM resource_wallet WHERE wallet_id=%s',(previous['wallet_id'],))
            if owner and owner['company_id']:
                company = resources.company_wallet(conn,payer,topup=True)
                if company['wallet_id'] != previous['wallet_id']:
                    raise HTTPException(409,'Đơn nạp này thuộc ví của công ty khác.')
            return {'payment_id':previous['payment_id'],'url':previous['payment_url'],'txn_ref':previous['vnp_txn_ref']}
        package = resources.package(body.package_code, conn)
        selected = resources.company_wallet(conn, payer, topup=True) if package['audience'] == 'BUSINESS' else resources.wallet(conn, user_id=payer['user_id'])
        conn.execute('SELECT wallet_id FROM resource_wallet WHERE wallet_id=%s FOR UPDATE', (selected['wallet_id'],))
        previous = one(conn, 'SELECT * FROM payment WHERE user_id=%s AND topup_request_id=%s', (payer['user_id'], body.request_id))
        if previous:
            if previous['package_code'] != body.package_code or previous['wallet_id'] != selected['wallet_id']:
                raise HTTPException(409, 'Mã yêu cầu nạp tiền đã được dùng cho gói hoặc ví khác')
            return {'payment_id': previous['payment_id'], 'url': previous['payment_url'], 'txn_ref': previous['vnp_txn_ref']}
        ref = 'TP' + uuid4().hex.upper()
        info = 'Nap diem Redis ' + package['code']
        url = client.create_payment_url({'amount': package['amount_vnd'], 'txn_ref': ref, 'order_info': info,
                                         'ip_addr': request.client.host if request.client else '127.0.0.1'})
        row = one(conn, '''INSERT INTO payment(user_id,job_options,amount,order_info,vnp_txn_ref,payment_url,expires_at,
            payment_kind,wallet_id,package_code,credit_amount,topup_request_id)
            VALUES (%s,%s,%s,%s,%s,%s,%s,'TOPUP',%s,%s,%s,%s) RETURNING *''',
            (payer['user_id'], Jsonb({}), package['amount_vnd'], info, ref, url, datetime.now(timezone.utc) + timedelta(minutes=15),
             selected['wallet_id'], package['code'], package['credits'], body.request_id))
        audit(conn, payer['user_id'], 'CREATE_TOPUP', 'payment', row['payment_id'],
              {'amount': row['amount'], 'credits': row['credit_amount'], 'package': package['code']})
        return {'payment_id': row['payment_id'], 'url': url, 'txn_ref': ref}


@router.post('/quote')
def quote(body: PaymentCreateRequest, user=Depends(current_user)):
    vnpay_client()
    with connection() as conn:
        return quote_data(conn, user, body)


@router.post('/create', status_code=201)
def create_payment(body: PaymentCreateRequest, request: Request, user=Depends(current_user)):
    client = vnpay_client()
    with connection() as conn:
        priced = quote_data(conn, user, body)
        options = job_options(body)
        pending = one(conn, '''SELECT * FROM payment WHERE media_file_id=%s
            AND ((vnp_payment_status='PENDING' AND expires_at>now()) OR (vnp_payment_status='SUCCESS' AND job_id IS NULL
                AND refund_status IS DISTINCT FROM 'SUCCESS'))
            ORDER BY created_at DESC LIMIT 1''', (body.media_file_id,))
        if pending:
            if pending['user_id'] == user['user_id'] and pending['job_options'] == options:
                if pending['vnp_payment_status'] == 'SUCCESS':
                    if pending['refund_status'] in ('IN_REVIEW', 'PROCESSING'):
                        raise HTTPException(409, 'Đơn đang được đối soát hoàn tiền')
                    raise HTTPException(409, 'Tệp đã thanh toán. Mở lịch sử thanh toán để bắt đầu xử lý.')
                if pending['amount'] != priced['amount']:
                    raise HTTPException(409, 'Đơn giá đã thay đổi. Hoàn tất đơn đang mở hoặc chờ đơn cũ hết hạn trước khi tạo thanh toán mới.')
                return {'payment_id': pending['payment_id'], 'url': pending['payment_url'], 'txn_ref': pending['vnp_txn_ref']}
            raise HTTPException(409, 'Tệp đang có đơn chờ xử lý. Kiểm tra lịch sử thanh toán trước khi tạo đơn khác.')
        ref = 'PM' + uuid4().hex.upper()
        info = 'Thanh toan xu ly tep ' + str(body.media_file_id)
        url = client.create_payment_url({'amount': priced['amount'], 'txn_ref': ref, 'order_info': info,
                                         'ip_addr': request.client.host if request.client else '127.0.0.1'})
        row = one(conn, '''INSERT INTO payment(user_id,project_id,media_file_id,job_options,amount,order_info,vnp_txn_ref,payment_url,expires_at)
            VALUES (%s,%s,%s,%s,%s,%s,%s,%s,%s) RETURNING *''',
            (user['user_id'], body.project_id, body.media_file_id, Jsonb(options), priced['amount'], info, ref, url,
             datetime.now(timezone.utc) + timedelta(minutes=15)))
        audit(conn, user['user_id'], 'CREATE_PAYMENT', 'payment', row['payment_id'], {'amount': priced['amount'], 'txn_ref': ref})
        return {'payment_id': row['payment_id'], 'url': url, 'txn_ref': ref}


@router.get('/history')
def history(page: int = Query(1, ge=1), page_size: int = Query(20, ge=1, le=100),
            status: Literal['PENDING', 'SUCCESS', 'FAILED'] | None = None, user=Depends(current_user)):
    where = ' WHERE user_id=%s' + (' AND vnp_payment_status=%s' if status else '')
    params = (user['user_id'], status) if status else (user['user_id'],)
    with connection() as conn:
        rows = all_rows(conn, 'SELECT * FROM payment' + where + ' ORDER BY created_at DESC,payment_id LIMIT %s OFFSET %s',
                        (*params, page_size, (page - 1) * page_size))
        total = one(conn, 'SELECT count(*) AS n FROM payment' + where, params)['n']
        return {'items': [public_payment(row) for row in rows], 'total': total}


@router.get('/by-reference/{txn_ref}')
def by_reference(txn_ref: str, user=Depends(current_user)):
    with connection() as conn:
        row = one(conn, 'SELECT * FROM payment WHERE vnp_txn_ref=%s AND user_id=%s', (txn_ref, user['user_id']))
        if not row:
            raise HTTPException(404, 'Không tìm thấy giao dịch thanh toán')
        return public_payment(row)


def require_payment(conn, user, pid, body):
    if not config.VNPAY_ENABLED and not body.payment_id:
        return
    if not body.payment_id:
        raise HTTPException(402, 'Cần thanh toán qua VNPAY trước khi xử lý tệp')
    row = one(conn, 'SELECT * FROM payment WHERE payment_id=%s AND user_id=%s FOR UPDATE', (body.payment_id, user['user_id']))
    if not row:
        raise HTTPException(404, 'Không tìm thấy giao dịch thanh toán')
    if row['project_id'] != UUID(str(pid)) or row['media_file_id'] != body.media_file_id or row['job_options'] != job_options(body):
        raise HTTPException(409, 'Tùy chọn xử lý không khớp đơn đã thanh toán')
    if row['vnp_payment_status'] != 'SUCCESS':
        raise HTTPException(402, 'Giao dịch chưa được VNPAY xác nhận thành công')
    if row['refund_status'] not in (None, 'FAILED'):
        raise HTTPException(409, 'Giao dịch đang được hoàn tiền hoặc đã hoàn tiền')
    if row['job_id']:
        raise HTTPException(409, 'Đơn thanh toán đã được dùng cho một tác vụ')


def start_paid_payment(payment_id, user):
    with connection() as conn:
        candidate = one(conn, 'SELECT * FROM payment WHERE payment_id=%s AND user_id=%s', (payment_id, user['user_id']))
        if not candidate:
            raise HTTPException(404, 'Không tìm thấy giao dịch thanh toán')
        if candidate['payment_kind'] == 'TOPUP':
            raise HTTPException(422, 'Giao dịch nạp điểm không phải đơn thanh toán tác vụ')
        # Keep the same project-before-payment lock order as create_job.
        conn.execute('SELECT project_id FROM project WHERE project_id=%s FOR UPDATE', (candidate['project_id'],))
        row = one(conn, 'SELECT * FROM payment WHERE payment_id=%s FOR UPDATE', (payment_id,))
        if row['vnp_payment_status'] != 'SUCCESS':
            raise HTTPException(402, 'Giao dịch chưa được VNPAY xác nhận thành công')
        if row['refund_status'] not in (None, 'FAILED'):
            raise HTTPException(409, 'Giao dịch đang được hoàn tiền hoặc đã hoàn tiền')
        from ..core.access import project
        project(conn, user, row['project_id'], write=True)
        if row['job_id']:
            return job_data(conn, one(conn, 'SELECT * FROM processing_job WHERE job_id=%s', (row['job_id'],)))
        body = JobBody(**row['job_options'], payment_id=row['payment_id'])
        job = create_job(conn, user, row['project_id'], body)
    jobs.enqueue(job['job_id'])
    return job


def dispatch_paid_payment(payment_id, user):
    try:
        start_paid_payment(payment_id, user)
    except (HTTPException, psycopg.Error, RuntimeError):
        # Payment has already committed. The payer can retry from payment history.
        logging.getLogger(__name__).exception('Paid order could not start processing: %s', payment_id)


def _settle_payment(conn, row, params, status, action):
    updated = one(conn, '''UPDATE payment SET vnp_payment_status=%s,vnp_response_code=%s,vnp_transaction_no=%s,
        vnp_pay_date=%s,vnp_bank_code=%s,updated_at=now() WHERE payment_id=%s RETURNING *''',
        (status, params.get('vnp_ResponseCode', ''), params.get('vnp_TransactionNo'),
         params.get('vnp_PayDate'), params.get('vnp_BankCode'), row['payment_id']))
    audit(conn, row['user_id'], action, 'payment', row['payment_id'], {'status': status, 'txn_ref': row['vnp_txn_ref']})
    payer = None
    if status == 'SUCCESS':
        if row['payment_kind'] == 'TOPUP':
            resources.credit_topup(conn, row)
        else:
            payer = one(conn, 'SELECT * FROM app_user WHERE user_id=%s', (row['user_id'],))
    return updated, payer


def _confirm_vnpay_payment(params, background, action):
    client = vnpay_client()
    if not client.verify_ipn(params) or params.get('vnp_TmnCode') != config.VNPAY_TMN_CODE:
        return '97'
    try:
        amount = int(params.get('vnp_Amount', ''))
        if amount <= 0 or amount % 100:
            raise ValueError('Invalid amount')
    except (ValueError, TypeError):
        return '04'
    with connection() as conn:
        row = one(conn, 'SELECT * FROM payment WHERE vnp_txn_ref=%s FOR UPDATE', (params.get('vnp_TxnRef', ''),))
        if not row:
            return '01'
        if row['amount'] * 100 != amount:
            return '04'
        if row['vnp_payment_status'] != 'PENDING':
            return '02'
        response = params.get('vnp_ResponseCode', '')
        status = 'SUCCESS' if response == '00' and params.get('vnp_TransactionStatus') == '00' else 'FAILED'
        _, payer = _settle_payment(conn, row, params, status, action)
    if payer:
        background.add_task(dispatch_paid_payment, row['payment_id'], payer)
    return '00'


def merchant_endpoint(client):
    try:
        endpoint = urlsplit(config.VNPAY_API_URL)
        checkout = urlsplit(client.vnp_url)
        if (endpoint.scheme == 'https' and endpoint.hostname and endpoint.hostname == checkout.hostname
                and endpoint.port in (None, 443) and not endpoint.username and not endpoint.password
                and not endpoint.query and not endpoint.fragment
                and endpoint.path == '/merchant_webapi/api/transaction'):
            return config.VNPAY_API_URL
    except ValueError:
        pass
    raise HTTPException(503, 'Chưa cấu hình URL API đối soát VNPAY phù hợp')


def merchant_request(row, client, request, request_id, order_info):
    checkout = parse_qs(urlsplit(row['payment_url']).query)
    dates = checkout.get('vnp_CreateDate', [])
    if (checkout.get('vnp_TmnCode') != [client.tmn_code] or checkout.get('vnp_TxnRef') != [row['vnp_txn_ref']]
            or checkout.get('vnp_Amount') != [str(row['amount'] * 100)]
            or len(dates) != 1 or not fullmatch(r'[0-9]{14}', dates[0])):
        raise HTTPException(409, 'Thiếu thông tin giao dịch VNPAY gốc để đối soát')
    try:
        address = str(ip_address(request.client.host)) if request.client else '127.0.0.1'
    except ValueError:
        address = '127.0.0.1'
    return {'vnp_RequestId': request_id.hex, 'vnp_TxnRef': row['vnp_txn_ref'],
            'vnp_TransactionDate': dates[0], 'vnp_IpAddr': address, 'vnp_OrderInfo': order_info}


def transaction_number(value):
    return bool(value and fullmatch(r'[0-9]{1,15}', value) and int(value))


def merchant_evidence(client, endpoint, command, request, row):
    evidence = client.merchant_transaction(endpoint, command, request)
    if (evidence['vnp_TmnCode'] != client.tmn_code or evidence['vnp_TxnRef'] != row['vnp_txn_ref']
            or evidence['vnp_Command'] not in ('', command)
            or not fullmatch(r'[A-Za-z0-9]{1,32}', evidence['vnp_ResponseId'])
            or not fullmatch(r'[0-9]{2}', evidence['vnp_ResponseCode'])):
        raise VNPayEvidenceError('Unmatched VNPAY transaction response')
    if evidence['vnp_ResponseCode'] == '00':
        if (evidence['vnp_Amount'] != str(row['amount'] * 100)
                or not fullmatch(r'[0-9]{2}', evidence['vnp_TransactionStatus'])
                or evidence['vnp_TransactionType'] not in ('01', '02', '03')
                or (evidence['vnp_TransactionStatus'] == '00'
                    and not transaction_number(evidence['vnp_TransactionNo']))):
            raise VNPayEvidenceError('Invalid VNPAY transaction details')
    return evidence


def refund_points(conn, row, actor_id, kind, amount):
    conn.execute('''INSERT INTO resource_entry(wallet_id,user_id,payment_id,entry_kind,amount)
        VALUES (%s,%s,%s,%s,%s)''', (row['wallet_id'], row['user_id'], row['payment_id'], kind, amount))
    conn.execute('UPDATE resource_wallet SET balance=balance+%s,updated_at=now() WHERE wallet_id=%s', (amount, row['wallet_id']))
    audit(conn, actor_id, kind, 'payment', row['payment_id'], {'credits': amount})


def apply_refund_evidence(conn, row, evidence, actor_id):
    number = evidence['vnp_TransactionNo']
    if (row['refund_status'] not in ('IN_REVIEW', 'PROCESSING') or evidence['vnp_ResponseCode'] != '00'
            or evidence['vnp_TransactionType'] != '02' or not transaction_number(number)
            or number == row['vnp_transaction_no']
            or (row['refund_transaction_no'] and row['refund_transaction_no'] != number)):
        return row
    status = {'00': 'SUCCESS', '05': 'PROCESSING', '06': 'PROCESSING', '09': 'FAILED'}.get(
        evidence['vnp_TransactionStatus'])
    if not status:
        return row
    if status == 'FAILED' and row['payment_kind'] == 'TOPUP':
        refund_points(conn, row, actor_id, 'REFUND_RELEASE', row['credit_amount'])
    if status != row['refund_status']:
        audit(conn, actor_id, 'VNPAY_REFUND_STATUS', 'payment', row['payment_id'], {'status': status})
    return one(conn, '''UPDATE payment SET refund_status=%s,refund_response_id=%s,refund_response_code=%s,
        refund_transaction_no=%s,refund_updated_at=now(),updated_at=now() WHERE payment_id=%s RETURNING *''',
        (status, evidence['vnp_ResponseId'], evidence['vnp_ResponseCode'], number, row['payment_id']))


@router.post('/{payment_id}/reconcile')
def reconcile(payment_id: UUID, request: Request, background: BackgroundTasks, user=Depends(current_user)):
    is_admin = user['user_role_code'] == 'ADMIN'
    with connection() as conn:
        candidate = one(conn, '''SELECT * FROM payment WHERE payment_id=%s AND (user_id=%s OR %s)''',
                        (payment_id, user['user_id'], is_admin))
    if not candidate:
        raise HTTPException(404, 'Không tìm thấy giao dịch thanh toán')
    client = vnpay_client()
    endpoint = merchant_endpoint(client)
    request_id = uuid4()
    params = merchant_request(candidate, client, request, request_id, 'Doi soat ' + request_id.hex)
    try:
        evidence = merchant_evidence(client, endpoint, 'querydr', params, candidate)
    except VNPayEvidenceError as error:
        raise HTTPException(502, 'Chưa xác thực được kết quả đối soát VNPAY') from error
    payer = None
    with connection() as conn:
        row = one(conn, 'SELECT * FROM payment WHERE payment_id=%s FOR UPDATE', (payment_id,))
        if evidence['vnp_ResponseCode'] == '00':
            txn_type = evidence['vnp_TransactionType']
            txn_status = evidence['vnp_TransactionStatus']
            if txn_type == '01' and txn_status == '00':
                if row['vnp_payment_status'] != 'SUCCESS':
                    row, payer = _settle_payment(conn, row, evidence, 'SUCCESS', 'PAYMENT_RECONCILE')
                elif row['vnp_transaction_no'] and row['vnp_transaction_no'] != evidence['vnp_TransactionNo']:
                    raise HTTPException(502, 'Mã giao dịch VNPAY đối soát không khớp')
            elif txn_type == '01' and txn_status == '02' and row['vnp_payment_status'] == 'PENDING':
                row, _ = _settle_payment(conn, row, evidence, 'FAILED', 'PAYMENT_RECONCILE')
            elif txn_type == '02' and candidate['refund_request_id'] == row['refund_request_id']:
                row = apply_refund_evidence(conn, row, evidence, user['user_id'])
    if payer:
        background.add_task(dispatch_paid_payment, row['payment_id'], payer)
    return public_payment(row)


@router.post('/{payment_id}/refund')
def refund(payment_id: UUID, request: Request, user=Depends(current_user)):
    require_role(user, 'ADMIN')
    with connection() as conn:
        admin = resources.actor(conn, user)
        require_role(admin, 'ADMIN')
        row = one(conn, 'SELECT * FROM payment WHERE payment_id=%s FOR UPDATE', (payment_id,))
        if not row:
            raise HTTPException(404, 'Không tìm thấy giao dịch thanh toán')
        if row['refund_status']:
            return public_payment(row)
        if row['vnp_payment_status'] != 'SUCCESS' or row['job_id'] or not transaction_number(row['vnp_transaction_no']):
            raise HTTPException(409, 'Giao dịch chưa đủ điều kiện hoàn tiền')
        client = vnpay_client()
        endpoint = merchant_endpoint(client)
        request_id = uuid4()
        params = merchant_request(row, client, request, request_id, 'Hoan tien ' + request_id.hex)
        params.update(vnp_TransactionType='02', vnp_Amount=str(row['amount'] * 100),
                      vnp_TransactionNo=row['vnp_transaction_no'], vnp_CreateBy=admin['user_id'].hex)
        if row['payment_kind'] == 'TOPUP':
            wallet = one(conn, 'SELECT balance FROM resource_wallet WHERE wallet_id=%s FOR UPDATE', (row['wallet_id'],))
            credit = one(conn, """SELECT amount FROM resource_entry WHERE payment_id=%s
                AND entry_kind='TOPUP' AND wallet_id=%s AND user_id=%s""", (payment_id, row['wallet_id'], row['user_id']))
            if not credit or credit['amount'] != row['credit_amount'] or wallet['balance'] < row['credit_amount']:
                raise HTTPException(409, 'Ví không còn đủ điểm để hoàn toàn bộ khoản nạp')
            refund_points(conn, row, admin['user_id'], 'REFUND_DEBIT', -row['credit_amount'])
        row = one(conn, '''UPDATE payment SET refund_status='IN_REVIEW',refund_request_id=%s,
            refund_requested_by=%s,refund_updated_at=now(),updated_at=now() WHERE payment_id=%s RETURNING *''',
            (request_id, admin['user_id'], payment_id))
        audit(conn, admin['user_id'], 'VNPAY_REFUND_REQUEST', 'payment', payment_id,
              {'request_id': request_id.hex, 'amount': row['amount']})
    try:
        evidence = merchant_evidence(client, endpoint, 'refund', params, row)
    except VNPayEvidenceError:
        # The bank may already have received the request. Keep the debit until reconciliation.
        return public_payment(row)
    if evidence['vnp_OrderInfo'] != params['vnp_OrderInfo']:
        return public_payment(row)
    with connection() as conn:
        row = one(conn, 'SELECT * FROM payment WHERE payment_id=%s FOR UPDATE', (payment_id,))
        return public_payment(apply_refund_evidence(conn, row, evidence, admin['user_id']))


@router.get('/vnpay/return', operation_id='vnpay_return')
def vnpay_return(request: Request, background: BackgroundTasks):
    vnpay_client()
    pairs = list(request.query_params.multi_items())
    params = dict(pairs)
    if len(pairs) == len(params):
        _confirm_vnpay_payment(params, background, 'PAYMENT_RETURN')
    base = urlsplit(config.VNPAY_FRONTEND_RETURN_URL)
    query = urlencode({'vnp_TxnRef': params['vnp_TxnRef']}) if params.get('vnp_TxnRef') else ''
    return RedirectResponse(urlunsplit((base.scheme, base.netloc, base.path, query, '')), status_code=303)


@router.get('/vnpay/ipn', operation_id='vnpay_ipn_get')
@router.post('/vnpay/ipn', operation_id='vnpay_ipn_post')
async def ipn(request: Request, background: BackgroundTasks):
    values = request.query_params if request.method == 'GET' else await request.form()
    pairs = list(values.multi_items())
    params = dict(pairs)
    if len(pairs) != len(params):
        return {'RspCode': '97', 'Message': 'Invalid signature'}
    code = _confirm_vnpay_payment(params, background, 'PAYMENT_IPN')
    messages = {'00': 'Confirm Success', '01': 'Order not found', '02': 'Order already confirmed',
                '04': 'Invalid amount', '97': 'Invalid signature'}
    return {'RspCode': code, 'Message': messages[code]}


@router.get('/{payment_id}')
def detail(payment_id: UUID, user=Depends(current_user)):
    with connection() as conn:
        row = one(conn, 'SELECT * FROM payment WHERE payment_id=%s AND user_id=%s', (payment_id, user['user_id']))
        if not row:
            raise HTTPException(404, 'Không tìm thấy giao dịch thanh toán')
        return public_payment(row)


@router.post('/{payment_id}/start')
def start(payment_id: UUID, user=Depends(current_user)):
    return start_paid_payment(payment_id, user)
