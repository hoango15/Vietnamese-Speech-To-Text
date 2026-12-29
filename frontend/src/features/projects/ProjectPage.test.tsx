// @vitest-environment happy-dom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, expect, it, vi } from "vitest";
import App from "../../app/App";
import { api } from "../../shared/api/client";
import type { Project, Session } from "../../shared/types";
import { browserRecording } from "./media/recording.test-helpers";

(globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;
const project = {
  project_id: "p1", project_title: "Cuộc họp dự án", project_description: "Nội dung nguồn", language_code: "vi",
  project_scope: "PERSONAL", project_type: "AUDIO", project_status_code: "DRAFT", owner_user_id: "owner", owner_name: "Chủ dự án",
  created_at: "2026-11-12T00:00:00Z", updated_at: "2026-11-12T00:00:00Z", deleted_at: null, can_manage: true, can_edit: true, member_count: 1,
};
const media = { media_file_id: "m1", project_id: "p1", media_kind_code: "ORIGINAL_AUDIO", mime_type: "audio/wav", file_name: "hop.wav", file_size_bytes: 2048, duration_ms: 65000, created_at: "2026-11-12T00:00:00Z", is_current: true };
const session: Session = { access_token: "token", user: { user_id: "owner", email: "owner@example.test", full_name: "Chủ dự án", user_role_code: "MANAGER", is_active: true, created_at: project.created_at } };
let root: ReturnType<typeof createRoot> | undefined;
let host: HTMLDivElement;
async function mount(handler: (url: string, options: RequestInit) => Response | Promise<Response> = () => Response.json({ items: [media], total: 1 }), details: Partial<Project> = {}, path = "/projects/p1") {
  api.setSession(null);
  window.history.replaceState(null, "", path);
  vi.stubGlobal("fetch", (url: string, options: RequestInit = {}) => Promise.resolve(url === "/api/auth/refresh"
    ? Response.json(session) : url === "/api/projects/p1" && options.method !== "PATCH" ? Response.json({ ...project, ...details })
    : url.endsWith("/playback") ? Response.json({ url: url.replace(/\/playback$/, "/stream"), expires_in: 300 }) : handler(url, options)));
  host = document.createElement("div"); document.body.append(host);
  root = createRoot(host);
  await act(async () => root!.render(<App />));
}
afterEach(async () => {
  if (root) await act(() => root!.unmount());
  root = undefined; api.setSession(null); vi.unstubAllGlobals(); document.body.innerHTML = ""; localStorage.clear();
  vi.useRealTimers();
});

it("opens project files from the protected detail route with size and duration", async () => {
  await mount();
  expect(host.querySelector("main h1")?.textContent).toBe(project.project_title);
  expect(host.querySelector(".media-info")?.textContent).toContain("hop.wav");
  expect(host.querySelector(".media-info")?.textContent).toContain("2.0 KB");
  expect(host.querySelector(".media-info")?.textContent).toContain("00:01:05");
});

it("opens processing history without discarding the selected media or filters", async () => {
  const requests: string[] = [];
  await mount(url => {
    requests.push(url);
    return Response.json({ items: url.includes("/jobs?") ? [] : [media], total: 0 });
  }, {}, "/projects/p1?media=m1&jobs_q=hop.wav");
  const history = [...host.querySelectorAll<HTMLButtonElement>("button")].find(button => button.textContent === "Lịch sử xử lý");
  expect(history).toBeDefined();
  await act(() => history!.click());
  expect(window.location.search).toContain("tab=jobs");
  expect(window.location.search).toContain("media=m1");
  expect(window.location.search).toContain("jobs_q=hop.wav");
  expect(host.querySelector("h2")?.textContent).toBe("Lịch sử xử lý");
  expect(requests).toContain("/api/projects/p1/jobs?q=hop.wav&page=1&page_size=20");
});

it("starts processing the selected preview source and keeps it when opening history", async () => {
  const posts: unknown[] = [];
  await mount((url, options) => {
    if (url === "/api/system/capabilities") return Response.json({ asr: true, ocr: true, diarization: true, llm: false, asr_model: "base", max_upload_bytes: 100000 });
    if (url === "/api/projects/p1/media") return Response.json({ items: [media, { ...media, media_file_id: "m2", file_name: "other.wav", is_current: false }], total: 2 });
    if (url === "/api/projects/p1/jobs" && options.method === "POST") {
      posts.push(JSON.parse(String(options.body)));
      return Response.json({ job_id: "j2", project_id: "p1", media_file_id: "m2", job_status_code: "QUEUED", progress_percent: 0, error_message: null, created_at: project.created_at });
    }
    return Response.json({ items: [], total: 0 });
  });
  const select = host.querySelector<HTMLSelectElement>('[aria-label="Chọn tệp xem trước"]')!;
  await act(() => { select.value = "m2"; select.dispatchEvent(new Event("change", { bubbles: true })); });
  const speakers = host.querySelector<HTMLInputElement>('[aria-label="Tự phân biệt người nói"]');
  expect(speakers).not.toBeNull();
  await act(() => speakers!.click());
  await act(() => [...host.querySelectorAll<HTMLButtonElement>("button")].find(button => button.textContent?.includes("Bắt đầu xử lý"))!.click());
  expect(posts).toEqual([{ media_file_id: "m2", is_minutes_requested: false, is_diarization_requested: true }]);
  const history = host.querySelector<HTMLAnchorElement>('a[href*="tab=jobs"]')!;
  await act(() => history.click());
  expect(window.location.search).toContain("media=m2");
  await act(() => [...host.querySelectorAll<HTMLButtonElement>("button")].find(button => button.textContent === "Tệp nguồn")!.click());
  expect(host.querySelector<HTMLSelectElement>('[aria-label="Chọn tệp xem trước"]')?.value).toBe("m2");
});

it("switches original files and displays the selected file's duration", async () => {
  await mount(() => Response.json({ items: [media, { ...media, media_file_id: "m2", file_name: "bai-giang.wav", duration_ms: 3600000, is_current: false }, { ...media, media_file_id: "generated", media_kind_code: "AUDIO_WAV", file_name: "derived.wav" }], total: 3 }));
  const select = host.querySelector<HTMLSelectElement>('[aria-label="Chọn tệp xem trước"]');
  expect(select).not.toBeNull();
  expect(select!.options.length).toBe(2);
  await act(() => { select!.value = "m2"; select!.dispatchEvent(new Event("change", { bubbles: true })); });
  expect(host.querySelector(".media-info")?.textContent).toContain("bai-giang.wav");
  expect(host.querySelector(".media-info")?.textContent).toContain("01:00:00");
});

it("shows unknown duration without presenting it as zero", async () => {
  await mount(() => Response.json({ items: [{ ...media, duration_ms: 0 }], total: 1 }));
  expect(host.querySelector(".media-info")?.textContent).toContain("Chưa có thời lượng");
});

it("shows an empty source list", async () => {
  await mount(() => Response.json({ items: [], total: 0 }));
  expect(host.querySelector(".source-empty")?.textContent).toContain("Thêm tệp để bắt đầu");
});

it("retries failed source loading without hiding the project title", async () => {
  let failed = true;
  await mount(() => failed ? Response.json({ detail: "Không tải được danh sách tệp" }, { status: 503 }) : Response.json({ items: [media], total: 1 }));
  expect(host.querySelector("main h1")?.textContent).toBe(project.project_title);
  expect(host.querySelector('[role="alert"]')?.textContent).toContain("Không tải được danh sách tệp");
  failed = false;
  const retry = [...host.querySelectorAll("button")].find(item => item.textContent?.trim() === "Thử lại");
  expect(retry).toBeDefined();
  await act(() => retry!.click());
  expect(host.querySelector(".media-info")?.textContent).toContain("hop.wav");
});

it("uploads a selected source, shows completion and reloads the server-provided duration", async () => {
  let completed = false, offset = 0;
  const requests: { url: string; method: string; body: unknown }[] = [];
  await mount((url, options) => {
    requests.push({ url, method: options.method ?? "GET", body: options.body });
    if (url === "/api/system/capabilities") return Response.json({ asr: false, ocr: false, diarization: false, llm: false, asr_model: "", max_upload_bytes: 1024 });
    if (url === "/api/projects/p1/jobs" || url.includes("/bookmarks") || url.startsWith("/api/glossaries")) return Response.json({ items: [], total: 0 });
    if (url === "/api/projects/p1/media") return Response.json({ items: completed ? [media] : [], total: completed ? 1 : 0 });
    if (url === "/api/uploads/u1/complete") { completed = true; return Response.json(media); }
    if (options.method === "PATCH") offset += (options.body as Blob).size;
    return Response.json({ upload_id: "u1", expected_size_bytes: 4, uploaded_size_bytes: offset, upload_status_code: "UPLOADING" });
  });
  const input = host.querySelector<HTMLInputElement>('input[type="file"]');
  expect(input).not.toBeNull();
  const files = new DataTransfer(); files.items.add(new File(["wave"], "hop.wav", { type: "audio/wav" }));
  await act(() => { Object.defineProperty(input, "files", { value: files.files, configurable: true }); input!.dispatchEvent(new Event("change", { bubbles: true })); });
  const upload = [...host.querySelectorAll("button")].find(item => item.textContent?.trim() === "Tải lên");
  expect(upload).toBeDefined();
  await act(() => upload!.click());
  expect(JSON.parse(String(requests.find(item => item.url === "/api/uploads/init")?.body))).toEqual({ project_id: "p1", file_name: "hop.wav", mime_type: "audio/wav", expected_size_bytes: 4 });
  expect(await (requests.find(item => item.method === "PATCH")!.body as Blob).text()).toBe("wave");
  expect(host.querySelector(".upload-card")?.textContent).toContain("Đã tải lên");
  expect(host.querySelector(".media-info")?.textContent).toContain("00:01:05");
  expect(requests.some(item => item.url.includes("/jobs") && item.method === "POST")).toBe(false);
});

it("hides upload controls for read-only projects", async () => {
  await mount(undefined, { can_edit: false, can_manage: false });
  expect(host.querySelector(".media-info")?.textContent).toContain("hop.wav");
  expect(host.querySelector('input[type="file"]')).toBeNull();
});

it("hides file controls for deleted projects", async () => {
  await mount(undefined, { deleted_at: "2026-11-12T01:00:00Z" });
  expect(host.textContent).toContain("Dự án đã bị xóa");
  expect(host.querySelector(".upload-card")).toBeNull();
  expect(host.querySelector(".media-card")).toBeNull();
});

it("shows the selected source and project-only activity in the overview without losing media links", async () => {
  await mount(url => {
    if (url === "/api/projects/p1/media") return Response.json({ items: [media, { ...media, media_file_id: "m2", file_name: "selected.wav", is_current: false, duration_ms: 120000 }], total: 2 });
    if (url.endsWith("/members")) return Response.json({ items: [{ user_id: "reader", full_name: "Người xem", permission: "VIEWER" }], total: 1 });
    if (url.endsWith("/activities")) return Response.json({ items: [
      { audit_log_id: "a1", entity_name: "project", entity_id: "p1", action_name: "CREATE", full_name: "Chủ dự án", occurred_at: project.created_at },
      { audit_log_id: "a2", entity_name: "project", entity_id: "another", action_name: "FOREIGN_ACTIVITY", occurred_at: project.created_at },
    ], total: 2 });
    return Response.json({ items: [], total: 0 });
  }, {}, "/projects/p1?tab=overview&media=m2");
  const overview = host.querySelector(".project-overview");
  expect(overview).not.toBeNull();
  expect(overview?.textContent).toContain("selected.wav");
  expect(overview?.textContent).toContain("00:02:00");
  expect(overview?.querySelector('[aria-label="Phiên bản nguồn"]')?.textContent).toContain("2");
  expect(overview?.textContent).toContain("Đã tạo dự án");
  expect(overview?.textContent).not.toContain("FOREIGN_ACTIVITY");
  expect(overview?.textContent).toContain("Người xem");
  expect(overview?.querySelector('a[href="/projects/p1?tab=content&media=m2"]')).not.toBeNull();
  expect(overview?.querySelector('a[href="/projects/p1?tab=jobs&media=m2"]')).not.toBeNull();
});

it("retries a failed overview activity request", async () => {
  let failed = true;
  await mount(url => url.endsWith("/activities") && failed
    ? Response.json({ detail: "Không tải được hoạt động" }, { status: 503 })
    : Response.json({ items: [], total: 0 }), {}, "/projects/p1?tab=overview");
  expect(host.querySelector('[role="alert"]')?.textContent).toContain("Không tải được hoạt động");
  failed = false;
  await act(() => [...host.querySelectorAll<HTMLButtonElement>("button")].find(button => button.textContent?.trim() === "Thử lại")!.click());
  expect(host.querySelector('[role="alert"]')).toBeNull();
  expect(host.querySelector(".project-overview")?.textContent).toContain("Chưa có hoạt động gần đây");
});

it("edits project settings from the detail page and refreshes the saved title", async () => {
  const details: Partial<Project> = {};
  const writes: unknown[] = [];
  await mount((url, options) => {
    if (url === "/api/projects/p1" && options.method === "PATCH") {
      const body = JSON.parse(String(options.body));
      writes.push(body);
      Object.assign(details, body);
      return Response.json({ ...project, ...details });
    }
    return Response.json({ items: [], total: 0 });
  }, details);
  const settings = [...host.querySelectorAll<HTMLButtonElement>("button")].find(button => button.textContent?.trim() === "Cài đặt dự án");
  expect(settings).toBeDefined();
  await act(() => settings!.click());
  const input = document.querySelector<HTMLInputElement>('dialog [name="project_title"]')!;
  await act(() => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, "Tên đã cập nhật");
    input.dispatchEvent(new Event("input", { bubbles: true }));
    document.querySelector<HTMLFormElement>("dialog form")!.requestSubmit();
  });
  expect(writes).toEqual([{ project_title: "Tên đã cập nhật", project_description: "Nội dung nguồn", language_code: "vi", project_type: "AUDIO" }]);
  expect(document.querySelector("dialog")).toBeNull();
  expect(host.querySelector("main h1")?.textContent).toBe("Tên đã cập nhật");
});

