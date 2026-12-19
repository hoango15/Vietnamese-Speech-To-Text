// @vitest-environment happy-dom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, expect, it, vi } from "vitest";
import App from "../../app/App";
import { api } from "../../shared/api/client";
import type { Minutes, Session } from "../../shared/types";

(globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;
const project = {
  project_id: "p1", project_title: "Cuộc họp", project_description: "Nguồn cuộc họp", language_code: "vi",
  project_scope: "PERSONAL", project_type: "AUDIO", project_status_code: "DRAFT", owner_user_id: "owner", owner_name: "Chủ dự án",
  created_at: "2026-11-12T00:00:00Z", updated_at: "2026-11-12T00:00:00Z", deleted_at: null, can_manage: true, can_edit: true, member_count: 1,
};
const media = { media_file_id: "m1", project_id: "p1", media_kind_code: "ORIGINAL_AUDIO", mime_type: "audio/wav", file_name: "first.wav", file_size_bytes: 2048, duration_ms: 65000, created_at: project.created_at, is_current: true };
const second = { ...media, media_file_id: "m2", file_name: "second.wav", is_current: false };
const minutes: Minutes = { minutes_id: "old", project_id: "p1", media_file_id: "m2", meeting_title: "Phiên bản đã chọn", meeting_date: null, summary_text: "Tóm tắt cũ", version_no: 1, llm_model_name: "", topics: [{ topic_title: "Kế hoạch", topic_summary: "Thảo luận", source_start_ms: 12000 }], decisions: [], action_items: [], created_at: project.created_at };
const session: Session = { access_token: "token", user: { user_id: "owner", email: "owner@example.test", full_name: "Chủ dự án", user_role_code: "MANAGER", is_active: true, created_at: project.created_at } };
let root: ReturnType<typeof createRoot> | undefined;
let host: HTMLDivElement;
type Handler = (url: string, options: RequestInit) => Response | Promise<Response> | undefined;
async function mount(handler: Handler = () => undefined, path = "/projects/p1?tab=minutes&media=m2&minutes=old") {
  api.setSession(null);
  window.history.replaceState(null, "", path);
  vi.stubGlobal("fetch", (url: string, options: RequestInit = {}) => Promise.resolve(
    url === "/api/auth/refresh" ? Response.json(session)
      : handler(url, options) ?? (url === "/api/projects/p1" ? Response.json(project)
        : url === "/api/projects/p1/media" ? Response.json({ items: [media, second], total: 2 })
          : url.endsWith("/playback") ? Response.json({ url: url.replace(/\/playback$/, "/stream"), expires_in: 300 })
            : url === "/api/minutes/old" || url.includes("/minutes/latest") ? Response.json(minutes)
              : url === "/api/system/capabilities" ? Response.json({ asr: true, ocr: false, diarization: false, llm: false, asr_model: "base", max_upload_bytes: 100000 })
                : Response.json({ items: [], total: 0 }))));
  host = document.createElement("div"); document.body.append(host);
  root = createRoot(host);
  await act(async () => root!.render(<App />));
}
function button(label: string) {
  return [...host.querySelectorAll<HTMLButtonElement>("button")].find(item => item.textContent?.trim() === label)!;
}
function title() { return host.querySelector<HTMLInputElement>(".minutes-form input"); }
async function editTitle(value = "Bản nháp chưa lưu") {
  expect(title()).not.toBeNull();
  await act(() => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(title(), value);
    title()!.dispatchEvent(new Event("input", { bubbles: true }));
  });
}
afterEach(async () => {
  if (root) await act(() => root!.unmount());
  root = undefined; api.setSession(null); vi.unstubAllGlobals(); document.body.innerHTML = ""; localStorage.clear(); vi.useRealTimers();
});

