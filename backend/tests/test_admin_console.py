from uuid import uuid4

from app.core.db import connection
from .test_personal_projects import create, upload


def test_console_requires_admin(api, accounts):
    for route in ('overview', 'jobs', 'uploads', 'audit', 'system'):
        assert api.get('/api/admin/' + route).status_code == 401
        for role in ('manager', 'member', 'viewer'):
            assert api.get('/api/admin/' + route, headers=accounts[role]['headers']).status_code == 403


def test_console_filters_before_pagination_and_hides_storage_keys(api, accounts):
    h = accounts['admin']['headers']
    term = 'console-' + uuid4().hex
    p = create(api, accounts['member'], project_title=term, project_type='AUDIO')
    pid = p['project_id']
    uid = upload(api, accounts['member']['headers'], pid, name=term + '.wav')
    mid = api.post(f'/api/uploads/{uid}/complete', headers=accounts['member']['headers']).json()['media_file_id']
    with connection() as conn:
        for i in range(3):
            conn.execute("INSERT INTO processing_job(project_id,media_file_id,requested_by_user_id,asr_model_name,job_kind) VALUES (%s,%s,%s,'base','TRANSCRIBE')", (pid, mid, accounts['member']['user_id']))
    jobs = api.get('/api/admin/jobs', headers=h, params={'q': term, 'status': 'QUEUED', 'kind': 'TRANSCRIBE', 'page_size': 2, 'page': 2})
    assert jobs.status_code == 200, jobs.text
    assert jobs.json()['total'] == 3 and len(jobs.json()['items']) == 1
    assert jobs.json()['items'][0]['project_title'] == term
    assert any(stage['job_stage_type_code'] == 'ASR' for stage in jobs.json()['items'][0]['stages'])
    assert api.get('/api/admin/jobs', headers=h, params={'q': term, 'status': 'FAILED'}).json()['total'] == 0
    uploads = api.get('/api/admin/uploads', headers=h, params={'q': term, 'status': 'COMPLETED'}).json()
    assert uploads['total'] == 1 and str(uploads['items'][0]['upload_id']) == uid
    assert 'storage_key' not in uploads['items'][0] and 'checksum_sha256' not in uploads['items'][0]
    audit = api.get('/api/admin/audit', headers=h, params={'q': pid, 'entity': 'project', 'action': 'CREATE', 'page_size': 1}).json()
    assert audit['total'] == 1 and audit['items'][0]['entity_id'] == pid
    assert api.get('/api/admin/audit', headers=h, params={'q': pid, 'action': 'DELETE'}).json()['total'] == 0
    assert api.get('/api/admin/jobs?status=INVALID', headers=h).status_code == 422
    assert api.get('/api/admin/uploads?status=INVALID', headers=h).status_code == 422


def test_overview_returns_real_counts_and_seven_calendar_days(api, accounts):
    h = accounts['admin']['headers']
    before = api.get('/api/admin/overview', headers=h)
    assert before.status_code == 200, before.text
    p = create(api, accounts['member'])
    after = api.get('/api/admin/overview', headers=h).json()
    assert after['stats']['projects'] == before.json()['stats']['projects'] + 1
    assert len(after['daily_jobs']) == 7
    dates = [r['day'] for r in after['daily_jobs']]
    assert dates == sorted(set(dates))
    assert all(r['total'] >= r['succeeded'] + r['failed'] for r in after['daily_jobs'])
    assert any(r['entity_id'] == p['project_id'] for r in after['activities'])


def test_console_does_not_include_other_company_data(api, accounts):
    import psycopg
    from app.core import config
    org, uid, pid = uuid4(), uuid4(), uuid4()
    term = 'foreign-' + uuid4().hex
    h = accounts['admin']['headers']
    before = api.get('/api/admin/overview', headers=h).json()['stats']
    with psycopg.connect(config.MIGRATION_DATABASE_URL) as conn:
        conn.execute('INSERT INTO organization(organization_id,organization_name) VALUES (%s,%s)', (org, term))
        conn.execute("INSERT INTO app_user(user_id,organization_id,email,full_name,password_hash,user_role_code) VALUES (%s,%s,%s,%s,'unused','ADMIN')", (uid, org, term + '@example.com', term))
        conn.execute("INSERT INTO project(project_id,organization_id,owner_user_id,project_title,project_scope,project_type) VALUES (%s,%s,%s,%s,'PERSONAL','VIDEO')", (pid, org, uid, term))
        mid = conn.execute("INSERT INTO media_file(project_id,media_kind_code,storage_key,file_name,file_size_bytes) VALUES (%s,'ORIGINAL_AUDIO',%s,%s,10) RETURNING media_file_id", (pid, term, term)).fetchone()[0]
        conn.execute("INSERT INTO processing_job(project_id,media_file_id,requested_by_user_id,asr_model_name) VALUES (%s,%s,%s,'base')", (pid, mid, uid))
        conn.execute("INSERT INTO upload_session(project_id,user_id,file_name,expected_size_bytes,expires_at) VALUES (%s,%s,%s,100,now()+interval '1 hour')", (pid, uid, term))
        conn.execute("INSERT INTO audit_log(user_id,action_name,entity_name,entity_id) VALUES (%s,'CREATE','project',%s)", (uid, str(pid)))
    assert api.get('/api/admin/audit', headers=h, params={'q': term}).json()['total'] == 0
    assert api.get('/api/admin/jobs', headers=h, params={'q': term}).json()['total'] == 0
    assert api.get('/api/admin/uploads', headers=h, params={'q': term}).json()['total'] == 0
    assert not any(r['entity_id'] == str(pid) for r in api.get('/api/admin/overview', headers=h).json()['activities'])
    assert api.get('/api/admin/overview', headers=h).json()['stats'] == before


def test_system_probes_report_failures_without_connection_secrets(api, accounts, monkeypatch, tmp_path):
    import redis
    from app.core import config
    def unavailable(*args, **kwargs):
        raise redis.ConnectionError('redis://secret-password@private-host')
    monkeypatch.setattr(redis.Redis, 'from_url', unavailable)
    path = tmp_path / 'not-a-directory'
    path.write_text('file')
    monkeypatch.setattr(config, 'STORAGE_ROOT', path)
    response = api.get('/api/admin/system', headers=accounts['admin']['headers'])
    assert response.status_code == 200, response.text
    services = response.json()['services']
    assert services['database']['status'] == 'ok'
    assert services['redis']['status'] == 'error'
    assert services['worker']['status'] == 'unknown'
    assert services['storage']['status'] == 'error'
    assert 'secret-password' not in response.text and 'private-host' not in response.text


def test_workspace_season_is_shared_but_admin_only(api, accounts):
    url = '/api/organizations/current'
    admin = accounts['admin']['headers']
    member = accounts['member']['headers']
    original = api.get(url, headers=admin).json()['season']
    for role in ('member', 'viewer', 'manager'):
        assert api.patch(url + '/season', headers=accounts[role]['headers'], json={'season':'tet'}).status_code == 403
    assert api.patch(url + '/season', headers=admin, json={'season':'other'}).status_code == 422
    try:
        for season in ('tet', 'christmas', 'mid_autumn', 'default'):
            response = api.patch(url + '/season', headers=admin, json={'season':season})
            assert response.status_code == 200, response.text
            assert api.get(url, headers=member).json()['season'] == season
    finally:
        api.patch(url + '/season', headers=admin, json={'season':original})
