import asyncio
import importlib
import json
import socket
import time

import httpx
import pytest
from fastapi import HTTPException

from app.core import config


@pytest.fixture
def adapter(monkeypatch):
    monkeypatch.setattr(config, 'ASSISTANT_ENABLED', True, raising=False)
    monkeypatch.setattr(config, 'OLLAMA_BASE_URL', 'http://127.0.0.1:11434', raising=False)
    monkeypatch.setattr(config, 'OLLAMA_MODEL', 'fixture:latest', raising=False)
    monkeypatch.setattr(config, 'ASSISTANT_CONTEXT_TOKENS', 8192, raising=False)
    monkeypatch.setattr(config, 'ASSISTANT_TIMEOUT_SECONDS', 120, raising=False)
    return importlib.import_module('app.services.local_llm')


LOCAL_MODEL = {
    'name': 'fixture:latest', 'model': 'fixture:latest', 'size': 1_200_000_000,
    'digest': '9' * 64, 'modified_at': '2026-11-20T01:00:00Z',
    'details': {'format': 'gguf', 'family': 'llama'},
}
LOCAL_SHOW = {
    'details': {'format': 'gguf', 'family': 'llama'},
    'model_info': {'general.architecture': 'llama', 'llama.context_length': 32768},
    'capabilities': ['completion'],
}
MESSAGES = [{'role': 'user', 'content': 'Tóm tắt dự án.'}]
SCHEMA = {'type': 'object', 'additionalProperties': False}


def install_ollama(monkeypatch, chat=None, *, tags=None, show=None):
    requests = []
    client = httpx.AsyncClient

    async def handle(request):
        requests.append(request)
        if request.url.path == '/api/tags':
            return httpx.Response(200, json={'models': [LOCAL_MODEL if tags is None else tags]})
        if request.url.path == '/api/show':
            return httpx.Response(200, json=LOCAL_SHOW if show is None else show)
        assert request.url.path == '/api/chat'
        if callable(chat):
            return await chat(request)
        return chat if chat is not None else chat_reply('{"answer":"Hướng dẫn."}')

    def connect(**kwargs):
        assert kwargs['trust_env'] is False
        assert kwargs['follow_redirects'] is False
        return client(transport=httpx.MockTransport(handle), **kwargs)

    monkeypatch.setattr(httpx, 'AsyncClient', connect)
    return requests


def chat_reply(content, **payload):
    return httpx.Response(200, json={
        'model': 'fixture:latest', 'done': True, 'done_reason': 'stop',
        'message': {'role': 'assistant', 'content': content}, **payload,
    })


def test_verified_local_model_receives_schema_and_limits(adapter, monkeypatch):
    requests = install_ollama(monkeypatch)
    status = adapter.capabilities()
    assert status['enabled'] and status['local_verified'] and status['model_ready']
    assert adapter.generate(MESSAGES, SCHEMA) == {'answer': 'Hướng dẫn.'}
    assert [r.url.path for r in requests] == [
        '/api/tags', '/api/show', '/api/tags', '/api/show', '/api/chat',
    ]
    assert json.loads(requests[-2].content) == {'model': 'fixture:latest'}
    payload = json.loads(requests[-1].content)
    assert payload['messages'] == MESSAGES
    assert payload['format'] == SCHEMA
    assert payload['model'] == 'fixture:latest'
    assert payload['stream'] is False
    assert payload['options']['num_ctx'] == 8192
    assert 0 < payload['options']['num_predict'] <= 1024


def test_internal_hostname_connects_to_the_verified_ip(adapter, monkeypatch):
    requests = install_ollama(monkeypatch)
    monkeypatch.setattr(config, 'OLLAMA_BASE_URL', 'http://ollama:11434')
    looked_up = []

    def addresses(host, port, *args, **kwargs):
        looked_up.append((host, port))
        ip = '172.18.0.8' if len(looked_up) == 1 else '142.250.1.1'
        return [(socket.AF_INET, socket.SOCK_STREAM, 6, '', (ip, port))]

    monkeypatch.setattr(socket, 'getaddrinfo', addresses)
    adapter.generate(MESSAGES, SCHEMA)
    assert looked_up == [('ollama', 11434)]
    assert {r.url.host for r in requests} == {'172.18.0.8'}
    assert {r.headers['host'] for r in requests} == {'ollama:11434'}


@pytest.mark.parametrize('url', [
    'http://8.8.8.8:11434', 'http://169.254.169.254', 'http://224.0.0.1',
    'http://100.64.0.1', 'http://[::ffff:a9fe:a9fe]:11434', 'http://[fe80::1]',
    'http://user:pass@127.0.0.1', 'http://127.0.0.1/path', 'http://127.0.0.1?a=b',
])
def test_unsafe_model_origin_is_rejected_before_http(adapter, monkeypatch, url):
    requests = install_ollama(monkeypatch)
    monkeypatch.setattr(config, 'OLLAMA_BASE_URL', url)
    assert adapter.capabilities()['local_verified'] is False
    with pytest.raises(HTTPException) as result:
        adapter.generate(MESSAGES, SCHEMA)
    assert result.value.status_code == 503
    assert not requests


