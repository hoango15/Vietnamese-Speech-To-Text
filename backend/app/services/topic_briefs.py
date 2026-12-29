"""Evidence-backed bilingual topic briefs. No names, assignments or votes are inferred."""
import re
from collections import defaultdict

# Each match must be supported within one sentence, not by unrelated words across the recording.
# Noun phrases allow us to describe a discussion without asserting that a proposal was adopted.
LANGUAGES = {
    "English": "Anh", "Chinese": "Trung", "Japanese": "Nhật", "Korean": "Hàn",
    "French": "Pháp", "Spanish": "Tây Ban Nha", "German": "Đức", "Portuguese": "Bồ Đào Nha",
    "Turkish": "Thổ Nhĩ Kỳ", "Indonesian": "Indonesia", "Italian": "Ý", "Vietnamese": "Việt",
    "Serbian": "Serbia", "Russian": "Nga", "Arabic": "Ả Rập", "Thai": "Thái",
}
LANG = '|'.join(LANGUAGES)

# Require two independent learning signals before using the education vocabulary.
EDUCATION = [
    ("Môi trường học ngoại ngữ", [
        (r"learned (?P<lang>"+LANG+r") (?:at|in) (?:high )?school", "Một người tham gia kể về việc học tiếng {lang} ở trường."),
        (r"learned (?P<lang>"+LANG+r") at university", "Tiếng {lang} được nhắc đến trong trải nghiệm học ở đại học."),
        (r"grew up.{0,45}(?:languages|bilingual)|languages from an early age", "Cuộc trao đổi đề cập đến việc tiếp xúc với nhiều ngôn ngữ từ nhỏ."),
        (r"international school.{0,50}spoke (?P<lang>"+LANG+r")", "Một người tham gia từng dùng tiếng {lang} ở trường quốc tế."),
    ]),
    ("Thói quen luyện nghe, nói và viết", [
        (r"(?:wrote|kept|write|keep) (?:my |a )?(?:diary|journal).{0,40}language", "Một cách luyện viết được chia sẻ là ghi nhật ký bằng ngôn ngữ đang học."),
        (r"listening practice.{0,45}watching (?:anime|cartoons)", "Có người chọn xem phim hoạt hình để luyện nghe."),
        (r"exposure to the language.{0,45}speak it every day|practi[cs]e speaking every day", "Việc tiếp xúc với ngôn ngữ và thực hành nói hằng ngày được nhấn mạnh."),
        (r"(?:try to listen to|listening to) the language", "Người học được khuyến khích dành thời gian nghe ngôn ngữ mình đang học."),
    ]),
    ("Tâm lý khi giao tiếp và cách góp ý", [
        (r"not (?:being )?(?:scared|afraid) (?:of making|to make) mistakes", "Một ý kiến khuyến khích người học mạnh dạn nói dù có thể mắc lỗi."),
        (r"(?:make|making|makes) fun of (?:my|your|their) accent", "Người tham gia nhắc đến trải nghiệm bị trêu chọc vì giọng nói."),
        (r"point is to understand each other", "Theo một ý kiến, mục tiêu của giao tiếp là hiểu nhau."),
        (r"(?:mistake.{0,35}(?:fix|correct)|correct my mistakes)", "Cách nhận phản hồi và sửa lỗi khi nói cũng được đề cập."),
    ]),
    ("Khác biệt về phát âm và phương ngữ", [
        (r"silent letters", "Chữ cái được viết ra nhưng không phát âm là một điểm được lưu ý."),
        (r"consonants next to each other|consonant clusters", "Người nói đề cập đến các cụm phụ âm đứng liền nhau."),
        (r"dialects?.{0,55}(?:difficult|hard) to understand", "Một số phương ngữ gây khó khăn cho người nghe."),
        (r"(?:lengthen|prolong) the vowel", "Độ dài khi phát âm nguyên âm cũng được nhắc đến."),
    ]),
    ("Trật tự từ và cấu trúc ngữ pháp", [
        (r"(?:noun first|noun comes first)", "Cuộc trao đổi nêu trường hợp danh từ đứng trước từ bổ nghĩa."),
        (r"(?P<noun>\w+) (?P<color>blue|red|green|yellow|black|white) instead of (?:a )?(?P=color) (?P=noun)", "Ví dụ “{noun} {color}” và “{color} {noun}” minh họa sự khác biệt về vị trí của từ chỉ màu sắc."),
        (r"female,? male,? or neutral|masculine,? feminine,? (?:and|or) neuter", "Người học phải phân biệt giống đực, giống cái và giống trung trong ví dụ được nêu."),
        (r"grammar at the end of the noun", "Người nói mô tả cách gắn thành phần ngữ pháp vào cuối danh từ."),
    ]),
    ("Dùng kiến thức đã có để học ngôn ngữ mới", [
        (r"(?:learn|study|read|write) (?:the )?kanji", "Phần học tiếng Nhật đề cập đến việc học chữ Kanji."),
        (r"chinese background.{0,60}kanji came easily", "Một người cho biết nền tảng tiếng Trung giúp họ học viết Kanji dễ hơn."),
        (r"guess the meanings?.{0,45}kanji", "Người học có thể dựa vào kiến thức sẵn có để đoán nghĩa một số chữ Kanji."),
        (r"because of .{0,40}(?:"+LANG+r").{0,60}understand.{0,20}(?P<lang>"+LANG+r")", "Một người chia sẻ rằng vốn ngoại ngữ sẵn có giúp họ hiểu thêm tiếng {lang}."),
    ]),
]

