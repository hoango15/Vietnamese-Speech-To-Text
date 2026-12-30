// @vitest-environment happy-dom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { Link, MemoryRouter, Route, Routes, useLocation } from "react-router-dom";
import { afterEach, expect, it, vi } from "vitest";
import { MediaPanel } from "./MediaPanel";
import type { Media, Project } from "../../../shared/types";
import { NoticeProvider } from "../../../shared/ui/NoticeProvider";

(globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;
let root: ReturnType<typeof createRoot>;
afterEach(async () => { if (root) await act(() => root.unmount()); document.body.innerHTML = ""; vi.useRealTimers(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });

function Location() { const location = useLocation(); return <><output>{location.search}</output><span data-current-path>{location.pathname}</span></>; }

async function mountSourceActions({ canManage = true, disabled = false, failDelete = false,
  deleteResponse = undefined as Promise<Response> | undefined, destination = "" } = {}) {
  const requests: { url: string; method: string }[] = [];
  vi.stubGlobal("fetch", async (url: string, options: RequestInit = {}) => {
    requests.push({ url, method: options.method ?? "GET" });
    if (url.endsWith("/playback")) return Response.json({ url: "/api/media/m2/stream", expires_in: 300 });
    if (url === "/api/media/m2/download") return new Response(new Blob(["audio"], { type: "audio/wav" }));
    if (options.method === "DELETE") return deleteResponse ?? (failDelete
      ? Response.json({ detail: "Không thể xóa tệp đang được xử lý." }, { status: 409 }) : new Response(null, { status: 204 }));
    return Response.json({ items: [], total: 0 });
  });
  const media: Media[] = ["m1", "m2"].map((id, index) => ({ media_file_id: id, project_id: "p1", media_kind_code: "ORIGINAL_AUDIO",
    is_current: index === 0, mime_type: "audio/wav", file_name: id + ".wav", file_size_bytes: 1024,
    duration_ms: 0, created_at: "2026-11-16T00:00:00Z" }));
  const host = document.createElement("div"); document.body.append(host); root = createRoot(host);
  const reload = vi.fn();
  await act(async () => root.render(<MemoryRouter initialEntries={["/projects/p1?media=m2&tab=content&jobs_q=audio"]}><NoticeProvider>
    <Routes><Route path="/projects/p1" element={<MediaPanel project={{ project_id: "p1", language_code: "vi", can_edit: false, can_manage: canManage } as Project}
      media={media} selectedId="m2" loading={false} error="" reload={reload} disabled={disabled} mediaRef={{ current: null }}
      canChangeSource={() => true} onUploading={() => {}} onProcessed={() => {}} />} />
      <Route path="*" element={<p>Another project</p>} /></Routes>
    {destination && <Link to={destination}>Navigate away</Link>}
    <Location />
  </NoticeProvider></MemoryRouter>));
  return { host, requests, reload };
}

it("downloads the selected source with its original filename", async () => {
  const downloads: { filename: string; url: string }[] = [];
  vi.spyOn(URL, "createObjectURL").mockReturnValue("blob:source-download");
  vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(function (this: HTMLAnchorElement) {
    downloads.push({ filename: this.download, url: this.href });
  });
  const { host, requests } = await mountSourceActions({ canManage: false });
  await act(() => [...host.querySelectorAll<HTMLButtonElement>("button")].find(button => button.textContent?.includes("Tải xuống"))!.click());
  expect(downloads).toEqual([{ filename: "m2.wav", url: "blob:source-download" }]);
  expect(requests).toContainEqual({ url: "/api/media/m2/download", method: "GET" });
});

it("clears only the deleted media parameter after confirmed removal", async () => {
  vi.stubGlobal("confirm", () => true);
  const { host, requests, reload } = await mountSourceActions();
  await act(() => host.querySelector<HTMLButtonElement>('[aria-label="Xóa tệp nguồn"]')!.click());
  expect(requests.filter(request => request.method === "DELETE")).toEqual([{ url: "/api/media/m2", method: "DELETE" }]);
  expect(reload).toHaveBeenCalledOnce();
  expect(host.querySelector("output")?.textContent).toBe("?tab=content&jobs_q=audio");
});

it.each([
  { path: "/projects/p1", search: "?media=m3&tab=jobs&jobs_q=new" },
  { path: "/projects/p2", search: "?media=other&tab=overview" },
])("does not restore the deleted source's URL after navigating to $path ($search)", async ({ path, search }) => {
  vi.stubGlobal("confirm", () => true);
  let finish!: (response: Response) => void;
  const deleteResponse = new Promise<Response>(resolve => { finish = resolve; });
  const { host, reload } = await mountSourceActions({ deleteResponse, destination: path + search });
  await act(() => host.querySelector<HTMLButtonElement>('[aria-label="Xóa tệp nguồn"]')!.click());
  await act(() => [...host.querySelectorAll<HTMLAnchorElement>("a")].find(link => link.textContent === "Navigate away")!.click());
  await act(async () => finish(new Response(null, { status: 204 })));
  expect(host.querySelector("[data-current-path]")?.textContent).toBe(path);
  expect(host.querySelector("output")?.textContent).toBe(search);
  expect(reload).toHaveBeenCalledOnce();
});

it("keeps the selected source when removal fails", async () => {
  vi.stubGlobal("confirm", () => true);
  const { host, reload } = await mountSourceActions({ failDelete: true });
  await act(() => host.querySelector<HTMLButtonElement>('[aria-label="Xóa tệp nguồn"]')!.click());
  expect(document.querySelector('[role="alert"]')?.textContent).toContain("Không thể xóa tệp đang được xử lý.");
  expect(reload).not.toHaveBeenCalled();
  expect(host.querySelector("output")?.textContent).toBe("?media=m2&tab=content&jobs_q=audio");
});

it("locks source selection and removal while source operations are disabled", async () => {
  const { host, requests } = await mountSourceActions({ disabled: true });
  expect(host.querySelector<HTMLSelectElement>('[aria-label="Chọn tệp xem trước"]')?.disabled).toBe(true);
  expect(host.querySelector<HTMLButtonElement>('[aria-label="Xóa tệp nguồn"]')?.disabled).toBe(true);
  await act(() => host.querySelector<HTMLButtonElement>('[aria-label="Xóa tệp nguồn"]')!.click());
  expect(requests.some(request => request.method === "DELETE")).toBe(false);
});

it("shows unknown audio duration instead of omitting it", async () => {
  const { host } = await mountSourceActions();
  expect(host.querySelector(".media-info")?.textContent).toContain("Chưa có thời lượng");
});

it("renews playback permission without restarting the active audio source", async () => {
  vi.useFakeTimers();
  let grants = 0;
  vi.stubGlobal("fetch", async (url: string) => {
    if (url.endsWith("/playback")) { grants++; return Response.json({ url: "/api/media/m1/stream", expires_in: 2 }); }
    return Response.json({ items: [], total: 0 });
  });
  const media = [{ media_file_id: "m1", project_id: "p1", media_kind_code: "ORIGINAL_AUDIO", is_current: true,
    mime_type: "audio/wav", file_name: "audio.wav", file_size_bytes: 1024, duration_ms: 10000, created_at: "2026-11-09" } as Media];
  const host = document.createElement("div"); document.body.append(host); root = createRoot(host);
  await act(async () => root.render(<MemoryRouter><MediaPanel project={{ project_id: "p1", language_code: "vi", can_edit: false, can_manage: false } as Project}
    media={media} loading={false} error="" reload={() => {}} mediaRef={{ current: null }} canChangeSource={() => true}
    onUploading={() => {}} onProcessed={() => {}} /></MemoryRouter>));
  const audio = host.querySelector<HTMLAudioElement>("audio")!;
  audio.currentTime = 4;
  await act(async () => vi.advanceTimersByTimeAsync(1800));
  expect(grants).toBe(2);
  expect(host.querySelector("audio")).toBe(audio);
  expect(audio.currentTime).toBe(4);
  await act(() => root.unmount());
  await act(async () => vi.advanceTimersByTimeAsync(4000));
  expect(grants).toBe(2);
});

it("streams large video without a blob download and retries a failed playback grant", async () => {
  let failed = true;
  const requests: string[] = [];
  vi.stubGlobal("fetch", async (url: string) => {
    requests.push(url);
    if (url.endsWith("/playback")) return failed ? Response.json({ detail: "Kết nối tạm lỗi" }, { status: 503 })
      : Response.json({ url: "/api/media/m1/stream", expires_in: 300 });
    return Response.json({ items: [], total: 0 });
  });
  const media = [{ media_file_id: "m1", project_id: "p1", media_kind_code: "ORIGINAL_VIDEO", is_current: true,
    mime_type: "video/mp4", file_name: "large.mp4", file_size_bytes: 1024 ** 3, duration_ms: 10000, created_at: "2026-11-09" } as Media];
  const host = document.createElement("div"); document.body.append(host); root = createRoot(host);
  await act(async () => root.render(<MemoryRouter><MediaPanel project={{ project_id: "p1", language_code: "vi", can_edit: false, can_manage: false } as Project}
    media={media} loading={false} error="" reload={() => {}} mediaRef={{ current: null }} canChangeSource={() => true}
    onUploading={() => {}} onProcessed={() => {}} /></MemoryRouter>));
  expect(host.querySelector('[role="alert"]')?.textContent).toContain("Kết nối tạm lỗi");
  failed = false;
  await act(async () => [...host.querySelectorAll("button")].find(button => button.textContent === "Thử lại")!.click());
  expect(host.querySelector("video")?.getAttribute("src")).toBe("/api/media/m1/stream");
  expect(requests.filter(url => url.endsWith("/download"))).toEqual([]);
});

it("aborts the previous source download on selection changes and the current download on unmount", async () => {
  const downloads: { url: string; signal: AbortSignal | null | undefined }[] = [];
  vi.stubGlobal("fetch", async (url: string, options: RequestInit = {}) => {
    if (url.endsWith("/download")) {
      downloads.push({ url, signal: options.signal });
      return new Promise<Response>(() => {});
    }
    return Response.json(url.endsWith("/capabilities") ? { asr: false, ocr: false } : { items: [], total: 0 });
  });
  const media = ["m1", "m2"].map((id, index) => ({ media_file_id: id, project_id: "p1", media_kind_code: "ORIGINAL_IMAGE",
    is_current: index === 0, mime_type: "image/png", file_name: id + ".png", file_size_bytes: 20,
    duration_ms: 0, created_at: "2026-11-05T00:00:00Z" } as Media));
  const host = document.createElement("div"); document.body.append(host); root = createRoot(host);
  await act(async () => root.render(<MemoryRouter><MediaPanel project={{ project_id: "p1", language_code: "vi", can_edit: false, can_manage: false } as Project}
    media={media} loading={false} error="" reload={() => {}} mediaRef={{ current: null }} canChangeSource={() => true}
    onUploading={() => {}} onProcessed={() => {}} /></MemoryRouter>));
  expect(downloads.map(download => download.url)).toEqual(["/api/media/m1/download"]);
  const select = host.querySelector<HTMLSelectElement>('[aria-label="Chọn tệp xem trước"]')!;
  await act(() => { select.value = "m2"; select.dispatchEvent(new Event("change", { bubbles: true })); });
  expect(downloads[0].signal?.aborted).toBe(true);
  expect(downloads[1].signal?.aborted).toBe(false);
  await act(() => root.unmount());
  expect(downloads[1].signal?.aborted).toBe(true);
});
