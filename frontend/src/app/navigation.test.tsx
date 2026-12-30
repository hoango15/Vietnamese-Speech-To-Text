// @vitest-environment happy-dom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, expect, it, vi } from "vitest";
import App from "./App";
import { waitForPage } from "../test/waitForPage";
import type { Role, User } from "../shared/types";

(globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;
const roots: ReturnType<typeof createRoot>[] = [];
const requests: { url: string; method: string; body: unknown }[] = [];
let role: Role = "MEMBER";
let workspaceSeason = "default";
let createFails = false;
let notificationRead = false;
let minutesTagged = false;
let logoutFails = false;
let logoutExpired = false;
let refreshFails: "network" | "server" | null = null;
let transcriptReady = false;
const baseUser: User = {
  user_id: "u1", full_name: "Nguyễn An", email: "an@example.com",
  user_role_code: "MEMBER", is_active: true, created_at: "2026-11-02T00:00:00Z",
};
const project = {
  project_id: "p-new", project_title: "Buổi họp mới", project_description: "", language_code: "vi",
  project_status_code: "DRAFT", owner_user_id: "u1", owner_name: "Nguyễn An", member_count: 0,
  can_edit: true, can_manage: true, deleted_at: null,
  created_at: "2026-11-02T00:00:00Z", updated_at: "2026-11-02T00:00:00Z",
};
afterEach(async () => {
  for (const root of roots) await act(() => root.unmount());
  roots.length = 0;
  document.body.innerHTML = "";
  requests.length = 0;
  role = "MEMBER";
  workspaceSeason = "default";
  createFails = false;
  notificationRead = false;
  minutesTagged = false;
  logoutFails = false;
  logoutExpired = false;
  refreshFails = null;
  transcriptReady = false;
  window.history.replaceState(null, "", "/");
  localStorage.removeItem("thanh-am:season-choice");
  localStorage.removeItem("thanh-am:theme");
  localStorage.removeItem("thanh-am:collapsed-nav");
  vi.unstubAllGlobals();
});
async function mount(url: string) {
  vi.stubGlobal("fetch", async (input: string, options: RequestInit) => {
    const method = options.method ?? "GET";
    const body = options.body ? JSON.parse(options.body as string) : null;
    requests.push({ url: input, method, body });
    const user = { ...baseUser, user_role_code: role, company_id: role === "COMPANY_OWNER" ? "company-1" : null };
    if (input === "/api/dashboard") return Response.json({
      stats: { projects: 0, ready: 0, processing: 0, duration_ms: 0, storage_bytes: 0 }, projects: [], activities: [],
    });
    if (input === "/api/payments/resources") return Response.json({
      enabled: true, free_daily_limit: 3, free_max_minutes: 50, free_used: 1, free_remaining: 2,
      personal: { wallet_id: "wallet-1", balance: 40000, can_topup: true }, company: null,
    });
    if (input === "/api/auth/refresh") {
      if (refreshFails === "network") throw new TypeError("Failed to fetch");
      if (refreshFails === "server") return Response.json({ detail: "Refresh unavailable" }, { status: 503 });
      logoutExpired = false;
      return Response.json({ access_token: "token", user });
    }
    if (input === "/api/auth/logout" && logoutExpired) return Response.json({ detail: "expired" }, { status: 401 });
    if (input === "/api/auth/logout") return logoutFails ? Response.json({ detail: "Không thể đăng xuất lúc này" }, { status: 503 }) : Response.json({ ok: true });
    if (input === "/api/users/me" && method === "PATCH") return Response.json({ ...user, ...body });
    if (input === "/api/organizations/current") return Response.json({ organization_id: "o1", organization_name: "Studio", season: workspaceSeason });
    if (input.startsWith("/api/notifications?")) return Response.json({ items: [{
      notification_id: "n1", title: "Bản ghi đã sẵn sàng", body: "Đã hoàn tất xử lý",
      project_id: "p-new", is_read: notificationRead, created_at: "2026-11-02T00:00:00Z",
    }, ...(minutesTagged ? [{
      notification_id: "n2", title: "Bạn được gắn thẻ trong biên bản", body: "Buổi họp mới",
      project_id: "p-new", is_read: false, created_at: "2026-11-02T00:01:00Z",
    }] : [])], total: minutesTagged ? 2 : 1 });
    if (input === "/api/notifications/n1" && method === "PATCH") { notificationRead = true; return Response.json({ ok: true }); }
    if (input.startsWith("/api/users?")) return Response.json({ items: [user], total: 1 });
    if (input === "/api/system/stats") return Response.json({ users: 1, active_users: 1, projects: 0, storage_bytes: 0 });
    if (input === "/api/admin/overview") return Response.json({ stats: { users: 1, active_users: 1, projects: 0, files: 0, exports: 0, storage_bytes: 0, export_bytes: 0 }, daily_jobs: [], job_statuses: [], activities: [], time_zone: "UTC" });
    if (input === "/api/system/capabilities") return Response.json({ asr: false, ocr: true, diarization: false, llm: false, asr_model: "base", max_upload_bytes: 100000 });
    const glossary = { glossary_id: "glossary-qa", glossary_name: "Tên sản phẩm",
      company_id: role === "COMPANY_OWNER" ? "company-1" : null, terms: [
      { glossary_term_id: "term-1", canonical_text: "Thanh Âm", aliases: ["thanh am", "ThanhÂm"] },
      { glossary_term_id: "term-2", canonical_text: "Thuật ngữ khác", aliases: [] },
    ] };
    if (input === "/api/glossaries/glossary-qa") return Response.json(glossary);
    if (input.startsWith("/api/glossaries?")) {
      const glossaryParams = new URL(input, location.origin).searchParams;
      if (glossaryParams.get("q") === "thanh am") return Response.json({
        items: [{ ...glossary, company_id: glossaryParams.get("scope") === "global" ? null : glossary.company_id }], total: 1,
      });
    }
    const result = { ...project, project_scope: role === "MEMBER" ? "PERSONAL" : "TEAM",
      project_type: role === "MEMBER" ? "VIDEO" : null, can_invite: role !== "MEMBER" };
    if (input === "/api/projects" && method === "POST") return createFails
      ? Response.json({ detail: "Chưa tạo được dự án" }, { status: 503 }) : Response.json({ ...result, ...body });
    if (input === "/api/projects/p-new") return Response.json(result);
    if (input.split("?")[0].endsWith("/transcripts/current")) return transcriptReady ? Response.json({ transcript_id: "t1", project_id: "p-new", revision: 1, version_no: 1, speakers: [],
      segments: [{ segment_id: "s1", segment_no: 1, start_ms: 0, end_ms: 1000, segment_text: "Nội dung đã lưu", speaker_id: null }] }) : Response.json({ detail: "Chưa có transcript" }, { status: 404 });
    return Response.json({ items: [], total: 0 });
  });
  window.history.replaceState(null, "", url);
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  roots.push(root);
  await act(async () => root.render(<App />));
  await waitForPage(host);
  return host;
}
async function input(element: HTMLInputElement, value: string) {
  await act(() => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(element, value);
    element.dispatchEvent(new Event("input", { bubbles: true }));
  });
}
function tab(host: HTMLElement, label: string) {
  return [...host.querySelectorAll<HTMLButtonElement>('[role="tab"]')].find(item => item.textContent === label);
}