it.each([{ can_manage: false }, { deleted_at: "2026-11-12T01:00:00Z" }])("hides detail settings when management is unavailable: %o", async details => {
  await mount(undefined, details);
  expect([...host.querySelectorAll("button")].some(button => button.textContent?.trim() === "Cài đặt dự án")).toBe(false);
});

it("protects a live recording from navigation and releases the microphone when leaving is confirmed", async () => {
  const browser = browserRecording();
  await mount(url => Response.json(url === "/api/projects/p1/media" ? { items: [media], total: 1 }
    : url === "/api/system/capabilities" ? { asr: false, ocr: false, diarization: false, llm: false, asr_model: "", max_upload_bytes: 1024 }
    : { items: [], total: 0 }));
  const start = [...host.querySelectorAll("button")].find(item => item.textContent?.trim() === "Bắt đầu thu");
  expect(start).toBeDefined();
  await act(() => start!.click());
  expect(host.querySelector<HTMLSelectElement>('[aria-label="Chọn tệp xem trước"]')?.disabled).toBe(true);
  const settings = [...host.querySelectorAll<HTMLButtonElement>("button")].find(button => button.textContent?.trim() === "Cài đặt dự án")!;
  expect(settings.disabled).toBe(true);
  await act(() => settings.click());
  expect(document.querySelector("dialog")).toBeNull();
  const unload = new Event("beforeunload", { cancelable: true }); window.dispatchEvent(unload);
  expect(unload.defaultPrevented).toBe(true);
  const back = host.querySelector<HTMLAnchorElement>(".back-link")!;
  vi.stubGlobal("confirm", () => false);
  await act(() => back.click());
  expect(window.location.pathname).toBe("/projects/p1");
  expect(browser.tracks[0].stop).not.toHaveBeenCalled();
  vi.stubGlobal("confirm", () => true);
  await act(() => back.click());
  expect(window.location.pathname).toBe("/projects");
  expect(browser.tracks[0].stop).toHaveBeenCalled();
});

