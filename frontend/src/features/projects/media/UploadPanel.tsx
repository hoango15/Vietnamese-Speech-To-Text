import { useEffect, useRef, useState } from "react";
import { ocrTranslationHint } from "../ocr/translation";
import { FolderOpen, Pause, UploadCloud, X } from "lucide-react";
import { api } from "../../../shared/api/client";
import { uploadChunks } from "./upload";
import type { Capabilities, Job, Media, Project, Upload } from "../../../shared/types";
import { bytes } from "../../../shared/lib/format";
import { ErrorBox } from "../../../shared/ui/components";
import { message } from "../../../shared/lib/errors";
import { useAuth } from "../../auth/AuthProvider";
import { useNotice } from "../../../shared/ui/NoticeProvider";
import { useResource } from "../../../shared/hooks/useResource";
import { RecordingPanel } from "./RecordingPanel";
import { PaymentRequiredError, startProcessing } from "../../payments/service";

interface SavedUpload {
  id: string;
  name: string;
  size: number;
  lastModified: number;
}

const mimeTypes: Record<string, string> = {
  mp4: "video/mp4", mov: "video/quicktime", mkv: "video/x-matroska", webm: "video/webm", avi: "video/x-msvideo",
  mp3: "audio/mpeg", wav: "audio/wav", m4a: "audio/mp4", ogg: "audio/ogg", flac: "audio/flac", weba: "audio/webm",
  png: "image/png", jpg: "image/jpeg", jpeg: "image/jpeg", webp: "image/webp", tif: "image/tiff", tiff: "image/tiff", bmp: "image/bmp",
};

