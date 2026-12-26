import { useEffect, useRef, useState } from "react";
import { Link, useLocation } from "react-router-dom";
import { Bell, Check, CircleCheck, CircleX, Clock3, LoaderCircle, TriangleAlert } from "lucide-react";
import { api } from "../../shared/api/client";
import { date } from "../../shared/lib/format";
import { useNotice } from "../../shared/ui/NoticeProvider";
import "./notifications.css";

const icons = { QUEUED: Clock3, RUNNING: LoaderCircle, SUCCEEDED: CircleCheck, FAILED: TriangleAlert, CANCELED: CircleX };

export interface NotificationPreview {
  notification_id: string;
  title: string;
  created_at: string;
  message?: string;
  body?: string;
  read_at?: string | null;
  is_read?: boolean;
  project_id?: string | null;
  media_file_id?: string | null;
  start_ms?: number | null;
  job_id?: string | null;
  job_status?: keyof typeof icons;
}

const isUnread = (item: NotificationPreview) => item.is_read === undefined ? !item.read_at : !item.is_read;

export function NotificationIcon({ item }: { item: NotificationPreview }) {
  const Icon = item.job_status ? icons[item.job_status] ?? Bell : Bell;
  return <span className="inbox-icon" data-status={item.job_status}><Icon size={18} aria-hidden /></span>;
}

export function notificationPath(item: NotificationPreview) {
  if (!item.project_id) return "/notifications";
  const base = "/projects/" + encodeURIComponent(item.project_id);
  if (item.job_id) return base + "?tab=jobs&jobs_q=" + encodeURIComponent(item.job_id);
  if (item.media_file_id) return base + "?tab=content&media=" + encodeURIComponent(item.media_file_id)
    + (typeof item.start_ms === "number" && Number.isFinite(item.start_ms) && item.start_ms >= 0 ? "&t=" + item.start_ms : "");
  return base;
}

export function NotificationBell({ items, arrival, reload }: {
  items: NotificationPreview[]; arrival: number; reload: () => void;
}) {
  const [open, setOpen] = useState(false);
  const location = useLocation();
  const holder = useRef<HTMLDivElement>(null);
  const button = useRef<HTMLButtonElement>(null);
  const notice = useNotice();
  const unread = items.filter(isUnread);
  const recent = [...unread, ...items.filter(item => !isUnread(item))].slice(0, 5);
  useEffect(() => setOpen(false), [location.key]);
  useEffect(() => {
    if (!open) return;
    function outside(event: Event) {
      if (!holder.current?.contains(event.target as Node)) setOpen(false);
    }
    function escape(event: KeyboardEvent) {
      if (event.key === "Escape") { setOpen(false); button.current?.focus(); }
    }
    document.addEventListener("pointerdown", outside);
    document.addEventListener("focusin", outside);
    document.addEventListener("keydown", escape);
    return () => {
      document.removeEventListener("pointerdown", outside);
      document.removeEventListener("focusin", outside);
      document.removeEventListener("keydown", escape);
    };
  }, [open]);

  async function markRead(item: NotificationPreview) {
    if (!isUnread(item)) return;
    try {
      const serverSchema = Object.hasOwn(item, "read_at") || item.message !== undefined;
      await api.request("/notifications/" + encodeURIComponent(item.notification_id) + (serverSchema ? "/read" : ""),
        { method: "PATCH", ...(serverSchema ? {} : { body: { is_read: true } }) });
      reload();
      window.dispatchEvent(new Event("notifications-updated"));
      window.dispatchEvent(new CustomEvent("notifications:unread-count", { detail: Math.max(0, unread.length - 1) }));
    } catch { notice("Chưa đánh dấu được thông báo. Vui lòng thử lại.", true); }
  }
  return <div className="inbox" ref={holder}>
    <button type="button" ref={button} className={"notification-button icon-button" + (unread.length ? " has-unread" : "")}
      aria-label={"Thông báo" + (unread.length ? ", " + unread.length + " chưa đọc" : "")}
      aria-expanded={open} aria-controls={open ? "inbox-preview" : undefined}
      onClick={() => { if (!open) reload(); setOpen(!open); }}>
      <Bell key={arrival} className={arrival && unread.length ? "inbox-ring" : ""} size={20} />
      {unread.length > 0 && <span className="inbox-count" aria-hidden>{unread.length > 99 ? "99+" : unread.length}</span>}
    </button>
    {open && <section id="inbox-preview" className="inbox-panel" aria-label="Thông báo gần đây">
      <div className="inbox-heading"><strong>Thông báo</strong><small>{unread.length} chưa đọc</small></div>
      <div className="inbox-rows">
        {!recent.length && <p className="muted">Bạn chưa có thông báo.</p>}
        {recent.map(item => <div key={item.notification_id} className="inbox-row" data-unread={isUnread(item)}>
          <Link to={notificationPath(item)} onClick={() => { setOpen(false); void markRead(item); }}>
            <NotificationIcon item={item} />
            <span><strong>{item.title}</strong><span>{item.message ?? item.body}</span><small>{date(item.created_at)}</small></span>
          </Link>
          {isUnread(item) && <button type="button" className="icon-button" title="Đánh dấu đã đọc"
            aria-label={"Đánh dấu đã đọc " + item.title} onClick={() => void markRead(item)}><Check size={16}/></button>}
        </div>)}
      </div>
      <Link className="inbox-all" to="/notifications" onClick={() => setOpen(false)}>Xem tất cả thông báo</Link>
    </section>}
  </div>;
}
