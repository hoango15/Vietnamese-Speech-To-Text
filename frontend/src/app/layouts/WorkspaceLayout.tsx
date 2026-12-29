import { Suspense, useEffect, useRef, useState } from "react";
import { Link, Navigate, NavLink, Outlet, matchPath, useLocation, useNavigate } from "react-router-dom";
import { Activity, AudioLines, Bell, BookOpen, Building2, ChevronRight, CreditCard, FolderClosed, HardDrive, LogOut, Menu, Palette, PanelLeftClose, PanelLeftOpen, Plus, ScrollText, Search, Settings, Users, X } from "lucide-react";
import { useAuth } from "../../features/auth/AuthProvider";
import { Avatar, Loading } from "../../shared/ui/components";
import { ThemeToggle } from "../../shared/ui/ThemeProvider";
import { Assistant } from "../../features/assistant/Assistant";
import { canCreateProject } from "../../features/projects/lib/permissions";
import { ProjectForm } from "../../features/projects/components/ProjectForm";
import { managementNavigation, workspaceNavigation, workspaceSections } from "./navigation";
import { SeasonBanner, SeasonContext, SeasonGarland, useSeason } from "./Season";
import "./workspace.css";

const adminNavigation: typeof managementNavigation = [
  { path: "/admin/users", label: "Người dùng & phân quyền", icon: Users, roles: ["ADMIN"] },
  { path: "/admin/projects", label: "Dự án", icon: FolderClosed, roles: ["ADMIN"] },
  { path: "/admin/companies", label: "Công ty", icon: Building2, roles: ["ADMIN"] },
  { path: "/admin/resources", label: "Gói và ví Redis", icon: CreditCard, roles: ["ADMIN"] },
  { path: "/admin/files", label: "Kho tệp", icon: HardDrive, roles: ["ADMIN"] },
  { path: "/admin/jobs", label: "Tác vụ AI", icon: Activity, roles: ["ADMIN"] },
  { path: "/admin/glossaries", label: "Từ điển thuật ngữ", icon: BookOpen, roles: ["ADMIN"] },
  { path: "/admin/audit-logs", label: "Nhật ký hoạt động", icon: ScrollText, roles: ["ADMIN"] },
  { path: "/admin/system", label: "Hệ thống", icon: Settings, roles: ["ADMIN"] },
];

