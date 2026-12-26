// @vitest-environment happy-dom
import { act, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { createMemoryRouter, RouterProvider } from "react-router-dom";
import { afterEach, expect, it, vi } from "vitest";
import { CitationList, MessageCard } from "./MessageCard";
import { GuidePanel } from "./GuidePanel";
import type { Action, Citation } from "./types";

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


it.each([
  { page: "payments" as const, tab: null },
  { page: "project" as const, tab: "exports" },
  { page: "project" as const, tab: "members" },
  { page: "project" as const, tab: "unknown" },
])("does not offer unpublished navigation to $page/$tab", async ({ page, tab }) => {
  const host = await mount(<MessageCard card={{ kind: "navigation", page, project_id: "p1", tab, label: "Open destination" }} onNavigate={() => {}} onAccessLost={() => {}} />);
  expect(host.querySelector("a")).toBeNull();
});

it.each(["overview", "content", "transcript", "ocr", "minutes", "jobs"])("links navigation cards to supported %s view", async tab => {
  const host = await mount(<MessageCard card={{ kind: "navigation", page: "project", project_id: "p1", tab, label: "Open destination" }} onNavigate={() => {}} onAccessLost={() => {}} />);
  expect(host.querySelector("a")?.getAttribute("href")).toBe("/projects/p1?tab=" + tab);
});

it("does not offer an unpublished payment route from an actionable billing card", async () => {
  const host = await mount(<MessageCard card={{ kind: "billing", billing_enabled: true, audience: "PERSONAL", balance: 0, free_remaining: 0, required_points: 10, shortfall: 10, can_pay: true, package: { package_code: "basic", name: "Basic package", amount_vnd: 10000, points: 100 }, checked_at: "2026-11-12T00:00:00Z" }} onNavigate={() => {}} onAccessLost={() => {}} />);
  expect(host.querySelector('a[href="/payments"]')).toBeNull();
});

it.each(["overview", "content", "transcript", "ocr", "minutes", "jobs"])("keeps supported %s guides and excludes unpublished destinations", async tab => {
  vi.stubGlobal("fetch", async () => Response.json({ chat_free: true, items: [
    { source_id: "supported", title: "Supported guide", steps: ["Use the supported view"], page: "project", tab },
    { source_id: "payment", title: "Payment guide", steps: ["Pay"], page: "payments" },
    ...["exports", "members", "unknown"].map(value => ({ source_id: value, title: value + " guide", steps: ["Unavailable"], page: "project", tab: value })),
  ] }));
  const host = await mount(<GuidePanel id="guides" expanded projectId="p1" onNavigate={() => {}} />);
  const choices = [...host.querySelectorAll("button")];
  expect(choices.map(item => item.textContent)).toEqual(["Supported guide"]);
  await act(() => choices[0].click());
  expect([...host.querySelectorAll("li")].map(item => item.textContent)).toEqual(["Use the supported view"]);
  expect(host.querySelector("a")?.getAttribute("href")).toBe("/projects/p1?tab=" + tab);
});

const citation: Citation = { source_id: "source", title: "Evidence", kind: "transcript", quote: "Source quote", project_id: "p1", media_file_id: "m1" };
it.each([
  { kind: "transcript" as const, media_file_id: null },
  { kind: "transcript" as const, media_file_id: undefined },
  { kind: "ocr" as const, media_file_id: null },
  { kind: "ocr" as const, media_file_id: undefined },
])("does not guess current source for $kind citation with $media_file_id media", async fields => {
  const host = await mount(<CitationList citations={[{ ...citation, ...fields }]} projectId="p1" onNavigate={() => {}} />);
  expect(host.querySelector("blockquote")?.textContent).toBe("Source quote");
  expect(host.querySelector("a")).toBeNull();
});

it("does not substitute latest minutes when citation lacks a minutes id", async () => {
  const host = await mount(<CitationList citations={[{ ...citation, kind: "minutes" }]} projectId="p1" onNavigate={() => {}} />);
  expect(host.querySelector("a")).toBeNull();
});

it("preserves zero timestamp in a transcript source link", async () => {
  const host = await mount(<CitationList citations={[{ ...citation, start_ms: 0 }]} projectId="p1" onNavigate={() => {}} />);
  const href = host.querySelector("a")?.getAttribute("href");
  expect(href).toBeDefined();
  const params = new URL(href!, "http://localhost").searchParams;
  expect(params.get("tab")).toBe("transcript");
  expect(params.get("media")).toBe("m1");
  expect(params.get("t")).toBe("0");
});

it("keeps cited minutes version and zero timestamp together", async () => {
  const host = await mount(<CitationList citations={[{ ...citation, kind: "minutes", minutes_id: "min1", start_ms: 0 }]} projectId="p1" onNavigate={() => {}} />);
  const href = host.querySelector("a")?.getAttribute("href");
  expect(href).toBeDefined();
  const params = new URL(href!, "http://localhost").searchParams;
  expect(params.get("tab")).toBe("minutes");
  expect(params.get("media")).toBe("m1");
  expect(params.get("minutes")).toBe("min1");
  expect(params.get("t")).toBe("0");
});
