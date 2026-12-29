"""The acceptance script creates an account before logging in."""
import importlib.util
import os
from pathlib import Path
import subprocess
import sys

import pytest


@pytest.fixture
def pipeline():
    path = Path(__file__).resolve().parents[2] / 'scripts/verify_pipeline.py'
    spec = importlib.util.spec_from_file_location('pipeline_registration_test', path)
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


def test_acceptance_account_registers_then_logs_in(pipeline, monkeypatch):
    monkeypatch.setattr(pipeline, 'getpass', lambda prompt: '012345')
    calls = []
    def expect(path, body, **kwargs):
        calls.append((path, body, kwargs))
        if path == '/auth/register/otp':
            assert kwargs == {'status': 202}
            return {'ok': True}
        if path == '/auth/register':
            assert body['otp'] == '012345'
            assert kwargs == {'status': 201}
            return {'user_role_code': 'MEMBER'}
        if path == '/auth/login':
            return {'access_token': 'test-access-token'}
        pytest.fail(path)
    email, password, token = pipeline.register_account(expect, 'test-account@example.com')
    assert email == 'test-account@example.com' and token == 'test-access-token'
    assert [call[0] for call in calls] == ['/auth/register/otp', '/auth/register', '/auth/login']
    assert calls[1][1]['password'] == password == calls[2][1]['password']


def test_acceptance_account_does_not_login_after_failed_registration(pipeline):
    calls = []
    def expect(path, body, **kwargs):
        calls.append(path)
        raise AssertionError('Registration rejected')
    with pytest.raises(AssertionError, match='Registration rejected'):
        pipeline.register_account(expect, 'test-account@example.com')
    assert calls == ['/auth/register/otp']


def test_acceptance_help_supports_vietnamese_on_non_utf8_console():
    script = Path(__file__).resolve().parents[2] / 'scripts/verify_pipeline.py'
    result = subprocess.run([sys.executable, str(script), '--help'], capture_output=True,
        env={**os.environ, 'PYTHONIOENCODING': 'ascii'}, timeout=15)
    assert result.returncode == 0, result.stderr.decode('utf-8', errors='replace')
    assert '--outsider-email' in result.stdout.decode('utf-8')