export function WorkspaceLayout() {
  const { user, avatarUrl } = useAuth();
  const season = useSeason(Boolean(user));
  const [collapsed, setCollapsed] = useState(() => {
    try { return localStorage.getItem("thanh-am:collapsed-nav") === "1"; }
    catch { return false; }
  });
  const [mobile, setMobile] = useState(false);
  const [compact, setCompact] = useState(() => window.matchMedia("(max-width: 760px)").matches);
  const [creating, setCreating] = useState(false);
  const [q, setQ] = useState("");
  const [unreadNotifications, setUnreadNotifications] = useState(0);
  const navigate = useNavigate();
  const location = useLocation();
  const sidebarRef = useRef<HTMLElement>(null);
  const menuRef = useRef<HTMLButtonElement>(null);
  const searchRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    setUnreadNotifications(Math.max(0, user?.unread_notification_count ?? 0));
  }, [user?.unread_notification_count]);

  useEffect(() => {
    const updateCount = (event: Event) => {
      const count = (event as CustomEvent<number>).detail;
      if (typeof count === "number" && Number.isFinite(count)) setUnreadNotifications(Math.max(0, count));
    };
    window.addEventListener("notifications:unread-count", updateCount);
    return () => window.removeEventListener("notifications:unread-count", updateCount);
  }, []);

  useEffect(() => {
    const shortcut = (event: KeyboardEvent) => {
      if (!(event.ctrlKey || event.metaKey) || event.key.toLowerCase() !== "k") return;
      event.preventDefault();
      searchRef.current?.focus();
      searchRef.current?.select();
    };
    document.addEventListener("keydown", shortcut);
    return () => document.removeEventListener("keydown", shortcut);
  }, []);

  useEffect(() => {
    const media = window.matchMedia("(max-width: 760px)");
    const change = () => {
      setCompact(media.matches);
      if (!media.matches) setMobile(false);
    };
    media.addEventListener("change", change);
    return () => media.removeEventListener("change", change);
  }, []);

  useEffect(() => {
    if (!mobile || !compact) return;
    const overflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    sidebarRef.current?.querySelector<HTMLButtonElement>(".mobile-close")?.focus();
    const keydown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        setMobile(false);
      }
      if (event.key !== "Tab") return;
      const controls = Array.from(
        sidebarRef.current?.querySelectorAll<HTMLElement>('a[href], button:not(:disabled)') ?? [],
      );
      const first = controls[0];
      const last = controls.at(-1);
      if (event.shiftKey && document.activeElement === first) {
        event.preventDefault();
        last?.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first?.focus();
      }
    };
    document.addEventListener("keydown", keydown);
    return () => {
      document.body.style.overflow = overflow;
      document.removeEventListener("keydown", keydown);
      menuRef.current?.focus();
    };
  }, [mobile, compact]);

  if (!user) {
    return <Navigate to="/login" replace state={{ from: location.pathname + location.search + location.hash }} />;
  }

  const current = workspaceSections.find((section) => section.path === location.pathname);
  const adminMode = user.user_role_code === "ADMIN" && /^\/admin(?:\/|$)/.test(location.pathname);
  const rail = collapsed && !compact;
  const toggleLabel = rail ? "Mở rộng menu" : "Thu gọn menu";

  return (
    <SeasonContext.Provider value={season}>
    <div className={"app" + (rail ? " nav-collapsed" : "")} data-season={season.season}>
      <a className="skip-link" href="#main-content">Đến nội dung chính</a>
      <aside
        id="workspace-navigation"
        ref={sidebarRef}
        className={"sidebar " + (mobile ? "open" : "")}
        inert={compact && !mobile}
        role={compact && mobile ? "dialog" : undefined}
        aria-modal={compact && mobile ? true : undefined}
        aria-label="Menu không gian làm việc"
      >
        <Link className="brand" title={rail ? "Thanh Âm" : undefined} to="/" onClick={() => setMobile(false)}>
          <span className="brand-icon"><AudioLines size={25} /></span>
          <span className={rail ? "sr-only" : undefined}>Thanh Âm<small>KHÔNG GIAN LÀM VIỆC</small></span>
        </Link>
        {!rail && <SeasonGarland season={season.season} />}
        <button type="button" className="mobile-close icon-button" aria-label="Đóng menu" onClick={() => setMobile(false)}>
          <X />
        </button>
        <div className="nav-caption">KHÔNG GIAN LÀM VIỆC</div>
        <nav aria-label="Điều hướng chính">
          {workspaceNavigation.filter((item) => !item.roles || item.roles.includes(user.user_role_code)).map((item) => (
            <NavLink end={item.path === "/"} key={item.path} title={rail ? item.label : undefined} to={item.path} onClick={() => setMobile(false)}>
              <item.icon size={20} /><span className={rail ? "sr-only" : undefined}>{item.label}</span>
            </NavLink>
          ))}
        </nav>
        <div className="nav-caption settings-caption">QUẢN LÝ</div>
        <nav aria-label="Cài đặt">
          {[...managementNavigation, ...(adminMode ? adminNavigation : [])].filter((item) => !item.roles || item.roles.includes(user.user_role_code)).map((item) => (
            <NavLink key={item.path} title={rail ? item.label : undefined} to={item.path} onClick={() => setMobile(false)}>
              <item.icon size={20} /><span className={rail ? "sr-only" : undefined}>{item.label}</span>
            </NavLink>
          ))}
        </nav>
        <div className="sidebar-bottom">
          <div className="sidebar-user">
            {rail ? <Link to="/profile" title="Hồ sơ của tôi" aria-label="Hồ sơ của tôi">
              <Avatar name={user.full_name} src={avatarUrl} />
            </Link> : <>
              <Avatar name={user.full_name} src={avatarUrl} />
              <Link to="/profile" className="sidebar-profile" onClick={() => setMobile(false)}>
                <strong>{user.full_name}</strong><small>{user.email}</small>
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
        <button type="button" className="sidebar-backdrop" onClick={() => setMobile(false)} aria-label="Đóng menu" />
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
            <span className="topbar-label">Không gian làm việc</span>
            <ChevronRight size={14} />
            <span className="topbar-current">{current?.label ?? "Thanh Âm"}</span>
          </div>
          <div className="topbar-right">
            <form className="top-search" role="search" onSubmit={(event) => {
              event.preventDefault();
              navigate("/search" + (q.trim() ? "?q=" + encodeURIComponent(q.trim()) : ""));
            }}>
              <Search size={17} />
              <input
                aria-label="Tìm kiếm nội dung bản chép lời"
                aria-keyshortcuts="Control+K Meta+K"
                ref={searchRef}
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
            <Link className="notification-button icon-button" to="/notifications" aria-label="Thông báo">
              <Bell size={20} />
              {unreadNotifications > 0 && <span className="notification-count-badge" aria-label={`${unreadNotifications} thông báo chưa đọc`}>{unreadNotifications > 99 ? "99+" : unreadNotifications}</span>}
            </Link>
            <span className="header-divider" />
            {canCreateProject(user.user_role_code) && <button type="button" className="button topbar-create" aria-label="Tạo dự án mới" onClick={() => setCreating(true)}><Plus size={17} /><span>Dự án mới</span></button>}
            <Link to="/profile" aria-label="Hồ sơ của tôi"><Avatar name={user.full_name} src={avatarUrl} /></Link>
          </div>
        </header>
        <SeasonBanner season={season.season} />
        <main id="main-content" className="content" tabIndex={-1}>
          <Suspense fallback={<Loading />}><Outlet /></Suspense>
        </main>
        <footer className="footer">
          <span>Thanh Âm · Không gian làm việc của bạn</span>
          <span>Nội dung được bảo vệ theo quyền truy cập</span>
        </footer>
      </div>
      <Assistant key={user.user_id} projectId={matchPath("/projects/:id", location.pathname)?.params.id} />
      {creating && <ProjectForm initialScope={location.pathname === "/my-projects" ? "PERSONAL" : undefined} onClose={() => setCreating(false)} onSaved={saved => { setCreating(false); navigate(`/projects/${saved.project_id}?tab=content`); }} />}
    </div>
    </SeasonContext.Provider>
  );
}