def test_any_public_dns_answer_disqualifies_internal_hostname(adapter, monkeypatch):
    requests = install_ollama(monkeypatch)
    monkeypatch.setattr(config, 'OLLAMA_BASE_URL', 'http://ollama:11434')
    monkeypatch.setattr(socket, 'getaddrinfo', lambda *_, **__: [
        (socket.AF_INET, socket.SOCK_STREAM, 6, '', ('172.18.0.8', 11434)),
        (socket.AF_INET, socket.SOCK_STREAM, 6, '', ('142.250.1.1', 11434)),
    ])
    assert adapter.capabilities()['local_verified'] is False
    assert not requests


@pytest.mark.parametrize('tags,show,model', [
    ({**LOCAL_MODEL, 'remote_host': 'https://ollama.com'}, None, 'fixture:latest'),
    (None, {**LOCAL_SHOW, 'remote_model': 'fixture'}, 'fixture:latest'),
    (None, {'details': {'family': 'llama'}, 'model_info': {}}, 'fixture:latest'),
    (None, None, 'fixture:70b-cloud'),
    (None, None, ''),
])
def test_unverified_model_never_receives_messages(adapter, monkeypatch, tags, show, model):
    requests = install_ollama(monkeypatch, tags=tags, show=show)
    monkeypatch.setattr(config, 'OLLAMA_MODEL', model)
    assert adapter.capabilities()['model_ready'] is False
    with pytest.raises(HTTPException) as result:
        adapter.generate(MESSAGES, SCHEMA)
    assert result.value.status_code == 503
    assert '/api/chat' not in [r.url.path for r in requests]


def test_disabled_adapter_does_not_probe_model(adapter, monkeypatch):
    requests = install_ollama(monkeypatch)
    monkeypatch.setattr(config, 'ASSISTANT_ENABLED', False)
    assert adapter.capabilities()['enabled'] is False
    with pytest.raises(HTTPException) as result:
        adapter.generate(MESSAGES, SCHEMA)
    assert result.value.status_code == 503
    assert not requests


@pytest.mark.parametrize('reply', [
    chat_reply('Here is your JSON: {}'),
    chat_reply('["not a JSON object"]'),
    chat_reply('{"answer": 1, "answer": 2}'),
    chat_reply('{"answer": NaN}'),
    chat_reply('{"answer": 1e999}'),
    chat_reply('{"answer": "venue"}', done_reason='length'),
    chat_reply('{"answer": "venue"}', remote_host='https://ollama.com'),
    httpx.Response(200, content=b'x' * 100_000),
    httpx.Response(302, headers={'location': 'https://example.com/api/chat'}),
])
def test_invalid_or_oversized_model_output_fails_closed(adapter, monkeypatch, reply):
    requests = install_ollama(monkeypatch, chat=reply)
    with pytest.raises(HTTPException) as result:
        adapter.generate(MESSAGES, SCHEMA)
    assert result.value.status_code == 502
    assert len(requests) == 3


def test_prompt_budget_is_checked_before_http(adapter, monkeypatch):
    requests = install_ollama(monkeypatch)
    with pytest.raises(HTTPException) as result:
        adapter.generate([{'role': 'user', 'content': 'á' * 100_000}], SCHEMA)
    assert result.value.status_code == 413
    assert not requests


def test_generation_deadline_includes_waiting_for_response(adapter, monkeypatch):
    async def slow_chat(request):
        await asyncio.sleep(1)
        return chat_reply('{}')

    install_ollama(monkeypatch, chat=slow_chat)
    monkeypatch.setattr(config, 'ASSISTANT_TIMEOUT_SECONDS', 0.05)
    with pytest.raises(HTTPException) as result:
        adapter.generate(MESSAGES, SCHEMA)
    assert result.value.status_code == 504


def test_resolution_cannot_consume_the_turn_deadline(adapter, monkeypatch):
    requests = install_ollama(monkeypatch)
    monkeypatch.setattr(config, 'OLLAMA_BASE_URL', 'http://ollama:11434')

    def resolve_slowly(*args, **kwargs):
        time.sleep(0.3)
        return [(socket.AF_INET, socket.SOCK_STREAM, 6, '', ('172.18.0.8', 11434))]

    monkeypatch.setattr(socket, 'getaddrinfo', resolve_slowly)
    token = adapter.deadline.set(time.monotonic() + 0.05)
    try:
        with pytest.raises(HTTPException) as result:
            adapter.generate(MESSAGES, SCHEMA)
        assert result.value.status_code == 504
        assert not requests
    finally:
        adapter.deadline.reset(token)
