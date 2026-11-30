// @vitest-environment happy-dom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { createMemoryRouter, RouterProvider } from "react-router-dom";
import { afterEach, expect, it, vi } from "vitest";
import { ProjectsPage } from "./ProjectsPage";
import { AuthContext } from "../auth/AuthProvider";
import { NoticeProvider } from "../../shared/ui/NoticeProvider";
import { api } from "../../shared/api/client";
import type { Company, Project, User } from "../../shared/types";

(globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;
const user: User = {
  user_id: "filter-user", email: "member@example.test", full_name: "Thành viên mẫu",
  user_role_code: "MEMBER", is_active: true, created_at: "2026-11-30T00:00:00Z",
};
const project: Project = {
  project_id: "bravo", project_title: "Bình minh", project_description: "",
  language_code: "vi", project_scope: "PERSONAL", project_type: "AUDIO",
  project_status_code: "READY", owner_user_id: user.user_id, owner_name: user.full_name,
  created_at: user.created_at, updated_at: "2026-11-29T00:00:00Z", deleted_at: null,
  can_manage: false, can_edit: false, member_count: 1,
};
const projects: Project[] = [
  project,
  { ...project, project_id: "charlie", project_title: "Cuộc họp", updated_at: "2026-11-30T00:00:00Z" },
  { ...project, project_id: "alpha", project_title: "An nhiên", updated_at: "2026-11-28T00:00:00Z" },
];
let root: ReturnType<typeof createRoot> | undefined;
type Handler = (path: string) => Response;

afterEach(async () => {
  if (root) await act(() => root!.unmount());
  root = undefined;
  api.setSession(null);
  document.body.innerHTML = "";
  vi.unstubAllGlobals();
});

async function mount(path: string, personal = true, actor = user, handler: Handler = () => Response.json({ items: projects, total: 61 })) {
  const queries: URLSearchParams[] = [];
  api.setSession({ access_token: "test-filter-token", user: actor });
  vi.stubGlobal("fetch", async (url: string, options: RequestInit = {}) => {
    expect(options.method ?? "GET").toBe("GET");
    if (url.startsWith("/api/projects?")) queries.push(new URL(url, "http://local").searchParams);
    return handler(url);
  });
  const host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  const router = createMemoryRouter([{
    path: "*", element: <AuthContext.Provider value={{ user: actor, update: () => {}, sessionEnded: false }}>
      <NoticeProvider><ProjectsPage personal={personal} /></NoticeProvider>
    </AuthContext.Provider>,
  }], { initialEntries: [path] });
  await act(async () => root!.render(<RouterProvider router={router} />));
  return { host, router, queries };
}

function button(host: HTMLElement, text: string) {
  const found = [...host.querySelectorAll<HTMLButtonElement>("button")].find(item => item.textContent?.trim() === text);
  expect(found, `Button ${text}`).toBeDefined();
  return found!;
}

async function change(host: HTMLElement, label: string, value: string) {
  const input = host.querySelector<HTMLInputElement | HTMLSelectElement>(`[aria-label="${label}"]`);
  expect(input).not.toBeNull();
  await act(() => {
    const prototype = input instanceof HTMLInputElement ? HTMLInputElement.prototype : HTMLSelectElement.prototype;
    Object.getOwnPropertyDescriptor(prototype, "value")!.set!.call(input, value);
    input!.dispatchEvent(new Event(input instanceof HTMLInputElement ? "input" : "change", { bubbles: true }));
  });
}

it.each([
  { sort: "title", selected: "title", titles: ["An nhiên", "Bình minh", "Cuộc họp"] },
  { sort: "recent", selected: "recent", titles: ["Cuộc họp", "Bình minh", "An nhiên"] },
  { sort: "unknown", selected: "recent", titles: ["Cuộc họp", "Bình minh", "An nhiên"] },
])("restores URL filters and orders the current page for sort=$sort", async ({ sort, selected, titles }) => {
  const { host, queries } = await mount(`/my-projects?project_type=AUDIO&status=READY&q=hop&sort=${sort}&page=2`);
  expect(Object.fromEntries(queries.at(-1)!)).toEqual({
    q: "hop", status: "READY", deleted: "false", page: "2", page_size: "20",
    scope: "PERSONAL", owned: "true", project_type: "AUDIO",
  });
  expect(host.querySelector<HTMLInputElement>('[aria-label="Tìm kiếm dự án"]')?.value).toBe("hop");
  expect(host.querySelector<HTMLSelectElement>('[aria-label="Lọc trạng thái"]')?.value).toBe("READY");
  expect(host.querySelector<HTMLSelectElement>('[aria-label="Sắp xếp"]')?.value).toBe(selected);
  expect([...host.querySelectorAll("tbody .table-project strong")].map(node => node.textContent)).toEqual(titles);
});

it("resets pagination while preserving filters through status, search and trash changes", async () => {
  const { host, router, queries } = await mount("/my-projects?project_type=IMAGE&page=3&status=READY&deleted=true&sort=title&q=ban");
  await change(host, "Lọc trạng thái", "DRAFT");
  expect(Object.fromEntries(queries.at(-1)!)).toEqual({
    q: "ban", status: "DRAFT", deleted: "true", page: "1", page_size: "20",
    scope: "PERSONAL", owned: "true", project_type: "IMAGE",
  });
  await change(host, "Tìm kiếm dự án", "họp & kế hoạch");
  expect(queries.at(-1)?.get("q")).toBe("họp & kế hoạch");
  await act(() => button(host, "Về dự án").click());
  expect(Object.fromEntries(queries.at(-1)!)).toEqual({
    q: "họp & kế hoạch", status: "DRAFT", deleted: "false", page: "1", page_size: "20",
    scope: "PERSONAL", owned: "true", project_type: "IMAGE",
  });
  expect(Object.fromEntries(new URLSearchParams(router.state.location.search))).toEqual({
    project_type: "IMAGE", page: "1", status: "DRAFT", deleted: "false", sort: "title", q: "họp & kế hoạch",
  });
});

it("removes cleared search and status filters without losing the selected project type", async () => {
  const { host, router, queries } = await mount("/my-projects?project_type=AUDIO&page=2&status=READY&sort=title&q=hop");
  await change(host, "Tìm kiếm dự án", "");
  expect(new URLSearchParams(router.state.location.search).has("q")).toBe(false);
  expect(queries.at(-1)?.get("status")).toBe("READY");
  await change(host, "Lọc trạng thái", "");
  expect(Object.fromEntries(new URLSearchParams(router.state.location.search))).toEqual({
    project_type: "AUDIO", page: "1", sort: "title",
  });
  expect(Object.fromEntries(queries.at(-1)!)).toEqual({
    q: "", status: "", deleted: "false", page: "1", page_size: "20",
    scope: "PERSONAL", owned: "true", project_type: "AUDIO",
  });
});

it("keeps active filters when moving between pages", async () => {
  const { host, router, queries } = await mount("/my-projects?project_type=AUDIO&page=2&status=READY&deleted=true&sort=title&q=hop");
  await act(() => button(host, "Sau").click());
  expect(Object.fromEntries(queries.at(-1)!)).toEqual({
    q: "hop", status: "READY", deleted: "true", page: "3", page_size: "20",
    scope: "PERSONAL", owned: "true", project_type: "AUDIO",
  });
  expect(new URLSearchParams(router.state.location.search).get("sort")).toBe("title");
  await act(() => button(host, "Trước").click());
  expect(queries.at(-1)?.get("page")).toBe("2");
  expect(Object.fromEntries(new URLSearchParams(router.state.location.search))).toEqual({
    project_type: "AUDIO", page: "2", status: "READY", deleted: "true", sort: "title", q: "hop",
  });
});

it("preserves other filters when applying and clearing admin company and scope choices", async () => {
  const company: Company = {
    company_id: "sample-company", company_name: "Công ty mẫu", owner_user_id: "sample-owner",
    owner_name: "Chủ công ty mẫu", owner_email: "owner@example.test",
    member_count: 2, project_count: 3, created_at: user.created_at,
  };
  const { host, router, queries } = await mount(
    "/projects?scope=TEAM&page=3&status=READY&deleted=true&sort=title&q=hop", false,
    { ...user, user_role_code: "ADMIN" },
    path => {
      if (path.startsWith("/api/companies?")) return Response.json({ items: [company], total: 1 });
      if (path.startsWith("/api/projects?")) return Response.json({ items: projects, total: 61 });
      throw new Error(`Unexpected request: ${path}`);
    },
  );
  await change(host, "Lọc công ty", "sample-company");
  expect(Object.fromEntries(queries.at(-1)!)).toEqual({
    q: "hop", status: "READY", deleted: "true", page: "1", page_size: "20",
    scope: "TEAM", company_id: "sample-company",
  });
  await act(() => button(host, "Dự án cá nhân").click());
  expect(queries.at(-1)?.get("scope")).toBe("PERSONAL");
  expect(queries.at(-1)?.get("company_id")).toBe("sample-company");
  await change(host, "Lọc công ty", "");
  expect(new URLSearchParams(router.state.location.search).has("company_id")).toBe(false);
  expect(queries.at(-1)?.has("company_id")).toBe(false);
  await act(() => button(host, "Tất cả dự án").click());
  expect(Object.fromEntries(new URLSearchParams(router.state.location.search))).toEqual({
    page: "1", status: "READY", deleted: "true", sort: "title", q: "hop",
  });
  expect(Object.fromEntries(queries.at(-1)!)).toEqual({
    q: "hop", status: "READY", deleted: "true", page: "1", page_size: "20",
  });
});

it("does not load the admin company selector for a regular member", async () => {
  const requests: string[] = [];
  const { host } = await mount("/projects", false, user, path => {
    requests.push(path);
    return Response.json({ items: [], total: 0 });
  });
  expect(host.querySelector('[aria-label="Lọc công ty"]')).toBeNull();
  expect(requests.some(path => path.startsWith("/api/companies?"))).toBe(false);
});

it("ignores company filters on the admin's personal project list", async () => {
  const { host, queries } = await mount(
    "/my-projects?scope=TEAM&company_id=foreign&status=READY", true,
    { ...user, user_role_code: "ADMIN" },
  );
  expect(host.querySelector('[aria-label="Lọc công ty"]')).toBeNull();
  expect(Object.fromEntries(queries.at(-1)!)).toEqual({
    q: "", status: "READY", deleted: "false", page: "1", page_size: "20",
    scope: "PERSONAL", owned: "true",
  });
});
