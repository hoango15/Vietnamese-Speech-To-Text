import { Suspense, useEffect, useRef, useState } from "react";
import { Link, NavLink, Navigate, Outlet, matchPath, useLocation, useNavigate } from "react-router-dom";
import {
  AudioLines,
  Palette,
  BookOpen,
  ChevronRight,
  FileText,
  FolderClosed,
  FolderHeart,
  HardDrive,
  LayoutDashboard,
  LogOut,
  Menu,
  PanelLeftClose,
  PanelLeftOpen,
  Plus,
  Search,
  Settings,
  ShieldCheck,
  Subtitles,
  X,
  Users,
  Building2,
  Activity,
  ScrollText,
  ArrowUpRight,
  CreditCard,
} from "lucide-react";
import type { List, Notification } from "../../shared/types";
import { Avatar, Loading } from "../../shared/ui/components";
import { useAuth } from "../../features/auth/AuthProvider";
import { Assistant } from "../../features/assistant/Assistant";
import { useResource } from "../../shared/hooks/useResource";
import { canCreateProject } from "../../features/projects/lib/editor";
import { ProjectForm } from "../../features/projects/components/ProjectForm";
import { useNotice } from "../../shared/ui/NoticeProvider";
import { ThemeToggle } from "../../shared/ui/ThemeProvider";
import "./workspace.css";
import { NotificationBell } from "../../features/notifications/NotificationBell";
import { SeasonBanner, SeasonGarland, SeasonContext, useSeason } from "./Season";

const nav = [
  { path: "/", label: "Tổng quan", icon: LayoutDashboard },
  { path: "/projects", label: "Dự án", icon: FolderClosed },
  { path: "/my-projects", label: "Dự án cá nhân", icon: FolderHeart },
  { path: "/search", label: "Tìm kiếm nội dung", icon: Search },
  { path: "/library/minutes", label: "Biên bản cuộc họp", icon: FileText },
  { path: "/library/subtitles", label: "Phụ đề", icon: Subtitles },
  { path: "/files", label: "Kho tệp", icon: HardDrive },
  { path: "/glossaries", label: "Từ điển thuật ngữ", icon: BookOpen },
  { path: "/payments", label: "Thanh toán", icon: CreditCard },
];
const adminNav = [
  { path: "/admin", label: "Tổng quan", icon: LayoutDashboard },
  { path: "/admin/projects", label: "Dự án", icon: FolderClosed },
  { path: "/admin/files", label: "Kho tệp", icon: HardDrive },
  { path: "/admin/jobs", label: "Tác vụ AI", icon: Activity },
  { path: "/admin/glossaries", label: "Từ điển thuật ngữ", icon: BookOpen },
  { path: "/admin/users", label: "Người dùng & phân quyền", icon: Users },
  { path: "/admin/companies", label: "Công ty", icon: Building2 },
  { path: "/admin/resources", label: "Gói và ví Redis", icon: CreditCard },
  { path: "/admin/audit-logs", label: "Nhật ký hoạt động", icon: ScrollText },
  { path: "/admin/system", label: "Hệ thống", icon: Settings },
];

