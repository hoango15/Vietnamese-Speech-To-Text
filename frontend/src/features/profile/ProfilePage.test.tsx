// @vitest-environment happy-dom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { MemoryRouter } from "react-router-dom";
import { afterEach, expect, it, vi } from "vitest";
import { AuthContext } from "../auth/AuthProvider";
import { NoticeProvider } from "../../shared/ui/NoticeProvider";
import { ProfilePage } from "./ProfilePage";

(globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;
let root: ReturnType<typeof createRoot> | undefined;
afterEach(async () => { await act(() => root?.unmount()); document.body.innerHTML = ""; vi.unstubAllGlobals(); });
const user = { user_id: "u1", full_name: "Nguyễn An", email: "an@example.test", user_role_code: "MEMBER" as const, is_active: true, created_at: "2026-12-01T00:00:00Z", company_id: null, company_name: null };

it("keeps account editing available when a profile response lacks user data and shows independent membership", async () => {
  vi.stubGlobal("fetch", async (path: string, options: RequestInit = {}) => path === "/api/users/me" && options.method === "PATCH"
    ? Response.json({ ...user, full_name: "Nguyễn Bình" }) : Response.json({ items: [], total: 0 }));
  const update = vi.fn();
  const host = document.createElement("div"); document.body.append(host); root = createRoot(host);
  await act(async () => root!.render(<MemoryRouter><AuthContext.Provider value={{ user, update, sessionEnded: false }}><NoticeProvider><ProfilePage /></NoticeProvider></AuthContext.Provider></MemoryRouter>));
  expect(host.querySelector("h1")?.textContent).toBe("Hồ sơ của tôi");
  expect(host.querySelector<HTMLInputElement>('[aria-label="Công ty"]')?.value).toBe("Chưa thuộc công ty");
  expect(host.querySelector<HTMLInputElement>('[aria-label="ID công ty"]')?.value).toBe("");
  const name = host.querySelector<HTMLInputElement>('.account-form input')!;
  await act(() => { Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(name, "Nguyễn Bình"); name.dispatchEvent(new Event("input", { bubbles: true })); });
  await act(async () => name.form!.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })));
  expect(update).toHaveBeenCalledWith(expect.objectContaining({ full_name: "Nguyễn Bình" }));
});