it("opens an explicit minutes version for the selected source and seeks its audio", async () => {
  const requests: string[] = [];
  await mount(url => { requests.push(url); return undefined; });
  expect(title()?.value).toBe(minutes.meeting_title);
  expect(button("Biên bản").getAttribute("aria-pressed")).toBe("true");
  expect(host.querySelector<HTMLSelectElement>('[aria-label="Chọn tệp xem trước"]')?.value).toBe("m2");
  expect(requests).toContain("/api/minutes/old");
  expect(requests.some(url => url.includes("/minutes/latest"))).toBe(false);
  const audio = host.querySelector<HTMLAudioElement>("audio")!;
  await act(() => audio.dispatchEvent(new Event("loadedmetadata")));
  const timestamp = host.querySelector<HTMLAnchorElement>(".minutes-form .timestamp")!;
  expect(timestamp.textContent).toContain("00:00:12");
  await act(() => timestamp.click());
  expect(audio.currentTime).toBe(12);
});

it.each([true, false])("disables the minutes tab and explains missing audio for image=%s", async image => {
  const requests: string[] = [];
  await mount(url => {
    requests.push(url);
    if (url.endsWith("/media")) return Response.json({ items: image ? [{ ...media, mime_type: "image/png", media_kind_code: "ORIGINAL_IMAGE" }] : [], total: image ? 1 : 0 });
    if (url.endsWith("/download")) return new Response(new Blob(["image"], { type: "image/png" }));
    if (url.includes("/ocr?")) return Response.json({ detail: "Chưa có OCR" }, { status: 404 });
  }, "/projects/p1?tab=minutes");
  expect(button("Biên bản")).toBeDefined();
  expect(button("Biên bản").disabled).toBe(true);
  expect(host.querySelector(".minutes-form")).toBeNull();
  expect(host.textContent).toContain("Chọn tệp âm thanh hoặc video");
  expect(requests.some(url => url.includes("/minutes"))).toBe(false);
});

it("preserves a dirty draft when tab and back navigation are cancelled and locks source settings", async () => {
  await mount();
  await editTitle();
  expect(host.querySelector<HTMLSelectElement>('[aria-label="Chọn tệp xem trước"]')?.disabled).toBe(true);
  expect(host.querySelector<HTMLButtonElement>('[aria-label="Xóa tệp nguồn"]')?.disabled).toBe(true);
  expect(button("Cài đặt dự án").disabled).toBe(true);
  const confirm = vi.fn(() => false); vi.stubGlobal("confirm", confirm);
  await act(() => button("Tệp nguồn").click());
  expect(confirm).toHaveBeenCalledTimes(1);
  expect(window.location.search).toContain("tab=minutes");
  await act(() => host.querySelector<HTMLAnchorElement>(".back-link")!.click());
  expect(confirm).toHaveBeenCalledTimes(2);
  expect(window.location.pathname).toBe("/projects/p1");
  expect(title()?.value).toBe("Bản nháp chưa lưu");
});

it.each(["save", "generate"])("locks navigation while %s is pending and selects the returned version after completion", async operation => {
  let finish!: (response: Response) => void;
  const next = { ...minutes, minutes_id: "new", version_no: 2, meeting_title: "Biên bản mới" };
  const writes: { url: string; body: unknown }[] = [];
  await mount((url, options) => {
    if (url.includes("/minutes") && (options.method === "PATCH" || options.method === "POST")) {
      writes.push({ url, body: options.body ? JSON.parse(String(options.body)) : undefined });
      return new Promise<Response>(resolve => { finish = resolve; });
    }
    if (url === "/api/minutes/new") return Response.json(next);
  });
  if (operation === "save") await editTitle();
  const confirm = vi.fn(() => true); vi.stubGlobal("confirm", confirm);
  await act(() => button(operation === "save" ? "Lưu biên bản" : "Tạo lại").click());
  try {
    expect(writes).toHaveLength(1);
    expect(writes[0].url).toBe(operation === "save" ? "/api/minutes/old" : "/api/projects/p1/minutes/generate?media_file_id=m2");
    expect(button("Tệp nguồn").disabled).toBe(true);
    expect(button("Lịch sử xử lý").disabled).toBe(true);
    expect(button("Cài đặt dự án").disabled).toBe(true);
    await act(() => host.querySelector<HTMLAnchorElement>(".back-link")!.click());
    expect(window.location.pathname).toBe("/projects/p1");
    expect(new URLSearchParams(window.location.search).get("minutes")).toBe("old");
    expect(confirm).not.toHaveBeenCalled();
  } finally {
    if (finish) await act(async () => finish(Response.json(next)));
  }
  expect(new URLSearchParams(window.location.search).get("minutes")).toBe("new");
  expect(new URLSearchParams(window.location.search).get("media")).toBe("m2");
  expect(title()?.value).toBe(next.meeting_title);
  expect(button("Tệp nguồn").disabled).toBe(false);
  expect(confirm).not.toHaveBeenCalled();
});

