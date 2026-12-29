import pytest

from app.services import processors


@pytest.fixture(autouse=True)
def local(monkeypatch):
    monkeypatch.setenv('TEXT_PROVIDER', 'local')


def extract(*texts):
    return processors.extract_minutes([
        {'start_ms': index * 1000, 'segment_text': text} for index, text in enumerate(texts)])


def test_summary_considers_late_decisions_and_groups_related_topics():
    result = extract(*(['Ngân sách dự án cần rà soát.'] * 10),
                     'Chi phí dự án tăng trong tháng này.',
                     'Chúng ta thống nhất hoãn triển khai vì thiếu máy chủ.')
    assert 'Chúng ta thống nhất hoãn triển khai vì thiếu máy chủ.' in result['summary_text']
    assert len(result['topics']) < 12
    assert any('Chi phí dự án tăng' in topic['topic_summary'] and
               'Ngân sách dự án' in topic['topic_summary'] for topic in result['topics'])
    assert result['decisions'][0]['source_start_ms'] == 11000


@pytest.mark.parametrize('text', [
    'Đề nghị thống nhất mua máy chủ.', 'Chúng ta đã thống nhất mua máy chủ chưa?',
    'Chưa quyết định mua máy chủ.', 'Nếu thống nhất thì mua máy chủ.',
    'Có thể quyết định mua máy chủ.', 'Lan đề xuất quyết định mua máy chủ.',
    'Thống nhất hay chưa.', 'Thống nhất mua máy chủ, nhưng chưa chốt.',
    'Thống nhất triển khai bản mới được không',
    'Quyết định triển khai bản mới chưa được thông qua.',
    'Thống nhất ngân sách, nhưng chưa được phê duyệt.',
    'Thống nhất triển khai bản mới hay không',
    'Quyết định triển khai đã được phê duyệt chưa',
    'Thống nhất triển khai bản mới chứ.',
    'Thống nhất triển khai bản mới nhỉ!',
])
def test_proposals_questions_and_unconfirmed_decisions_are_notes(text):
    result = extract(text)
    assert result['decisions'] == []
    assert text in result['notes_text']


def test_explicit_action_owner_deadline_and_status_are_extracted():
    result = extract('Giao Lan chuẩn bị báo cáo, hạn 25/11/2026, trạng thái: đang thực hiện.')
    action = result['action_items'][0]
    assert action['assignee_name'] == 'Lan'
    assert action['due_date'] == '2026-11-25'
    assert action['action_item_status_code'] == 'IN_PROGRESS'
    assert len(action['item_title']) <= 300
    assert action['source_start_ms'] == 0


def test_action_unknown_facts_stay_null_and_relative_dates_need_confirmation():
    result = extract('Thống nhất thực hiện kiểm thử tuần tới.')
    action = result['action_items'][0]
    assert action['assignee_name'] is None
    assert action['due_date'] is None
    assert action['action_item_status_code'] is None
    assert 'tuần tới' in result['notes_text']


def test_speculative_tasks_do_not_become_assignments():
    result = extract('Đề xuất giao Lan chuẩn bị báo cáo.', 'Có thể Nam sẽ kiểm thử.',
                     'Cần chuẩn bị tài liệu.')
    assert result['action_items'] == []
    assert 'Đề xuất giao Lan' in result['notes_text']


@pytest.mark.parametrize('text', ['Giao Lan chuẩn bị báo cáo được không',
                                'Giao diện hiện tại bị lỗi trên điện thoại.',
                                'Giao tiếp với khách hàng cần cải thiện.',
                                'Giao dịch ngân hàng đang bị lỗi.',
                                'Giao thức gửi dữ liệu qua mạng.'])
def test_questions_and_words_starting_with_giao_are_not_assignments(text):
    assert extract(text)['action_items'] == []


def test_rejected_deadline_is_not_saved_as_the_due_date():
    result = extract('Giao Lan gửi báo cáo, hạn không phải 2026-12-01 mà là 2026-12-05.')
    assert result['action_items'][0]['due_date'] is None
    assert '2026-12-01' in result['notes_text']


