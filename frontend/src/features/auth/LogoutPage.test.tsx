// @vitest-environment happy-dom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { api } from "../../shared/api/client";
import type { Session } from "../../shared/types";
import { AuthContext } from "./AuthProvider";
import { LogoutPage } from "./LogoutPage";

(globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;
const session: Session = {
  access_token: "logout-test-token",
  user: { user_id: "owner", email: "owner@example.test", full_name: "Owner", user_role_code: "MEMBER",
    is_active: true, created_at: "2026-12-20T00:00:00Z" },
};
let host: HTMLDivElement;
let root: ReturnType<typeof createRoot> | undefined;
let fetchMock: ReturnType<typeof vi.fn>;

beforeEach(() => {
  api.setSession(session);
  host = document.createElement("div");
  document.body.append(host);
  fetchMock = vi.fn(async () => { throw new Error("Unexpected API request"); });
  vi.stubGlobal("fetch", fetchMock);
});
afterEach(async () => {
  if (root) await act(() => root!.unmount());
  root = undefined;
  api.onSession = () => {};
  api.setSession(null);
  vi.unstubAllGlobals();
  document.body.innerHTML = "";
});
async function mount() {
  root = createRoot(host);
  await act(() => root!.render(<MemoryRouter initialEntries={[{ pathname: "/logout", state: { from: "/projects?view=mine#latest" } }]}>
    <AuthContext.Provider value={{ user: session.user, update() {}, sessionEnded: false }}>
      <Routes><Route path="/logout" element={<LogoutPage />} /><Route path="/projects" element={<p>Protected destination</p>} /></Routes>
    </AuthContext.Provider>
  </MemoryRouter>));
}
async function submit() {
  await act(async () => host.querySelector<HTMLFormElement>("form")!.requestSubmit());
}

it.each([{}, { ok: false }, null])("does not claim logout succeeded for an unconfirmed response: %j", async payload => {
  await mount();
  const sessions: (Session | null)[] = [];
  api.onSession = value => sessions.push(value);
  fetchMock.mockResolvedValueOnce(Response.json(payload));
  await submit();
  expect(host.querySelector("form")).not.toBeNull();
  expect(host.querySelector('[role="alert"]')).not.toBeNull();
  expect(sessions).toEqual([]);
  fetchMock.mockResolvedValueOnce(Response.json({ ok: true }));
  await submit();
  expect(sessions).toEqual([null]);
  expect(host.querySelector("form")).toBeNull();
  expect(host.querySelector('a[href="/login"]')).not.toBeNull();
});
it("does not clear a newer login when an abandoned logout completes", async () => {
  await mount();
  let finish!: (response: Response) => void;
  fetchMock.mockImplementationOnce(() => new Promise<Response>(resolve => { finish = resolve; }));
  await submit();
  const pending = fetchMock.mock.calls[0] as [string, RequestInit];
  const sessions: (Session | null)[] = [];
  api.onSession = value => sessions.push(value);
  await act(() => root!.render(<p>Logout closed</p>));
  expect(pending[1].signal?.aborted).toBe(true);
  const next: Session = { ...session, access_token: "newer-login", user: { ...session.user, user_id: "new-user" } };
  api.setSession(next);
  await act(async () => finish(Response.json({ ok: true })));
  expect(sessions).toEqual([next]);
  expect(host.textContent).toBe("Logout closed");
});
it("keeps the session on a logout outage and retries with cookie and bearer credentials", async () => {
  await mount();
  const sessions: (Session | null)[] = [];
  api.onSession = value => sessions.push(value);
  fetchMock.mockResolvedValueOnce(Response.json({ detail: "Try again later" }, { status: 503 }));
  await submit();
  expect(sessions).toEqual([]);
  expect(host.querySelector('[role="alert"]')?.textContent).toContain("Try again later");
  expect(host.querySelector<HTMLButtonElement>('button[type="button"]')?.disabled).toBe(false);
  fetchMock.mockResolvedValueOnce(new Response(null, { status: 204 }));
  await submit();
  const [url, options] = fetchMock.mock.calls[1] as [string, RequestInit];
  expect(url).toBe("/api/auth/logout");
  expect(options.credentials).toBe("include");
  expect(new Headers(options.headers).get("Authorization")).toBe("Bearer logout-test-token");
  expect(sessions).toEqual([null]);
  expect(host.querySelector('a[href="/login"]')).not.toBeNull();
});