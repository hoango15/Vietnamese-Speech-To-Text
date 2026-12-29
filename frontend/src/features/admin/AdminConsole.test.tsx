// @vitest-environment happy-dom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { afterEach, expect, it, vi } from "vitest";
import { api } from "../../shared/api/client";
import { AdminConsole } from "./AdminConsole";
import { AuthContext } from "../auth/AuthProvider";
import { NoticeProvider } from "../../shared/ui/NoticeProvider";
import type { Role, User } from "../../shared/types";

(globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;
let root: ReturnType<typeof createRoot> | undefined;
const member: User = { user_id: "member-1", email: "member@example.test", full_name: "Thành viên thử nghiệm",
  user_role_code: "MEMBER", is_active: true, created_at: "2026-11-19T00:00:00Z" };

afterEach(async () => {
  if (root) await act(() => root!.unmount());
  root = undefined;
  document.body.innerHTML = "";
  vi.unstubAllGlobals();
});

async function mount(path: string, handler: (url: string, options: RequestInit) => Response, role: Role = "ADMIN") {
  vi.stubGlobal("fetch", async (url: string, options: RequestInit = {}) => handler(url, options));
  const host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  await act(async () => root!.render(<MemoryRouter initialEntries={[path]}><NoticeProvider>
    <AuthContext.Provider value={{ user: { ...member, user_id: "current", user_role_code: role }, update: () => {}, sessionEnded: false }}>
      <Routes><Route path="/admin/*" element={<AdminConsole />} /></Routes>
    </AuthContext.Provider>
  </NoticeProvider></MemoryRouter>));
  return host;
}

async function change(input: HTMLInputElement, value: string) {
  await act(() => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, value);
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
}

it("loads the published users route and preserves account input after a rejected create request", async () => {
  const host = await mount("/admin/users", (url, options) => {
    if (url.startsWith("/api/users?")) return Response.json({ items: [member], total: 1 });
    if (url === "/api/users" && options.method === "POST") return Response.json({ detail: "Email đã được đăng ký" }, { status: 409 });
    if (url === "/api/organizations/current") return Response.json({ organization_id: "o1", organization_name: "Workspace" });
    return Response.json({ items: [], total: 0 });
  });
  expect(host.querySelector("h1")?.textContent).toBe("Người dùng & phân quyền");
  expect(host.querySelector("table")?.textContent).toContain(member.full_name);
  const create = [...host.querySelectorAll<HTMLButtonElement>("button")].find(button => button.textContent === "Tạo tài khoản")!;
  await act(() => create.click());
  const form = document.querySelector<HTMLFormElement>("dialog form")!;
  await change(form.querySelector<HTMLInputElement>('[name="full_name"]')!, "Người dùng mới");
  await change(form.querySelector<HTMLInputElement>('[name="email"]')!, "new@example.test");
  await change(form.querySelector<HTMLInputElement>('[name="password"]')!, "ExamplePassword123");
  await act(async () => form.requestSubmit());
  expect(document.querySelector("dialog")).not.toBeNull();
  expect(form.querySelector<HTMLInputElement>('[name="full_name"]')?.value).toBe("Người dùng mới");
  expect(document.body.textContent).toContain("Email đã được đăng ký");
});

it("loads workspace settings and retains the draft when saving fails before retrying", async () => {
  const writes: unknown[] = [];
  let fails = true;
  const host = await mount("/admin/organization", (_url, options) => {
    if (options.method === "PATCH") {
      writes.push(JSON.parse(String(options.body)));
      return fails ? Response.json({ detail: "Không lưu được workspace" }, { status: 503 })
        : Response.json({ organization_id: "o1", organization_name: "Workspace mới" });
    }
    return Response.json({ organization_id: "o1", organization_name: "Workspace cũ" });
  });
  const input = host.querySelector<HTMLInputElement>('[name="name"]')!;
  expect(input.value).toBe("Workspace cũ");
  await change(input, "Workspace mới");
  await act(async () => host.querySelector<HTMLFormElement>("form")!.requestSubmit());
  expect(writes).toEqual([{ organization_name: "Workspace mới" }]);
  expect(input.value).toBe("Workspace mới");
  expect(document.body.textContent).toContain("Không lưu được workspace");
  fails = false;
  await act(async () => host.querySelector<HTMLFormElement>("form")!.requestSubmit());
  expect(host.querySelector<HTMLInputElement>('[name="name"]')?.value).toBe("Workspace mới");
  expect(document.body.textContent).toContain("Đã cập nhật tổ chức.");
});

it("renders workspace settings read-only for a non-admin account", async () => {
  const host = await mount("/admin/organization", () => Response.json({ organization_id: "o1", organization_name: "Workspace" }), "MEMBER");
  expect(host.querySelector<HTMLInputElement>('[name="name"]')?.readOnly).toBe(true);
  expect([...host.querySelectorAll("button")].some(button => button.textContent === "Lưu thay đổi")).toBe(false);
});

it("renders real overview metrics and 7-day job chart", async () => {
  const host = await mount("/admin", url => {
    if (url === "/api/organizations/current") return Response.json({ organization_id: "o1", organization_name: "Công ty Việt" });
    if (url === "/api/admin/overview") {
      return Response.json({
        stats: { users: 12, active_users: 9, projects: 7, files: 4, exports: 2, storage_bytes: 2048, export_bytes: 100 },
        daily_jobs: [{ day: "2026-11-04", total: 5, succeeded: 3, failed: 1 }],
        job_statuses: [{ job_status_code: "FAILED", total: 1 }],
        activities: [],
        time_zone: "UTC",
      });
    }
    return Response.json({ items: [], total: 0 });
  });
  expect(host.querySelector("h1")?.textContent).toBe("Quản trị hệ thống");
  expect(host.textContent).toContain("Công ty Việt");
  expect(host.textContent).toContain("12");
  expect(host.querySelector('[aria-label="Tác vụ trong 7 ngày"]')).not.toBeNull();
});

it("keeps job filters and supports retry and cancel with logs", async () => {
  let status = "FAILED";
  const requests: string[] = [];
  const job = () => ({
    job_id: "j1",
    project_id: "p1",
    project_title: "Họp quý",
    media_file_id: "m1",
    job_kind: "TRANSCRIBE",
    job_status_code: status,
    progress_percent: 42,
    created_at: "2026-11-04T00:00:00Z",
    error_message: "Lỗi nhận dạng",
    stages: [],
  });
  const host = await mount("/admin/jobs?status=FAILED&page=2", (url, options) => {
    requests.push(url);
    if (url.startsWith("/api/admin/jobs")) return Response.json({ items: [job()], total: 41 });
    if (url === "/api/jobs/j1") return Response.json(job());
    if (url === "/api/jobs/j1/retry" && options.method === "POST") {
      status = "QUEUED";
      return Response.json(job());
    }
    if (url === "/api/jobs/j1/cancel" && options.method === "POST") {
      status = "CANCELLED";
      return Response.json(job());
    }
    if (url === "/api/jobs/j1/logs") {
      return Response.json({ items: [{ job_event_id: 1, event_type: "asr", event_payload: { reason: "GPU ngắt" }, occurred_at: "2026-11-04T00:00:00Z" }] });
    }
    return Response.json({ items: [], total: 0 });
  });
  const kindSelect = host.querySelector<HTMLSelectElement>('[aria-label="Loại tác vụ"]')!;
  await act(() => {
    Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, "value")!.set!.call(kindSelect, "TRANSCRIBE");
    kindSelect.dispatchEvent(new Event("change", { bubbles: true }));
  });
  expect(requests.at(-1)).toContain("kind=TRANSCRIBE");
  const btn = (label: string) => [...document.querySelectorAll<HTMLButtonElement>("button")].find(b => b.textContent === label)!;
  await act(() => btn("Chi tiết").click());
  expect(document.querySelector("dialog")?.textContent).toContain("GPU ngắt");
  await act(() => btn("Thử lại").click());
  expect(document.querySelector("dialog")?.textContent).toContain("Hủy xử lý");
  await act(() => btn("Hủy xử lý").click());
  expect(document.querySelector("dialog")?.textContent).not.toContain("Thử lại");
});