it("keeps a dirty minutes draft and its source when processing completion refreshes the project", async () => {
  vi.useFakeTimers();
  let completed = false, reads = 0;
  const job = { job_id: "j1", project_id: "p1", media_file_id: "m2", job_status_code: "RUNNING", progress_percent: 50, error_message: null, created_at: project.created_at, started_at: project.created_at };
  await mount(url => {
    if (url.endsWith("/media")) return Response.json({ items: [{ ...media, is_current: completed }, { ...second, is_current: !completed }], total: 2 });
    if (url === "/api/jobs/j1") { completed = true; return Response.json({ ...job, job_status_code: "SUCCEEDED", progress_percent: 100, finished_at: "2026-11-12T00:01:00Z" }); }
    if (url.includes("/jobs?status=RUNNING") && !completed) return Response.json({ items: [job], total: 1 });
    if (url.includes("/minutes/latest")) { reads++; return Response.json({ ...minutes, meeting_title: completed ? "Biên bản xử lý mới" : minutes.meeting_title }); }
  }, "/projects/p1?tab=minutes&media=m2");
  await editTitle();
  await act(async () => { await vi.advanceTimersByTimeAsync(2000); });
  expect(completed).toBe(true);
  expect(title()?.value).toBe("Bản nháp chưa lưu");
  expect(host.querySelector<HTMLSelectElement>('[aria-label="Chọn tệp xem trước"]')?.value).toBe("m2");
  expect(reads).toBe(1);
});

it("clears the selected minutes version when switching sources and opens that source's latest minutes", async () => {
  const requests: string[] = [];
  const firstMinutes = { ...minutes, minutes_id: "first-latest", media_file_id: "m1", meeting_title: "Biên bản nguồn thứ nhất" };
  await mount(url => {
    requests.push(url);
    if (url === "/api/projects/p1/minutes/latest?media_file_id=m1") return Response.json(firstMinutes);
  });
  expect(title()?.value).toBe(minutes.meeting_title);
  const select = host.querySelector<HTMLSelectElement>('[aria-label="Chọn tệp xem trước"]')!;
  await act(() => { select.value = "m1"; select.dispatchEvent(new Event("change", { bubbles: true })); });
  expect(new URLSearchParams(window.location.search).get("media")).toBe("m1");
  expect(new URLSearchParams(window.location.search).get("minutes")).toBeNull();
  expect(requests).toContain("/api/projects/p1/minutes/latest?media_file_id=m1");
  expect(title()?.value).toBe(firstMinutes.meeting_title);
  expect(host.textContent).not.toContain("Biên bản không thuộc dự án hoặc tệp nguồn đã chọn.");
});

