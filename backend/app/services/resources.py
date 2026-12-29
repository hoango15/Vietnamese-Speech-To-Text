"""Prepaid Redis points and daily free processing, committed with the owning operation."""
from fastapi import HTTPException

from ..core import config
from ..core.db import one, audit, all_rows

FREE_RUNS_PER_DAY = 3
OWNER_FREE_RUNS_PER_DAY = 5
FREE_MAX_DURATION_MS = 50 * 60000
MS_PER_CREDIT = 360

PACKAGES = (
    {'code': 'personal_starter', 'name': 'Cá nhân Cơ bản', 'audience': 'PERSONAL', 'amount_vnd': 50000},
    {'code': 'personal_plus', 'name': 'Cá nhân Plus', 'audience': 'PERSONAL', 'amount_vnd': 100000},
    {'code': 'personal_pro', 'name': 'Cá nhân Pro', 'audience': 'PERSONAL', 'amount_vnd': 200000},
    {'code': 'business_team', 'name': 'Doanh nghiệp Nhóm', 'audience': 'BUSINESS', 'amount_vnd': 500000},
    {'code': 'business_growth', 'name': 'Doanh nghiệp Tăng trưởng', 'audience': 'BUSINESS', 'amount_vnd': 1000000},
    {'code': 'business_enterprise', 'name': 'Doanh nghiệp Quy mô lớn', 'audience': 'BUSINESS', 'amount_vnd': 5000000},
    {'code': 'personal_hour', 'name': 'Cá nhân · 1 giờ', 'audience': 'PERSONAL', 'amount_vnd': 2500},
    {'code': 'personal_day', 'name': 'Cá nhân · 1 ngày', 'audience': 'PERSONAL', 'amount_vnd': 60000},
    {'code': 'personal_year', 'name': 'Cá nhân · 1 năm', 'audience': 'PERSONAL', 'amount_vnd': 21900000},
    {'code': 'business_hours', 'name': 'Công ty · 10 giờ', 'audience': 'BUSINESS', 'amount_vnd': 10000},
    {'code': 'business_day', 'name': 'Công ty · 1 ngày', 'audience': 'BUSINESS', 'amount_vnd': 24000},
    {'code': 'business_year', 'name': 'Công ty · 1 năm', 'audience': 'BUSINESS', 'amount_vnd': 8760000},
)


def packages(conn=None, include_disabled=False):
    catalog = {item['code']: {**item, 'enabled': True,
               'package_kind': 'SERVICE' if item['code'].endswith(('_hour','_hours','_day','_year')) else 'TOPUP'}
               for item in PACKAGES}
    if conn is not None:
        for item in all_rows(conn, 'SELECT code,name,audience,package_kind,amount_vnd,enabled FROM resource_package_override'):
            catalog[item['code']] = item
    result = []
    for item in catalog.values():
        if not item['enabled'] and not include_disabled:
            continue
        multiplier = 4 if item['audience'] == 'PERSONAL' else 10
        credits = item['amount_vnd'] * multiplier
        result.append({**item, 'credits': credits, 'multiplier': multiplier, 'video_hours': credits / 10000})
    return sorted(result, key=lambda item: item['amount_vnd'])


def package(code, conn=None):
    item = next((p for p in packages(conn) if p['code'] == code), None)
    if not item:
        raise HTTPException(422, 'Gói nạp điểm không hợp lệ')
    return item


def billing_day(conn):
    return one(conn, "SELECT (CURRENT_TIMESTAMP AT TIME ZONE 'Asia/Ho_Chi_Minh')::date AS day")['day']


def actor(conn, user):
    row = one(conn, 'SELECT * FROM app_user WHERE user_id=%s FOR SHARE', (user['user_id'],))
    if not row or not row['is_active']:
        raise HTTPException(403, 'Tài khoản không còn hoạt động')
    return row


def wallet(conn, *, user_id=None, company_id=None, lock=False):
    column, owner_id = ('company_id', company_id) if company_id else ('user_id', user_id)
    conn.execute(f'INSERT INTO resource_wallet({column}) VALUES (%s) ON CONFLICT({column}) DO NOTHING', (owner_id,))
    return one(conn, f'SELECT * FROM resource_wallet WHERE {column}=%s' + (' FOR UPDATE' if lock else ''), (owner_id,))