def test_explicit_meeting_metadata_and_unresolved_notes():
    result = extract('Tên cuộc họp: Kế hoạch quý IV.',
                     'Cuộc họp diễn ra ngày 20/11/2026 lúc 09:30.',
                     'Thành phần tham gia: Nguyễn Văn An, Trần Thị Lan.',
                     'Chưa xác định ngân sách; cần xác nhận lại với khách hàng.')
    assert result['meeting_title'] == 'Kế hoạch quý IV'
    assert result['meeting_date'] == '2026-11-20'
    assert result['meeting_time'] == '09:30'
    assert result['participants'] == ['Nguyễn Văn An', 'Trần Thị Lan']
    assert 'Chưa xác định ngân sách' in result['notes_text']


def test_task_dates_anonymous_speakers_and_invalid_dates_are_not_meeting_facts():
    result = extract('Giao Lan hoàn tất kiểm thử trước 25/11/2026.',
                     'Cuộc họp ngày 31/02/2026 lúc 25:99.',
                     'Người nói 1: Xin chào.')
    assert result['meeting_date'] is None
    assert result['meeting_time'] is None
    assert result['participants'] == []


def test_empty_transcript_marks_missing_information_without_invented_facts():
    result = extract()
    assert result['topics'] == result['decisions'] == result['action_items'] == []
    assert result['participants'] == []
    assert result['meeting_date'] is result['meeting_time'] is None
    assert result['notes_text']


def test_colab_hallucinated_summary_falls_back_to_source(monkeypatch):
    from app.services import colab
    monkeypatch.setenv('TEXT_PROVIDER', 'colab')
    monkeypatch.setattr(colab, 'process_text', lambda *args, **kwargs: 'Quyết định sa thải Lan vào ngày mai.')
    result = extract('Chúng ta thống nhất kiểm thử trước khi phát hành.')
    assert 'sa thải' not in result['summary_text']
    assert 'Chúng ta thống nhất kiểm thử trước khi phát hành.' in result['summary_text']
    assert 'Colab' in result['notes_text']


def test_colab_unavailable_preserves_minutes(monkeypatch):
    from app.services import colab
    monkeypatch.setenv('TEXT_PROVIDER', 'colab')
    def unavailable(*args, **kwargs):
        raise RuntimeError('Colab offline')
    monkeypatch.setattr(colab, 'process_text', unavailable)
    result = extract('Giao Lan kiểm thử.')
    assert result['action_items'][0]['assignee_name'] == 'Lan'
    assert 'Giao Lan kiểm thử.' in result['summary_text']


def test_long_colab_input_is_chunked_and_keeps_late_source(monkeypatch):
    from app.services import colab
    monkeypatch.setenv('TEXT_PROVIDER', 'colab')
    chunks = []
    def summarize(text, task, **kwargs):
        assert task == 'summarize'
        chunks.append(text)
        return text.splitlines()[-1]
    monkeypatch.setattr(colab, 'process_text', summarize)
    text = 'Ngân sách dự án cần rà soát. ' * 1000
    result = extract(text, 'Chúng ta thống nhất dừng phát hành.')
    assert len(chunks) > 1
    assert max(map(len, chunks)) <= 12000
    assert 'dừng phát hành' in result['summary_text']


def test_topic_and_text_limits_remain_editable():
    result = extract(*[f'Chủ đề {index}: nội dung riêng {index}.' for index in range(125)])
    assert len(result['topics']) <= 100
    assert all(len(topic['topic_title']) <= 300 and len(topic['topic_summary']) <= 100000
               for topic in result['topics'])
    assert len(result['summary_text']) <= 1000000


def test_agreement_to_not_release_is_still_a_confirmed_decision():
    result = extract('Chúng ta thống nhất không phát hành phiên bản lỗi.')
    assert result['decisions'] == [{'decision_text': 'Chúng ta thống nhất không phát hành phiên bản lỗi.',
                                    'source_start_ms': 0}]


def test_explicit_open_status_does_not_negate_assignment():
    result = extract('Giao Lan chuẩn bị báo cáo, trạng thái: chưa bắt đầu.')
    assert result['action_items'][0]['action_item_status_code'] == 'OPEN'


