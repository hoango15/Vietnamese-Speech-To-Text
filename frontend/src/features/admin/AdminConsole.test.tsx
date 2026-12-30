// @vitest-environment happy-dom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, expect, it, vi } from "vitest";
import App from "../../app/App";
import { waitForPage } from "../../test/waitForPage";
import { api } from "../../shared/api/client";

(globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;
let root: ReturnType<typeof createRoot>;
let requests: string[] = [];
let status = "FAILED";
const job = () => ({ job_id: "j1", project_id: "p1", project_title: "Họp quý", media_file_id: "m1", job_kind: "TRANSCRIBE", job_status_code: status, progress_percent: 42, created_at: "2026-11-04T00:00:00Z", error_message: "Lỗi nhận dạng", stages: [] });
afterEach(async () => {
  if (root) await act(() => root.unmount());
  document.body.innerHTML = ""; vi.unstubAllGlobals(); requests = []; status = "FAILED";
  vi.restoreAllMocks();
});
async function mount(path = "/admin", role = "ADMIN") {
  let season = "default";
  vi.stubGlobal("fetch", async (url: string, options: RequestInit) => {
    if (url === "/api/organizations/current/season" && options.method === "PATCH") {
      season = JSON.parse(String(options.body)).season;
      return Response.json({ season });
    }
    requests.push(url);
    if (url.startsWith("/api/users?")) return Response.json({ total: 4, items:
      ["MEMBER","COMPANY_OWNER","ADMIN","VIEWER"].map((role, i) => ({
        user_id: "u"+i, user_role_code: role, full_name: role, is_active: i !== 3,
        email: role+"@example.com", created_at:"2026-01-01T00:00:00Z",
      })) });
    if (url === "/api/auth/refresh") return Response.json({ access_token: "token", user: { user_id: "a1", full_name: "Admin", email: "admin@test.vn", user_role_code: role } });
    if (url === "/api/organizations/current") return Response.json({ organization_name: "Công ty Việt", organization_id: "o1", season });
    if (url === "/api/admin/overview") return Response.json({ stats: { users: 12, active_users: 9, projects: 7, files: 4, exports: 2, storage_bytes: 2048, export_bytes: 100 }, daily_jobs: [{ day: "2026-11-04", total: 5, succeeded: 3, failed: 1 }], job_statuses: [{ job_status_code: "FAILED", total: 1 }], activities: [], time_zone: "UTC" });
    if (url.startsWith("/api/admin/jobs")) return Response.json({ items: [job()], total: 41 });
    if (url === "/api/jobs/j1/retry" && options.method === "POST") { status = "QUEUED"; return Response.json(job()); }
    if (url === "/api/jobs/j1/cancel" && options.method === "POST") { status = "CANCELED"; return Response.json(job()); }
    if (url === "/api/jobs/j1") return Response.json(job());
    if (url === "/api/jobs/j1/logs") return Response.json({ items: [{ job_event_id: 1, event_type: "FAILED", event_payload: { error: "GPU ngắt" }, occurred_at: "2026-11-04T00:00:00Z" }], total: 1 });
    if (url.startsWith("/api/admin/uploads")) return Response.json({ items: [{ upload_id: "u1", project_id: "p1", project_title: "Họp quý", file_name: "nguon.wav", upload_status_code: "UPLOADING", expected_size_bytes: 100, uploaded_size_bytes: 25, created_at: "2026-11-04T00:00:00Z" }], total: 1 });
    if (url.startsWith("/api/admin/audit")) return Response.json({ items: [{ audit_log_id: "l1", full_name: "Bình", action_name: "CREATE", entity_name: "project", entity_id: "p1", occurred_at: "2026-11-04T00:00:00Z" }], total: 21 });
    if (url === "/api/admin/system") return Response.json({ services: { api: { status: "ok" }, database: { status: "ok" }, redis: { status: "error", detail: "Không kết nối được hàng đợi Redis." }, worker: { status: "unknown" }, storage: { status: "ok", free_bytes: 1024, total_bytes: 2048 } }, capabilities: { asr: true, ocr: true, diarization: true, asr_provider: "colab", text_provider: "local", asr_model: "colab-whisper", max_upload_bytes: 1024 } });
    if (url === "/api/dashboard") return Response.json({ stats: {}, projects: [], activities: [] });
    return Response.json({ items: [], total: 0 });
  });
  window.history.replaceState(null, "", path);
  const host = document.createElement("div"); document.body.append(host); root = createRoot(host);
  await act(async () => root.render(<App />)); await waitForPage(host); return host;
}
function button(label: string) { return [...document.querySelectorAll<HTMLButtonElement>("button")].find(b => b.textContent === label)!; }
async function change(element: HTMLSelectElement, value: string) {
  await act(() => { Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, "value")!.set!.call(element, value); element.dispatchEvent(new Event("change", { bubbles: true })); });
}
it("renders real overview metrics and navigation to the available admin pages", async () => {
  const host = await mount();
  expect(host.querySelector("h1")?.textContent).toBe("Quản trị hệ thống");
  expect(host.querySelector("main")?.textContent).toContain("12");
  for (const path of ["", "/projects", "/files", "/jobs", "/glossaries", "/users", "/companies", "/resources", "/audit-logs", "/system"])
    expect(host.querySelector(`aside a[href="/admin${path}"]`)).not.toBeNull();
  expect(host.querySelector('[aria-label="Tác vụ trong 7 ngày"]')).not.toBeNull();
});
it("redirects the retired organization page to the admin overview", async () => {
  const host = await mount("/admin/organization");
  expect(window.location.pathname).toBe("/admin");
  expect(host.querySelector("h1")?.textContent).toBe("Quản trị hệ thống");
  expect(host.querySelector('aside a[href="/admin/organization"]')).toBeNull();
});
it("keeps job filters in the URL, resets page and supports retry/cancel with logs", async () => {
  const host = await mount("/admin/jobs?status=FAILED&page=2");
  expect(host.querySelector('select[aria-label="Trạng thái tác vụ"]')?.getAttribute("aria-label")).toBeDefined();
  await change(host.querySelector<HTMLSelectElement>('[aria-label="Loại tác vụ"]')!, "TRANSCRIBE");
  expect(new URLSearchParams(window.location.search).get("page")).toBe("1");
  expect(requests.at(-1)).toContain("kind=TRANSCRIBE");
  await act(() => button("Chi tiết").click());
  expect(document.querySelector("dialog")?.textContent).toContain("GPU ngắt");
  await act(() => button("Thử lại").click());
  expect(document.querySelector("dialog")?.textContent).toContain("Hủy xử lý");
  await act(() => button("Hủy xử lý").click());
  expect(document.querySelector("dialog")?.textContent).not.toContain("Thử lại");
});
it("downloads the selected job's log file", async () => {
  const download = vi.spyOn(api, "download").mockResolvedValue(undefined);
  await mount("/admin/jobs");
  await act(async () => button("Chi tiết").click());
  await act(async () => button("Tải nhật ký").click());
  expect(download).toHaveBeenCalledWith("/jobs/j1/logs/download", "nhat-ky-tac-vu-j1.json");
});

