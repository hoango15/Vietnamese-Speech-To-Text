import { useFilterList } from "../../shared/ui/ListFilters";
import { useEffect, useState } from "react";
import type { Audit, AuditList, Project } from "../../shared/types";
import { ProjectCards } from "../projects/components/ProjectCards";
import { Link } from "react-router-dom";
import { Activity, ArrowRight, AudioLines, Check, CheckCircle2, Clock3, FolderClosed, Trash2 } from "lucide-react";
import { canCreateProject } from "../projects/lib/permissions";
import { useResource } from "../../shared/hooks/useResource";
import { bytes, date, time } from "../../shared/lib/format";
import { Empty, ErrorBox, Loading, PageTitle, Pagination } from "../../shared/ui/components";
import { useAuth } from "../auth/AuthProvider";
import { useAuditDeletion } from "../activity/useAuditDeletion";
import "./dashboard.css";

export function DashboardPage() {
  const { user } = useAuth(),
    { data, error, loading, reload } = useResource<{
      projects: Project[];
      activities: Audit[];
      stats: {
        projects: number;
        ready: number;
        processing: number;
        duration_ms: number;
        storage_bytes: number;
      };
    }>("/dashboard");
  const [activityPage, setActivityPage] = useState(1);
  const activity = useFilterList<AuditList>(`/audit-logs?page=${activityPage}&page_size=7`, [["full_name", "Người thực hiện"], ["action_name", "Thao tác"], ["entity_name", "Tài nguyên"], ["occurred_at", "Ngày hoạt động", "date"]], () => setActivityPage(1));
  const deletion = useAuditDeletion(activity.reload);
  useEffect(() => {
    if (activity.loading || activity.error || !activity.data) return;
    const lastPage = Math.max(1, Math.ceil(activity.data.total / 7));
    if (activityPage > lastPage) setActivityPage(lastPage);
  }, [activity.loading, activity.error, activity.data, activityPage]);
  if (loading) return <Loading />;
  if (error) return <ErrorBox error={error} retry={reload} />;
  if (!data) return null;
  return (
    <>
      <PageTitle
        title="Tổng quan"
        subtitle="Nắm bắt công việc và những cập nhật mới nhất."
      />
      <section className="welcome-banner">
        <div>
          <span className="eyebrow">KHÔNG GIAN CỦA BẠN</span>
          <h2>Xin chào, {user?.full_name.split(" ").at(-1)}!</h2>
          <p>
            Mỗi cuộc trò chuyện đều có giá trị.
            <br />
            Cùng biến những ý tưởng thành nội dung dễ dàng tìm lại.
          </p>
          <Link className="button" to="/projects">
            {canCreateProject(user?.user_role_code ?? "")
              ? "Bắt đầu một dự án"
              : "Khám phá dự án"}
            <ArrowRight size={17} />
          </Link>
        </div>
        <div className="banner-art" aria-hidden="true">
          <div className="art-orbit" />
          <div className="art-document">
            <span />
            <span />
            <span />
            <div>
              {[18, 35, 25, 48, 38, 57, 30, 44, 20].map((h, i) => (
                <i key={i} style={{ height: h }} />
              ))}
            </div>
            <span />
          </div>
          <div className="art-check">
            <Check size={25} />
          </div>
          <AudioLines className="art-audio" size={29} />
        </div>
      </section>
      <div className="stats-grid dashboard-stats">
        {[
          {
            label: "Tổng dự án",
            value: data.stats.projects,
            icon: FolderClosed,
            color: "teal",
            note: "Trong không gian của bạn",
          },
          {
            label: "Đã hoàn thành",
            value: data.stats.ready,
            icon: CheckCircle2,
            color: "green",
            note: "Sẵn sàng để sử dụng",
          },
          {
            label: "Đang xử lý",
            value: data.stats.processing,
            icon: Clock3,
            color: "orange",
            note: "Tiến trình đang hoạt động",
          },
          {
            label: "Thời lượng nội dung",
            value: time(data.stats.duration_ms),
            icon: AudioLines,
            color: "purple",
            note: `Đã lưu ${bytes(data.stats.storage_bytes)}`,
          },
        ].map((stat) => (
          <div className="stat-card" key={stat.label}>
            <div>
              <span>{stat.label}</span>
              <div className="stat-value">{stat.value}</div>
              <small>{stat.note}</small>
            </div>
            <div className={"stat-icon " + stat.color}>
              <stat.icon size={22} />
            </div>
          </div>
        ))}
      </div>
      <div className="dashboard-columns">
        <section>
          <div className="section-heading">
            <div>
              <h2>Dự án gần đây</h2>
              <p>Tiếp tục công việc đang thực hiện</p>
            </div>
            <Link className="text-link" to="/projects">
              Xem tất cả
              <ArrowRight size={15} />
            </Link>
          </div>
          {data.projects.length ? (
            <ProjectCards projects={data.projects} />
          ) : (
            <div className="card">
              <Empty
                title="Chưa có dự án"
                description={
                  canCreateProject(user?.user_role_code ?? "")
                    ? "Tạo dự án đầu tiên và thêm nội dung của bạn."
                    : "Dự án sẽ xuất hiện khi quản lý thêm bạn vào."
                }
              >
                <Link className="button secondary" to="/projects">
                  Đến dự án
                </Link>
              </Empty>
            </div>
          )}
        </section>
        <section className="activity-card card">
          <div className="section-heading">
            <h2>Hoạt động gần đây</h2>
            <Activity size={18} />
          </div>
          <div className="activity-actions">
            <button className="button secondary small" disabled={activity.filtering || deletion.busy || activity.loading || Boolean(activity.error) || !activity.data?.deletable_total}
              onClick={() => deletion.remove()}><Trash2 size={14} />Xóa tất cả</button>
          </div>
          {activity.filters}
          {activity.error ? <ErrorBox error={activity.error} retry={activity.reload} /> : activity.loading ? <Loading /> : activity.data?.items.length ? (
            <ol className="activity-list">
              {activity.data.items.map((entry) => (
                <li className="activity-item" key={entry.audit_log_id}>
                  <span className="activity-dot" />
                  <div>
                    <strong>{entry.full_name || "Hệ thống"}</strong>
                    <p>
                      {entry.action_name} · {entry.entity_name}
                    </p>
                    <small><time dateTime={entry.occurred_at}>{date(entry.occurred_at)}</time></small>
                  </div>
                  {entry.can_delete && <button className="button secondary small" aria-label={`Xóa nhật ký ${entry.audit_log_id}`}
                    disabled={deletion.busy} onClick={() => deletion.remove(entry.audit_log_id)}><Trash2 size={14} /></button>}
                </li>
              ))}
            </ol>
          ) : (
            <p className="muted activity-empty">
              Chưa có hoạt động được ghi nhận.
            </p>
          )}
          {activity.data && !activity.error && <Pagination page={activityPage} total={activity.data.total} pageSize={7} onChange={setActivityPage} />}
        </section>
      </div>
    </>
  );
}
