"""Local media processing and portable exports; no database or provider access."""

import importlib.util
import io
import os
import re
import shutil
import subprocess
import tempfile
import textwrap
import warnings
from collections import Counter
from pathlib import Path
from functools import lru_cache
from typing import Callable
from xml.sax.saxutils import escape


def _input_path(path: Path) -> Path:
    path = Path(path).resolve()
    if not path.is_file():
        raise ValueError("Không tìm thấy tệp nguồn hợp lệ.")
    return path


def _tool(name: str) -> str:
    executable = shutil.which(name)
    if not executable:
        display = "FFmpeg" if name == "ffmpeg" else "Tesseract"
        raise RuntimeError(f"Thiếu {display}. Cài đặt công cụ trong worker rồi chạy lại tác vụ.")
    return executable


def _run(command: list[str], label: str, timeout: int, *, binary=False, **kwargs):
    try:
        return subprocess.run(command, capture_output=True, check=True, timeout=timeout,
                              text=not binary, **({} if binary else {"encoding": "utf-8", "errors": "replace"}),
                              **kwargs)
    except subprocess.TimeoutExpired as exc:
        raise RuntimeError(f"{label} vượt quá thời gian xử lý. Giảm kích thước tệp rồi thử lại.") from exc
    except (subprocess.CalledProcessError, OSError) as exc:
        raise RuntimeError(f"{label} không xử lý được tệp. Kiểm tra định dạng và cấu hình công cụ.") from exc


def _model_path() -> Path:
    model = os.getenv("WHISPER_MODEL", "base")
    if not re.fullmatch(r"[A-Za-z0-9][A-Za-z0-9._-]*", model):
        raise RuntimeError("WHISPER_MODEL không hợp lệ. Dùng tên model Whisper như base.")
    return Path(os.getenv("WHISPER_MODEL_DIR", "/models")) / f"{model}.pt"


def detect_speech(path: Path, on_audio_ready: Callable[[], None],
                  check_canceled: Callable[[], None]) -> bool:
    import webrtcvad

    detector = webrtcvad.Vad(2)
    sample_rate = 16000
    frame_bytes = sample_rate * 30 // 1000 * 2
    with tempfile.TemporaryDirectory(prefix="thanh-am-vad-") as directory:
        pcm = Path(directory) / "source.pcm"
        _run([_tool("ffmpeg"), "-nostdin", "-v", "error", "-protocol_whitelist", "file,pipe",
              "-i", str(_input_path(path)), "-vn", "-ac", "1", "-ar", str(sample_rate),
              "-f", "s16le", str(pcm)], "FFmpeg", 3600)
        on_audio_ready()
        with pcm.open("rb") as audio:
            for index, frame in enumerate(iter(lambda: audio.read(frame_bytes), b"")):
                if index % 1000 == 0:
                    check_canceled()
                if detector.is_speech(frame.ljust(frame_bytes, b"\0"), sample_rate):
                    return True
    return False


def finalize_transcript(result: dict) -> dict:
    segments = []
    for segment in result["segments"]:
        text = segment["segment_text"].strip()
        if text and 0 <= segment["start_ms"] < segment["end_ms"]:
            segments.append({**segment, "segment_text": text})
    segments.sort(key=lambda segment: segment["start_ms"])
    return {**result, "segments": segments}


def transcribe(path: Path, language: str = "vi", prompt: str = "", *,
               on_progress: Callable[[int, int], None] | None = None,
               check_canceled: Callable[[], None] | None = None) -> dict:
    from . import colab
    if colab.provider('ASR_PROVIDER') == 'colab':
        return colab.transcribe(path, language, prompt, on_progress=on_progress)
    if check_canceled is not None:
        from . import whisper_process
        return whisper_process.transcribe(path, language, prompt, on_progress=on_progress,
                                          check_canceled=check_canceled)
    return transcribe_local(path, language, prompt, on_progress=on_progress)


@lru_cache(maxsize=1)
def _whisper_model(model_path):
    import whisper
    return whisper.load_model(str(model_path))


def _check_thai_transcript(segments: list[dict]) -> None:
    texts = [segment["segment_text"].strip() for segment in segments if segment["segment_text"].strip()]
    foreign = [text for text in texts if not re.search(r"[\u0e01-\u0e5b]", text)
               and re.search(r"[a-z]{2,}", text, re.I)]
    phrases = Counter(" ".join(re.findall(r"[a-z]+", text.casefold())) for text in foreign)
    repeated = max(phrases.values(), default=0)
    if (repeated >= 5 and repeated * 5 >= len(texts)) or (len(foreign) >= 8 and len(foreign) * 10 >= len(texts) * 9):
        raise RuntimeError(
            "Whisper nhận diện tiếng Thái nhưng tạo quá nhiều đoạn chữ Latin hoặc lặp sai. "
            "Hãy thử đoạn có lời thoại rõ hoặc dùng model Whisper chính xác hơn."
        )


