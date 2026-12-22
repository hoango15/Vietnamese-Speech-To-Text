from contextlib import nullcontext

from fastapi import FastAPI
from fastapi.testclient import TestClient

from app.api import payments


def test_demo_qr_flow(monkeypatch):
    app = FastAPI()
    app.include_router(payments.router)
    app.dependency_overrides[payments.current_user] = lambda: {'user_id': 'tester'}
    monkeypatch.setattr(payments, 'connection', lambda: nullcontext(None))
    monkeypatch.setattr(payments, '_demos', {})
    monkeypatch.setattr(payments, 'monotonic', lambda: 10)
    client = TestClient(app)
    path = '/payments/demo-qr'
    body = {'package_code': 'personal_starter'}
    assert client.post(path, json={**body, 'amount': 1}).status_code == 422
    demo = client.post(path, json=body).json()
    assert demo['amount'] == 50000 and demo['seconds'] == 300
    url = path + '/' + demo['token']
    app.dependency_overrides.clear()
    assert not client.get(url).json()['confirmed']
    assert client.post(url + '/confirm').json()['confirmed']
    assert client.get(url).json()['confirmed']
    assert client.post(url + '/confirm').json()['confirmed']
    monkeypatch.setattr(payments, 'monotonic', lambda: 310)
    assert client.post(url + '/confirm').status_code == 410
    assert client.get(url).status_code == 410