it("shows upload byte progress and unavailable service states without fabricated GPU metrics", async () => {
  const uploadHost = await mount("/admin/files?tab=uploads", url => {
    if (url.startsWith("/api/admin/uploads")) {
      return Response.json({
        items: [{
          upload_id: "u1",
          project_id: "p1",
          project_title: "Họp quý",
          full_name: "Minh Đức",
          file_name: "nguon.wav",
          upload_status_code: "UPLOADING",
          uploaded_size_bytes: 256,
          expected_size_bytes: 1024,
          created_at: "2026-11-04T00:00:00Z",
          expires_at: "2026-11-05T00:00:00Z",
        }],
        total: 1,
      });
    }
    return Response.json({ items: [], total: 0 });
  });
  expect(uploadHost.textContent).toContain("nguon.wav");
  expect(uploadHost.querySelector('[role="progressbar"]')?.getAttribute("aria-valuenow")).toBe("25");

  const systemHost = await mount("/admin/system", url => {
    if (url === "/api/admin/system") {
      return Response.json({
        services: {
          database: { ok: true, detail: "Kết nối ổn định" },
          redis: { ok: false, detail: "Không kết nối được hàng đợi Redis." },
        },
        capabilities: { asr_provider: "colab", gpu_metrics_available: false },
      });
    }
    return Response.json({ items: [], total: 0 });
  });
  expect(systemHost.textContent).toContain("Không kết nối được hàng đợi Redis.");
  expect(systemHost.textContent).toContain("colab");
  expect(systemHost.textContent).not.toContain("NVIDIA");
});

