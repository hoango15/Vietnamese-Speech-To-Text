import { useEffect, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { History, Play } from "lucide-react";
import { ocrTranslationHint } from "../ocr/translation";
import type { Capabilities, Glossary, Job, List, Media, Project } from "../../../shared/types";
import { ErrorBox } from "../../../shared/ui/components";
import { useAction } from "../../../shared/hooks/useAction";
import { useResource } from "../../../shared/hooks/useResource";
import { JobCard } from "../jobs/JobCard";
import { PaymentRequiredError, startProcessing } from "../../payments/service";
import { useAuth } from "../../auth/AuthProvider";
import { api } from "../../../shared/api/client";
import { message } from "../../../shared/lib/errors";

function useActiveJobs(projectId: string) {
  const [version, setVersion] = useState(0);
  const [state, setState] = useState({ projectId, data: [] as Job[], loading: true, error: "" });
  useEffect(() => {
    const controller = new AbortController();
    setState(old => ({ projectId, data: old.projectId === projectId ? old.data : [], loading: true, error: "" }));
    Promise.all(["QUEUED", "RUNNING"].map(async status => {
      const jobs: Job[] = [];
      for (let page = 1; !controller.signal.aborted; page++) {
        const result = await api.request<List<Job>>(`/projects/${projectId}/jobs?status=${status}&page=${page}&page_size=20`, { signal: controller.signal });
        jobs.push(...result.items);
        if (!result.items.length || page * 20 >= result.total) break;
      }
      return jobs;
    })).then(pages => {
      if (!controller.signal.aborted) setState({ projectId, data: pages.flat(), loading: false, error: "" });
    }).catch(error => {
      if (!controller.signal.aborted) setState({ projectId, data: [], loading: false, error: message(error) });
    });
    return () => controller.abort();
  }, [projectId, version]);
  const current = state.projectId === projectId ? state : { data: [], loading: true, error: "" };
  return { ...current, reload: () => setVersion(value => value + 1) };
}

export function ProcessPanel({ project, media, onComplete, disabled = false }: {
  project: Project;
  media?: Media;
  onComplete: () => void;
  disabled?: boolean;
}) {
  const [params] = useSearchParams();
  const { user } = useAuth();
  const [adminProvider, setAdminProvider] = useState<"" | "colab" | "deepgram">("");
  const historyParams = new URLSearchParams(params);
  historyParams.set("tab", "jobs");
  if (media) historyParams.set("media", media.media_file_id);
  else historyParams.delete("media");
  const capabilities = useResource<Capabilities>("/system/capabilities"),
    jobs = useActiveJobs(project.project_id),
    glossaries = useResource<List<Glossary>>("/glossaries?page_size=100"),
    [glossary, setGlossary] = useState(""),
    [minutes, setMinutes] = useState(false),
    [subtitles, setSubtitles] = useState(true),
    [billingMode, setBillingMode] = useState<"free" | "paid">("free"),
    [speakerPreference, setDiarization] = useState(true),
    [speakerCount, setSpeakerCount] = useState(""),
    [validation, setValidation] = useState(""),
    [checkoutUrl, setCheckoutUrl] = useState(""),
    [lastJob, setLastJob] = useState<Job | null>(null),
    action = useAction();
  useEffect(() => setCheckoutUrl(""), [media?.media_file_id]);
  const image = media?.media_kind_code === "ORIGINAL_IMAGE",
    video = media?.media_kind_code === "ORIGINAL_VIDEO",
    chooseBilling = !image && capabilities.data?.billing_enabled && user?.user_role_code !== "ADMIN",
    separateSpeakers = !image && speakerPreference && !!capabilities.data?.diarization,
    supported = image ? capabilities.data?.ocr : chooseBilling ? true :
      adminProvider && user?.user_role_code === "ADMIN" ? capabilities.data?.asr_options?.[adminProvider] ?? capabilities.data?.asr :
      capabilities.data?.asr,
    localJob = lastJob?.project_id === project.project_id && lastJob?.media_file_id === media?.media_file_id ? lastJob : null,
    currentJob = localJob && ["QUEUED", "RUNNING"].includes(localJob.job_status_code) ? localJob :
      jobs.data.find(job => job.media_file_id === media?.media_file_id && job.job_id !== localJob?.job_id) ?? localJob,
    active = !!currentJob && ["QUEUED", "RUNNING"].includes(currentJob.job_status_code);
  return (
    <div className="card processing-card">
      <div className="section-heading">
        <h3>Xử lý nội dung</h3>
        <span className="badge">{image ? "OCR" : "ASR"}</span>
      </div>
      {capabilities.error && (
        <ErrorBox error={capabilities.error} retry={capabilities.reload} />
      )}
      {jobs.error && <ErrorBox error={jobs.error} retry={jobs.reload} />}
      <p className="muted small-text">
        {image
          ? ocrTranslationHint(project.language_code)
          : `Nhận dạng giọng nói${capabilities.data ? " · " + capabilities.data.asr_model : ""}. ${capabilities.data?.diarization ? "Có hỗ trợ nhận diện người nói tự động." : capabilities.data ? "Worker chưa sẵn sàng để tự phân biệt người nói." : ""}`}
      </p>
      {!image && capabilities.data?.asr_provider === "colab" && <p className="provider-note">
        Lượt miễn phí có thể gửi âm thanh đến Colab đã cấu hình. Với lượt tính phí, trang báo giá hiển thị dịch vụ và điểm Redis trước khi bạn xác nhận.
      </p>}
      {project.can_edit && !project.deleted_at && (
        <fieldset className="stack" disabled={disabled || action.busy || active}>
          <label>
            Từ điển thuật ngữ
            <select
              value={glossary}
              onChange={(event) => { setGlossary(event.target.value); setCheckoutUrl(""); }}
            >
              <option value="">Không sử dụng</option>
              {glossaries.data?.items.map((item) => (
                <option value={item.glossary_id} key={item.glossary_id}>
                  {item.glossary_name} · {item.company_id ? "Công ty" : "Dùng chung"}
                </option>
              ))}
            </select>
          </label>
          {glossaries.error && (
            <ErrorBox error={glossaries.error} retry={glossaries.reload} />
          )}{" "}
          {!image && (
            <>
            {chooseBilling && <label>Hình thức xử lý
              <select value={billingMode} onChange={event => {
                setBillingMode(event.target.value as typeof billingMode);
                setCheckoutUrl("");
              }}>
                <option value="free">Miễn phí · Colab</option>
                <option value="paid">Trả phí bằng điểm Redis · API nhận dạng</option>
              </select>
            </label>}
            {user?.user_role_code === "ADMIN" && <label>Dịch vụ nhận dạng
              <select value={adminProvider} onChange={event => setAdminProvider(event.target.value as typeof adminProvider)}>
                <option value="">Mặc định của hệ thống</option>
                <option value="colab">Colab</option>
                <option value="deepgram">Deepgram Nova-3</option>
              </select>
              {adminProvider === "deepgram" && <small>Âm thanh sẽ gửi đến Deepgram. Tác vụ không trừ Redis.</small>}
            </label>}
            <label className="checkbox-label">
              <input type="checkbox" aria-label="Tự phân biệt người nói" checked={separateSpeakers}
                disabled={!capabilities.data?.diarization || action.busy}
                onChange={event => { setDiarization(event.target.checked); setValidation(""); setCheckoutUrl(""); }} />
              Tự phân biệt người nói
            </label>
            {separateSpeakers && <>
              <label>Số người nói (tùy chọn)
                <input type="number" aria-label="Số người nói" min="1" max="20" step="1" placeholder="Tự ước lượng"
                  value={speakerCount} disabled={action.busy} onChange={event => { setSpeakerCount(event.target.value); setValidation(""); setCheckoutUrl(""); }} />
              </label>
              <p className="muted small-text">Có thể để trống số người. Hệ thống tự tạo nhãn Người nói 1, Người nói 2… để bạn kiểm tra và đổi tên sau.</p>
            </>}
            <label className="checkbox-label">
              <input
                type="checkbox"
                checked={minutes}
                onChange={(event) => { setMinutes(event.target.checked); setCheckoutUrl(""); }}
              />
              Tạo biên bản sau khi nhận dạng
            </label>
            {video && <label className="checkbox-label">
              <input type="checkbox" checked={subtitles} onChange={event => {
                setSubtitles(event.target.checked);
                setCheckoutUrl("");
              }} />
              Xuất phụ đề (SRT, VTT)
            </label>}
            </>
          )}
          {validation && <ErrorBox error={validation} />}
          {minutes && capabilities.data?.llm && (
            <p className="provider-note">
              Tổ chức đã bật LLM. Nội dung bản ghi có thể được gửi đến nhà cung
              cấp đã cấu hình.
            </p>
          )}
          <button
            className="button full-width"
            disabled={disabled || action.busy || active || jobs.loading || !!jobs.error || !media || !supported}
            onClick={() => {
              if (disabled || action.busy || active || jobs.loading || jobs.error || !media || !supported) return;
              if (!image && !minutes && !separateSpeakers) {
                setValidation("Chọn ít nhất một tùy chọn: phân biệt người nói hoặc tạo biên bản.");
                return;
              }
              if (separateSpeakers && speakerCount.trim() && (!Number.isInteger(Number(speakerCount)) || Number(speakerCount) < 1 || Number(speakerCount) > 20)) {
                setValidation("Số người nói phải là số nguyên từ 1 đến 20.");
                return;
              }
              setValidation("");
              action.run(async () => {
                if (!media) return;
                try {
                  setLastJob(await startProcessing(project.project_id, {
                    media_file_id: media.media_file_id,
                    ...(chooseBilling ? { billing_mode: billingMode } : {}),
                    ...(!image && adminProvider && user?.user_role_code === "ADMIN" ? { admin_asr_provider: adminProvider } : {}),
                    ...(glossary ? { glossary_id: glossary } : {}),
                    is_minutes_requested: minutes && !image,
                    is_diarization_requested: separateSpeakers,
                    ...(video && subtitles ? { requested_exports: ["SRT", "VTT"] } : {}),
                    ...(separateSpeakers && speakerCount.trim() ? { expected_speaker_count: Number(speakerCount) } : {}),
                  }));
                } catch (error) {
                  if (error instanceof PaymentRequiredError) setCheckoutUrl(error.checkoutUrl);
                  throw error;
                }
              }, "Đã đưa yêu cầu vào hàng chờ.");
            }}
          >
            <Play size={16} />
            {action.busy
              ? "Đang tạo yêu cầu…"
              : image
                ? "Nhận dạng văn bản"
                : "Bắt đầu xử lý"}
          </button>
          {checkoutUrl && <p><Link className="button secondary" to={checkoutUrl}>Xem báo giá và xác nhận xử lý</Link></p>}
          {media && supported === false && (
            <p className="small-text danger">
              {adminProvider === "deepgram" ? "Deepgram chưa sẵn sàng trên máy chủ." :
                adminProvider === "colab" ? "Colab chưa sẵn sàng trên máy chủ." : "Máy chủ chưa cấu hình khả năng này."}
            </p>
          )}
        </fieldset>
      )}
      {currentJob && <JobCard job={currentJob} canEdit={project.can_edit && !project.deleted_at && !disabled}
        onChange={updated => { setLastJob(updated); jobs.reload(); }}
        onComplete={updated => { setLastJob(updated); jobs.reload(); onComplete(); }} />}
      <Link
        className="text-link small-text"
        to={`/projects/${project.project_id}?${historyParams}`}
        aria-disabled={disabled || action.busy}
        tabIndex={disabled || action.busy ? -1 : undefined}
        onClick={event => { if (disabled || action.busy) event.preventDefault(); }}
      >
        <History size={15} />
        Xem lịch sử xử lý
      </Link>
    </div>
  );
}
