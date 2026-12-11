// @vitest-environment happy-dom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { MemoryRouter, Route, Routes, useLocation } from "react-router-dom";
import { afterEach, expect, it, vi } from "vitest";
import { AdminConsole } from "./AdminConsole";
import { AdminGuard, CompanyGuard } from "./AdminGuard";
import { CompanyProjectsPanel } from "./CompanyProjectsPanel";
import { AuthContext } from "../auth/AuthProvider";
import { NoticeProvider } from "../../shared/ui/NoticeProvider";
import type { Role, User } from "../../shared/types";

(globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;
const roots: ReturnType<typeof createRoot>[] = [];
let requests: string[] = [];

const baseUser: User = {
  user_id: "u1",
  email: "owner@example.com",
  full_name: "Chủ công ty",
  user_role_code: "COMPANY_OWNER",
  is_active: true,
  created_at: "2026-11-06T00:00:00Z",
};

afterEach(async () => {
  for (const root of roots.splice(0)) await act(() => root.unmount());
  document.body.innerHTML = "";
  vi.unstubAllGlobals();
  requests = [];
});

function LocationEcho() {
  const loc = useLocation();
  return <div data-location={loc.pathname + loc.search} />;
}

async function mountRoute(role: Role, path: string, companyId: string | null = null) {
  vi.stubGlobal("fetch", async (url: string) => {
    requests.push(url);
    if (url.startsWith("/api/companies?")) {
      return Response.json({
        items: [{ company_id: "c1", company_name: "Công ty Sao Mai" }],
        total: 1,
      });
    }
    if (url.startsWith("/api/users?")) {
      return Response.json({
        items: [{ ...baseUser, user_id: "m1", full_name: "Nhân viên", user_role_code: "MEMBER", company_id: "c1" }],
        total: 1,
      });
    }
    if (url === "/api/organizations/current") {
      return Response.json({ organization_id: "o1", organization_name: "Workspace" });
    }
    if (url.startsWith("/api/projects?")) {
      return Response.json({
        items: [{
          project_id: "p1",
          project_title: "Dự án Sao Mai",
          language_code: "vi",
          project_scope: "TEAM",
          owner_user_id: "u1",
          owner_name: "Chủ công ty",
          can_manage: true,
          can_invite: true,
          can_edit: true,
          member_count: 2,
          project_status_code: "READY",
          updated_at: "2026-11-06T00:00:00Z",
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
  const user: User = { ...baseUser, user_role_code: role, company_id: companyId };
  await act(async () => {
    root.render(
      <MemoryRouter initialEntries={[path]}>
        <NoticeProvider>
          <AuthContext.Provider value={{ user, update: () => {}, sessionEnded: false }}>
            <Routes>
              <Route path="/" element={<LocationEcho />} />
              <Route path="/projects" element={<LocationEcho />} />
              <Route path="/company" element={<CompanyGuard />} />
              <Route path="/admin/*" element={<AdminGuard />} />
              <Route path="/console/*" element={<AdminConsole />} />
            </Routes>
          </AuthContext.Provider>
        </NoticeProvider>
      </MemoryRouter>
    );
  });
  return host;
}

it("shows empty company state for a company owner without an assigned company", async () => {
  const host = await mountRoute("COMPANY_OWNER", "/company", null);
  expect(host.querySelector("h1")?.textContent).toBe("Quản trị công ty");
  expect(host.textContent).toContain("Tài khoản chưa thuộc công ty");
});

it("redirects a company owner with an assigned company to scoped team projects", async () => {
  const host = await mountRoute("COMPANY_OWNER", "/company", "c1");
  expect(host.querySelector("[data-location]")?.getAttribute("data-location")).toBe("/projects?scope=TEAM&company_id=c1");
});

it.each(["ADMIN", "MEMBER", "VIEWER"] as Role[])("denies the owner-only company route to %s", async role => {
  const host = await mountRoute(role, "/company", "c1");
  expect(host.querySelector("[data-location]")?.getAttribute("data-location")).toBe("/");
});

it("lets admin filter users by company on the admin users route", async () => {
  const host = await mountRoute("ADMIN", "/admin/users");
  expect(requests.some(u => u === "/api/companies?page_size=100")).toBe(true);
  const select = host.querySelector<HTMLSelectElement>('select[aria-label="Lọc công ty"]')!;
  expect(select).not.toBeNull();
  await act(() => {
    Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, "value")!.set!.call(select, "c1");
    select.dispatchEvent(new Event("change", { bubbles: true }));
  });
  const lastUsersReq = requests.filter(u => u.startsWith("/api/users?")).at(-1)!;
  expect(new URL(lastUsersReq, "http://local").searchParams.get("company_id")).toBe("c1");
});

it("loads company-scoped projects and links to member management", async () => {
  vi.stubGlobal("fetch", async (url: string) => {
    requests.push(url);
    return Response.json({
      items: [{
        project_id: "p1",
        project_title: "Dự án Sao Mai",
        language_code: "vi",
        project_scope: "TEAM",
        owner_user_id: "u1",
        owner_name: "Chủ công ty",
        can_manage: true,
        can_invite: true,
        can_edit: true,
        member_count: 2,
        project_status_code: "READY",
        updated_at: "2026-11-06T00:00:00Z",
      }],
      total: 1,
    });
  });
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  roots.push(root);
  await act(async () => {
    root.render(
      <MemoryRouter>
        <CompanyProjectsPanel owned={false} companyId="c1" />
      </MemoryRouter>
    );
  });
  const req = requests.find(u => u.startsWith("/api/projects?"))!;
  const params = new URL(req, "http://local").searchParams;
  expect(params.get("scope")).toBe("TEAM");
  expect(params.get("company_id")).toBe("c1");
  const link = [...host.querySelectorAll<HTMLAnchorElement>("a")].find(a => a.textContent?.includes("Quản lý thành viên"));
  expect(link?.getAttribute("href")).toBe("/projects/p1?tab=members");
});
