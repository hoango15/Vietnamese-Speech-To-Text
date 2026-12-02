// @vitest-environment happy-dom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { afterEach, expect, it, vi } from "vitest";
import { AdminGuard, CompanyGuard } from "./AdminGuard";
import { CompanyProjectsPanel } from "./CompanyProjectsPanel";
import { AuthContext } from "../auth/AuthProvider";
import { NoticeProvider } from "../../shared/ui/NoticeProvider";
import type { Role, User } from "../../shared/types";

(globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;
const roots: ReturnType<typeof createRoot>[] = [];
let requests: { path: string; method: string; body: Record<string, unknown> }[] = [];
let createFails = false;
let projectScope = "TEAM";
const member: User = {
  user_id: "member-1",
  email: "member@company.vn",
  full_name: "Nhân viên",
  user_role_code: "MEMBER",
  is_active: true,
  created_at: "2026-11-04T00:00:00Z",
};

afterEach(async () => {
  for (const root of roots.splice(0)) await act(() => root.unmount());
  document.body.innerHTML = "";
  vi.unstubAllGlobals();
  requests = [];
  createFails = false;
  projectScope = "TEAM";
});

async function mount(role: Role = "ADMIN", path = "/admin/users") {
  vi.stubGlobal("confirm", () => true);
  vi.stubGlobal("fetch", async (url: string, options: RequestInit = {}) => {
    const method = options.method ?? "GET";
    const body = options.body ? JSON.parse(options.body as string) : {};
    requests.push({ path: url, method, body });
    if (url === "/api/organizations/current") return Response.json({ organization_id: "org-1", organization_name: "Công ty Sao Mai" });
    if (url === "/api/system/stats" || url === "/api/management/stats") return Response.json({ users: 21, active_users: 18, projects: 2, storage_bytes: 2048 });
    if (url.startsWith("/api/users?")) return Response.json({ items: [member], total: 21 });
    if (url === "/api/users" && method === "POST") {
      return createFails
        ? Response.json({ detail: "Email đã được đăng ký" }, { status: 409 })
        : Response.json({ ...member, ...body });
    }
    if (url.startsWith("/api/users/") && method === "PATCH") return Response.json({ ...member, ...body });
    if (url.startsWith("/api/projects?")) {
      return Response.json({
        items: [{
          project_id: "p1",
          project_title: "Họp công ty",
          language_code: "vi",
          project_scope: projectScope,
          owner_user_id: "manager-1",
          owner_name: "Quản lý",
          can_manage: true,
          can_invite: true,
          can_edit: true,
          member_count: 3,
          project_status_code: "READY",
          updated_at: "2026-11-04T00:00:00Z",
        }],
        total: 1,
      });
    }
    return Response.json({ items: [], total: 0 });
  });

  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  roots.push(root);
  const user: User = { ...member, user_id: "manager-1", full_name: "Quản lý", user_role_code: role };
  await act(async () => {
    root.render(
      <MemoryRouter initialEntries={[path]}>
        <NoticeProvider>
          <AuthContext.Provider value={{ user, update: () => {}, sessionEnded: false }}>
            <Routes>
              <Route path="/" element={<div data-home="true">Trang chủ</div>} />
              <Route path="/company" element={<CompanyGuard />} />
              <Route path="/admin/*" element={<AdminGuard />} />
            </Routes>
          </AuthContext.Provider>
        </NoticeProvider>
      </MemoryRouter>
    );
  });
  return host;
}

function button(label: string) {
  return [...document.querySelectorAll<HTMLButtonElement>("button")].find(b => b.textContent === label)!;
}

async function change(element: HTMLInputElement | HTMLSelectElement, value: string) {
  await act(() => {
    Object.getOwnPropertyDescriptor(
      element instanceof HTMLInputElement ? HTMLInputElement.prototype : HTMLSelectElement.prototype,
      "value",
    )!.set!.call(element, value);
    element.dispatchEvent(new Event(element instanceof HTMLInputElement ? "input" : "change", { bubbles: true }));
  });
}

it("redirects company owner to company management without requesting admin stats", async () => {
  const host = await mount("COMPANY_OWNER", "/admin");
  expect(host.querySelector("h1")?.textContent).toBe("Quản trị công ty");
  expect(host.textContent).toContain("Tài khoản chưa thuộc công ty");
  expect(requests.some(r => r.path === "/api/system/stats")).toBe(false);
  expect(host.textContent).not.toContain("Nhật ký hoạt động");
});

it("lets admin create an account and keeps values when the API rejects it", async () => {
  await mount();
  await act(() => button("Tạo tài khoản").click());
  const dialog = document.querySelector("dialog")!;
  const role = dialog.querySelector<HTMLSelectElement>('select[name="role"]')!;
  expect([...role.options].map(o => o.value)).toEqual(["MEMBER", "COMPANY_OWNER", "VIEWER", "ADMIN"]);
  await change(dialog.querySelector<HTMLInputElement>('[name="full_name"]')!, "Trần Bình");
  await change(dialog.querySelector<HTMLInputElement>('[name="email"]')!, "binh@company.vn");
  await change(dialog.querySelector<HTMLInputElement>('[name="password"]')!, "TestPassword123");
  createFails = true;
  await act(async () => dialog.querySelector("form")!.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })));
  expect(document.querySelector("dialog")).not.toBeNull();
  expect(dialog.querySelector<HTMLInputElement>('[name="full_name"]')?.value).toBe("Trần Bình");
  expect(document.querySelector('[role="alert"]')?.textContent).toContain("Email đã được đăng ký");
  createFails = false;
  await act(async () => dialog.querySelector("form")!.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })));
  expect(requests.find(r => r.path === "/api/users" && r.method === "POST")?.body).toEqual({
    full_name: "Trần Bình",
    email: "binh@company.vn",
    password: "TestPassword123",
    role: "MEMBER",
  });
  expect(document.querySelector("dialog")).toBeNull();
});