async function mountTranscript(requests: string[] = [], path = "/projects/p1?tab=transcript&media=m2") {
  await mount(url => {
    requests.push(url);
    if (url === "/api/projects/p1/media") return Response.json({ items: [media, { ...media, media_file_id: "m2", file_name: "selected.wav", is_current: false }], total: 2 });
    if (url === "/api/system/capabilities") return Response.json({ asr: false, ocr: false, diarization: false, llm: false, grammar: false, asr_model: "", max_upload_bytes: 1024 });
    if (url === "/api/projects/p1/transcripts/current?media_file_id=m2") return Response.json({
      transcript_id: "t2", project_id: "p1", media_file_id: "m2", version_no: 1, revision: 1,
      segments: [{ segment_id: "s2", start_ms: 12500, end_ms: 15000, segment_text: "Nội dung tệp đã chọn", speaker_id: null }], speakers: [],
    });
    if (url === "/api/projects/p1/transcripts?media_file_id=m2") return Response.json({ items: [{ transcript_id: "t2", media_file_id: "m2", version_no: 1, is_current: true, created_at: project.created_at }], total: 1 });
    return Response.json({ items: [], total: 0 });
  }, {}, path);
}

it.each(["/projects/p1?tab=transcript&media=m2", "/projects/p1?tab=content&media=m2&t=1250"])("loads the selected media transcript and seeks its source from a segment timestamp: %s", async path => {
  const requests: string[] = [];
  await mountTranscript(requests, path);
  expect(requests).toContain("/api/projects/p1/transcripts/current?media_file_id=m2");
  expect(host.querySelector<HTMLTextAreaElement>(".segment textarea")?.value).toBe("Nội dung tệp đã chọn");
  expect(host.querySelector<HTMLSelectElement>('[aria-label="Chọn tệp xem trước"]')?.value).toBe("m2");
  expect([...host.querySelectorAll<HTMLButtonElement>("button")].find(button => button.textContent?.trim() === "Bản ghi")?.getAttribute("aria-pressed")).toBe("true");
  const audio = host.querySelector<HTMLAudioElement>("audio")!;
  expect(audio).not.toBeNull();
  if (path.includes("t=1250")) {
    await act(() => audio.dispatchEvent(new Event("loadedmetadata")));
    expect(audio.currentTime).toBe(1.25);
  }
  await act(() => host.querySelector<HTMLButtonElement>(".timestamp")!.click());
  expect(audio.currentTime).toBe(12.5);
});

it("keeps an unsaved transcript when leaving is cancelled and disables source changes", async () => {
  await mountTranscript();
  const textarea = host.querySelector<HTMLTextAreaElement>(".segment textarea");
  expect(textarea).not.toBeNull();
  await act(() => {
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(textarea, "Bản nháp chưa lưu");
    textarea!.dispatchEvent(new Event("input", { bubbles: true }));
  });
  expect(host.querySelector<HTMLSelectElement>('[aria-label="Chọn tệp xem trước"]')?.disabled).toBe(true);
  expect(host.querySelector<HTMLButtonElement>('[aria-label="Xóa tệp nguồn"]')?.disabled).toBe(true);
  const confirm = vi.fn(() => false);
  vi.stubGlobal("confirm", confirm);
  await act(() => [...host.querySelectorAll<HTMLButtonElement>("button")].find(button => button.textContent?.trim() === "Tệp nguồn")!.click());
  expect(confirm).toHaveBeenCalledOnce();
  expect(window.location.search).toContain("tab=transcript");
  expect(host.querySelector<HTMLTextAreaElement>(".segment textarea")?.value).toBe("Bản nháp chưa lưu");
});

