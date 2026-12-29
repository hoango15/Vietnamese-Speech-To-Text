import pytest


@pytest.mark.parametrize('language_code', ('auto', 'fr', 'th'))
def test_project_accepts_language_on_create_and_edit(api, accounts, language_code):
    headers = accounts['member']['headers']
    created = api.post('/api/projects', headers=headers,
                       json={'project_title': 'Language selection', 'language_code': language_code})
    assert created.status_code == 201, created.text
    assert created.json()['language_code'] == language_code
    url = f"/api/projects/{created.json()['project_id']}"
    for language in ('en', language_code):
        updated = api.patch(url, headers=headers, json={'language_code': language})
        assert updated.status_code == 200, updated.text
        assert updated.json()['language_code'] == language