def company_wallet(conn, user, *, topup=False):
    company = one(conn, 'SELECT * FROM company WHERE company_id=%s FOR SHARE', (user['company_id'],)) if user['company_id'] else None
    if not company or not user['company_projects_enabled']:
        if topup:
            raise HTTPException(403, 'Cần thuộc doanh nghiệp và được phép tham gia dự án công ty')
        return None
    can_topup = user['user_role_code'] == 'COMPANY_OWNER' and company['owner_user_id'] == user['user_id']
    if topup and not can_topup:
        raise HTTPException(403, 'Chỉ chủ doanh nghiệp được nạp vào ví chung')
    row = wallet(conn, company_id=company['company_id'])
    return {**row, 'can_topup': can_topup, 'company_name': company['company_name']}


def daily_limit(user):
    return OWNER_FREE_RUNS_PER_DAY if user['user_role_code'] == 'COMPANY_OWNER' else FREE_RUNS_PER_DAY


def summary(conn, user):
    user = actor(conn, user)
    day = billing_day(conn)
    daily = one(conn, 'SELECT used FROM resource_daily_usage WHERE user_id=%s AND usage_date=%s', (user['user_id'], day))
    used = daily['used'] if daily else 0
    personal = wallet(conn, user_id=user['user_id'])
    company = company_wallet(conn, user)
    limit = daily_limit(user)
    return {'enabled': config.VNPAY_ENABLED, 'usage_date': day, 'unlimited': user['user_role_code'] == 'ADMIN',
            'free_daily_limit': limit, 'free_max_minutes': FREE_MAX_DURATION_MS // 60000,
            'free_used': used, 'free_remaining': max(0, limit - used),
            'personal': {'wallet_id': personal['wallet_id'], 'balance': personal['balance'], 'can_topup': True},
            'company': {key: company[key] for key in ('wallet_id', 'balance', 'can_topup', 'company_name')} if company else None}


def point_cost(duration_ms):
    if not duration_ms or duration_ms <= 0:
        raise HTTPException(422, 'Tệp chưa có thời lượng hợp lệ để tính điểm')
    return (duration_ms + MS_PER_CREDIT - 1) // MS_PER_CREDIT


def quote(conn, user, pid, media, billing_mode=None):
    data = summary(conn, user)
    project = one(conn, 'SELECT project_scope,company_id FROM project WHERE project_id=%s', (pid,))
    audience = 'BUSINESS' if project['project_scope'] == 'TEAM' else 'PERSONAL'
    selected = (data['company'] if user.get('company_id') == project['company_id'] else None) if audience == 'BUSINESS' else data['personal']
    if not selected and not data['unlimited']:
        raise HTTPException(403, 'Không có quyền sử dụng ví doanh nghiệp')
    cost = point_cost(media['duration_ms'])
    free = data['unlimited'] or (media['duration_ms'] <= FREE_MAX_DURATION_MS and data['free_remaining'] > 0)
    if billing_mode == 'paid':
        if not config.VNPAY_ENABLED or data['unlimited']:
            raise HTTPException(422, 'Chế độ trả phí hiện không áp dụng cho tài khoản này')
        free = False
    if billing_mode == 'free' and config.VNPAY_ENABLED and not free:
        raise HTTPException(422, 'Tệp vượt giới hạn miễn phí hoặc bạn đã hết lượt miễn phí hôm nay')
    charge = 0 if free or not config.VNPAY_ENABLED else cost
    balance = selected['balance'] if selected else 0
    return {'file_name': media['file_name'], 'duration_ms': media['duration_ms'], 'is_free': free,
            'unlimited': data['unlimited'], 'cost_credits': charge, 'wallet_type': audience, 'balance': balance,
            'can_start': charge <= balance, 'free_remaining': data['free_remaining'],
            'free_max_minutes': data['free_max_minutes'], 'billing_enabled': config.VNPAY_ENABLED}


