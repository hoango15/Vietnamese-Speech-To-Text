// @vitest-environment happy-dom
import { act, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { createMemoryRouter, RouterProvider } from "react-router-dom";
import { afterEach, expect, it, vi } from "vitest";
import { MessageCard } from "./MessageCard";
import { GuidePanel } from "./GuidePanel";
import type { Action } from "./types";

(globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;
let root: Root;
afterEach(async () => { if (root) await act(() => root.unmount()); document.body.replaceChildren(); vi.unstubAllGlobals(); });
async function mount(element: ReactNode) {
  const host = document.createElement("div"); document.body.append(host); root = createRoot(host);
  const router = createMemoryRouter([{ path: "*", element }]);
  await act(async () => root.render(<RouterProvider router={router} />));
  return host;
}
function button(host: HTMLElement, text: string) {
  const found = [...host.querySelectorAll("button")].find(item => item.textContent?.trim() === text);
  expect(found, text).toBeDefined(); return found!;
}

it("recovers an uncertain action before retrying the same confirmation request", async () => {
  const action: Action = { action_id: "a1", kind: "update_project_metadata", status: "PENDING", project_id: "p1",
    before: { project_title: "Old title" }, params: { project_title: "New title" }, expires_at: "2099-01-01T00:00:00Z", result: null };
  const writes: unknown[] = [], reads: string[] = [];
  vi.stubGlobal("fetch", async (url: string, init: RequestInit = {}) => {
    if (init.method === "POST") {
      writes.push(JSON.parse(String(init.body)));
      if (writes.length === 1) throw new TypeError("Lost response");
      return Response.json({ ...action, status: "SUCCEEDED", result: { project_id: "p1" } });
    }
    reads.push(url); return Response.json(action);
  });
  const host = await mount(<MessageCard card={{ kind: "action", action }} onNavigate={() => {}} onAccessLost={() => {}} />);
  expect(host.textContent).toContain("Old title"); expect(host.textContent).toContain("New title");
  expect(writes).toHaveLength(0);
  await act(async () => button(host, "Xác nhận").click());
  expect(host.querySelectorAll('button')).toHaveLength(1);
  await act(async () => button(host, "Kiểm tra kết quả").click());
  expect(reads).toEqual(["/api/assistant/actions/a1"]);
  await act(async () => button(host, "Xác nhận").click());
  expect(writes).toEqual([{ request_id: expect.any(String) }, { request_id: expect.any(String) }]);
  expect(writes[1]).toEqual(writes[0]);
  expect(host.querySelector('a')?.getAttribute("href")).toBe("/projects/p1");
  expect(host.textContent).toContain("Thành công");
});

it("keeps guides independent from chat and retries a failed guide request", async () => {
  let attempts = 0;
  vi.stubGlobal("fetch", async () => ++attempts === 1 ? Response.json({ detail: "Unavailable" }, { status: 503 })
    : Response.json({ chat_free: true, items: [{ source_id: "upload", title: "Upload guide", steps: ["Choose source", "Upload file"], page: "project", tab: "content" }] }));
  const host = await mount(<GuidePanel id="guides" expanded projectId="p1" onNavigate={() => {}} />);
  expect(host.querySelector('[role="alert"]')).not.toBeNull();
  await act(async () => button(host, "Tải lại hướng dẫn").click());
  await act(() => button(host, "Upload guide").click());
  expect([...host.querySelectorAll("li")].map(item => item.textContent)).toEqual(["Choose source", "Upload file"]);
  expect(host.querySelector('a')?.getAttribute("href")).toBe("/projects/p1?tab=content");
});
