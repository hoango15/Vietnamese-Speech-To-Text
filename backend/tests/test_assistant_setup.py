import hashlib
import importlib.util
import io
from pathlib import Path

import pytest


@pytest.fixture
def setup():
    path = Path(__file__).resolve().parents[2] / 'scripts/setup_assistant_light.py'
    assert path.exists(), 'Lightweight setup script is missing'
    spec = importlib.util.spec_from_file_location('assistant_setup', path)
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


def test_setup_needs_explicit_download_when_model_missing(setup, tmp_path, monkeypatch):
    monkeypatch.setattr(setup.urllib.request, 'urlopen', lambda *args, **kwargs: pytest.fail('No network without opt-in'))
    with pytest.raises(RuntimeError, match='--download'):
        setup.fetch('https://example.com/model', tmp_path / 'model.gguf', '0' * 64, 5, False)


def test_setup_reuses_verified_model_without_download(setup, tmp_path, monkeypatch):
    target = tmp_path / 'model.gguf'
    target.write_bytes(b'model')
    monkeypatch.setattr(setup.urllib.request, 'urlopen', lambda *args, **kwargs: pytest.fail('Verified model must be reused'))
    setup.fetch('https://example.com/model', target, hashlib.sha256(b'model').hexdigest(), 5, False)
    assert target.read_bytes() == b'model'


def test_setup_rejects_bad_checksum_and_preserves_existing_file(setup, tmp_path, monkeypatch):
    target = tmp_path / 'model.gguf'
    target.write_bytes(b'old')
    monkeypatch.setattr(setup.urllib.request, 'urlopen', lambda *args, **kwargs: io.BytesIO(b'bad'))
    with pytest.raises(RuntimeError, match='SHA256'):
        setup.fetch('https://example.com/model', target, '0' * 64, 3, True)
    assert target.read_bytes() == b'old'
    assert list(tmp_path.iterdir()) == [target]