it("opens logout confirmation without ending the session and cancels to the previous page", async () => {
  const host = await mount("/profile");
  await act(() => host.querySelector<HTMLAnchorElement>('[aria-label="Đăng xuất"]')!.click());
  await waitForPage(host, "Xác nhận đăng xuất");
  expect(window.location.pathname).toBe("/logout");
  expect(requests.filter(request => request.url === "/api/auth/logout")).toHaveLength(0);
  expect(host.textContent).toContain("Xác nhận đăng xuất");
  await act(() => [...host.querySelectorAll("button")].find(button => button.textContent === "Hủy")!.click());
  expect(window.location.pathname).toBe("/profile");
});

it("keeps the session after a logout network error and completes after retry", async () => {
  logoutFails = true;
  const host = await mount("/logout");
  expect(requests.filter(request => request.url === "/api/auth/logout")).toHaveLength(0);
  await act(async () => [...host.querySelectorAll("button")].find(button => button.textContent === "Đăng xuất")!.click());
  expect(host.textContent).toContain("Không thể đăng xuất lúc này");
  expect(host.textContent).toContain("Xác nhận đăng xuất");
  logoutFails = false;
  await act(async () => [...host.querySelectorAll("button")].find(button => button.textContent === "Đăng xuất")!.click());
  expect(host.textContent).toContain("Đã đăng xuất");
});

