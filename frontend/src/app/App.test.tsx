// @vitest-environment happy-dom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeAll, beforeEach, expect, it, vi } from "vitest";
import App from "./App";
import { api } from "../shared/api/client";
import type { Session } from "../shared/types";
import { waitForPage } from "../test/waitForPage";

(globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;

const session: Session = {
  access_token: "dashboard-test-token",
  user: {
    user_id: "u1", full_name: "Nguyễn Văn An", email: "an@example.test",
    user_role_code: "MEMBER", is_active: true, created_at: "2026-11-12T00:00:00Z",
  },
};
const project = {
  project_id: "recent-project", project_title: "Cuộc họp tuần", project_description: "",
  language_code: "vi", project_scope: "PERSONAL", company_id: null, company_name: null,
  project_type: "AUDIO", can_invite: true, project_status_code: "PROCESSING",
  owner_user_id: "u1", owner_name: "Nguyễn Văn An", created_at: "2026-11-10T00:00:00Z",
  updated_at: "2026-11-11T00:00:00Z", deleted_at: null, can_manage: true, can_edit: true,
  member_count: 3, media_kind: "ORIGINAL_AUDIO", progress_percent: 42,
};
const dashboard = {
  stats: { projects: 12, ready: 8, processing: 3, duration_ms: 3661000, storage_bytes: 1572864 },
  projects: [project],
  activities: Array.from({ length: 8 }, (_, index) => ({
    audit_log_id: `audit-${index}`, action_name: index === 7 ? "Hoạt động cũ hơn" : "Cập nhật dự án",
    entity_name: "Dự án", entity_id: "recent-project", occurred_at: "2026-11-11T12:00:00Z",
    full_name: index === 0 ? "Trần Bình" : null, change_detail: null,
  })),
};

let root: ReturnType<typeof createRoot> | undefined;
let host: HTMLDivElement;
let signedIn: boolean;
let fetchMock: ReturnType<typeof vi.fn>;
let dashboardResponse: typeof dashboard;

beforeAll(async () => {
  await Promise.all([
    import("../features/dashboard/DashboardPage"),
    import("../features/projects/ProjectsPage"),
    import("../features/auth/LoginPage"),
    import("../features/auth/LogoutPage"),
  ]);
});

beforeEach(() => {
  signedIn = true;
  dashboardResponse = dashboard;
  api.setSession(null);
  window.history.replaceState(null, "", "/");
  host = document.createElement("div");
  document.body.append(host);
  fetchMock = vi.fn(async (url: string) => {
    if (url === "/api/auth/refresh") return signedIn
      ? Response.json(session) : Response.json({ detail: "Phiên đã hết hạn." }, { status: 401 });
    if (url === "/api/dashboard") return Response.json(dashboardResponse);
    if (url.startsWith("/api/audit-logs?")) return Response.json({
      items: dashboardResponse.activities.slice(0, 7), total: dashboardResponse.activities.length, deletable_total: 0,
    });
    if (url.startsWith("/api/notifications?")) return Response.json({ items: [], total: 0 });
    if (url.startsWith("/api/projects?")) return Response.json({ items: [], total: 0 });
    throw new Error(`Unexpected API call: ${url}`);
  });
  vi.stubGlobal("fetch", fetchMock);
});

afterEach(async () => {
  if (root) await act(() => root!.unmount());
  root = undefined;
  api.setSession(null);
  vi.unstubAllGlobals();
  document.body.innerHTML = "";
});

async function mount(path = "/", state: unknown = null) {
  window.history.replaceState(state, "", path);
  root = createRoot(host);
  await act(async () => root!.render(<App />));
  await vi.waitFor(async () => {
    await act(async () => {});
    expect(host.querySelector("main h1, .auth-form")).not.toBeNull();
  });
}

async function fill(selector: string, value: string) {
  const input = host.querySelector<HTMLInputElement>(selector)!;
  expect(input).not.toBeNull();
  await act(() => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, value);
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
}

it("renders the seven latest activities as a list with machine-readable dates and system attribution", async () => {
  await mount();
  const entries = host.querySelectorAll(".activity-list > li");
  expect(entries).toHaveLength(7);
  expect(entries[0].querySelector("strong")?.textContent).toBe("Trần Bình");
  expect(entries[1].querySelector("strong")?.textContent).toBe("Hệ thống");
  expect(entries[0].querySelector("p")?.textContent).toBe("Cập nhật dự án · Dự án");
  expect(entries[0].querySelector("time")?.getAttribute("datetime")).toBe("2026-11-11T12:00:00Z");
  expect(entries[0].querySelector("time")?.textContent).toBe("11/11/2026");
  expect(host.querySelector(".activity-card")?.textContent).not.toContain("Hoạt động cũ hơn");
});

it("renders authenticated dashboard totals and keeps empty activity and project guidance", async () => {
  dashboardResponse = { ...dashboard, projects: [], activities: [] };
  await mount();
  expect(Array.from(host.querySelectorAll(".stat-value"), value => value.textContent))
    .toEqual(["12", "8", "3", "01:01:01"]);
  expect(host.querySelector(".dashboard-stats")?.textContent).toContain("Đã lưu 1.5 MB");
  expect(host.querySelector(".activity-empty")?.textContent).toContain("Chưa có hoạt động được ghi nhận.");
  expect(host.querySelector(".activity-list")).toBeNull();
  expect(host.querySelector(".empty p")?.textContent).toBe("Tạo dự án đầu tiên và thêm nội dung của bạn.");
  expect(host.querySelector(".empty a")?.getAttribute("href")).toBe("/projects");
  const request = fetchMock.mock.calls.find(([url]) => url === "/api/dashboard")!;
  expect(new Headers((request[1] as RequestInit).headers).get("Authorization"))
    .toBe("Bearer dashboard-test-token");
});

it("exposes recent project progress and member count with readable labels", async () => {
  await mount();
  const card = host.querySelector<HTMLAnchorElement>(".project-card")!;
  expect(card.getAttribute("href")).toBe("/projects/recent-project");
  expect(card.textContent).toContain("3 thành viên");
  expect(card.querySelector(".progress > span")?.getAttribute("style")).toContain("42%");
  const progress = card.querySelector('[role="progressbar"]');
  expect(progress?.getAttribute("aria-label")).toBe("Tiến độ Cuộc họp tuần");
  expect(progress?.getAttribute("aria-valuenow")).toBe("42");
  expect(progress?.getAttribute("aria-valuemin")).toBe("0");
  expect(progress?.getAttribute("aria-valuemax")).toBe("100");
});

it("keeps completed project cards free of active progress", async () => {
  dashboardResponse = { ...dashboard, projects: [{ ...project, project_status_code: "READY", progress_percent: 100 }] };
  await mount();
  const card = host.querySelector(".project-card")!;
  expect(card.textContent).toContain("Hoàn thành");
  expect(card.querySelector('[role="progressbar"]')).toBeNull();
  expect(card.querySelector(".progress")).toBeNull();
});

it("labels the current workspace section and exposes header search as a landmark", async () => {
  await mount("/my-projects");
  expect(host.querySelector("main h1")?.textContent).toBe("Dự án cá nhân");
  expect(host.querySelector(".topbar-current")?.textContent).toBe("Dự án cá nhân");
  expect(host.querySelector('form[role="search"] input')?.getAttribute("aria-label"))
    .toBe("Tìm kiếm nội dung bản chép lời");
  expect(host.querySelectorAll('nav a[aria-current="page"]')).toHaveLength(1);
});

it("preserves the protected query and fragment through login", async () => {
  signedIn = false;
  await mount("/my-projects?view=personal#latest");
  expect(window.location.pathname).toBe("/login");
  expect(window.history.state?.usr?.from).toBe("/my-projects?view=personal#latest");
  await fill('[name="email"]', session.user.email);
  await fill('input[autocomplete="current-password"]', "TestPassword123");
  fetchMock.mockResolvedValueOnce(Response.json(session));
  await act(async () => host.querySelector<HTMLFormElement>(".auth-form")!.requestSubmit());
  await waitForPage(host, "Dự án cá nhân");
  expect(window.location.pathname + window.location.search + window.location.hash)
    .toBe("/my-projects?view=personal#latest");
});

it("preserves the workspace fragment when logout is cancelled", async () => {
  await mount("/my-projects?view=personal#latest");
  await act(async () => host.querySelector<HTMLAnchorElement>('a[aria-label="Đăng xuất"]')!.click());
  await waitForPage(host, "Xác nhận đăng xuất");
  const cancel = Array.from(host.querySelectorAll("button")).find(button => button.textContent === "Hủy")!;
  await act(async () => cancel.click());
  await waitForPage(host, "Dự án cá nhân");
  expect(window.location.pathname + window.location.search + window.location.hash)
    .toBe("/my-projects?view=personal#latest");
});

it("traps mobile menu focus and restores scrolling when a destination closes it", async () => {
  vi.stubGlobal("matchMedia", () => ({ matches: true, addEventListener() {}, removeEventListener() {} }));
  await mount();
  const sidebar = host.querySelector<HTMLElement>(".sidebar")!;
  const menu = host.querySelector<HTMLButtonElement>('[aria-label="Mở menu"]')!;
  expect(sidebar.hasAttribute("inert")).toBe(true);
  await act(() => menu.click());
  expect(sidebar.getAttribute("role")).toBe("dialog");
  expect(host.querySelector(".app-main")?.hasAttribute("inert")).toBe(true);
  expect(document.body.style.overflow).toBe("hidden");
  const controls = Array.from(sidebar.querySelectorAll<HTMLElement>('a[href], button:not(:disabled)'));
  controls.at(-1)!.focus();
  await act(() => document.dispatchEvent(new KeyboardEvent("keydown", { key: "Tab", bubbles: true })));
  expect(document.activeElement).toBe(controls[0]);
  await act(() => document.dispatchEvent(new KeyboardEvent("keydown", { key: "Tab", shiftKey: true, bubbles: true })));
  expect(document.activeElement).toBe(controls.at(-1));
  await act(async () => sidebar.querySelector<HTMLAnchorElement>('nav a[href="/my-projects"]')!.click());
  await waitForPage(host, "Dự án cá nhân");
  expect(sidebar.hasAttribute("inert")).toBe(true);
  expect(host.querySelector(".app-main")?.hasAttribute("inert")).toBe(false);
  expect(host.querySelector(".sidebar-backdrop")).toBeNull();
  expect(document.body.style.overflow).toBe("");
  expect(document.activeElement).toBe(menu);
});

it("returns an already authenticated visitor to the protected destination", async () => {
  await mount("/login", { usr: { from: "/my-projects?view=personal#latest" } });
  await waitForPage(host, "Dự án cá nhân");
  expect(window.location.pathname + window.location.search + window.location.hash)
    .toBe("/my-projects?view=personal#latest");
});

it.each([false, true])("locks all form inputs while an auth request is pending (register=%s)", async (register) => {
  signedIn = false;
  await mount("/login");
  if (register) {
    await act(() => host.querySelector<HTMLButtonElement>(".auth-switch button")!.click());
    await fill('[name="full_name"]', session.user.full_name);
  }
  await fill('[name="email"]', session.user.email);
  await fill('input[type="password"]', "TestPassword123");
  if (register) await fill('label:last-of-type input', "TestPassword123");
  let finish!: (response: Response) => void;
  fetchMock.mockImplementationOnce(() => new Promise<Response>(resolve => { finish = resolve; }));
  await act(() => host.querySelector<HTMLFormElement>(".auth-form")!.requestSubmit());
  try {
    expect(Array.from(host.querySelectorAll<HTMLInputElement>(".auth-form input"), input => input.disabled))
      .toEqual(register ? [true, true, true, true] : [true, true]);
    expect(host.querySelector<HTMLButtonElement>(".auth-switch button")?.disabled).toBe(true);
  } finally {
    await act(async () => finish(Response.json({ detail: "Thử lại sau." }, { status: 503 })));
  }
  expect(Array.from(host.querySelectorAll<HTMLInputElement>(".auth-form input")).every(input => !input.disabled)).toBe(true);
});
