// @vitest-environment happy-dom
import { act, type ReactNode } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, expect, it, vi } from "vitest";
import App from "./App";

vi.mock("../features/auth/AuthProvider", () => ({
  AuthProvider: ({ children }: { children: (ready: boolean) => ReactNode }) => children(true),
}));
vi.mock("../features/auth/LoginPage", () => {
  return { LoginPage: () => { throw new TypeError("Failed to fetch dynamically imported module: /assets/removed.js"); } };
});
(globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;
let root: ReturnType<typeof createRoot>;

afterEach(async () => {
  await act(async () => root?.unmount());
  vi.restoreAllMocks();
  document.body.innerHTML = "";
});

it("shows a Vietnamese recovery screen and a working reload action when a route import fails", async () => {
  vi.spyOn(console, "error").mockImplementation(() => {});
  const reload = vi.spyOn(window.location, "reload").mockImplementation(() => {});
  window.history.replaceState(null, "", "/login");
  const host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  await act(async () => root.render(<App />));
  await vi.waitFor(() => expect(host.querySelector("h1")?.textContent).toBe("Không thể tải trang"));
  expect(host.querySelector('[role="alert"]')).not.toBeNull();
  expect(host.textContent).not.toContain("Failed to fetch dynamically imported module");
  const button = [...host.querySelectorAll("button")].find(item => item.textContent === "Tải lại trang")!;
  await act(async () => button.click());
  expect(reload).toHaveBeenCalledTimes(1);
  expect(host.querySelector('a[href="/"]')).not.toBeNull();
});
