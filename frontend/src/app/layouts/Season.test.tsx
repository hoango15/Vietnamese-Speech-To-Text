// @vitest-environment happy-dom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, expect, it, vi } from "vitest";
import App from "../App";
import { waitForPage } from "../../test/waitForPage";

(globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;
let root: ReturnType<typeof createRoot> | undefined;
let season = "default";
let authenticated = true;
let failure: "read" | "save" | null = null;
const requests: { url: string; method: string; body: unknown }[] = [];
afterEach(async () => {
  if (root) await act(() => root!.unmount());
  root = undefined;
  document.body.innerHTML = "";
  localStorage.removeItem("thanh-am:theme");
  season = "default"; authenticated = true; failure = null; requests.length = 0;
  vi.useRealTimers();
  vi.unstubAllGlobals();
});
async function mount(path = "/projects") {
  vi.stubGlobal("fetch", async (url: string, options: RequestInit) => {
    const method = options.method ?? "GET";
    const body = options.body ? JSON.parse(options.body as string) : null;
    requests.push({ url, method, body });
    if (url === "/api/auth/refresh") return authenticated ? Response.json({ access_token: "token", user: {
      user_id: "a1", full_name: "Admin", email: "admin@example.com", user_role_code: "ADMIN",
      is_active: true, created_at: "2026-12-19T00:00:00Z",
    } }) : Response.json({ detail: "Unauthorized" }, { status: 401 });
    if (url === "/api/organizations/current/season") {
      if (failure === "save") return Response.json({ detail: "Season save unavailable" }, { status: 503 });
      season = body.season;
      return Response.json({ organization_id: "o1", organization_name: "Studio", season });
    }
    if (url === "/api/organizations/current") return failure === "read"
      ? Response.json({ detail: "Season unavailable" }, { status: 503 })
      : Response.json({ organization_id: "o1", organization_name: "Studio", season });
    if (url === "/api/admin/system") return Response.json({ services: {}, capabilities: { asr: false, ocr: false, diarization: false, asr_provider: "local", text_provider: "local", asr_model: "base", max_upload_bytes: 1024 } });
    return Response.json({ items: [], total: 0 });
  });
  window.history.replaceState(null, "", path);
  const host = document.createElement("div"); document.body.append(host); root = createRoot(host);
  await act(async () => root!.render(<App />));
  await waitForPage(host);
  return host;
}
function option(host: HTMLElement, value: string) {
  return host.querySelector<HTMLButtonElement>(`.season-options [data-season="${value}"]`)?.closest("button");
}
it("renders the organization Tet banner and sidebar decoration", async () => {
  season = "tet";
  const host = await mount();
  expect(host.querySelector(".season-banner")?.textContent).toContain("Chúc mừng năm mới");
  expect(host.querySelector("aside .season-garland")).not.toBeNull();
  expect(document.documentElement.dataset.season).toBe("tet");
  expect(host.querySelector(".topbar")?.nextElementSibling?.classList.contains("season-banner")).toBe(true);
});
it("applies admin selection immediately and returns to default without artwork", async () => {
  const host = await mount("/admin/system");
  expect(option(host, "tet")).toBeDefined();
  await act(async () => option(host, "tet")!.click());
  expect(requests.find(request => request.method === "PATCH")?.body).toEqual({ season: "tet" });
  expect(document.documentElement.dataset.season).toBe("tet");
  expect(host.querySelector(".season-banner")?.getAttribute("data-season")).toBe("tet");
  expect(option(host, "tet")?.getAttribute("aria-pressed")).toBe("true");
  await act(async () => option(host, "default")!.click());
  expect(document.documentElement.dataset.season).toBe("default");
  expect(host.querySelector(".season-banner")).toBeNull();
  expect(host.querySelector(".season-garland")).toBeNull();
});
it("refreshes another session's season on focus", async () => {
  const host = await mount();
  season = "mid_autumn";
  await act(async () => window.dispatchEvent(new Event("focus")));
  expect(host.querySelector(".season-banner")?.getAttribute("data-season")).toBe("mid_autumn");
});
it("keeps personal light and dark choice when the workspace season changes", async () => {
  localStorage.setItem("thanh-am:theme", "dark");
  const host = await mount("/admin/system");
  await act(async () => option(host, "tet")!.click());
  expect(document.documentElement.dataset.theme).toBe("dark");
  const toggle = host.querySelector<HTMLButtonElement>('[aria-label="Chế độ tối"]')!;
  await act(() => toggle.click());
  expect(document.documentElement.dataset.theme).toBe("light");
  expect(document.documentElement.dataset.season).toBe("tet");
  expect(localStorage.getItem("thanh-am:theme")).toBe("light");
});
it("polls the organization appearance after one minute", async () => {
  vi.useFakeTimers({ toFake: ["setInterval", "clearInterval"] });
  const host = await mount();
  season = "christmas";
  await act(async () => { await vi.advanceTimersByTimeAsync(60000); });
  expect(host.querySelector(".season-banner")?.getAttribute("data-season")).toBe("christmas");
});
it("keeps default usable when organization loading fails and allows retry", async () => {
  failure = "read";
  const host = await mount("/admin/system");
  expect(host.textContent).toContain("Season unavailable");
  expect(document.documentElement.dataset.season).toBe("default");
  failure = null; season = "christmas";
  await act(async () => host.querySelector<HTMLButtonElement>(".season-settings .error-box button")!.click());
  expect(host.querySelector(".season-banner")?.getAttribute("data-season")).toBe("christmas");
});
it("preserves the current appearance and reports a failed save", async () => {
  season = "tet"; failure = "save";
  const host = await mount("/admin/system");
  expect(option(host, "christmas")).toBeDefined();
  await act(async () => option(host, "christmas")!.click());
  expect(host.textContent).toContain("Season save unavailable");
  expect(document.documentElement.dataset.season).toBe("tet");
  expect(option(host, "tet")?.getAttribute("aria-pressed")).toBe("true");
});
it("does not load organization appearance before login", async () => {
  authenticated = false;
  const host = await mount();
  expect(window.location.pathname).toBe("/login");
  expect(requests.some(request => request.url === "/api/organizations/current")).toBe(false);
  expect(host.querySelector(".season-banner")).toBeNull();
});
