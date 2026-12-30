// @vitest-environment happy-dom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { createMemoryRouter, RouterProvider } from "react-router-dom";
import { afterEach, expect, it, vi } from "vitest";
import ProjectPage from "./ProjectPage";
import { api } from "../../shared/api/client";
import { AuthContext } from "../auth/AuthProvider";
import { NoticeProvider } from "../../shared/ui/NoticeProvider";
import type { Transcript, User } from "../../shared/types";
import { browserRecording } from "./media/recording.test-helpers";

(globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;
const roots: ReturnType<typeof createRoot>[] = [];
afterEach(async () => {
  for (const root of roots) await act(() => root.unmount());
  roots.length = 0;
  document.body.innerHTML = "";
  localStorage.clear();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});
it.each([
  { resumed: false, image: false, draft: false },
  { resumed: true, image: false, draft: false },
  { resumed: false, image: true, draft: false },
  { resumed: true, image: true, draft: false },
  { resumed: false, image: false, draft: true },
])(
  "refreshes processing results and preserves drafts (resumed: $resumed, image: $image, draft: $draft)",
  async ({ resumed, image, draft }) => {
    vi.useFakeTimers();
    let finished = false;
    const job = () => ({
      job_id: "j1", project_id: "p1", media_file_id: "m1",
      job_status_code: finished ? "SUCCEEDED" : "RUNNING",
      progress_percent: finished ? 100 : 25, error_message: null,
      created_at: "2026-11-03T00:00:00Z",
    });
    vi.stubGlobal("fetch", async (url: string, options: RequestInit) => {
      if (url === "/api/projects/p1") return Response.json(project);
      if (url.split("?")[0].endsWith("/media")) return Response.json({ items: [{
        media_file_id: "m1", project_id: "p1", media_kind_code: image ? "ORIGINAL_IMAGE" : "ORIGINAL_AUDIO",
        mime_type: image ? "image/png" : "audio/wav", file_name: image ? "anh.png" : "hop.wav", file_size_bytes: 3,
        duration_ms: 3000, created_at: "2026-11-03T00:00:00Z", is_current: true,
      }], total: 1 });
      if (url.split("?")[0].endsWith("/download")) return new Response(new Blob(["wav"]));
      if (url.split("?")[0].endsWith("/transcripts/current")) return finished || draft
        ? Response.json(initial)
        : Response.json({ detail: "No transcript" }, { status: 404 });
      if (url.split("?")[0].endsWith("/ocr")) return finished
        ? Response.json({ ocr_document_id: "o1", project_id: "p1", revision: 1,
          text: "Văn bản nhận dạng", language_code: "vi", created_at: "2026-11-03T00:00:00Z" })
        : Response.json({ detail: "No OCR document" }, { status: 404 });
      if (url.split("?")[0] === "/api/projects/p1/jobs") return options.method === "POST"
        ? Response.json(job(), { status: 201 })
        : Response.json({ items: resumed && new URL(url, "http://local").searchParams.get("status") === "RUNNING" ? [job()] : [], total: resumed && new URL(url, "http://local").searchParams.get("status") === "RUNNING" ? 1 : 0 });
      if (url === "/api/jobs/j1") return Response.json(job());
      if (url === "/api/system/capabilities") return Response.json({
        asr: true, ocr: true, diarization: false, llm: false,
        asr_model: "base", max_upload_bytes: 100000,
      });
      return Response.json({ items: [], total: 0 });
    });
    const { host } = await mount();
    if (!draft) expect(host.textContent).toContain(image ? "Chưa có văn bản OCR" : "Chưa có bản ghi");
    if (!resumed && !image) await act(() => Array.from(host.querySelectorAll<HTMLInputElement>(".processing-card input[type=checkbox]")).at(-1)?.click());
    if (!resumed) await act(() => button(host, image ? "Nhận dạng văn bản" : "Bắt đầu xử lý").click());
    if (draft) await editText(host, "Bản nháp cần giữ");
    finished = true;
    await act(async () => { await vi.advanceTimersByTimeAsync(2000); });
    expect(host.querySelector<HTMLTextAreaElement>(image ? "#ocr-text" : "#segment-0")?.value)
      .toBe(draft ? "Bản nháp cần giữ" : image ? "Văn bản nhận dạng" : "Nội dung ban đầu");
    expect(host.textContent).not.toContain(image ? "Chưa có văn bản OCR" : "Chưa có bản ghi");
  },
);
it("blocks source replacement with an unsaved draft and clears the old editor after a completed replacement", async () => {
  let source = "m1",
    initialized = 0,
    offset = 0;
  const media = () => ({
    media_file_id: source,
    project_id: "p1",
    media_kind_code: "ORIGINAL_AUDIO",
    mime_type: "audio/wav",
    file_name: source + ".wav",
    file_size_bytes: 3,
    duration_ms: 3000,
    created_at: "2026-11-02T00:00:00Z",
    is_current: true,
  });
  vi.stubGlobal("confirm", () => true);
  vi.stubGlobal("fetch", async (input: string, options: RequestInit) => {
    if (input === "/api/projects/p1") return Response.json(project);
    if (input.split("?")[0].endsWith("/media"))
      return Response.json({ items: [media()], total: 1 });
    if (input.split("?")[0].endsWith("/download"))
      return new Response(new Blob(["wav"], { type: "audio/wav" }));
    if (input.split("?")[0].endsWith("/transcripts/current"))
      return source === "m1"
        ? Response.json(initial)
        : Response.json({ detail: "No transcript" }, { status: 404 });
    if (input === "/api/transcripts/t1" && options.method === "PUT")
      return Response.json({
        ...initial,
        transcript_id: "t2",
        version_no: 2,
        segments: JSON.parse(options.body as string).segments,
      });
    if (input === "/api/uploads/init") {
      initialized++;
      return Response.json({
        upload_id: "upload1",
        uploaded_size_bytes: 0,
        expected_size_bytes: 3,
        upload_status_code: "UPLOADING",
      });
    }
    if (input === "/api/uploads/upload1/complete") {
      source = "m2";
      return Response.json(media());
    }
    if (input === "/api/uploads/upload1") {
      if (options.method === "PATCH") offset = 3;
      return Response.json({
        upload_id: "upload1",
        uploaded_size_bytes: offset,
        expected_size_bytes: 3,
        upload_status_code: "UPLOADING",
      });
    }
    if (input === "/api/system/capabilities")
      return Response.json({
        asr: true,
        ocr: true,
        diarization: false,
        llm: false,
        asr_model: "tiny",
        max_upload_bytes: 100000,
      });
    return Response.json({ items: [], total: 0 });
  });
  const { host } = await mount();
  await editText(host, "Bản nháp cần giữ");
  const picker = host.querySelector<HTMLInputElement>("input[type=file]")!;
  await act(() => {
    Object.defineProperty(picker, "files", {
      value: [new File(["abc"], "nguon-moi.wav", { type: "audio/wav" })],
      configurable: true,
    });
    picker.dispatchEvent(new Event("change", { bubbles: true }));
  });
  await act(() => button(host, "Tải lên").click());
  expect(initialized).toBe(0);
  expect(host.textContent).toContain("Hãy lưu hoặc bỏ các chỉnh sửa");
  expect(host.querySelector<HTMLTextAreaElement>("#segment-0")!.value).toBe(
    "Bản nháp cần giữ",
  );
  await act(() => button(host, "Lưu bản ghi").click());
  await act(() => host.querySelector<HTMLInputElement>('input[aria-label="Xử lý sau khi tải lên"]')!.click());
  await act(() => button(host, "Tải lên").click());
  expect(initialized).toBe(1);
  expect(source).toBe("m2");
  expect(host.querySelector("#segment-0")).toBeNull();
  expect(host.textContent).toContain("Chưa có bản ghi");
});
const user: User = {
  user_id: "u1",
  email: "user@example.com",
  full_name: "Nguyễn An",
  user_role_code: "MEMBER",
  is_active: true,
  created_at: "2026-11-02T00:00:00Z",
};
const project = {
  project_id: "p1",
  project_title: "Họp sản phẩm",
  project_description: "Nội dung cuộc họp",
  language_code: "vi",
  project_status_code: "READY",
  owner_user_id: "u2",
  owner_name: "Quản lý",
  created_at: "2026-11-02T00:00:00Z",
  updated_at: "2026-11-02T00:00:00Z",
  deleted_at: null,
  can_manage: false,
  can_edit: true,
  member_count: 1,
};
const initial: Transcript = {
  transcript_id: "t1",
  project_id: "p1",
  version_no: 1,
  revision: 1,
  speakers: [],
  segments: [
    {
      segment_id: "s1",
      segment_no: 1,
      start_ms: 0,
      end_ms: 3000,
      segment_text: "Nội dung ban đầu",
      speaker_id: null,
    },
  ],
};
function searchPlaybackFixture(currentId = "m1") {
  vi.stubGlobal("URL", class extends URL {
    static createObjectURL() { return "blob:source-audio"; }
    static revokeObjectURL() {}
  });
  vi.stubGlobal("fetch", async (url: string) => {
    if (url === "/api/projects/p1") return Response.json(project);
    if (url.split("?")[0].endsWith("/media")) return Response.json({ items: [{
      media_file_id: currentId, project_id: "p1", media_kind_code: "ORIGINAL_AUDIO",
      mime_type: "audio/wav", file_name: "hop.wav", file_size_bytes: 3,
      duration_ms: 120000, created_at: "2026-11-03T00:00:00Z", is_current: true,
    }], total: 1 });
    if (url.split("?")[0].endsWith("/download")) return new Response(new Blob(["wav"]));
    if (url.endsWith("/playback")) return Response.json({ url: `/api/media/${currentId}/stream`, expires_in: 300 });
    if (url.split("?")[0].endsWith("/transcripts/current")) return Response.json(initial);
    if (url.split("?")[0].endsWith("/minutes/latest")) return Response.json({
      minutes_id: "minutes1", project_id: "p1", meeting_title: "Biên bản dự án",
      meeting_date: null, summary_text: "Tóm tắt cuộc họp", version_no: 1,
      llm_model_name: "local-extractive", topics: [],
      decisions: [{ decision_text: "Chốt lịch", source_start_ms: 1200 }],
      action_items: [], created_at: "2026-11-03T00:00:00Z",
    });
    return Response.json({ items: [], total: 0 });
  });
}
it.each([
  ["overview", "Không gian dự án"], ["minutes", "Biên bản cuộc họp"],
  ["exports", "Phụ đề & xuất kết quả"], ["members", "Thành viên dự án"],
  ["jobs", "Lịch sử xử lý"],
])("replaces the content workspace with the %s page and supports browser history", async (tab, heading) => {
  searchPlaybackFixture();
  const { host, router } = await mount();
  expect(host.querySelector("#segment-0")).not.toBeNull();
  expect(host.querySelector("#source-player")).not.toBeNull();
  await act(() => host.querySelector<HTMLButtonElement>(`#project-tab-${tab}`)!.click());
  expect(router.state.location.search).toBe(`?tab=${tab}`);
  expect(host.querySelector("#source-player")).toBeNull();
  expect(host.querySelector("#segment-0")).toBeNull();
  expect(host.querySelector(".processing-card")).toBeNull();
  expect(host.querySelector("input[type=file]")).toBeNull();
  expect(host.querySelectorAll('[role="tablist"]')).toHaveLength(1);
  expect(host.querySelectorAll('[role="tabpanel"]')).toHaveLength(1);
  expect(host.querySelector("#project-panel h2")?.textContent).toBe(heading);
  expect(host.querySelector('[role="tab"][aria-selected="true"]')?.id).toBe(`project-tab-${tab}`);
  await act(() => router.navigate(-1));
  expect(host.querySelector<HTMLTextAreaElement>("#segment-0")?.value).toBe("Nội dung ban đầu");
  expect(host.querySelector("#source-player")).not.toBeNull();
  await act(() => router.navigate(1));
  expect(host.querySelector("#source-player")).toBeNull();
  expect(host.querySelector("#project-panel h2")?.textContent).toBe(heading);
});
it("opens a direct export tab URL without mounting the content workspace", async () => {
  searchPlaybackFixture();
  const { host } = await mount("/projects/p1?tab=exports");
  expect(host.querySelector("#project-panel h2")?.textContent).toBe("Phụ đề & xuất kết quả");
  expect(host.querySelector("#source-player")).toBeNull();
  expect(host.querySelector(".processing-card")).toBeNull();
});
it("opens a minutes timestamp in the content tab and protects unsaved minutes", async () => {
  searchPlaybackFixture();
  vi.stubGlobal("confirm", () => false);
  const { host, router } = await mount("/projects/p1?tab=minutes");
  const title = Array.from(host.querySelectorAll("label"))
    .find(label => label.textContent?.includes("Tiêu đề cuộc họp"))!.querySelector("input")!;
  await act(() => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(title, "Biên bản chưa lưu");
    title.dispatchEvent(new Event("input", { bubbles: true }));
  });
  await act(() => host.querySelector<HTMLAnchorElement>(".timestamp")!.click());
  expect(router.state.location.search).toBe("?tab=minutes");
  expect(title.value).toBe("Biên bản chưa lưu");
  vi.stubGlobal("confirm", () => true);
  await act(() => host.querySelector<HTMLAnchorElement>(".timestamp")!.click());
  expect(router.state.location.search).toBe("?tab=content&at=1200&media=m1");
  expect(host.querySelector("#segment-0")).not.toBeNull();
  const audio = host.querySelector<HTMLAudioElement>("audio")!;
  Object.defineProperty(audio, "duration", { value: 120 });
  Object.defineProperty(audio, "readyState", { value: 1 });
  await act(() => audio.dispatchEvent(new Event("loadedmetadata")));
  expect(audio.currentTime).toBe(1.2);
});
it("seeks a search result only after metadata and seeks again for same-project URL changes without autoplay", async () => {
  searchPlaybackFixture();
  const { host, router } = await mount("/projects/p1?tab=content&at=65250&media=m1&segment=s1");
  const audio = host.querySelector<HTMLAudioElement>("audio")!;
  expect(audio, "the source blob must have loaded").not.toBeNull();
  expect(audio.currentTime).toBe(0);
  Object.defineProperty(audio, "duration", { value: 120 });
  Object.defineProperty(audio, "readyState", { value: 1 });
  await act(() => audio.dispatchEvent(new Event("loadedmetadata")));
  expect(audio.currentTime).toBe(65.25);
  expect(audio.paused).toBe(true);
  await act(async () => router.navigate("/projects/p1?tab=content&at=0&media=m1&segment=s1"));
  expect(audio.currentTime).toBe(0);
  await act(async () => router.navigate("/projects/p1?tab=content&at=999999&media=m1&segment=s1"));
  expect(audio.currentTime).toBe(120);
  await act(async () => router.navigate("/projects/p1?tab=content&at=-50&media=m1&segment=s1"));
  expect(audio.currentTime).toBe(0);
  audio.currentTime = 12;
  await act(async () => router.navigate("/projects/p1?tab=content&at=garbage&media=m1&segment=s1"));
  expect(audio.currentTime).toBe(12);
});
it("warns about a stale search result without seeking the replacement source", async () => {
  searchPlaybackFixture("replacement");
  const { host } = await mount("/projects/p1?tab=content&at=65250&media=m1&segment=s1");
  expect(host.querySelector("audio")).toBeNull();
  expect(host.querySelector("#segment-0")).toBeNull();
  expect(host.querySelector("[role=alert]")?.textContent).toContain("Tệp nguồn đã chọn không tồn tại");
});
async function mount(entry = "/projects/p1") {
  api.setSession({ access_token: "test-access-token", user });
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  roots.push(root);
  const router = createMemoryRouter(
    [
      {
        path: "/projects/:id",
        element: (
          <AuthContext.Provider
            value={{ user, update: () => {}, sessionEnded: false }}
          >
            <NoticeProvider>
              <ProjectPage />
            </NoticeProvider>
          </AuthContext.Provider>
        ),
      },
    ],
    { initialEntries: [entry] },
  );
  await act(async () => root.render(<RouterProvider router={router} />));
  return { host, router };
}
async function editText(host: HTMLElement, text: string) {
  const textarea = host.querySelector<HTMLTextAreaElement>("#segment-0")!;
  await act(() => {
    Object.getOwnPropertyDescriptor(
      HTMLTextAreaElement.prototype,
      "value",
    )!.set!.call(textarea, text);
    textarea.dispatchEvent(new Event("input", { bubbles: true }));
  });
}

