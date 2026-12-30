// @vitest-environment happy-dom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, expect, it, vi } from "vitest";
import { useResource } from "./useResource";

(globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;
const host = document.createElement("div");
let root: ReturnType<typeof createRoot>;
afterEach(async () => {
  if (root) await act(() => root.unmount());
  vi.unstubAllGlobals();
});
function Resource({ path }: { path: string | null }) {
  const { data, error, loading } = useResource<{ name: string }>(path);
  return <p>{data?.name ?? "empty"}|{error}|{String(loading)}</p>;
}
it("does not expose the previous resource while the next one is loading", async () => {
  vi.stubGlobal("fetch", (url: string) => url.endsWith("/first")
    ? Promise.resolve(Response.json({ name: "First resource" }))
    : new Promise(() => {}));
  root = createRoot(host);
  await act(async () => root.render(<Resource path="/first" />));
  expect(host.textContent).toBe("First resource||false");
  await act(async () => root.render(<Resource path="/second" />));
  expect(host.textContent).toBe("empty||true");
});
it("clears data and errors when a resource is disabled", async () => {
  vi.stubGlobal("fetch", async () => Response.json({ detail: "Unavailable" }, { status: 503 }));
  root = createRoot(host);
  await act(async () => root.render(<Resource path="/first" />));
  expect(host.textContent).toContain("Unavailable");
  await act(async () => root.render(<Resource path={null} />));
  expect(host.textContent).toBe("empty||false");
});
