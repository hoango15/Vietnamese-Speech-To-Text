import io
import os
import subprocess
import sys
import tempfile
import types
import unittest
import zipfile
from pathlib import Path
from unittest.mock import patch

from app.services import processors


class ProcessorTests(unittest.TestCase):
    def test_srt_and_vtt_preserve_hour_and_millisecond_timestamps(self):
        segments = [{"start_ms": 3661002, "end_ms": 3662345,
                     "segment_text": "Xin chào Việt Nam", "speaker_id": "a"}]
        speakers = [{"speaker_id": "a", "display_name": "Lan"}]
        content, mime, extension = processors.render_export(
            "SRT", "Họp", segments=segments, speakers=speakers, includes_speaker_label=True)
        self.assertEqual(content.decode(), "1\n01:01:01,002 --> 01:01:02,345\nLan: Xin chào Việt Nam\n")
        self.assertEqual((mime, extension), ("application/x-subrip", "srt"))
        content, mime, extension = processors.render_export("VTT", "Họp", segments=segments)
        self.assertEqual(content.decode(), "WEBVTT\n\n1\n01:01:01.002 --> 01:01:02.345\nXin chào Việt Nam\n")
        self.assertEqual((mime, extension), ("text/vtt", "vtt"))

    def test_long_subtitles_split_into_two_lines_and_nonoverlapping_cues(self):
        content, _, _ = processors.render_export("SRT", "", max_chars_per_line=10, segments=[
            {"start_ms": 0, "end_ms": 6000, "segment_text": "Một hai ba bốn năm sáu bảy tám chín mười"}])
        self.assertEqual(content.decode(),
                         "1\n00:00:00,000 --> 00:00:02,000\nMột hai ba\nbốn năm\n\n"
                         "2\n00:00:02,000 --> 00:00:04,000\nsáu bảy\ntám chín\n\n"
                         "3\n00:00:04,000 --> 00:00:06,000\nmười\n")

    def test_subtitles_reject_missing_invalid_and_overlapping_timings(self):
        for segments in (None, [], [{"segment_text": "OCR"}],
                         [{"start_ms": -1, "end_ms": 1, "segment_text": "a"}],
                         [{"start_ms": 2, "end_ms": 1, "segment_text": "a"}],
                         [{"start_ms": 0, "end_ms": 5, "segment_text": "a"},
                          {"start_ms": 4, "end_ms": 6, "segment_text": "b"}]):
            with self.subTest(segments=segments), self.assertRaises(ValueError):
                processors.render_export("SRT", "", segments=segments)

    def test_unicode_text_and_document_exports_are_real_files(self):
        text = "Tiếng Việt: quyết định & <công việc>\nDòng thứ hai"
        content, mime, extension = processors.render_export("TXT", "Cuộc họp", text=text)
        self.assertEqual(content.decode("utf-8"), text)
        self.assertEqual((mime, extension), ("text/plain; charset=utf-8", "txt"))
        content, mime, extension = processors.render_export("DOCX", "Cuộc họp", text=text)
        with zipfile.ZipFile(io.BytesIO(content)) as document:
            xml = document.read("word/document.xml").decode()
            self.assertIn("Tiếng Việt: quyết định &amp; &lt;công việc&gt;", xml)
            self.assertIn("Cuộc họp", xml)
        self.assertEqual(extension, "docx")
        self.assertEqual(mime, "application/vnd.openxmlformats-officedocument.wordprocessingml.document")
        content, mime, extension = processors.render_export("PDF", "Cuộc họp", text=text)
        self.assertTrue(content.startswith(b"%PDF-"))
        self.assertIn(b"/FontFile2", content)
        self.assertEqual((mime, extension), ("application/pdf", "pdf"))
        try:
            from pypdf import PdfReader
        except ImportError:
            return
        self.assertIn("Tiếng Việt: quyết định & <công việc>", PdfReader(io.BytesIO(content)).pages[0].extract_text())

    def test_extract_minutes_quotes_sources_and_does_not_invent_assignment(self):
        segments = [
            {"start_ms": 0, "segment_text": "Thảo luận ngân sách tháng này."},
            {"start_ms": 3000, "segment_text": "Chúng ta thống nhất giảm chi phí."},
            {"start_ms": 5000, "segment_text": "Giao Lan chuẩn bị báo cáo tuần tới."},
        ]
        result = processors.extract_minutes(segments)
        self.assertIn("Bản trích xuất", result["summary_text"])
        self.assertIn("Thảo luận ngân sách tháng này.", result["summary_text"])
        self.assertEqual(result["decisions"], [{"decision_text": "Chúng ta thống nhất giảm chi phí.", "source_start_ms": 3000}])
        self.assertEqual(result["action_items"], [{"item_title": "Giao Lan chuẩn bị báo cáo tuần tới",
                                                   "item_description": "Giao Lan chuẩn bị báo cáo tuần tới.",
                                                   "assignee_name": "Lan", "due_date": None,
                                                   "action_item_status_code": None, "source_start_ms": 5000}])
        self.assertEqual(result["topics"][0]["topic_summary"],
                         "Thảo luận ngân sách tháng này.\nChúng ta thống nhất giảm chi phí.")
        self.assertEqual(processors.extract_minutes([])["action_items"], [])

    def test_asr_requires_local_model_without_downloading(self):
        with tempfile.TemporaryDirectory() as directory:
            media = Path(directory) / "audio.wav"
            media.write_bytes(b"test")
            with patch.dict(os.environ, {"WHISPER_MODEL_DIR": directory, "WHISPER_MODEL": "base"}), \
                    patch.object(processors.shutil, "which", return_value="ffmpeg"):
                with self.assertRaisesRegex(RuntimeError, "base.pt"):
                    processors.transcribe(media)
                self.assertFalse((Path(directory) / "base.pt").exists())

    def test_transcribe_maps_real_model_shape_to_milliseconds_and_words(self):
        # Keep NumPy's extension modules outside the sys.modules snapshot restored below.
        import numpy
        class Model:
            def transcribe(self, audio, **kwargs):
                self_options.update(kwargs)
                return {"language": "vi", "segments": [{"start": 0.125, "end": 1.75,
                    "text": " Xin chào ", "words": [{"word": " Xin", "start": .125,
                    "end": .5, "probability": .9}]}]}
        self_options = {}
        with tempfile.TemporaryDirectory() as directory:
            media = Path(directory) / "audio.wav"
            media.write_bytes(b"test")
            (Path(directory) / "base.pt").write_bytes(b"test")
            fake_whisper = types.SimpleNamespace(load_model=lambda path: Model())
            with patch.dict(os.environ, {"WHISPER_MODEL_DIR": directory, "WHISPER_MODEL": "base"}), \
                    patch.object(processors.shutil, "which", return_value="ffmpeg"), \
                    patch.object(processors.subprocess, "run", return_value=subprocess.CompletedProcess([], 0, b"\0" * 128000, b"")), \
                    patch.dict(sys.modules, {"whisper": fake_whisper}):
                result = processors.transcribe(media, prompt="Thanh Âm")
        self.assertEqual(result, {"duration_ms": 2000, "language_code": "vi", "segments": [
            {"start_ms": 125, "end_ms": 1750, "segment_text": "Xin chào", "words": [
                {"word_text": "Xin", "start_ms": 125, "end_ms": 500, "confidence_score": .9}]}]})
        self.assertEqual(self_options["initial_prompt"], "Thanh Âm")
        self.assertTrue(self_options["word_timestamps"])

    def test_ocr_rejects_non_images_and_pixel_limit_before_subprocess(self):
        from PIL import Image
        with tempfile.TemporaryDirectory() as directory:
            image = Path(directory) / "image.png"
            image.write_text("not an image")
            with self.assertRaisesRegex(ValueError, "ảnh"):
                processors.ocr_image(image)
            Image.new("RGB", (11, 10)).save(image)
            with patch.dict(os.environ, {"OCR_MAX_PIXELS": "100"}), self.assertRaisesRegex(ValueError, "pixel"):
                processors.ocr_image(image)

    def test_ocr_returns_tesseract_text_and_reports_missing_language(self):
        from PIL import Image
        with tempfile.TemporaryDirectory() as directory:
            image = Path(directory) / "image.png"
            Image.new("RGB", (10, 10)).save(image)
            replies = [subprocess.CompletedProcess([], 0, "List of available languages (2):\neng\nvie\n", ""),
                       subprocess.CompletedProcess([], 0, "Xin chào Việt Nam\n", "")]
            with patch.object(processors.shutil, "which", return_value="tesseract"), \
                    patch.object(processors.subprocess, "run", side_effect=replies):
                self.assertEqual(processors.ocr_image(image), "Xin chào Việt Nam")
            with patch.object(processors.shutil, "which", return_value="tesseract"), \
                    patch.object(processors.subprocess, "run", return_value=subprocess.CompletedProcess([], 0, "eng\n", "")):
                with self.assertRaisesRegex(RuntimeError, "vie"):
                    processors.ocr_image(image)

    def test_capabilities_require_tools_model_and_ocr_languages(self):
        with tempfile.TemporaryDirectory() as directory:
            with patch.dict(os.environ, {"WHISPER_MODEL_DIR": directory, "WHISPER_MODEL": "base"}), \
                    patch.object(processors.shutil, "which", return_value=None):
                self.assertEqual(processors.capabilities(), {"asr": False, "ocr": False,
                    "diarization": False, "llm": False, "asr_model": "base",
                    "asr_provider": "local", "text_provider": "local", "grammar": True})
            (Path(directory) / "base.pt").write_bytes(b"model")
            with patch.dict(os.environ, {"WHISPER_MODEL_DIR": directory, "WHISPER_MODEL": "base"}), \
                    patch.object(processors.shutil, "which", return_value="tool"), \
                    patch.object(processors.importlib.util, "find_spec", return_value=object()), \
                    patch.object(processors.subprocess, "run", return_value=subprocess.CompletedProcess([], 0, "eng\nvie\n", "")):
                self.assertTrue(processors.capabilities()["asr"])
                self.assertTrue(processors.capabilities()["ocr"])

    def test_burn_subtitles_validates_paths_and_ffmpeg_failure(self):
        with tempfile.TemporaryDirectory() as directory:
            video, subtitle, output = [Path(directory) / name for name in ("video.mp4", "captions.srt", "out.mp4")]
            video.write_bytes(b"video")
            subtitle.write_text("1\n00:00:00,000 --> 00:00:01,000\nXin chào\n", encoding="utf-8")
            with self.assertRaises(ValueError):
                processors.burn_subtitles(video, subtitle, video)
            with patch.object(processors.shutil, "which", return_value=None), self.assertRaisesRegex(RuntimeError, "FFmpeg"):
                processors.burn_subtitles(video, subtitle, output)
            with patch.object(processors.shutil, "which", return_value="ffmpeg"), \
                    patch.object(processors.subprocess, "run", side_effect=subprocess.TimeoutExpired("ffmpeg", 1)), \
                    self.assertRaisesRegex(RuntimeError, "thời gian"):
                processors.burn_subtitles(video, subtitle, output)


if __name__ == "__main__":
    unittest.main()