def consume_resources(conn, user, pid, media, job_id, confirmed_credits=None, billing_mode=None):
    from . import paid_asr
    current = actor(conn, user)
    if current['user_role_code'] == 'ADMIN':
        return
    cost = point_cost(media['duration_ms'])
    project = one(conn, 'SELECT project_scope,company_id FROM project WHERE project_id=%s', (pid,))
    if project['project_scope'] == 'TEAM':
        if current['company_id'] != project['company_id'] or not current['company_projects_enabled']:
            raise HTTPException(403, 'Không có quyền sử dụng ví doanh nghiệp')
    day = billing_day(conn)
    conn.execute('''INSERT INTO resource_daily_usage(user_id,usage_date) VALUES (%s,%s)
        ON CONFLICT(user_id,usage_date) DO NOTHING''', (user['user_id'], day))
    daily = one(conn, 'SELECT used FROM resource_daily_usage WHERE user_id=%s AND usage_date=%s FOR UPDATE', (user['user_id'], day))
    free = media['duration_ms'] <= FREE_MAX_DURATION_MS and daily['used'] < daily_limit(current)
    if billing_mode == 'free' and not free:
        raise HTTPException(422, 'Tệp vượt giới hạn miễn phí hoặc bạn đã hết lượt miễn phí hôm nay')
    if free and billing_mode != 'paid':
        selected = wallet(conn, user_id=user['user_id'])
        conn.execute('UPDATE resource_daily_usage SET used=used+1 WHERE user_id=%s AND usage_date=%s', (user['user_id'], day))
        amount, kind = 0, 'FREE'
    else:
        if (billing_mode == 'paid' or paid_asr.enabled()) and confirmed_credits != cost:
            raise HTTPException(402, 'Hãy xem báo giá và xác nhận số điểm trước khi xử lý.')
        if (billing_mode == 'paid' or paid_asr.enabled()) and not paid_asr.available():
            raise HTTPException(503, 'Chưa cấu hình API nhận dạng trả phí.')
        selected = wallet(conn, company_id=project['company_id'], lock=True) if project['project_scope'] == 'TEAM' else wallet(conn, user_id=user['user_id'], lock=True)
        if selected['balance'] < cost:
            raise HTTPException(402, f'Không đủ điểm Redis. Cần {cost} điểm; còn {selected["balance"]} điểm. Hãy nạp thêm vào ví phù hợp.')
        conn.execute('UPDATE resource_wallet SET balance=balance-%s,updated_at=now() WHERE wallet_id=%s', (cost, selected['wallet_id']))
        amount, kind = -cost, 'PROCESS'
    conn.execute('''INSERT INTO resource_entry(wallet_id,user_id,job_id,entry_kind,amount)
        VALUES (%s,%s,%s,%s,%s)''', (selected['wallet_id'], user['user_id'], job_id, kind, amount))
    return kind


def refund_canceled_job(conn, job_id):
    refund = one(conn, '''INSERT INTO resource_entry(wallet_id,user_id,job_id,entry_kind,amount)
        SELECT e.wallet_id,e.user_id,e.job_id,'JOB_CANCEL',-e.amount
        FROM resource_entry e JOIN processing_job j USING (job_id)
        WHERE j.job_id=%s AND j.job_status_code='CANCELED' AND e.entry_kind IN ('PROCESS','FREE')
        ON CONFLICT (job_id) WHERE entry_kind='JOB_CANCEL' DO NOTHING
        RETURNING wallet_id,amount''', (job_id,))
    if not refund:
        return
    if refund['amount'] > 0:
        conn.execute('UPDATE resource_wallet SET balance=balance+%s WHERE wallet_id=%s',
                     (refund['amount'], refund['wallet_id']))
    else:
        conn.execute("""UPDATE resource_daily_usage d SET used=d.used-1
            FROM resource_entry e
            WHERE e.job_id=%s AND e.entry_kind='FREE' AND d.user_id=e.user_id AND d.used>0
              AND d.usage_date=(e.created_at AT TIME ZONE 'Asia/Ho_Chi_Minh')::date""", (job_id,))


def credit_topup(conn, payment):
    conn.execute('''INSERT INTO resource_entry(wallet_id,user_id,payment_id,entry_kind,amount)
        VALUES (%s,%s,%s,'TOPUP',%s)''',
                 (payment['wallet_id'], payment['user_id'], payment['payment_id'], payment['credit_amount']))
    conn.execute('UPDATE resource_wallet SET balance=balance+%s,updated_at=now() WHERE wallet_id=%s',
                 (payment['credit_amount'], payment['wallet_id']))
    audit(conn, payment['user_id'], 'TOPUP_RESOURCES', 'payment', payment['payment_id'], {'credits': payment['credit_amount']})
