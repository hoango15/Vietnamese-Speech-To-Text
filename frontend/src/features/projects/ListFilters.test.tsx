// @vitest-environment happy-dom
import { act, type ReactNode } from "react";
import { createRoot } from "react-dom/client";
import { createMemoryRouter, RouterProvider } from "react-router-dom";
import { afterEach, expect, it, vi } from "vitest";
import { ProjectsPage } from "./ProjectsPage";
import { ProjectForm } from "./components/ProjectForm";
import { CompaniesPage } from "../companies/CompaniesPage";
import { AuthContext } from "../auth/AuthProvider";
import { NoticeProvider } from "../../shared/ui/NoticeProvider";
import { api } from "../../shared/api/client";
import type { User } from "../../shared/types";

(globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;
const roots: ReturnType<typeof createRoot>[] = [];
const user: User = { user_id: "admin", email: "admin@example.com", full_name: "Admin", user_role_code: "ADMIN", is_active: true, created_at: "2026-11-09T00:00:00Z" };
const company = { company_id: "c21", company_name: "Công ty trang hai", owner_user_id: "owner", owner_name: "Owner", owner_email: "owner@example.com", member_count: 0, project_count: 0, created_at: user.created_at };
afterEach(async () => {
  for (const root of roots.splice(0)) await act(() => root.unmount());
  document.body.innerHTML = "";
  vi.unstubAllGlobals();
});
async function mount(content: ReactNode, path = "/projects", actor = user) {
  api.setSession({ access_token: "token", user: actor });
  const host = document.createElement("div"); document.body.append(host);
  const root = createRoot(host); roots.push(root);
  const router = createMemoryRouter([{ path: "*", element: <AuthContext.Provider value={{ user: actor, update: () => {}, sessionEnded: false }}><NoticeProvider>{content}</NoticeProvider></AuthContext.Provider> }], { initialEntries: [path] });
  await act(async () => root.render(<RouterProvider router={router} />));
  return { host, router };
}
const button = (scope: ParentNode, text: string) => [...scope.querySelectorAll<HTMLButtonElement>("button")].find(item => item.textContent?.trim() === text)!;
async function change(element: HTMLInputElement | HTMLSelectElement, value: string) {
  expect(element).not.toBeNull();
  await act(() => {
    const prototype = element instanceof HTMLInputElement ? HTMLInputElement.prototype : HTMLSelectElement.prototype;
    Object.getOwnPropertyDescriptor(prototype, "value")!.set!.call(element, value);
    element.dispatchEvent(new Event(element instanceof HTMLInputElement ? "input" : "change", { bubbles: true }));
  });
}

it("commits Vietnamese search once after composition", async () => {
  const queries: string[] = [];
  vi.stubGlobal("fetch", async (path: string) => {
    if (path.startsWith("/api/projects?")) queries.push(new URL(path, "http://local").searchParams.get("q")!);
    return Response.json({ items: [], total: 0 });
  });
  const { host, router } = await mount(<ProjectsPage personal />, "/my-projects?page=3");
  const field = host.querySelector<HTMLInputElement>('[aria-label="Tìm kiếm dự án"]')!;
  await act(() => field.dispatchEvent(new CompositionEvent("compositionstart", { bubbles: true })));
  await change(field, "Du");
  await change(field, "Dự án");
  expect(queries).toEqual([""]);
  await act(() => field.dispatchEvent(new CompositionEvent("compositionend", { bubbles: true, data: "Dự án" })));
  expect(queries).toEqual(["", "Dự án"]);
  expect(new URLSearchParams(router.state.location.search).get("page")).toBe("1");
});

it("restores personal list filters from URL and keeps ownership enforced after changing type", async () => {
  const queries: URLSearchParams[] = [];
  vi.stubGlobal("fetch", async (path: string) => {
    if (path.startsWith("/api/projects?")) queries.push(new URL(path, "http://local").searchParams);
    return Response.json({ items: [], total: 0 });
  });
  const { host, router } = await mount(<ProjectsPage personal />, "/my-projects?scope=TEAM&company_id=foreign&project_type=IMAGE&page=3&status=READY&deleted=true&sort=title&q=abc");
  const first = queries.at(-1)!;
  expect(Object.fromEntries(first)).toMatchObject({ scope: "PERSONAL", owned: "true", project_type: "IMAGE", page: "3", status: "READY", deleted: "true", q: "abc" });
  expect(first.has("company_id")).toBe(false);
  expect(host.querySelector<HTMLSelectElement>('[aria-label="Sắp xếp"]')?.value).toBe("title");
  expect(button(host, "Hình ảnh").getAttribute("aria-pressed")).toBe("true");
  await act(() => button(host, "Âm thanh").click());
  expect(Object.fromEntries(queries.at(-1)!)).toMatchObject({ scope: "PERSONAL", owned: "true", project_type: "AUDIO", page: "1", status: "READY", deleted: "true" });
  const current = new URLSearchParams(router.state.location.search);
  expect(current.get("project_type")).toBe("AUDIO");
  expect(current.get("page")).toBe("1");
  await change(host.querySelector<HTMLSelectElement>('[aria-label="Lọc trạng thái"]')!, "DRAFT");
  await change(host.querySelector<HTMLSelectElement>('[aria-label="Sắp xếp"]')!, "recent");
  await act(() => button(host, "Về dự án").click());
  expect(Object.fromEntries(new URLSearchParams(router.state.location.search))).toMatchObject({ status: "DRAFT", sort: "recent", deleted: "false", page: "1" });
});

it("paginates and searches companies without losing a selected form value", async () => {
  const queries: URLSearchParams[] = [], saved: unknown[] = [];
  vi.stubGlobal("fetch", async (path: string, options: RequestInit) => {
    if (path === "/api/projects") { saved.push(JSON.parse(String(options.body))); return Response.json({ project_id: "new" }); }
    const query = new URL(path, "http://local").searchParams; queries.push(query);
    return Response.json({ items: query.get("page") === "2" ? [company] : [], total: 21 });
  });
  await mount(<ProjectForm onClose={() => {}} onSaved={() => {}} />);
  const dialog = document.querySelector("dialog")!;
  await change(dialog.querySelector<HTMLSelectElement>('[name="project_scope"]')!, "TEAM");
  const select = dialog.querySelector<HTMLSelectElement>('[name="company_id"]')!;
  expect(select.required).toBe(true);
  expect(select.checkValidity()).toBe(false);
  await act(() => button(dialog, "Sau").click());
  expect(saved).toEqual([]);
  expect(Object.fromEntries(queries.at(-1)!)).toMatchObject({ page: "2", page_size: "20" });
  await change(select, "c21");
  await change(dialog.querySelector<HTMLInputElement>('[aria-label="Tìm công ty để chọn"]')!, "khác");
  expect(Object.fromEntries(queries.at(-1)!)).toMatchObject({ page: "1", q: "khác" });
  expect(select.value).toBe("c21");
  expect(select.selectedOptions[0].textContent).toBe(company.company_name);
  await change(dialog.querySelector<HTMLInputElement>('[name="project_title"]')!, "Dự án");
  await act(() => dialog.querySelector("form")!.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })));
  expect(saved).toEqual([expect.objectContaining({ company_id: "c21", project_scope: "TEAM" })]);
});