it("lets viewers mark the selected media after metadata loads and seek their private notes", async () => {
  const writes: unknown[] = [];
  let notes: Record<string, unknown>[] = [];
  await mount((url, options) => {
    if (url === "/api/projects/p1/media") return Response.json({ items: [media], total: 1 });
    if (url.includes("/transcripts/current")) return Response.json({ detail: "Chưa có bản ghi" }, { status: 404 });
    if (url.includes("/bookmarks")) {
      if (options.method === "POST") {
        const body = JSON.parse(String(options.body));
        writes.push(body);
        notes = [{ bookmark_id: "b1", ...body }];
        return Response.json(notes[0], { status: 201 });
      }
      return Response.json({ items: notes, total: notes.length });
    }
    return Response.json({ items: [], total: 0 });
  }, { can_manage: false, can_edit: false }, "/projects/p1?tab=transcript&media=m1");
  const mark = [...host.querySelectorAll<HTMLButtonElement>("button")].find(button => button.textContent?.includes("Đánh dấu thời điểm hiện tại"));
  expect(mark).toBeDefined();
  expect(mark!.disabled).toBe(true);
  expect(host.querySelector('input[type="file"]')).toBeNull();
  const audio = host.querySelector<HTMLAudioElement>("audio")!;
  audio.currentTime = 12.345;
  await act(() => audio.dispatchEvent(new Event("loadedmetadata")));
  expect(mark!.disabled).toBe(false);
  await act(() => mark!.click());
  const form = host.querySelector<HTMLFormElement>(".bookmark-form")!;
  await act(async () => form.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })));
  expect(writes).toEqual([{ media_file_id: "m1", timestamp_ms: 12345, note: "" }]);
  audio.currentTime = 0;
  await act(() => host.querySelector<HTMLButtonElement>('[aria-label="Mở dấu mốc tại 00:00:12"]')!.click());
  expect(audio.currentTime).toBe(12.345);
  await act(() => audio.dispatchEvent(new Event("error")));
  expect(mark!.disabled).toBe(true);
});

it("resets bookmark drafts and readiness when selecting another audio or video source", async () => {
  const requests: string[] = [];
  await mount(url => {
    requests.push(url);
    if (url === "/api/projects/p1/media") return Response.json({ items: [media, { ...media, media_file_id: "m2", media_kind_code: "ORIGINAL_VIDEO", mime_type: "video/mp4", file_name: "second.mp4", is_current: false }], total: 2 });
    if (url.includes("/bookmarks")) return Response.json({ items: [{ bookmark_id: "b1", media_file_id: "m1", timestamp_ms: 1000, note: "Ghi chú nguồn một" }], total: 1 });
    return Response.json({ items: [], total: 0 });
  });
  const audio = host.querySelector<HTMLAudioElement>("audio")!;
  await act(() => audio.dispatchEvent(new Event("loadedmetadata")));
  const mark = () => [...host.querySelectorAll<HTMLButtonElement>("button")].find(button => button.textContent?.includes("Đánh dấu thời điểm hiện tại"))!;
  expect(mark()).toBeDefined();
  await act(() => mark().click());
  expect(host.querySelector(".bookmark-form")).not.toBeNull();
  const select = host.querySelector<HTMLSelectElement>('[aria-label="Chọn tệp xem trước"]')!;
  await act(() => { select.value = "m2"; select.dispatchEvent(new Event("change", { bubbles: true })); });
  expect(requests).toContain("/api/projects/p1/bookmarks?media_file_id=m2");
  expect(host.querySelector(".bookmark-form")).toBeNull();
  expect(host.textContent).not.toContain("Ghi chú nguồn một");
  expect(mark().disabled).toBe(true);
  const video = host.querySelector<HTMLVideoElement>("video")!;
  await act(() => video.dispatchEvent(new Event("loadedmetadata")));
  expect(mark().disabled).toBe(false);
  await act(() => video.dispatchEvent(new Event("emptied")));
  expect(mark().disabled).toBe(true);
});

it("does not offer timestamped bookmarks for image sources", async () => {
  const requests: string[] = [];
  await mount(url => {
    requests.push(url);
    if (url === "/api/projects/p1/media") return Response.json({ items: [{ ...media, mime_type: "image/png", media_kind_code: "ORIGINAL_IMAGE", file_name: "image.png" }], total: 1 });
    if (url.includes("/ocr?")) return Response.json({ detail: "Chưa có OCR" }, { status: 404 });
    if (url.endsWith("/download")) return new Response(new Blob(["image"], { type: "image/png" }));
    return Response.json({ items: [], total: 0 });
  });
  expect(host.querySelector(".bookmarks-panel")).toBeNull();
  expect(host.querySelector(".media-preview img")).not.toBeNull();
  expect(host.textContent).toContain("Chưa có văn bản OCR");
  expect(requests.some(url => url.includes("/bookmarks"))).toBe(false);
});

const image = { ...media, media_file_id: "i1", mime_type: "image/png", media_kind_code: "ORIGINAL_IMAGE", file_name: "image.png", duration_ms: 0 };
const ocr = { ocr_document_id: "o1", project_id: "p1", revision: 1, text: "Ảnh thứ nhất", language_code: "vi", created_at: project.created_at };
function projectTab(label: string) {
  return [...host.querySelectorAll<HTMLButtonElement>(".project-tabs button")].find(button => button.textContent === label)!;
}

it("opens OCR for the selected image and reloads it when choosing another source", async () => {
  const requests: string[] = [];
  await mount(url => {
    requests.push(url);
    if (url === "/api/projects/p1/media") return Response.json({ items: [image, { ...image, media_file_id: "i2", is_current: false }, media], total: 3 });
    if (url.endsWith("/download")) return new Response(new Blob(["image"], { type: "image/png" }));
    if (url.includes("/ocr?") && !url.includes("/versions")) return Response.json({ ...ocr, text: url.includes("i2") ? "Ảnh thứ hai" : "Ảnh thứ nhất" });
    return Response.json({ items: [], total: 0 });
  }, { can_edit: false, can_manage: false }, "/projects/p1?tab=ocr&media=i2");
  expect(projectTab("OCR")).toBeDefined();
  expect(projectTab("OCR").getAttribute("aria-pressed")).toBe("true");
  expect(projectTab("Tệp nguồn").getAttribute("aria-pressed")).toBe("false");
  expect(host.querySelector<HTMLTextAreaElement>(".ocr-text")?.value).toBe("Ảnh thứ hai");
  expect(host.querySelector<HTMLTextAreaElement>(".ocr-text")?.readOnly).toBe(true);
  expect(requests).toContain("/api/projects/p1/ocr?media_file_id=i2");
  expect(requests).toContain("/api/projects/p1/ocr/versions?media_file_id=i2");
  const select = host.querySelector<HTMLSelectElement>('[aria-label="Chọn tệp xem trước"]')!;
  await act(() => { select.value = "i1"; select.dispatchEvent(new Event("change", { bubbles: true })); });
  expect(host.querySelector<HTMLTextAreaElement>(".ocr-text")?.value).toBe("Ảnh thứ nhất");
  expect(window.location.search).toContain("tab=ocr");
  expect(host.querySelector('input[type="file"]')).toBeNull();
});

