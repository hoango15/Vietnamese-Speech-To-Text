// @vitest-environment happy-dom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, expect, it, vi } from "vitest";
import type { Project } from "../../../shared/types";
import { NoticeProvider } from "../../../shared/ui/NoticeProvider";
import { VoiceProfilesPanel } from "./VoiceProfilesPanel";

(globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;

const profileUrl = "/api/projects/p1/voice-profiles";
const media = [
  { media_file_id: "audio", media_kind_code: "ORIGINAL_AUDIO", file_name: "meeting.wav", duration_ms: 60000 },
  { media_file_id: "video", media_kind_code: "ORIGINAL_VIDEO", file_name: "meeting.mp4", duration_ms: 60000 },
  { media_file_id: "image", media_kind_code: "ORIGINAL_IMAGE", file_name: "notes.png" },
];
const profile = { voice_profile_id: "v1", display_name: "Lan", status: "PENDING", enabled: true, error_message: null };
let root: ReturnType<typeof createRoot> | undefined;

afterEach(async () => {
  if (root) await act(() => root?.unmount());
  root = undefined;
  document.body.innerHTML = "";
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

async function mount(canEdit = true, listProfiles = () => [profile], deleted = false) {
  const writes: { url: string; method: string; body: unknown }[] = [];
  vi.stubGlobal("fetch", async (url: string, init: RequestInit = {}) => {
    if (init.method) {
      writes.push({ url, method: init.method, body: init.body ? JSON.parse(init.body as string) : undefined });
      return Response.json(profile, { status: 201 });
    }
    if (url === profileUrl) {
      const items = listProfiles();
      return Response.json({ items, total: items.length });
    }
    if (url === "/api/projects/p1/media") return Response.json({ items: media, total: media.length });
    return Response.json({ detail: "Unexpected test request" }, { status: 404 });
  });
  const host = document.createElement("div");
  document.body.append(host);
  const view = createRoot(host);
  root = view;
  const project = { project_id: "p1", can_edit: canEdit, deleted_at: deleted ? "2026-12-01" : null } as Project;
  await act(async () => view.render(<NoticeProvider><VoiceProfilesPanel project={project} mediaId="audio" /></NoticeProvider>));
  return { host, writes, view };
}

function setSample(host: HTMLElement, end: string) {
  const form = host.querySelector<HTMLFormElement>('select[name="media"]')!.form!;
  // Happy DOM uses floating-point remainder for step validation and rejects valid millisecond values.
  form.noValidate = true;
  const mediaField = form.elements.namedItem("media") as HTMLSelectElement;
  mediaField.value = "video";
  (form.elements.namedItem("display_name") as HTMLInputElement).value = "Lan";
  (form.elements.namedItem("start") as HTMLInputElement).value = "1.234";
  (form.elements.namedItem("end") as HTMLInputElement).value = end;
  return form;
}

it("registers the chosen source and fractional bounds in milliseconds", async () => {
  const { host, writes } = await mount(true, () => []);
  const form = setSample(host, "6.234");
  expect(form.querySelector('option[value="image"]')).toBeNull();
  await act(async () => form.requestSubmit());
  expect(writes).toEqual([{
    url: profileUrl,
    method: "POST",
    body: { display_name: "Lan", media_file_id: "video", start_ms: 1234, end_ms: 6234 },
  }]);
});

it("shows voice profiles to viewers with read-only controls", async () => {
  const { host, writes } = await mount(false, () => [{ ...profile, status: "READY" }]);
  const name = host.querySelector<HTMLInputElement>('input[name="display_name"]')!;
  expect(name.value).toBe("Lan");
  expect(name.disabled).toBe(true);
  expect(host.querySelector('select[name="media"]')).toBeNull();
  expect(host.querySelector("button")).toBeNull();
  expect(writes).toEqual([]);
});

it.each(["6.233", "31.235"])("rejects a sample ending at %s seconds outside the allowed duration", async end => {
  const { host, writes } = await mount(true, () => []);
  const form = setSample(host, end);
  await act(async () => form.requestSubmit());
  expect(host.querySelector('[role="alert"]')?.textContent).toBe("Ch\u1ecdn \u0111o\u1ea1n m\u1eabu d\u00e0i 5\u201330 gi\u00e2y.");
  expect(writes).toEqual([]);
});

it("refreshes a pending sample and stops polling when it is ready", async () => {
  vi.useFakeTimers();
  let reads = 0;
  const { host } = await mount(true, () => [{ ...profile, status: ++reads === 1 ? "PENDING" : "READY" }]);
  expect(host.querySelector('[role="status"]')?.textContent).toBe("\u0110ang x\u1eed l\u00fd");
  await act(() => vi.advanceTimersByTimeAsync(2500));
  expect(host.querySelector('[role="status"]')?.textContent).toBe("S\u1eb5n s\u00e0ng");
  await act(() => vi.advanceTimersByTimeAsync(5000));
  expect(reads).toBe(2);
});

it.each([
  { start: "-1", end: "9" },
  { start: "55", end: "65" },
  { start: "", end: "10" },
])("rejects sample bounds outside the source or missing a start: %j", async ({ start, end }) => {
  const { host, writes } = await mount(true, () => []);
  const form = setSample(host, end);
  (form.elements.namedItem("start") as HTMLInputElement).value = start;
  await act(() => form.requestSubmit());
  expect(writes).toEqual([]); expect(host.querySelector('[role="alert"]')).not.toBeNull();
});
it("rejects a whitespace-only speaker name even when browser validation is bypassed", async () => {
  const { host, writes } = await mount(true, () => []);
  const form = setSample(host, "6.234");
  (form.elements.namedItem("display_name") as HTMLInputElement).value = "   ";
  await act(() => form.requestSubmit()); expect(writes).toEqual([]);
  expect(host.querySelector('[role="alert"]')).not.toBeNull();
});
it("keeps deleted projects read-only even if the response still advertises edit permission", async () => {
  const { host, writes } = await mount(true, () => [{ ...profile, status: "READY" }], true);
  expect(host.querySelector('select[name="media"]')).toBeNull();
  expect(host.querySelector<HTMLInputElement>('input[name="display_name"]')?.disabled).toBe(true);
  expect(writes).toEqual([]);
});
it("does not submit a disabled rename form for a viewer", async () => {
  const { host, writes } = await mount(false, () => [{ ...profile, status: "READY" }]);
  const form = host.querySelector<HTMLFormElement>('form.inline-form')!; form.noValidate = true;
  await act(() => form.requestSubmit()); expect(writes).toEqual([]);
});
it("does not enable enrollment until source loading succeeds", async () => {
  const { host, writes } = await mount(true, () => []);
  let fail = true;
  vi.stubGlobal("fetch", async (url: string) => url.endsWith("/media") && fail
    ? Response.json({ detail: "Không tải được tệp mẫu" }, { status: 503 })
    : url.endsWith("/media") ? Response.json({ items: media, total: media.length }) : Response.json({ items: [], total: 0 }));
  // Mount a new project-scoped panel so source loading is exercised again.
  await act(() => root!.render(<NoticeProvider><VoiceProfilesPanel key="retry" project={{ project_id: "p1", can_edit: true, deleted_at: null } as Project} mediaId="audio" /></NoticeProvider>));
  expect(host.textContent).toContain("Không tải được tệp mẫu");
  const register = [...host.querySelectorAll<HTMLButtonElement>('button')].find(button => button.textContent === "Đăng ký mẫu giọng")!;
  expect(register.disabled).toBe(true);
  fail = false; await act(() => [...host.querySelectorAll<HTMLButtonElement>('button')].find(button => button.textContent?.trim() === "Thử lại")!.click());
  expect(register.disabled).toBe(false); expect(writes).toEqual([]);
});
it("does not overlap slow pending-profile refreshes", async () => {
  vi.useFakeTimers();
  await mount(); let reads = 0; let finish!: () => void;
  vi.stubGlobal("fetch", (_url: string) => {
    reads++;
    return new Promise<Response>(resolve => { finish = () => resolve(Response.json({ items: [{ ...profile, status: "READY" }], total: 1 })); });
  });
  for (let tick = 0; tick < 3; tick++) await act(() => vi.advanceTimersByTimeAsync(2500));
  const pendingReads = reads;
  await act(() => finish()); expect(pendingReads).toBe(1);
  expect(document.body.textContent).toContain("Sẵn sàng");
});
it("retains profile rows through a temporary poll error and recovers on the next tick", async () => {
  vi.useFakeTimers(); const { host } = await mount(); let fails = true;
  vi.stubGlobal("fetch", async () => fails ? Response.json({ detail: "Lỗi cập nhật mẫu" }, { status: 503 })
    : Response.json({ items: [{ ...profile, display_name: "Lan mới", status: "READY" }], total: 1 }));
  await act(() => vi.advanceTimersByTimeAsync(2500));
  expect(host.querySelector<HTMLInputElement>('[aria-label="Tên hồ sơ Lan"]')).not.toBeNull();
  expect(host.querySelector('[role="alert"]')?.textContent).toContain("Lỗi cập nhật mẫu");
  fails = false; await act(() => vi.advanceTimersByTimeAsync(2500));
  expect(host.querySelector<HTMLInputElement>('[aria-label="Tên hồ sơ Lan mới"]')).not.toBeNull();
  expect(host.querySelector('[role="alert"]')).toBeNull();
});
it("keeps a failed enrollment draft so it can be corrected and retried", async () => {
  const { host } = await mount(true, () => []); const form = setSample(host, "6.234");
  vi.stubGlobal("fetch", async () => Response.json({ detail: "Worker chưa sẵn sàng" }, { status: 503 }));
  await act(() => form.requestSubmit());
  expect((form.elements.namedItem("display_name") as HTMLInputElement).value).toBe("Lan");
  expect((form.elements.namedItem("start") as HTMLInputElement).value).toBe("1.234");
  expect(host.querySelector('[role="alert"]')?.textContent).toContain("Worker chưa sẵn sàng");
});
it("aborts pending enrollment and ignores a late success after closing the library", async () => {
  const { host, view } = await mount(true, () => []); const form = setSample(host, "6.234");
  let finish!: () => void; let signal: AbortSignal | null | undefined;
  vi.stubGlobal("fetch", (_url: string, options: RequestInit = {}) => {
    signal = options.signal; return new Promise<Response>(resolve => { finish = () => resolve(Response.json(profile)); });
  });
  await act(() => form.requestSubmit()); expect(finish).toBeTypeOf("function");
  await act(() => view.render(<NoticeProvider><p>Đã đóng thư viện</p></NoticeProvider>));
  await act(() => finish());
  expect(signal?.aborted).toBe(true); expect(host.querySelector('[role="status"]')).toBeNull();
  expect(host.textContent).toBe("Đã đóng thư viện");
});
