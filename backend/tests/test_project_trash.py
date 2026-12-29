from app.core import config
from app.core.db import connection, one
from app.services.project_trash import cleanup_project_files, purge_expired_projects


def test_project_trash_purge_and_retention(api, accounts, monkeypatch, tmp_path):
    monkeypatch.setattr(config, 'STORAGE_ROOT', tmp_path)
    owner = accounts['member']['headers']
    outsider = accounts['outsider']['headers']

    def create(title):
        response = api.post('/api/projects', headers=owner, json={'project_title': title})
        assert response.status_code == 201
        return response.json()['project_id']

    manual, expired, recent = (create(title) for title in ('Manual', 'Expired', 'Recent'))
    manual_url = f'/api/projects/{manual}'
    assert api.delete(manual_url + '/trash', headers=owner).status_code == 409
    for pid in (manual, expired, recent):
        assert api.delete(f'/api/projects/{pid}', headers=owner).status_code == 200

    key = f'uploads/{manual}.wav'
    path = config.storage_path(key)
    path.parent.mkdir()
    path.write_bytes(b'audio')
    with connection() as conn:
        media = one(conn, """INSERT INTO media_file(project_id,media_kind_code,storage_key,file_name)
            VALUES (%s,'ORIGINAL_AUDIO',%s,'audio.wav') RETURNING media_file_id""", (manual, key))
        transcript = one(conn, """INSERT INTO transcript(project_id,media_file_id,version_no,transcript_source_code)
            VALUES (%s,%s,1,'EDITED') RETURNING transcript_id""", (manual, media['media_file_id']))
        conn.execute("""INSERT INTO transcript_snapshot(transcript_id,revision,segments)
            VALUES (%s,1,'[]')""", (transcript['transcript_id'],))
        conn.execute("""UPDATE project SET created_at=now()-interval '20 days',
            deleted_at=now()-interval '360 hours' WHERE project_id=%s""", (expired,))
        conn.execute("""UPDATE project SET created_at=now()-interval '20 days',
            deleted_at=now()-interval '336 hours' WHERE project_id=%s""", (recent,))

    assert api.delete(manual_url + '/trash', headers=outsider).status_code == 404
    assert api.delete(manual_url + '/trash', headers=owner).status_code == 200
    assert api.post(manual_url + '/restore', headers=owner).status_code == 404
    cleanup_project_files()
    assert not path.exists()

    purge_expired_projects()
    with connection() as conn:
        assert one(conn, 'SELECT 1 FROM project WHERE project_id=%s', (expired,)) is None
    assert api.post(f'/api/projects/{recent}/restore', headers=owner).status_code == 200
