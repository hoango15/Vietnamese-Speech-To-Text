// @vitest-environment happy-dom
import { act } from "react";
import { afterEach, beforeAll, beforeEach, expect, it, vi } from "vitest";

vi.mock("./app/App", () => ({ default: () => null }));
(globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;

beforeAll(async () => {
  document.body.innerHTML = '<div id="root"></div>';
  await act(async () => { await import("./main"); });
});
beforeEach(() => sessionStorage.clear());
afterEach(() => vi.restoreAllMocks());

it("reloads the current page once when an outdated build cannot load a module", () => {
  const reload = vi.spyOn(window.location, "reload").mockImplementation(() => {});
  const path = location.href;
  const first = new Event("vite:preloadError", { cancelable: true });
  window.dispatchEvent(first);
  expect(reload).toHaveBeenCalledTimes(1);
  expect(first.defaultPrevented).toBe(true);
  expect(location.href).toBe(path);

  const repeated = new Event("vite:preloadError", { cancelable: true });
  window.dispatchEvent(repeated);
  expect(reload).toHaveBeenCalledTimes(1);
  expect(repeated.defaultPrevented).toBe(false);
});

it("leaves module errors for the route boundary when reload protection cannot be stored", () => {
  vi.spyOn(window.sessionStorage, "setItem").mockImplementation(() => { throw new Error("Storage blocked"); });
  const reload = vi.spyOn(window.location, "reload").mockImplementation(() => {});
  const event = new Event("vite:preloadError", { cancelable: true });
  window.dispatchEvent(event);
  expect(reload).not.toHaveBeenCalled();
  expect(event.defaultPrevented).toBe(false);
});