it("shows upload byte progress and paginates filtered audit records", async () => {
  const host = await mount("/admin/files?tab=uploads");
  expect(host.querySelector("main")?.textContent).toContain("nguon.wav");
  expect(host.querySelector('[role="progressbar"]')?.getAttribute("aria-valuenow")).toBe("25");
  await act(() => host.querySelector<HTMLAnchorElement>('aside a[href="/admin/audit-logs"]')!.click());
  expect(host.querySelector("main")?.textContent).toContain("Bình");
  await act(() => button("Sau").click());
  await change(host.querySelector<HTMLSelectElement>('[aria-label="Tài nguyên nhật ký"]')!, "project");
  expect(new URLSearchParams(window.location.search).get("page")).toBe("1");
});
it("shows unavailable service states without fabricated GPU metrics", async () => {
  const host = await mount("/admin/system");
  expect(host.querySelector("main")?.textContent).toContain("Không kết nối được hàng đợi Redis.");
  expect(host.querySelector("main")?.textContent).toContain("colab");
  expect(host.querySelector("main")?.textContent).not.toContain("NVIDIA");
});
it.each(["COMPANY_OWNER", "MANAGER", "MEMBER", "VIEWER"])("guards console child URLs for %s", async role => {
  await mount("/admin/system", role);
  expect(window.location.pathname).toBe(role === "COMPANY_OWNER" ? "/company" : "/");
  expect(requests.some(p => p.startsWith("/api/admin/"))).toBe(false);
});
it.each(["/admin", "/admin/users", "/admin/companies"])("replaces legacy owner URL %s with company management", async path => {
  const replace = vi.spyOn(window.history, "replaceState");
  const host = await mount(path, "COMPANY_OWNER");
  expect(window.location.pathname).toBe("/company");
  expect(host.querySelector("h1")?.textContent).toBe("Quản trị công ty");
  expect(replace.mock.calls.some(call => String(call[2]) === "/company")).toBe(true);
  replace.mockRestore();
});
it("opens company management directly with owner navigation", async () => {
  const host = await mount("/company", "COMPANY_OWNER");
  expect(host.querySelector("h1")?.textContent).toBe("Quản trị công ty");
  expect(host.querySelector('aside a[href="/company"]')?.textContent).toContain("Quản trị công ty");
  expect(host.querySelector('aside a[href="/admin"]')).toBeNull();
  expect(requests.some(path => path.startsWith("/api/admin/"))).toBe(false);
});
it.each(["ADMIN", "MEMBER", "VIEWER"])("denies the owner-only company route to %s", async role => {
  await mount("/company", role);
  expect(window.location.pathname).toBe("/");
  expect(requests.some(path => path.startsWith("/api/companies"))).toBe(false);
});
it.each([["ADMIN", "/admin"], ["COMPANY_OWNER", "/company"]])("keeps management in the sidebar for %s after removing workspace settings", async (role, target) => {
  const host = await mount("/settings?tab=members", role);
  expect(window.location.pathname).toBe("/");
  expect(host.querySelector(`aside a[href="${target}"]`)).not.toBeNull();
  expect(host.querySelector('aside a[href="/settings"]')).toBeNull();
  expect(requests.some(path => /^\/api\/(users|companies)(\?|$)/.test(path))).toBe(false);
});