it("downloads job logs and routes admin resource management with company credits", async () => {
  const download = vi.spyOn(api, "download").mockResolvedValue(undefined);
  await mount("/admin/jobs", url => {
    if (url.startsWith("/api/admin/jobs")) return Response.json({ items: [{ job_id: "j1", project_id: "p1", project_title: "Họp quý", media_file_id: "m1", job_kind: "TRANSCRIBE", job_status_code: "FAILED", progress_percent: 42, created_at: "2026-11-04T00:00:00Z", error_message: "Lỗi", stages: [] }], total: 1 });
    if (url === "/api/jobs/j1") return Response.json({ job_id: "j1", project_id: "p1", media_file_id: "m1", job_status_code: "FAILED", progress_percent: 42, created_at: "2026-11-04T00:00:00Z", error_message: "Lỗi", stages: [] });
    return Response.json({ items: [], total: 0 });
  });
  const btn = (label: string) => [...document.querySelectorAll<HTMLButtonElement>("button")].find(b => b.textContent === label)!;
  await act(async () => btn("Chi tiết").click());
  await act(async () => btn("Tải nhật ký").click());
  expect(download).toHaveBeenCalledWith("/jobs/j1/logs/download", "nhat-ky-tac-vu-j1.json");
  download.mockRestore();
  if (root) { await act(() => root!.unmount()); root = undefined; document.body.innerHTML = ""; }

  const writes: unknown[] = [];
  const host = await mount("/admin/resources", (url, options) => {
    if (url === "/api/payments/admin/packages") return Response.json({ items: [{ code: "topup-50k", name: "Gói 50K", audience: "PERSONAL", package_kind: "TOPUP", amount_vnd: 50000, enabled: true }] });
    if (url.startsWith("/api/companies")) return Response.json({ items: [{ company_id: "c1", company_name: "Công ty A", owner_user_id: "u-owner", owner_name: "Chủ A", owner_email: "owner@a.vn" }], total: 1 });
    if (url === "/api/payments/admin/credits" && options.method === "POST") {
      writes.push(JSON.parse(String(options.body)));
      return Response.json({ ok: true });
    }
    return Response.json({ items: [], total: 0 });
  });
  expect(host.querySelector("h1")?.textContent).toBe("Gói và ví Redis");
  expect(host.textContent).toContain("Gói 50K");
  const walletSelect = [...host.querySelectorAll<HTMLSelectElement>("select")].filter(s => [...s.options].some(o => o.value === "BUSINESS")).at(-1)!;
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, "value")!.set!.call(walletSelect, "BUSINESS");
    walletSelect.dispatchEvent(new Event("change", { bubbles: true }));
    await Promise.resolve();
  });
  const companySelect = host.querySelector<HTMLSelectElement>('select[aria-label="Công ty và chủ công ty"]')!;
  expect(companySelect).not.toBeNull();
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, "value")!.set!.call(companySelect, "c1/u-owner");
    companySelect.dispatchEvent(new Event("change", { bubbles: true }));
  });
  await change(host.querySelector<HTMLInputElement>('input[name="amount"]')!, "5000");
  const reason = host.querySelector<HTMLTextAreaElement>('textarea[name="reason"]')!;
  await act(() => {
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(reason, "Hỗ trợ công ty");
    reason.dispatchEvent(new Event("input", { bubbles: true }));
  });
  await act(async () => reason.form!.requestSubmit());
  expect(writes[0]).toMatchObject({ user_id: "u-owner", company_id: "c1", amount: 5000, reason: "Hỗ trợ công ty" });
});
