import pytest
from fastapi import HTTPException


@pytest.fixture(autouse=True)
def light_provider(monkeypatch):
    from app.core import config
    monkeypatch.setattr(config, 'ASSISTANT_PROVIDER', 'llamacpp')


def test_light_support_routes_without_unrelated_parameter_fields(monkeypatch):
    from app.services import assistant, local_llm
    calls = []

    def generate(messages, schema):
        calls.append(messages)
        assert set(schema['properties']) == {'kind'}
        return {'kind': 'SUPPORT'}

    monkeypatch.setattr(local_llm, 'generate', generate)
    result = assistant.classify('Hướng dẫn upload', {'project_id': None, 'scope': 'SUPPORT'}, [])
    assert result.kind == 'SUPPORT' and result.question == 'Hướng dẫn upload'
    assert len(calls) == 1


def test_light_create_extracts_only_project_parameters(monkeypatch):
    from app.services import assistant, local_llm
    schemas = []

    def generate(messages, schema):
        schemas.append(schema)
        if len(schemas) == 1:
            return {'kind': 'CREATE'}
        assert set(schema['properties']) == {'project_title', 'project_description', 'project_type', 'project_scope', 'company_id'}
        return {'project_title': 'Họp nhóm', 'project_type': 'AUDIO', 'project_scope': 'PERSONAL'}

    monkeypatch.setattr(local_llm, 'generate', generate)
    result = assistant.classify('Tạo dự án âm thanh cá nhân tên Họp nhóm', {'project_id': None, 'scope': 'SUPPORT'}, [])
    assert result.kind == 'CREATE' and result.project_title == 'Họp nhóm'
    assert result.project_type == 'AUDIO' and result.project_scope == 'PERSONAL'


def test_light_extraction_rejects_extra_identity_fields(monkeypatch):
    from app.services import assistant, local_llm
    results = iter([{'kind': 'CREATE'}, {'user_id': 'admin'}])
    monkeypatch.setattr(local_llm, 'generate', lambda *args: next(results))
    with pytest.raises(HTTPException) as failure:
        assistant.classify('Tạo dự án', {'project_id': None, 'scope': 'SUPPORT'}, [])
    assert failure.value.status_code == 502


@pytest.mark.parametrize('request_text,title,scope,kind', [
    ('Tạo dự án âm thanh cá nhân tên Họp nhóm', 'Họp nhóm', 'PERSONAL', 'AUDIO'),
    ('Tạo dự án video công ty tên "Tài liệu cá nhân"', 'Tài liệu cá nhân', 'TEAM', 'VIDEO'),
])
def test_light_explicit_name_and_scope_override_invented_values(monkeypatch, request_text, title, scope, kind):
    from app.services import assistant, local_llm
    results = iter([{'kind': 'CREATE'}, {'project_title': 'Tên từ ví dụ', 'project_scope': 'TEAM', 'project_type': 'IMAGE'}])
    monkeypatch.setattr(local_llm, 'generate', lambda *args: next(results))
    result = assistant.classify(request_text, {'project_id': None, 'scope': 'SUPPORT'}, [])
    assert (result.project_title, result.project_scope, result.project_type) == (title, scope, kind)


def test_light_rename_copies_requested_title_and_does_not_add_description(monkeypatch):
    from app.services import assistant, local_llm
    results = iter([{'kind': 'UPDATE'}, {'project_title': 'Tên từ ví dụ', 'project_description': 'Không được yêu cầu'}])
    monkeypatch.setattr(local_llm, 'generate', lambda *args: next(results))
    result = assistant.classify('Đổi tên dự án thành "Họp nâng cấp"', {'project_id': None, 'scope': 'SUPPORT'}, [])
    assert result.project_title == 'Họp nâng cấp' and result.project_description is None