export function WorkspaceLayout() {
  const { user, avatarUrl } = useAuth(),
    [collapsed, setCollapsed] = useState(() => {
      try { return localStorage.getItem("thanh-am:collapsed-nav") === "1"; }
      catch { return false; }
    }),
    [mobile, setMobile] = useState(false),
    [compact, setCompact] = useState(() => window.matchMedia("(max-width: 760px)").matches),
    [creating, setCreating] = useState(false),
    [q, setQ] = useState("");
  const navigate = useNavigate(),
    location = useLocation();
  const appearance = useSeason(Boolean(user));
  const { season } = appearance;
  const adminMode = user?.user_role_code === "ADMIN" && /^\/admin(?:\/|$)/.test(location.pathname);
  const { data: notifications, reload: reloadNotifications } = useResource<List<Notification>>(
    user ? "/notifications?page_size=100" : null,
  );
  const notice = useNotice();
  const [arrival, setArrival] = useState(0);
  const notificationSnapshot = useRef<{ userId: string; seen: Set<string> } | null>(null);
  const userId = user?.user_id;
  useEffect(() => {
    if (!userId) {
      notificationSnapshot.current = null;
      return;
    }
    const timer = window.setInterval(() => { if (!document.hidden) reloadNotifications(); }, 10000);
    window.addEventListener("focus", reloadNotifications);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener("focus", reloadNotifications);
    };
  }, [userId, reloadNotifications]);
  useEffect(() => {
    if (!userId || !notifications) return;
    const snapshot = notificationSnapshot.current;
    const key = (item: Notification) => item.notification_id + ":" + item.created_at;
    const seen = new Set(notifications.items.map(key));
    notificationSnapshot.current = { userId, seen };
    if (snapshot?.userId !== userId) return;
    const incoming = notifications.items.filter(item => !item.is_read && !snapshot.seen.has(key(item)));
    if (incoming.length) {
      setArrival(n => n + 1);
      window.dispatchEvent(new Event("notifications-updated"));
    }
    if (incoming.length === 1) notice(incoming[0].title + (incoming[0].body ? " · " + incoming[0].body : ""), incoming[0].job_status === "FAILED");
    else if (incoming.length > 1) notice(`Bạn có ${incoming.length} thông báo mới.`);
  }, [notifications, notice, userId]);
  const sidebarRef = useRef<HTMLElement>(null), menuRef = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    const media = window.matchMedia("(max-width: 760px)");
    const change = () => { setCompact(media.matches); if (!media.matches) setMobile(false); };
    media.addEventListener("change", change);
    return () => media.removeEventListener("change", change);
  }, []);
  useEffect(() => {
    if (!mobile || !compact) return;
    const overflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    sidebarRef.current?.querySelector<HTMLButtonElement>(".mobile-close")?.focus();
    const keydown = (event: KeyboardEvent) => {
      if (event.key === "Escape") { event.preventDefault(); setMobile(false); }
      if (event.key !== "Tab") return;
      const controls = Array.from(sidebarRef.current?.querySelectorAll<HTMLElement>('a[href], button:not(:disabled)') ?? []);
      const first = controls[0], last = controls.at(-1);
      if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last?.focus(); }
      else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first?.focus(); }
    };
    document.addEventListener("keydown", keydown);
    return () => {
      document.body.style.overflow = overflow;
      document.removeEventListener("keydown", keydown);
      menuRef.current?.focus();
    };
  }, [mobile, compact]);
  if (!user)
    return (
      <Navigate
        to="/login"
        replace
        state={{ from: location.pathname + location.search + location.hash }}
      />
    );
  const rail = collapsed && !compact;
  const toggleLabel = rail ? "Mở rộng menu" : "Thu gọn menu";
  const managementLabel = user.user_role_code === "ADMIN" ? "Quản trị hệ thống" : "Quản trị công ty";
  const current = (adminMode ? adminNav : [
    ...nav,
    { path: "/company", label: "Quản trị công ty" },
    { path: "/profile", label: "Hồ sơ của tôi" },
    { path: "/notifications", label: "Thông báo" },
  ]).find(item => item.path === location.pathname);
  return (
    <div data-season={season} className={"app" + (adminMode ? " admin-app" : "") + (rail ? " nav-collapsed" : "")}>
      <a className="skip-link" href="#main-content">
        Đến nội dung chính
      </a>
      <aside id="workspace-navigation" ref={sidebarRef} className={"sidebar " + (mobile ? "open" : "")}
        inert={compact && !mobile} role={compact && mobile ? "dialog" : undefined}
        aria-modal={compact && mobile ? true : undefined} aria-label="Menu không gian làm việc">
        <Link className="brand" title={rail ? "Thanh Âm" : undefined} to={adminMode ? "/admin" : "/"} onClick={() => setMobile(false)}>
          <span className="brand-icon">
            <AudioLines size={25} />
          </span>
          <span className={rail ? "sr-only" : undefined}>
            Thanh Âm<small>{adminMode ? "TRUNG TÂM QUẢN TRỊ" : "KHÔNG GIAN LÀM VIỆC"}</small>
          </span>
        </Link>
        <button
          type="button"
          className="mobile-close icon-button"
          aria-label="Đóng menu"
          onClick={() => setMobile(false)}
        >
          <X />
        </button>
        {!rail && <SeasonGarland season={season} />}
        {(adminMode ? [{ label: "Quản trị workspace", items: adminNav }] : [
          { label: "Công việc", items: nav.slice(0, 4) },
          { label: "Thư viện", items: nav.slice(4, 8) },
          { label: "Tài nguyên", items: nav.slice(8) },
        ]).map(group => <div className="sidebar-group" key={group.label}>
          <div className="nav-caption">{group.label}</div>
          <nav aria-label={group.label}>{group.items.map((item) => (
            <NavLink
              end={item.path === "/" || item.path === "/admin"}
              key={item.path}
              title={rail ? item.label : undefined}
              to={item.path}
              onClick={() => setMobile(false)}
            >
              <item.icon size={20} />
              <span className={rail ? "sr-only" : undefined}>{item.label}</span>
            </NavLink>
          ))}</nav>
        </div>)}
        {(adminMode || ["ADMIN", "COMPANY_OWNER"].includes(user.user_role_code)) && <>
          <div className="nav-caption settings-caption">QUẢN LÝ</div>
          <nav aria-label="Quản lý">
            {adminMode ? <NavLink to="/" end title={rail ? "Mở workspace" : undefined} onClick={() => setMobile(false)}><ArrowUpRight size={20} /><span className={rail ? "sr-only" : undefined}>Mở workspace</span></NavLink> : (
              <NavLink title={rail ? managementLabel : undefined} to={user.user_role_code === "ADMIN" ? "/admin" : "/company"} onClick={() => setMobile(false)}>
                <ShieldCheck size={20} />
                <span className={rail ? "sr-only" : undefined}>{managementLabel}</span>
              </NavLink>
            )}
          </nav>
        </>}
        <div className="sidebar-bottom">
          <div className="sidebar-user">
            {rail ? <Link to="/profile" title="Hồ sơ của tôi" aria-label="Hồ sơ của tôi">
              <Avatar name={user.full_name} src={avatarUrl} />
            </Link> : <>
              <Avatar name={user.full_name} src={avatarUrl} />
              <Link to="/profile" className="sidebar-profile" onClick={() => setMobile(false)}>
                <strong>{user.full_name}</strong>
                <small>{user.email}</small>
              </Link>
            </>}
            <Link
              aria-label="Đăng xuất"
              title="Đăng xuất"
              className="icon-button"
              to="/logout"
              state={{ from: location.pathname + location.search + location.hash }}
            >
              <LogOut size={18} />
            </Link>
          </div>
        </div>
      </aside>
      {mobile && (
        <button
          type="button"
          className="sidebar-backdrop"
          onClick={() => setMobile(false)}
          aria-label="Đóng menu"
        />
      )}
      <div className="app-main" inert={compact && mobile}>
        <header className="topbar">
          <div className="topbar-left">
            {!compact && <button type="button" className="icon-button nav-toggle"
              aria-label={toggleLabel} title={toggleLabel}
              aria-controls="workspace-navigation" aria-expanded={!rail}
              onClick={() => {
                setCollapsed(!collapsed);
                try { localStorage.setItem("thanh-am:collapsed-nav", collapsed ? "0" : "1"); }
                catch { /* Still usable when browser storage is disabled. */ }
              }}>
              {rail ? <PanelLeftOpen size={20} /> : <PanelLeftClose size={20} />}
            </button>}
            <button
              type="button"
              className="mobile-menu icon-button"
              aria-label="Mở menu"
              ref={menuRef}
              aria-controls="workspace-navigation"
              aria-expanded={mobile}
              onClick={() => setMobile(true)}
            >
              <Menu />
            </button>
            <span className="topbar-label">{adminMode ? "Quản trị" : "Không gian làm việc"}</span>
            <ChevronRight size={14} />
            <span className="topbar-current">{current?.label ?? "Thanh Âm"}</span>
          </div>
          <div className="topbar-right">
            <form
              className="top-search"
              role="search"
              onSubmit={(event) => {
                event.preventDefault();
                navigate("/search" + (q.trim() ? "?q=" + encodeURIComponent(q.trim()) : ""));
              }}
            >
              <Search size={17} />
              <input
                aria-label="Tìm kiếm nội dung bản chép lời"
                placeholder="Tìm nội dung bản chép lời…"
                maxLength={300}
                value={q}
                onChange={(event) => setQ(event.target.value)}
              />
              <kbd>↵</kbd>
            </form>
            {user.user_role_code === "ADMIN" && <Link className="icon-button" to="/admin/system"
              aria-label="Giao diện lễ hội" title="Giao diện lễ hội"><Palette size={19} /></Link>}
            <ThemeToggle />
            <NotificationBell items={notifications?.items ?? []} arrival={arrival} reload={reloadNotifications} />
            <span className="header-divider" />
            {canCreateProject(user.user_role_code) && <button className="button topbar-create" aria-label="Tạo dự án mới" onClick={() => setCreating(true)}><Plus size={17} /><span>Dự án mới</span></button>}
            <Link to="/profile" aria-label="Hồ sơ của tôi">
              <Avatar name={user.full_name} src={avatarUrl} />
            </Link>
          </div>
        </header>
        <SeasonBanner season={season} />
        <main id="main-content" className="content" tabIndex={-1}>
          <Suspense fallback={<Loading />}><SeasonContext.Provider value={appearance}><Outlet context={reloadNotifications} /></SeasonContext.Provider></Suspense>
        </main>
        <footer className="workspace-footer">
          <div className="footer-top">
            <div><strong>Thanh Âm</strong><p>Chuyển âm thanh, video và hình ảnh thành văn bản.</p></div>
            <nav aria-label="Liên kết cuối trang">
              <Link to={adminMode ? "/admin/projects" : "/projects"}>Dự án</Link>
              <Link to={adminMode ? "/admin/files" : "/files"}>Kho tệp</Link>
              <Link to="/library/minutes">Biên bản</Link>
              <Link to="/library/subtitles">Phụ đề</Link>
              <Link to="/profile">Hồ sơ</Link>
            </nav>
          </div>
          <div className="footer-bottom">
            <span>© {new Date().getFullYear()} Thanh Âm</span>
            <span>Quyền xem và chỉnh sửa được quản lý theo từng dự án.</span>
          </div>
        </footer>
        <Assistant key={user.user_id} projectId={matchPath("/projects/:id", location.pathname)?.params.id} />
      </div>
      {creating && <ProjectForm initialScope={location.pathname === "/my-projects" ? "PERSONAL" : undefined} onClose={() => setCreating(false)} onSaved={saved => navigate(`/projects/${saved.project_id}?tab=content`)} />}
    </div>
  );
}