it.each(["save", "generate"])("preserves the editor when processing completes during pending minutes %s", async operation => {
  vi.useFakeTimers();
  let completed = false, reads = 0;
  let finish!: (response: Response) => void;
  const next = { ...minutes, minutes_id: "new", version_no: 2, meeting_title: "Biên bản đã hoàn thành" };
  const job = { job_id: "j1", project_id: "p1", media_file_id: "m2", job_status_code: "RUNNING", progress_percent: 50, error_message: null, created_at: project.created_at, started_at: project.created_at };
  await mount((url, options) => {
    if (url.includes("/minutes") && (options.method === "PATCH" || options.method === "POST")) return new Promise<Response>(resolve => { finish = resolve; });
    if (url === "/api/minutes/old") { reads++; return Response.json(minutes); }
    if (url === "/api/minutes/new") return Response.json(next);
    if (url.endsWith("/media")) return Response.json({ items: [{ ...media, is_current: completed }, { ...second, is_current: !completed }], total: 2 });
    if (url === "/api/jobs/j1") { completed = true; return Response.json({ ...job, job_status_code: "SUCCEEDED", progress_percent: 100, finished_at: "2026-11-12T00:01:00Z" }); }
    if (url.includes("/jobs?status=RUNNING") && !completed) return Response.json({ items: [job], total: 1 });
  });
  if (operation === "save") await editTitle();
  const originalInput = title();
  const confirm = vi.fn(() => true); vi.stubGlobal("confirm", confirm);
  await act(() => button(operation === "save" ? "Lưu biên bản" : "Tạo lại").click());
  try {
    await act(async () => { await vi.advanceTimersByTimeAsync(2000); });
    expect(completed).toBe(true);
    expect(title()).toBe(originalInput);
    expect(reads).toBe(1);
    expect(button("Tệp nguồn").disabled).toBe(true);
    expect(new URLSearchParams(window.location.search).get("minutes")).toBe("old");
  } finally {
    if (finish) await act(async () => finish(Response.json(next)));
  }
  expect(new URLSearchParams(window.location.search).get("minutes")).toBe("new");
  expect(title()?.value).toBe(next.meeting_title);
  expect(button("Tệp nguồn").disabled).toBe(false);
  expect(confirm).not.toHaveBeenCalled();
});

it.each(["project", "media"])("preserves a dirty minutes draft through failed background %s refresh and retry", async resource => {
  vi.useFakeTimers();
  let completed = false, failed = true;
  const message = resource === "project" ? "Không tải được dự án" : "Không tải được nguồn";
  const job = { job_id: "j1", project_id: "p1", media_file_id: "m2", job_status_code: "RUNNING", progress_percent: 50, error_message: null, created_at: project.created_at, started_at: project.created_at };
  await mount(url => {
    const refreshPath = resource === "project" ? "/api/projects/p1" : "/api/projects/p1/media";
    if (url === refreshPath && completed && failed) return Response.json({ detail: message }, { status: 503 });
    if (url === "/api/jobs/j1") { completed = true; return Response.json({ ...job, job_status_code: "SUCCEEDED", progress_percent: 100, finished_at: "2026-11-12T00:01:00Z" }); }
    if (url.includes("/jobs?status=RUNNING") && !completed) return Response.json({ items: [job], total: 1 });
  });
  await editTitle();
  const originalInput = title();
  await act(async () => { await vi.advanceTimersByTimeAsync(2000); });
  expect(completed).toBe(true);
  expect(title()).toBe(originalInput);
  expect(title()?.value).toBe("Bản nháp chưa lưu");
  expect(host.textContent).toContain(message);
  expect(host.querySelector<HTMLFieldSetElement>(".minutes-form fieldset")?.disabled).toBe(true);
  expect(!button("Lưu biên bản") || button("Lưu biên bản").disabled).toBe(true);
  failed = false;
  await act(() => button("Thử lại").click());
  expect(title()).toBe(originalInput);
  expect(title()?.value).toBe("Bản nháp chưa lưu");
  expect(host.textContent).not.toContain(message);
  expect(host.querySelector<HTMLFieldSetElement>(".minutes-form fieldset")?.disabled).toBe(false);
  expect(button("Lưu biên bản").disabled).toBe(false);
  expect(new URLSearchParams(window.location.search).get("media")).toBe("m2");
});
