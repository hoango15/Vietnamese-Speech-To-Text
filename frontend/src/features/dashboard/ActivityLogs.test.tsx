// @vitest-environment happy-dom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { MemoryRouter } from "react-router-dom";
import { afterEach, expect, it, vi } from "vitest";
import { NoticeProvider } from "../../shared/ui/NoticeProvider";
import { DashboardPage } from "./DashboardPage";
import { AdminAudit } from "../admin/AdminOperations";

(globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;
let root: ReturnType<typeof createRoot>;
let requests: { path: string; method: string }[];
let records: ReturnType<typeof entry>[];
let failDelete = false;
let waitForDelete: Promise<void> | undefined;
function entry(id: number, canDelete = true) {
  return { audit_log_id: String(id), full_name: "Thành viên", action_name: "UPDATE", entity_name: "project",
    entity_id: `p${id}`, occurred_at: "2026-11-16T00:00:00Z", can_delete: canDelete };
}
afterEach(async () => {
  if (root) await act(() => root.unmount());
  document.body.innerHTML = "";
  vi.restoreAllMocks(); vi.unstubAllGlobals(); failDelete = false; waitForDelete = undefined;
});
async function mount(admin = false, path = "/") {
  requests = [];
  vi.stubGlobal("confirm", vi.fn(() => true));
  vi.stubGlobal("fetch", async (path: string, init: RequestInit = {}) => {
    const method = init.method ?? "GET";
    requests.push({ path, method });
    if (path === "/api/dashboard") return Response.json({ stats: { projects: 0, ready: 0, processing: 0,
      duration_ms: 0, storage_bytes: 0 }, projects: [], activities: records.slice(0, 7) });
    const url = new URL(path, "http://localhost");
    if (method === "DELETE") {
      if (waitForDelete) await waitForDelete;
      if (failDelete) return Response.json({ detail: "Không xóa được nhật ký" }, { status: 503 });
      const id = url.pathname.match(/^\/api\/audit-logs\/(\d+)$/)?.[1];
      const before = records.length;
      records = records.filter(record => !record.can_delete || (id && record.audit_log_id !== id));
      return Response.json({ ok: true, deleted: before - records.length });
    }
    const page = Number(url.searchParams.get("page") ?? 1);
    const size = Number(url.searchParams.get("page_size") ?? 20);
    return Response.json({ items: records.slice((page - 1) * size, page * size), total: records.length,
      deletable_total: records.filter(record => record.can_delete).length });
  });
  const host = document.createElement("div"); document.body.append(host);
  root = createRoot(host);
  await act(async () => root.render(<NoticeProvider><MemoryRouter initialEntries={[path]}>
    {admin ? <AdminAudit /> : <DashboardPage />}
  </MemoryRouter></NoticeProvider>));
  return host;
}
function button(label: string) {
  const found = [...document.querySelectorAll<HTMLButtonElement>("button")].find(item => item.textContent?.trim() === label);
  expect(found, `Missing button ${label}`).toBeDefined();
  return found!;
}

it("paginates dashboard activities on the server with seven entries per page", async () => {
  records = Array.from({ length: 10 }, (_, index) => entry(index + 1));
  const host = await mount();
  expect(requests.some(item => item.path === "/api/audit-logs?page=1&page_size=7")).toBe(true);
  expect(host.querySelectorAll(".activity-item")).toHaveLength(7);
  await act(async () => button("Sau").click());
  expect(requests.at(-1)?.path).toBe("/api/audit-logs?page=2&page_size=7");
  expect(host.querySelectorAll(".activity-item")).toHaveLength(3);
  expect(host.textContent).toContain("10 kết quả · Trang 2/2");
});

it("confirms row deletion and corrects an emptied dashboard last page", async () => {
  records = Array.from({ length: 8 }, (_, index) => entry(index + 1));
  const host = await mount();
  await act(async () => button("Sau").click());
  await act(async () => host.querySelector<HTMLButtonElement>('[aria-label="Xóa nhật ký 8"]')!.click());
  expect(window.confirm).toHaveBeenCalled();
  expect(requests).toContainEqual({ path: "/api/audit-logs/8", method: "DELETE" });
  expect(host.textContent).toContain("7 kết quả · Trang 1/1");
  expect(host.querySelectorAll(".activity-item")).toHaveLength(7);
});

it("keeps records when confirmation is canceled or deletion fails", async () => {
  records = [entry(1)];
  const host = await mount();
  vi.mocked(window.confirm).mockReturnValue(false);
  await act(async () => button("Xóa tất cả").click());
  expect(requests.some(item => item.method === "DELETE")).toBe(false);
  vi.mocked(window.confirm).mockReturnValue(true);
  failDelete = true;
  await act(async () => host.querySelector<HTMLButtonElement>('[aria-label="Xóa nhật ký 1"]')!.click());
  expect(host.querySelectorAll(".activity-item")).toHaveLength(1);
  expect(host.textContent).toContain("Không xóa được nhật ký");
});

it("hides row deletion and disables clear-all for records without permission", async () => {
  records = [entry(1, false)];
  const host = await mount();
  expect(host.querySelector('[aria-label="Xóa nhật ký 1"]')).toBeNull();
  expect(button("Xóa tất cả").disabled).toBe(true);
});

it("clears deletable dashboard records across pages and keeps collaborators' records", async () => {
  records = [...Array.from({ length: 8 }, (_, index) => entry(index + 1)), entry(9, false)];
  const host = await mount();
  await act(async () => button("Xóa tất cả").click());
  expect(requests).toContainEqual({ path: "/api/audit-logs", method: "DELETE" });
  expect(host.querySelectorAll(".activity-item")).toHaveLength(1);
  expect(host.textContent).toContain("1 kết quả · Trang 1/1");
});

it("keeps admin filters when clearing all pages and returns to the first page", async () => {
  records = Array.from({ length: 21 }, (_, index) => entry(index + 1));
  const host = await mount(true, "/admin/audit-logs?page=2&q=needle&entity=project&action=UPDATE");
  await act(async () => button("Xóa tất cả").click());
  const removal = requests.find(item => item.method === "DELETE")!;
  const url = new URL(removal.path, "http://localhost");
  expect(url.pathname).toBe("/api/audit-logs");
  expect([...url.searchParams]).toEqual([["q", "needle"], ["entity", "project"], ["action", "UPDATE"]]);
  expect(requests.at(-1)?.path).toContain("page=1");
  expect(host.textContent).toContain("Không có nhật ký phù hợp");
  expect(button("Xóa tất cả").disabled).toBe(true);
});

it("uses twenty admin entries per page even when the URL requests another size", async () => {
  records = Array.from({ length: 21 }, (_, index) => entry(index + 1));
  const host = await mount(true, "/admin/audit-logs?page=2&page_size=7");
  const query = new URL(requests.at(-1)!.path, "http://localhost").searchParams;
  expect(query.get("page_size")).toBe("20");
  expect(query.get("page")).toBe("2");
  expect(host.querySelectorAll("tbody tr")).toHaveLength(1);
  expect(host.textContent).toContain("21 kết quả · Trang 2/2");
});

it("sends only one delete request for repeated clicks and refreshes the current dashboard page", async () => {
  records = Array.from({ length: 10 }, (_, index) => entry(index + 1));
  const host = await mount();
  let finish!: () => void;
  waitForDelete = new Promise<void>(resolve => { finish = resolve; });
  const remove = host.querySelector<HTMLButtonElement>('[aria-label="Xóa nhật ký 1"]')!;
  await act(() => { remove.click(); remove.click(); });
  expect(requests.filter(item => item.method === "DELETE")).toHaveLength(1);
  await act(async () => button("Sau").click());
  await act(async () => finish());
  expect(requests.at(-1)?.path).toBe("/api/audit-logs?page=2&page_size=7");
  expect(host.querySelectorAll(".activity-item")).toHaveLength(2);
  expect(host.textContent).toContain("9 kết quả · Trang 2/2");
});

it("keeps the confirmed deletion scope while refreshing filters changed during the request", async () => {
  records = Array.from({ length: 21 }, (_, index) => entry(index + 1));
  const host = await mount(true, "/admin/audit-logs?page=2&entity=project");
  let finish!: () => void;
  waitForDelete = new Promise<void>(resolve => { finish = resolve; });
  await act(() => button("Xóa tất cả").click());
  const select = host.querySelector<HTMLSelectElement>('[aria-label="Tài nguyên nhật ký"]')!;
  await act(async () => { select.value = "media"; select.dispatchEvent(new Event("change", { bubbles: true })); });
  await act(async () => finish());
  expect(requests.find(item => item.method === "DELETE")?.path).toBe("/api/audit-logs?entity=project");
  const current = new URL(requests.at(-1)!.path, "http://localhost").searchParams;
  expect(current.get("entity")).toBe("media");
  expect(current.get("page")).toBe("1");
  expect(select.value).toBe("media");
});