BUSINESS = [
    ("Ngân sách và chi phí", r"budget|costs?|expenses?|ngân sách|kinh phí|chi phí"),
    ("Tiến độ và thời hạn", r"deadline|schedule|timeline|tiến độ|hạn chót|thời hạn|lịch trình"),
    ("Kiểm thử và chất lượng", r"testing|test cases?|quality assurance|kiểm thử|kiểm tra chất lượng"),
    ("Triển khai và phát hành", r"deployment|release|triển khai|phát hành"),
    ("Phân công và nhân sự", r"staffing|recruitment|hiring|nhân sự|tuyển dụng|phân công"),
    ("Phản hồi của khách hàng", r"customer feedback|client feedback|phản hồi của khách hàng"),
    ("Thanh toán và hóa đơn", r"payment|invoices?|thanh toán|hóa đơn"),
    ("Đăng nhập và quyền truy cập", r"login|sign.in|permissions?|đăng nhập|phân quyền"),
]

def education_brief(rows):
    if sum(bool(re.search(r"\b(?:languages?|pronunciation|grammar|dialects?|bilingual)\b",r['text'],re.I)) for r in rows) < 3:
        return []
    found = defaultdict(dict)
    for row in rows:
        text = row['text']
        if len(text) > 600 or '?' in text or re.search(r"\b(?:never|didn.t|wasn.t|wouldn.t|if|don.t|cannot|can.t|no|not(?! (?:being )?(?:scared|afraid)))\b", text, re.I):
            continue
        for title, rules in EDUCATION:
            for pattern, summary in rules:
                match = re.search(pattern, text, re.I)
                if match:
                    language = match.groupdict().get("lang", "").title()
                    found[title].setdefault(summary, (summary.format(lang=LANGUAGES.get(language, language), noun=match.groupdict().get("noun"), color=match.groupdict().get("color")), row))
    if len(found) < 3 or sum(map(len, found.values())) < 6:
        return []
    topics = []
    for title, evidence in found.items():
        pairs = list(evidence.values())
        topics.append({'topic_title': title, 'topic_summary':'\n'.join(point for point, _ in pairs),
                       **pairs[0][1]['source'],
                       'evidence':[{'text':row['text'], **row['source']} for _,row in pairs]})
    return topics

def _vi(text):
    return bool(re.search(r'[ăâđêôơưạ-ỹ]',text,re.I))


