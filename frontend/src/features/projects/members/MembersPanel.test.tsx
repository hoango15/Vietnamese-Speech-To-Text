// @vitest-environment happy-dom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, expect, it, vi } from "vitest";
import { MemoryRouter } from "react-router-dom";
import { AuthContext } from "../../auth/AuthProvider";
import { NoticeProvider } from "../../../shared/ui/NoticeProvider";
import type { Project, Role, User } from "../../../shared/types";
import { MembersPanel } from "./MembersPanel";

(globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;
const roots: ReturnType<typeof createRoot>[] = [];
let requests: { path: string; method: string; body: unknown }[] = [];
let fails = false;
let delegated = false;
let permission = "EDITOR";
let memberGone = false;
let memberRole: Role = "MEMBER";
let accountActive = true;
let readFails = false;
afterEach(async () => {
  for (const root of roots.splice(0)) await act(() => root.unmount());
  document.body.innerHTML = ""; vi.unstubAllGlobals(); requests = []; fails = false; delegated = false; permission = "EDITOR"; memberGone = false; memberRole = "MEMBER"; accountActive = true; readFails = false;
});
async function mount(canInvite = true, scope: "PERSONAL" | "TEAM" = "TEAM", role: Role = "COMPANY_OWNER", canAssignManager?: boolean) {
  vi.stubGlobal("confirm", () => true);
  vi.stubGlobal("fetch", async (path: string, options: RequestInit) => {
    const method = options.method ?? "GET", body = options.body ? JSON.parse(options.body as string) : null;
    requests.push({ path, method, body });
    if (method === "POST") {
      if (fails) return Response.json({ detail: "Không thể đổi quyền" }, { status: 403 });
      permission = body.permission;
      return Response.json({ user_id: "u1", email: body.email, full_name: "An", permission });
    }
    if (method === "DELETE") {
      if (fails) return Response.json({ detail: "Không thể gỡ thành viên" }, { status: 403 });
      memberGone = true; return Response.json({ ok: true });
    }
    if (path.startsWith("/api/users/lookup")) return Response.json({ items: [{ user_id: "u2", full_name: "Bình", email: "binh@company.vn" }], total: 1 });
    if (readFails) return Response.json({ detail: "Không tải được thành viên" }, { status: 503 });
    return Response.json({ items: memberGone ? [] : [{ user_id: "u1", email: "an@company.vn", full_name: "An", permission, is_active: accountActive, user_role_code: memberRole }], total: memberGone ? 0 : 1 });
  });
  const project = { project_id: "p1", owner_user_id: "owner", owner_name: "Quản lý", can_manage: canInvite, can_invite: canInvite, ...(canAssignManager !== undefined ? { can_assign_manager: canAssignManager } : {}), project_scope: scope, is_project_manager: delegated } as Project;
  const user = { user_id: "owner", user_role_code: role } as User;
  const host = document.createElement("div"); document.body.append(host);
  const root = createRoot(host); roots.push(root);
  await act(async () => root.render(<MemoryRouter><AuthContext.Provider value={{ user, update() {}, sessionEnded: false }}><NoticeProvider><MembersPanel project={project} /></NoticeProvider></AuthContext.Provider></MemoryRouter>));
  return host;
}
async function change(select: HTMLSelectElement, value: string) {
  await act(async () => { select.value = value; select.dispatchEvent(new Event("change", { bubbles: true })); });
}
it("lets the owner change a listed member's permission without entering the email again", async () => {
  const host = await mount();
  const select = host.querySelector<HTMLSelectElement>('[aria-label="Quyền của An"]');
  expect(select).not.toBeNull();
  await change(select!, "VIEWER");
  expect(requests.find(r => r.method === "POST")?.body).toEqual({ email: "an@company.vn", permission: "VIEWER" });
});
it("keeps the old permission and reports a failed update", async () => {
  const host = await mount(); fails = true;
  const select = host.querySelector<HTMLSelectElement>('[aria-label="Quyền của An"]');
  expect(select).not.toBeNull();
  await change(select!, "VIEWER");
  expect(select!.value).toBe("EDITOR");
  expect(host.querySelector('[role="alert"]')?.textContent).toContain("Không thể đổi quyền");
});
it("hides member mutations for someone without project management permission", async () => {
  const host = await mount(false);
  expect(host.querySelector('[aria-label="Quyền của An"]')).toBeNull();
  expect(host.querySelector('form')).toBeNull();
  expect(host.querySelector('[aria-label="Xóa thành viên An"]')).toBeNull();
  expect(requests.some(r => r.path.startsWith("/api/users/lookup"))).toBe(false);
});
it("offers active company accounts when inviting a member", async () => {
  const host = await mount();
  expect(requests.some(r => r.path.startsWith("/api/users/lookup"))).toBe(true);
  expect(host.querySelector('datalist option[value="binh@company.vn"]')).not.toBeNull();
});
it("lets ADMIN explicitly share a personal project with an active company account", async () => {
  const host = await mount(true, "PERSONAL", "ADMIN");
  expect(host.textContent).not.toContain("Dự án cá nhân không chia sẻ thành viên.");
  const input = host.querySelector<HTMLInputElement>('input[name="email"]')!;
  await act(() => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, "binh@company.vn");
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
  await act(async () => input.form!.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })));
  expect(requests.find(r => r.method === "POST")?.body).toEqual({ email: "binh@company.vn", permission: "EDITOR" });
});
it("keeps personal sharing controls hidden from a non-admin owner", async () => {
  const host = await mount(false, "PERSONAL", "MEMBER");
  expect(host.querySelector('form')).toBeNull();
  expect(host.textContent).toContain("ADMIN");
});