def transcribe_local(path: Path, language: str = "vi", prompt: str = "", *,
                     on_progress: Callable[[int, int], None] | None = None, preview: bool = False) -> dict:
    path = _input_path(path)
    ffmpeg = _tool("ffmpeg")
    model_path = _model_path()
    if not model_path.is_file():
        raise RuntimeError(f"Chưa có model Whisper {model_path.name}. Khởi tạo model theo README vào "
                           f"WHISPER_MODEL_DIR ({model_path.parent}) rồi chạy lại; không tự tải model.")
    try:
        import numpy as np
    except ImportError as exc:
        raise RuntimeError("Thiếu openai-whisper. Cài phụ thuộc worker theo README rồi chạy lại.") from exc
    preview_input = {"input": path.read_bytes()} if preview else {}
    decoded = _run([ffmpeg, "-nostdin", "-v", "error", "-protocol_whitelist", "pipe" if preview else "file,pipe",
                    *(["-format_whitelist", "matroska,webm,ogg,mov,mp4,m4a,3gp,3g2,mj2"] if preview else []),
                    "-i", "pipe:0" if preview else str(path), "-vn", "-ac", "1", "-ar", "16000",
                    *(["-t", "15"] if preview else []), "-f", "f32le", "pipe:1"],
                   "FFmpeg", 8 if preview else 3600, binary=True, **preview_input)
    audio = np.frombuffer(decoded.stdout, dtype=np.float32).copy()
    if not len(audio):
        raise ValueError("Tệp không chứa âm thanh có thể nhận dạng.")
    duration_ms = round(len(audio) / 16)
    if preview and not np.any(np.abs(audio) > 0.003):
        return {"segments": [], "duration_ms": duration_ms, "language_code": language}
    if on_progress:
        on_progress(0, duration_ms)
    try:
        model = _whisper_model(model_path)
        result = model.transcribe(audio, language=None if language == "auto" else language,
                                  initial_prompt=prompt or None, word_timestamps=not preview, fp16=False,
                                  condition_on_previous_text=False,
                                  **({"temperature": 0.0} if preview else {"hallucination_silence_threshold": 2.0}))
    except Exception as exc:
        raise RuntimeError("Whisper không nhận dạng được âm thanh. Kiểm tra model, ngôn ngữ và bộ nhớ worker.") from exc
    segments = []
    for segment in result.get("segments", []):
        words = []
        for word in segment.get("words", []):
            item = {"word_text": word["word"].strip(), "start_ms": round(word["start"] * 1000),
                    "end_ms": round(word["end"] * 1000)}
            if word.get("probability") is not None:
                item["confidence_score"] = float(word["probability"])
            words.append(item)
        segments.append({"start_ms": round(segment["start"] * 1000),
                         "end_ms": round(segment["end"] * 1000),
                         "segment_text": segment["text"].strip(), "words": words})
    detected_language = result.get("language") or language
    if not preview and detected_language == "th":
        _check_thai_transcript(segments)
    if on_progress:
        on_progress(duration_ms, duration_ms)
    return {"segments": segments, "duration_ms": duration_ms,
            "language_code": detected_language}


def _tesseract_languages(executable: str) -> set[str]:
    result = _run([executable, "--list-langs"], "Tesseract", 15)
    return set(result.stdout.splitlines())


def ocr_image(path: Path, language: str = "vie+eng") -> str:
    path = _input_path(path)
    try:
        from PIL import Image
    except ImportError as exc:
        raise RuntimeError("Thiếu Pillow. Cài phụ thuộc worker theo README.") from exc
    try:
        with warnings.catch_warnings():
            warnings.simplefilter("error", Image.DecompressionBombWarning)
            with Image.open(path) as image:
                if image.width * image.height > int(os.getenv("OCR_MAX_PIXELS", "40000000")):
                    raise ValueError("Ảnh vượt giới hạn pixel. Giảm kích thước ảnh rồi thử lại.")
                image.verify()
    except ValueError:
        raise
    except Exception as exc:
        raise ValueError("Tệp ảnh không hợp lệ hoặc quá lớn. Dùng PNG/JPEG/TIFF hợp lệ.") from exc
    if not re.fullmatch(r"[a-zA-Z0-9_]+(?:\+[a-zA-Z0-9_]+)*", language):
        raise ValueError("Mã ngôn ngữ OCR không hợp lệ.")
    executable = _tool("tesseract")
    missing = set(language.split("+")) - _tesseract_languages(executable)
    if missing:
        raise RuntimeError("Tesseract thiếu dữ liệu ngôn ngữ " + ", ".join(sorted(missing)) +
                           ". Cài tesseract-ocr-vie và tesseract-ocr-eng rồi chạy lại.")
    return _run([executable, str(path), "stdout", "-l", language], "Tesseract", 240).stdout.strip()