it("locks project settings while an editor draft is unsaved", async () => {
  searchPlaybackFixture();
  const fetchSource = globalThis.fetch;
  vi.stubGlobal("fetch", (url: string, options: RequestInit) => url === "/api/projects/p1"
    ? Promise.resolve(Response.json({ ...project, can_manage: true })) : fetchSource(url, options));
  const { host } = await mount();
  const settings = button(host, "Cài đặt dự án");
  expect(settings.disabled).toBe(false);
  await editText(host, "Bản nháp cần giữ");
  expect(settings.disabled).toBe(true);
  await act(() => settings.click());
  expect(document.querySelector("dialog")).toBeNull();
  expect(host.querySelector<HTMLTextAreaElement>("#segment-0")?.value).toBe("Bản nháp cần giữ");
});

it("locks settings and source deletion while recording without losing the editor", async () => {
  browserRecording();
  searchPlaybackFixture();
  const fetchSource = globalThis.fetch;
  vi.stubGlobal("fetch", (url: string, options: RequestInit) => url === "/api/projects/p1"
    ? Promise.resolve(Response.json({ ...project, can_manage: true })) : fetchSource(url, options));
  const { host } = await mount();
  await act(() => button(host, "Bắt đầu thu").click());
  expect(button(host, "Cài đặt dự án").disabled).toBe(true);
  expect(host.querySelector<HTMLSelectElement>('[aria-label="Chọn tệp xem trước"]')?.disabled).toBe(true);
  expect(host.querySelector<HTMLButtonElement>('[aria-label="Xóa tệp nguồn"]')?.disabled).toBe(true);
  expect(host.querySelector<HTMLTextAreaElement>("#segment-0")?.value).toBe("Nội dung ban đầu");
});
it("waits for the default media before mounting an editable transcript", async () => {
  searchPlaybackFixture();
  const original = globalThis.fetch;
  let finishMedia!: (response: Response) => void;
  const media = new Promise<Response>(resolve => { finishMedia = resolve; });
  vi.stubGlobal("fetch", (url: string, options: RequestInit) =>
    url === "/api/projects/p1/media" ? media : original(url, options));
  const { host } = await mount();
  try {
    expect(host.querySelector("#segment-0")).toBeNull();
  } finally {
    await act(async () => finishMedia(await original("/api/projects/p1/media")));
  }
  await editText(host, "Bản nháp sau khi chọn nguồn");
  expect(host.querySelector<HTMLTextAreaElement>("#segment-0")?.value).toBe("Bản nháp sau khi chọn nguồn");
});
it("preserves the selected media and draft when processing refreshes a changed default", async () => {
  vi.useFakeTimers();
  searchPlaybackFixture();
  const original = globalThis.fetch;
  let finished = false;
  const job = () => ({ job_id: "j1", project_id: "p1", media_file_id: "m1", job_kind: "TRANSCRIBE",
    job_status_code: finished ? "SUCCEEDED" : "RUNNING", progress_percent: finished ? 100 : 25,
    error_message: null, created_at: "2026-11-03T00:00:00Z" });
  vi.stubGlobal("fetch", (url: string, options: RequestInit) => {
    if (url === "/api/projects/p1/media") return Promise.resolve(Response.json({
      items: ["m1", "m2"].map(id => ({ media_file_id: id, project_id: "p1", media_kind_code: "ORIGINAL_AUDIO",
        mime_type: "audio/wav", file_name: id + ".wav", file_size_bytes: 3, duration_ms: 3000,
        is_current: id === (finished ? "m2" : "m1") })), total: 2,
    }));
    if (url === "/api/projects/p1/jobs") return Promise.resolve(Response.json({ items: [job()], total: 1 }));
    if (url === "/api/jobs/j1") return Promise.resolve(Response.json(job()));
    return original(url, options);
  });
  const { host } = await mount();
  await editText(host, "Bản nháp cần giữ khi nguồn mặc định đổi");
  finished = true;
  await act(async () => { await vi.advanceTimersByTimeAsync(2000); });
  expect(host.querySelector<HTMLTextAreaElement>("#segment-0")?.value).toBe("Bản nháp cần giữ khi nguồn mặc định đổi");
  expect(host.querySelector<HTMLSelectElement>(".media-select")?.value).toBe("m1");
});
function button(host: HTMLElement, text: string) {
  return Array.from(host.querySelectorAll("button")).find((item) =>
    item.textContent?.includes(text),
  )!;
}
it("clears a transcript that is no longer available after refresh", async () => {
  let missing = false;
  vi.stubGlobal("fetch", async (url: string) => {
    if (url === "/api/projects/p1") return Response.json(project);
    if (url.split("?")[0].endsWith("/transcripts/current")) return missing
      ? Response.json({ detail: "No transcript" }, { status: 404 }) : Response.json(initial);
    return Response.json({ items: [], total: 0 });
  });
  const { host } = await mount();
  expect(host.querySelector<HTMLTextAreaElement>("#segment-0")?.value).toBe("Nội dung ban đầu");
  missing = true;
  await act(() => host.querySelector<HTMLButtonElement>('[aria-label="Cập nhật bản ghi"]')!.click());
  expect(host.querySelector("#segment-0")).toBeNull();
  expect(host.textContent).toContain("Chưa có bản ghi");
});
it("shows the exported video after subtitle processing finishes", async () => {
  vi.useFakeTimers();
  let finished = false, burnStarted = false;
  const burnJob = () => ({
    job_id: "j1", project_id: "p1", media_file_id: "m1", job_kind: "BURN_IN",
    job_status_code: finished ? "SUCCEEDED" : "RUNNING",
    progress_percent: finished ? 100 : 25, error_message: null, created_at: "2026-11-03T00:00:00Z",
  });
  vi.stubGlobal("fetch", async (url: string) => {
    if (url === "/api/system/capabilities") return Response.json({
      asr: true, ocr: true, diarization: false, llm: false, asr_model: "base", max_upload_bytes: 100000,
    });
    if (url === "/api/projects/p1") return Response.json(project);
    if (url.split("?")[0].endsWith("/media")) return Response.json({ items: [{
      media_file_id: "m1", project_id: "p1", media_kind_code: "ORIGINAL_VIDEO",
      mime_type: "video/mp4", file_name: "hop.mp4", file_size_bytes: 3,
      duration_ms: 3000, created_at: "2026-11-03T00:00:00Z", is_current: true,
    }], total: 1 });
    if (url.split("?")[0].endsWith("/download")) return new Response(new Blob(["video"]));
    if (url.split("?")[0].endsWith("/transcripts/current")) return Response.json(initial);
    if (url.split("?")[0].endsWith("/subtitles/burn-in")) { burnStarted = true; return Response.json(burnJob()); }
    if (url === "/api/jobs/j1") return Response.json(burnJob());
    if (url === "/api/projects/p1/jobs") return Response.json({ items: burnStarted ? [burnJob()] : [], total: burnStarted ? 1 : 0 });
    if (url.split("?")[0].endsWith("/exports")) return Response.json({ items: finished ? [{
      export_file_id: "e1", file_name: "video-phu-de.mp4", export_kind_code: "BURNED_VIDEO",
      file_size_bytes: 3, source: "transcript", created_at: "2026-11-03T00:00:00Z",
    }] : [], total: finished ? 1 : 0 });
    return Response.json({ items: [], total: 0 });
  });
  const { host } = await mount();
  await act(() => button(host, "Phụ đề & xuất tệp").click());
  const width = host.querySelector<HTMLInputElement>('[aria-label="Số ký tự mỗi dòng Vietsub"]')!;
  await act(() => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(width, "");
    width.dispatchEvent(new Event("input", { bubbles: true }));
  });
  expect(Array.from(host.querySelectorAll("button")).find(item => item.textContent?.trim() === "Xuất video Vietsub")!.disabled).toBe(true);
  await act(() => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(width, "42");
    width.dispatchEvent(new Event("input", { bubbles: true }));
  });
  await act(() => Array.from(host.querySelectorAll("button")).find(item => item.textContent?.trim() === "Xuất video Vietsub")!.click());
  finished = true;
  await act(async () => { await vi.advanceTimersByTimeAsync(2000); });
  expect(host.textContent).toContain("video-phu-de.mp4");
});
it("opens Vietsub from a saved video transcript and requires saving new edits first", async () => {
  vi.stubGlobal("fetch", async (url: string, options: RequestInit) => {
    if (url === "/api/projects/p1") return Response.json(project);
    if (url.split("?")[0].endsWith("/media")) return Response.json({ items: [{ media_file_id: "m1", media_kind_code: "ORIGINAL_VIDEO", mime_type: "video/mp4", file_name: "hop.mp4", is_current: true }], total: 1 });
    if (url.split("?")[0].endsWith("/download")) return new Response(new Blob(["video"]));
    if (url.split("?")[0].endsWith("/transcripts/current")) return Response.json(initial);
    if (url === "/api/transcripts/t1" && options.method === "PUT") return Response.json({ ...initial, transcript_id: "t2", revision: 2 });
    return Response.json({ items: [], total: 0 });
  });
  const { host, router } = await mount();
  const create = () => [...host.querySelectorAll<HTMLButtonElement>("button")].find(b => b.textContent?.trim() === "Tạo Vietsub");
  expect(create()).toBeDefined();
  await editText(host, "Bản chép lời đã sửa");
  expect(create()!.disabled).toBe(true);
  await act(() => button(host, "Lưu bản ghi").click());
  expect(create()!.disabled).toBe(false);
  await act(() => create()!.click());
  expect(router.state.location.search).toBe("?tab=exports");
  expect(host.textContent).toContain("Tạo video Vietsub");
});
it("shows real source statistics, project-only activities and the members entry in the overview", async () => {
  vi.stubGlobal("fetch", async (url: string) => {
    if (url === "/api/projects/p1") return Response.json(project);
    if (url.split("?")[0].endsWith("/media")) return Response.json({ items: [{
      media_file_id: "m1", project_id: "p1", media_kind_code: "ORIGINAL_AUDIO", mime_type: "audio/wav",
      file_name: "hop.wav", file_size_bytes: 1024, duration_ms: 125000, created_at: "2026-11-02T00:00:00Z", is_current: true,
    }], total: 1 });
    if (url.split("?")[0].endsWith("/download")) return new Response(new Blob(["wav"], { type: "audio/wav" }));
    if (url.split("?")[0].endsWith("/transcripts/current")) return Response.json(initial);
    if (url.split("?")[0].endsWith("/members")) return Response.json({ items: [{ ...user, permission: "EDITOR" }], total: 1 });
    if (url.split("?")[0].endsWith("/jobs")) return Response.json({ items: [{ job_id: "j1", project_id: "p1", media_file_id: "m1", job_status_code: "SUCCEEDED", progress_percent: 100, error_message: null, created_at: "2026-11-02T00:00:00Z" }], total: 1 });
    if (url === "/api/projects/p1/activities") return Response.json({ items: [
      { audit_log_id: "a1", action_name: "Cập nhật dự án này", entity_name: "project", entity_id: "p1", occurred_at: "2026-11-02T00:00:00Z", full_name: user.full_name },
      { audit_log_id: "a2", action_name: "Hoạt động dự án khác", entity_name: "project", entity_id: "p2", occurred_at: "2026-11-02T00:00:00Z", full_name: user.full_name },
    ], total: 2 });
    return Response.json({ items: [], total: 0 });
  });
  const { host, router } = await mount();
  const overview = button(host, "Tổng quan dự án");
  expect(overview).toBeDefined();
  await act(async () => overview.click());
  expect(host.querySelector('[aria-label="Thời lượng nguồn"] .stat-value')?.textContent).toBe("00:02:05");
  expect(host.textContent).toContain("hop.wav");
  expect(host.textContent).toContain("Cập nhật dự án này");
  expect(host.textContent).not.toContain("Hoạt động dự án khác");
  const members = host.querySelector<HTMLAnchorElement>('[aria-label="Xem thành viên dự án"]');
  expect(members).not.toBeNull();
  await act(() => members!.click());
  expect(router.state.location.search).toBe("?tab=members");
});
it("preserves the transcript draft when switching to overview is declined", async () => {
  vi.stubGlobal("confirm", () => false);
  vi.stubGlobal("fetch", async (url: string) => {
    if (url === "/api/projects/p1") return Response.json(project);
    if (url.split("?")[0].endsWith("/transcripts/current")) return Response.json(initial);
    return Response.json({ items: [], total: 0 });
  });
  const { host, router } = await mount();
  await editText(host, "Bản nháp đang chỉnh sửa");
  const overview = button(host, "Tổng quan dự án");
  expect(overview).toBeDefined();
  await act(() => overview.click());
  expect(router.state.location.search).toBe("");
  expect(host.querySelector<HTMLTextAreaElement>("#segment-0")?.value).toBe("Bản nháp đang chỉnh sửa");
  vi.stubGlobal("confirm", () => true);
  await act(async () => overview.click());
  expect(router.state.location.search).toBe("?tab=overview");
  expect(host.querySelector("#segment-0")).toBeNull();
});
it("uses the returned transcript identity and revision for the next save, without leaking segment metadata into writes", async () => {
  let transcript = structuredClone(initial);
  const writes: string[] = [];
  vi.stubGlobal("fetch", async (input: string, options: RequestInit) => {
    const path = input.replace("/api", "");
    if (options.method === "PUT") {
      expect(path).toBe("/transcripts/" + transcript.transcript_id);
      const body = JSON.parse(options.body as string);
      expect(body.revision).toBe(transcript.revision);
      expect(Object.keys(body.segments[0]).sort()).toEqual([
        "end_ms",
        "segment_id",
        "segment_text",
        "speaker_id",
        "start_ms",
      ]);
      writes.push(body.segments[0].segment_text);
      transcript = {
        ...transcript,
        transcript_id: "t" + (transcript.version_no + 1),
        version_no: transcript.version_no + 1,
        revision: transcript.revision + 1,
        segments: body.segments,
      };
      return Response.json(transcript);
    }
    if (path === "/projects/p1") return Response.json(project);
    if (path.endsWith("/transcripts/current")) return Response.json(transcript);
    if (path === "/system/capabilities")
      return Response.json({
        asr: true,
        ocr: true,
        diarization: false,
        llm: false,
        asr_model: "tiny",
        max_upload_bytes: 100000,
      });
    return Response.json({ items: [], total: 0 });
  });
  const { host } = await mount();
  await editText(host, "Nội dung lần một");
  expect(button(host, "Lưu bản ghi").disabled).toBe(false);
  await act(() => button(host, "Lưu bản ghi").click());
  await editText(host, "Nội dung lần hai");
  await act(() => button(host, "Lưu bản ghi").click());
  expect(writes).toEqual(["Nội dung lần một", "Nội dung lần hai"]);
  expect(host.textContent).toContain("Phiên bản 3");
});
it("keeps viewer transcript read-only and hides source upload and processing actions", async () => {
  vi.stubGlobal("fetch", async (input: string) => {
    if (input === "/api/projects/p1")
      return Response.json({ ...project, can_edit: false });
    if (input.split("?")[0].endsWith("/transcripts/current")) return Response.json(initial);
    if (input === "/api/system/capabilities")
      return Response.json({
        asr: true,
        ocr: true,
        diarization: false,
        llm: false,
        asr_model: "tiny",
        max_upload_bytes: 100000,
      });
    return Response.json({ items: [], total: 0 });
  });
  const { host } = await mount();
  expect(host.querySelector<HTMLTextAreaElement>("#segment-0")?.readOnly).toBe(
    true,
  );
  expect(host.textContent).not.toContain("Lưu bản ghi");
  expect(host.textContent).not.toContain("Bắt đầu xử lý");
  expect(host.querySelector("input[type=file]")).toBeNull();
  await act(() => button(host, "Phụ đề & xuất tệp").click());
  expect(host.textContent).not.toContain("Tạo tệp xuất");
  expect(host.textContent).not.toContain("Gắn phụ đề vào video");
});
it("preserves source timestamps when saving edited meeting minutes", async () => {
  let written: Record<string, unknown> | null = null;
  const minutes = {
    minutes_id: "minutes1",
    project_id: "p1",
    meeting_title: "Họp ban đầu",
    meeting_date: "2026-11-02",
    summary_text: "Tóm tắt",
    version_no: 1,
    llm_model_name: "local-extractive",
    topics: [
      { topic_title: "Tiến độ", topic_summary: "Nội dung", source_start_ms: 0 },
    ],
    decisions: [{ decision_text: "Chốt lịch", source_start_ms: 1200 }],
    action_items: [
      {
        item_description: "Chuẩn bị bản nháp",
        assignee_name: "An",
        due_date: "2026-11-10",
        action_item_status_code: "OPEN",
        source_start_ms: 4500,
      },
    ],
    created_at: "2026-11-02T00:00:00Z",
  };
  vi.stubGlobal("fetch", async (input: string, options: RequestInit) => {
    if (input === "/api/projects/p1") return Response.json(project);
    if (input.split("?")[0].endsWith("/transcripts/current")) return Response.json(initial);
    if (input.split("?")[0].endsWith("/minutes/latest")) return Response.json(minutes);
    if (input === "/api/minutes/minutes1" && options.method === "PATCH") {
      written = JSON.parse(options.body as string);
      return Response.json({
        ...minutes,
        ...written,
        minutes_id: "minutes2",
        version_no: 2,
      });
    }
    if (input === "/api/system/capabilities")
      return Response.json({
        asr: true,
        ocr: true,
        diarization: false,
        llm: false,
        asr_model: "tiny",
        max_upload_bytes: 100000,
      });
    return Response.json({ items: [], total: 0 });
  });
  const { host } = await mount();
  await act(() => button(host, "Biên bản & công việc").click());
  const title = Array.from(host.querySelectorAll("label"))
    .find((label) => label.textContent?.includes("Tiêu đề cuộc họp"))!
    .querySelector("input")!;
  await act(() => {
    Object.getOwnPropertyDescriptor(
      HTMLInputElement.prototype,
      "value",
    )!.set!.call(title, "Tiêu đề đã sửa");
    title.dispatchEvent(new Event("input", { bubbles: true }));
  });
  await act(() => button(host, "Lưu biên bản").click());
  expect(written).toMatchObject({
    meeting_title: "Tiêu đề đã sửa",
    topics: [{ source_start_ms: 0 }],
    decisions: [{ source_start_ms: 1200 }],
    action_items: [{ source_start_ms: 4500 }],
  });
});
it("offers OCR document exports without subtitle formats for image projects", async () => {
  vi.stubGlobal("fetch", async (input: string) => {
    if (input === "/api/projects/p1")
      return Response.json({ ...project, media_kind: "ORIGINAL_IMAGE" });
    if (input.split("?")[0].endsWith("/media"))
      return Response.json({
        items: [
          {
            media_file_id: "m1",
            project_id: "p1",
            media_kind_code: "ORIGINAL_IMAGE",
            mime_type: "image/png",
            file_name: "anh.png",
            file_size_bytes: 3,
            duration_ms: 0,
            created_at: "2026-11-02T00:00:00Z",
            is_current: true,
          },
        ],
        total: 1,
      });
    if (input.split("?")[0].endsWith("/download"))
      return new Response(new Blob(["png"], { type: "image/png" }));
    if (input.split("?")[0].endsWith("/ocr"))
      return Response.json({
        ocr_document_id: "o1",
        project_id: "p1",
        revision: 1,
        text: "Văn bản ảnh",
        language_code: "vi",
        created_at: "2026-11-02T00:00:00Z",
      });
    if (input === "/api/system/capabilities")
      return Response.json({
        asr: true,
        ocr: true,
        diarization: false,
        llm: false,
        asr_model: "tiny",
        max_upload_bytes: 100000,
      });
    return Response.json({ items: [], total: 0 });
  });
  const { host } = await mount();
  expect(host.querySelector<HTMLTextAreaElement>("#ocr-text")?.value).toBe(
    "Văn bản ảnh",
  );
  await act(() => button(host, "Phụ đề & xuất tệp").click());
  const options = Array.from(host.querySelectorAll("option")).map(
    (option) => option.value,
  );
  expect(options).toContain("ocr");
  expect(options).toContain("PDF");
  expect(options).not.toContain("SRT");
  expect(options).not.toContain("VTT");
});