it("lets ADMIN assign project management while retaining the global member role", async () => {
  const host = await mount(true, "TEAM", "ADMIN");
  const select = host.querySelector<HTMLSelectElement>('[aria-label="Quy\u1ec1n c\u1ee7a An"]')!;
  expect(select).not.toBeNull();
  expect(select.querySelector('option[value="PROJECT_MANAGER"]')).not.toBeNull();
  await change(select, "PROJECT_MANAGER");
  expect(requests.find(r => r.method === "POST")?.body).toEqual({ email: "an@company.vn", permission: "PROJECT_MANAGER" });
});
it("keeps delegated managers protected from owner changes", async () => {
  permission = "PROJECT_MANAGER";
  const host = await mount();
  expect(host.querySelector('[aria-label="Quy\u1ec1n c\u1ee7a An"]')).toBeNull();
  expect(host.querySelector('[aria-label="X\u00f3a th\u00e0nh vi\u00ean An"]')).toBeNull();
  expect(host.textContent).toContain("Qu\u1ea3n l\u00fd d\u1ef1 \u00e1n");
});
it("allows delegated managers to invite by email without exposing company account lookup", async () => {
  delegated = true;
  const host = await mount(true, "TEAM", "MEMBER");
  expect(host.querySelector('form')).not.toBeNull();
  expect(host.querySelector('option[value="PROJECT_MANAGER"]')).toBeNull();
  expect(requests.some(r => r.path.startsWith("/api/users/lookup"))).toBe(false);
});
it("lets the company owner grant project management when can_assign_manager is true", async () => {
  const host = await mount(true, "TEAM", "COMPANY_OWNER", true);
  expect(host.querySelectorAll('option[value="PROJECT_MANAGER"]')).toHaveLength(2);
});

it("offers ownership transfer only to ADMIN and does not load account lists before opening it", async () => {
  const host = await mount(true, "TEAM", "ADMIN");
  expect([...host.querySelectorAll('button')].some(button => button.textContent === 'Chuyển quản lý')).toBe(true);
  expect(requests.some(r => r.path.startsWith('/api/users?'))).toBe(false);
});
it.each<Role>(["COMPANY_OWNER", "MEMBER", "VIEWER"])("does not expose ownership transfer to %s", async role => {
  const host = await mount(true, "TEAM", role);
  expect([...host.querySelectorAll('button')].some(button => button.textContent === 'Chuyển quản lý')).toBe(false);
});

it("refreshes the authoritative member permission after a successful update", async () => {
  const host = await mount();
  await change(host.querySelector('[aria-label="Quyền của An"]')!, 'VIEWER');
  expect(host.querySelector<HTMLSelectElement>('[aria-label="Quyền của An"]')?.value).toBe('VIEWER');
});
it("removes a confirmed member and reloads the authoritative list", async () => {
  const host = await mount();
  await act(() => host.querySelector<HTMLButtonElement>('[aria-label="Xóa thành viên An"]')!.click());
  expect(requests.filter(r => r.method === 'DELETE')).toEqual([{ path: '/api/projects/p1/members/u1', method: 'DELETE', body: null }]);
  expect(host.querySelector('.member-row')).toBeNull(); expect(host.textContent).toContain('Chưa thêm thành viên khác.');
});
it("does not remove a member after declined confirmation", async () => {
  const host = await mount(); vi.stubGlobal('confirm', () => false);
  await act(() => host.querySelector<HTMLButtonElement>('[aria-label="Xóa thành viên An"]')!.click());
  expect(requests.some(r => r.method === 'DELETE')).toBe(false); expect(host.querySelector('.member-row')?.textContent).toContain('An');
});
it("retains a member and reports a failed removal", async () => {
  const host = await mount(); fails = true;
  await act(() => host.querySelector<HTMLButtonElement>('[aria-label="Xóa thành viên An"]')!.click());
  expect(host.querySelector('[role="alert"]')?.textContent).toContain('Không thể gỡ thành viên');
  expect(host.querySelector('.member-row')?.textContent).toContain('An');
});
it("never promotes a global viewer to editor or project manager", async () => {
  memberRole = 'VIEWER'; permission = 'VIEWER';
  const host = await mount(true, 'TEAM', 'ADMIN');
  const select = host.querySelector<HTMLSelectElement>('[aria-label="Quyền của An"]')!;
  expect(select.querySelector<HTMLOptionElement>('option[value="EDITOR"]')?.disabled).toBe(true);
  expect(select.querySelector('option[value="PROJECT_MANAGER"]')).toBeNull();
});
it("keeps locked member permissions read-only while allowing access revocation", async () => {
  accountActive = false; const host = await mount();
  expect(host.querySelector<HTMLSelectElement>('[aria-label="Quyền của An"]')?.disabled).toBe(true);
  expect(host.querySelector<HTMLButtonElement>('[aria-label="Xóa thành viên An"]')?.disabled).toBe(false);
});
it("does not let a delegated manager change a company owner", async () => {
  delegated = true; memberRole = 'COMPANY_OWNER'; const host = await mount(true, 'TEAM', 'MEMBER');
  expect(host.querySelector('[aria-label="Quyền của An"]')).toBeNull();
  expect(host.querySelector('[aria-label="Xóa thành viên An"]')).toBeNull();
});
it("retries membership loading without showing a false empty list", async () => {
  readFails = true; const host = await mount();
  expect(host.textContent).toContain('Không tải được thành viên');
  expect(host.textContent).not.toContain('Chưa thêm thành viên khác.');
  readFails = false;
  await act(() => [...host.querySelectorAll('button')].find(item => item.textContent === 'Thử lại')!.click());
  expect(host.querySelector('.member-row')?.textContent).toContain('An');
});
