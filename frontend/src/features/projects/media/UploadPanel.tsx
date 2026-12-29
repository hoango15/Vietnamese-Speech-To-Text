import { useEffect, useRef, useState } from "react";
import { ocrTranslationHint } from "../ocr/translation";
import { FolderOpen, Pause, UploadCloud, X } from "lucide-react";
import { api } from "../../../shared/api/client";
import { uploadChunks, UploadSessionClosedError } from "./upload";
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
  onRecordingDirty,
  onStarted,
}: {
  project: Project;
  onComplete: () => void;
  canChangeSource: () => boolean;
  onUploading: (busy: boolean) => void;
  onRecordingDirty?: (dirty: boolean) => void;
  onStarted?: (job: Job) => void;
}) {
  const { user } = useAuth(),
    key = `thanh-am-upload:${user?.user_id}:${project.project_id}`,
    [saved, setSaved] = useState<SavedUpload | null>(() => {
      try {
        const value = JSON.parse(localStorage.getItem(key) ?? "null");
        return value && typeof value.id === "string" && value.id.length > 0 &&
          typeof value.name === "string" && Number.isSafeInteger(value.size) && value.size > 0 &&
          Number.isFinite(value.lastModified) && value.lastModified >= 0 ? value as SavedUpload : null;
      } catch {
        return null;
      }
    }),
    [remaining, setRemaining] = useState<File[]>([]),
    [file, setFile] = useState<File | null>(null),
    [progress, setProgress] = useState(0),
    [uploading, setBusy] = useState(false),
    [canceling, setCanceling] = useState(false),
    [error, setError] = useState(""),
    [drag, setDrag] = useState(false),
    [status, setStatus] = useState(""),
    [automatic, setAutomatic] = useState(false),
    [billingMode, setBillingMode] = useState<"free" | "paid">("free"),
    [transcript, setTranscript] = useState(true),
    [subtitles, setSubtitles] = useState(true),
    [minutes, setMinutes] = useState(true),
    [speakerPreference, setDiarization] = useState(true),
    [speakerCount, setSpeakerCount] = useState(""),
    [pendingMedia, setPendingMedia] = useState<Media | null>(null),
    [navigationJob, setNavigationJob] = useState<Job | null>(null),
    [lastJob, setLastJob] = useState<Job | null>(null),
    [checkouts, setCheckouts] = useState<{ name: string; url: string }[]>([]),
    [recordingActive, setRecordingActive] = useState(false),
    [savedRecording, setSavedRecording] = useState<File | null>(null),
    controller = useRef<AbortController | null>(null),
    active = useRef(true), pending = useRef(false), cancelPending = useRef(false),
    input = useRef<HTMLInputElement>(null),
    notice = useNotice();
  const busy = uploading || canceling;
  const capabilities = useResource<Capabilities>("/system/capabilities");
  const diarization = speakerPreference && !!capabilities.data?.diarization;
  const image = pendingMedia ? pendingMedia.media_kind_code === "ORIGINAL_IMAGE"
    : file ? mimeTypes[file.name.split(".").at(-1)?.toLowerCase() ?? ""]?.startsWith("image/")
    : project.project_type === "IMAGE";
  const chooseBilling = capabilities.data?.billing_enabled && user?.user_role_code !== "ADMIN";
  const prefixes = project.project_type === "VIDEO" ? ["video/"]
    : project.project_type === "IMAGE" ? ["image/"]
    : project.project_type === "AUDIO" ? ["audio/"]
    : project.project_type === "LECTURE" ? ["video/", "audio/"]
    : ["video/", "audio/", "image/"];
  const extensions = Object.keys(mimeTypes).filter(extension => prefixes.some(prefix => mimeTypes[extension].startsWith(prefix)));
  useEffect(() => { active.current = true; return () => { active.current = false; controller.current?.abort(); }; }, []);
  useEffect(() => {
    onUploading(busy);
    return () => onUploading(false);
  }, [busy, onUploading]);
  useEffect(() => {
    if (!busy && navigationJob && !checkouts.length) { setNavigationJob(null); onStarted?.(navigationJob); }
  }, [busy, navigationJob, onStarted, checkouts.length]);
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
    if (!file || busy || recordingActive || !!pendingMedia || !project.can_edit || project.deleted_at) return false;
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
    setLastJob(null);
    setStatus("Sẵn sàng tải lên");
    setRemaining(Array.from(files ?? []).slice(1));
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
  function processingError(isImage: boolean) {
    if (capabilities.loading || capabilities.error || !capabilities.data) return "Chưa tải được khả năng xử lý. Hãy thử lại hoặc chỉ tải tệp lên.";
    if (isImage) return !capabilities.data.ocr ? "OCR chưa sẵn sàng trên máy chủ." : !transcript ? "Chọn văn bản OCR trước khi xử lý ảnh." : "";
    if (!(capabilities.data.asr || (chooseBilling && billingMode === "paid"))) return "Nhận dạng giọng nói chưa sẵn sàng trên máy chủ.";
    if (!minutes && !diarization) return "Chọn ít nhất một tùy chọn: phân biệt người nói hoặc tạo biên bản.";
    if (diarization && speakerCount.trim() && (!Number.isInteger(Number(speakerCount)) || Number(speakerCount) < 1 || Number(speakerCount) > 20))
      return "Số người nói phải là số nguyên từ 1 đến 20.";
    return "";
  }
  async function queue(media: Media, signal: AbortSignal) {
    signal.throwIfAborted();
    const isImage = media.media_kind_code === "ORIGINAL_IMAGE";
    const validation = processingError(isImage);
    if (validation) throw new Error(validation);
    const job = await startProcessing(project.project_id, {
      media_file_id: media.media_file_id,
      is_minutes_requested: !isImage && minutes,
      is_diarization_requested: !isImage && diarization,
      ...(!isImage && chooseBilling ? { billing_mode: billingMode } : {}),
      ...(!isImage && diarization && speakerCount.trim() ? { expected_speaker_count: Number(speakerCount) } : {}),
      requested_exports: [...(transcript ? ["TXT"] : []), ...(!isImage && subtitles ? ["SRT", "VTT"] : [])],
    });
    signal.throwIfAborted();
    if (job?.project_id !== project.project_id || job?.media_file_id !== media.media_file_id || !job.job_id)
      throw new Error("Máy chủ trả về tác vụ không hợp lệ. Hãy kiểm tra lịch sử xử lý trước khi thử lại.");
    return job;
  }
  function offerCheckout(error: unknown, name: string) {
    if (!(error instanceof PaymentRequiredError)) return false;
    setCheckouts(items => [...items, { name, url: error.checkoutUrl }]);
    setPendingMedia(null);
    notice("Tệp đã tải lên. Xem báo giá và xác nhận trước khi xử lý.");
    return true;
  }
  async function retryProcess() {
    if (!pendingMedia || busy || pending.current || !project.can_edit || project.deleted_at) return;
    if (!canChangeSource()) { setError("Hãy lưu hoặc bỏ các chỉnh sửa nội dung trước khi xử lý."); return; }
    pending.current = true; setBusy(true); setError("");
    const request = new AbortController(); controller.current = request;
    try {
      const job = await queue(pendingMedia, request.signal);
      setPendingMedia(null); setLastJob(job);
      if (!file && !remaining.length) setNavigationJob(job);
      notice("Đã tạo tác vụ. Xem tiến trình trong lịch sử xử lý.");
    } catch (error) {
      if (active.current && !request.signal.aborted && !offerCheckout(error, pendingMedia.file_name)) setError(message(error));
    } finally { pending.current = false; if (active.current) setBusy(false); }
  }
  async function start() {
    if (!file || busy || pending.current || cancelPending.current || pendingMedia || recordingActive || !project.can_edit || project.deleted_at) return;
    if (!canChangeSource()) {
      setError(
        "Hãy lưu hoặc bỏ các chỉnh sửa nội dung trước khi thay đổi tệp nguồn.",
      );
      return;
    }
    const validation = [file, ...remaining].map(item => fileError(item) || (automatic ? processingError(mimeTypes[item.name.split(".").at(-1)?.toLowerCase() ?? ""]?.startsWith("image/") ?? false) : "")).find(Boolean);
    if (validation) {
      setError(validation);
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
    pending.current = true;
    setBusy(true);
    const request = new AbortController();
    controller.current = request;
    const batch = [file, ...remaining];
    try {
      for (let index = 0; index < batch.length; index++) {
        const file = batch[index];
        const mime = file.type || mimeTypes[file.name.split(".").at(-1)?.toLowerCase() ?? ""];
        const validation = fileError(file);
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
            signal: request.signal,
          });
          request.signal.throwIfAborted();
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
          request.signal,
          setProgress,
        );
        request.signal.throwIfAborted();
        setStatus("Đang hoàn tất tệp: " + file.name);
        const completed = await api.request<Media>(`/uploads/${session.id}/complete`, {
          method: "POST",
          signal: request.signal,
        });
        request.signal.throwIfAborted();
        if (!completed?.media_file_id || completed.project_id !== project.project_id || !completed.media_kind_code?.startsWith("ORIGINAL_"))
          throw new Error("Máy chủ trả về tệp nguồn không hợp lệ cho dự án.");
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
            const job = await queue(completed, request.signal);
            setPendingMedia(null); setLastJob(job);
            if (index === batch.length - 1) setNavigationJob(job);
            notice("Đã tải tệp và tạo tác vụ xử lý.");
          } catch (error) {
            if (request.signal.aborted) throw error;
            if (!offerCheckout(error, file.name)) { setError("Tệp đã tải lên, chưa xác nhận được tác vụ. Kiểm tra lịch sử xử lý trước khi thử lại. " + message(error)); break; }
          }
        } else notice("Đã tải tệp lên.");
      }
    } catch (error) {
      if (!active.current) return;
      if (error instanceof UploadSessionClosedError) persist(null);
      if ((error as Error).name === "AbortError") setStatus("Đã tạm dừng");
      else { setStatus("Tải lên thất bại"); setError(message(error)); }
    } finally {
      pending.current = false;
      if (active.current) setBusy(false);
    }
  }
  async function cancel() {
    if (cancelPending.current) return;
    cancelPending.current = true;
    controller.current?.abort();
    const request = new AbortController();
    controller.current = request;
    setCanceling(true);
    setStatus("Đang hủy phiên…");
    try {
      if (saved)
        await api.request("/uploads/" + saved.id, { method: "DELETE", signal: request.signal });
      request.signal.throwIfAborted();
      persist(null);
      setFile(null);
      setRemaining([]);
      setProgress(0);
      setError("");
      setStatus("Đã hủy phiên");
    } catch (error) {
      if (!active.current) return;
      setError(message(error));
      setStatus("Hủy phiên thất bại");
    } finally {
      cancelPending.current = false;
      if (active.current) setCanceling(false);
    }
  }
  if (!project.can_edit || project.deleted_at) return null;
  return (
    <div className="card upload-card">
      {project.can_edit && project.project_type !== "VIDEO" && project.project_type !== "IMAGE" && <RecordingPanel
        onSelect={(recorded, meeting) => {
          if (!choose([recorded])) return false;
          setAutomatic(!!meeting);
          if (meeting) setMinutes(true);
          return true;
        }}
        captionRequest={async (audio, signal) => {
          const body = new FormData();
          body.append("audio", audio, "caption.audio");
          const result = await api.request<{ text: string }>(`/projects/${project.project_id}/live-captions`, { method: "POST", body, signal });
          return result.text;
        }}
        onDiscard={recorded => {
          if (file === recorded && !saved) {
            setFile(null);
            setStatus("");
          }
        }}
        onDirty={onRecordingDirty} onActive={setRecordingActive} savedFile={savedRecording}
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
        disabled={busy || recordingActive || !!pendingMedia}
        onChange={(event) => {
          choose(event.target.files);
          event.target.value = "";
        }}
      />
      <div
        className={"upload-drop " + (drag ? "drag" : "")}
        role="group"
        aria-label="Kéo thả hoặc chọn tệp nguồn"
        aria-disabled={busy || recordingActive || !!pendingMedia}
        onDragOver={(event) => {
          event.preventDefault();
          if (!busy && !recordingActive && !pendingMedia) setDrag(true);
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
          disabled={busy || recordingActive || !!pendingMedia}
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
      <fieldset className="stack upload-options" disabled={busy || recordingActive}>
        <label className="checkbox-label"><input type="checkbox" aria-label="Xử lý sau khi tải lên" checked={automatic} onChange={event => setAutomatic(event.target.checked)} />Xử lý sau khi tải lên</label>
        {automatic && <>
          {image && <p className="provider-note">{ocrTranslationHint(project.language_code)}</p>}
          <label className="checkbox-label"><input type="checkbox" aria-label="Văn bản TXT" checked={transcript} onChange={event => setTranscript(event.target.checked)} />{image ? "Văn bản OCR (TXT)" : "Bản ghi (TXT)"}</label>
          {!image && <>
            {chooseBilling && <label>Hình thức xử lý<select aria-label="Hình thức xử lý" value={billingMode} onChange={event => setBillingMode(event.target.value as "free" | "paid")}>
              <option value="free">Miễn phí</option><option value="paid">Trả phí · xác nhận báo giá trước</option>
            </select></label>}
            <label className="checkbox-label"><input type="checkbox" aria-label="Tự phân biệt người nói" checked={diarization} disabled={!capabilities.data?.diarization} onChange={event => setDiarization(event.target.checked)} />Tự phân biệt người nói</label>
            {diarization && <label>Số người nói (tùy chọn)<input type="number" aria-label="Số người nói" min="1" max="20" step="1" value={speakerCount} onChange={event => setSpeakerCount(event.target.value)} /></label>}
            <label className="checkbox-label"><input type="checkbox" aria-label="Phụ đề (SRT, VTT)" checked={subtitles} onChange={event => setSubtitles(event.target.checked)} />Phụ đề (SRT, VTT)</label>
            <label className="checkbox-label"><input type="checkbox" aria-label="Biên bản cuộc họp" checked={minutes} onChange={event => setMinutes(event.target.checked)} />Biên bản cuộc họp</label>
          </>}
          <p className="muted small-text">Bản ghi có thời gian luôn được lưu. Tùy chọn TXT, SRT và VTT chọn tệp xuất thêm.</p>
          {!image && capabilities.data?.asr_provider === "colab" && <p className="provider-note">Âm thanh có thể được gửi tới Colab đã cấu hình để nhận dạng.</p>}
          {!image && minutes && capabilities.data?.llm && <p className="provider-note">Nội dung bản ghi có thể được gửi đến dịch vụ AI đã cấu hình để tạo biên bản.</p>}
        </>}
      </fieldset>
      {automatic && capabilities.error && <ErrorBox error={capabilities.error} retry={capabilities.reload} />}
      {!busy && checkouts.length > 0 && <div className="stack upload-checkouts"><p>Tệp đã tải lên. Mở báo giá cho từng tệp để xác nhận xử lý.</p>
        {checkouts.map((checkout, index) => <a className="text-link" key={index} href={checkout.url} target="_blank" rel="noreferrer">Xem báo giá: {checkout.name} (mở tab mới)</a>)}
      </div>}
      {lastJob && !busy && <a className="text-link" href={`/projects/${project.project_id}?tab=jobs&media=${encodeURIComponent(lastJob.media_file_id)}`}>Xem lịch sử xử lý</a>}
      {pendingMedia && !busy && <div className="stack">
        <a className="text-link" href={`/projects/${project.project_id}?tab=jobs&media=${encodeURIComponent(pendingMedia.media_file_id)}`}>Kiểm tra lịch sử xử lý trước khi thử lại</a>
        <div className="row-actions"><button className="button secondary small" onClick={retryProcess}>Thử tạo tác vụ</button>
          <button className="button secondary small" onClick={() => { setPendingMedia(null); setError(""); setStatus("Đã giữ tệp nguồn. Bạn có thể xử lý sau hoặc tiếp tục tải các tệp còn lại."); }}>Chỉ giữ tệp đã tải</button>
        </div>
      </div>}
      {pendingMedia && busy && <p role="status">Đang tạo tác vụ…</p>}
      {error && <ErrorBox error={error} />}{" "}
      {!pendingMedia && (busy || progress > 0) && (
        <>
          <div className="progress" role="progressbar" aria-label="Tiến độ tải tệp" aria-valuemin={0} aria-valuemax={100} aria-valuenow={progress}>
            <span style={{ width: progress + "%" }} />
          </div>
          <p className="small-text muted">Đã tải {progress}%</p>
        </>
      )}
      <p className="small-text muted" role="status">{canceling ? "Đang hủy phiên…" : status || (saved ? "Phiên tải đang tạm dừng" : "Chưa chọn tệp")}</p>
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