def fix_spelling(text: str) -> str:
    from . import colab
    if colab.provider('TEXT_PROVIDER') == 'colab':
        return colab.process_text(text.strip(), 'fix_grammar')
    return re.sub(r'(?<=[^\W\d_])[ \u00a0]+([.,;:!?])(?=\s|$)', r'\1', text)


def capabilities() -> dict:
    from . import colab, paid_asr
    ffmpeg = bool(shutil.which("ffmpeg"))
    model = os.getenv("WHISPER_MODEL", "base")
    try:
        installed = os.getenv('ASR_RUNS_IN_WORKER','false').lower() == 'true' or importlib.util.find_spec('whisper')
        asr = bool(shutil.which("ffmpeg") and _model_path().is_file() and installed)
    except (RuntimeError, ImportError, ValueError):
        asr = False
    asr_provider = os.getenv('ASR_PROVIDER', 'local').strip().lower()
    text_provider = os.getenv('TEXT_PROVIDER', 'local').strip().lower()
    if asr_provider != 'local':
        asr = bool(asr_provider == 'colab' and colab.configured('ASR_PROVIDER') and shutil.which('ffmpeg'))
        model = 'colab-whisper' if asr_provider == 'colab' else asr_provider
    executable = shutil.which("tesseract")
    try:
        ocr = bool(executable and importlib.util.find_spec("PIL") and
                   {"vie", "eng"}.issubset(_tesseract_languages(executable)))
    except (RuntimeError, ImportError, ValueError):
        ocr = False
    from . import diarization
    text_ready = colab.configured('TEXT_PROVIDER')
    return {"asr": asr, "ocr": ocr, "diarization": bool(ffmpeg and diarization.available()), "llm": text_ready,
            "asr_options": {"colab": ffmpeg and colab.asr_endpoint_configured(), "deepgram": ffmpeg and paid_asr.ready()},
            "asr_model": model, "asr_provider": asr_provider, "text_provider": text_provider,
            "grammar": text_provider == 'local' or text_ready}


def minutes_model() -> str:
    from . import colab
    return 'colab' if colab.provider('TEXT_PROVIDER') == 'colab' else 'local-extractive'


MINUTES_EXTRACTOR_VERSION = 5


def extract_minutes(segments: list[dict]) -> dict:
    from .minutes_extraction import extract
    from .colab import process_text
    return extract(segments, process_text if minutes_model() == 'colab' else None)


def _timestamp(milliseconds: int, separator: str) -> str:
    seconds, milliseconds = divmod(milliseconds, 1000)
    minutes, seconds = divmod(seconds, 60)
    hours, minutes = divmod(minutes, 60)
    return f"{hours:02}:{minutes:02}:{seconds:02}{separator}{milliseconds:03}"


def _speaker_text(segment: dict, speakers: list | None, labels: bool) -> str:
    text = segment.get("segment_text", "").strip()
    if labels:
        speaker = next((speaker for speaker in (speakers or [])
                        if speaker.get("speaker_id") == segment.get("speaker_id") and segment.get("speaker_id")), {})
        label = speaker.get("display_name") or speaker.get("speaker_label")
        if label:
            text = f"{label}: {text}"
    return text


READING_CPS = 17
MAX_PAUSE_MS = 700


