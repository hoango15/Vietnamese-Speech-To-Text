import { Link, useSearchParams } from "react-router-dom";
import { Bell, Building2, Cpu, KeyRound, ShieldCheck, Users } from "lucide-react";
import { PageTitle, Status, TabList } from "../../shared/ui/components";
import { useAuth } from "../auth/AuthProvider";
import { SettingsPage as AccountSecuritySettings } from "../account/SettingsPage";
import { NotificationsPage } from "../notifications/NotificationsPage";
import { GeneralSettings } from "./components/GeneralSettings";
import { ProcessingSettings } from "./components/ProcessingSettings";
import "./settings.css";

const tabs = [
  { id: "general", label: "Thông tin chung", icon: Building2 },
  { id: "members", label: "Thành viên", icon: Users },
  { id: "notifications", label: "Thông báo", icon: Bell },
  { id: "processing", label: "Xử lý", icon: Cpu },
  { id: "security", label: "Bảo mật", icon: KeyRound },
];

export function WorkspaceSettingsPage() {
  const { user } = useAuth();
  const [params, setParams] = useSearchParams();
  const active = tabs.find(tab => tab.id === params.get("tab"))?.id ?? "general";
  return <>
    <PageTitle title="Cài đặt workspace" subtitle="Quản lý không gian làm việc, thành viên và thông báo.">
      <Link className="button secondary" to="/profile">Hồ sơ cá nhân</Link>
    </PageTitle>
    <TabList className="tabs settings-tabs" label="Cài đặt workspace">
      {tabs.map(tab => <button key={tab.id} role="tab" id={`settings-tab-${tab.id}`} aria-selected={active === tab.id}
        aria-controls="settings-panel" tabIndex={active === tab.id ? 0 : -1} className={active === tab.id ? "active" : ""}
        onClick={() => setParams({ tab: tab.id })}><tab.icon size={16} />{tab.label}</button>)}
    </TabList>
    <div id="settings-panel" role="tabpanel" aria-labelledby={`settings-tab-${active}`} className="settings-panel" key={active}>
      {active === "general" ? <GeneralSettings />
        : active === "notifications" ? <NotificationsPage embedded />
        : active === "processing" ? <ProcessingSettings />
        : active === "security" ? <AccountSecuritySettings />
        : user?.user_role_code === "ADMIN" || user?.user_role_code === "COMPANY_OWNER" ? <section className="card settings-card">
          <h2>{user.user_role_code === "ADMIN" ? "Quản trị workspace" : "Quản trị công ty"}</h2>
          <p className="muted">{user.user_role_code === "ADMIN" ? "Quản lý tài khoản và phân quyền trong workspace." : "Quản lý thành viên và dự án của công ty bạn."}</p>
          <Link className="button secondary" to={user.user_role_code === "ADMIN" ? "/admin/users" : "/company"}>Mở trang quản trị</Link>
        </section>
        : <section className="card settings-card">
          <div className="section-heading"><h2>Quyền thành viên</h2><ShieldCheck size={20} /></div>
          <p className="muted">Quản trị viên quản lý tài khoản và vai trò trong workspace. Quản lý thêm thành viên trong từng dự án.</p>
          <div className="settings-permissions">
            <div><Status code="COMPANY_OWNER" /><p>Quản lý thành viên và dự án của công ty mình.</p></div>
            <div><Status code="MEMBER" /><p>Biên tập và xử lý nội dung trong dự án được cấp quyền chỉnh sửa.</p></div>
            <div><Status code="VIEWER" /><p>Xem nội dung và tải kết quả đã được chia sẻ.</p></div>
          </div>
          <Link className="button secondary" to="/projects">Xem các dự án của bạn</Link>
        </section>}
    </div>
  </>;
}
