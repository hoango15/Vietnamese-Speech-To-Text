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
  { media_file_id: "audio", media_kind_code: "ORIGINAL_AUDIO", file_name: "meeting.wav" },
  { media_file_id: "video", media_kind_code: "ORIGINAL_VIDEO", file_name: "meeting.mp4" },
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

async function mount(canEdit = true, listProfiles = () => [profile]) {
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
  const project = { project_id: "p1", can_edit: canEdit } as Project;
  await act(async () => view.render(<NoticeProvider><VoiceProfilesPanel project={project} mediaId="audio" /></NoticeProvider>));
  return { host, writes };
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