it("does not request OCR for an audio source or show the upload panel in the OCR tab", async () => {
  const requests: string[] = [];
  await mount(url => { requests.push(url); return Response.json({ items: url.endsWith("/media") ? [media] : [], total: 1 }); }, {}, "/projects/p1?tab=ocr&media=m1");
  expect(host.textContent).toContain("Chọn tệp ảnh để xem văn bản OCR");
  expect(requests.some(url => url.includes("/ocr"))).toBe(false);
  expect(host.querySelector('input[type="file"]')).toBeNull();
});

it("waits for the source list before requesting OCR", async () => {
  const requests: string[] = [];
  let resolve!: (response: Response) => void;
  await mount(url => {
    requests.push(url);
    if (url.endsWith("/media")) return new Promise<Response>(done => { resolve = done; });
    if (url.endsWith("/download")) return new Response(new Blob(["image"], { type: "image/png" }));
    if (url.includes("/ocr?")) return Response.json(ocr);
    return Response.json({ items: [], total: 0 });
  }, {}, "/projects/p1?tab=ocr");
  expect(requests.some(url => url.includes("/ocr"))).toBe(false);
  await act(() => resolve(Response.json({ items: [image], total: 1 })));
  expect(host.querySelector<HTMLTextAreaElement>(".ocr-text")?.value).toBe("Ảnh thứ nhất");
  expect(requests).toContain("/api/projects/p1/ocr?media_file_id=i1");
  expect(window.location.search).toContain("media=i1");
});

it("keeps an unsaved OCR draft after one cancelled navigation and allows confirmed discard", async () => {
  await mount(url => url.endsWith("/media") ? Response.json({ items: [image], total: 1 }) : url.endsWith("/download") ? new Response(new Blob(["image"], { type: "image/png" })) : url.includes("/ocr?") ? Response.json(ocr) : Response.json({ items: [], total: 0 }), {}, "/projects/p1?tab=ocr&media=i1");
  const textarea = host.querySelector<HTMLTextAreaElement>(".ocr-text");
  expect(textarea).not.toBeNull();
  await act(() => {
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(textarea, "Bản nháp OCR");
    textarea!.dispatchEvent(new Event("input", { bubbles: true }));
  });
  expect(host.querySelector<HTMLSelectElement>('[aria-label="Chọn tệp xem trước"]')?.disabled).toBe(true);
  expect(host.querySelector<HTMLButtonElement>('[aria-label="Xóa tệp nguồn"]')?.disabled).toBe(true);
  const confirm = vi.fn(() => false); vi.stubGlobal("confirm", confirm);
  await act(() => projectTab("Tệp nguồn").click());
  expect(confirm).toHaveBeenCalledOnce();
  expect(host.querySelector<HTMLTextAreaElement>(".ocr-text")?.value).toBe("Bản nháp OCR");
  expect(window.location.search).toContain("tab=ocr");
  confirm.mockReturnValue(true);
  await act(() => projectTab("Tệp nguồn").click());
  expect(window.location.search).toContain("tab=content");
  expect(host.querySelector('input[type="file"]')).not.toBeNull();
  expect(host.querySelector<HTMLSelectElement>('[aria-label="Chọn tệp xem trước"]')?.disabled).toBe(false);
});

it.each([
  { dirty: false, initialMedia: "", tab: "ocr" },
  { dirty: true, initialMedia: "", tab: "ocr" },
  { dirty: true, initialMedia: "&media=i1", tab: "ocr" },
  { dirty: false, initialMedia: "", tab: "content" },
  { dirty: true, initialMedia: "", tab: "content" },
  { dirty: true, initialMedia: "&media=i1", tab: "content" },
])("refreshes clean OCR after processing and preserves drafts: %j", async ({ dirty, initialMedia, tab }) => {
  vi.useFakeTimers();
  let completed = false;
  let ocrReads = 0;
  const job = { job_id: "j1", project_id: "p1", media_file_id: "i1", job_status_code: "RUNNING", progress_percent: 50, error_message: null, created_at: project.created_at, started_at: project.created_at };
  await mount(url => {
    if (url.endsWith("/media")) return Response.json({ items: [{ ...image, is_current: !completed }, { ...image, media_file_id: "i2", is_current: completed }], total: 2 });
    if (url.endsWith("/download")) return new Response(new Blob(["image"], { type: "image/png" }));
    if (url === "/api/jobs/j1") { completed = true; return Response.json({ ...job, job_status_code: "SUCCEEDED", progress_percent: 100, finished_at: "2026-11-12T00:01:00Z" }); }
    if (url.includes("/jobs?status=RUNNING") && !completed) return Response.json({ items: [job], total: 1 });
    if (url.includes("/ocr?")) { ocrReads++; return Response.json({ ...ocr, text: completed ? "OCR mới" : ocr.text }); }
    return Response.json({ items: [], total: 0 });
  }, {}, `/projects/p1?tab=${tab}` + initialMedia);
  const textarea = host.querySelector<HTMLTextAreaElement>(".ocr-text");
  expect(textarea).not.toBeNull();
  if (dirty) await act(() => {
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(textarea, "Bản nháp OCR");
    textarea!.dispatchEvent(new Event("input", { bubbles: true }));
  });
  await act(async () => { await vi.advanceTimersByTimeAsync(2000); });
  expect(completed).toBe(true);
  expect(host.querySelector<HTMLTextAreaElement>(".ocr-text")?.value).toBe(dirty ? "Bản nháp OCR" : "OCR mới");
  expect(host.querySelector<HTMLSelectElement>('[aria-label="Chọn tệp xem trước"]')?.value).toBe("i1");
  expect(ocrReads).toBe(dirty ? 1 : 2);
});

