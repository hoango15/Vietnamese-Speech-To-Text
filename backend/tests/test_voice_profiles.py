from .test_jobs import uploaded


def test_only_project_editors_can_register_voice_sample(api, accounts, monkeypatch):
    from app.core.db import connection

    project_id, media_id, headers = uploaded(api, accounts)
    with connection() as conn:
        conn.execute('UPDATE media_file SET duration_ms=30000 WHERE media_file_id=%s', (media_id,))
    route = f'/api/projects/{project_id}/voice-profiles'
    body = {'display_name': 'An', 'media_file_id': media_id, 'start_ms': 1000, 'end_ms': 8000}
    assert api.post(route, headers=accounts['outsider']['headers'], json=body).status_code == 404
    from app.api import voice_profiles
    from app.services import diarization
    monkeypatch.setattr(diarization, 'available', lambda: True)
    monkeypatch.setattr(voice_profiles, 'enqueue_profile', lambda *args: None)
    registered = api.post(route, headers=headers, json=body)
    assert registered.status_code == 201, registered.text
    profile = registered.json()
    assert profile['status'] == 'PENDING' and 'embedding' not in profile
    assert api.post(route, headers=headers, json={**body, 'end_ms': 31000}).status_code == 422
    read = api.get(route, headers=headers).json()['items']
    assert read[0]['display_name'] == 'An' and 'embedding' not in read[0]
    changed = api.patch(f"{route}/{profile['voice_profile_id']}", headers=headers, json={'enabled': False}).json()
    assert changed['enabled'] is False


def test_voice_matching_keeps_unknown_or_close_candidates_anonymous():
    from app.services.voice_profiles import match_profile

    def profile(name, values):
        return {'display_name': name, 'embedding': values}

    first = [1.0, 0.0] + [0.0] * 254
    second = [0.0, 1.0] + [0.0] * 254
    assert match_profile(first, [profile('An', first), profile('Bình', second)])['display_name'] == 'An'
    assert match_profile(first, [profile('An', second)]) is None
    assert match_profile(first, [profile('An', first), profile('Bình', first)]) is None


def create_sample(api, accounts, monkeypatch):
    from app.api import voice_profiles
    from app.core.db import connection
    from app.services import diarization

    project_id, media_id, headers = uploaded(api, accounts)
    with connection() as conn:
        conn.execute('UPDATE media_file SET duration_ms=30000 WHERE media_file_id=%s', (media_id,))
    monkeypatch.setattr(diarization, 'available', lambda: True)
    monkeypatch.setattr(voice_profiles, 'enqueue_profile', lambda *args: None)
    route = f'/api/projects/{project_id}/voice-profiles'
    body = {'display_name': 'An', 'media_file_id': media_id, 'start_ms': 1000, 'end_ms': 8000}
    result = api.post(route, headers=headers, json=body)
    assert result.status_code == 201, result.text
    return project_id, media_id, headers, route, result.json()


def test_registration_rename_keeps_pending_work_and_hides_embedding(api, accounts, monkeypatch):
    from app.services import voice_profiles
    from app.core.db import connection, one

    project_id, _, headers, route, profile = create_sample(api, accounts, monkeypatch)
    renamed = api.patch(route + '/' + profile['voice_profile_id'], headers=headers, json={'display_name': 'Tên mới'}).json()
    assert renamed['status'] == 'PENDING'
    assert renamed['registration_version'] == profile['registration_version']
    monkeypatch.setattr(voice_profiles, 'sample_embedding', lambda *args: [1.] + [0.] * 255)
    voice_profiles.process_profile(profile['voice_profile_id'], profile['registration_version'])
    current = api.get(route, headers=headers).json()['items'][0]
    assert current['status'] == 'READY' and current['display_name'] == 'Tên mới'
    assert 'embedding' not in current and 'encoder_version' not in current
    with connection() as conn:
        saved = one(conn, 'SELECT * FROM voice_profile WHERE voice_profile_id=%s', (profile['voice_profile_id'],))
        assert len(saved['embedding']) == 256
    assert api.post(route, headers=accounts['viewer']['headers'], json={
        'display_name': 'Viewer', 'media_file_id': current['media_file_id'], 'start_ms': 0, 'end_ms': 6000,
    }).status_code in (403, 404)


def test_disabled_or_superseded_registration_cannot_publish(api, accounts, monkeypatch):
    from app.services import voice_profiles
    from app.core.db import connection, one

    _, _, headers, route, profile = create_sample(api, accounts, monkeypatch)
    def disable(*args):
        response = api.patch(route + '/' + profile['voice_profile_id'], headers=headers, json={'enabled': False})
        assert response.status_code == 200
        return [1.] + [0.] * 255
    monkeypatch.setattr(voice_profiles, 'sample_embedding', disable)
    voice_profiles.process_profile(profile['voice_profile_id'], profile['registration_version'])
    with connection() as conn:
        row = one(conn, 'SELECT * FROM voice_profile WHERE voice_profile_id=%s', (profile['voice_profile_id'],))
        assert row['enabled'] is False and row['status'] == 'FAILED' and row['embedding'] is None


