import { lazy, useState } from "react";
import {
  createBrowserRouter,
  Link,
  RouterProvider,
} from "react-router-dom";
import { AuthProvider, useAuth } from "../features/auth/AuthProvider";
import { LoginPage } from "../features/auth/LoginPage";
import { ProjectsPage } from "../features/projects/ProjectsPage";
import ProjectPage from "../features/projects/ProjectPage";
import { DashboardPage } from "../features/dashboard/DashboardPage";
import { GlossaryPage } from "../features/glossary/GlossaryPage";
import { SearchPage } from "../features/search/SearchPage";
import { ProfilePage } from "../features/profile/ProfilePage";
import { WorkspaceSettingsPage } from "../features/settings/WorkspaceSettingsPage";
import { NotificationsPage } from "../features/notifications/NotificationsPage";
import { LogoutPage } from "../features/auth/LogoutPage";
import { Loading } from "../shared/ui/components";
import { NoticeProvider } from "../shared/ui/NoticeProvider";
import { ThemeProvider } from "../shared/ui/ThemeProvider";
import { WorkspaceLayout } from "./layouts/WorkspaceLayout";
import { RouteError } from "./RouteError";
import { workspaceSections, type WorkspaceDestination } from "./layouts/navigation";
const PaymentPage = lazy(() => import("../features/payments/PaymentPage").then(module => ({ default: module.PaymentPage })));
const PaymentResultPage = lazy(() => import("../features/payments/PaymentResultPage").then(module => ({ default: module.PaymentResultPage })));
const DemoPaymentPage = lazy(() => import("../features/payments/DemoQr"));
const FilesPage = lazy(() => import("../features/files/FilesPage").then(module => ({ default: module.FilesPage })));
const LibraryPage = lazy(() => import("../features/library/LibraryPage").then(module => ({ default: module.LibraryPage })));
const AdminGuard = lazy(() => import("../features/admin/AdminGuard").then(module => ({ default: module.AdminGuard })));
const CompanyGuard = lazy(() => import("../features/admin/AdminGuard").then(module => ({ default: module.CompanyGuard })));

function WorkspaceSection({ section }: { section: WorkspaceDestination }) {
  const { user } = useAuth();
  const denied = section.roles && (!user || !section.roles.includes(user.user_role_code));
  return (
    <section className="card panel stack">
      <h1>{denied ? "Bạn không có quyền truy cập" : section.label}</h1>
      <p>{denied
        ? "Tài khoản của bạn không có quyền mở mục này."
        : "Màn hình này sẽ được bổ sung trong bản cập nhật tiếp theo."}</p>
      <Link className="button secondary" to="/">Về tổng quan</Link>
    </section>
  );
}

function NotFoundPage() {
  return (
    <section className="card panel stack">
      <h1>Không tìm thấy trang</h1>
      <Link className="button" to="/">Về tổng quan</Link>
    </section>
  );
}

export default function App() {
  const [router] = useState(() =>
    createBrowserRouter([{ errorElement: <RouteError />, children: [
      { path: "/login", element: <LoginPage /> },
      { path: "/logout", element: <LogoutPage /> },
      { path: "/demo-qr/:token", element: <DemoPaymentPage /> },
      {
        element: <WorkspaceLayout />,
        children: [
          { index: true, element: <DashboardPage /> },
          { path: "projects", element: <ProjectsPage /> },
          { path: "projects/:id", element: <ProjectPage /> },
          { path: "my-projects", element: <ProjectsPage personal /> },
          { path: "glossaries", element: <GlossaryPage /> },
          { path: "search", element: <SearchPage /> },
          { path: "profile", element: <ProfilePage /> },
          { path: "settings", element: <WorkspaceSettingsPage /> },
          { path: "notifications", element: <NotificationsPage /> },
          { path: "files", element: <FilesPage /> },
          { path: "library/minutes", element: <LibraryPage kind="minutes" /> },
          { path: "library/subtitles", element: <LibraryPage kind="subtitles" /> },
          { path: "payments", element: <PaymentPage /> },
          { path: "payments/history", element: <PaymentPage /> },
          { path: "payments/:paymentId", element: <PaymentResultPage /> },
          { path: "payment-result", element: <PaymentResultPage /> },
          { path: "admin/*", element: <AdminGuard /> },
          { path: "company", element: <CompanyGuard /> },
          ...workspaceSections.filter((section) => !["/", "/my-projects", "/glossaries", "/search", "/profile", "/settings", "/notifications", "/payments", "/files", "/library/minutes", "/library/subtitles", "/admin", "/company"].includes(section.path)).map((section) => ({
            path: section.path === "/projects" ? "projects/*" : section.path.slice(1),
            element: <WorkspaceSection section={section} />,
          })),
          { path: "*", element: <NotFoundPage /> },
        ],
      },
    ] }]),
  );

  return (
    <ThemeProvider>
      <NoticeProvider>
        <AuthProvider>
          {(ready) => ready ? (
            <RouterProvider router={router} />
          ) : (
            <div className="boot"><Loading /></div>
          )}
        </AuthProvider>
      </NoticeProvider>
    </ThemeProvider>
  );
}
