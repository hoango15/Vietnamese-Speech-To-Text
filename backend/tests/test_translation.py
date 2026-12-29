import json

import pytest
from fastapi import HTTPException

from app.services.translation import local_llm, translate_ocr, translate_transcript


def test_ocr_bilingual_lines(monkeypatch):
    def generate(messages, schema):
        assert json.loads(messages[-1]['content']) == ['Xin chào', 'Hello']
        return {'translations': ['Hello', 'Hello']}
    monkeypatch.setattr(local_llm, 'generate', generate)
    source = {'text': 'Xin chào\n\n123\nHello\n'}
    output = translate_ocr(source, 'en', lambda: None)
    assert output['text'] == 'Xin chào\nHello\n\n123\nHello\n'
    assert output['language_code'] == 'en'
    assert translate_ocr(source, 'auto', pytest.fail) is source


def test_ocr_keeps_source_when_offline(monkeypatch):
    def offline(*args):
        raise HTTPException(503, 'offline')
    monkeypatch.setattr(local_llm, 'generate', offline)
    source = {'text': 'Hello\n\nGoodbye'}
    output = translate_ocr(source, 'vi', lambda: None)
    assert output['text'] == source['text']
    assert output['_untranslated_segments'] == [1, 3]


@pytest.mark.parametrize(('source', 'target', 'expected'), [
    ('vi', 'vi', 'vi'), ('en-US', 'en', 'en'), ('fr', 'auto', 'fr'),
    ('fr', 'vi', 'vi'), ('th', 'en', 'en'), ('vi', 'en', 'en'), ('en', 'vi', 'vi'),
])
def test_transcript_language_preserves_segment_timing(monkeypatch, source, target, expected):
    segment = {'segment_text': 'Original', 'start_ms': 100, 'end_ms': 800,
               'speaker_label': 'S1', 'words': [{'word_text': 'Original'}]}
    result = {'segments': [segment], 'language_code': source}
    calls = []

    def generate(messages, schema):
        calls.append(messages[0]['content'])
        assert json.loads(messages[1]['content']) == ['Original']
        return {'translations': ['Translated']}

    monkeypatch.setattr(local_llm, 'generate', generate)
    output = translate_transcript(result, target, lambda: None)
    assert output['language_code'] == expected
    if target == 'auto' or source.split('-')[0] == target:
        assert not calls
        assert output['segments'] == [segment]
    else:
        assert ('Vietnamese' if target == 'vi' else 'English') in calls[0]
        assert output['segments'] == [{**segment, 'original_text':segment['segment_text'], 'segment_text': 'Translated', 'words': []}]


def test_translation_keeps_original_when_both_shapes_are_invalid(monkeypatch):
    monkeypatch.setattr(local_llm, 'generate', lambda *args: {'translations': []})
    source = {'segments': [{'segment_text': 'Hello'}], 'language_code': 'en'}
    assert translate_transcript(source, 'vi', lambda: None) == {**source, '_untranslated_segments': [1]}


def test_translation_accepts_single_text_fallback(monkeypatch):
    def generate(messages, schema):
        if 'translations' in schema['properties']:
            raise HTTPException(502, 'Invalid model response')
        return {'text': 'Xin chào'}

    monkeypatch.setattr(local_llm, 'generate', generate)
    source = {'segments': [{'segment_text': 'Hello'}], 'language_code': 'en'}
    result = translate_transcript(source, 'vi', lambda: None)
    assert result['segments'][0]['segment_text'] == 'Xin chào'
    assert result['language_code'] == 'vi'


@pytest.mark.parametrize('invalid_response', [False, True])
def test_translation_splits_a_batch_if_the_model_returns_invalid_segments(monkeypatch, invalid_response):
    segments = [{'segment_text': text, 'start_ms': i * 1000, 'end_ms': i * 1000 + 900}
                for i, text in enumerate(['Hello', 'Thank you'])]

    def generate(messages, schema):
        texts = json.loads(messages[1]['content'])
        array = schema['properties']['translations']
        assert array['minItems'] == array['maxItems'] == len(texts)
        if len(texts) == 2 and invalid_response:
            raise HTTPException(502, 'Invalid model response')
        return {'translations': ['Xin chào và cảm ơn'] if len(texts) == 2 else
                [{'Hello': 'Xin chào', 'Thank you': 'Cảm ơn'}[texts[0]]]}

    monkeypatch.setattr(local_llm, 'generate', generate)
    result = translate_transcript({'segments': segments, 'language_code': 'en'}, 'vi', lambda: None)
    assert result['segments'] == [{**segment, 'original_text':segment['segment_text'], 'segment_text': text, 'words': []}
                                 for segment, text in zip(segments, ['Xin chào', 'Cảm ơn'])]

