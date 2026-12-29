import json

from app import worker
from app.core import config


def test_minutes_checkpoint_does_not_reuse_legacy_or_different_source(tmp_path, monkeypatch):
    monkeypatch.setattr(config, 'STORAGE_ROOT', tmp_path)
    monkeypatch.setenv('TEXT_PROVIDER', 'local')
    cache = tmp_path / 'jobs' / 'job' / 'minutes.json'
    cache.parent.mkdir(parents=True)
    cache.write_text(json.dumps({'body': {'summary_text': 'legacy'}, 'model': 'local-extractive'}), encoding='utf-8')
    first = worker.minutes_result('job', {'segments': [
        {'start_ms': 0, 'segment_text': 'Tiến độ thử nghiệm đã hoàn tất.'}]})
    assert 'Tiến độ thử nghiệm' in first['body']['summary_text']
    second = worker.minutes_result('job', {'segments': [
        {'start_ms': 0, 'segment_text': 'Ngân sách cần được xác nhận lại.'}]})
    assert 'Ngân sách' in second['body']['summary_text']
    assert 'Tiến độ thử nghiệm' not in second['body']['summary_text']


def test_minutes_checkpoint_recomputes_after_extractor_or_provider_change(tmp_path, monkeypatch):
    monkeypatch.setattr(config, 'STORAGE_ROOT', tmp_path)
    monkeypatch.setenv('TEXT_PROVIDER', 'local')
    monkeypatch.setattr(worker.processors, 'MINUTES_EXTRACTOR_VERSION', 2, raising=False)
    result = {'segments': [{'start_ms': 0, 'segment_text': 'Thống nhất kiểm thử.'}]}
    worker.minutes_result('job', result)
    cache = tmp_path / 'jobs' / 'job' / 'minutes.json'
    saved = json.loads(cache.read_text(encoding='utf-8'))
    saved['body']['summary_text'] = 'outdated-cache-marker'
    cache.write_text(json.dumps(saved), encoding='utf-8')
    monkeypatch.setattr(worker.processors, 'MINUTES_EXTRACTOR_VERSION', 3)
    assert worker.minutes_result('job', result)['body']['summary_text'] != 'outdated-cache-marker'
    saved = json.loads(cache.read_text(encoding='utf-8'))
    saved['body']['summary_text'] = 'outdated-provider-marker'
    saved['model'] = 'colab'
    cache.write_text(json.dumps(saved), encoding='utf-8')
    assert worker.minutes_result('job', result)['body']['summary_text'] != 'outdated-provider-marker'


def test_minutes_checkpoint_reuses_matching_output_without_provider_call(tmp_path, monkeypatch):
    monkeypatch.setattr(config, 'STORAGE_ROOT', tmp_path)
    monkeypatch.setenv('TEXT_PROVIDER', 'local')
    result = {'segments': [{'start_ms': 0, 'segment_text': 'Thống nhất kiểm thử.'}]}
    saved = worker.minutes_result('job', result)
    def unexpected_call(segments):
        raise AssertionError('matching checkpoint must avoid another provider call')
    monkeypatch.setattr(worker.processors, 'extract_minutes', unexpected_call)
    assert worker.minutes_result('job', result) == saved