it.each(["missing-image", "derived-image"])("rejects explicit OCR source %s until default recovery is selected", async selected => {
  const requests: string[] = [];
  await mount(url => {
    requests.push(url);
    if (url.endsWith("/media")) return Response.json({ items: [image, { ...image, media_file_id: "derived-image", media_kind_code: "OCR_TEXT", is_current: false }], total: 2 });
    if (url.endsWith("/download")) return new Response(new Blob(["image"], { type: "image/png" }));
    if (url.includes("/ocr?")) return Response.json(ocr);
    return Response.json({ items: [], total: 0 });
  }, {}, `/projects/p1?tab=ocr&media=${selected}`);
  expect(host.querySelector('[role="alert"]')?.textContent).toContain("Tệp nguồn đã chọn không tồn tại");
  expect(new URLSearchParams(window.location.search).get("media")).toBe(selected);
  expect(host.querySelector(".ocr-text")).toBeNull();
  expect(requests.some(url => url.includes("/ocr") || url.endsWith("/download"))).toBe(false);
  const recover = [...host.querySelectorAll<HTMLAnchorElement>("a")].find(link => link.textContent === "Mở nguồn mặc định");
  expect(recover).toBeDefined();
  await act(() => recover!.click());
  expect(host.querySelector<HTMLTextAreaElement>(".ocr-text")?.value).toBe("Ảnh thứ nhất");
  expect(new URLSearchParams(window.location.search).get("media")).toBe("i1");
});

it.each([false, true])("opens selected image OCR in content with edit permission %s and retains upload access", async canEdit => {
  const requests: string[] = [];
  await mount(url => {
    requests.push(url);
    if (url.endsWith("/media")) return Response.json({ items: [image, { ...image, media_file_id: "i2", is_current: false }], total: 2 });
    if (url.endsWith("/download")) return new Response(new Blob(["image"], { type: "image/png" }));
    if (url.includes("/ocr?")) return Response.json({ ...ocr, text: "Nội dung ảnh được chọn" });
    return Response.json({ items: [], total: 0 });
  }, { can_edit: canEdit, can_manage: canEdit }, "/projects/p1?tab=content&media=i2&t=5000");
  expect(host.querySelector<HTMLTextAreaElement>(".ocr-text")?.value).toBe("Nội dung ảnh được chọn");
  expect(host.querySelector<HTMLTextAreaElement>(".ocr-text")?.readOnly).toBe(!canEdit);
  expect(Boolean(host.querySelector('input[type="file"]'))).toBe(canEdit);
  expect(requests).toContain("/api/projects/p1/ocr?media_file_id=i2");
  expect(requests).toContain("/api/projects/p1/ocr/versions?media_file_id=i2");
});

it.each([true, false])("locks navigation during OCR save and releases it after success=%s", async succeeds => {
  let finish!: (response: Response) => void;
  await mount((url, options) => {
    if (options.method === "PATCH") return new Promise<Response>(resolve => { finish = resolve; });
    if (url.endsWith("/media")) return Response.json({ items: [image], total: 1 });
    if (url.endsWith("/download")) return new Response(new Blob(["image"], { type: "image/png" }));
    if (url.includes("/ocr?")) return Response.json(ocr);
    return Response.json({ items: [], total: 0 });
  }, {}, "/projects/p1?tab=ocr&media=i1");
  const textarea = host.querySelector<HTMLTextAreaElement>(".ocr-text")!;
  await act(() => {
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(textarea, "Bản nháp đang lưu");
    textarea.dispatchEvent(new Event("input", { bubbles: true }));
  });
  const save = [...host.querySelectorAll<HTMLButtonElement>("button")].find(button => button.textContent === "Lưu")!;
  const confirm = vi.fn(() => true); vi.stubGlobal("confirm", confirm);
  await act(() => save.click());
  try {
    expect(projectTab("Tệp nguồn").disabled).toBe(true);
    expect(projectTab("Lịch sử xử lý").disabled).toBe(true);
    await act(() => host.querySelector<HTMLAnchorElement>(".back-link")!.click());
    expect(window.location.pathname).toBe("/projects/p1");
    expect(window.location.search).toContain("tab=ocr");
    expect(confirm).not.toHaveBeenCalled();
  } finally {
    await act(async () => finish(succeeds ? Response.json({ ...ocr, revision: 2, text: "Bản nháp đang lưu" })
      : Response.json({ detail: "OCR đã thay đổi. Hãy tải lại trước khi lưu." }, { status: 409 })));
  }
  expect(host.querySelector<HTMLTextAreaElement>(".ocr-text")?.value).toBe("Bản nháp đang lưu");
  expect(projectTab("Lịch sử xử lý").disabled).toBe(false);
  if (!succeeds) {
    expect(host.querySelector('[role="alert"]')?.textContent).toContain("OCR đã thay đổi");
    confirm.mockReturnValue(false);
    await act(() => projectTab("Lịch sử xử lý").click());
    expect(window.location.search).toContain("tab=ocr");
    expect(confirm).toHaveBeenCalledOnce();
    confirm.mockReturnValue(true);
  }
  await act(() => projectTab("Lịch sử xử lý").click());
  expect(window.location.search).toContain("tab=jobs");
});

it.each([true, false])("does not repin a deleted image while source refresh is pending, remaining=%s", async hasRemaining => {
  let deleted = false;
  let finish!: (response: Response) => void;
  const second = { ...image, media_file_id: "i2", file_name: "second.png", is_current: false };
  await mount((url, options) => {
    if (options.method === "DELETE") { deleted = true; return new Response(null, { status: 204 }); }
    if (url.endsWith("/media")) return deleted ? new Promise<Response>(resolve => { finish = resolve; })
      : Response.json({ items: [image, second], total: 2 });
    if (url.endsWith("/download")) return new Response(new Blob(["image"], { type: "image/png" }));
    if (url.includes("/ocr?")) return Response.json({ ...ocr, text: url.includes("i2") ? "Ảnh thứ hai" : ocr.text });
    return Response.json({ items: [], total: 0 });
  }, {}, "/projects/p1?tab=content&media=i1");
  vi.stubGlobal("confirm", () => true);
  await act(() => host.querySelector<HTMLButtonElement>('[aria-label="Xóa tệp nguồn"]')!.click());
  try {
    expect(new URLSearchParams(window.location.search).get("media")).not.toBe("i1");
    const oldEditor = host.querySelector<HTMLTextAreaElement>(".ocr-text");
    expect(!oldEditor || oldEditor.readOnly).toBe(true);
  } finally {
    await act(async () => finish(Response.json({ items: hasRemaining ? [{ ...second, is_current: true }] : [], total: hasRemaining ? 1 : 0 })));
  }
  expect(host.textContent).not.toContain("Tệp nguồn đã chọn không tồn tại");
  expect(new URLSearchParams(window.location.search).get("media")).toBe(hasRemaining ? "i2" : null);
  if (hasRemaining) expect(host.querySelector<HTMLTextAreaElement>(".ocr-text")?.value).toBe("Ảnh thứ hai");
  else {
    expect(host.querySelector(".ocr-text")).toBeNull();
    expect(host.textContent).toContain("Thêm tệp để bắt đầu");
  }
});