it("refreshes expired access before confirming server logout", async () => {
  const host = await mount("/logout");
  logoutExpired = true;
  await act(async () => [...host.querySelectorAll("button")].find(button => button.textContent === "Đăng xuất")!.click());
  expect(requests.filter(request => request.url === "/api/auth/logout")).toHaveLength(2);
  expect(requests.filter(request => request.url === "/api/auth/refresh")).toHaveLength(2);
  expect(host.textContent).toContain("Đã đăng xuất");
});

it.each(["network", "server"] as const)("keeps logout retryable when access expired and refresh fails: %s", async failure => {
  const host = await mount("/logout");
  logoutExpired = true;
  refreshFails = failure;
  await act(async () => [...host.querySelectorAll("button")].find(button => button.textContent === "Đăng xuất")!.click());
  expect(host.textContent).toContain("Xác nhận đăng xuất");
  expect(host.querySelector('[role="alert"]')).not.toBeNull();
  expect(host.textContent).not.toContain("Đã đăng xuất");
  refreshFails = null;
  await act(async () => [...host.querySelectorAll("button")].find(button => button.textContent === "Đăng xuất")!.click());
  expect(host.textContent).toContain("Đã đăng xuất");
  expect(requests.filter(request => request.url === "/api/auth/logout")).toHaveLength(3);
});

