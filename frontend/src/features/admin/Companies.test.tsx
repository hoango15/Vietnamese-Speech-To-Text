// @vitest-environment happy-dom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, expect, it, vi } from "vitest";
import App from "../../app/App";
import { waitForPage } from "../../test/waitForPage";

(globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;
const roots: ReturnType<typeof createRoot>[] = [];
let requests: { path: string; method: string; body: Record<string, unknown> }[] = [];
let addFails = false;
const company = { company_id: "c1", company_name: "Công ty Sao Mai", owner_user_id: "owner", owner_name: "Chủ công ty", owner_email: "owner@example.com", member_count: 1, project_count: 0, created_at: "2026-11-06T00:00:00Z" };
afterEach(async () => {
  for (const root of roots.splice(0)) await act(() => root.unmount());
  document.body.innerHTML = ""; vi.unstubAllGlobals(); requests = []; addFails = false;
});
async function mount(role: string, hasCompany = true, path = "/admin", ownsCompany = hasCompany) {
  let blocked = false, created = ownsCompany, memberPresent = true;
  const user = { user_id: "owner", email: "owner@example.com", full_name: "Chủ công ty", user_role_code: role, is_active: true, created_at: company.created_at, company_id: hasCompany ? "c1" : null, company_name: hasCompany ? company.company_name : null, company_projects_enabled: true };
  vi.stubGlobal("confirm", () => true);
  vi.stubGlobal("fetch", async (path: string, options: RequestInit) => {
    const method = options.method ?? "GET", body = options.body ? JSON.parse(String(options.body)) : {};
    requests.push({ path, method, body });
    if (path === "/api/auth/refresh") return Response.json({ access_token: "token", user });
    if (path === "/api/auth/me") return Response.json({ ...user, company_id: created ? "c1" : null });
    if (path === "/api/companies" && method === "POST") { created = true; return Response.json(company, { status: 201 }); }
    if (path === "/api/companies/c1/owner" && method === "PATCH") {
      created = false;
      return Response.json({ ...company, owner_user_id: body.owner_user_id });
    }
    if (path.startsWith("/api/companies?") || path === "/api/companies") return Response.json({ items: created ? [company] : [], total: created ? 1 : 0 });
    if (path === "/api/companies/c1/members/m1/projects?page=1") return Response.json({ items: [{ project_id: "p1", project_title: "Phim mùa hè", project_status_code: "READY" }], total: 1 });
    if (path === "/api/companies/c1/members/m1" && method === "PATCH") blocked = !body.company_projects_enabled;
    if (path === "/api/companies/c1/members/m1" && method === "DELETE") { memberPresent = false; return Response.json({ ok: true }); }
    if (path === "/api/companies/c1/members" && method === "POST" && addFails) return Response.json({ detail: "Thành viên đã thuộc công ty khác" }, { status: 409 });
    if (path.startsWith("/api/companies/c1/members")) return Response.json({ items: memberPresent ? [{ ...user, user_id: "m1", full_name: "Thành viên công ty", email: "member@example.com", user_role_code: "MEMBER", company_projects_enabled: !blocked }] : [], total: memberPresent ? 1 : 0 });
    if (path.startsWith("/api/users?")) return Response.json({ items: [{ ...user, company_id: null, user_role_code: path.includes("role=COMPANY_OWNER") ? "COMPANY_OWNER" : "MEMBER" }], total: 1 });
    if (path === "/api/dashboard") return Response.json({ stats: {}, projects: [], activities: [] });
    return Response.json({ items: [], total: 0 });
  });
  window.history.replaceState(null, "", path);
  const host = document.createElement("div"); document.body.append(host);
  const root = createRoot(host); roots.push(root); await act(async () => root.render(<App />));
  await waitForPage(host);
  return host;
}
const button = (text: string) => [...document.querySelectorAll<HTMLButtonElement>("button")].find(b => b.textContent?.trim() === text)!;
async function change(element: HTMLInputElement | HTMLSelectElement, value: string) {
  await act(() => {
    const proto = element instanceof HTMLInputElement ? HTMLInputElement.prototype : HTMLSelectElement.prototype;
    Object.getOwnPropertyDescriptor(proto, "value")!.set!.call(element, value);
    element.dispatchEvent(new Event(element instanceof HTMLInputElement ? "input" : "change", { bubbles: true }));
  });
}
it("explains missing ownership without offering another company to an existing member", async () => {
  const host = await mount("COMPANY_OWNER", true, "/company", false);
  expect(host.textContent).toContain("Chưa được giao quản lý công ty");
  expect(host.textContent).toContain("Liên hệ quản trị viên");
  expect(button("Tạo công ty")).toBeUndefined();
  expect(host.querySelector('aside a[href="/my-projects"]')).not.toBeNull();
  expect(host.querySelector('aside a[href="/"]')).not.toBeNull();
});
it("lets a company owner create their first company and refresh membership", async () => {
  const host = await mount("COMPANY_OWNER", false);
  expect(host.querySelector("h1")?.textContent).toBe("Quản trị công ty");
  await act(() => button("Tạo công ty").click());
  const dialog = host.ownerDocument.querySelector("dialog")!;
  await change(dialog.querySelector<HTMLInputElement>('[name="company_name"]')!, "Công ty Sao Mai");
  expect(dialog.querySelector('[name="owner_user_id"]')).toBeNull();
  await act(async () => dialog.querySelector("form")!.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })));
  expect(requests.find(r => r.method === "POST" && r.path === "/api/companies")?.body).toEqual({ company_name: "Công ty Sao Mai" });
  expect(host.textContent).toContain("Công ty Sao Mai");
  expect(requests.some(r => r.path === "/api/auth/me")).toBe(true);
});
it("opens the selected company member's projects", async () => {
  await mount("COMPANY_OWNER");
  await act(async () => button("Xem dự án").click());
  expect(document.querySelector('dialog a[href="/projects/p1"]')?.textContent).toBe("Phim mùa hè");
});

