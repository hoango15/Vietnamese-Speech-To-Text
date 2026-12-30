// @vitest-environment happy-dom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, expect, it, vi } from "vitest";
import { api } from "../../../shared/api/client";
import type { Project } from "../../../shared/types";
import { NoticeProvider } from "../../../shared/ui/NoticeProvider";
import { UploadPanel } from "./UploadPanel";
import { browserRecording } from "./recording.test-helpers";

(globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;
const roots: ReturnType<typeof createRoot>[] = [];
afterEach(async () => {
  for (const root of roots) await act(() => root.unmount());
  roots.length = 0;
  document.body.innerHTML = "";
  localStorage.clear();
  vi.unstubAllGlobals();
});
const project: Project = {
  project_id: "picker-project", project_title: "Nguồn của tôi", project_description: "", language_code: "vi",
  project_scope: "PERSONAL", project_type: "VIDEO", project_status_code: "DRAFT",
  owner_user_id: "u1", owner_name: "Nguyễn An", member_count: 0, can_edit: true, can_manage: true,
  can_invite: false, deleted_at: null, created_at: "2026-11-03T00:00:00Z", updated_at: "2026-11-03T00:00:00Z",
};
async function mount(kind: Project["project_type"] = "VIDEO", failQueue = false, queueResponse?: Promise<Response>, diarization = false, onUploading = (_busy: boolean) => {}, maxUploadBytes = 1024) {
  const requests: { url: string; method: string; body: unknown; headers: Headers }[] = [];
  let offset = 0;
  const completed = vi.fn();
  const started = vi.fn();
  vi.stubGlobal("fetch", async (url: string, options: RequestInit = {}) => {
    const method = options.method ?? "GET";
    const body = typeof options.body === "string" ? JSON.parse(options.body) : options.body;
    requests.push({ url, method, body, headers: new Headers(options.headers) });
    if (url === "/api/system/capabilities") return Response.json({
      asr: true, ocr: true, diarization, llm: false, asr_model: "base", max_upload_bytes: maxUploadBytes,
    });
    if (url === "/api/uploads/upload-1/complete") return Response.json({ media_file_id: "media-1", media_kind_code: kind === "IMAGE" ? "ORIGINAL_IMAGE" : "ORIGINAL_VIDEO" });
    if (url === "/api/projects/picker-project/jobs") return queueResponse ?? (failQueue
      ? Response.json({ detail: "Hàng đợi chưa sẵn sàng" }, { status: 503 })
      : Response.json({ job_id: "job-1", media_file_id: "media-1", job_status_code: "QUEUED" }));
    if (url === "/api/uploads/init") offset = 0;
    if (method === "PATCH") offset += (body as Blob).size;
    return Response.json({ upload_id: "upload-1", uploaded_size_bytes: offset, expected_size_bytes: 4,
      upload_status_code: "UPLOADING" });
  });
  api.setSession(null);
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  roots.push(root);
  await act(async () => root.render(<NoticeProvider><UploadPanel
    project={{ ...project, project_type: kind }} hasSource={false}
    canChangeSource={() => true} onUploading={onUploading} onComplete={completed} onStarted={started}
  /></NoticeProvider>));
  return { host, requests, completed, started };
}
function button(host: HTMLElement, text: string) {
  return [...host.querySelectorAll("button")].find(item => item.textContent?.trim() === text)!;
}
function drop(host: HTMLElement, data: DataTransfer) {
  const event = new Event("drop", { bubbles: true, cancelable: true });
  Object.defineProperty(event, "dataTransfer", { value: data });
  host.querySelector(".upload-drop")!.dispatchEvent(event);
}
it("uploads the whole batch and offers checkout for each unpaid source", async () => {
  const { host, completed } = await mount();
  const original = globalThis.fetch;
  vi.stubGlobal("fetch", (url: string, init?: RequestInit) => url === "/api/projects/picker-project/jobs"
    ? Promise.resolve(Response.json({ detail: "Cần thanh toán" }, { status: 402 })) : original(url, init));
  const files = new DataTransfer();
  files.items.add(new File(["aaaa"], "mot.mp4", { type: "video/mp4" }));
  files.items.add(new File(["bbbb"], "hai.mp4", { type: "video/mp4" }));
  await act(async () => drop(host, files));
  await act(async () => button(host, "Tải lên").click());
  expect(completed).toHaveBeenCalledTimes(2);
  expect(host.querySelectorAll('.upload-checkouts a[href^="/payments?"]')).toHaveLength(2);
  expect(host.textContent).not.toContain("chưa tạo được tác vụ");
});
it("keeps upload and navigation locked until server cancellation finishes", async () => {
  const onUploading = vi.fn();
  const { host } = await mount("VIDEO", false, undefined, false, onUploading);
  const original = globalThis.fetch;
  let finishCancel!: (response: Response) => void;
  const canceled = new Promise<Response>(resolve => { finishCancel = resolve; });
  vi.stubGlobal("fetch", (url: string, options: RequestInit = {}) => {
    if (options.method === "PATCH") return new Promise<Response>((_resolve, reject) => {
      options.signal!.addEventListener("abort", () => reject(new DOMException("Paused", "AbortError")), { once: true });
    });
    if (options.method === "DELETE") return canceled;
    return original(url, options);
  });
  await select(host, new File(["clip"], "hop.mp4", { type: "video/mp4" }), "picker");
  await act(async () => button(host, "Tải lên").click());
  expect(button(host, "Hủy phiên")).toBeDefined();
  await act(async () => button(host, "Hủy phiên").click());
  try {
    expect(button(host, "Tiếp tục")?.disabled ?? true).toBe(true);
    expect(button(host, "Chọn tệp từ máy tính").disabled).toBe(true);
    expect(onUploading.mock.lastCall).toEqual([true]);
  } finally {
    await act(async () => finishCancel(Response.json({ ok: true })));
  }
  expect(button(host, "Tải lên").disabled).toBe(true);
  expect(button(host, "Chọn tệp từ máy tính").disabled).toBe(false);
  expect(onUploading.mock.lastCall).toEqual([false]);
});
it("releases the parent upload lock when the panel is removed", async () => {
  const onUploading = vi.fn();
  const { host } = await mount("VIDEO", false, undefined, false, onUploading);
  const original = globalThis.fetch;
  vi.stubGlobal("fetch", (url: string, options: RequestInit = {}) => {
    if (options.method === "PATCH") return new Promise<Response>((_resolve, reject) => {
      options.signal!.addEventListener("abort", () => reject(new DOMException("Removed", "AbortError")), { once: true });
    });
    return original(url, options);
  });
  await select(host, new File(["clip"], "hop.mp4", { type: "video/mp4" }), "picker");
  await act(async () => button(host, "Tải lên").click());
  expect(onUploading.mock.lastCall).toEqual([true]);
  await act(async () => roots.pop()!.unmount());
  expect(onUploading.mock.lastCall).toEqual([false]);
});
async function select(host: HTMLElement, file: File, method: "picker" | "drop") {
  const data = new DataTransfer();
  data.items.add(file);
  await act(() => {
    if (method === "drop") drop(host, data);
    else {
      const input = host.querySelector<HTMLInputElement>('input[type="file"]')!;
      Object.defineProperty(input, "files", { value: data.files, configurable: true });
      input.dispatchEvent(new Event("change", { bubbles: true }));
    }
  });
}

it("pauses an in-flight chunk and resumes from the server offset", async () => {
  const { host, requests } = await mount("VIDEO", false, undefined, false, undefined, 20 * 1024 * 1024);
  await act(() => host.querySelector<HTMLInputElement>('[aria-label="Xử lý sau khi tải lên"]')!.click());
  const original = globalThis.fetch;
  let patches = 0;
  vi.stubGlobal("fetch", (url: string, options: RequestInit = {}) => {
    if (options.method === "PATCH" && ++patches === 2)
      return new Promise<Response>((_resolve, reject) => options.signal!.addEventListener("abort", () => reject(new DOMException("Paused", "AbortError")), { once: true }));
    return original(url, options);
  });
  await select(host, new File([new Uint8Array(6 * 1024 * 1024)], "large.mp4", { type: "video/mp4" }), "picker");
  await act(() => button(host, "Tải lên").click());
  expect(host.querySelector('[role="progressbar"]')?.getAttribute("aria-valuenow")).toBe("83");
  await act(() => button(host, "Tạm dừng").click());
  expect(host.querySelector(".upload-card")?.textContent).toContain("Đã tạm dừng");
  expect(localStorage.length).toBe(1);
  await act(() => button(host, "Tiếp tục").click());
  expect(requests.filter(item => item.method === "PATCH")).toHaveLength(2);
  expect(requests.filter(item => item.method === "PATCH").at(-1)?.headers.get("Upload-Offset")).toBe("5242880");
  expect(requests.filter(item => item.url === "/api/uploads/init")).toHaveLength(1);
  expect(host.querySelector(".upload-card")?.textContent).toContain("Đã tải lên");
  expect(localStorage.length).toBe(0);
});
it.each(["picker", "drop"] as const)("uploads the local file selected by %s", async (method) => {
  const { host, requests, completed } = await mount();
  const picker = button(host, "Chọn tệp từ máy tính");
  expect(picker).toBeDefined();
  if (method === "picker") {
    const input = host.querySelector<HTMLInputElement>('input[type="file"]')!;
    const clicked = vi.fn();
    input.addEventListener("click", clicked);
    await act(() => picker.click());
    expect(clicked).toHaveBeenCalledOnce();
  }
  await select(host, new File(["clip"], "bai-giang.mp4", { type: "video/mp4" }), method);
  expect(host.textContent).toContain("bai-giang.mp4");
  expect(requests.filter(request => request.url === "/api/uploads/init")).toHaveLength(0);
  await act(async () => button(host, "Tải lên").click());
  expect(requests.find(request => request.url === "/api/uploads/init")?.body).toEqual({
    project_id: "picker-project", file_name: "bai-giang.mp4", mime_type: "video/mp4", expected_size_bytes: 4,
  });
  expect(await (requests.find(request => request.method === "PATCH")!.body as Blob).text()).toBe("clip");
  expect(requests.some(request => request.url === "/api/uploads/upload-1/complete")).toBe(true);
  expect(completed).toHaveBeenCalledOnce();
});
it("uploads a live microphone recording without automatically creating a processing job", async () => {
  browserRecording();
  const { host, requests, completed, started } = await mount("AUDIO");
  await act(async () => button(host, "Bắt đầu thu").click());
  expect(button(host, "Chọn tệp từ máy tính").disabled).toBe(true);
  await act(() => button(host, "Dừng thu").click());
  await act(() => button(host, "Dùng bản thu làm nguồn").click());
  await act(async () => button(host, "Tải lên").click());
  const payload = requests.find(request => request.url === "/api/uploads/init")?.body as Record<string, unknown>;
  expect(payload.file_name).toMatch(/\.weba$/);
  expect(payload.mime_type).toBe("audio/webm;codecs=opus");
  expect(await (requests.find(request => request.method === "PATCH")!.body as Blob).text()).toBe("recorded-audio");
  expect(completed).toHaveBeenCalledOnce();
  expect(started).not.toHaveBeenCalled();
});
it.each(["VIDEO", "IMAGE"] as const)("does not offer audio recording inside a %s project", async kind => {
  browserRecording();
  const { host } = await mount(kind);
  expect(button(host, "Bắt đầu thu")).toBeUndefined();
});
it("clears a discarded recording from the pending upload", async () => {
  browserRecording(); vi.stubGlobal("confirm", () => true);
  const { host } = await mount("AUDIO");
  await act(async () => button(host, "Bắt đầu thu").click());
  await act(() => button(host, "Dừng thu").click());
  await act(() => button(host, "Dùng bản thu làm nguồn").click());
  expect(button(host, "Tải lên").disabled).toBe(false);
  await act(() => button(host, "Bỏ bản thu").click());
  expect(button(host, "Tải lên").disabled).toBe(true);
});
it.each([
  ["VIDEO", ".mp4", ".wav"], ["IMAGE", ".png", ".mp4"],
  ["AUDIO", ".wav", ".png"], ["LECTURE", ".mp4", ".jpg"],
] as const)("filters the native picker and rejects incompatible dropped files for %s", async (kind, allowed, rejected) => {
  const { host, requests } = await mount(kind);
  const accept = host.querySelector<HTMLInputElement>('input[type="file"]')!.accept.split(",");
  expect(accept).toContain(allowed);
  expect(accept).not.toContain(rejected);
  await select(host, new File(["data"], "wrong" + rejected), "drop");
  expect(host.querySelector('[role="alert"]')).not.toBeNull();
  expect(button(host, "Tải lên").disabled).toBe(true);
  expect(requests.filter(request => request.url === "/api/uploads/init")).toHaveLength(0);
});
it.each([
  new File([], "empty.mp4", { type: "video/mp4" }),
  new File([new Uint8Array(1025)], "large.mp4", { type: "video/mp4" }),
])("rejects invalid file $name before enabling upload", async (file) => {
  const { host } = await mount();
  await select(host, file, "picker");
  expect(host.querySelector('[role="alert"]')).not.toBeNull();
  expect(button(host, "Tải lên").disabled).toBe(true);
});


it("queues selected outputs after upload and opens persisted job tracking", async () => {
  const { host, requests, started } = await mount();
  await select(host, new File(["clip"], "hop.mp4", { type: "video/mp4" }), "picker");
  await act(async () => button(host, "Tải lên").click());
  expect(requests.find(request => request.url === "/api/projects/picker-project/jobs")?.body).toEqual({
    media_file_id: "media-1", is_minutes_requested: true, is_diarization_requested: false, requested_exports: ["TXT", "SRT", "VTT"],
  });
  expect(started).toHaveBeenCalledWith(expect.objectContaining({ job_id: "job-1" }));
});

it("keeps uploaded media after queue failure and retries without reuploading", async () => {
  const { host, requests, started, completed } = await mount("VIDEO", true);
  await select(host, new File(["clip"], "hop.mp4", { type: "video/mp4" }), "picker");
  await act(async () => button(host, "Tải lên").click());
  expect(completed).toHaveBeenCalledOnce();
  expect(started).not.toHaveBeenCalled();
  expect(host.querySelector('[role="alert"]')?.textContent).toContain("Hàng đợi chưa sẵn sàng");
  expect(button(host, "Thử tạo tác vụ")).toBeDefined();
  await act(async () => button(host, "Thử tạo tác vụ").click());
  expect(requests.filter(request => request.url === "/api/uploads/init")).toHaveLength(1);
  expect(requests.filter(request => request.url === "/api/projects/picker-project/jobs")).toHaveLength(2);
});

it("can upload without automatic processing and does not send unselected outputs", async () => {
  const { host, requests, started } = await mount();
  const automatic = host.querySelector<HTMLInputElement>('input[aria-label="Xử lý sau khi tải lên"]');
  expect(automatic).not.toBeNull();
  await act(() => automatic!.click());
  await select(host, new File(["clip"], "hop.mp4", { type: "video/mp4" }), "picker");
  await act(async () => button(host, "Tải lên").click());
  expect(requests.some(request => request.url === "/api/projects/picker-project/jobs")).toBe(false);
  expect(started).not.toHaveBeenCalled();
});

it("requires minutes or speaker separation even when TXT remains selected", async () => {
  const { host, requests } = await mount();
  await act(() => {
    for (const input of host.querySelectorAll<HTMLInputElement>('input[type="checkbox"]')) {
      if (input.closest("label")?.textContent?.includes("Phụ đề") || input.closest("label")?.textContent?.includes("Biên bản")) input.click();
    }
  });
  await select(host, new File(["clip"], "hop.mp4", { type: "video/mp4" }), "picker");
  await act(async () => button(host, "Tải lên").click());
  expect(requests.some(request => request.url === "/api/uploads/init")).toBe(false);
  expect(host.querySelector('[role="alert"]')).toBeTruthy();
});
it("queues speaker separation and count for the uploaded file", async () => {
  const { host, requests } = await mount("VIDEO", false, undefined, true);
  expect(host.querySelector<HTMLInputElement>('[aria-label="Tự phân biệt người nói"]')?.checked).toBe(true);
  const field = host.querySelector<HTMLInputElement>('[aria-label="Số người nói"]')!;
  await act(() => { Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(field, "2"); field.dispatchEvent(new Event("input", { bubbles: true })); });
  await select(host, new File(["clip"], "hop.mp4", { type: "video/mp4" }), "picker");
  await act(async () => button(host, "Tải lên").click());
  expect(requests.find(request => request.url === "/api/projects/picker-project/jobs")?.body).toMatchObject({
    media_file_id: "media-1", is_diarization_requested: true, expected_speaker_count: 2,
  });
});

it("shows queue creation separately from upload progress and pause", async () => {
  let finish!: (response: Response) => void;
  const response = new Promise<Response>(resolve => { finish = resolve; });
  const { host, started } = await mount("VIDEO", false, response);
  await select(host, new File(["clip"], "hop.mp4", { type: "video/mp4" }), "picker");
  await act(async () => { button(host, "Tải lên").click(); });
  try {
    expect(host.textContent).toContain("Đang tạo tác vụ");
    expect(button(host, "Tạm dừng")).toBeUndefined();
    expect(host.querySelector('[role="progressbar"]')).toBeNull();
  } finally {
    await act(async () => finish(Response.json({ job_id: "job-1", media_file_id: "media-1", job_status_code: "QUEUED" })));
  }
  expect(started).toHaveBeenCalledOnce();
});

it("does not retry audio processing when both mandatory options are unchecked", async () => {
  const { host, requests } = await mount("VIDEO", true);
  await select(host, new File(["clip"], "hop.mp4", { type: "video/mp4" }), "picker");
  await act(async () => button(host, "Tải lên").click());
  await act(() => {
    for (const input of host.querySelectorAll<HTMLInputElement>('input[type="checkbox"]')) {
      if (!input.hasAttribute("aria-label")) input.click();
    }
  });
  await act(async () => button(host, "Thử tạo tác vụ").click());
  expect(requests.filter(request => request.url === "/api/projects/picker-project/jobs")).toHaveLength(1);
  expect(host.querySelector('[role="alert"]')?.textContent).toContain("Ch\u1ecdn \u00edt nh\u1ea5t m\u1ed9t t\u00f9y ch\u1ecdn");
});

it.each(["picker", "drop"] as const)("uploads all selected files from %s before navigation", async method => {
 const {host,requests,started,completed}=await mount();
 const data=new DataTransfer();
 data.items.add(new File(["clip"],"one.mp4",{type:"video/mp4"}));
 data.items.add(new File(["clip"],"two.mp4",{type:"video/mp4"}));
 await act(()=>{if(method==="drop") drop(host,data);else {const input=host.querySelector<HTMLInputElement>('input[type="file"]')!;Object.defineProperty(input,"files",{value:data.files,configurable:true});input.dispatchEvent(new Event("change",{bubbles:true}));}});
 await act(async()=>button(host,"T\u1ea3i l\u00ean").click());
 expect(requests.filter(r=>r.url==="/api/uploads/init").map(r=>(r.body as {file_name:string}).file_name)).toEqual(["one.mp4","two.mp4"]);
 expect(completed).toHaveBeenCalledTimes(2);expect(started).toHaveBeenCalledOnce();
});

it("retains remaining files and retries failed queue creation without reuploading", async () => {
 const {host,requests,started,completed}=await mount();
 const original=globalThis.fetch;
 let queues=0;
 vi.stubGlobal("fetch",async(url:string,options:RequestInit)=>{
   if(url.endsWith("/jobs") && ++queues===2) return Response.json({detail:"queue unavailable"},{status:503});
   return original(url,options);
 });
 const data=new DataTransfer();
 for(const name of ["one.mp4","two.mp4","three.mp4"]) data.items.add(new File(["clip"],name,{type:"video/mp4"}));
 await act(()=>drop(host,data));
 await act(async()=>button(host,"T\u1ea3i l\u00ean").click());
 expect(completed).toHaveBeenCalledTimes(2);expect(started).not.toHaveBeenCalled();
 expect(host.textContent).toContain("three.mp4");
 await act(async()=>button(host,"Th\u1eed t\u1ea1o t\u00e1c v\u1ee5").click());
 expect(started).not.toHaveBeenCalled();
 await act(async()=>button(host,"T\u1ea3i l\u00ean").click());
 expect(requests.filter(r=>r.url==="/api/uploads/init").map(r=>(r.body as {file_name:string}).file_name)).toEqual(["one.mp4","two.mp4","three.mp4"]);
 expect(completed).toHaveBeenCalledTimes(3);expect(started).toHaveBeenCalledOnce();
});
it("retains failed upload and remainder after a partial batch", async () => {
 const {host,requests,started}=await mount();
 const original=globalThis.fetch;let initializes=0;
 vi.stubGlobal("fetch",async(url:string,options:RequestInit)=>{
   if(url.endsWith("/uploads/init") && ++initializes===2)return Response.json({detail:"offline"},{status:503});
   return original(url,options);
 });
 const data=new DataTransfer();for(const name of ["one.mp4","two.mp4","three.mp4"])data.items.add(new File(["clip"],name,{type:"video/mp4"}));
 await act(()=>drop(host,data));await act(async()=>button(host,"T\u1ea3i l\u00ean").click());
 expect(host.textContent).toContain("two.mp4");expect(host.textContent).toContain("three.mp4");expect(started).not.toHaveBeenCalled();
 await act(async()=>button(host,"T\u1ea3i l\u00ean").click());
 expect(requests.filter(r=>r.url==="/api/uploads/init").map(r=>(r.body as {file_name:string}).file_name)).toEqual(["one.mp4","two.mp4","three.mp4"]);
 expect(started).toHaveBeenCalledOnce();
});

it("keeps live recording disabled while uploaded media awaits a queue retry",async()=>{
 browserRecording();const {host}=await mount("AUDIO",true);
 await select(host,new File(["clip"],"one.wav",{type:"audio/wav"}),"picker");
 await act(async()=>button(host,"T\u1ea3i l\u00ean").click());
 expect(button(host,"B\u1eaft \u0111\u1ea7u thu").disabled).toBe(true);
});

it("queues speaker separation without optional transcript, subtitle or minutes exports",async()=>{
 const {host,requests}=await mount("VIDEO",false,undefined,true);
 await act(()=>{
  for(const input of host.querySelectorAll<HTMLInputElement>('input[type="checkbox"]')) if(!input.hasAttribute("aria-label"))input.click();
 });
 await select(host,new File(["clip"],"one.mp4",{type:"video/mp4"}),"picker");
 await act(async()=>button(host,"T\u1ea3i l\u00ean").click());
 expect(requests.find(r=>r.url==="/api/projects/picker-project/jobs")?.body).toMatchObject({is_diarization_requested:true,is_minutes_requested:false,requested_exports:[]});
});