@pytest.mark.parametrize(('source','target','text','wrong','retry','expected'), [
    ('en','vi','Before Friday','Trước thứ Năm','Trước Friday','Trước thứ Sáu'),
    ('vi','en','Trước thứ Sáu','[31] The sixth','Before Friday','Before Friday'),
])
def test_retry_invalid_weekdays_and_budget_leaks(monkeypatch,source,target,text,wrong,retry,expected):
    def generate(messages,schema):
        return {'translations':[wrong]} if 'translations' in schema['properties'] else {'text':retry}
    monkeypatch.setattr(local_llm,'generate',generate)
    row={'start_ms':0,'end_ms':1800,'segment_text':text}
    result=translate_transcript({'language_code':source,'segments':[row]},target,lambda:None)
    assert result['segments'][0]=={**row,'original_text':row['segment_text'],'segment_text':expected,'words':[]}

def test_detects_english_inside_vietnamese_recording(monkeypatch):
    rows = [{'segment_text': text, 'start_ms': i*900, 'end_ms': i*900+850}
            for i,text in enumerate(['Xin chào mọi người.', 'We need to leave.', 'Hẹn gặp lại.'])]
    def generate(messages,schema):
        if 'translations' in schema['properties']:
            assert json.loads(messages[1]['content']) == ['We need to leave.']
            return {'translations':['We need to leave.']}
        return {'text':'Chúng ta cần đi.'}
    monkeypatch.setattr(local_llm,'generate',generate)
    result=translate_transcript({'segments':rows,'language_code':'vi'},'vi',lambda:None)
    assert result['segments']==[rows[0],{**rows[1],'original_text':rows[1]['segment_text'],'segment_text':'Chúng ta cần đi.','words':[]},rows[2]]


@pytest.mark.parametrize('bad', ['translations','subtitles','},{','8','This is the original.','Xin chào. This is the original.'])
def test_retries_corrupt_or_english_output(monkeypatch,bad):
    monkeypatch.setattr(local_llm,'generate',lambda messages,schema: {'translations':[bad]} if 'translations' in schema['properties'] else {'text':'Đây là bản gốc.'})
    source={'language_code':'en','segments':[{'segment_text':'This is the original.'}]}
    assert translate_transcript(source,'vi',lambda:None)['segments'][0]['segment_text']=='Đây là bản gốc.'


def test_sentence_recovery_preserves_one_time_slot(monkeypatch):
    def generate(messages,schema):
        if 'translations' not in schema['properties']:
            return {'text':'translations'}
        source=json.loads(messages[1]['content'])[0]
        return {'translations':[{'We can go.':'Mình đi được rồi.', 'Are you ready?':'Bạn sẵn sàng chưa?'}.get(source,source)]}
    monkeypatch.setattr(local_llm,'generate',generate)
    row={'segment_text':'We can go. Are you ready?', 'start_ms':200,'end_ms':2400}
    out=translate_transcript({'language_code':'en','segments':[row]},'vi',lambda:None)
    assert out['segments']==[{**row,'original_text':row['segment_text'],'segment_text':'Mình đi được rồi. Bạn sẵn sàng chưa?', 'words':[]}]

def test_language_list_preserves_order_without_model_guessing(monkeypatch):
    monkeypatch.setattr(local_llm,'generate',lambda *_:pytest.fail('unexpected inference'))
    result=translate_transcript({'language_code':'en','segments':[{'segment_text':'English, German and Korean.'}]},'vi',lambda:None)
    assert result['segments'][0]['segment_text']=='tiếng Anh, tiếng Đức và tiếng Hàn.'