it("keeps an overlong project title editable and saves the corrected title", async () => {
  const save = vi.fn(async (_path: string, _options: RequestInit) => Response.json({ project_id: "new" }));
  vi.stubGlobal("fetch", save);
  await mount(<ProjectForm initialScope="PERSONAL" onClose={() => {}} onSaved={() => {}} />);
  const dialog = document.querySelector("dialog")!;
  const title = dialog.querySelector<HTMLInputElement>('[name="project_title"]')!;
  const submit = () => act(() => dialog.querySelector("form")!.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })));
  const allowed = "🎙".repeat(299);
  await change(title, allowed + "a");
  expect(dialog.querySelector('[role="alert"]')?.textContent).toContain("Tên quá dài");
  expect(dialog.querySelector('[role="alert"]')?.textContent).toContain("300 ký tự");
  await submit();
  expect(save).not.toHaveBeenCalled();
  expect(title.value).toBe(allowed + "a");
  await change(title, allowed);
  expect(dialog.querySelector('[role="alert"]')).toBeNull();
  await submit();
  expect(save).toHaveBeenCalledOnce();
  expect(JSON.parse(String(save.mock.calls[0][1].body)).project_title).toBe(allowed);
});

it("creates personal projects from the personal list for owners who already have a company", async () => {
  const saved: Record<string, unknown>[] = [];
  vi.stubGlobal("fetch", async (path: string, options: RequestInit) => {
    if (path === "/api/projects" && options.method === "POST") { saved.push(JSON.parse(String(options.body))); return Response.json({ project_id: "personal" }); }
    return Response.json({ items: [], total: 0 });
  });
  const owner: User = { ...user, user_role_code: "COMPANY_OWNER", company_id: "owned-company" };
  const { host } = await mount(<ProjectsPage personal />, "/my-projects", owner);
  await act(() => button(host, "Tạo dự án").click());
  const dialog = document.querySelector("dialog")!;
  expect(dialog.querySelector<HTMLSelectElement>('[name="project_scope"]')?.value).toBe("PERSONAL");
  await change(dialog.querySelector<HTMLInputElement>('[name="project_title"]')!, "Dự án riêng");
  await act(() => dialog.querySelector("form")!.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })));
  expect(saved).toEqual([expect.objectContaining({ project_scope: "PERSONAL", project_type: "VIDEO" })]);
  expect(saved[0]).not.toHaveProperty("company_id");
});

