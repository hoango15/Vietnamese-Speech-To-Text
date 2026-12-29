import { useFilters } from "../../../shared/ui/ListFilters";
import { useEffect, useRef, useState } from "react";
import { api } from "../../../shared/api/client";
import { message } from "../../../shared/lib/errors";
import { useAction } from "../../../shared/hooks/useAction";
import { useResource } from "../../../shared/hooks/useResource";
import { useNotice } from "../../../shared/ui/NoticeProvider";
import type { List, Media, Project } from "../../../shared/types";
import { Empty, ErrorBox, Loading } from "../../../shared/ui/components";

interface VoiceProfile {
  voice_profile_id: string;
  display_name: string;
  status: "PENDING" | "READY" | "FAILED";
  enabled: boolean;
  can_retry?: boolean;
  error_message: string | null;
}

const states = { PENDING: "Đang xử lý", READY: "Sẵn sàng", FAILED: "Lỗi mẫu giọng" };

export function VoiceProfilesPanel({ project, mediaId }: { project: Project; mediaId?: string }) {
  const base = `/projects/${project.project_id}/voice-profiles`;
  const view = useFilters([["display_name","Tên hồ sơ"],["enabled","Sử dụng",{true:"Đã bật",false:"Đã tắt"}]]);
  const profiles = useResource<List<VoiceProfile>>(base);
  const media = useResource<List<Media>>(`/projects/${project.project_id}/media`);
  const action = useAction(), notice = useNotice();
  const [validation, setValidation] = useState("");
  const [selectedMedia, setSelectedMedia] = useState(mediaId ?? "");
  const [pollError, setPollError] = useState("");
  const mutation = useRef<AbortController | null>(null);
  const canEdit = project.can_edit && !project.deleted_at;
  const blocked = action.busy || profiles.loading || !!profiles.error || !!pollError;
  const pending = profiles.data?.items.some(item => item.enabled && item.status === "PENDING");
  useEffect(() => {
    setSelectedMedia(mediaId ?? ""); setValidation("");
    return () => mutation.current?.abort();
  }, [base, mediaId, canEdit]);
  useEffect(() => {
    if (!pending || profiles.loading || profiles.error || action.busy) return;
    const controller = new AbortController();
    let refreshing = false;
    const timer = window.setInterval(async () => {
      if (refreshing) return;
      refreshing = true;
      try {
        const result = await api.request<List<VoiceProfile>>(base, { signal: controller.signal });
        if (!controller.signal.aborted) { profiles.setData(result); setPollError(""); }
      } catch (cause) {
        if (!controller.signal.aborted) setPollError(message(cause));
      } finally { refreshing = false; }
    }, 2500);
    return () => { controller.abort(); window.clearInterval(timer); };
  }, [base, pending, profiles.loading, profiles.error, profiles.setData, action.busy]);
  const sources = media.data?.items.filter(item => ["ORIGINAL_AUDIO", "ORIGINAL_VIDEO"].includes(item.media_kind_code)) ?? [];
  const enrollmentBlocked = blocked || media.loading || !!media.error || !sources.some(item => item.media_file_id === selectedMedia);
  function mutate(path: string, method: "POST" | "PATCH", body?: unknown, form?: HTMLFormElement) {
    if (!canEdit || blocked) return;
    void action.run(async () => {
      const request = new AbortController(); mutation.current = request;
      try {
        await api.request(path, { method, body, signal: request.signal });
        if (request.signal.aborted) return;
        form?.reset(); setValidation(""); setPollError(""); profiles.reload();
        notice(method === "POST" && form ? "Đã gửi mẫu giọng để xử lý." : "Đã cập nhật hồ sơ giọng.");
      } catch (cause) {
        if (!request.signal.aborted) throw cause;
      } finally { if (mutation.current === request) mutation.current = null; }
    });
  }
  return <section className="stack" aria-label="Hồ sơ giọng của dự án">
    <h3>Hồ sơ giọng của dự án</h3>
    <p className="muted">Đăng ký đoạn mẫu một người nói dài 5–30 giây. Khi xử lý tệp mới có bật phân biệt người nói, tên phù hợp sẽ được gợi ý tự động.</p>
    {profiles.loading && !profiles.data && <Loading />}
    {profiles.error && <ErrorBox error={profiles.error} retry={profiles.reload} />}
    {pollError && <ErrorBox error={pollError} retry={() => { setPollError(""); profiles.reload(); }} />}
    {validation && <p role="alert">{validation}</p>}
    {profiles.data && !profiles.loading && !profiles.error && !profiles.data.items.length && <Empty title="Chưa có mẫu giọng" description="Chọn đoạn giọng nói từ tệp nguồn để đăng ký hồ sơ đầu tiên." />}
    {(view.filtering || (profiles.data?.items.length ?? 0) > 1) && view.filters}
    {profiles.data?.items.filter(view.matches).map(profile => <div className="speaker-item" key={profile.voice_profile_id}>
      <form className="inline-form" onSubmit={event => {
        event.preventDefault();
        if (!canEdit || blocked) return;
        const name = String(new FormData(event.currentTarget).get("display_name") ?? "").trim();
        if (!name || name.length > 200) { setValidation("Nhập tên hồ sơ từ 1 đến 200 ký tự."); return; }
        mutate(base + "/" + profile.voice_profile_id, "PATCH", { display_name: name });
      }}>
        <label>
          Tên hồ sơ
          <input key={profile.display_name} name="display_name" aria-label={"Tên hồ sơ " + profile.display_name}
            defaultValue={profile.display_name} maxLength={200} required disabled={!canEdit || blocked} />
        </label>
        <span role="status">{profile.enabled ? states[profile.status] : "Đã tắt"}</span>
        {canEdit && <button className="button secondary small" disabled={blocked}>Lưu tên</button>}
      </form>
      {profile.error_message && <p className="muted">{profile.error_message}</p>}
      {canEdit && <div className="row-actions">
        {profile.enabled && (profile.status === "FAILED" || profile.can_retry) && <button type="button" className="button small secondary"
          disabled={blocked} onClick={() => mutate(base + "/" + profile.voice_profile_id + "/retry", "POST")}>Thử lại mẫu giọng</button>}
        <button type="button" className="button small secondary" disabled={blocked} onClick={() =>
          mutate(base + "/" + profile.voice_profile_id, "PATCH", { enabled: !profile.enabled })}>{profile.enabled ? "Tắt hồ sơ" : "Bật hồ sơ"}</button>
      </div>}
    </div>)}
    {canEdit && <form className="stack" onSubmit={event => {
      event.preventDefault();
      if (enrollmentBlocked || !canEdit) return;
      const formElement = event.currentTarget;
      const form = new FormData(formElement);
      const name = String(form.get("display_name") ?? "").trim();
      if (!name || name.length > 200) { setValidation("Nhập tên người nói từ 1 đến 200 ký tự."); return; }
      const startValue = String(form.get("start") ?? "").trim(), endValue = String(form.get("end") ?? "").trim();
      const start = Math.round(Number(startValue) * 1000), end = Math.round(Number(endValue) * 1000);
      if (!startValue || !endValue || !Number.isSafeInteger(start) || !Number.isSafeInteger(end) || start < 0 || end - start < 5000 || end - start > 30000) {
        setValidation("Chọn đoạn mẫu dài 5–30 giây."); return;
      }
      const source = sources.find(item => item.media_file_id === form.get("media"));
      if (!source || !Number.isFinite(source.duration_ms) || source.duration_ms <= 0 || end > source.duration_ms) {
        setValidation("Chọn đoạn mẫu nằm trong tệp nguồn có thời lượng hợp lệ."); return;
      }
      mutate(base, "POST", { display_name: name, media_file_id: source.media_file_id, start_ms: start, end_ms: end }, formElement);
    }}>
      <label>Tên người nói<input name="display_name" required maxLength={200} disabled={enrollmentBlocked} /></label>
      <label>Tệp mẫu
        <select name="media" value={selectedMedia} onChange={event => setSelectedMedia(event.target.value)} required disabled={blocked || media.loading || !!media.error}>
          <option value="">Chọn tệp âm thanh hoặc video…</option>
          {sources.map(source => <option key={source.media_file_id} value={source.media_file_id}>{source.file_name}</option>)}
        </select>
      </label>
      {media.loading && <Loading />}
      {media.error && <ErrorBox error={media.error} retry={media.reload} />}
      <div className="inline-form">
        <label>Bắt đầu (giây)<input name="start" type="number" defaultValue={0} min={0} step={.001} required disabled={enrollmentBlocked} /></label>
        <label>Kết thúc (giây)<input name="end" type="number" defaultValue={10} min={5} step={.001} required disabled={enrollmentBlocked} /></label>
      </div>
      <div className="form-actions"><button className="button" disabled={enrollmentBlocked}>Đăng ký mẫu giọng</button></div>
    </form>}
  </section>;
}
