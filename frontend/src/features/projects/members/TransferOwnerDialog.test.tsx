// @vitest-environment happy-dom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, expect, it, vi } from "vitest";
import { NoticeProvider } from "../../../shared/ui/NoticeProvider";
import type { Project, User } from "../../../shared/types";
import { TransferOwnerDialog } from "./TransferOwnerDialog";

(globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;
const project = { project_id: "p1", project_scope: "TEAM", company_id: "company", owner_user_id: "owner", owner_name: "Chủ cũ" } as Project;
const account = (id: string, role: User["user_role_code"], extra: Partial<User> = {}): User => ({ user_id: id, full_name: id, email: `${id}@example.test`, user_role_code: role, company_id: "company", is_active: true, created_at: "2026-12-01", ...extra });
const users = [account("admin", "ADMIN"), account("company-owner", "COMPANY_OWNER"), account("member", "MEMBER"), account("viewer", "VIEWER"), account("foreign", "COMPANY_OWNER", { company_id: "other" }), account("locked", "ADMIN", { is_active: false }), account("owner", "ADMIN")];
let root: ReturnType<typeof createRoot> | undefined;
let host: HTMLDivElement;
const transferred = vi.fn(), close = vi.fn();
afterEach(async () => { if (root) await act(() => root!.unmount()); root = undefined; document.body.innerHTML = ""; vi.unstubAllGlobals(); transferred.mockReset(); close.mockReset(); });
async function mount(handler: (url: string, options: RequestInit) => Response | Promise<Response> = () => Response.json({ items: users, total: users.length }), scope: Project["project_scope"] = "TEAM") {
  vi.stubGlobal("confirm", () => true);
  vi.stubGlobal("fetch", (url: string, options: RequestInit = {}) => Promise.resolve(handler(url, options)));
  host = document.createElement("div"); document.body.append(host); root = createRoot(host);
  await act(async () => root!.render(<NoticeProvider><TransferOwnerDialog project={{ ...project, project_scope: scope }} onClose={close} onTransferred={transferred} /></NoticeProvider>));
}
async function select(value = "admin") { await act(() => { const input = host.querySelector('select')!; input.value = value; input.dispatchEvent(new Event('change', { bubbles: true })); }); }
async function submit() { await act(() => host.querySelector('form')!.requestSubmit()); }
function button(text: string) { const item = [...host.querySelectorAll('button')].find(item => item.textContent?.trim() === text); expect(item).toBeDefined(); return item!; }
it("offers only active administrators and the matching company owner for team projects", async () => {
  await mount();
  expect([...host.querySelectorAll<HTMLOptionElement>('select option')].map(item => item.value)).toEqual(['', 'admin', 'company-owner']);
});
it("also offers members and other active company owners for personal projects", async () => {
  await mount(undefined, 'PERSONAL');
  expect([...host.querySelectorAll<HTMLOptionElement>('select option')].map(item => item.value)).toEqual(['', 'admin', 'company-owner', 'member', 'foreign']);
});
it("confirms and transfers the selected project then passes back the authoritative project", async () => {
  const mutations: unknown[] = [];
  const saved = { ...project, owner_user_id: 'admin', owner_name: 'New admin' };
  await mount((url, options) => { if (options.method === 'PATCH') { mutations.push({ url, body: JSON.parse(String(options.body)) }); return Response.json(saved); } return Response.json({ items: users, total: 7 }); });
  await select(); await submit();
  expect(mutations).toEqual([{ url: '/api/projects/p1/owner', body: { user_id: 'admin' } }]);
  expect(transferred).toHaveBeenCalledWith(saved);
});
it("keeps ownership unchanged when confirmation is declined", async () => {
  const mutations: string[] = [];
  await mount((url, options) => { if (options.method === 'PATCH') mutations.push(url); return Response.json({ items: users, total: 7 }); });
  vi.stubGlobal('confirm', () => false); await select(); await submit();
  expect(mutations).toEqual([]); expect(transferred).not.toHaveBeenCalled();
});
it("retains selection and displays the server error after a failed transfer", async () => {
  await mount((url, options) => options.method === 'PATCH' ? Response.json({ detail: 'Không thể chuyển quyền' }, { status: 409 }) : Response.json({ items: users, total: 7 }));
  await select(); await submit();
  expect(host.querySelector('[role="alert"]')?.textContent).toContain('Không thể chuyển quyền');
  expect(host.querySelector('select')?.value).toBe('admin'); expect(transferred).not.toHaveBeenCalled();
});
it("paginates all candidates and clears selection when the search changes", async () => {
  const queries: string[] = [];
  await mount(url => { queries.push(url); return Response.json({ items: url.includes('page=2') ? [account('last-admin', 'ADMIN')] : users, total: 21 }); });
  await act(() => button('Sau').click());
  expect(queries).toContain('/api/users?q=&page=2&page_size=20');
  await select('last-admin');
  const input = host.querySelector('input')!;
  await act(() => { Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, 'An & Bình'); input.dispatchEvent(new Event('input', { bubbles: true })); });
  expect(queries.at(-1)).toBe('/api/users?q=An%20%26%20B%C3%ACnh&page=1&page_size=20');
  expect(host.querySelector('select')?.value).toBe(''); expect(button('Chuyển quản lý').disabled).toBe(true);
});
it("locks transfer controls while pending and prevents duplicate submissions", async () => {
  let finish!: () => void; let mutations = 0;
  await mount((url, options) => { if (options.method === 'PATCH') { mutations++; return new Promise(resolve => { finish = () => resolve(Response.json({ ...project, owner_user_id: 'admin' })); }); } return Response.json({ items: users, total: 7 }); });
  await select(); await submit();
  expect(host.querySelector('select')?.disabled).toBe(true);
  expect(button('Hủy').disabled).toBe(true);
  await act(() => host.querySelector('form')!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })));
  expect(mutations).toBe(1);
  await act(async () => finish()); expect(transferred).toHaveBeenCalledTimes(1);
});
it("does not update a departed project after an in-flight transfer completes", async () => {
  let finish!: () => void;
  await mount((url, options) => options.method === 'PATCH' ? new Promise(resolve => { finish = () => resolve(Response.json(project)); }) : Response.json({ items: users, total: 7 }));
  await select(); await submit(); await act(() => root!.unmount()); root = undefined;
  await act(async () => finish()); expect(transferred).not.toHaveBeenCalled();
});
it("allows retrying candidate loading before selecting an owner", async () => {
  let failed = true;
  await mount(() => failed ? Response.json({ detail: 'Không tải được tài khoản' }, { status: 503 }) : Response.json({ items: users, total: 7 }));
  expect(host.querySelector('select')?.disabled).toBe(true);
  expect(host.querySelector('[role="alert"]')?.textContent).toContain('Không tải được tài khoản');
  failed = false; await act(() => button('Thử lại').click());
  await select(); expect(button('Chuyển quản lý').disabled).toBe(false);
});