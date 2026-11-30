"""Conservative, source-quoted minutes; no inferred identities or relative dates."""

import re
import time as clock
from datetime import date


UNCERTAIN = re.compile(
    r'\b(đề xuất|đề nghị|kiến nghị|nếu|có thể|dự kiến|nên|hay chưa|được không|phải không|đúng không|'
    r'(?:chưa|không) (?:được )?(?:thống nhất|quyết định|chốt|đồng ý|thông qua|phê duyệt|duyệt)|'
    r'cần xác nhận|chờ xác nhận|chờ duyệt|propos\w*|suggest\w*|if|might|could|not|never|pending)\b', re.I)
AGREEMENT = re.compile(
    r'^(?:(?:chúng ta|chúng tôi|cả nhóm|nhóm|mọi người|hai bên|tất cả|cuộc họp)\s+)?'
    r'(?:đã\s+)?(?:thống nhất|quyết định|đồng ý|chốt)\b|'
    r'^(?:(?:we|the team|everyone|both sides)\s+)?(?:agreed|decided)\b', re.I)
ASSIGNMENT = re.compile(r'^(?:giao(?: cho)?|phân công|assign(?:ed)?(?: to)?)\s+(?!(?:diện|tiếp|dịch|thông|thức)\b)', re.I)
QUESTION_ENDING = re.compile(r'\b(?:không|chưa|chứ|nhỉ)[.!]*$', re.I)
COMMITMENT = re.compile(r'^(.+?)\s+(?:nhận nhiệm vụ|cam kết thực hiện|nhận trách nhiệm|commits? to)\s+', re.I)
TASK = re.compile(r'\b(thực hiện|chuẩn bị|kiểm thử|hoàn tất|hoàn thành|gửi|lập|viết|cập nhật|triển khai|'
                  r'prepare|test|send|write|update|implement|complete)\b', re.I)
RELATIVE = re.compile(r'\b(ngày mai|ngày kia|tuần tới|tuần sau|tháng tới|tháng sau|hôm nay|tomorrow|next week|next month)\b', re.I)
DATE = re.compile(r'\b(\d{4}-\d{2}-\d{2}|\d{1,2}[/.-]\d{1,2}[/.-]\d{4})\b')
STOP_WORDS = set('và là có của cho cần đã sẽ trong này các những một chúng ta tôi về với được để thì '
                 'the a an and is are to for of in we it this that'.split())
THEMES = (
    ('ngân sách', 'chi phí', 'kinh phí', 'budget', 'cost'),
    ('tiến độ', 'thời hạn', 'lịch trình', 'deadline', 'schedule'),
    ('kiểm thử', 'kiểm tra chất lượng', 'testing', 'test'),
    ('triển khai', 'phát hành', 'deployment', 'release'),
    ('nhân sự', 'tuyển dụng', 'nhân viên', 'recruitment', 'staff'),
    ('khách hàng', 'customer', 'client'),
)


def _sentences(text):
    return [part.strip() for part in re.split(r'(?<=[.!?])\s+|\n+', text) if part.strip()]


def _date(text):
    match = DATE.search(text)
    if not match:
        return None
    value = match[0]
    try:
        if re.fullmatch(r'\d{4}-\d{2}-\d{2}', value):
            return date.fromisoformat(value).isoformat()
        day, month, year = map(int, re.split(r'[/.-]', value))
        return date(year, month, day).isoformat()
    except ValueError:
        return None


def _name(value):
    words = value.strip(' .,:;').split()
    if not 1 <= len(words) <= 8 or len(value) > 200:
        return None
    if any(not word[0].isupper() or not word.replace('-', '').isalpha() for word in words):
        return None
    if re.search(r'người nói|speaker|SPEAKER_', value, re.I):
        return None
    return ' '.join(words)


def _owner(text):
    text = ASSIGNMENT.sub('', text)
    words = []
    for word in text.split():
        word = word.strip(',:;.')
        if not word or not word[0].isupper():
            break
        words.append(word)
    return _name(' '.join(words))