def test_action_date_must_follow_its_deadline_marker():
    result = extract('Giao Lan lập báo cáo ngày 25/11/2026, hạn chưa xác định.')
    assert result['action_items'][0]['due_date'] is None


def test_summary_captures_a_midmeeting_risk_within_a_repeated_topic():
    result = extract('Ngân sách được trao đổi trong cuộc họp.',
                     'Ngân sách dự án cần rà soát.',
                     'Ngân sách có rủi ro thiếu vốn dẫn đến dừng dự án.',
                     'Ngân sách được trao đổi trong cuộc họp.', 'Kết thúc cuộc họp.')
    assert 'rủi ro thiếu vốn' in result['summary_text']


def test_summary_joins_contiguous_fragments_and_filters_short_reactions():
    from app.services.minutes_extraction import extract as extract_segments

    texts = ['Hey.', 'I learned Chinese in school,', 'and practiced with my family.',
             'Oh.', 'Our group discussed how possessives differ across languages.', 'Bye.']
    source = [{'segment_text': text, 'start_ms': index * 1000, 'end_ms': index * 1000 + 950}
              for index, text in enumerate(texts)]
    summary = extract_segments(source)['summary_text']
    assert 'I learned Chinese in school, and practiced with my family.' in summary
    assert 'possessives differ across languages.' in summary
    assert all(reaction not in summary for reaction in ('Hey.', 'Oh.', 'Bye.'))


def test_named_commitment_is_an_action_with_explicit_owner():
    result = extract('Nguyễn Văn An nhận nhiệm vụ kiểm thử, hạn 2026-11-25, trạng thái: hoàn thành.')
    action = result['action_items'][0]
    assert action['assignee_name'] == 'Nguyễn Văn An'
    assert action['due_date'] == '2026-11-25'
    assert action['action_item_status_code'] == 'DONE'


def test_unrelated_date_after_unknown_deadline_is_not_a_due_date():
    result = extract('Giao Lan chuẩn bị báo cáo, hạn chưa xác định, tài liệu cũ ghi 25/11/2026.')
    assert result['action_items'][0]['due_date'] is None


def test_colab_never_accepts_fragments_of_a_long_negated_sentence(monkeypatch):
    from app.services import colab
    monkeypatch.setenv('TEXT_PROVIDER', 'colab')
    monkeypatch.setattr(colab, 'process_text', lambda text, task, **kwargs: text)
    text = 'Không thống nhất ' + 'phát hành ' * 1500 + 'phiên bản mới.'
    result = extract(text)
    assert text in result['summary_text']
    assert 'Colab' in result['notes_text']


