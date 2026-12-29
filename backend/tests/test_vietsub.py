from pathlib import Path

import pytest

from .test_jobs import uploaded


@pytest.fixture
def video_transcript(api, accounts, monkeypatch):
    from app.api import jobs
    from app.core.db import connection
    monkeypatch.setattr(jobs, 'enqueue', lambda jid: None)
    pid, mid, headers = uploaded(api, accounts)
    with connection() as conn:
        conn.execute("UPDATE media_file SET media_kind_code='ORIGINAL_VIDEO' WHERE media_file_id=%s", (mid,))
        tid = conn.execute("INSERT INTO transcript(project_id,media_file_id,version_no,transcript_source_code) VALUES (%s,%s,1,'ASR') RETURNING transcript_id", (pid,mid)).fetchone()['transcript_id']
        sid = conn.execute("INSERT INTO speaker(project_id,speaker_label,display_name) VALUES (%s,'S1','Lan') RETURNING speaker_id", (pid,)).fetchone()['speaker_id']
        conn.execute('INSERT INTO transcript_segment(transcript_id,segment_no,speaker_id,start_ms,end_ms,segment_text) VALUES (%s,1,%s,125,2125,%s)',
                     (tid, sid, 'Xin chào <b>Việt Nam</b> & bạn'))
    return pid, mid, str(tid), headers


def test_preview_reads_saved_vietnamese_and_creates_no_artifacts(api, accounts, video_transcript):
    from app.core import config
    pid, _, _, headers = video_transcript
    route = f'/api/projects/{pid}/subtitles/preview'
    assert api.post(f'/api/projects/{pid}/members', headers=headers,
                    json={'email': accounts['viewer']['email'], 'permission': 'VIEWER'}).status_code == 201
    before = set(config.STORAGE_ROOT.rglob('*'))
    response = api.get(route + '?max_chars_per_line=120&includes_speaker_label=true', headers=accounts['viewer']['headers'])
    assert response.status_code == 200, response.text
    assert response.headers['content-type'].startswith('text/vtt')
    assert response.text == 'WEBVTT\n\n1\n00:00:00.125 --> 00:00:02.125\nLan: Xin chào &lt;b&gt;Việt Nam&lt;/b&gt; &amp; bạn\n'
    assert api.get(route).status_code == 401
    assert api.get(route, headers=accounts['outsider']['headers']).status_code == 404
    assert api.get(f'/api/projects/{pid}/exports', headers=headers).json()['items'] == []
    assert set(config.STORAGE_ROOT.rglob('*')) == before
    assert 'Lan:' not in api.get(route, headers=headers).text


def test_preview_requires_current_video_and_transcript(api, video_transcript):
    from app.core.db import connection
    pid, mid, tid, headers = video_transcript
    route = f'/api/projects/{pid}/subtitles/preview'
    with connection() as conn:
        conn.execute("UPDATE media_file SET media_kind_code='ORIGINAL_AUDIO' WHERE media_file_id=%s", (mid,))
    assert api.get(route, headers=headers).status_code == 409
    with connection() as conn:
        conn.execute("UPDATE media_file SET media_kind_code='ORIGINAL_VIDEO',is_current=false WHERE media_file_id=%s", (mid,))
    assert api.get(route, headers=headers).status_code == 409
    with connection() as conn:
        conn.execute('UPDATE media_file SET is_current=true WHERE media_file_id=%s', (mid,))
        conn.execute('UPDATE transcript SET is_current=false WHERE transcript_id=%s', (tid,))
    assert api.get(route, headers=headers).status_code == 409


@pytest.mark.parametrize('width', [9, 121])
def test_subtitle_routes_reject_out_of_range_width(api, video_transcript, width):
    pid, _, _, headers = video_transcript
    assert api.get(f'/api/projects/{pid}/subtitles/preview?max_chars_per_line={width}', headers=headers).status_code == 422
    assert api.post(f'/api/projects/{pid}/subtitles/burn-in', headers=headers, json={'max_chars_per_line': width}).status_code == 422
    assert api.post(f'/api/projects/{pid}/exports', headers=headers, json={'kind': 'VTT', 'max_chars_per_line': width}).status_code == 422