export function UploadPanel({
  project,
  onComplete,
  canChangeSource,
  onUploading,
  onStarted,
  onRecordingDirty,
}: {
  project: Project;
  hasSource: boolean;
  onComplete: () => void;
  canChangeSource: () => boolean;
  onUploading: (busy: boolean) => void;
  onStarted?: (job: Job) => void;
  onRecordingDirty?: (dirty: boolean) => void;
}) {
  const { user } = useAuth(),
    key = `thanh-am-upload:${user?.user_id}:${project.project_id}`,
    [saved, setSaved] = useState<SavedUpload | null>(() => {
      try {
        return JSON.parse(localStorage.getItem(key) ?? "null");
      } catch {
        return null;
      }
    }),
    [remaining, setRemaining] = useState<File[]>([]),
    [navigationJob, setNavigationJob] = useState<Job | null>(null),
    [lastJob, setLastJob] = useState<Job | null>(null),
    [file, setFile] = useState<File | null>(null),
    [progress, setProgress] = useState(0),
    [uploading, setBusy] = useState(false),
    [canceling, setCanceling] = useState(false),
    [error, setError] = useState(""),
    [drag, setDrag] = useState(false),
    [status, setStatus] = useState(""),
    [automatic, setAutomatic] = useState(true),
    [billingMode, setBillingMode] = useState<"free" | "paid">("free"),
    [transcript, setTranscript] = useState(true),
    [subtitles, setSubtitles] = useState(true),
    [minutes, setMinutes] = useState(true),
    [speakerPreference, setDiarization] = useState(true),
    [speakerCount, setSpeakerCount] = useState(""),
    [pendingMedia, setPendingMedia] = useState<Media | null>(null),
    [recordingActive, setRecordingActive] = useState(false),
    [savedRecording, setSavedRecording] = useState<File | null>(null),
    [checkouts, setCheckouts] = useState<{ name: string; url: string }[]>([]),
    controller = useRef<AbortController | null>(null),
    input = useRef<HTMLInputElement>(null),
    notice = useNotice();
  const busy = uploading || canceling;
  const capabilities = useResource<Capabilities>("/system/capabilities");
  const diarization = speakerPreference && !!capabilities.data?.diarization;
  const prefixes = project.project_type === "VIDEO" ? ["video/"]
    : project.project_type === "IMAGE" ? ["image/"]
    : project.project_type === "AUDIO" ? ["audio/"]
    : project.project_type === "LECTURE" ? ["video/", "audio/"]
    : ["video/", "audio/", "image/"];
  const extensions = Object.keys(mimeTypes).filter(extension => prefixes.some(prefix => mimeTypes[extension].startsWith(prefix)));
  const image = pendingMedia ? pendingMedia.media_kind_code === "ORIGINAL_IMAGE"
    : file ? mimeTypes[file.name.split(".").at(-1)?.toLowerCase() ?? ""]?.startsWith("image/")
    : project.project_type === "IMAGE";
  const chooseBilling = capabilities.data?.billing_enabled && user?.user_role_code !== "ADMIN";
  useEffect(() => () => controller.current?.abort(), []);
  useEffect(() => {
    onUploading(busy);
    return () => onUploading(false);
  }, [busy, onUploading]);
  useEffect(() => {
    if (!busy && navigationJob) {
      setNavigationJob(null);
      onStarted?.(navigationJob);
    }
  }, [busy, navigationJob, onStarted]);
  function fileError(file: File) {
    if (!extensions.includes(file.name.split(".").at(-1)?.toLowerCase() ?? ""))
      return "Loại tệp không phù hợp với dự án. Chọn định dạng được liệt kê bên dưới.";
    if (file.size === 0) return "Tệp đang trống.";
    if (capabilities.data && file.size > capabilities.data.max_upload_bytes)
      return `Tệp vượt giới hạn ${bytes(capabilities.data.max_upload_bytes)}.`;
    return "";
  }
  function choose(files: ArrayLike<File> | null) {
    const file = files?.[0];
    if (!file || busy || recordingActive || pendingMedia) return false;
    if (
      saved &&
      (saved.name !== file.name ||
        saved.size !== file.size ||
        saved.lastModified !== file.lastModified)
    ) {
      setError("Chọn đúng tệp đang tải dở, hoặc hủy phiên cũ trước.");
      return false;
    }
    const validation = Array.from(files ?? []).map(fileError).find(Boolean);
    if (validation) {
      setError(validation);
      return false;
    }
    setFile(file);
    setStatus("Sẵn sàng tải lên");
    setLastJob(null);
    setRemaining(Array.from(files ?? []).slice(1));
    setPendingMedia(null);
    setError("");
    return true;
  }
  function persist(value: SavedUpload | null) {
    setSaved(value);
    try {
      value
        ? localStorage.setItem(key, JSON.stringify(value))
        : localStorage.removeItem(key);
    } catch {
      /* Upload still works when browser storage is unavailable. */
    }
  }
  async function queue(media: Media) {
    const isImage = media.media_kind_code === "ORIGINAL_IMAGE";
    if (isImage && !transcript)
      throw new Error("Chọn ít nhất một đầu ra trước khi xử lý.");
    const validation = processingError(isImage);
    if (validation) throw new Error(validation);
    if (!(isImage ? capabilities.data?.ocr : chooseBilling || capabilities.data?.asr))
      throw new Error(isImage ? "OCR chưa sẵn sàng. Kiểm tra Tesseract và dữ liệu ngôn ngữ trên máy chủ."
        : "Whisper chưa sẵn sàng. Kiểm tra model, FFmpeg hoặc cấu hình ASR theo README.");
    return startProcessing(project.project_id, { media_file_id: media.media_file_id, is_minutes_requested: !isImage && minutes,
        ...(!isImage && chooseBilling ? { billing_mode: billingMode } : {}),
        is_diarization_requested: !isImage && diarization,
        ...(!isImage && diarization && speakerCount.trim() ? { expected_speaker_count: Number(speakerCount) } : {}),
        requested_exports: [...(transcript ? ["TXT"] : []), ...(!isImage && subtitles ? ["SRT", "VTT"] : [])],
    });
  }
  function offerCheckout(error: unknown, name: string) {
    if (!(error instanceof PaymentRequiredError)) return false;
    setCheckouts(items => [...items, { name, url: error.checkoutUrl }]);
    setPendingMedia(null);
    notice("Tệp đã tải lên. Xem báo giá và thanh toán để bắt đầu xử lý.");
    return true;
  }
  function processingError(isImage: boolean) {
    if (isImage) return "";
    if (!minutes && !diarization)
      return "Chọn ít nhất một tùy chọn: phân biệt người nói hoặc tạo biên bản.";
    if (diarization && speakerCount.trim() && (!Number.isInteger(Number(speakerCount)) || Number(speakerCount) < 1 || Number(speakerCount) > 20))
      return "Số người nói phải là số nguyên từ 1 đến 20.";
    return "";
  }
  async function retryProcess() {
    if (!pendingMedia || busy) return;
    setBusy(true);
    setError("");
    try {
      const job = await queue(pendingMedia);
      setPendingMedia(null);
      setLastJob(job);
      if (!file && !remaining.length) setNavigationJob(job);
      notice("Đã tạo tác vụ. Tiến trình được lưu trong lịch sử xử lý.");
    } catch (error) { if (!offerCheckout(error, pendingMedia.file_name)) setError(message(error)); }
    finally { setBusy(false); }
  }
  async function start() {
    if (!file || busy || recordingActive || pendingMedia) return;
    if (!canChangeSource()) {
      setError(
        "Hãy lưu hoặc bỏ các chỉnh sửa nội dung trước khi thay đổi tệp nguồn.",
      );
      return;
    }
    const validation = fileError(file);
    if (validation) {
      setError(validation);
      return;
    }
    if (automatic && image && !transcript) {
      setError("Chọn ít nhất một đầu ra trước khi xử lý.");
      return;
    }
    if (automatic && processingError(!!image)) {
      setError(processingError(!!image));
      return;
    }
    setError("");
    const mime = file.type || mimeTypes[file.name.split(".").at(-1)?.toLowerCase() ?? ""];
    if (
      !mime ||
      !["audio/", "video/", "image/"].some((prefix) => mime.startsWith(prefix))
    ) {
      setError("Chọn tệp video, âm thanh hoặc hình ảnh được hỗ trợ.");
      return;
    }
    setBusy(true);
    controller.current = new AbortController();
    setStatus("Đang tải lên…");
    let completedJob = lastJob;
    const batch = [file, ...remaining];
    try {
      for (let index = 0; index < batch.length; index++) {
        const file = batch[index];
        const mime = file.type || mimeTypes[file.name.split(".").at(-1)?.toLowerCase() ?? ""];
        const validation = fileError(file) || (automatic ? processingError(mime.startsWith("image/")) : "");
        if (validation) throw new Error(validation);
        setFile(file);
        setStatus("Đang tải lên: " + file.name);
        setRemaining(batch.slice(index + 1));
        let session = index === 0 ? saved : null;
        if (!session) {
          const created = await api.request<Upload>("/uploads/init", {
            method: "POST",
            body: {
              project_id: project.project_id,
              file_name: file.name,
              mime_type: mime,
              expected_size_bytes: file.size,
            },
            signal: controller.current.signal,
          });
          session = {
            id: created.upload_id,
            name: file.name,
            size: file.size,
            lastModified: file.lastModified,
          };
          persist(session);
        }
        await uploadChunks(
          api,
          session.id,
          file,
          controller.current.signal,
          setProgress,
        );
        controller.current.signal.throwIfAborted();
        setStatus("Đang hoàn tất tệp: " + file.name);
        const completed = await api.request<Media>(`/uploads/${session.id}/complete`, {
          method: "POST",
          signal: controller.current.signal,
        });
        persist(null);
        setSavedRecording(file);
        setFile(batch[index + 1] ?? null);
        setRemaining(batch.slice(index + 2));
        setProgress(0);
        onComplete();
        setStatus("Đã tải lên: " + file.name);
        if (automatic) {
          setPendingMedia(completed);
          try {
            const job = await queue(completed);
            setPendingMedia(null);
            completedJob = job;
            setLastJob(job);
            notice("Đã tải tệp và tạo tác vụ. Tiến trình được lưu trong lịch sử xử lý.");
          } catch (error) {
            if (!offerCheckout(error, file.name)) {
              setError("Tệp đã tải lên, chưa tạo được tác vụ. " + message(error));
              break;
            }
          }
        } else notice("Đã tải tệp lên. Bạn có thể bắt đầu xử lý.");
        if (index === batch.length - 1 && completedJob) setNavigationJob(completedJob);
      }
    } catch (error) {
      if ((error as Error).name === "AbortError") setStatus("Đã tạm dừng");
      else { setStatus("Tải lên thất bại"); setError(message(error)); }
    } finally {
      setBusy(false);
    }
  }
  async function cancel() {
    if (canceling) return;
    controller.current?.abort();
    setCanceling(true);
    setStatus("Đang hủy phiên…");
    try {
      if (saved)
        await api.request("/uploads/" + saved.id, { method: "DELETE" });
      persist(null);
      setFile(null);
      setRemaining([]);
      setProgress(0);
      setError("");
      setStatus("Đã hủy phiên");
    } catch (error) {
      setError(message(error));
      setStatus("Hủy phiên thất bại");
    } finally {
      setCanceling(false);
    }
  }
  return (
    <div className="card upload-card">
      {project.can_edit && project.project_type !== "VIDEO" && project.project_type !== "IMAGE" && <RecordingPanel
        onSelect={(recorded, meeting) => {
          if (!choose([recorded])) return false;
          setAutomatic(!!meeting);
          if (meeting) setMinutes(true);
          return true;
        }}
        onDiscard={recorded => { if (file === recorded && !saved) { setFile(null); setStatus(""); } }}
        onDirty={onRecordingDirty} onActive={setRecordingActive} savedFile={savedRecording}
        captionRequest={async (audio, signal) => {
          const body = new FormData();
          body.append("audio", audio, "caption.audio");
          const result = await api.request<{ text: string }>(`/projects/${project.project_id}/live-captions`, { method: "POST", body, signal });
          return result.text;
        }}
        disabled={busy || !!saved || !!pendingMedia} maxBytes={capabilities.data?.max_upload_bytes ?? 100 * 1024 * 1024}
        language={project.language_code}
      />}
      <h3>{saved ? "Tiếp tục tải tệp" : "Tải tệp lên"}</h3>
      <input
        type="file"
        multiple
        ref={input}
        className="sr-only"
        aria-label="Tệp nguồn từ máy tính"
        tabIndex={-1}
        accept={extensions.map(extension => "." + extension).join(",")}
        disabled={busy || recordingActive}
        onChange={(event) => {
          choose(event.target.files);
          event.target.value = "";
        }}
      />
      <div
        className={"upload-drop " + (drag ? "drag" : "")}
        role="group"
        aria-label="Kéo thả hoặc chọn tệp nguồn"
        aria-disabled={busy || recordingActive}
        onDragOver={(event) => {
          event.preventDefault();
          if (!busy && !recordingActive) setDrag(true);
        }}
        onDragLeave={() => setDrag(false)}
        onDrop={(event) => {
          event.preventDefault();
          setDrag(false);
          choose(event.dataTransfer.files);
        }}
      >
        <UploadCloud size={27} />
        <strong>{file?.name ?? saved?.name ?? "Kéo thả tệp vào đây"}</strong>
        <button
          type="button"
          className="button secondary small"
          disabled={busy || recordingActive}
          onClick={() => input.current?.click()}
        >
          <FolderOpen size={16} />
          Chọn tệp từ máy tính
        </button>
        <small>
          {saved
            ? "Chọn lại đúng tệp để tiếp tục"
            : extensions.map(extension => extension.toUpperCase()).join(", ")}
          {capabilities.data &&
            " · tối đa " + bytes(capabilities.data.max_upload_bytes)}
        </small>
      </div>
      {remaining.length > 0 && <ul className="muted small-text">{remaining.map((item, index) => <li key={index}>{item.name}</li>)}</ul>}
      {saved && !file && (
        <p className="muted small-text">
          Phiên tải dở được giữ lại. Chọn lại tệp gốc để tiếp tục.
        </p>
      )}
      <fieldset disabled={busy || recordingActive} className="stack">
        <label className="checkbox-label"><input type="checkbox" aria-label="Xử lý sau khi tải lên"
          checked={automatic} onChange={event => setAutomatic(event.target.checked)} />Xử lý sau khi tải lên</label>
        {automatic && <>
          <strong>Đầu ra cần tạo</strong>
          {image && <p className="provider-note">{ocrTranslationHint(project.language_code)}</p>}
          <label className="checkbox-label"><input type="checkbox" checked={transcript}
            onChange={event => setTranscript(event.target.checked)} />{image ? "Văn bản OCR (TXT)" : "Transcript (TXT)"}</label>
          {!image && <>
            {chooseBilling && <label>Hình thức xử lý
              <select value={billingMode} onChange={event => setBillingMode(event.target.value as typeof billingMode)}>
                <option value="free">Miễn phí · Colab</option>
                <option value="paid">Trả phí bằng điểm Redis · API nhận dạng</option>
              </select>
            </label>}
            <label className="checkbox-label"><input type="checkbox" aria-label="Tự phân biệt người nói"
              checked={diarization} disabled={!capabilities.data?.diarization}
              onChange={event => setDiarization(event.target.checked)} />Tự phân biệt người nói trong từng tệp</label>
            {capabilities.data && !capabilities.data.diarization &&
              <p className="muted small-text">Worker chưa sẵn sàng để tự phân biệt người nói.</p>}
            {diarization && <label>Số người nói (tùy chọn)
              <input type="number" aria-label="Số người nói" min="1" max="20" step="1" placeholder="Tự ước lượng"
                value={speakerCount} onChange={event => setSpeakerCount(event.target.value)} />
            </label>}
            <label className="checkbox-label"><input type="checkbox" checked={subtitles}
              onChange={event => setSubtitles(event.target.checked)} />Phụ đề (SRT, VTT)</label>
            <label className="checkbox-label"><input type="checkbox" checked={minutes}
              onChange={event => setMinutes(event.target.checked)} />Biên bản cuộc họp</label>
            <p className="muted small-text">Bản ghi có thời gian luôn được lưu để chỉnh sửa và tạo lại kết quả.</p>
          </>}
          {capabilities.data?.asr_provider === "colab" && !image && <p className="provider-note">Lượt miễn phí có thể gửi âm thanh đến Colab. Lượt tính phí yêu cầu xác nhận báo giá trước khi xử lý.</p>}
          {minutes && capabilities.data?.llm && !image && <p className="provider-note">Nội dung bản ghi sẽ được gửi tới dịch vụ AI đã cấu hình để tạo tóm tắt.</p>}
        </>}
      </fieldset>
      {error && <ErrorBox error={error} />}{" "}
      {!busy && checkouts.length > 0 && <div className="upload-checkouts stack">
        <p>Tệp đã tải lên. Mở báo giá cho từng tệp để xác nhận xử lý.</p>
        {checkouts.map((checkout, index) => <a key={index} className="text-link" href={checkout.url} target="_blank" rel="noreferrer">
          Thanh toán {checkout.name} (mở tab mới)
        </a>)}
      </div>}
      {pendingMedia && !busy && <button className="button secondary small" onClick={retryProcess}>Thử tạo tác vụ</button>}
      {busy && pendingMedia && <p role="status">Đang tạo tác vụ…</p>}
      {!pendingMedia && (busy || progress > 0) && (
        <>
          <div className="progress" role="progressbar" aria-label="Tiến độ tải tệp" aria-valuemin={0} aria-valuemax={100} aria-valuenow={progress}>
            <span style={{ width: progress + "%" }} />
          </div>
          <p className="small-text muted">Đã tải {progress}%</p>
        </>
      )}
      {!pendingMedia && <p className="small-text muted" role="status">{canceling ? "Đang hủy phiên…" : status || (saved ? "Phiên tải đang tạm dừng" : "Chưa chọn tệp")}</p>}
      <div className="row-actions">
        {busy ? !pendingMedia && (
          <button
            className="button secondary small"
            onClick={() => controller.current?.abort()}
            disabled={canceling}
          >
            <Pause size={15} />
            Tạm dừng
          </button>
        ) : (
          <button className="button small" onClick={start} disabled={!file || recordingActive || !!pendingMedia}>
            {saved ? "Tiếp tục" : "Tải lên"}
          </button>
        )}
        {saved && (
          <button className="button secondary small" onClick={cancel} disabled={canceling}>
            <X size={15} />
            Hủy phiên
          </button>
        )}
      </div>
    </div>
  );
}