it("applies a holiday layout and returns to the regular workspace", async () => {
  const host = await mount("/admin/system");
  for (const [label, value] of [["Tết", "tet"], ["Giáng sinh", "christmas"], ["Trung thu", "mid_autumn"], ["Mặc định", "default"]]) {
    await act(async () => button(label).click());
    expect(host.querySelector(".app")?.getAttribute("data-season")).toBe(value);
    expect(button(label).getAttribute("aria-pressed")).toBe("true");
    const clock = host.querySelector<HTMLTimeElement>("time.banner-clock")!;
    expect(clock.textContent).toContain(new Intl.DateTimeFormat("vi-VN", {
      timeZone: "Asia/Ho_Chi_Minh", day: "2-digit", month: "2-digit", year: "numeric",
    }).format(new Date(clock.dateTime)));
    expect(clock.textContent).toMatch(/\d{2}:\d{2}:\d{2}$/);
    expect(Boolean(host.querySelector(".season-banner"))).toBe(value !== "default");
    expect(Boolean(host.querySelector(".season-garland"))).toBe(value !== "default");
    expect(Boolean(host.querySelector(".season-fall"))).toBe(value !== "default");
    if (value === "mid_autumn") {
      expect(host.querySelector(".season-banner .moon-scene")).toBeTruthy();
      expect(host.querySelector(".season-message")?.textContent).toContain("Vui Tết Trung thu");
    }
    if (value === "tet" || value === "mid_autumn") {
      await act(async () => host.querySelector<HTMLButtonElement>('[aria-label="Tắt hiệu ứng rơi"]')!.click());
      expect(host.querySelector(".season-fall")).toBeNull();
      await act(async () => host.querySelector<HTMLButtonElement>('[aria-label="Bật hiệu ứng rơi"]')!.click());
      expect(host.querySelector(".season-fall")).toBeTruthy();
    }
  }
});

it("offers password reset for active members and company owners only", async () => {
  const host = await mount("/admin/users");
  const buttons = host.querySelectorAll<HTMLButtonElement>(".account-actions button[aria-label]");
  expect(buttons).toHaveLength(2);
  await act(() => buttons[1].click());
  expect(document.querySelector("dialog")?.textContent).toContain("COMPANY_OWNER@example.com");
  expect(document.querySelectorAll("dialog .password-eye")).toHaveLength(3);
  await act(() => button("Hủy").click());
  expect(requests.some(path => path.endsWith("/password"))).toBe(false);
});