it("filters before pagination and resets page when account filters change", async () => {
  const host = await mount();
  await act(() => button("Sau").click());
  await change(host.querySelector<HTMLSelectElement>('[aria-label="Lọc vai trò"]')!, "VIEWER");
  await change(host.querySelector<HTMLSelectElement>('[aria-label="Lọc trạng thái tài khoản"]')!, "false");
  const last = requests.filter(r => r.path.startsWith("/api/users?")).at(-1)!;
  const query = new URL(last.path, "http://local").searchParams;
  expect(query.get("role")).toBe("VIEWER");
  expect(query.get("active")).toBe("false");
  expect(query.get("page")).toBe("1");
});

it("changes member role and locks an account with explicit server mutations", async () => {
  const host = await mount();
  const select = host.querySelector<HTMLSelectElement>('[aria-label="Vai trò Nhân viên"]')!;
  expect([...select.options].map(o => o.value)).toEqual(["MEMBER", "COMPANY_OWNER", "VIEWER", "ADMIN"]);
  await change(select, "VIEWER");
  await act(async () => button("Khóa").click());
  expect(requests.find(r => r.path === "/api/users/member-1/role")?.body).toEqual({ role: "VIEWER" });
  expect(requests.find(r => r.path === "/api/users/member-1/status")?.body).toEqual({ is_active: false });
});

it("shows all projects with a link to their member management tab for admin", async () => {
  const host = await mount("ADMIN", "/admin/projects");
  const request = requests.find(r => r.path.startsWith("/api/projects?"))!;
  const query = new URL(request.path, "http://local").searchParams;
  expect(query.get("owned")).not.toBe("true");
  const link = [...host.querySelectorAll<HTMLAnchorElement>("a")].find(a => a.textContent?.includes("Họp công ty"));
  expect(link?.getAttribute("href")).toBe("/projects/p1");
});

it.each(["MEMBER", "VIEWER"] as Role[])("keeps %s out of management", async role => {
  const host = await mount(role);
  expect(host.querySelector('[data-home="true"]')).not.toBeNull();
  expect(requests.some(r => r.path.startsWith("/api/users?") || r.path === "/api/management/stats")).toBe(false);
});

it("keeps all admin roles and audit available to an admin", async () => {
  const host = await mount("ADMIN", "/admin/users");
  expect(host.querySelector("h1")?.textContent).toBe("Người dùng & phân quyền");
  expect([...host.querySelector<HTMLSelectElement>('[aria-label="Vai trò Nhân viên"]')!.options].map(o => o.value)).toContain("ADMIN");
  const auditHost = await mount("ADMIN", "/admin/audit-logs");
  expect(auditHost.querySelector("h1")?.textContent).toBe("Nhật ký hoạt động");
});

it("links company projects panel directly to project member management", async () => {
  projectScope = "PERSONAL";
  vi.stubGlobal("fetch", async () => Response.json({
    items: [{
      project_id: "p1",
      project_title: "Họp cá nhân",
      language_code: "vi",
      project_scope: projectScope,
      owner_user_id: "manager-1",
      owner_name: "Quản lý",
      can_manage: true,
      can_invite: true,
      can_edit: true,
      member_count: 1,
      project_status_code: "READY",
      updated_at: "2026-11-04T00:00:00Z",
    }],
    total: 1,
  }));
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  roots.push(root);
  await act(async () => {
    root.render(
      <MemoryRouter>
        <CompanyProjectsPanel owned={false} />
      </MemoryRouter>
    );
  });
  const link = [...host.querySelectorAll<HTMLAnchorElement>("a")].find(a => a.textContent?.includes("Quản lý thành viên"));
  expect(link?.getAttribute("href")).toBe("/projects/p1?tab=members");
});