it("blocks company participation without global account or role controls", async () => {
  const host = await mount("COMPANY_OWNER");
  expect(host.textContent).toContain("Thành viên công ty");
  expect(host.querySelector('[aria-label="Vai trò Thành viên công ty"]')).toBeNull();
  expect(button("Khóa")).toBeUndefined();
  await act(async () => button("Chặn tham gia").click());
  expect(requests.find(r => r.path === "/api/companies/c1/members/m1" && r.method === "PATCH")?.body).toEqual({ company_projects_enabled: false });
  expect(host.textContent).toContain("Đã chặn tham gia");
  expect(button("Bỏ chặn")).toBeDefined();
  expect(requests.some(r => /\/users\/.*\/(status|role)/.test(r.path))).toBe(false);
});
it("lets the current owner transfer the company to one of its members", async () => {
  await mount("COMPANY_OWNER", true, "/company");
  await act(() => button("Đổi chủ công ty").click());
  const dialog = document.querySelector("dialog")!;
  await change(dialog.querySelector<HTMLSelectElement>('[name="owner_user_id"]')!, "m1");
  await act(async () => dialog.querySelector("form")!.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })));
  expect(requests.some(r => r.path.startsWith("/api/companies/c1/members?active=true&"))).toBe(true);
  expect(requests.find(r => r.path === "/api/companies/c1/owner" && r.method === "PATCH")?.body).toEqual({ owner_user_id: "m1" });
  expect(document.querySelector("dialog")).toBeNull();
});
it("lets admin search a registered email and choose an account to become company owner", async () => {
  const host = await mount("ADMIN", true, "/admin/companies");
  expect(host.querySelector("h1")?.textContent).toBe("Công ty");
  expect(host.querySelector('aside a[href="/admin/companies"]')).not.toBeNull();
  await act(() => button("Tạo công ty").click());
  const dialog = document.querySelector("dialog")!;
  const search = dialog.querySelector<HTMLInputElement>('input[aria-label="Tìm chủ công ty bằng email"]')!;
  expect(search).not.toBeNull();
  await change(search, "owner@example.com");
  const query = new URL(requests.filter(r => r.path.startsWith("/api/users?")).at(-1)!.path, "http://localhost").searchParams;
  expect(query.get("q")).toBe("owner@example.com");
  expect(query.get("available_company_owner")).toBe("true");
  expect(query.has("role")).toBe(false);
  expect(dialog.textContent).toContain("tự được gán vai trò Chủ công ty");
  await change(dialog.querySelector<HTMLInputElement>('[name="company_name"]')!, "Công ty mới");
  await change(dialog.querySelector<HTMLSelectElement>('[name="owner_user_id"]')!, "owner");
  await act(async () => dialog.querySelector("form")!.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })));
  expect(requests.find(r => r.path === "/api/companies" && r.method === "POST")?.body).toEqual({ company_name: "Công ty mới", owner_user_id: "owner" });
});