def _status(text):
    match = re.search(r'\b(?:trạng thái|status)\s*:\s*([^,;.!?]+)', text, re.I)
    if not match:
        return None
    return {'đang thực hiện': 'IN_PROGRESS', 'in progress': 'IN_PROGRESS',
            'hoàn thành': 'DONE', 'đã hoàn thành': 'DONE', 'done': 'DONE',
            'đã hủy': 'CANCELED', 'hủy': 'CANCELED', 'canceled': 'CANCELED',
            'chưa bắt đầu': 'OPEN', 'mới': 'OPEN', 'open': 'OPEN'}.get(match[1].strip().casefold())


def _topics(rows):
    groups = []
    limited = False
    for row in rows:
        text = row['text']
        lowered = text.casefold()
        theme = next((index for index, phrases in enumerate(THEMES)
                      if any(re.search(r'\b' + re.escape(phrase) + r'\b', lowered) for phrase in phrases)), None)
        tokens = set(re.findall(r'\w+', lowered)) - STOP_WORDS
        group = next((group for group in groups if not group.get('overflow') and (theme is not None and group['theme'] == theme or
                      theme is None and group['theme'] is None and len(tokens & group['tokens']) >= 2 and
                      len(tokens & group['tokens']) / max(1, min(len(tokens), len(group['tokens']))) >= .5)), None)
        if group is None:
            if len(groups) < 100:
                group = {'theme': theme, 'tokens': tokens, 'rows': []}
                groups.append(group)
            else:
                group = groups[-1]
                group['overflow'] = True
                limited = True
        group['rows'].append(row)
    # shortcut: lexical themes cannot infer every semantic relationship; review topic grouping manually.
    topics = []
    for group in groups:
        text = '\n'.join(dict.fromkeys(row['text'] for row in group['rows']))
        limited = limited or len(text) > 100000
        topics.append({'topic_title': group['rows'][0]['text'][:120],
                       'topic_summary': text[:100000], **group['rows'][0]['source']})
    return topics, limited


def _summary(texts):
    prefix = 'Bản trích xuất từ toàn bộ transcript, cần rà soát.\n\n'
    selected, length, limited = [], len(prefix), False
    for text in dict.fromkeys(texts):
        if length + len(text) + bool(selected) > 18000:
            limited = True
            continue
        selected.append(text)
        length += len(text) + (len(selected) > 1)
    return prefix + '\n'.join(selected), limited


