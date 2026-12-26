// @vitest-environment happy-dom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { createMemoryRouter, RouterProvider } from "react-router-dom";
import { afterEach, expect, it, vi } from "vitest";
import { SearchPage } from "./SearchPage";

(globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;
const roots: ReturnType<typeof createRoot>[] = [];
afterEach(async () => {
  for (const root of roots) await act(() => root.unmount());
  roots.length = 0;
  document.body.innerHTML = "";
  vi.unstubAllGlobals();
});
const result = {
  project_id: "p1", project_title: "Họp sản phẩm", media_file_id: "m1", segment_id: "s1", segment_no: 3,
  segment_text: "Kế hoạch <script>không thực thi</script>", start_ms: 65250, end_ms: 70100, speaker_name: "Minh",
};
async function mount(entry = "/search") {
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  roots.push(root);
  const router = createMemoryRouter([
    { path: "/search", element: <SearchPage /> },
    { path: "/projects/:id", element: <p>Editor dự án</p> },
  ], { initialEntries: [entry] });
  await act(async () => root.render(<RouterProvider router={router} />));
  return { host, router };
}
function button(host: HTMLElement, text: string) {
  return [...host.querySelectorAll<HTMLButtonElement>("button")].find(item => item.textContent?.trim() === text)!;
}
async function submit(host: HTMLElement, value: string) {
  const input = host.querySelector<HTMLInputElement>("#transcript-query")!;
  await act(() => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, value);
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
  await act(async () => host.querySelector("form")!.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })));
}

it("waits for a nonblank search instead of fetching every transcript", async () => {
  const requests: string[] = [];
  vi.stubGlobal("fetch", async (url: string) => { requests.push(url); return Response.json({ items: [], total: 0 }); });
  const { host } = await mount("/search?q=%20%20");
  expect(requests).toEqual([]);
  expect(host.textContent).toContain("Nhập từ khóa");
  expect(host.querySelector('label[for="transcript-query"]')?.textContent).toBe("Tìm trong bản chép lời");
});

it("renders safe results and preserves the Git source and timestamp link contract", async () => {
  const requests: string[] = [];
  vi.stubGlobal("fetch", async (url: string) => { requests.push(url); return Response.json({ items: [result], total: 1 }); });
  const { host, router } = await mount("/search?q=K%E1%BA%BF%20ho%E1%BA%A1ch");
  expect(requests).toEqual(["/api/search/transcripts?q=K%E1%BA%BF%20ho%E1%BA%A1ch&page=1&page_size=20"]);
  expect(host.textContent).toContain("Minh");
  expect(host.textContent).toContain("00:01:05");
  expect(host.textContent).toContain(result.segment_text);
  expect(host.querySelector("mark")?.textContent).toBe("Kế hoạch");
  expect(host.querySelector("script")).toBeNull();
  const link = host.querySelector<HTMLAnchorElement>('a[href^="/projects/"]')!;
  expect(link.getAttribute("href")).toBe("/projects/p1?tab=content&media=m1&t=65250");
  await act(() => link.click());
  expect(router.state.location.pathname).toBe("/projects/p1");
  expect(router.state.location.search).toBe("?tab=content&media=m1&t=65250");
});

it("highlights every unaccented literal match while preserving original accents", async () => {
  const segment_text = "Đề án (A), rồi ĐỀ ÁN (a).";
  vi.stubGlobal("fetch", async () => Response.json({ items: [{ ...result, segment_text }], total: 1 }));
  const { host } = await mount("/search?q=de%20an%20%28a%29");
  expect([...host.querySelectorAll("mark")].map(mark => mark.textContent)).toEqual(["Đề án (A)", "ĐỀ ÁN (a)"]);
  expect(host.querySelector(".search-result-body p")?.textContent).toBe(segment_text);
});

it("keeps project scope and pagination in the URL when submitting a trimmed query", async () => {
  const requests: string[] = [];
  vi.stubGlobal("fetch", async (url: string) => { requests.push(url); return Response.json({ items: [result], total: 41 }); });
  const { host, router } = await mount("/search?q=old&page=2&project_id=p1");
  await act(async () => button(host, "Sau").click());
  expect(new URLSearchParams(router.state.location.search).get("page")).toBe("3");
  await submit(host, "  50% & kế hoạch  ");
  const params = new URLSearchParams(router.state.location.search);
  expect(params.get("q")).toBe("50% & kế hoạch");
  expect(params.get("project_id")).toBe("p1");
  expect(params.has("page")).toBe(false);
  expect(requests.at(-1)).toBe("/api/search/transcripts?q=50%25%20%26%20k%E1%BA%BF%20ho%E1%BA%A1ch&page=1&page_size=20&project_id=p1");
  await act(async () => router.navigate(-1));
  expect(host.querySelector<HTMLInputElement>("#transcript-query")?.value).toBe("old");
});

it("shows failures and retries the same search including an empty response", async () => {
  let failed = true;
  vi.stubGlobal("fetch", async () => failed
    ? Response.json({ detail: "Không tải được kết quả" }, { status: 503 })
    : Response.json({ items: [], total: 0 }));
  const { host } = await mount("/search?q=missing");
  expect(host.querySelector('[role="alert"]')?.textContent).toContain("Không tải được kết quả");
  failed = false;
  await act(async () => button(host, "Thử lại").click());
  expect(host.querySelector('[role="alert"]')).toBeNull();
  expect(host.textContent).toContain("Không có kết quả");
});

it("shows pending state, normalizes invalid pages and cancels replaced searches", async () => {
  const requests: { url: string; signal: AbortSignal }[] = [];
  vi.stubGlobal("fetch", (url: string, options: RequestInit) => {
    requests.push({ url, signal: options.signal as AbortSignal });
    return new Promise<Response>(() => {});
  });
  const { host, router } = await mount("/search?q=hello&page=oops&project_id=p1");
  expect(host.querySelector('[role="status"]')?.textContent).toContain("Đang tải");
  expect(requests[0].url).toBe("/api/search/transcripts?q=hello&page=1&page_size=20&project_id=p1");
  await act(async () => router.navigate("/search?q=new&project_id=p1"));
  expect(requests[0].signal.aborted).toBe(true);
  expect(requests.at(-1)?.url).toBe("/api/search/transcripts?q=new&page=1&page_size=20&project_id=p1");
});
