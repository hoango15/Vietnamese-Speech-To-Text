import time
import threading
from concurrent.futures import ThreadPoolExecutor
import pytest


@pytest.mark.parametrize('operation',['login','refresh'])
def test_password_change_revokes_concurrent_session_issuance(api,accounts,monkeypatch,operation):
    from app.api import auth
    from app.core.db import connection
    from app.core.security import current_user
    from starlette.requests import Request
    from starlette.responses import Response
    from fastapi import HTTPException
    row=accounts['member']
    api.post('/api/auth/login',json={'email':row['email'],'password':'TestPassword123'})
    raw=api.cookies.get('refresh_token')
    with connection() as c:user=c.execute('SELECT * FROM app_user WHERE user_id=%s',(row['user_id'],)).fetchone()
    reached=threading.Event();release=threading.Event()
    if operation=='refresh':
        original=auth.issue_session
        def pause_issue(*args,**kwargs):
            reached.set();assert release.wait(5)
            return original(*args,**kwargs)
        monkeypatch.setattr(auth,'issue_session',pause_issue)
        request=Request({'type':'http','method':'POST','path':'/api/auth/refresh','headers':[(b'cookie',('refresh_token='+raw).encode())]})
        issue=lambda:auth.refresh(request,Response())
    else:
        original=auth.verify_password
        def pause_verify(*args,**kwargs):
            result=original(*args,**kwargs)
            if threading.current_thread().name.startswith('issuance'):
                reached.set();assert release.wait(5)
            return result
        monkeypatch.setattr(auth,'verify_password',pause_verify)
        request=Request({'type':'http','method':'POST','path':'/api/auth/login','headers':[]})
        issue=lambda:auth.login(auth.LoginBody(email=row['email'],password='TestPassword123'),Response(),request)
    with ThreadPoolExecutor(max_workers=1,thread_name_prefix='issuance') as issuer, ThreadPoolExecutor(max_workers=1,thread_name_prefix='password') as changer:
        issued=issuer.submit(issue)
        assert reached.wait(5)
        changed=changer.submit(auth.password,auth.PasswordBody(current_password='TestPassword123',new_password='NewPassword456'),user)
        try:
            deadline=time.monotonic()+3
            while not changed.done() and time.monotonic()<deadline:
                with connection() as c:
                    waiting=c.execute("SELECT count(*) AS n FROM pg_stat_activity WHERE datname=current_database() AND wait_event_type='Lock'").fetchone()['n']
                if waiting:break
                time.sleep(0.02)
        finally:release.set()
        result=issued.result(timeout=5)
        assert changed.result(timeout=5)=={'ok':True}
    with pytest.raises(HTTPException) as error:current_user('Bearer '+result['access_token'])
    assert error.value.status_code==401


def test_logout_revokes_refresh_replacement_if_dependency_read_preceded_rotation(api,accounts):
    from app.api import auth
    from app.core.security import current_user
    from starlette.requests import Request
    from starlette.responses import Response
    from fastapi import HTTPException
    member=accounts['member']
    result=api.post('/api/auth/login',json={'email':member['email'],'password':'TestPassword123'}).json()
    old_user=current_user('Bearer '+result['access_token'])
    raw=api.cookies.get('refresh_token')
    request=Request({'type':'http','method':'POST','path':'/api/auth/refresh','headers':[(b'cookie',('refresh_token='+raw).encode())]})
    rotated=auth.refresh(request,Response())
    auth.logout(request,Response(),old_user)
    with pytest.raises(HTTPException):current_user('Bearer '+rotated['access_token'])