def _caption_chunks(text: str, width: int) -> list[str]:
    """Balance adjacent lines, keeping whole words and at most two lines per cue."""
    lines = textwrap.wrap(text, width=width, break_long_words=True, break_on_hyphens=False)
    if len(lines) <= 1:
        return lines
    # Move words into a short tail without adding another screen or splitting a word.
    for _ in range(2):
        for i in range(len(lines)-1, 0, -1):
            left, right = lines[i-1], lines[i]
            while ' ' in left:
                head, word = left.rsplit(' ', 1)
                candidate = word + ' ' + right
                if len(candidate) > width or abs(len(head)-len(candidate)) >= abs(len(left)-len(right)):
                    break
                left, right = head, candidate
            lines[i-1], lines[i] = left, right
    # With an odd line count, put the longest eligible line on its own
    # instead of flashing a short final word on a separate screen.
    single = max(range(0,len(lines),2), key=lambda i:len(lines[i])) if len(lines)%2 else -1
    chunks = []
    i = 0
    while i < len(lines):
        size = 1 if i == single else 2
        chunks.append('\n'.join(lines[i:i+size]))
        i += size
    return chunks


def _caption_intervals(chunks, start, end):
    """Use absolute anchors, reserving a minimum display time when space permits."""
    duration = end - start
    if duration < len(chunks):
        raise ValueError("Đoạn quá ngắn để chia phụ đề. Tăng thời lượng hoặc giảm nội dung.")
    weights = [len(chunk) for chunk in chunks]
    total = sum(weights)
    minimum = min(800, duration // (2 * len(chunks)))
    cursor, consumed = start, 0
    for i, (chunk, weight) in enumerate(zip(chunks, weights)):
        consumed += weight
        boundary = start + duration * consumed // total
        remaining = len(chunks)-i-1
        boundary = min(end - remaining * max(1,minimum), max(cursor + max(1,minimum), boundary))
        yield cursor, boundary, chunk
        cursor = boundary


def _subtitles(kind: str, segments: list | None, speakers: list | None, width: int, labels: bool) -> str:
    if not segments:
        raise ValueError("Bản ghi chưa có đoạn lời thoại có mốc thời gian để xuất phụ đề.")
    if type(width) is not int or not 10 <= width <= 120:
        raise ValueError("Số ký tự mỗi dòng phải từ 10 đến 120.")
    timed_text = []
    for segment in segments:
        start, end = segment.get("start_ms"), segment.get("end_ms")
        if type(start) is not int or type(end) is not int or start < 0 or end <= start:
            raise ValueError("Timestamp phụ đề không được âm và thời điểm kết thúc phải sau thời điểm bắt đầu.")
        text = " ".join(_speaker_text(segment, speakers, labels).split())
        original = " ".join((segment.get("original_text") or "").split())
        if text and original:
            text = original + "\n" + text
        if text:
            timed_text.append((start, end, text))

    # Concurrent speech can produce intersecting intervals. Put those lines in
    # one time range so every line survives and the exported cues never overlap.
    groups: list[tuple[int, int, list[str]]] = []
    for start, end, text in sorted(timed_text, key=lambda item: item[0]):
        if groups and start < groups[-1][1]:
            group_start, group_end, texts = groups[-1]
            texts.append(text)
            groups[-1] = (group_start, max(group_end, end), texts)
        else:
            groups.append((start, end, [text]))

    cues = []
    separator = "," if kind == "SRT" else "."
    for group_index, (start, end, texts) in enumerate(groups):
        text = " ".join(texts)
        if any("\n" in pair for pair in texts):
            # Keep both languages in the same timed cue, including overlapping speakers.
            chunks = ["\n".join(line for pair in texts for part in pair.splitlines()
                                for line in textwrap.wrap(part, width=width, break_on_hyphens=False))]
        else:
            chunks = _caption_chunks(text, width)
        if group_index + 1 < len(groups):
            next_start = groups[group_index+1][0]
            needed = (len(text)*1000 + READING_CPS-1) // READING_CPS
            # Only borrow trailing silence. Never shift the next speaker or extend past the final anchor.
            end += min(MAX_PAUSE_MS, next_start-end, max(0, needed-(end-start)))
        for cue_start, cue_end, chunk in _caption_intervals(chunks, start, end):
            cues.append(f"{len(cues) + 1}\n{_timestamp(cue_start, separator)} --> "
                        f"{_timestamp(cue_end, separator)}\n{escape(chunk)}")
    if not cues:
        raise ValueError("Transcript chưa có nội dung phụ đề.")
    return ("WEBVTT\n\n" if kind == "VTT" else "") + "\n\n".join(cues) + "\n"


def _pdf_font() -> str:
    configured = os.getenv("FONT_PATH")
    candidates = [Path(configured)] if configured else [
        Path("C:/Windows/Fonts/arial.ttf"), Path("/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf"),
        Path("/usr/share/fonts/TTF/DejaVuSans.ttf")]
    for candidate in candidates:
        if candidate.is_file():
            return str(candidate)
    raise RuntimeError("Thiếu font tiếng Việt cho PDF. Đặt FONT_PATH tới Arial hoặc DejaVuSans.ttf.")


def render_export(kind: str, title: str, text: str = "", segments: list | None = None,
                  speakers: list | None = None, max_chars_per_line: int = 42,
                  includes_speaker_label: bool = False) -> tuple[bytes, str, str]:
    kind = kind.upper()
    if kind in {"SRT", "VTT"}:
        content = _subtitles(kind, segments, speakers, max_chars_per_line, includes_speaker_label)
        return content.encode("utf-8"), "application/x-subrip" if kind == "SRT" else "text/vtt", kind.lower()
    if segments and (not text or includes_speaker_label):
        text = "\n".join(_speaker_text(segment, speakers, includes_speaker_label) for segment in segments)
    if kind == "TXT":
        return text.encode("utf-8"), "text/plain; charset=utf-8", "txt"
    buffer = io.BytesIO()
    if kind == "DOCX":
        try:
            from docx import Document
        except ImportError as exc:
            raise RuntimeError("Thiếu python-docx. Cài phụ thuộc worker theo README để xuất DOCX.") from exc
        document = Document()
        if title:
            document.add_heading(title, 0)
        if segments and any(s.get("original_text") for s in segments):
            for segment in segments:
                if segment.get("original_text"):
                    source = document.add_paragraph()
                    source.paragraph_format.keep_with_next = True
                    source.add_run(segment["original_text"]).italic = True
                document.add_paragraph(_speaker_text(segment, speakers, includes_speaker_label))
        else:
            for line in text.splitlines():
                document.add_paragraph(line)
        document.save(buffer)
        return buffer.getvalue(), "application/vnd.openxmlformats-officedocument.wordprocessingml.document", "docx"
    if kind == "PDF":
        try:
            from reportlab.lib.styles import ParagraphStyle
            from reportlab.pdfbase import pdfmetrics
            from reportlab.pdfbase.ttfonts import TTFont
            from reportlab.platypus import Paragraph, SimpleDocTemplate, Spacer
        except ImportError as exc:
            raise RuntimeError("Thiếu reportlab. Cài phụ thuộc worker theo README để xuất PDF.") from exc
        pdfmetrics.registerFont(TTFont("ThanhAmUnicode", _pdf_font()))
        heading = ParagraphStyle("title", fontName="ThanhAmUnicode", fontSize=18, leading=24, spaceAfter=16)
        body = ParagraphStyle("body", fontName="ThanhAmUnicode", fontSize=11, leading=16,
                              spaceAfter=8, splitLongWords=True)
        flow = [Paragraph(escape(title), heading)] if title else []
        for line in text.splitlines():
            flow.append(Paragraph(escape(line), body) if line else Spacer(1, 8))
        SimpleDocTemplate(buffer, title=title).build(flow or [Spacer(1, 1)])
        return buffer.getvalue(), "application/pdf", "pdf"
    raise ValueError("Định dạng xuất không được hỗ trợ. Chọn TXT, SRT, VTT, DOCX hoặc PDF.")


def burn_subtitles(video_path: Path, subtitle_path: Path, output_path: Path) -> None:
    video_path, subtitle_path = _input_path(video_path), _input_path(subtitle_path)
    output_path = Path(output_path).resolve()
    if output_path in {video_path, subtitle_path} or output_path.exists() or not output_path.parent.is_dir():
        raise ValueError("Đường dẫn video đầu ra phải mới, trong thư mục tồn tại và khác tệp nguồn.")
    executable = _tool("ffmpeg")
    try:
        # A fixed local filter filename avoids FFmpeg filter escaping and path injection.
        with tempfile.TemporaryDirectory(prefix="thanh-am-subtitles-") as directory:
            shutil.copyfile(subtitle_path, Path(directory) / "captions.srt")
            _run([executable, "-nostdin", "-n", "-v", "error", "-protocol_whitelist", "file,pipe",
                  "-i", str(video_path), "-vf", "pad=ceil(iw/2)*2:ceil(ih/2)*2,subtitles=filename=captions.srt",
                  "-c:v", "libx264", "-pix_fmt", "yuv420p",
                  "-c:a", "aac", "-movflags", "+faststart", str(output_path)], "FFmpeg", 3600, cwd=directory)
        if not output_path.is_file() or output_path.stat().st_size == 0:
            raise RuntimeError("FFmpeg không tạo được video đầu ra. Kiểm tra codec và bộ lọc subtitles.")
    except Exception:
        output_path.unlink(missing_ok=True)
        raise