@pytest.mark.parametrize('width,labels', [(10, False), (120, True)])
def test_burn_honors_preview_options_and_publishes_download(api, accounts, video_transcript, monkeypatch, width, labels):
    from app.services import processors
    from app import worker
    pid, _, tid, headers = video_transcript
    route = f'/api/projects/{pid}/subtitles/burn-in'
    assert api.post(f'/api/projects/{pid}/members', headers=headers,
                    json={'email': accounts['viewer']['email'], 'permission': 'VIEWER'}).status_code == 201
    assert api.post(route, headers=accounts['viewer']['headers'], json={}).status_code == 403
    assert api.post(route, headers=accounts['outsider']['headers'], json={}).status_code == 404
    captured = []
    def render(video, subtitle, output):
        captured.append(subtitle.read_text(encoding='utf-8'))
        output.write_bytes(b'controlled-mp4')
    monkeypatch.setattr(processors, 'burn_subtitles', render)
    response = api.post(route, headers=headers, json={'max_chars_per_line': width, 'includes_speaker_label': labels})
    assert response.status_code == 201, response.text
    jid = response.json()['job_id']
    assert api.post(route, headers=headers, json={}).status_code == 409
    worker.process_job.run(jid)
    assert api.get('/api/jobs/' + jid, headers=headers).json()['job_status_code'] == 'SUCCEEDED'
    preview = api.get(f'/api/projects/{pid}/subtitles/preview?max_chars_per_line={width}&includes_speaker_label={str(labels).lower()}', headers=headers)
    assert preview.status_code == 200
    assert captured == [preview.text.removeprefix('WEBVTT\n\n').replace('00:00:00.', '00:00:00,').replace('00:00:01.', '00:00:01,').replace('00:00:02.', '00:00:02,')]
    export = api.get(f'/api/projects/{pid}/exports', headers=headers).json()['items'][0]
    assert export['transcript_id'] == tid and export['export_kind_code'] == 'BURNED_VIDEO'
    download = api.get('/api/exports/' + export['export_file_id'] + '/download', headers=headers)
    assert download.content == b'controlled-mp4' and download.headers['content-type'] == 'video/mp4'
    assert api.get('/api/exports/' + export['export_file_id'] + '/download', headers=accounts['outsider']['headers']).status_code == 404
    assert api.post(f'/api/projects/{pid}/exports', headers=headers, json={'kind': 'VTT', 'max_chars_per_line': width}).status_code == 201


@pytest.mark.parametrize('failure', ['cancel', 'commit'])
def test_unpublished_burn_output_is_removed_but_committed_export_survives(api, video_transcript, monkeypatch, failure):
    from app.core import config
    from app.services import processors
    from app import worker
    pid, _, _, headers = video_transcript
    route = f'/api/projects/{pid}/subtitles/burn-in'
    outputs = []
    def render(video, subtitle, output):
        output.write_bytes(b'controlled-mp4')
        outputs.append(output)
    monkeypatch.setattr(processors, 'burn_subtitles', render)
    first = api.post(route, headers=headers, json={}).json()['job_id']
    worker.process_job.run(first)
    first_export = api.get(f'/api/projects/{pid}/exports', headers=headers).json()['items'][0]
    committed = config.storage_path(first_export['storage_key'])
    second = api.post(route, headers=headers, json={}).json()['job_id']
    if failure == 'cancel':
        def canceled_render(video, subtitle, output):
            render(video, subtitle, output)
            assert api.post('/api/jobs/' + second + '/cancel', headers=headers).status_code == 200
        monkeypatch.setattr(processors, 'burn_subtitles', canceled_render)
    else:
        original = worker.event
        def failing_event(conn, jid, kind, payload):
            if kind == 'SUCCEEDED':
                raise RuntimeError('Controlled final transaction failure')
            return original(conn, jid, kind, payload)
        monkeypatch.setattr(worker, 'event', failing_event)
    worker.process_job.run(second)
    assert api.get('/api/jobs/' + second, headers=headers).json()['job_status_code'] == ('CANCELED' if failure == 'cancel' else 'FAILED')
    assert not outputs[-1].exists()
    assert committed.is_file() and committed == outputs[0]
    assert len(api.get(f'/api/projects/{pid}/exports', headers=headers).json()['items']) == 1


def test_burn_normalizes_video_for_browser_playback(tmp_path, monkeypatch):
    from app.services import processors
    video, subtitle, output = [tmp_path / name for name in ('video.mp4', 'captions.srt', 'output.mp4')]
    video.write_bytes(b'controlled-source')
    subtitle.write_text('1\n00:00:00,000 --> 00:00:01,000\nXin chào\n', encoding='utf-8')
    monkeypatch.setattr(processors, '_tool', lambda name: 'ffmpeg')
    commands = []
    def run(command, *args, **kwargs):
        commands.append(command)
        Path(command[-1]).write_bytes(b'controlled-output')
    monkeypatch.setattr(processors, '_run', run)
    processors.burn_subtitles(video, subtitle, output)
    command = commands[0]
    assert command[command.index('-pix_fmt') + 1] == 'yuv420p'
    assert 'pad=ceil(iw/2)*2:ceil(ih/2)*2' in command[command.index('-vf') + 1]


@pytest.mark.parametrize('kind', ['SRT', 'VTT'])
def test_subtitle_markup_is_literal_text(kind):
    from app.services import processors
    content, _, _ = processors.render_export(kind, '', segments=[
        {'start_ms': 0, 'end_ms': 1000, 'segment_text': '<b>Việt</b> & <00:01.000>'}])
    assert '&lt;b&gt;Việt&lt;/b&gt; &amp; &lt;00:01.000&gt;' in content.decode()


