import importlib
import json

import httpx
import pytest
from fastapi import HTTPException

from app.core import config


@pytest.fixture
def adapter(monkeypatch):
    monkeypatch.setattr(config, 'ASSISTANT_ENABLED', True)
    monkeypatch.setattr(config, 'ASSISTANT_PROVIDER', 'llamacpp', raising=False)
    monkeypatch.setattr(config, 'LLAMA_CPP_BASE_URL', 'http://127.0.0.1:11435', raising=False)
    monkeypatch.setattr(config, 'LLAMA_CPP_MODEL', 'thanh-am-local', raising=False)
    monkeypatch.setattr(config, 'ASSISTANT_CONTEXT_TOKENS', 8192)
    return importlib.import_module('app.services.local_llm')


def install_server(monkeypatch, *, model=None, props=None, reply=None):
    requests = []
    client = httpx.AsyncClient

    async def handle(request):
        requests.append(request)
        if request.url.path == '/v1/models':
            return httpx.Response(200, json={'data': [model or {
                'id': 'thanh-am-local', 'owned_by': 'llamacpp',
                'meta': {'n_ctx_train': 32768, 'n_params': 751000000, 'size': 522000000}}]})
        if request.url.path == '/props':
            return httpx.Response(200, json=props or {'model_path': '/models/qwen3.gguf',
                'default_generation_settings': {'n_ctx': 8192}})
        assert request.url.path == '/v1/chat/completions'
        return reply or httpx.Response(200, json={'model': 'thanh-am-local', 'choices': [
            {'finish_reason': 'stop', 'message': {'role': 'assistant', 'content': '{"kind":"REFUSAL"}'}}]})

    def connect(**kwargs):
        assert kwargs['trust_env'] is False and kwargs['follow_redirects'] is False
        return client(transport=httpx.MockTransport(handle), **kwargs)

    monkeypatch.setattr(httpx, 'AsyncClient', connect)
    return requests


def test_llamacpp_uses_local_gguf_and_constrained_json(adapter, monkeypatch):
    requests = install_server(monkeypatch)
    assert adapter.capabilities()['model_ready'] is True
    assert adapter.capabilities()['local_verified'] is True
    schema = {'type': 'object', 'properties': {'kind': {'type': 'string'}}}
    messages = [{'role': 'user', 'content': 'Xin chào'}]
    assert adapter.generate(messages, schema) == {'kind': 'REFUSAL'}
    payload = json.loads(requests[-1].content)
    assert payload['messages'] == messages
    assert payload['response_format']['json_schema']['schema'] == schema
    assert payload['chat_template_kwargs']['enable_thinking'] is False
    assert payload['stream'] is False and payload['max_tokens'] <= 1024
    assert payload['cache_prompt'] is False


@pytest.mark.parametrize('model,props', [
    ({'id': 'other', 'owned_by': 'llamacpp', 'meta': {'n_ctx_train': 32768}}, None),
    ({'id': 'thanh-am-local', 'owned_by': 'other', 'meta': None}, None),
    (None, {'model_path': 'https://outside/model.gguf', 'default_generation_settings': {'n_ctx': 8192}}),
    (None, {'model_path': '/models/qwen3.gguf', 'default_generation_settings': {'n_ctx': 1024}}),
])
def test_unverified_llamacpp_never_receives_chat(adapter, monkeypatch, model, props):
    requests = install_server(monkeypatch, model=model, props=props)
    with pytest.raises(HTTPException) as failure:
        adapter.generate([{'role': 'user', 'content': 'Nội dung riêng tư'}], {'type': 'object'})
    assert failure.value.status_code == 503
    assert requests
    assert all(request.url.path != '/v1/chat/completions' for request in requests)


def test_llamacpp_rejects_public_origin_before_http(adapter, monkeypatch):
    requests = install_server(monkeypatch)
    monkeypatch.setattr(config, 'LLAMA_CPP_BASE_URL', 'http://8.8.8.8:11435')
    assert adapter.capabilities()['local_verified'] is False
    assert not requests


@pytest.mark.parametrize('reply', [
    {'model': 'thanh-am-local', 'choices': [{'finish_reason': 'length', 'message': {'content': '{}'}}]},
    {'model': 'other', 'choices': [{'finish_reason': 'stop', 'message': {'content': '{}'}}]},
    {'model': 'thanh-am-local', 'choices': [{'finish_reason': 'stop', 'message': {'content': 'not JSON'}}]},
])
def test_llamacpp_invalid_generation_fails_closed(adapter, monkeypatch, reply):
    install_server(monkeypatch, reply=httpx.Response(200, json=reply))
    with pytest.raises(HTTPException) as failure:
        adapter.generate([{'role': 'user', 'content': 'Kiểm tra'}], {'type': 'object'})
    assert failure.value.status_code == 502
