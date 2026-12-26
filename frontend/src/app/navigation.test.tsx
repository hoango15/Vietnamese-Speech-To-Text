// @vitest-environment happy-dom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, expect, it, vi } from "vitest";
import App from "./App";
import { waitForPage } from "../test/waitForPage";

(globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;
const roots: ReturnType<typeof createRoot>[] = [];
afterEach(async () => {
  for (const root of roots) await act(() => root.unmount());
  roots.length = 0; document.body.innerHTML = ""; vi.unstubAllGlobals();
});
async function mount(path: string) {
  const user = { user_id: "u1", full_name: "Nguyễn An", email: "an@example.com", user_role_code: "MEMBER",
    is_active: true, created_at: "2026-12-26T00:00:00Z", company_id: "c1", company_name: "Studio" };
  vi.stubGlobal("fetch", async (input: string) => {
    if (input === "/api/auth/refresh") return Response.json({ access_token: "token", user });
    if (input === "/api/users/me") return Response.json(user);
    if (input === "/api/organizations/current") return Response.json({ organization_id: "o1", organization_name: "Studio", season: "christmas" });
    if (input === "/api/payments/resources") return Response.json({ enabled: true, free_daily_limit: 3, free_max_minutes: 50,
      free_remaining: 2, personal: { wallet_id: "w1", balance: 0, can_topup: true }, company: null });
    return Response.json({ items: [], total: 0, unread_count: 0 });
  });
  window.history.replaceState(null, "", path);
  const host = document.createElement("div"); document.body.append(host);
  const root = createRoot(host); roots.push(root);
  await act(() => root.render(<App />)); await waitForPage(host);
  return host;
}

it("keeps workspace settings reachable with its notification tab after adding seasonal layout", async () => {
  const host = await mount("/settings?tab=notifications");
  expect(host.querySelector('aside a[href="/settings"]')).not.toBeNull();
  expect(host.querySelector('[role="tab"][aria-selected="true"]')?.textContent).toBe("Thông báo");
  expect(host.querySelector(".season-banner")?.textContent).toContain("Giáng sinh an lành");
  expect(window.location.pathname).toBe("/settings");
});

it("opens the enhanced profile while keeping the existing profile API and account fields", async () => {
  const host = await mount("/profile");
  expect(host.querySelector<HTMLInputElement>('.account-form input')?.value).toBe("Nguyễn An");
  expect(host.querySelector('input[aria-label="ID công ty"]')?.getAttribute("value")).toBe("c1");
  expect(host.querySelector('input[type="file"]')).not.toBeNull();
  expect(host.querySelector('aside a[href="/settings"]')).not.toBeNull();
});