it("opens members independently of stale media and preserves the other URL filters", async () => {
  const requests: string[] = [];
  await mount(url => {
    requests.push(url);
    return Response.json({ items: [], total: 0 });
  }, { can_invite: true }, "/projects/p1?tab=members&media=missing&jobs_q=meeting");
  expect(host.querySelector('.members-panel h2')?.textContent).toBe("Thành viên dự án");
  expect(host.querySelector('.project-media-layout')).toBeNull();
  expect(requests).toContain("/api/projects/p1/members");
  expect(window.location.search).toContain("media=missing");
  expect(window.location.search).toContain("jobs_q=meeting");
});
it("offers read-only membership to viewers without content editors or sharing controls", async () => {
  await mount(() => Response.json({ items: [], total: 0 }), { can_manage: false, can_edit: false, can_invite: false }, "/projects/p1?tab=members");
  const panel = host.querySelector('.members-panel');
  expect(panel).not.toBeNull();
  expect(panel?.querySelector('form')).toBeNull();
  expect(host.querySelector('.upload-drop')).toBeNull();
  expect(host.querySelector('.project-tabs [aria-pressed="true"]')?.textContent).toBe("Thành viên");
});

async function mountProcessingUpload(path = '/projects/p1?tab=content&media=m1&jobs_q=old&jobs_status=FAILED&jobs_page=9') {
  let uploaded = false, offset = 0, size = 0;
  const job = { job_id: 'j-upload', project_id: 'p1', media_file_id: 'm2', job_status_code: 'QUEUED', progress_percent: 0, error_message: null, created_at: project.created_at };
  await mount((url, options) => {
    if (url === '/api/system/capabilities') return Response.json({ asr: true, ocr: true, diarization: true, llm: true, asr_model: 'base', max_upload_bytes: 1024 });
    if (url === '/api/assistant/capabilities') return Response.json({ enabled: false });
    if (url === '/api/uploads/init') { size = JSON.parse(String(options.body)).expected_size_bytes; return Response.json({ upload_id: 'u-upload', uploaded_size_bytes: 0, expected_size_bytes: size, upload_status_code: 'INITIATED' }); }
    if (url === '/api/uploads/u-upload') { if (options.method === 'PATCH') offset += (options.body as Blob).size; return Response.json({ upload_id: 'u-upload', uploaded_size_bytes: offset, expected_size_bytes: size, upload_status_code: 'UPLOADING' }); }
    if (url.endsWith('/complete')) { uploaded = true; return Response.json({ ...media, media_file_id: 'm2', file_name: 'new.wav', file_size_bytes: size }); }
    if (url === '/api/projects/p1/media') return Response.json({ items: uploaded ? [{ ...media, is_current: false }, { ...media, media_file_id: 'm2', file_name: 'new.wav' }] : [media], total: uploaded ? 2 : 1 });
    if (url === '/api/projects/p1/live-captions') return Response.json({ text: 'Chữ cần giữ' });
    if (url === '/api/projects/p1/jobs' && options.method === 'POST' || url === '/api/jobs/j-upload') return Response.json(job);
    return Response.json({ items: [], total: 0 });
  }, {}, path);
}
function uploadButton(text: string) {
  const found = [...host.querySelectorAll<HTMLButtonElement>('.upload-card button')].find(button => button.textContent?.trim() === text);
  expect(found, text).toBeDefined(); return found!;
}
async function optInAndUpload() {
  await act(() => host.querySelector<HTMLInputElement>('[aria-label="Xử lý sau khi tải lên"]')!.click());
  await act(() => uploadButton('Tải lên').click());
}
it('opens processing history for the newly uploaded media after the upload lock is released', async () => {
  await mountProcessingUpload();
  const data = new DataTransfer(); data.items.add(new File(['audio'], 'new.wav', { type: 'audio/wav' }));
  await act(() => { const input = host.querySelector<HTMLInputElement>('input[type="file"]')!; Object.defineProperty(input, 'files', { value: data.files, configurable: true }); input.dispatchEvent(new Event('change', { bubbles: true })); });
  await optInAndUpload();
  const params = new URLSearchParams(window.location.search);
  expect(params.get('tab')).toBe('jobs'); expect(params.get('media')).toBe('m2');
  expect(params.has('jobs_q')).toBe(false); expect(params.has('jobs_status')).toBe(false); expect(params.has('jobs_page')).toBe(false);
  expect(host.querySelector('.jobs-panel')).not.toBeNull(); expect(host.querySelector('.upload-card')).toBeNull();
});
it('retains live-text recording drafts before automatically opening the new job', async () => {
  browserRecording(); await mountProcessingUpload();
  vi.useFakeTimers();
  try {
    await act(async () => uploadButton('Bắt đầu thu').click());
    await act(() => vi.advanceTimersByTimeAsync(10000));
  } finally {
    vi.useRealTimers();
  }
  await act(() => uploadButton('Dừng thu').click()); await act(() => uploadButton('Dùng bản thu làm nguồn').click());
  await optInAndUpload();
  expect(new URLSearchParams(window.location.search).get('tab')).toBe('content');
  expect(host.querySelector<HTMLTextAreaElement>('[aria-label="Chữ trực tiếp (bản nháp)"]')?.value).toBe('Chữ cần giữ');
  const download = host.querySelector<HTMLAnchorElement>('a[download="thu-am-truc-tiep.txt"]')!;
  download.addEventListener('click', event => event.preventDefault());
  await act(() => download.click());
  expect(new URLSearchParams(window.location.search).get('tab')).toBe('jobs'); expect(new URLSearchParams(window.location.search).get('media')).toBe('m2');
});
it('opens and seeks the historical media selected from a job result without autoplay', async () => {
  const oldMedia = { ...media, media_file_id: 'historical-media', file_name: 'historical.wav', is_current: false };
  const oldJob = { job_id: 'historical-job', project_id: 'p1', media_file_id: oldMedia.media_file_id, file_name: oldMedia.file_name, job_status_code: 'SUCCEEDED', progress_percent: 100, error_message: null, created_at: project.created_at, stages: [] };
  const play = vi.spyOn(HTMLMediaElement.prototype, 'play').mockResolvedValue();
  await mount(url => {
    if (url === '/api/projects/p1/media') return Response.json({ items: [media, oldMedia], total: 2 });
    if (url === '/api/jobs/historical-job/results') return Response.json({ media: { media_file_id: oldMedia.media_file_id, file_name: oldMedia.file_name },
      transcript: { transcript_id: 'old-transcript', project_id: 'p1', media_file_id: oldMedia.media_file_id, version_no: 1, revision: 1, speakers: [], segments: [{ start_ms: 12000, end_ms: 15000, segment_text: 'Nội dung lịch sử' }] },
      minutes: { minutes_id: 'old-minutes', project_id: 'p1', media_file_id: oldMedia.media_file_id, transcript_id: 'old-transcript', transcript_version_no: 1, meeting_title: 'Họp cũ', meeting_date: null, summary_text: 'Tóm tắt cũ', version_no: 1, llm_model_name: 'test', created_at: project.created_at,
        topics: [{ topic_title: 'Mốc lịch sử', topic_summary: 'Ý cần nghe', source_start_ms: 12000 }], decisions: [], action_items: [] }, exports: [], ocr: null });
    if (url.includes('/jobs?status=QUEUED') || url.includes('/jobs?status=RUNNING')) return Response.json({ items: [], total: 0 });
    if (url.startsWith('/api/projects/p1/jobs?')) return Response.json({ items: [oldJob], total: 1 });
    if (url.includes('/transcripts/current')) return Response.json({ transcript_id: 'latest-old-source', project_id: 'p1', media_file_id: oldMedia.media_file_id, version_no: 2, revision: 1, speakers: [], segments: [{ start_ms: 12000, end_ms: 15000, segment_text: 'Nội dung nguồn cũ' }] });
    if (url === '/api/system/capabilities') return Response.json({ asr: false, ocr: false, diarization: false, llm: false, asr_model: '', max_upload_bytes: 1024 });
    return Response.json({ items: [], total: 0 });
  }, {}, '/projects/p1?tab=jobs&media=m1&jobs_q=historical');
  await act(() => [...host.querySelectorAll('button')].find(button => button.textContent === 'Xem kết quả tác vụ')!.click());
  expect(host.querySelector('dialog')?.textContent).toContain('Họp cũ');
  await act(() => host.querySelector<HTMLAnchorElement>('dialog .timestamp')!.click());
  const params = new URLSearchParams(window.location.search); expect(params.get('tab')).toBe('transcript'); expect(params.get('media')).toBe('historical-media'); expect(params.get('t')).toBe('12000'); expect(params.get('jobs_q')).toBe('historical');
  const player = host.querySelector<HTMLAudioElement>('audio')!; expect(player).not.toBeNull(); expect(player.currentTime).toBe(0);
  await act(() => player.dispatchEvent(new Event('loadedmetadata'))); expect(player.currentTime).toBe(12); expect(play).not.toHaveBeenCalled(); play.mockRestore();
});
it('connects topic previews, draft protection, version selection and Word download on the project route', async () => {
  const value = { minutes_id: 'minutes-topics', project_id: 'p1', media_file_id: 'm1', meeting_title: 'Họp chủ đề', meeting_date: null,
    summary_text: 'Tóm tắt cần giữ', notes_text: 'Ghi chú', participants: ['Lan'], meeting_time: '09:30', version_no: 1, llm_model_name: 'local', created_at: project.created_at,
    topics: [{ topic_title: 'Chủ đề hiện tại', topic_summary: 'Ý hiện tại', source_start_ms: 12000 }], decisions: [], action_items: [] };
  let finish!: (response: Response) => void; let saved = value; const requests: string[] = [];
  const downloads: string[] = []; vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function(this: HTMLAnchorElement) { downloads.push(this.download); });
  const confirm = vi.fn(() => false); vi.stubGlobal('confirm', confirm);
  await mount((url, options) => {
    requests.push(url);
    if (url === '/api/projects/p1/media') return Response.json({ items: [media], total: 1 });
    if (url === '/api/minutes/minutes-topics' && options.method !== 'PATCH') return Response.json(value);
    if (url === '/api/minutes/minutes-saved') return Response.json(saved);
    if (url.endsWith('/topics/preview')) return new Promise<Response>(resolve => { finish = resolve; });
    if (options.method === 'PATCH') { saved = { ...value, ...JSON.parse(String(options.body)), minutes_id: 'minutes-saved', version_no: 2 }; return Response.json(saved); }
    if (url === '/api/minutes/minutes-saved/download') return new Response('word-bytes');
    if (url === '/api/system/capabilities') return Response.json({ asr: false, ocr: false, diarization: false, llm: false, asr_model: '', max_upload_bytes: 1024 });
    return Response.json({ items: [], total: 0 });
  }, {}, '/projects/p1?tab=minutes&media=m1&minutes=minutes-topics&jobs_q=retained');
  expect(host.querySelector('.topic-card')).not.toBeNull();
  const find = (text: string) => { const result = [...host.querySelectorAll<HTMLButtonElement>('button')].find(button => button.textContent?.trim() === text); expect(result, text).toBeDefined(); return result!; };
  await act(() => find('Tạo lại chủ đề').click());
  expect(find('Tệp nguồn').disabled).toBe(true);
  expect(host.querySelector<HTMLSelectElement>('[aria-label="Chọn tệp xem trước"]')?.disabled).toBe(true);
  await act(() => finish(Response.json({ topics: [{ topic_title: 'Chủ đề đã đối chiếu', topic_summary: 'Ý mới', source_start_ms: 15000 }], used_ai: false })));
  await act(() => find('Áp dụng chủ đề').click());
  await act(() => find('Tệp nguồn').click());
  expect(confirm).toHaveBeenCalled(); expect(new URLSearchParams(window.location.search).get('tab')).toBe('minutes');
  await act(() => find('Lưu biên bản').click());
  const params = new URLSearchParams(window.location.search);
  expect(params.get('minutes')).toBe('minutes-saved'); expect(params.get('media')).toBe('m1'); expect(params.get('jobs_q')).toBe('retained');
  expect(saved.topics).toEqual([{ topic_title: 'Chủ đề đã đối chiếu', topic_summary: 'Ý mới', source_start_ms: 15000 }]);
  expect(saved.summary_text).toBe('Tóm tắt cần giữ'); expect(find('Tệp nguồn').disabled).toBe(false);
  const player = host.querySelector<HTMLAudioElement>('audio')!;
  await act(() => player.dispatchEvent(new Event('loadedmetadata')));
  await act(() => host.querySelector<HTMLAnchorElement>('.topic-card .timestamp')!.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true })));
  expect(player.currentTime).toBe(15);
  await act(() => find('Tải Word').click());
  expect(requests).toContain('/api/minutes/minutes-saved/download'); expect(downloads).toContain('bien-ban-v2.docx');
  vi.restoreAllMocks();
});