def _translate(text, generate):
    schema = {'type':'object','properties':{'vi':{'type':'string'}},'required':['vi'],'additionalProperties':False}
    result = generate([{'role':'user','content':
        'Translate the following sentence into Vietnamese. Output translation only. Preserve negation and numbers.\n'+text}],schema)
    vi = result.get('vi')
    if not isinstance(vi,str) or not _vi(vi) or len(vi)>max(90,len(text)*2) or '\n' in vi:
        return None
    if sorted(re.findall(r'\d+',vi)) != sorted(re.findall(r'\d+',text)):
        return None
    if re.search(r"\b(?:not|never|cannot|no|\w+n.t)\b",text,re.I) and not re.search(r'\b(không|chưa|chẳng)\b',vi,re.I):
        return None
    for source, target in [(r'agreed|decided|approved',r'thống nhất|quyết định|phê duyệt'),
                           (r'assigned|responsible',r'phân công|phụ trách|giao cho')]:
        if re.search(target,vi,re.I) and not re.search(source,text,re.I):
            return None
    return vi.strip()


def _compact(rows):
    """Keep distinct complete statements, giving risks and explicit actions priority."""
    seen, selected = [], []
    def score(row):
        text = row['text']
        salient = re.search(r'\b(risk|blocked|delay|decided|agreed|assigned|chậm|rủi ro|thống nhất|quyết định|giao|chưa)\b', text, re.I)
        return (bool(salient), 30 <= len(text) <= 220, min(len(text),140))
    for row in sorted(rows,key=score,reverse=True):
        words = set(re.findall(r'\w+',row['text'].casefold()))
        if not words or any(len(words & other) > .75*len(words | other) for other in seen):
            continue
        seen.append(words)
        selected.append(row)
        if len(selected) == 3:
            break
    return sorted(selected,key=lambda r:r['source'].get('source_start_ms') or 0)


def brief(rows, fallback, translate=False):
    """Build a thematic draft with the evidence for each point kept outside the editable text."""
    import time
    from . import local_llm
    business = defaultdict(list)
    other = []
    for row in rows:
        title = next((name for name,pattern in BUSINESS if re.search(r'\b(?:'+pattern+r')\b',row['text'],re.I)),None)
        if title:
            business[title].append(row)
        else:
            other.append(row)
    education = education_brief(other)
    if education and sum(map(len,business.values())) < len(rows)*.1:
        return education, False
    if len(rows) >= 4 and sum(map(len,business.values())) >= len(rows)*.45:
        if other:
            business["Các ý kiến khác"].extend(other)
        groups = [(name, _compact(group)) for name,group in business.items()]
    else:
        by_text = {}
        for row in rows:
            by_text.setdefault(row['text'],row)
        groups = []
        for topic in fallback:
            selected = [by_text[t] for t in topic['topic_summary'].splitlines() if t in by_text]
            if selected:
                groups.append((topic['topic_title'],_compact(selected)))
    if not groups or len(groups)>100:
        return fallback, False
    used = False
    output = []
    limit = time.monotonic()+60
    token = local_llm.deadline.set(limit)
    def vietnamese(text):
        nonlocal translate, used
        if not translate or _vi(text) or len(text)>420 or time.monotonic()>=limit:
            return text
        try:
            vi = _translate(text,local_llm.generate)
        except (local_llm.HTTPException, TimeoutError, ValueError, TypeError, AttributeError):
            translate = False
            return text
        used |= bool(vi)
        return vi or text
    try:
        for title, group in groups:
            if not group:
                continue
            points = []
            for row in group:
                text = re.sub(r'^(?:ừm|ờ|à|vâng|ừ|well|yeah|okay)[, ]+', '', row['text'], flags=re.I).strip()
                points.append(vietnamese(text or row['text']))
            label = vietnamese(title)[:300]
            output.append({'topic_title':label, 'topic_summary':'\n'.join(points)[:100000],
                           **group[0]['source'], 'evidence':[{'text':r['text'], **r['source']} for r in group]})
    finally:
        local_llm.deadline.reset(token)
    unique = {}
    for topic in output:
        key = topic['topic_title'].strip().casefold()
        if key not in unique:
            unique[key] = topic
            continue
        prior = unique[key]
        pairs = list(zip(prior['topic_summary'].splitlines(), prior['evidence']))
        for line, source in zip(topic['topic_summary'].splitlines(), topic['evidence']):
            if line not in {point for point,_ in pairs} and len(pairs)<5:
                pairs.append((line,source))
        prior['topic_summary']='\n'.join(point for point,_ in pairs)[:100000]
        prior['evidence']=[source for _,source in pairs]
    return list(unique.values()) or fallback, used
