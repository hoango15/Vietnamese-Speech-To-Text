import { lazy, Suspense, useState } from "react";
import {
  createBrowserRouter,
  createRoutesFromElements,
  Link,
  Navigate,
  Route,
  RouterProvider,
  useSearchParams,
} from "react-router-dom";
import { AudioLines } from "lucide-react";
import { AuthProvider } from "../features/auth/AuthProvider";
import { Loading } from "../shared/ui/components";
import { NoticeProvider } from "../shared/ui/NoticeProvider";
import { ThemeProvider } from "../shared/ui/ThemeProvider";
import { WorkspaceLayout } from "./layouts/WorkspaceLayout";
import { RouteError } from "./RouteError";
const DemoPaymentPage = lazy(() => import("../features/payments/DemoQr"));

const DashboardPage = lazy(() => import("../features/dashboard/DashboardPage").then(module => ({ default: module.DashboardPage })));
const FilesPage = lazy(() => import("../features/files/FilesPage").then(module => ({ default: module.FilesPage })));
const GlossaryPage = lazy(() => import("../features/glossary/GlossaryPage").then(module => ({ default: module.GlossaryPage })));
const LibraryPage = lazy(() => import("../features/library/LibraryPage").then(module => ({ default: module.LibraryPage })));
const NotificationsPage = lazy(() => import("../features/notifications/NotificationsPage").then(module => ({ default: module.NotificationsPage })));
const ProjectsPage = lazy(() => import("../features/projects/ProjectsPage").then(module => ({ default: module.ProjectsPage })));
const ProjectPage = lazy(() => import("../features/projects/ProjectPage"));
const LoginPage = lazy(() => import("../features/auth/LoginPage").then(module => ({ default: module.LoginPage })));
const LogoutPage = lazy(() => import("../features/auth/LogoutPage").then(module => ({ default: module.LogoutPage })));
const AdminGuard = lazy(() => import("../features/admin/AdminGuard").then(module => ({ default: module.AdminGuard })));
const CompanyGuard = lazy(() => import("../features/admin/AdminGuard").then(module => ({ default: module.CompanyGuard })));
const ProfilePage = lazy(() => import("../features/profile/ProfilePage").then(module => ({ default: module.ProfilePage })));
const SearchPage = lazy(() => import("../features/search/SearchPage").then(module => ({ default: module.SearchPage })));
const PaymentPage = lazy(() => import("../features/payments/PaymentPage").then(module => ({ default: module.PaymentPage })));
const PaymentResultPage = lazy(() => import("../features/payments/PaymentResultPage").then(module => ({ default: module.PaymentResultPage })));

function RedirectWorkspaceSettings() {
  const [params] = useSearchParams();
  return <Navigate replace to={params.get("tab") === "notifications" ? "/notifications" : "/"} />;
}

export default function App() {
  const [router] = useState(() =>
    createBrowserRouter(
      createRoutesFromElements(
        <Route errorElement={<RouteError />}>
          <Route path="/login" element={<LoginPage />} />
          <Route path="/demo-qr/:token" element={<DemoPaymentPage />} />
          <Route path="/logout" element={<LogoutPage />} />
          <Route element={<WorkspaceLayout />}>
            <Route index element={<DashboardPage />} />
            <Route path="projects" element={<ProjectsPage />} />
            <Route path="my-projects" element={<ProjectsPage personal />} />
            <Route path="projects/:id" element={<ProjectPage />} />
            <Route path="search" element={<SearchPage />} />
            <Route path="library/minutes" element={<LibraryPage key="minutes" kind="minutes" />} />
            <Route path="library/subtitles" element={<LibraryPage key="subtitles" kind="subtitles" />} />
            <Route path="files" element={<FilesPage />} />
            <Route path="glossaries" element={<GlossaryPage />} />
            <Route path="admin/*" element={<AdminGuard />} />
            <Route path="company" element={<CompanyGuard />} />
            <Route path="settings" element={<RedirectWorkspaceSettings />} />
            <Route path="profile" element={<ProfilePage />} />
            <Route path="notifications" element={<NotificationsPage />} />
            <Route path="payments" element={<PaymentPage />} />
            <Route path="payments/history" element={<PaymentPage />} />
            <Route path="payments/:paymentId" element={<PaymentResultPage />} />
            <Route path="payment-result" element={<PaymentResultPage />} />
            <Route
              path="*"
              element={
                <div className="empty">
                  <h1>Không tìm thấy trang</h1>
                  <Link to="/" className="button">
                    Về tổng quan
                  </Link>
                </div>
              }
            />
          </Route>
        </Route>,
      ),
    ),
  );
  return (
    <ThemeProvider>
      <NoticeProvider>
        <AuthProvider>
          {(ready) =>
            ready ? (
              <Suspense fallback={<div className="boot"><Loading /></div>}>
                <RouterProvider router={router} />
              </Suspense>
            ) : (
              <div className="boot">
                <AudioLines size={40} />
                <Loading />
              </div>
            )
          }
        </AuthProvider>
      </NoticeProvider>
    </ThemeProvider>
  );
}