def test_queued_burn_and_retry_keep_selected_transcript_and_speaker_labels(api, video_transcript, monkeypatch):
    from app.services import processors
    from app import worker
    from app.core.db import connection
    pid, mid, tid, headers = video_transcript
    response = api.post(f'/api/projects/{pid}/subtitles/burn-in', headers=headers, json={
        'transcript_id': tid, 'media_file_id': mid, 'includes_speaker_label': True, 'max_chars_per_line': 120})
    assert response.status_code == 201, response.text
    jid = response.json()['job_id']
    replacement = api.put('/api/transcripts/' + tid, headers=headers, json={
        'revision': 1, 'segments': [{'start_ms': 0, 'end_ms': 10, 'segment_text': 'Nội dung mới'}]})
    assert replacement.status_code == 200, replacement.text
    with connection() as conn:
        conn.execute("UPDATE speaker SET display_name='Tên mới' WHERE project_id=%s", (pid,))
    captions = []
    def render(video, subtitle, output):
        captions.append(subtitle.read_text(encoding='utf-8'))
        output.write_bytes(b'controlled-mp4')
    monkeypatch.setattr(processors, 'burn_subtitles', render)
    original = worker.event
    failures = []
    def fail_once(conn, job_id, kind, payload):
        if kind == 'SUCCEEDED' and not failures:
            failures.append(True)
            raise RuntimeError('Controlled finalization failure')
        return original(conn, job_id, kind, payload)
    monkeypatch.setattr(worker, 'event', fail_once)
    worker.process_job.run(jid)
    assert api.get('/api/jobs/' + jid, headers=headers).json()['job_status_code'] == 'FAILED'
    assert api.post('/api/jobs/' + jid + '/retry', headers=headers).status_code == 200
    worker.process_job.run(jid)
    assert api.get('/api/jobs/' + jid, headers=headers).json()['job_status_code'] == 'SUCCEEDED'
    expected = '1\n00:00:00,125 --> 00:00:02,125\nLan: Xin chào &lt;b&gt;Việt Nam&lt;/b&gt; &amp; bạn\n'
    assert captions == [expected, expected]
    export = api.get(f'/api/projects/{pid}/exports', headers=headers).json()['items'][0]
    assert export['transcript_id'] == tid


def test_preview_and_burn_reject_stale_or_foreign_expected_ids_without_queueing(api, accounts, video_transcript):
    from app.core.db import connection
    from .test_api import new_project
    pid, mid, tid, headers = video_transcript
    other_pid = new_project(api, accounts['other_manager'])
    with connection() as conn:
        other_tid = str(conn.execute("INSERT INTO transcript(project_id,version_no,transcript_source_code) VALUES (%s,1,'ASR') RETURNING transcript_id", (other_pid,)).fetchone()['transcript_id'])
        other_mid = str(conn.execute("INSERT INTO media_file(project_id,media_kind_code,storage_key,is_current) VALUES (%s,'ORIGINAL_VIDEO',%s,true) RETURNING media_file_id", (other_pid, 'synthetic/' + other_pid)).fetchone()['media_file_id'])
    preview = f'/api/projects/{pid}/subtitles/preview'
    burn = f'/api/projects/{pid}/subtitles/burn-in'
    for ids in ({'transcript_id': other_tid, 'media_file_id': mid}, {'transcript_id': tid, 'media_file_id': other_mid}):
        expected = 422 if ids['media_file_id']==other_mid else 409
        assert api.get(preview, headers=headers, params=ids).status_code == expected
        assert api.post(burn, headers=headers, json=ids).status_code == expected
    assert api.get(preview, headers=accounts['outsider']['headers'], params={'transcript_id': tid, 'media_file_id': mid}).status_code == 404
    assert api.post(burn, headers=accounts['outsider']['headers'], json={'transcript_id': tid, 'media_file_id': mid}).status_code == 404
    replacement = api.put('/api/transcripts/' + tid, headers=headers, json={
        'revision': 1, 'segments': [{'start_ms': 0, 'end_ms': 10, 'segment_text': 'Nội dung mới'}]})
    assert replacement.status_code == 200, replacement.text
    assert api.get(preview, headers=headers, params={'transcript_id': tid, 'media_file_id': mid}).status_code == 409
    assert api.post(burn, headers=headers, json={'transcript_id': tid, 'media_file_id': mid}).status_code == 409
    assert api.get(f'/api/projects/{pid}/jobs', headers=headers).json()['items'] == []
    assert api.get(preview, headers=headers, params={'transcript_id': replacement.json()['transcript_id'], 'media_file_id': mid}).status_code == 200
