// @vitest-environment happy-dom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { api } from "../../shared/api/client";
import type { Session } from "../../shared/types";
import { AuthProvider, useAuth } from "./AuthProvider";

(globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;
const session: Session = {
  access_token: "restored-token",
  user: { user_id: "owner", email: "owner@example.test", full_name: "Owner", user_role_code: "MEMBER",
    is_active: true, created_at: "2026-12-20T00:00:00Z" },
};
let host: HTMLDivElement;
let root: ReturnType<typeof createRoot> | undefined;
let fetchMock: ReturnType<typeof vi.fn>;

function SessionView({ ready }: { ready: boolean }) {
  const { user, sessionEnded } = useAuth();
  return <main><p role="status">{ready ? "Ready" : "Restoring session"}</p>
    <p>{user?.email ?? "Signed out"}</p>{sessionEnded && <p role="alert">Session expired</p>}</main>;
}

beforeEach(() => {
  api.setSession(null);
  localStorage.clear();
  sessionStorage.clear();
  host = document.createElement("div");
  document.body.append(host);
  fetchMock = vi.fn(async () => { throw new Error("Unexpected API request"); });
  vi.stubGlobal("fetch", fetchMock);
});
afterEach(async () => {
  if (root) await act(() => root!.unmount());
  root = undefined;
  api.setSession(null);
  vi.unstubAllGlobals();
  document.body.innerHTML = "";
});
async function mount() {
  root = createRoot(host);
  await act(async () => root!.render(<AuthProvider>{ready => <SessionView ready={ready} />}</AuthProvider>));
}

it("restores a cookie session before showing the account and keeps its token out of browser storage", async () => {
  let finish!: (response: Response) => void;
  fetchMock.mockImplementationOnce(() => new Promise<Response>(resolve => { finish = resolve; }));
  await mount();
  expect(host.querySelector('[role="status"]')?.textContent).toBe("Restoring session");
  expect(host.textContent).not.toContain(session.user.email);
  const [url, options] = fetchMock.mock.calls[0] as [string, RequestInit];
  expect(url).toBe("/api/auth/refresh");
  expect(options.method).toBe("POST");
  expect(options.credentials).toBe("include");
  await act(async () => finish(Response.json(session)));
  expect(host.querySelector('[role="status"]')?.textContent).toBe("Ready");
  expect(host.textContent).toContain(session.user.email);
  fetchMock.mockResolvedValueOnce(Response.json({ items: [], total: 0 }));
  await api.request("/projects");
  expect(new Headers((fetchMock.mock.calls[1] as [string, RequestInit])[1].headers).get("Authorization")).toBe("Bearer restored-token");
  expect(localStorage.length).toBe(0);
  expect(sessionStorage.length).toBe(0);
});

it.each([401, 503])("finishes initial restoration without a false expiry notice after HTTP%d", async status => {
  fetchMock.mockResolvedValueOnce(Response.json({ detail: "Unavailable" }, { status }));
  await mount();
  expect(host.querySelector('[role="status"]')?.textContent).toBe("Ready");
  expect(host.textContent).toContain("Signed out");
  expect(host.querySelector('[role="alert"]')).toBeNull();
});

it("reports an ended session and clears that notice when another account signs in", async () => {
  fetchMock.mockResolvedValueOnce(Response.json(session));
  await mount();
  await act(() => api.setSession(null));
  expect(host.textContent).toContain("Signed out");
  expect(host.querySelector('[role="alert"]')?.textContent).toBe("Session expired");
  const next: Session = { ...session, access_token: "new-login", user: { ...session.user, user_id: "next", email: "next@example.test" } };
  await act(() => api.setSession(next));
  expect(host.textContent).toContain("next@example.test");
  expect(host.textContent).not.toContain(session.user.email);
  expect(host.querySelector('[role="alert"]')).toBeNull();
});

it("does not replace a new login with a delayed bootstrap refresh", async () => {
  let finish!: (response: Response) => void;
  fetchMock.mockImplementationOnce(() => new Promise<Response>(resolve => { finish = resolve; }));
  await mount();
  const next: Session = { ...session, access_token: "new-login", user: { ...session.user, user_id: "next", email: "next@example.test" } };
  await act(() => api.setSession(next));
  await act(async () => finish(Response.json(session)));
  expect(host.querySelector('[role="status"]')?.textContent).toBe("Ready");
  expect(host.textContent).toContain("next@example.test");
  expect(host.textContent).not.toContain(session.user.email);
});

it("preserves an active account when token refresh temporarily fails", async () => {
  fetchMock.mockResolvedValueOnce(Response.json(session));
  await mount();
  fetchMock.mockResolvedValueOnce(Response.json({ detail: "Expired access token" }, { status: 401 }))
    .mockResolvedValueOnce(Response.json({ detail: "Try again later" }, { status: 503 }));
  await act(async () => {
    await expect(api.request("/projects")).rejects.toMatchObject({ status: 503 });
  });
  expect(host.textContent).toContain(session.user.email);
  expect(host.querySelector('[role="alert"]')).toBeNull();
});

it("loads avatars on demand and discards an image after the account changes", async () => {
  let finish!: (response: Response) => void;
  fetchMock.mockResolvedValueOnce(Response.json(session))
    .mockImplementationOnce(() => new Promise<Response>(resolve => { finish = resolve; }));
  const create = vi.spyOn(URL, "createObjectURL").mockReturnValue("blob:avatar");
  function AvatarView() {
    const { avatarUrl, reloadAvatar } = useAuth();
    return <><button onClick={() => reloadAvatar?.()}>Load avatar</button>{avatarUrl && <img src={avatarUrl} alt="Avatar" />}</>;
  }
  root = createRoot(host);
  await act(async () => root!.render(<AuthProvider>{ready => ready ? <AvatarView /> : <p>Loading</p>}</AuthProvider>));
  expect(fetchMock).toHaveBeenCalledTimes(1);
  await act(async () => host.querySelector<HTMLButtonElement>("button")!.click());
  expect(fetchMock.mock.calls.at(-1)?.[0]).toBe("/api/users/me/avatar");
  await act(() => api.setSession({ ...session, user: { ...session.user, user_id: "another" } }));
  await act(async () => finish(new Response(new Blob(["avatar"], { type: "image/png" }))));
  expect(create).not.toHaveBeenCalled();
  expect(host.querySelector("img")).toBeNull();
  create.mockRestore();
});