it("keeps the transcript draft when logout navigation is declined", async () => {
  transcriptReady = true;
  vi.stubGlobal("confirm", () => false);
  const host = await mount("/projects/p-new");
  const text = host.querySelector<HTMLTextAreaElement>("#segment-0")!;
  await act(() => {
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(text, "Bản nháp chưa lưu");
    text.dispatchEvent(new Event("input", { bubbles: true }));
  });
  await act(async () => host.querySelector<HTMLAnchorElement>('[aria-label="Đăng xuất"]')!.click());
  expect(window.location.pathname).toBe("/projects/p-new");
  expect(host.querySelector<HTMLTextAreaElement>("#segment-0")?.value).toBe("Bản nháp chưa lưu");
  expect(requests.filter(request => request.url === "/api/auth/logout")).toHaveLength(0);
});
it.each([
  ["/", "Tổng quan"], ["/projects", "Dự án"], ["/files", "Tất cả tệp đã tạo"],
  ["/my-projects", "Dự án cá nhân"],
  ["/library/minutes", "Biên bản cuộc họp"], ["/library/subtitles", "Thư viện phụ đề"],
  ["/glossaries", "Từ điển thuật ngữ"], ["/notifications", "Thông báo"],
  ["/admin", "Quản trị hệ thống"],
])("opens %s through its registered route", async (url, title) => {
  role = "ADMIN";
  const host = await mount(url);
  expect(host.querySelector("main h1")?.textContent).toBe(title);
  expect(host.textContent).not.toContain("Unexpected Application Error");
});
it("shows the missing-page state for an unknown library route", async () => {
  const host = await mount("/library/unknown");
  expect(host.textContent).toContain("Không tìm thấy trang");
  expect(requests.some(request => request.url.startsWith("/api/library/"))).toBe(false);
});
it("searches transcript content from the header and exposes the search route in navigation", async () => {
  const host = await mount("/projects");
  const search = host.querySelector<HTMLInputElement>(".top-search input")!;
  await input(search, "  kế hoạch & 50%  ");
  await act(async () => search.form!.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })));
  await waitForPage(host, "Tìm kiếm nội dung");
  expect(window.location.pathname).toBe("/search");
  expect(new URLSearchParams(window.location.search).get("q")).toBe("kế hoạch & 50%");
  expect(requests.some(item => item.url === "/api/search?q=k%E1%BA%BF%20ho%E1%BA%A1ch%20%26%2050%25&page=1&page_size=20")).toBe(true);
  expect(host.querySelector("main h1")?.textContent).toBe("Tìm kiếm nội dung");
  expect(host.querySelector('nav a[href="/search"]')?.getAttribute("aria-current")).toBe("page");
  expect(search.maxLength).toBe(300);
});
it("opens a separate profile screen and saves the authenticated user's name", async () => {
  const host = await mount("/profile");
  expect(host.querySelector("h1")?.textContent).toBe("Hồ sơ cá nhân");
  expect(host.querySelector(".wallet-balances")?.textContent).toContain("40.000");
  const name = host.querySelector<HTMLInputElement>('input[name="full_name"]')!;
  await input(name, "Nguyễn Minh An");
  await act(async () => name.form!.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })));
  expect(requests.find(item => item.url === "/api/users/me" && item.method === "PATCH")?.body).toEqual({ full_name: "Nguyễn Minh An" });
  expect(host.querySelector(".sidebar-user")?.textContent).toContain("Nguyễn Minh An");
});
it("redirects retired workspace settings to the dashboard and removes its navigation item", async () => {
  const host = await mount("/settings");
  expect(window.location.pathname).toBe("/");
  expect(host.querySelector('aside a[href="/settings"]')).toBeNull();
});
it("hides the closed mobile menu from focus and restores focus after Escape", async () => {
  vi.stubGlobal("matchMedia", () => ({ matches: true, addEventListener() {}, removeEventListener() {} }));
  const host = await mount("/profile");
  const sidebar = host.querySelector<HTMLElement>(".sidebar")!;
  const menu = host.querySelector<HTMLButtonElement>('[aria-label="Mở menu"]')!;
  expect(sidebar.hasAttribute("inert")).toBe(true);
  await act(() => menu.click());
  expect(sidebar.hasAttribute("inert")).toBe(false);
  expect(menu.getAttribute("aria-expanded")).toBe("true");
  expect(sidebar.contains(document.activeElement)).toBe(true);
  await act(() => document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })));
  expect(sidebar.hasAttribute("inert")).toBe(true);
  expect(document.activeElement).toBe(menu);
});
it("redirects legacy notification links and supports marking notifications read", async () => {
  const host = await mount("/settings?tab=notifications");
  expect(window.location.pathname).toBe("/notifications");
  expect(requests.filter(item => item.url.startsWith("/api/users?") || item.url === "/api/system/stats")).toHaveLength(0);
  expect(host.querySelector('[aria-label="Tạo dự án mới"]')).not.toBeNull();
  expect(host.textContent).toContain("Bản ghi đã sẵn sàng");
  const read = [...host.querySelectorAll<HTMLButtonElement>("main button")].find(item => item.textContent === "Đánh dấu đã đọc");
  await act(async () => read!.click());
  expect(requests.find(item => item.url === "/api/notifications/n1")?.body).toEqual({ is_read: true });
  expect([...host.querySelectorAll("main button")].some(item => item.textContent === "Đánh dấu đã đọc")).toBe(false);
  expect(host.querySelector('[aria-label="Thông báo, 1 chưa đọc"]')).toBeNull();
});
it("previews unread notifications and updates the counter after marking one read", async () => {
  const host = await mount("/");
  const bell = host.querySelector<HTMLButtonElement>(".notification-button")!;
  expect(bell.querySelector(".inbox-count")?.textContent).toBe("1");
  await act(async () => bell.click());
  expect(host.querySelector(".inbox-row strong")?.textContent).toBe("Bản ghi đã sẵn sàng");
  expect(host.querySelector(".inbox-all")?.getAttribute("href")).toBe("/notifications");
  await act(async () => host.querySelector<HTMLButtonElement>(".inbox-row button")!.click());
  expect(bell.querySelector(".inbox-count")).toBeNull();
  await act(() => document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" })));
  expect(bell.getAttribute("aria-expanded")).toBe("false");
});
it("shows a toast once when a new minutes notification arrives", async () => {
  const host = await mount("/");
  expect(host.querySelector(".toast")).toBeNull();
  minutesTagged = true;
  await act(() => window.dispatchEvent(new Event("focus")));
  expect(host.querySelector(".toast")?.textContent).toContain("Bạn được gắn thẻ trong biên bản");
  await act(() => host.querySelector<HTMLButtonElement>('[aria-label="Đóng thông báo"]')!.click());
  await act(() => window.dispatchEvent(new Event("focus")));
  expect(host.querySelector(".toast")).toBeNull();
});
it("restores and toggles the workspace theme", async () => {
  localStorage.setItem("thanh-am:theme", "dark");
  const host = await mount("/");
  const toggle = host.querySelector<HTMLButtonElement>('[aria-label="Chế độ tối"]')!;
  expect(toggle.getAttribute("aria-pressed")).toBe("true");
  expect(document.documentElement.dataset.theme).toBe("dark");
  await act(() => toggle.click());
  expect(toggle.getAttribute("aria-pressed")).toBe("false");
  expect(document.documentElement.dataset.theme).toBe("light");
  expect(localStorage.getItem("thanh-am:theme")).toBe("light");
});
it("keeps user management accessible in the administration sidebar", async () => {
  role = "ADMIN";
  const host = await mount("/admin");
  expect(host.querySelector('[aria-label="Vai trò Nguyễn An"]')).toBeNull();
  const management = host.querySelector<HTMLAnchorElement>('aside a[href="/admin/users"]');
  expect(management).not.toBeNull();
  await act(async () => management!.click());
  expect(host.querySelector('[aria-label="Vai trò Nguyễn An"]')).not.toBeNull();
  expect(host.querySelectorAll("h1")).toHaveLength(1);
});
it("routes company owners to their company without account administration controls", async () => {
  role = "COMPANY_OWNER";
  const host = await mount("/admin");
  expect(host.querySelector("h1")?.textContent).toBe("Quản trị công ty");
  expect(tab(host, "Người dùng")).toBeUndefined();
  expect(tab(host, "Nhật ký hoạt động")).toBeUndefined();
  expect(requests.some(item => item.url.startsWith("/api/users?"))).toBe(false);
});
it.each(["VIDEO", "IMAGE", "LECTURE", "AUDIO"])("lets a member create a private %s project from the header", async (kind) => {
  const host = await mount("/projects");
  const create = host.querySelector<HTMLButtonElement>('[aria-label="Tạo dự án mới"]');
  expect(create).not.toBeNull();
  await act(() => create!.click());
  const name = host.querySelector<HTMLInputElement>('dialog input[name="project_title"]')!;
  await input(name, "Dự án riêng của tôi");
  const type = host.querySelector<HTMLSelectElement>('dialog select[name="project_type"]');
  expect(type).not.toBeNull();
  expect(type!.value).toBe("VIDEO");
  await act(() => { type!.value = kind; type!.dispatchEvent(new Event("change", { bubbles: true })); });
  await act(async () => name.form!.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })));
  expect(requests.find(item => item.url === "/api/projects" && item.method === "POST")?.body).toEqual({
    project_title: "Dự án riêng của tôi", project_description: "", language_code: "vi",
    project_scope: "PERSONAL", project_type: kind,
  });
  expect(window.location.pathname).toBe("/projects/p-new");
  await act(() => tab(host, "Thành viên")!.click());
  expect(host.querySelector('input[name="email"]')).toBeNull();
  expect(host.textContent).toContain("Dự án cá nhân");
});
it("keeps project creation hidden for a viewer", async () => {
  role = "VIEWER";
  const host = await mount("/projects");
  expect(host.querySelector('[aria-label="Tạo dự án mới"]')).toBeNull();
  expect([...host.querySelectorAll("main button")].some(button => button.textContent?.trim() === "Tạo dự án")).toBe(false);
});
it("does not expose glossary management to a member who can create personal projects", async () => {
  const host = await mount("/glossaries");
  expect(host.querySelector('[aria-label="Tạo dự án mới"]')).not.toBeNull();
  expect(host.querySelector('input[name="name"]')).toBeNull();
});
it("lets a company owner manage company glossaries and browse shared glossaries", async () => {
  role = "COMPANY_OWNER";
  const host = await mount("/glossaries");
  expect(host.querySelector('input[name="name"]')).not.toBeNull();
  await input(host.querySelector('[aria-label="Tìm từ điển hoặc thuật ngữ"]')!, "thanh am");
  expect(host.querySelector(".term-form input[name=text]")).not.toBeNull();
  expect(host.querySelector('[aria-label="Xóa từ điển"]')).not.toBeNull();
  expect(requests.some(item => item.url.includes("scope=company"))).toBe(true);
  const shared = [...host.querySelectorAll("button")].find(button => button.textContent === "Từ điển dùng chung")!;
  await act(async () => shared.click());
  expect(requests.some(item => item.url.includes("scope=global"))).toBe(true);
  expect(host.querySelector('input[name="name"]')).toBeNull();
  expect(host.querySelector(".term-form")).toBeNull();
});
it("finds a glossary by an alias and displays the matching term and its variants", async () => {
  const host = await mount("/glossaries");
  await input(host.querySelector('[aria-label="Tìm từ điển hoặc thuật ngữ"]')!, "thanh am");
  await waitForPage(host, "Từ điển thuật ngữ");
  expect(host.querySelector(".glossary-content h2")?.textContent).toBe("Tên sản phẩm");
  expect(host.querySelector(".terms")?.textContent).toContain("Thanh Âm");
  expect(host.querySelector(".terms")?.textContent).toContain("thanh am, ThanhÂm");
  expect(host.querySelector(".terms")?.textContent).not.toContain("Thuật ngữ khác");
});
it("keeps failed quick creation editable and opens the project returned by a successful retry", async () => {
  role = "COMPANY_OWNER";
  createFails = true;
  const host = await mount("/files");
  const create = host.querySelector<HTMLButtonElement>('[aria-label="Tạo dự án mới"]');
  expect(create).not.toBeNull();
  await act(() => create!.click());
  const name = host.querySelector<HTMLInputElement>('dialog input[name="project_title"]')!;
  await input(name, "Buổi họp mới");
  const form = name.form!;
  await act(async () => form.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })));
  expect(window.location.pathname).toBe("/files");
  expect(host.querySelector<HTMLInputElement>('dialog input[name="project_title"]')?.value).toBe("Buổi họp mới");
  expect(host.textContent).toContain("Chưa tạo được dự án");
  createFails = false;
  await act(async () => form.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })));
  expect(window.location.pathname).toBe("/projects/p-new");
  expect(host.querySelector("dialog")).toBeNull();
  expect(host.querySelector('input[type="file"]')).not.toBeNull();
});


