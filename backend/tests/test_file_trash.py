from uuid import uuid4

import pytest

from app.core import config
from app.core.db import connection, one
from .test_api import new_project


@pytest.mark.parametrize('kind', ['media', 'exports'])
def test_file_trash_cycle(api, accounts, kind):
    owner = accounts['manager']
    headers = owner['headers']
    pid = new_project(api, owner)
    name = uuid4().hex
    key = 'trash-test/' + name
    path = config.storage_path(key)
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_bytes(b'sample')
    with connection() as conn:
        if kind == 'media':
            row = one(conn, '''INSERT INTO media_file(project_id,media_kind_code,storage_key,file_name,is_current)
                VALUES (%s,'ORIGINAL_AUDIO',%s,%s,true) RETURNING media_file_id AS id''', (pid,key,name))
        else:
            row = one(conn, '''INSERT INTO export_file(project_id,export_kind_code,storage_key,file_name)
                VALUES (%s,'TXT',%s,%s) RETURNING export_file_id AS id''', (pid,key,name))
    url = f"/api/{kind}/{row['id']}"
    trash = f"/api/files/trash/{kind}/{row['id']}"
    listing = '/api/files?q=' + name
    assert api.delete(trash, headers=headers).status_code == 404
    assert api.delete(url, headers=headers).status_code == 200
    assert path.is_file()
    assert api.get(url + '/download', headers=headers).status_code == 404
    assert api.get(listing, headers=headers).json()['total'] == 0
    assert api.get(listing + '&trash=true', headers=headers).json()['total'] == 1
    outsider = accounts['outsider']['headers']
    assert api.get(listing + '&trash=true', headers=outsider).json()['total'] == 0
    assert api.post(trash + '/restore', headers=outsider).status_code in (403,404)
    assert api.delete(trash, headers=outsider).status_code in (403,404)
    assert api.post(trash + '/restore', headers=headers).status_code == 200
    assert api.get(listing, headers=headers).json()['total'] == 1
    assert api.delete(url, headers=headers).status_code == 200
    assert api.delete(trash, headers=headers).status_code == 200
    assert api.post(trash + '/restore', headers=headers).status_code == 404
    with connection() as conn:
        assert one(conn, 'SELECT 1 FROM project_file_cleanup WHERE storage_key=%s', (key,))