it("requests eligible owners before paging and submits a choice from a later page", async () => {
  const queries: URLSearchParams[] = [], saved: unknown[] = [];
  vi.stubGlobal("fetch", async (path: string, options: RequestInit) => {
    if (path.startsWith("/api/users?")) {
      const query = new URL(path, "http://local").searchParams; queries.push(query);
      return Response.json({ items: query.get("page") === "2" ? [{ ...user, user_id: "owner21", user_role_code: "COMPANY_OWNER", full_name: "Chủ trang hai", company_id: null }] : [], total: 21 });
    }
    if (path === "/api/companies" && options.method === "POST") { saved.push(JSON.parse(String(options.body))); return Response.json(company); }
    if (path === "/api/auth/me") return Response.json(user);
    return Response.json({ items: [], total: 0 });
  });
  const { host } = await mount(<CompaniesPage />);
  await act(() => button(host, "Tạo công ty").click());
  const dialog = document.querySelector("dialog")!;
  expect(Object.fromEntries(queries[0])).toMatchObject({ available_company_owner: "true", page_size: "20", page: "1" });
  await act(() => button(dialog, "Sau").click());
  await change(dialog.querySelector<HTMLSelectElement>('[name="owner_user_id"]')!, "owner21");
  await change(dialog.querySelector<HTMLInputElement>('[aria-label="Tìm chủ công ty bằng email"]')!, "khác");
  expect(queries.at(-1)?.get("q")).toBe("khác");
  expect(dialog.querySelector<HTMLSelectElement>('[name="owner_user_id"]')?.value).toBe("owner21");
  await change(dialog.querySelector<HTMLInputElement>('[name="company_name"]')!, "Công ty mới");
  await act(() => dialog.querySelector("form")!.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })));
  expect(saved).toEqual([{ company_name: "Công ty mới", owner_user_id: "owner21" }]);
});

it("retries selector failures without submitting its surrounding form", async () => {
  let fail = true;
  const saved: unknown[] = [];
  vi.stubGlobal("fetch", async (path: string, options: RequestInit) => {
    if (path === "/api/projects") saved.push(options.body);
    return fail ? Response.json({ detail: "Không tải được công ty" }, { status: 500 }) : Response.json({ items: [company], total: 1 });
  });
  await mount(<ProjectForm onClose={() => {}} onSaved={() => {}} />);
  const dialog = document.querySelector("dialog")!;
  await change(dialog.querySelector<HTMLSelectElement>('[name="project_scope"]')!, "TEAM");
  expect(dialog.querySelector('[role="alert"]')?.textContent).toContain("Không tải được công ty");
  fail = false;
  await act(() => button(dialog, "Thử lại").click());
  expect(saved).toEqual([]);
  expect(dialog.querySelector('option[value="c21"]')?.textContent).toBe(company.company_name);
});
