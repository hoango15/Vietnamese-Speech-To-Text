// @vitest-environment happy-dom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, expect, it, vi } from "vitest";
import { ApiError } from "../api/client";
import { useResource } from "./useResource";

(globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;
let root: ReturnType<typeof createRoot>;
let host: HTMLDivElement;
afterEach(async () => {
  if (root) await act(() => root.unmount());
  document.body.innerHTML = "";
  vi.unstubAllGlobals();
});

function Resource({ path, empty404 = false }: { path: string | null; empty404?: boolean }) {
  const resource = useResource<{ name: string }>(path, empty404);
  const cause = resource.errorCause;
  return <>
    <output data-testid="cause">{cause === null ? "none" : cause instanceof ApiError ? `ApiError:${cause.status}` : "unknown"}</output>
    <output data-testid="error">{resource.error}</output>
    <output data-testid="data">{resource.data?.name ?? "empty"}</output>
    <output data-testid="loading">{String(resource.loading)}</output>
    <button onClick={resource.reload}>Retry</button>
    <button onClick={() => resource.setData({ name: "local" })}>Set data</button>
  </>;
}
async function render(path: string | null, empty404 = false) {
  if (!host) {
    host = document.createElement("div");
    document.body.append(host);
    root = createRoot(host);
  } else if (!host.isConnected) {
    host = document.createElement("div");
    document.body.append(host);
    root = createRoot(host);
  }
  await act(() => root.render(<Resource path={path} empty404={empty404} />));
}
const value = (name: string) => host.querySelector(`[data-testid="${name}"]`)!.textContent;
const response = (status: number, body: unknown) => new Response(JSON.stringify(body), { status });
function pendingResponse() {
  let resolve!: (value: Response) => void;
  const promise = new Promise<Response>(done => { resolve = done; });
  return { promise, resolve };
}

it("retains a forbidden response as an ApiError while preserving the display error", async () => {
  vi.stubGlobal("fetch", async () => response(403, { detail: "Forbidden" }));
  await render("/resources");
  expect(value("cause")).toBe("ApiError:403");
  expect(value("error")).toBe("Forbidden");
  expect(value("loading")).toBe("false");
});

it("clears the cause on retry and keeps reload and setData working", async () => {
  const retry = pendingResponse();
  vi.stubGlobal("fetch", vi.fn()
    .mockResolvedValueOnce(response(403, { detail: "Forbidden" }))
    .mockReturnValueOnce(retry.promise));
  await render("/resources");
  expect(value("cause")).toBe("ApiError:403");
  await act(() => host.querySelectorAll("button")[0].click());
  expect(value("loading")).toBe("true");
  expect(value("cause")).toBe("none");
  await act(async () => retry.resolve(response(200, { name: "recovered" })));
  expect(value("data")).toBe("recovered");
  expect(value("error")).toBe("");
  expect(value("cause")).toBe("none");
  await act(() => host.querySelectorAll("button")[1].click());
  expect(value("data")).toBe("local");
});

it("clears a previous cause when the path changes or is disabled", async () => {
  const next = pendingResponse();
  vi.stubGlobal("fetch", vi.fn()
    .mockResolvedValueOnce(response(403, { detail: "Forbidden" }))
    .mockReturnValueOnce(next.promise));
  await render("/resources");
  expect(value("cause")).toBe("ApiError:403");
  await render("/other");
  expect(value("cause")).toBe("none");
  expect(value("error")).toBe("");
  expect(value("loading")).toBe("true");
  await render(null);
  expect(value("cause")).toBe("none");
  expect(value("data")).toBe("empty");
  expect(value("loading")).toBe("false");
});

it("treats an allowed empty 404 as no error after a prior failure", async () => {
  vi.stubGlobal("fetch", vi.fn()
    .mockResolvedValueOnce(response(403, { detail: "Forbidden" }))
    .mockResolvedValueOnce(response(404, { detail: "Missing" })));
  await render("/resources", true);
  expect(value("cause")).toBe("ApiError:403");
  await act(() => host.querySelector("button")!.click());
  expect(value("cause")).toBe("none");
  expect(value("error")).toBe("");
  expect(value("data")).toBe("empty");
  expect(value("loading")).toBe("false");
});

it.each([200, 403])("ignores a canceled stale %s response after the current request fails", async (status) => {
  const stale = pendingResponse();
  vi.stubGlobal("fetch", vi.fn()
    .mockReturnValueOnce(stale.promise)
    .mockResolvedValueOnce(response(403, { detail: "Current failure" })));
  await render("/stale");
  await render("/current");
  expect(value("cause")).toBe("ApiError:403");
  await act(() => host.querySelectorAll("button")[1].click());
  await act(async () => stale.resolve(response(status, status === 200 ? { name: "stale" } : { detail: "Stale failure" })));
  expect(value("cause")).toBe("ApiError:403");
  expect(value("error")).toBe("Current failure");
  expect(value("data")).toBe("local");
});
