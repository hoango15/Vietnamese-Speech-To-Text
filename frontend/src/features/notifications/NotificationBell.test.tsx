// @vitest-environment happy-dom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { MemoryRouter } from "react-router-dom";
import { afterEach, expect, it, vi } from "vitest";
import { NotificationBell } from "./NotificationBell";

(globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;
let root: ReturnType<typeof createRoot> | undefined;
afterEach(async () => { await act(() => root?.unmount()); document.body.innerHTML = ""; vi.unstubAllGlobals(); });

it("opens server notification previews and marks Git-schema messages read through the existing endpoint", async () => {
  const requests: { path: string; method: string }[] = [];
  vi.stubGlobal("fetch", async (path: string, options: RequestInit) => { requests.push({ path, method: options.method ?? "GET" }); return Response.json({ ok: true }); });
  const reload = vi.fn();
  const host = document.createElement("div"); document.body.append(host); root = createRoot(host);
  await act(async () => root!.render(<MemoryRouter><NotificationBell items={[{ notification_id: "n1", title: "Ready", message: "Transcript saved", read_at: null, created_at: "2026-12-01T00:00:00Z", project_id: "p1" }]} arrival={0} reload={reload} /></MemoryRouter>));
  await act(() => host.querySelector<HTMLButtonElement>('[aria-label="Thông báo, 1 chưa đọc"]')!.click());
  expect(host.querySelector('[aria-label="Thông báo gần đây"]')?.textContent).toContain("Transcript saved");
  await act(async () => host.querySelector<HTMLButtonElement>('[aria-label="Đánh dấu đã đọc Ready"]')!.click());
  expect(requests).toEqual([{ path: "/api/notifications/n1/read", method: "PATCH" }]);
  expect(reload).toHaveBeenCalledTimes(2);
  await act(() => document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })));
  expect(host.querySelector('[aria-label="Thông báo gần đây"]')).toBeNull();
});