def extract(segments, summarize=None):
    rows = []
    for segment in segments:
        source = {'source_start_ms': segment['start_ms']} if segment.get('start_ms') is not None else {}
        rows.extend({'text': sentence, 'source': source} for sentence in _sentences(segment.get('segment_text', '')))
    result = {'meeting_date': None, 'meeting_time': None,
              'participants': [], 'summary_text': '', 'topics': [], 'decisions': [], 'action_items': [], 'notes_text': ''}
    notes, important = [], []
    for row in rows:
        text, source = row['text'], row['source']
        uncertain = bool(UNCERTAIN.search(text) or QUESTION_ENDING.search(text) or '?' in text)
        if uncertain or RELATIVE.search(text) or re.search(r'\b(chưa xác định|chưa rõ|chưa giải quyết)\b', text, re.I):
            notes.append(text)
        if re.search(r'\b(rủi ro|vấn đề|thiếu|chậm|risk|blocked|issue|delay)\b', text, re.I):
            important.append(text)
        title = re.match(r'^(?:tên cuộc họp|meeting title)\s*:\s*(.+)', text, re.I)
        if title:
            result['meeting_title'] = title[1].rstrip('.')[:300]
        meeting = re.match(r'^(?:cuộc họp (?:diễn ra|bắt đầu|ngày)|thời gian (?:cuộc )?họp|meeting (?:date|time))\b', text, re.I)
        if meeting and not uncertain:
            result['meeting_date'] = result['meeting_date'] or _date(text)
            time = re.search(r'\b(?:lúc|giờ|at|time)\s*:?\s*([01]?\d|2[0-3]):([0-5]\d)\b', text, re.I)
            if time:
                result['meeting_time'] = f'{int(time[1]):02}:{time[2]}'
        participants = re.match(r'^(?:thành phần tham gia|người tham gia|tham dự|participants|attendees)\s*:\s*(.+)', text, re.I)
        if participants and not uncertain:
            result['participants'].extend(name for part in re.split(r'[,;]|\s+và\s+|\s+and\s+', participants[1])
                                          if (name := _name(part)) and name not in result['participants'])
        if AGREEMENT.search(text) and not uncertain:
            result['decisions'].append({'decision_text': text, **source})
            important.append(text)
        commitment = COMMITMENT.search(text)
        committed_owner = _name(commitment[1]) if commitment else None
        assigned = ASSIGNMENT.search(text) and TASK.search(text)
        if not uncertain and (assigned or committed_owner or AGREEMENT.search(text) and TASK.search(text)):
            if len(text) > 10000:
                notes.append('Công việc quá dài để tạo mục riêng; xem transcript tại mốc nguồn.')
                continue
            due = re.search(r'\b(?:hạn|trước|hoàn thành trước|due|deadline|by)\s*:?\s*([^,;]+)', text, re.I)
            disputed_date = due and re.search(r'\b(không|chưa|not|instead|hoặc|or)\b', due[1], re.I)
            if disputed_date:
                notes.append(text)
            result['action_items'].append({'item_title': text.rstrip('.')[:300], 'item_description': text,
                                          'assignee_name': _owner(text) if ASSIGNMENT.search(text) else committed_owner,
                                          'due_date': _date(due[1]) if due and not disputed_date else None,
                                          'action_item_status_code': _status(text), **source})
            important.append(text)
    result['topics'], topic_limit = _topics(rows)
    if topic_limit:
        notes.append('Nội dung vượt giới hạn chủ đề: đã gộp phần dư hoặc rút ngắn văn bản; xem transcript đầy đủ.')
    # Include representatives across all themes and both ends, then prioritize explicit outcomes.
    selected = [topic['topic_summary'].splitlines()[0] for topic in result['topics']]
    if rows:
        selected = [*important, rows[-1]['text'], *selected, rows[0]['text']]
    result['summary_text'], summary_limit = _summary(selected)
    if summarize and rows:
        chunk, chunks = '', []
        summaries = []
        deadline = clock.monotonic() + 240
        try:
            for row in rows:
                text = row['text']
                if len(text) > 12000:
                    raise ValueError('A source sentence exceeds the chunk limit')
                if chunk and len(chunk) + len(text) + 1 > 12000:
                    chunks.append(chunk)
                    chunk = ''
                chunk += ('\n' if chunk else '') + text
            if chunk:
                chunks.append(chunk)
            for chunk in chunks:
                if clock.monotonic() >= deadline:
                    raise RuntimeError('Summary deadline exceeded')
                summary = summarize(chunk, 'summarize', deadline=deadline)
                if clock.monotonic() >= deadline:
                    raise RuntimeError('Summary deadline exceeded')
                sentences = _sentences(summary)
                # Exact source sentences preserve negation, attribution and dates; paraphrases need human review.
                source_sentences = set(_sentences(chunk))
                if not sentences or any(sentence not in source_sentences for sentence in sentences):
                    raise ValueError('Ungrounded summary')
                summaries.extend(sentences)
            result['summary_text'], summary_limit = _summary([*important, *summaries, rows[-1]['text']])
        except (RuntimeError, ValueError):
            notes.append('Colab không có bản tóm tắt kiểm chứng được; dùng bản trích xuất từ nguồn.')
    if not rows:
        notes.append('Transcript chưa có nội dung; chưa xác định được thông tin cuộc họp.')
    if summary_limit:
        notes.append('Bản tóm tắt vượt giới hạn độ dài; đã bỏ câu nguyên vẹn, cần rà soát transcript đầy đủ.')
    if not result['meeting_date'] or not result['meeting_time'] or not result['participants']:
        notes.append('Chưa xác định đầy đủ ngày, giờ hoặc thành phần tham gia; cần xác nhận.')
    if len(result['participants']) > 1000 or len(result['decisions']) > 20000 or len(result['action_items']) > 20000:
        notes.append('Kết quả vượt giới hạn số mục; xem transcript để rà soát phần còn lại.')
    result['participants'] = result['participants'][:1000]
    result['notes_text'] = '\n'.join(dict.fromkeys(notes))[:1000000]
    result['decisions'] = result['decisions'][:20000]
    result['action_items'] = result['action_items'][:20000]
    return result
