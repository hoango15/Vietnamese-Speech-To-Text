import asyncio
from contextvars import ContextVar
from functools import partial
from ipaddress import ip_address, ip_network
import json
from math import isfinite
import re
import socket
import time
from urllib.parse import urlsplit

from anyio import to_thread
import httpx
from fastapi import HTTPException

from ..core import config


deadline: ContextVar[float | None] = ContextVar('assistant_llm_deadline', default=None)
_LOCAL_NETWORKS = tuple(map(ip_network, ('10.0.0.0/8', '172.16.0.0/12', '192.168.0.0/16', 'fc00::/7')))
_CHAT_BYTES = 64 * 1024
_PROBE_BYTES = 512 * 1024
_DISABLED = 'Trợ lý Thanh Âm đang tắt.'
_ENDPOINT = 'Chưa kết nối được mô hình nội bộ. Hãy liên hệ quản trị viên.'
_MODEL = 'Chưa xác minh được mô hình cục bộ. Hãy liên hệ quản trị viên.'
_INVALID = 'Mô hình trả về kết quả không hợp lệ. Hãy thử lại.'
_TIMEOUT = 'Mô hình phản hồi quá chậm. Hãy thử lại với yêu cầu ngắn hơn.'


async def _origin(base_url: str | None = None) -> tuple[str, str]:
    raw = (base_url if base_url is not None else config.OLLAMA_BASE_URL).strip()
    try:
        parsed = urlsplit(raw)
        host = parsed.hostname
        port = parsed.port if parsed.port is not None else 80
        if (parsed.scheme != 'http' or not host or port == 0 or '@' in parsed.netloc
                or parsed.path not in ('', '/') or re.search(r'[?#\s\\%]', raw)):
            raise ValueError()
        try:
            addresses = [ip_address(host)]
        except ValueError:
            if not re.fullmatch(r'[a-z0-9](?:[a-z0-9.-]*[a-z0-9])?\.?', host):
                raise ValueError() from None
            resolve = partial(socket.getaddrinfo, host, port, type=socket.SOCK_STREAM)
            answers = await to_thread.run_sync(resolve, abandon_on_cancel=True)
            addresses = [ip_address(answer[4][0]) for answer in answers]
        if not addresses or any(
            not (address.is_loopback or any(address in network for network in _LOCAL_NETWORKS))
            for address in addresses
        ):
            raise ValueError()
        # The HTTP connection uses a checked address so DNS cannot change its destination.
        address = min(addresses, key=lambda address: address.version)
        literal = f'[{address}]' if address.version == 6 else str(address)
        return f'http://{literal}:{port}', parsed.netloc
    except (ValueError, OSError):
        raise HTTPException(503, _ENDPOINT) from None


def _unique_keys(pairs: list[tuple]) -> dict:
    result = dict(pairs)
    if len(result) != len(pairs):
        raise ValueError('duplicate object key')
    return result


def _reject_constant(_name: str):
    raise ValueError('non-finite JSON value')


def _finite_float(value: str) -> float:
    result = float(value)
    if not isfinite(result):
        _reject_constant(value)
    return result


def _json_object(value: bytearray | str) -> dict:
    try:
        result = json.loads(
            value, object_pairs_hook=_unique_keys, parse_constant=_reject_constant, parse_float=_finite_float,
        )
        if not isinstance(result, dict):
            raise ValueError()
        return result
    except (ValueError, RecursionError):
        raise HTTPException(502, _INVALID) from None


async def _request(client: httpx.AsyncClient, method: str, path: str, limit: int, **kwargs) -> dict:
    async with client.stream(method, path, **kwargs) as response:
        if not response.is_success:
            if response.is_redirect:
                raise HTTPException(502, _INVALID)
            code = 503 if response.status_code in (404, 429, 503) else 502
            raise HTTPException(code, _MODEL if code == 503 else _INVALID)
        encoding = response.headers.get('content-encoding', '').lower()
        if encoding not in ('', 'identity'):
            raise HTTPException(502, _INVALID)
        data = bytearray()
        async for chunk in response.aiter_bytes(chunk_size=8192):
            if len(data) + len(chunk) > limit:
                raise HTTPException(502, _INVALID)
            data.extend(chunk)
        return _json_object(data)


