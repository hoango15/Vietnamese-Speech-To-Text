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
afterEach(async () => {
  for (const root of roots.splice(0)) await act(() => root.unmount());
  document.body.innerHTML = ""; vi.unstubAllGlobals(); requests = []; fails = false;
});
async function mount(canInvite = true, scope: "PERSONAL" | "TEAM" = "TEAM", role: Role = "MEMBER", canAssignManager = role === "ADMIN") {
  vi.stubGlobal("confirm", () => true);
  vi.stubGlobal("fetch", async (path: string, options: RequestInit) => {
    const method = options.method ?? "GET", body = options.body ? JSON.parse(options.body as string) : null;
    requests.push({ path, method, body });
    if (method === "POST") return fails ? Response.json({ detail: "Không thể đổi quyền" }, { status: 403 }) : Response.json({});
    if (path.startsWith("/api/users/lookup")) return Response.json({ items: [{ user_id: "u2", full_name: "Bình", email: "binh@company.vn" }], total: 1 });
    return Response.json({ items: [{ user_id: "u1", email: "an@company.vn", full_name: "An", permission: "EDITOR", is_active: true, user_role_code: "MEMBER" }], total: 1 });
  });
  const project = { project_id: "p1", owner_user_id: "owner", owner_name: "Quản lý", can_assign_manager: canAssignManager, can_manage: canInvite, can_invite: canInvite, project_scope: scope } as Project;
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

it("assigns project management from the admin's project member controls", async () => {
  const host = await mount(true, "TEAM", "ADMIN");
  const select = host.querySelector<HTMLSelectElement>('[aria-label="Quyền của An"]')!;
  await change(select, "PROJECT_MANAGER");
  expect(requests.find(r => r.method === "POST")).toMatchObject({
    path: "/api/projects/p1/members", body: {email:"an@company.vn",permission:"PROJECT_MANAGER"},
  });
});
it("lets the company owner grant management to new and existing members", async () => {
  const host = await mount(true, "TEAM", "COMPANY_OWNER", true);
  expect(host.querySelectorAll('option[value="PROJECT_MANAGER"]')).toHaveLength(2);
});
it("prevents delegated managers from granting management", async () => {
  const host = await mount(true, "TEAM", "MEMBER");
  expect(host.querySelector('select[name="permission"] option[value="PROJECT_MANAGER"]')).toBeNull();
  expect(host.querySelector('.member-permission option[value="PROJECT_MANAGER"]')).toBeNull();
});
