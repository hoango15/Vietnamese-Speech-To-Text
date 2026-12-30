import { useFilters } from "../../../shared/ui/ListFilters";
import { useEffect, useState } from "react";
import { api } from "../../../shared/api/client";
import { useAction } from "../../../shared/hooks/useAction";
import { useResource } from "../../../shared/hooks/useResource";
import type { List, Media, Project } from "../../../shared/types";
import { ErrorBox } from "../../../shared/ui/components";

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
  const action = useAction();
  const [validation, setValidation] = useState("");
  const [selectedMedia, setSelectedMedia] = useState(mediaId ?? "");
  const pending = profiles.data?.items.some(item => item.enabled && item.status === "PENDING");
  useEffect(() => {
    if (!pending) return;
    const timer = window.setInterval(profiles.reload, 2500);
    return () => window.clearInterval(timer);
  }, [pending, profiles.reload]);
  const sources = media.data?.items.filter(item => ["ORIGINAL_AUDIO", "ORIGINAL_VIDEO"].includes(item.media_kind_code)) ?? [];
  return <section className="stack">
    <h3>Hồ sơ giọng của dự án</h3>
    <p className="muted">Đăng ký đoạn mẫu một người nói dài 5–30 giây. Khi xử lý tệp mới có bật phân biệt người nói, tên phù hợp sẽ được gợi ý tự động.</p>
    {(view.filtering || (profiles.data?.items.length ?? 0) > 1) && view.filters}
      {profiles.error && <ErrorBox error={profiles.error} retry={profiles.reload} />}
    {profiles.data?.items.filter(view.matches).map(profile => <div className="speaker-item" key={profile.voice_profile_id}>
      <form className="inline-form" onSubmit={event => {
        event.preventDefault();
        const form = new FormData(event.currentTarget);
        void action.run(async () => {
          await api.request(base + "/" + profile.voice_profile_id, { method: "PATCH", body: { display_name: form.get("display_name") } });
          profiles.reload();
        }, "Đã lưu tên hồ sơ.");
      }}>
        <label>
          Tên hồ sơ
          <input key={profile.display_name} name="display_name" aria-label={"Tên hồ sơ " + profile.display_name}
            defaultValue={profile.display_name} maxLength={200} required disabled={!project.can_edit || action.busy} />
        </label>
        <span role="status">{profile.enabled ? states[profile.status] : "Đã tắt"}</span>
        {project.can_edit && <button className="button secondary small" disabled={action.busy}>Lưu tên</button>}
      </form>
      {profile.error_message && <p className="muted">{profile.error_message}</p>}
      {project.can_edit && <div className="row-actions">
        {profile.enabled && (profile.status === "FAILED" || profile.can_retry) && <button type="button" className="button small secondary"
          disabled={action.busy} onClick={() => void action.run(async () => {
            await api.request(base + "/" + profile.voice_profile_id + "/retry", { method: "POST" });
            profiles.reload();
          })}>Thử lại mẫu giọng</button>}
        <button type="button" className="button small secondary" disabled={action.busy} onClick={() => void action.run(async () => {
          await api.request(base + "/" + profile.voice_profile_id, { method: "PATCH", body: { enabled: !profile.enabled } });
          profiles.reload();
        })}>{profile.enabled ? "Tắt hồ sơ" : "Bật hồ sơ"}</button>
      </div>}
    </div>)}
    {project.can_edit && <form className="stack" onSubmit={event => {
      event.preventDefault();
      const formElement = event.currentTarget;
      const form = new FormData(formElement);
      const start = Math.round(Number(form.get("start")) * 1000);
      const end = Math.round(Number(form.get("end")) * 1000);
      if (end - start < 5000 || end - start > 30000) {
        setValidation("Chọn đoạn mẫu dài 5–30 giây.");
        return;
      }
      setValidation("");
      void action.run(async () => {
        await api.request(base, { method: "POST", body: {
          display_name: form.get("display_name"), media_file_id: form.get("media"),
          start_ms: start, end_ms: end,
        } });
        formElement.reset();
        profiles.reload();
      }, "Đã gửi mẫu giọng để xử lý.");
    }}>
      <label>Tên người nói<input name="display_name" required maxLength={200} disabled={action.busy} /></label>
      <label>Tệp mẫu
        <select name="media" value={selectedMedia} onChange={event => setSelectedMedia(event.target.value)} required disabled={action.busy}>
          <option value="">Chọn tệp âm thanh hoặc video…</option>
          {sources.map(source => <option key={source.media_file_id} value={source.media_file_id}>{source.file_name}</option>)}
        </select>
      </label>
      {media.error && <ErrorBox error={media.error} retry={media.reload} />}
      <div className="inline-form">
        <label>Bắt đầu (giây)<input name="start" type="number" defaultValue={0} min={0} step={.001} required disabled={action.busy} /></label>
        <label>Kết thúc (giây)<input name="end" type="number" defaultValue={10} min={5} step={.001} required disabled={action.busy} /></label>
      </div>
      {validation && <p role="alert">{validation}</p>}
      <div className="form-actions"><button className="button" disabled={action.busy || !sources.length}>Đăng ký mẫu giọng</button></div>
    </form>}
  </section>;
}