def _model_name(model: str) -> str:
    return model if ':' in model.rsplit('/', 1)[-1] else f'{model}:latest'


def _is_remote(metadata: dict) -> bool:
    return bool(metadata.get('remote_host') or metadata.get('remote_model'))


async def _verify_model(client: httpx.AsyncClient, model: str, context: int) -> None:
    models = (await _request(client, 'GET', '/api/tags', _PROBE_BYTES)).get('models')
    if not isinstance(models, list):
        raise HTTPException(503, _MODEL)
    names = {
        _model_name(name) for item in models if isinstance(item, dict) and not _is_remote(item)
        if isinstance(name := item.get('model') or item.get('name'), str)
    }
    if _model_name(model) not in names:
        raise HTTPException(503, _MODEL)
    show = await _request(client, 'POST', '/api/show', _PROBE_BYTES, json={'model': model})
    info = show.get('model_info')
    architecture = info.get('general.architecture') if isinstance(info, dict) else None
    if not isinstance(architecture, str) or not architecture or _is_remote(show):
        raise HTTPException(503, _MODEL)
    length = info.get(f'{architecture}.context_length')
    if isinstance(length, int) and length < context:
        raise HTTPException(503, 'Ngữ cảnh cấu hình vượt khả năng của mô hình. Hãy liên hệ quản trị viên.')
    capabilities = show.get('capabilities')
    if capabilities is not None and (not isinstance(capabilities, list) or 'completion' not in capabilities):
        raise HTTPException(503, _MODEL)


async def _verify_llamacpp(client: httpx.AsyncClient, model: str, context: int) -> None:
    models = (await _request(client, 'GET', '/v1/models', _PROBE_BYTES)).get('data')
    if not isinstance(models, list) or len(models) != 1:
        raise HTTPException(503, _MODEL)
    loaded = models[0]
    info = loaded.get('meta') if isinstance(loaded, dict) else None
    if (not isinstance(info, dict) or loaded.get('id') != model or loaded.get('owned_by') != 'llamacpp'
            or _is_remote(loaded) or not all(isinstance(info.get(key), int) and info[key] > 0
                                          for key in ('n_params', 'size', 'n_ctx_train'))):
        raise HTTPException(503, _MODEL)
    props = await _request(client, 'GET', '/props', _PROBE_BYTES)
    path = props.get('model_path')
    settings = props.get('default_generation_settings')
    available = settings.get('n_ctx') if isinstance(settings, dict) else None
    if (not isinstance(path, str) or not path.lower().endswith('.gguf') or '://' in path
            or not isinstance(available, int) or min(available, info['n_ctx_train']) < context):
        raise HTTPException(503, _MODEL)