it("lets the company owner add a member by registered email", async () => {
  await mount("COMPANY_OWNER");
  await act(() => button("Thêm thành viên").click());
  const email = document.querySelector<HTMLInputElement>('dialog input[name="email"]')!;
  await change(email, "new.member@example.com");
  await act(async () => email.form!.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })));
  expect(requests.find(r => r.path === "/api/companies/c1/members" && r.method === "POST")?.body)
    .toEqual({ email: "new.member@example.com" });
  expect(document.querySelector("dialog")).toBeNull();
});
it("shows independent membership on profile without requesting company management", async () => {
  const host = await mount("MEMBER", false, "/profile");
  expect(host.querySelector<HTMLInputElement>('[aria-label="Công ty"]')?.value).toBe("Chưa thuộc công ty");
  expect(requests.some(r => r.path.startsWith("/api/companies"))).toBe(false);
  expect(host.querySelector<HTMLInputElement>('[aria-label="ID công ty"]')?.value).toBe("");
});
it("sends the selected company when admin creates a company project", async () => {
  await mount("ADMIN", true, "/projects");
  await act(() => button("Tạo dự án").click());
  const dialog = document.querySelector("dialog")!;
  const scope = dialog.querySelector<HTMLSelectElement>('[name="project_scope"]');
  expect(scope).not.toBeNull();
  await change(scope!, "TEAM");
  await change(dialog.querySelector<HTMLSelectElement>('[name="company_id"]')!, "c1");
  await change(dialog.querySelector<HTMLInputElement>('[name="project_title"]')!, "Dự án công ty mới");
  await act(async () => dialog.querySelector("form")!.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })));
  const request = requests.find(r => r.path === "/api/projects" && r.method === "POST");
  expect(request?.body.company_id).toBe("c1");
  expect(request?.body.project_scope).toBe("TEAM");
});
it("keeps company scope while searching projects and filters by company for admin", async () => {
  const host = await mount("ADMIN", true, "/projects?scope=TEAM");
  const filter = host.querySelector<HTMLSelectElement>('[aria-label="Lọc công ty"]');
  expect(filter).not.toBeNull();
  await change(filter!, "c1");
  await change(host.querySelector<HTMLInputElement>('[aria-label="Tìm kiếm dự án"]')!, "họp");
  const query = new URL(requests.filter(r => r.path.startsWith("/api/projects?")).at(-1)!.path, "http://local").searchParams;
  expect(query.get("scope")).toBe("TEAM");
  expect(query.get("company_id")).toBe("c1");
  expect(query.get("q")).toBe("họp");
});
it("removes company membership after confirmation and refreshes the member list", async () => {
  const host = await mount("COMPANY_OWNER");
  await act(async () => button("Gỡ khỏi công ty").click());
  expect(requests.some(r => r.method === "DELETE" && r.path === "/api/companies/c1/members/m1")).toBe(true);
  expect(host.textContent).not.toContain("Thành viên công ty" + "member@example.com");
  expect(host.textContent).toContain("Chưa có thành viên");
});
it("keeps the entered email when adding a member is rejected", async () => {
  await mount("COMPANY_OWNER"); addFails = true;
  await act(() => button("Thêm thành viên").click());
  const email = document.querySelector<HTMLInputElement>('dialog input[name="email"]')!;
  await change(email, "foreign@example.com");
  await act(async () => email.form!.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })));
  expect(document.querySelector<HTMLInputElement>('dialog input[name="email"]')?.value).toBe("foreign@example.com");
  expect(document.querySelector('[role="alert"]')?.textContent).toContain("Thành viên đã thuộc công ty khác");
});