it("opens selected historical file and preserves selection across tabs",async()=>{
 const reads:string[]=[];
 vi.stubGlobal("fetch",async(url:string)=>{reads.push(url);if(url==="/api/projects/p1")return Response.json(project);if(url.split("?")[0].endsWith("/media"))return Response.json({items:["m1","m2"].map(id=>({media_file_id:id,project_id:"p1",media_kind_code:"ORIGINAL_AUDIO",mime_type:"audio/wav",file_name:id+".wav",file_size_bytes:3,duration_ms:3000,is_current:id==="m2"})),total:2});if(url.includes("/transcripts/current"))return Response.json({...initial,segments:[{...initial.segments[0],segment_text:url.includes("m1")?"File one":"File two"}]});if(url.split("?")[0].endsWith("/download"))return new Response(new Blob(["wav"]));return Response.json({items:[],total:0});});
 const {host,router}=await mount("/projects/p1?media=m1");
 expect(host.querySelector<HTMLTextAreaElement>("#segment-0")?.value).toBe("File one");
 const workingSource=host.querySelector<HTMLSelectElement>(".media-select")!;
 await act(()=>{workingSource.value="m2";workingSource.dispatchEvent(new Event("change",{bubbles:true}));});
 expect(host.querySelector<HTMLTextAreaElement>("#segment-0")?.value).toBe("File two");
 expect(new URLSearchParams(router.state.location.search).get("media")).toBe("m2");
 await act(()=>{workingSource.value="m1";workingSource.dispatchEvent(new Event("change",{bubbles:true}));});

 vi.stubGlobal("confirm",()=>false);vi.stubGlobal("alert",vi.fn());
 await editText(host,"Keep draft");
 const selector=host.querySelector<HTMLSelectElement>(".media-select")!;
 await act(()=>{selector.value="m2";selector.dispatchEvent(new Event("change",{bubbles:true}));});
 expect(new URLSearchParams(router.state.location.search).get("media")).toBe("m1");
 expect(host.querySelector<HTMLTextAreaElement>("#segment-0")?.value).toBe("Keep draft");
 vi.stubGlobal("confirm",()=>true);
 await act(()=>host.querySelector<HTMLButtonElement>("#project-tab-exports")!.click());
 expect(new URLSearchParams(router.state.location.search).get("media")).toBe("m1");
 expect(reads).toContain("/api/projects/p1/exports?media_file_id=m1");
 expect(reads).toContain("/api/projects/p1/transcripts?media_file_id=m1");
 expect(reads).toContain("/api/projects/p1/bookmarks?media_file_id=m1");
 await act(()=>host.querySelector<HTMLButtonElement>("#project-tab-overview")!.click());
 const links=[...host.querySelectorAll<HTMLAnchorElement>('.project-overview a[href^="/projects/p1?"]')];
 expect(links.length).toBeGreaterThan(0);
 expect(links.every(link=>new URLSearchParams(link.search).get("media")==="m1")).toBe(true);

});
