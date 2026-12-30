import { useFilterList } from "../../shared/ui/ListFilters";
import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import {
  Activity,
  ArrowRight,
  AudioLines,
  CheckCircle2,
  Clock3,
  FolderClosed,
  LibraryBig,
  Trash2,
} from "lucide-react";
import { canCreateProject } from "../projects/lib/editor";
import type { Audit, AuditList, Project } from "../../shared/types";
import { bytes, date, time } from "../../shared/lib/format";
import { Empty, ErrorBox, Loading, PageTitle, Pagination } from "../../shared/ui/components";
import { useAuth } from "../auth/AuthProvider";
import { useResource } from "../../shared/hooks/useResource";
import { ProjectCards } from "../projects/components/ProjectCards";
import { useAuditDeletion } from "../activity/useAuditDeletion";
import { WalletOverview } from "../payments/WalletOverview";
import { DepthWave } from "../../shared/ui/DepthWave";
import "../../shared/ui/page-depth.css";
import "./dashboard.css";

export function DashboardPage() {
  const { user } = useAuth(),
    { data, error, loading, reload } = useResource<{
      stats: {
        projects: number;
        ready: number;
        processing: number;
        duration_ms: number;
        storage_bytes: number;
      };
      projects: Project[];
      activities: Audit[];
    }>("/dashboard");
  const [activityPage, setActivityPage] = useState(1);
  const activity = useFilterList<AuditList>(`/audit-logs?page=${activityPage}&page_size=7`, [["full_name","Người thực hiện"],["action_name","Thao tác"],["entity_name","Tài nguyên"],["occurred_at","Ngày hoạt động","date"]], () => setActivityPage(1));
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
    <div className="page-depth depth-dashboard" data-role={user?.user_role_code}>
      <PageTitle title="Tổng quan" subtitle="Dự án, tài nguyên và hoạt động của bạn." />
      <div className="dashboard-hero-grid">
        <section className="dashboard-hero">
          <div className="dashboard-hero-content">
            <h2>Xin chào, {user?.full_name.trim().split(/\s+/).at(-1) || "bạn"}!</h2>
            <p>Tiếp tục dự án, xem bản ghi và theo dõi tiến độ xử lý.</p>
            <div className="dashboard-hero-actions">
              <Link className="button" to="/projects">Mở dự án <ArrowRight size={17} /></Link>
              <Link className="dashboard-library-link" to="/library/minutes"><LibraryBig size={17} /> Biên bản</Link>
            </div>
          </div>
          <DepthWave />
        </section>
        <WalletOverview />
      </div>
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
            <button className="button secondary small" disabled={activity.filtering || deletion.busy || activity.loading || !activity.data?.deletable_total}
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
    </div>
  );
}