def test_participant_count_respects_edit_contract():
    names = ['An ' + chr(65 + index // 26 // 26) + chr(65 + index // 26 % 26) + chr(65 + index % 26)
             for index in range(1001)]
    result = extract('Thành phần tham gia: ' + ', '.join(names))
    assert len(result['participants']) == 1000
    assert 'giới hạn' in result['notes_text']


def test_distinct_topic_overflow_remains_bounded_and_reports_compaction():
    texts = [' '.join(chr(0x4e00 + index * 3 + offset) for offset in range(3)) + '.'
             for index in range(1200)]
    result = extract(*texts)
    assert len(result['topics']) == 100
    assert texts[-1] in result['topics'][-1]['topic_summary']
    assert 'giới hạn' in result['notes_text']


def test_truncated_topic_text_is_reported_in_notes():
    text = 'Ngân sách ' + 'dự án ' * 20000 + '.'
    result = extract(text)
    assert len(result['topics'][0]['topic_summary']) <= 100000
    assert 'giới hạn' in result['notes_text']


def test_summary_never_cuts_off_a_late_negating_qualifier():
    text = 'Phương án triển khai ' + 'máy chủ ' * 2500 + 'nhưng chưa được phê duyệt.'
    result = extract(text, 'Kết thúc cuộc họp.')
    assert 'Phương án triển khai' not in result['summary_text']
    assert 'Kết thúc cuộc họp.' in result['summary_text']
    assert text in result['topics'][0]['topic_summary']
    assert 'tóm tắt' in result['notes_text'] and 'giới hạn' in result['notes_text']

def test_topic_preview_uses_grounded_titles_and_falls_back(monkeypatch):
    from app.services import local_llm
    from app.services.minutes_extraction import topic_preview
    rows = [dict(start_ms=0, segment_text="Ngân sách dự án tăng."),
            dict(start_ms=2000, segment_text="Kiểm thử ứng dụng mới.")]
    monkeypatch.setattr(local_llm, 'generate', lambda *args: {'choices':[1, 999]})
    topics, used = topic_preview(rows)
    assert used and topics[0]['topic_title'].startswith('Ngân sách')
    assert topics[1]['topic_title'] == 'Kiểm thử ứng dụng mới'
    monkeypatch.setattr(local_llm, 'generate', lambda *args: {'choices':[1, 0]})
    merged, used = topic_preview(rows)
    assert used and len(merged) == 1 and 'Kiểm thử' in merged[0]['topic_summary']
    def offline(*args):
        raise TimeoutError()
    monkeypatch.setattr(local_llm, 'generate', offline)
    result, used = topic_preview(rows)
    assert not used and len(result) == 2


def test_long_recording_uses_compact_ordered_topics():
    from app.services.minutes_extraction import extract
    rows = [dict(start_ms=i*7000, segment_text=f'Rà soát nội dung số {i} trong buổi họp.') for i in range(246)]
    topics = extract(rows)['topics']
    assert 5 <= len(topics) < 20
    assert all(len(t['topic_summary'].splitlines()) <= 5 for t in topics)
    times = [t['source_start_ms'] for t in topics]
    assert times == sorted(times) and times[0] == 0

def test_brief_reunites_scattered_business_issues_with_sources():
    from app.services.minutes_extraction import topic_preview
    rows = [dict(start_ms=i*10000, segment_text=text) for i,text in enumerate([
        "Chi phí máy chủ tăng 20%.", "Kiểm thử giao diện đã xong.",
        "Ngân sách quý sau chưa được duyệt.", "Kiểm thử thanh toán còn lỗi.",
        "Chi phí máy chủ tăng 20%."])]
    result,ai=topic_preview(rows,vietnamese=True)
    assert not ai and len(result)==2
    assert result[0]["topic_title"]=="Ngân sách và chi phí"
    assert result[0]["topic_summary"].count("20%")==1
    assert "chưa được duyệt" in result[0]["topic_summary"]
    assert [e["source_start_ms"] for e in result[0]["evidence"]]==[0,20000]


def test_translated_brief_rejects_changed_numbers_and_negation(monkeypatch):
    from app.services import local_llm
    from app.services.minutes_extraction import topic_preview
    rows=[dict(start_ms=100,segment_text="The team cannot release version 3.")]
    monkeypatch.setattr(local_llm,'generate',lambda *args: {'vi': 'Đã phát hành phiên bản 4.'})
    result,used=topic_preview(rows,vietnamese=True)
    assert result[0]['topic_summary']==rows[0]['segment_text'] and not used
    monkeypatch.setattr(local_llm,'generate',lambda *args: {'vi':'Nhóm chưa thể phát hành phiên bản 3.'})
    result,used=topic_preview(rows,vietnamese=True)
    assert used and 'chưa thể' in result[0]['topic_summary']
    assert result[0]['evidence'][0]['text']==rows[0]['segment_text']


def test_language_discussion_uses_only_supported_examples():
    from app.services.minutes_extraction import topic_preview
    texts=["I learned Arabic in school.", "I learned German at university.",
           "I grew up with several languages.", "There are many language dialects.",
           "We discussed the grammar at the end of the noun.", "We put the noun first.",
           "You should not be afraid of making mistakes.", "The point is to understand each other.",
           "I never learned Korean in school.", "I write a diary in that language."]
    result,_=topic_preview([dict(segment_text=t,start_ms=i*1000) for i,t in enumerate(texts)],vietnamese=True)
    assert any('Ả Rập' in t['topic_summary'] for t in result)
    assert not any('tiếng Hàn' in t['topic_summary'] for t in result)
    assert all(e['text'] in texts for t in result for e in t['evidence'])
