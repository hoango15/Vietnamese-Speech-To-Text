import { useFilters } from "../../../shared/ui/ListFilters";
import { useEffect, useRef, useState, type RefObject } from "react";
import { useLocation, useSearchParams } from "react-router-dom";
import { ArrowDownToLine, Play, RotateCw, Trash2, UploadCloud } from "lucide-react";
import { api } from "../../../shared/api/client";
import type { Media, Project } from "../../../shared/types";
import { bytes, date, time } from "../../../shared/lib/format";
import { ErrorBox, Loading } from "../../../shared/ui/components";
import { message } from "../../../shared/lib/errors";
import { useAction } from "../../../shared/hooks/useAction";
import { UploadPanel } from "./UploadPanel";
import { ProcessPanel } from "./ProcessPanel";
import { BookmarksPanel } from "../bookmarks/BookmarksPanel";

export function MediaPanel({
  project,
  selectedId,
  onSelect,
  media,
  loading,
  error,
  reload,
  mediaRef,
  seekTarget,
  canChangeSource,
  onUploading,
  onProcessed,
  onStarted,
  onRecordingDirty,
  disabled = false,
}: {
  project: Project;
  selectedId?: string;
  onSelect?: (id: string) => void;
  media: Media[];
  loading: boolean;
  error: string;
  reload: () => void;
  mediaRef: RefObject<HTMLVideoElement | HTMLAudioElement | null>;
  seekTarget?: { mediaId: string; atMs: number; key: string };
  canChangeSource: () => boolean;
  onUploading: (busy: boolean) => void;
  onProcessed: () => void;
  onStarted?: () => void;
  onRecordingDirty?: (dirty: boolean) => void;
  disabled?: boolean;
}) {
  const [, setParams] = useSearchParams();
  const location = useLocation(), deleteVersion = useRef(0);
  const view = useFilters([["file_name","Tên tệp"],["file_size_bytes","Dung lượng (MiB)",1048576],["created_at","Ngày tạo","date"]]);
  const [selected, setSelected] = useState(""),
    [source, setSource] = useState<{ id: string; url: string } | null>(null),
    [blobLoading, setBlobLoading] = useState(false),
    [blobError, setBlobError] = useState(""),
    [attempt, setAttempt] = useState(0),
    [rotation, setRotation] = useState(0),
    action = useAction();
  const current =
    media.find((item) => item.media_file_id === (selectedId ?? selected)) ??
    media.find(
      (item) => item.is_current && item.media_kind_code.startsWith("ORIGINAL_"),
    );
  const url = source?.id === current?.media_file_id ? source?.url : "";
  const targetCurrent = media.some(item => item.media_file_id === seekTarget?.mediaId
    && item.media_kind_code.startsWith("ORIGINAL_"));
  useEffect(() => () => { deleteVersion.current++; }, [location.key, current?.media_file_id]);
  useEffect(() => {
    if (seekTarget && targetCurrent) setSelected(seekTarget.mediaId);
  }, [seekTarget?.key, seekTarget?.mediaId, targetCurrent]);
  useEffect(() => {
    setSource(null);
    setBlobError("");
    setRotation(0);
    if (!current) return;
    const controller = new AbortController();
    let objectUrl = "";
    let renewal: ReturnType<typeof setTimeout> | undefined;
    setBlobLoading(true);
    const load = async () => {
      try {
        let url: string;
        if (current.mime_type.startsWith("image/")) {
          const blob = await api.blob(`/media/${current.media_file_id}/download`, { signal: controller.signal });
          if (controller.signal.aborted) return;
          url = objectUrl = URL.createObjectURL(blob);
        } else {
          const playback = await api.request<{ url: string; expires_in: number }>(`/media/${current.media_file_id}/playback`, { method: "POST", signal: controller.signal });
          if (controller.signal.aborted) return;
          const expected = `/api/media/${encodeURIComponent(current.media_file_id)}/stream`;
          if (playback.url !== expected) throw new Error("Đường dẫn phát media không hợp lệ.");
          url = playback.url;
          renewal = setTimeout(load, Math.max(1000, (playback.expires_in || 300) * 800));
        }
        setSource({ id: current.media_file_id, url });
      } catch (error) {
        if (!controller.signal.aborted) setBlobError(message(error));
      } finally {
        if (!controller.signal.aborted) setBlobLoading(false);
      }
    };
    void load();
    return () => {
      controller.abort();
      if (renewal) clearTimeout(renewal);
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [current?.media_file_id, attempt]);
  useEffect(() => {
    const element = mediaRef.current;
    if (!element || !url || !seekTarget || !targetCurrent || current?.media_file_id !== seekTarget.mediaId) return;
    const seek = () => {
      const seconds = seekTarget.atMs / 1000;
      element.currentTime = Number.isFinite(element.duration) ? Math.min(seconds, Math.max(0, element.duration)) : seconds;
      element.focus();
    };
    if (element.readyState >= 1) seek();
    element.addEventListener("loadedmetadata", seek);
    return () => element.removeEventListener("loadedmetadata", seek);
  }, [url, loading, blobLoading, current?.media_file_id, seekTarget?.key, seekTarget?.mediaId, seekTarget?.atMs, targetCurrent, mediaRef]);
  return (
    <>
      <div className="card media-card" id="source-player">
        <div className="section-heading">
          <h2>Nội dung nguồn</h2>
          <span className="badge">{project.language_code.toUpperCase()}</span>
        </div>
        {seekTarget && !loading && !error && !targetCurrent && <ErrorBox error="Nguồn của kết quả tìm kiếm không còn hiện hành. Hãy tìm kiếm lại để mở nội dung mới nhất." />}
        {loading ? (
          <Loading />
        ) : error ? (
          <ErrorBox error={error} retry={reload} />
        ) : !media.length ? (
          <div className="source-empty">
            <UploadCloud size={32} />
            <p>Thêm tệp để bắt đầu</p>
            <small>Video, âm thanh hoặc hình ảnh</small>
          </div>
        ) : (
          <>
            {media.length > 1 && view.filters}
      <select
              className="media-select"
              aria-label="Chọn tệp xem trước"
              disabled={disabled || action.busy}
              value={current?.media_file_id ?? ""}
              onChange={(event) => {
                if (onSelect) onSelect(event.target.value);
                else if (canChangeSource()) setSelected(event.target.value);
              }}
            >
              {media.filter(item => item.media_kind_code.startsWith("ORIGINAL_") && (item === current || view.matches(item))).map((item) => (
                <option value={item.media_file_id} key={item.media_file_id}>
                  {item.is_current ? "● " : ""}
                  {item.file_name}
                </option>
              ))}
            </select>
            {blobLoading ? (
              <Loading />
            ) : blobError ? (
              <ErrorBox error={blobError} retry={() => setAttempt(value => value + 1)} />
            ) : url && current ? (
              <div className="media-preview">
                {current.mime_type.startsWith("image/") ? (
                  <>
                    <img
                      style={{ transform: `rotate(${rotation}deg)` }}
                      src={url}
                      alt={current.file_name}
                    />
                    <button
                      className="button secondary small"
                      onClick={() => setRotation((n) => (n + 90) % 360)}
                    >
                      <RotateCw size={15} />
                      Xoay ảnh
                    </button>
                  </>
                ) : current.mime_type.startsWith("video/") ? (
                  <video
                    ref={(element) => {
                      mediaRef.current = element;
                    }}
                    controls
                    src={url}
                    preload="metadata"
                    aria-label="Video nguồn"
                    onError={() => setBlobError("Không phát được video. Hãy thử lại hoặc tải tệp xuống.")}
                  />
                ) : (
                  <div className="audio-player">
                    <div className="audio-art">
                      <Play size={28} />
                    </div>
                    <audio
                      ref={(element) => {
                        mediaRef.current = element;
                      }}
                      controls
                      src={url}
                      preload="metadata"
                      aria-label="Âm thanh nguồn"
                      onError={() => setBlobError("Không phát được âm thanh. Hãy thử lại hoặc tải tệp xuống.")}
                    />
                  </div>
                )}
              </div>
            ) : null}
            {current && (
              <>
                <div className="media-info">
                  <strong>{current.file_name}</strong>
                  <small>
                    {bytes(current.file_size_bytes)}
                    {!current.mime_type.startsWith("image/") && " · " + (current.duration_ms > 0
                      ? time(current.duration_ms)
                      : "Chưa có thời lượng")}{" "}
                    · {date(current.created_at)}
                  </small>
                </div>
                <div className="row-actions">
                  <button
                    className="button secondary small"
                    disabled={action.busy}
                    onClick={() =>
                      action.run(() =>
                        api.download(
                          `/media/${current.media_file_id}/download`,
                          current.file_name,
                        ),
                      )
                    }
                  >
                    <ArrowDownToLine size={15} />
                    Tải xuống
                  </button>
                  {project.can_manage && (
                    <button
                      className="icon-button danger"
                      aria-label="Xóa tệp nguồn"
                      disabled={disabled || action.busy}
                      onClick={() => {
                        if (!canChangeSource()) {
                          alert(
                            "Hãy lưu hoặc bỏ các chỉnh sửa nội dung trước khi xóa nguồn.",
                          );
                          return;
                        }
                        if (
                          confirm(
                            "Chuyển tệp này vào thùng rác của Kho tệp?",
                          )
                        )
                          action.run(async () => {
                            const version = deleteVersion.current;
                            await api.request(
                              `/media/${current.media_file_id}`,
                              { method: "DELETE" },
                            );
                            if (version === deleteVersion.current) {
                              setSelected("");
                              setParams(previous => {
                                const next = new URLSearchParams(previous);
                                if (next.get("media") === current.media_file_id) next.delete("media");
                                return next;
                              });
                            }
                            reload();
                          }, "Đã chuyển tệp vào thùng rác.");
                      }}
                    >
                      <Trash2 size={16} />
                    </button>
                  )}
                </div>
              </>
            )}
          </>
        )}
      </div>
      {current && current.media_kind_code.startsWith("ORIGINAL_") && !current.mime_type.startsWith("image/") && (
        <BookmarksPanel key={current.media_file_id} media={current} mediaRef={mediaRef} ready={!!url && !blobLoading && !blobError && !loading} />
      )}
      {project.can_edit && (
        <UploadPanel
          project={project}
          hasSource={media.some(
            (item) =>
              item.is_current && item.media_kind_code.startsWith("ORIGINAL_"),
          )}
          onComplete={reload}
          canChangeSource={canChangeSource}
          onUploading={onUploading}
          onStarted={onStarted}
          onRecordingDirty={onRecordingDirty}
        />
      )}
      <ProcessPanel
        project={project}
        disabled={disabled || action.busy}
        onComplete={onProcessed}
        media={current}
      />
    </>
  );
}
