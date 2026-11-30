// @vitest-environment happy-dom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { createMemoryRouter, RouterProvider } from "react-router-dom";
import { afterEach, expect, it, vi } from "vitest";
import { ProjectsPage } from "./ProjectsPage";
import { AuthContext } from "../auth/AuthProvider";
import { NoticeProvider } from "../../shared/ui/NoticeProvider";
import { api } from "../../shared/api/client";
import type { Project, User } from "../../shared/types";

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
