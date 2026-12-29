"""Catch password disclosure, forged sessions and role escalation."""
import pytest


def test_password_is_salted_and_wrong_password_is_rejected():
    from app.core.security import hash_password, verify_password
    a = hash_password('MatKhau123!')
    b = hash_password('MatKhau123!')
    assert a != b and 'MatKhau123!' not in a
    assert verify_password('MatKhau123!', a)
    assert not verify_password('sai-mat-khau', a)
    assert not verify_password('MatKhau123!', 'invalid-hash')


def test_access_token_rejects_tampering_and_expired_token():
    from app.core.security import encode_access, decode_access
    token = encode_access('user-id', 'session-id')
    assert decode_access(token)['sid'] == 'session-id'
    with pytest.raises(Exception):
        decode_access(token[:-8] + 'tampered')
    with pytest.raises(Exception):
        decode_access(encode_access('user-id', 'session-id', lifetime=-1))


def test_registration_rejects_role_injection_and_weak_password():
    from app.api.auth import RegisterBody
    from pydantic import ValidationError
    with pytest.raises(ValidationError):
        RegisterBody(email='test@example.com', full_name='Test', password='MatKhau123!', role='ADMIN')
    with pytest.raises(ValidationError):
        RegisterBody(email='test@example.com', full_name='Test', password='123')


def test_storage_keys_cannot_escape_root(tmp_path):
    from app.core.config import storage_path
    assert storage_path('abc/file.mp4', root=tmp_path) == tmp_path / 'abc/file.mp4'
    with pytest.raises(ValueError):
        storage_path('../secrets.txt', root=tmp_path)
    with pytest.raises(ValueError):
        storage_path('C:/Windows/system.ini', root=tmp_path)


def test_access_token_allows_small_issued_at_skew_but_never_extends_expiry(monkeypatch):
    from datetime import datetime, timezone
    import jwt
    from app.core import config, security
    now = datetime(2026, 11, 5, tzinfo=timezone.utc)
    class Clock(datetime):
        @classmethod
        def now(cls, tz=None):
            return now
    monkeypatch.setattr(security, 'datetime', Clock)
    monkeypatch.setattr(jwt.api_jwt, 'datetime', Clock)
    def token(iat, expiry):
        return jwt.encode({'sub': 'user-id', 'sid': 'session-id', 'iat': iat, 'exp': expiry,
                           'iss': 'thanh-am', 'aud': 'thanh-am-web'}, config.JWT_SECRET, algorithm='HS256')
    timestamp = now.timestamp()
    assert security.decode_access(token(timestamp + 2, timestamp + 900))['sid'] == 'session-id'
    with pytest.raises(jwt.ImmatureSignatureError):
        security.decode_access(token(timestamp + 6, timestamp + 900))
    with pytest.raises(jwt.ExpiredSignatureError):
        security.decode_access(token(timestamp - 900, timestamp - 1))
    with pytest.raises(jwt.InvalidIssuedAtError):
        security.decode_access(token('invalid', timestamp + 900))