it("collapses desktop navigation while keeping destinations and their labels", async () => {
  const host = await mount("/profile");
  const toggle = host.querySelector<HTMLButtonElement>('[aria-label="Thu gọn menu"]')!;
  await act(() => toggle.click());
  expect(host.querySelector(".app.nav-collapsed")).toBeTruthy();
  expect(toggle.getAttribute("aria-expanded")).toBe("false");
  expect(host.querySelector('.sidebar a[href="/files"]')?.getAttribute("title")).toBe("Kho tệp");
  expect(localStorage.getItem("thanh-am:collapsed-nav")).toBe("1");
  await act(() => toggle.click());
  expect(host.querySelector(".nav-collapsed")).toBeNull();
  expect(toggle.getAttribute("aria-expanded")).toBe("true");
});

it.each(["MEMBER", "COMPANY_OWNER", "VIEWER", "MANAGER"] as const)("applies the admin's Tết setting for %s despite a stale personal choice", async value => {
  role = value;
  workspaceSeason = "tet";
  localStorage.setItem("thanh-am:season-choice", "christmas");
  const host = await mount("/");
  expect(host.querySelector('.season-picker, .season-settings, a[href="/admin/system"]')).toBeNull();
  expect(document.documentElement.dataset.season).toBe("tet");
  expect(host.querySelector(".season-banner")?.textContent).toContain("Chúc mừng năm mới");
  workspaceSeason = "christmas";
  await act(() => window.dispatchEvent(new Event("focus")));
  expect(host.querySelector(".app")?.getAttribute("data-season")).toBe("christmas");
  expect(host.querySelector(".season-banner")?.textContent).toContain("Giáng sinh an lành");
});