def test_revoked_registrant_cannot_publish_embedding(api, accounts, monkeypatch):
    from app.services import voice_profiles
    from app.core.db import connection, one

    _, _, _, _, profile = create_sample(api, accounts, monkeypatch)
    def revoke(*args):
        with connection() as conn:
            conn.execute('UPDATE app_user SET is_active=false WHERE user_id=%s', (accounts['manager']['user_id'],))
        return [1.] + [0.] * 255
    monkeypatch.setattr(voice_profiles, 'sample_embedding', revoke)
    voice_profiles.process_profile(profile['voice_profile_id'], profile['registration_version'])
    with connection() as conn:
        row = one(conn, 'SELECT * FROM voice_profile WHERE voice_profile_id=%s', (profile['voice_profile_id'],))
        assert row['status'] == 'FAILED' and row['embedding'] is None


def test_deleted_source_during_enqueue_returns_not_found(api, accounts, monkeypatch):
    from app.api import voice_profiles
    from app.services import diarization
    from app.core.db import connection

    pid, mid, headers = uploaded(api, accounts)
    with connection() as conn:
        conn.execute('UPDATE media_file SET duration_ms=30000 WHERE media_file_id=%s', (mid,))
    monkeypatch.setattr(diarization, 'available', lambda: True)
    def delete_source(*args):
        with connection() as conn:
            conn.execute('DELETE FROM media_file WHERE media_file_id=%s', (mid,))
    monkeypatch.setattr(voice_profiles, 'enqueue_profile', delete_source)
    response = api.post(f'/api/projects/{pid}/voice-profiles', headers=headers, json={
        'display_name': 'Sample', 'media_file_id': mid, 'start_ms': 0, 'end_ms': 6000,
    })
    assert response.status_code == 404, response.text


def test_long_waiting_registration_keeps_pending_state_and_can_retry(api, accounts, monkeypatch):
    from app.core.db import connection

    _, _, headers, route, profile = create_sample(api, accounts, monkeypatch)
    with connection() as conn:
        conn.execute("UPDATE voice_profile SET updated_at=now()-interval '6 minutes' WHERE voice_profile_id=%s",
                     (profile['voice_profile_id'],))
    current = api.get(route, headers=headers).json()['items'][0]
    assert current['status'] == 'PENDING' and current['can_retry'] is True
    response = api.post(route + '/' + profile['voice_profile_id'] + '/retry', headers=headers)
    assert response.status_code == 200
    assert response.json()['registration_version'] == profile['registration_version'] + 1


def test_new_diarization_uses_ready_profile_but_manual_name_survives(api, accounts, monkeypatch):
    from app.api import jobs
    from app.core.db import connection
    from app.services import diarization, processors, voice_profiles
    from app.worker import process_job

    pid, mid, headers, _, profile = create_sample(api, accounts, monkeypatch)
    embedding = [1.] + [0.] * 255
    with connection() as conn:
        conn.execute("UPDATE voice_profile SET status='READY',embedding=%s,encoder_version=%s WHERE voice_profile_id=%s",
                     (embedding, voice_profiles.ENCODER_VERSION, profile['voice_profile_id']))
    monkeypatch.setattr(jobs, 'enqueue', lambda jid: None)
    segments = [{'start_ms': 0, 'end_ms': 2000, 'segment_text': 'Xin chào', 'words': [], 'speaker_label': 'SPEAKER_00'}]
    result = {'segments': segments, 'duration_ms': 30000, 'language_code': 'vi'}
    monkeypatch.setattr(processors, 'transcribe', lambda *args, **kwargs: result)
    monkeypatch.setattr(diarization, 'diarize', lambda *args: {
        **result, '_encoder_version': voice_profiles.ENCODER_VERSION,
        'speakers': [{'speaker_label': 'SPEAKER_00', 'display_name': 'Người nói 1', 'embedding': embedding}],
    })
    created = api.post(f'/api/projects/{pid}/jobs', headers=headers, json={
        'media_file_id': mid, 'is_diarization_requested': True, 'is_minutes_requested': False,
    })
    assert created.status_code == 201, created.text
    process_job.run(created.json()['job_id'])
    speakers = api.get(f'/api/projects/{pid}/speakers?media_file_id={mid}', headers=headers).json()['items']
    assert speakers[0]['display_name'] == 'An'
    assert speakers[0]['name_source'] == 'profile' and str(speakers[0]['voice_profile_id']) == profile['voice_profile_id']
    patched = api.patch('/api/speakers/' + speakers[0]['speaker_id'], headers=headers,
                        json={'display_name': 'Tên sửa tay', 'color_hex': '#112233'})
    assert patched.status_code == 200, patched.text
    assert patched.json()['name_source'] == 'manual' and patched.json()['voice_profile_id'] is None
