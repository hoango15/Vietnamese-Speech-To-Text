from contextlib import nullcontext
from concurrent.futures import ThreadPoolExecutor
from threading import Event
from uuid import uuid4

import pytest
from fastapi import HTTPException

from app.api import admin


class OrganizationConnection:
    def __init__(self, actor):
        self.actor = actor
        self.name = 'Original workspace'
        self.locked = False
        self.audits = []
        self.row = None

    def execute(self, sql, params=()):
        if sql.startswith('SELECT pg_advisory_xact_lock'):
            self.locked = True
        elif sql.startswith('SELECT * FROM app_user'):
            assert self.locked, 'Reauthorization must follow the management lock'
            self.row = self.actor
        elif sql.startswith('UPDATE organization'):
            self.name = params[0]
            self.row = {'organization_id': params[1], 'organization_name': self.name}
        elif sql.startswith('INSERT INTO audit_log'):
            self.audits.append(params)
        else:
            pytest.fail(f'Unexpected SQL: {sql}')
        return self

    def fetchone(self):
        return self.row


@pytest.fixture
def organization_request(monkeypatch):
    actor = {'user_id': uuid4(), 'organization_id': uuid4(),
             'user_role_code': 'ADMIN', 'is_active': True}
    authenticated = dict(actor)
    conn = OrganizationConnection(actor)
    monkeypatch.setattr(admin, 'connection', lambda: nullcontext(conn))
    return authenticated, actor, conn


@pytest.mark.parametrize('change', [{'user_role_code': 'MEMBER'}, {'user_role_code': 'COMPANY_OWNER'}, {'is_active': False}])
def test_workspace_rename_rejects_admin_revoked_after_authentication(organization_request, change):
    authenticated, actor, conn = organization_request
    actor.update(change)

    with pytest.raises(HTTPException) as error:
        admin.update_org(admin.OrganizationBody(organization_name='Unauthorized rename'), authenticated)

    assert error.value.status_code == 403
    assert conn.name == 'Original workspace'
    assert conn.audits == []


def test_current_admin_can_rename_workspace_and_record_audit(organization_request):
    authenticated, actor, conn = organization_request

    result = admin.update_org(admin.OrganizationBody(organization_name='Renamed workspace'), authenticated)

    assert result == {'organization_id': actor['organization_id'], 'organization_name': 'Renamed workspace'}
    assert conn.name == 'Renamed workspace'
    assert len(conn.audits) == 1
    assert conn.audits[0][:4] == (actor['user_id'], 'UPDATE', 'organization', str(actor['organization_id']))


@pytest.mark.parametrize('change', ['demote', 'disable'])
def test_workspace_rename_waits_and_rechecks_concurrent_admin_revocation(api, accounts, change):
    from app.core.db import connection, one

    with connection() as conn:
        authenticated = one(conn, 'SELECT * FROM app_user WHERE user_id=%s', (accounts['admin']['user_id'],))
        original_name = one(conn, 'SELECT organization_name FROM organization WHERE organization_id=%s',
                            (authenticated['organization_id'],))['organization_name']
        audit_params = (authenticated['user_id'], str(authenticated['organization_id']))
        original_audits = one(conn, """SELECT count(*) AS n FROM audit_log WHERE user_id=%s
            AND entity_name='organization' AND entity_id=%s AND action_name='UPDATE'""", audit_params)['n']
    started, done = Event(), Event()

    def rename():
        started.set()
        try:
            return admin.update_org(admin.OrganizationBody(organization_name='Unauthorized '+uuid4().hex), authenticated)
        except HTTPException as error:
            return error
        finally:
            done.set()

    with ThreadPoolExecutor(max_workers=1) as pool:
        with connection() as conn:
            conn.execute('SELECT pg_advisory_xact_lock(72363412)')
            if change == 'demote':
                conn.execute("UPDATE app_user SET user_role_code='MEMBER' WHERE user_id=%s", (authenticated['user_id'],))
            else:
                conn.execute('UPDATE app_user SET is_active=false WHERE user_id=%s', (authenticated['user_id'],))
            future = pool.submit(rename)
            assert started.wait(5), 'Rename worker did not start'
            finished_before_commit = done.wait(1)
        result = future.result(timeout=10)

    assert not finished_before_commit, 'Workspace mutation bypassed the uncommitted management change'
    assert isinstance(result, HTTPException)
    assert result.status_code == 403
    with connection() as conn:
        assert one(conn, 'SELECT organization_name FROM organization WHERE organization_id=%s',
                   (authenticated['organization_id'],))['organization_name'] == original_name
        assert one(conn, """SELECT count(*) AS n FROM audit_log WHERE user_id=%s
            AND entity_name='organization' AND entity_id=%s AND action_name='UPDATE'""", audit_params)['n'] == original_audits
