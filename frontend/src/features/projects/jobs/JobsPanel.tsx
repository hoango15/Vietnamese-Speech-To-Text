import { collectPages, useFilters } from "../../../shared/ui/ListFilters";
import { RefreshCw } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { api } from "../../../shared/api/client";
import { message } from "../../../shared/lib/errors";
import type { Job, List, Project } from "../../../shared/types";
import { Empty, ErrorBox, Loading, Pagination, statusNames } from "../../../shared/ui/components";
import { useResource } from "../../../shared/hooks/useResource";
import { JobCard } from "./JobCard";
import { JobResults } from "./JobResults";

export function JobsPanel({ project }: { project: Project }) {
  const [params, setParams] = useSearchParams();
  const [selected, setSelected] = useState<Job | null>(null);
  useEffect(() => setSelected(null), [project.project_id]);
  const q = params.get("jobs_q") ?? "";
  const status = params.get("jobs_status") ?? "";
  const pageValue = Number(params.get("jobs_page") ?? 1);
  const page = Number.isSafeInteger(pageValue) && pageValue > 0 ? pageValue : 1;
  const query = new URLSearchParams({ q, page: String(page), page_size: "20" });
  if (status) query.set("status", status);
  const view = useFilters([["job_kind","Loại tác vụ"],["asr_model_name","Mô hình"],["created_at","Ngày tạo","date"]], () => filter({ jobs_page: "1" }));
  if (view.filtering) { query.set("page", "1"); query.set("page_size", "100"); }
  const path = `/projects/${project.project_id}/jobs?${query}`;
  const { data: raw, setData, error, loading, reload } = useResource<List<Job>>(path, false, view.filtering ? collectPages<List<Job>> : undefined);
  const filtered = view.filtering && raw ? raw.items.filter(view.matches) : null;
  const data = filtered && raw ? { ...raw, total: filtered.length, items: filtered.slice((page-1)*20, page*20) } : raw;
  const mutationVersion = useRef(0);
  const [backgroundError, setBackgroundError] = useState({ path, message: "" });
  const refreshError = backgroundError.path === path ? backgroundError.message : "";
  const refreshHistory = useRef<(() => void) | null>(null);
  function refresh() {
    mutationVersion.current++;
    if (data && !loading && !error) refreshHistory.current?.();
    else reload();
  }
  useEffect(() => {
    if (loading || error) return;
    let controller: AbortController | undefined;
    setBackgroundError({ path, message: "" });
    async function update(force = false) {
      if (controller && !force) return;
      controller?.abort();
      const request = new AbortController();
      controller = request;
      const version = mutationVersion.current;
      try {
        const updated = view.filtering ? await collectPages<List<Job>>(path, request.signal) : await api.request<List<Job>>(path, { signal: request.signal });
        if (!request.signal.aborted && version === mutationVersion.current) {
          setData(updated); setBackgroundError({ path, message: "" });
        }
      } catch (cause) {
        if (!request.signal.aborted && version === mutationVersion.current) setBackgroundError({ path, message: message(cause) });
      } finally { if (controller === request) controller = undefined; }
    }
    refreshHistory.current = () => { void update(true); };
    const timer = setInterval(() => { void update(); }, 2000);
    return () => { controller?.abort(); clearInterval(timer); refreshHistory.current = null; };
  }, [path, loading, error, setData, view.filtering]);
  useEffect(() => {
    if (!data || loading || error) return;
    const lastPage = Math.max(1, Math.ceil(data.total / 20));
    if (page > lastPage) setParams(current => {
      const next = new URLSearchParams(current); next.set("jobs_page", String(lastPage)); return next;
    }, { replace: true });
  }, [data?.total, page, loading, error, setParams]);
  function filter(values: Record<string, string>) {
    setParams(current => {
      const next = new URLSearchParams(current);
      next.set("jobs_page", "1");
      for (const [key, value] of Object.entries(values)) value ? next.set(key, value) : next.delete(key);
      return next;
    });
  }
  return (
    <div className="card panel jobs-panel">
      <div className="section-heading">
        <div>
          <h2>Lịch sử xử lý</h2>
          <p>Tiến trình cập nhật tự động mỗi 2 giây.</p>
        </div>
        <button
          className="icon-button"
          aria-label="Cập nhật lịch sử"
          onClick={refresh}
        >
          <RefreshCw size={18} />
        </button>
      </div>
      <form className="toolbar" onSubmit={event => {
        event.preventDefault();
        filter({ jobs_q: String(new FormData(event.currentTarget).get("q") ?? "").trim() });
      }}>
        <input key={q} name="q" aria-label="Tìm tác vụ" placeholder="Tên tệp hoặc mã tác vụ" maxLength={200} defaultValue={q} />
        <select aria-label="Trạng thái tác vụ" value={status} onChange={event => filter({ jobs_status: event.target.value })}>
          <option value="">Tất cả trạng thái</option>
          {["QUEUED", "RUNNING", "SUCCEEDED", "FAILED", "CANCELED"].map(code => <option key={code} value={code}>{statusNames[code]}</option>)}
        </select>
        <button className="button secondary small">Tìm kiếm</button>
      </form>
      {view.filters}
      {refreshError && <ErrorBox error={refreshError} retry={refresh} />}
      {error ? (
        <ErrorBox error={error} retry={refresh} />
      ) : loading ? (
        <Loading />
      ) : data?.items.length ? (
        data.items.map((job) => (
          <JobCard job={job} polling={false} canEdit={project.can_edit && !project.deleted_at && !refreshError} key={job.job_id} onChange={refresh} onResults={() => setSelected(job)} />
        ))
      ) : (
        <Empty
          title="Chưa có lần xử lý nào"
          description="Tải tệp nguồn lên, rồi bắt đầu nhận dạng nội dung."
        />
      )}
      {data && !error && <Pagination page={page} total={data.total} onChange={value => filter({ jobs_page: String(value) })} />}
      {selected?.project_id === project.project_id && <JobResults key={selected.job_id} job={selected} onClose={() => setSelected(null)} onSource={ms => {
        if (!Number.isFinite(ms) || ms < 0) return;
        const next = new URLSearchParams(params);
        next.set("tab", "transcript"); next.set("media", selected.media_file_id); next.set("t", String(Math.floor(ms)));
        setSelected(null); setParams(next);
      }} />}
    </div>
  );
}
