import { useCallback, useEffect, useRef, useState } from "react";
import { Link, useOutletContext, useParams, useSearchParams } from "react-router-dom";
import { ArrowLeft, Clock3, Settings2, Users } from "lucide-react";
import { ProjectForm } from "./components/ProjectForm";
import type { List, Media, Project } from "../../shared/types";
import { date } from "../../shared/lib/format";
import { Empty, ErrorBox, Loading, PageTitle, Status, TabList } from "../../shared/ui/components";
import { useResource } from "../../shared/hooks/useResource";
import { MediaPanel } from "./media/MediaPanel";
import { OCREditor } from "./ocr/OCREditor";
import { TranscriptEditor } from "./transcript/TranscriptEditor";
import { MinutesEditor } from "./minutes/MinutesEditor";
import { ExportsPanel } from "./exports/ExportsPanel";
import { MembersPanel } from "./members/MembersPanel";
import { JobsPanel } from "./jobs/JobsPanel";
import { ProjectOverviewPanel } from "./overview/ProjectOverviewPanel";

export default function ProjectPage() {
  const refreshNotifications = useOutletContext<(() => void) | undefined>();
  const { id } = useParams(),
    [params, setParams] = useSearchParams(),
    tab = ["overview", "content", "minutes", "exports", "members", "jobs"].includes(params.get("tab") ?? "")
      ? params.get("tab")! : "content",
    [edit, setEdit] = useState(false),
    project = useResource<Project>("/projects/" + id),
    media = useResource<List<Media>>(`/projects/${id}/media`),
    mediaRef = useRef<HTMLVideoElement | HTMLAudioElement | null>(null),
    dirtyRef = useRef(false),
    [editorDirty, setEditorDirty] = useState(false),
    [sourceBusy, setSourceBusy] = useState(false),
    [recordingDirty, setRecordingDirty] = useState(false),
    [resultVersion, setResultVersion] = useState(0);
  const [defaultSource, setDefaultSource] = useState<{ projectId: string | undefined; media: Media | undefined } | null>(null);
  const reportDirty = useCallback((dirty: boolean) => {
    dirtyRef.current = dirty;
    setEditorDirty(dirty);
  }, []);
  const canChangeSource = useCallback(() => !dirtyRef.current, []);
  const processingComplete = useCallback(() => {
    project.reload();
    media.reload();
    refreshNotifications?.();
    if (!dirtyRef.current) setResultVersion((version) => version + 1);
  }, [project.reload, media.reload, refreshNotifications]);
  const seek = (ms: number) => {
    if (tab !== "content") {
      setParams({ tab: "content", at: String(ms), ...(current ? {media: current.media_file_id} : {}) });
      return;
    }
    if (mediaRef.current) {
      mediaRef.current.currentTime = ms / 1000;
      mediaRef.current.focus();
    }
  };
  const sources = media.data?.items.filter(item => item.media_kind_code.startsWith("ORIGINAL_")) ?? [];
  const requestedMedia = params.get("media");
  const current = requestedMedia ? sources.find(item => item.media_file_id === requestedMedia)
    : defaultSource && defaultSource.projectId === id ? defaultSource.media : sources.find(item => item.is_current);
  useEffect(() => {
    if (media.data && !dirtyRef.current) setDefaultSource({ projectId: id,
      media: media.data.items.find(item => item.media_kind_code.startsWith("ORIGINAL_") && item.is_current) });
  }, [id, media.data]);
  const changeTab = (next: string) => {
    if (sourceBusy) return;
    setParams({tab: next, ...(params.get("media") ? {media: params.get("media")!} : {})});
  };
  const changeSource = (mediaId: string) => {
    if (sourceBusy || dirtyRef.current || recordingDirty) {
      alert("H\u00e3y l\u01b0u ho\u1eb7c b\u1ecf b\u1ea3n nh\u00e1p tr\u01b0\u1edbc khi \u0111\u1ed5i t\u1ec7p.");
      return;
    }
    setParams({tab, media: mediaId});
  };
  const requestedAt = params.get("at");
  const atMs = requestedAt?.trim() ? Number(requestedAt) : NaN;
  const seekTarget = Number.isFinite(atMs) ? {
    mediaId: params.get("media") ?? current?.media_file_id ?? "",
    atMs: Math.max(0, atMs),
    key: params.toString(),
  } : undefined;
  if (project.loading && !project.data) return <Loading />;
  if (project.error && !project.data)
    return <ErrorBox error={project.error} retry={project.reload} />;
  const p = project.data;
  if (!p) return null;
  if (p.deleted_at)
    return (
      <>
        <Link className="back-link" to="/projects">
          <ArrowLeft size={16} />
          Dự án
        </Link>
        <PageTitle
          title={p.project_title}
          subtitle="Dự án đã nằm trong thùng rác."
        />
        <div className="card">
          <Empty
            title="Dự án đã bị xóa"
            description="Khôi phục trong thùng rác để tiếp tục làm việc."
          />
        </div>
      </>
    );
  if (media.loading && !media.data) return <Loading />;
  if (media.error && (!media.data || requestedMedia)) return <ErrorBox error={media.error} retry={media.reload} />;
  if (requestedMedia && !current) return <div className="card panel">
    <ErrorBox error="Tệp nguồn đã chọn không tồn tại hoặc không thuộc dự án. Hãy chọn lại tệp." />
    <Link className="button secondary" to={`/projects/${p.project_id}?tab=${tab}`}>Mở nguồn mặc định</Link>
  </div>;
  const isImage = current?.media_kind_code === "ORIGINAL_IMAGE";
  const sourceKey = `${current?.media_file_id ?? params.get("media") ?? "no-source"}:${resultVersion}`;
  const editorProject = sourceBusy ? { ...p, can_edit: false } : p;
  return (
    <>
      <Link className="back-link" to="/projects">
        <ArrowLeft size={16} />
        Tất cả dự án
      </Link>
      <PageTitle
        title={p.project_title}
        subtitle={
          p.project_description ||
          "Không gian nội dung, kết quả và cộng tác của dự án."
        }
      >
        <Status code={p.project_status_code} />
        {p.can_manage && (
          <button className="button secondary" disabled={sourceBusy || recordingDirty || editorDirty} onClick={() => setEdit(true)}>
            <Settings2 size={17} />
            Cài đặt dự án
          </button>
        )}
      </PageTitle>
      <div className="project-meta">
        <span>
          <Users size={15} />
          {p.member_count} thành viên
        </span>
        <span>
          <Clock3 size={15} />
          Cập nhật {date(p.updated_at)}
        </span>
        <span>Chủ dự án: {p.owner_name}</span>
        {p.is_project_manager && <span className="badge">Bạn quản lý dự án này</span>}
      </div>
      {tab !== "content" && sources.length > 1 && (
        <select
          className="media-select"
          aria-label={"Ch\u1ecdn t\u1ec7p ngu\u1ed3n"}
          value={current?.media_file_id ?? ""}
          disabled={sourceBusy}
          onChange={event => changeSource(event.target.value)}
        >
          {sources.map(item => (
            <option key={item.media_file_id} value={item.media_file_id}>{item.file_name}</option>
          ))}
        </select>
      )}
      <TabList label="Nội dung dự án">
        {[
          { id: "overview", label: "Tổng quan dự án" },
          {
            id: "content",
            label: isImage ? "Văn bản OCR" : "Bản ghi nội dung",
          },
          { id: "minutes", label: "Biên bản & công việc" },
          { id: "exports", label: "Phụ đề & xuất tệp" },
          { id: "members", label: "Thành viên" },
          { id: "jobs", label: "Lịch sử xử lý" },
        ].map((item) => (
          <button
            role="tab"
            id={`project-tab-${item.id}`}
            aria-controls="project-panel"
            tabIndex={tab === item.id ? 0 : -1}
            aria-selected={tab === item.id}
            className={tab === item.id ? "active" : ""}
            key={item.id}
            disabled={sourceBusy}
            onClick={() => changeTab(item.id)}
          >
            {item.label}
          </button>
        ))}
      </TabList>
      <div id="project-panel" role="tabpanel" aria-labelledby={`project-tab-${tab}`}>
        {tab === "overview" ? (
          media.error ? <ErrorBox error={media.error} retry={media.reload} />
            : media.loading && !media.data ? <Loading />
            : <ProjectOverviewPanel project={p} media={media.data?.items ?? []} />
        ) : tab === "content" ? (
          <div className="project-workspace">
            <aside className="media-column">
              <MediaPanel
                key={p.project_id}
                project={p}
                selectedId={current?.media_file_id}
                onSelect={changeSource}
                media={media.data?.items ?? []}
                loading={media.loading}
                error={media.error}
                reload={media.reload}
                disabled={sourceBusy || recordingDirty}
                mediaRef={mediaRef}
                seekTarget={seekTarget}
                canChangeSource={canChangeSource}
                onUploading={setSourceBusy}
                onRecordingDirty={setRecordingDirty}
                onProcessed={processingComplete}
                onStarted={() => setParams({ tab: "jobs", ...(params.get("media") ? {media: params.get("media")!} : {}) })}
              />
            </aside>
            <section className="editor-column">
              {isImage ? (
                <OCREditor
                  mediaId={current?.media_file_id ?? params.get("media") ?? undefined}
                  key={sourceKey}
                  project={editorProject}
                  reportDirty={reportDirty}
                  navigationDirty={recordingDirty}
                  navigationLocked={sourceBusy}
                />
              ) : (
                <TranscriptEditor
                  mediaId={current?.media_file_id ?? params.get("media") ?? undefined}
                  key={sourceKey}
                  project={editorProject}
                  reportDirty={reportDirty}
                  navigationDirty={recordingDirty}
                  navigationLocked={sourceBusy}
                  seek={seek}
                  onCreateSubtitles={current?.media_kind_code === "ORIGINAL_VIDEO" ? () => changeTab("exports") : undefined}
                />
              )}
            </section>
          </div>
        ) : tab === "minutes" ? (
          <MinutesEditor
            mediaId={current?.media_file_id ?? params.get("media") ?? undefined}
            minutesId={params.get("minutes") ?? undefined}
            onSelect={minutesId => setParams({tab: "minutes", ...(current ? {media: current.media_file_id} : {}), minutes: minutesId})}
            key={`${sourceKey}:${params.get("minutes") ?? "latest"}`}
            project={editorProject}
            seek={seek}
            reportDirty={reportDirty}
          />
        ) : tab === "exports" ? (
          <ExportsPanel
            key={sourceKey}
            project={editorProject}
            media={current}
          />
        ) : tab === "members" ? (
          <MembersPanel project={p} />
        ) : tab === "jobs" ? (
          <JobsPanel project={p} />
        ) : (
          <Empty title="Không tìm thấy mục" />
        )}
      </div>
      {edit && p.can_manage && (
        <ProjectForm
          project={p}
          onClose={() => setEdit(false)}
          onSaved={project.reload}
        />
      )}
    </>
  );
}
