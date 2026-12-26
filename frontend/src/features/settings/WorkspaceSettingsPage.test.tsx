// @vitest-environment happy-dom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { createMemoryRouter, RouterProvider } from "react-router-dom";
import { afterEach, expect, it, vi } from "vitest";
import { AuthContext } from "../auth/AuthProvider";
import { NoticeProvider } from "../../shared/ui/NoticeProvider";
import type { Role, User } from "../../shared/types";
import { WorkspaceSettingsPage } from "./WorkspaceSettingsPage";

(globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;
const roots: ReturnType<typeof createRoot>[] = [];
const requests: { path: string; method: string; body: unknown }[] = [];
let organizationFails = false;
const user: User = { user_id: "u1", full_name: "Nguyễn An", email: "an@example.com", user_role_code: "MEMBER", is_active: true, created_at: "2026-12-01T00:00:00Z" };

afterEach(async () => {
  for (const root of roots) await act(() => root.unmount());
  roots.length = 0;
  requests.length = 0;
  organizationFails = false;
  document.body.innerHTML = "";
  vi.unstubAllGlobals();
});

async function mount(entry = "/settings", role: Role = "MEMBER") {
  vi.stubGlobal("fetch", async (path: string, options: RequestInit = {}) => {
    const method = options.method ?? "GET";
    const body = options.body ? JSON.parse(String(options.body)) : null;
    requests.push({ path, method, body });
    if (path === "/api/organizations/current") {
      if (organizationFails) return Response.json({ detail: "Không tải được workspace" }, { status: 503 });
      return Response.json({ organization_id: "o1", organization_name: method === "PATCH" ? body.organization_name : "Studio", season: "christmas" });
    }
    if (path === "/api/system/capabilities") return Response.json({
      asr: true, ocr: true, diarization: false, llm: false, grammar: true,
      asr_provider: "colab", asr_model: "large-v3", text_provider: "local", max_upload_bytes: 1048576,
    });
    if (path.startsWith("/api/notifications")) return Response.json({ items: [], total: 0, unread_count: 0 });
    throw new Error("Unexpected request: " + path);
  });
  const router = createMemoryRouter([{ path: "/settings", element: <AuthContext.Provider value={{ user: { ...user, user_role_code: role }, update: () => {}, sessionEnded: false }}><NoticeProvider><WorkspaceSettingsPage /></NoticeProvider></AuthContext.Provider> }], { initialEntries: [entry] });
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  roots.push(root);
  await act(async () => root.render(<RouterProvider router={router} />));
  return { host, router };
}

it("opens five settings tabs and defaults invalid tab URLs to general settings", async () => {
  const { host } = await mount("/settings?tab=unknown");
  expect(host.querySelectorAll('[role="tab"]')).toHaveLength(5);
  expect(host.querySelector('[role="tab"][aria-selected="true"]')?.textContent).toBe("Thông tin chung");
  expect(host.querySelector<HTMLInputElement>('input[name="name"]')?.value).toBe("Studio");
});

it("saves a trimmed workspace name for administrators through the current organization API", async () => {
  const { host } = await mount("/settings", "ADMIN");
  const input = host.querySelector<HTMLInputElement>('input[name="name"]')!;
  input.value = "  Nhóm mới  ";
  await act(async () => host.querySelector("form")!.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })));
  expect(requests.find(item => item.method === "PATCH")).toEqual({ path: "/api/organizations/current", method: "PATCH", body: { organization_name: "Nhóm mới" } });
  expect(host.querySelector<HTMLInputElement>('input[name="name"]')?.value).toBe("Nhóm mới");
});

it("does not offer workspace mutations or admin member controls to ordinary members", async () => {
  const { host, router } = await mount();
  expect(host.querySelector<HTMLInputElement>('input[name="name"]')?.readOnly).toBe(true);
  expect(host.querySelector('form button[type="submit"]')).toBeNull();
  await act(async () => host.querySelector("form")!.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })));
  expect(requests.some(item => item.method === "PATCH")).toBe(false);
  await act(async () => router.navigate("/settings?tab=members"));
  expect(host.querySelector('a[href="/admin/users"]')).toBeNull();
  expect(host.querySelector('a[href="/company"]')).toBeNull();
  expect(host.querySelector('a[href="/projects"]')).not.toBeNull();
});

it("shows the server capability state and model without claiming unavailable services are ready", async () => {
  const { host } = await mount("/settings?tab=processing");
  const rows = [...host.querySelectorAll(".capability-row")];
  expect(rows.find(row => row.textContent?.includes("Nhận dạng giọng nói"))?.textContent).toContain("Colab · Model large-v3");
  expect(rows.find(row => row.textContent?.includes("Nhận diện người nói tự động"))?.textContent).toContain("Chưa bật");
  expect(rows.find(row => row.textContent?.includes("Tóm tắt bằng LLM"))?.textContent).toContain("Chưa bật");
  expect(host.textContent).toContain("1.0 MB");
});

it("uses the existing notifications page and profile security destination", async () => {
  const { host, router } = await mount("/settings?tab=notifications");
  expect(requests.some(item => item.path.startsWith("/api/notifications?"))).toBe(true);
  expect(host.textContent).toContain("Chưa có thông báo");
  await act(async () => router.navigate("/settings?tab=security"));
  expect(host.querySelector('[role="tabpanel"] input[aria-label="Mật khẩu hiện tại"]')).not.toBeNull();
  expect(host.querySelector('input[type="password"]')).not.toBeNull();
});

it("recovers from an organization loading error without exposing an empty edit form", async () => {
  organizationFails = true;
  const { host } = await mount("/settings", "ADMIN");
  expect(host.querySelector('[role="alert"]')?.textContent).toContain("Không tải được workspace");
  expect(host.querySelector('input[name="name"]')).toBeNull();
  organizationFails = false;
  await act(async () => [...host.querySelectorAll("button")].find(button => button.textContent === "Thử lại")!.click());
  expect(host.querySelector<HTMLInputElement>('input[name="name"]')?.value).toBe("Studio");
});
