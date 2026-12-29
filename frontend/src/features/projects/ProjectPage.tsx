import { useCallback, useEffect, useRef, useState } from "react";
import { Link, useParams, useSearchParams } from "react-router-dom";
import { ArrowLeft, Clock3, Settings2, Users } from "lucide-react";
import type { Job, List, Media, Project } from "../../shared/types";
import { date } from "../../shared/lib/format";
import { Empty, ErrorBox, Loading, PageTitle, Status } from "../../shared/ui/components";
import { useResource } from "../../shared/hooks/useResource";
import { useUnsavedChanges } from "../../shared/hooks/useUnsavedChanges";
import { MediaPanel } from "./media/MediaPanel";
import { UploadPanel } from "./media/UploadPanel";
import { JobsPanel } from "./jobs/JobsPanel";
import { MembersPanel } from "./members/MembersPanel";
import { ProjectForm } from "./components/ProjectForm";
import { ProjectOverviewPanel } from "./overview/ProjectOverviewPanel";
import { TranscriptEditor } from "./transcript/TranscriptEditor";
import { OCREditor } from "./ocr/OCREditor";
import { MinutesEditor } from "./minutes/MinutesEditor";
import { ExportsPanel } from "./exports/ExportsPanel";
import "./media/media.css";

export default function ProjectPage() {
  const { id } = useParams();
  const [params, setParams] = useSearchParams();
  const history = params.get("tab") === "jobs";
  const membersTab = params.get("tab") === "members";
  const overview = params.get("tab") === "overview";
  const ocrTab = params.get("tab") === "ocr";
  const minutesTab = params.get("tab") === "minutes";
  const exportsTab = params.get("tab") === "exports";
  const [pendingUploadJob, setPendingUploadJob] = useState<Job | null>(null);
  const uploadStarted = useCallback((job: Job) => setPendingUploadJob(job), []);
  const [pendingMinutes, setPendingMinutes] = useState<string | null>(null);
  const selectMinutes = useCallback((id: string) => setPendingMinutes(id), []);
  const [edit, setEdit] = useState(false);
  const changeTab = (tab: string) => setParams(current => {
    const next = new URLSearchParams(current);
    next.set("tab", tab);
    next.delete("t");
    return next;
  });
  const [sourceBusy, setSourceBusy] = useState(false);
  const [recordingDirty, setRecordingDirty] = useState(false);
  const [editorDirty, setEditorDirty] = useState(false);
  const [editorBusy, setEditorBusy] = useState(false);
  const [resultVersion, setResultVersion] = useState(0);
  const reportDirty = useCallback((dirty: boolean) => setEditorDirty(dirty), []);
  const mediaRef = useRef<HTMLVideoElement | HTMLAudioElement | null>(null);
  useUnsavedChanges(editorDirty, undefined, recordingDirty, sourceBusy || editorBusy);
  useEffect(() => {
    if (!pendingMinutes || editorBusy || editorDirty || sourceBusy) return;
    setParams(previous => {
      const next = new URLSearchParams(previous);
      next.set("minutes", pendingMinutes);
      return next;
    });
    setPendingMinutes(null);
  }, [pendingMinutes, editorBusy, editorDirty, sourceBusy, setParams]);
  useEffect(() => {
    if (!pendingUploadJob) return;
    if (pendingUploadJob.project_id !== id) { setPendingUploadJob(null); return; }
    if (sourceBusy || recordingDirty || editorDirty || editorBusy) return;
    setParams(previous => {
      const next = new URLSearchParams(previous);
      next.set("tab", "jobs"); next.set("media", pendingUploadJob.media_file_id);
      for (const key of ["t", "jobs_q", "jobs_status", "jobs_page"]) next.delete(key);
      return next;
    });
    setPendingUploadJob(null);
  }, [pendingUploadJob, id, sourceBusy, recordingDirty, editorDirty, editorBusy, setParams]);
  const project = useResource<Project>("/projects/" + id);
  const media = useResource<List<Media>>(project.data && !project.data.deleted_at ? `/projects/${id}/media` : null);
  const processingComplete = useCallback(() => {
    project.reload(); media.reload();
    if (!editorDirty && !editorBusy) setResultVersion(version => version + 1);
  }, [project.reload, media.reload, editorDirty, editorBusy]);
  const sources = media.data?.items.filter(item => item.media_kind_code.startsWith("ORIGINAL_")) ?? [];
  const requestedMedia = params.get("media");
  const current = requestedMedia ? sources.find(item => item.media_file_id === requestedMedia)
    : sources.find(item => item.is_current) ?? sources[0];
  const isImage = Boolean(current?.mime_type.startsWith("image/"));
  const transcriptTab = params.get("tab") === "transcript" || (params.get("tab") === "content" && params.has("t") && !isImage);
  const imageContent = !membersTab && !overview && !history && !transcriptTab && !ocrTab && !minutesTab && !exportsTab && isImage;
  const showOCR = ocrTab || imageContent;
  useEffect(() => {
    // Keep source-bound editors attached if processing changes the server's current file.
    if ((showOCR || minutesTab) && current && !requestedMedia && !media.loading && !media.error) setParams(previous => {
      const next = new URLSearchParams(previous);
      next.set("media", current.media_file_id);
      return next;
    }, { replace: true });
  }, [showOCR, minutesTab, current?.media_file_id, requestedMedia, media.loading, media.error, setParams]);
  const seek = (ms: number) => {
    if (mediaRef.current) { mediaRef.current.currentTime = ms / 1000; mediaRef.current.focus(); }
  };
  if (project.loading && !project.data) return <Loading />;
  if (project.error && !project.data) return <ErrorBox error={project.error} retry={project.reload} />;
  const p = project.data;
  if (!p) return null;
  if (!p.deleted_at && !membersTab && !history && !overview && media.data && requestedMedia && !current) {
    const fallback = new URLSearchParams(params);
    fallback.delete("media");
    return <div className="card panel stack">
      <ErrorBox error="Tệp nguồn đã chọn không tồn tại hoặc không thuộc dự án. Hãy chọn lại tệp." />
      <Link className="button secondary" to={`/projects/${p.project_id}?${fallback}`}>Mở nguồn mặc định</Link>
    </div>;
  }
  const editorProject = sourceBusy || media.loading || media.error || project.error ? { ...p, can_edit: false } : p;
  return <>
    <Link className="back-link" to="/projects"><ArrowLeft size={16} />Tất cả dự án</Link>
    {project.error && <ErrorBox error={project.error} retry={project.reload} />}
    <PageTitle title={p.project_title} subtitle={p.deleted_at ? "Dự án đã nằm trong thùng rác." : p.project_description || "Quản lý tệp nguồn của dự án."}>
      <Status code={p.project_status_code} />
      {p.can_manage && !p.deleted_at && <button className="button secondary" disabled={sourceBusy || recordingDirty || editorDirty || editorBusy} onClick={() => setEdit(true)}><Settings2 size={17} />Cài đặt dự án</button>}
    </PageTitle>
    {p.deleted_at ? <div className="card"><Empty title="Dự án đã bị xóa" description="Khôi phục trong thùng rác để tiếp tục làm việc." /></div> : <>
      <div className="project-meta">
        <span><Users size={15} />{p.member_count} thành viên</span>
        <span><Clock3 size={15} />Cập nhật {date(p.updated_at)}</span>
        <span>Người quản lý: {p.owner_name}</span>
      </div>
      <nav className="project-tabs" aria-label="Màn hình dự án">
        <button className="button secondary" aria-pressed={overview} disabled={sourceBusy || recordingDirty || editorBusy} onClick={() => changeTab("overview")}>Tổng quan dự án</button>
        <button className="button secondary" aria-pressed={!membersTab && !history && !overview && !transcriptTab && !ocrTab && !minutesTab && !exportsTab} disabled={sourceBusy || recordingDirty || editorBusy} onClick={() => changeTab("content")}>Tệp nguồn</button>
        <button className="button secondary" aria-pressed={transcriptTab} disabled={sourceBusy || recordingDirty || editorBusy} onClick={() => changeTab("transcript")}>Bản ghi</button>
        <button className="button secondary" aria-pressed={ocrTab} disabled={sourceBusy || recordingDirty || editorBusy} onClick={() => changeTab("ocr")}>OCR</button>
        <button className="button secondary" aria-pressed={minutesTab} disabled={sourceBusy || recordingDirty || editorBusy || !current || isImage} onClick={() => changeTab("minutes")}>Biên bản</button>
        <button className="button secondary" aria-pressed={exportsTab} disabled={sourceBusy || recordingDirty || editorBusy} onClick={() => changeTab("exports")}>Phụ đề & xuất tệp</button>
        <button className="button secondary" aria-pressed={membersTab} disabled={sourceBusy || recordingDirty || editorBusy} onClick={() => changeTab("members")}>Thành viên</button>
        <button className="button secondary" aria-pressed={history} disabled={sourceBusy || recordingDirty || editorBusy} onClick={() => changeTab("jobs")}>Lịch sử xử lý</button>
      </nav>
      {membersTab ? <MembersPanel key={p.project_id} project={project.error ? { ...p, can_manage: false, can_invite: false } : p} onChanged={project.reload} /> : overview ? <ProjectOverviewPanel key={p.project_id} project={p} media={media.data?.items ?? []} /> : history ? <JobsPanel key={p.project_id} project={p} /> : exportsTab ? <ExportsPanel key={`${p.project_id}:${current?.media_file_id ?? "no-source"}:${resultVersion}`} project={editorProject} media={current} /> : <div className="project-media-layout">
        <MediaPanel key={p.project_id} project={p} media={media.data?.items ?? []} loading={media.loading} error={media.error} reload={media.reload} disabled={sourceBusy || recordingDirty || editorDirty || editorBusy} onProcessed={processingComplete} mediaRef={mediaRef} />
        {transcriptTab ? current && !current.mime_type.startsWith("image/") ? <TranscriptEditor key={`${p.project_id}:${current.media_file_id}:${resultVersion}`} project={p} mediaId={current.media_file_id} seek={seek} reportDirty={reportDirty} onCreateSubtitles={current.media_kind_code === "ORIGINAL_VIDEO" ? () => changeTab("exports") : undefined} /> : <div className="card"><Empty title="Chọn tệp âm thanh hoặc video để xem bản ghi" /></div>
          : minutesTab ? current && !isImage ? <MinutesEditor key={`${p.project_id}:${current.media_file_id}:${params.get("minutes") ?? "latest"}:${resultVersion}`} project={editorProject} mediaId={current.media_file_id} minutesId={params.get("minutes") ?? undefined} onSelect={selectMinutes} seek={seek} reportDirty={reportDirty} reportBusy={setEditorBusy} /> : <div className="card"><Empty title="Chọn tệp âm thanh hoặc video để xem biên bản" /></div>
          : ocrTab ? current && isImage ? <OCREditor key={`${p.project_id}:${current.media_file_id}:${resultVersion}`} project={editorProject} mediaId={current.media_file_id} reportDirty={reportDirty} reportBusy={setEditorBusy} /> : <div className="card"><Empty title="Chọn tệp ảnh để xem văn bản OCR" /></div>
          : <div className="stack">
            {imageContent && current && <OCREditor key={`${p.project_id}:${current.media_file_id}:${resultVersion}`} project={editorProject} mediaId={current.media_file_id} reportDirty={reportDirty} reportBusy={setEditorBusy} />}
            {p.can_edit && <UploadPanel key={p.project_id + ":upload"} project={p} onComplete={media.reload} canChangeSource={() => !editorDirty && !editorBusy} onUploading={setSourceBusy} onRecordingDirty={setRecordingDirty} onStarted={uploadStarted} />}
          </div>}
      </div>}
    </>}
    {edit && p.can_manage && !p.deleted_at && <ProjectForm project={p} onClose={() => setEdit(false)} onSaved={project.reload} />}
  </>;
}