async def _run(payload: dict | None, context: int) -> dict | None:
    if not config.ASSISTANT_ENABLED:
        raise HTTPException(503, _DISABLED)
    provider = config.ASSISTANT_PROVIDER
    if provider not in ('ollama', 'llamacpp'):
        raise HTTPException(503, _MODEL)
    model = (config.LLAMA_CPP_MODEL if provider == 'llamacpp' else config.OLLAMA_MODEL).strip()
    if (not re.fullmatch(r'[A-Za-z0-9][A-Za-z0-9._:/-]{0,199}', model)
            or re.search(r'(?:^|[-_:./])cloud(?:$|[-_:./])', model, re.IGNORECASE)):
        raise HTTPException(503, _MODEL)
    timeout = min(config.ASSISTANT_TIMEOUT_SECONDS, 120) if payload else 5
    if (turn_deadline := deadline.get()) is not None:
        timeout = min(timeout, turn_deadline - time.monotonic())
    if timeout <= 0:
        raise HTTPException(504, _TIMEOUT)
    try:
        async with asyncio.timeout(timeout):
            origin, host = await _origin(config.LLAMA_CPP_BASE_URL if provider == 'llamacpp' else config.OLLAMA_BASE_URL)
            async with httpx.AsyncClient(
                base_url=origin, headers={'Host': host, 'Accept-Encoding': 'identity'},
                timeout=httpx.Timeout(timeout, connect=min(timeout, 3)),
                trust_env=False, follow_redirects=False,
            ) as client:
                async with asyncio.timeout(min(5, timeout)):
                    if provider == 'llamacpp':
                        await _verify_llamacpp(client, model, context)
                    else:
                        await _verify_model(client, model, context)
                if payload is None:
                    return None
                if provider == 'llamacpp':
                    response = await _request(client, 'POST', '/v1/chat/completions', _CHAT_BYTES, json={
                        'model': model, 'messages': payload['messages'], 'stream': False,
                        'temperature': 0, 'max_tokens': 768,
                        'response_format': {'type': 'json_schema', 'json_schema': {
                            'name': 'assistant_response', 'strict': True, 'schema': payload['format']}},
                        'chat_template_kwargs': {'enable_thinking': False}, 'cache_prompt': False,
                    })
                    choices = response.get('choices')
                    if (response.get('model') != model or not isinstance(choices, list) or len(choices) != 1
                            or not isinstance(choices[0], dict) or choices[0].get('finish_reason') != 'stop'):
                        raise HTTPException(502, _INVALID)
                    message = choices[0].get('message')
                    content = message.get('content') if isinstance(message, dict) else None
                    if not isinstance(content, str):
                        raise HTTPException(502, _INVALID)
                    return _json_object(content)
                response = await _request(
                    client, 'POST', '/api/chat', _CHAT_BYTES, json={'model': model, **payload},
                )
                if _is_remote(response) or response.get('done') is not True or response.get('done_reason') != 'stop':
                    raise HTTPException(502, _INVALID)
                message = response.get('message')
                content = message.get('content') if isinstance(message, dict) else None
                if not isinstance(content, str):
                    raise HTTPException(502, _INVALID)
                return _json_object(content)
    except httpx.ConnectTimeout:
        raise HTTPException(503, _ENDPOINT) from None
    except (TimeoutError, httpx.TimeoutException):
        raise HTTPException(504, _TIMEOUT) from None
    except httpx.RequestError:
        raise HTTPException(503, _ENDPOINT) from None


def _context() -> int:
    return min(32768, max(2048, config.ASSISTANT_CONTEXT_TOKENS))


def capabilities() -> dict:
    try:
        asyncio.run(_run(None, _context()))
    except HTTPException as exc:
        return {
            'enabled': config.ASSISTANT_ENABLED,
            'local_verified': False, 'model_ready': False, 'message': exc.detail,
        }
    return {
        'enabled': True, 'local_verified': True, 'model_ready': True,
        'message': 'Mô hình cục bộ đã sẵn sàng.',
    }


def generate(messages: list[dict], schema: dict) -> dict:
    """Generate one object. The caller validates it against the response schema."""
    context = _context()
    if (sum(len(message['content']) for message in messages) > context * 2
            or len(json.dumps(messages, ensure_ascii=False).encode('utf-8')) > context * 4):
        raise HTTPException(413, 'Ngữ cảnh quá dài. Hãy rút ngắn nội dung hoặc mở hội thoại mới.')
    payload = {
        'messages': messages, 'format': schema, 'stream': False,
        'think': False, 'truncate': False, 'shift': False,
        'options': {'num_ctx': context, 'num_predict': 768, 'temperature': 0},
    }
    return asyncio.run(_run(payload, context))
