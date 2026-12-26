// @vitest-environment happy-dom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, expect, it, vi } from "vitest";
import { SpeakersDialog } from "./SpeakersDialog";
import { NoticeProvider } from "../../../shared/ui/NoticeProvider";
import type { Project } from "../../../shared/types";

(globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;
let root: ReturnType<typeof createRoot> | undefined;
afterEach(async () => {
  if (root) await act(() => root!.unmount());
  root = undefined; document.body.innerHTML = ""; vi.unstubAllGlobals();
});
async function mount(canEdit = true) {
  const reads: string[] = [], writes: { url: string; method: string; body: unknown }[] = [];
  vi.stubGlobal("fetch", async (url: string, options: RequestInit = {}) => {
    if (options.method) {
      writes.push({ url, method: options.method, body: options.body ? JSON.parse(String(options.body)) : undefined });
      return Response.json({});
    }
    reads.push(url);
    if (url.includes("/voice-profiles")) return Response.json({ items: [{ voice_profile_id: "v1", project_id: "p1", media_file_id: "m1", display_name: "Lan", status: "FAILED", enabled: true, can_retry: true, error_message: "Mẫu cần xử lý lại" }], total: 1 });
    if (url.endsWith("/media")) return Response.json({ items: [{ media_file_id: "m1", project_id: "p1", media_kind_code: "ORIGINAL_AUDIO", file_name: "sample.wav", duration_ms: 60000 }], total: 1 });
    return Response.json({ items: [{ speaker_id: "s1", speaker_label: "SPEAKER_1", display_name: "Lan", color_hex: "#123456", media_file_id: "m1", name_source: "profile" }], total: 1 });
  });
  const host = document.createElement("div"); document.body.append(host); root = createRoot(host);
  await act(() => root!.render(<NoticeProvider><SpeakersDialog project={{ project_id: "p1", can_edit: canEdit, deleted_at: null } as Project} mediaId="m1" onClose={() => {}} onChange={() => {}} onReassign={() => {}} /></NoticeProvider>));
  return { host, reads, writes };
}
it("opens the project voice sample library with the selected source from the speaker dialog", async () => {
  const { host, reads } = await mount();
  expect(host.textContent).toContain("Hồ sơ giọng của dự án");
  expect(host.textContent).toContain("Nhận diện từ mẫu giọng");
  expect(host.querySelector<HTMLSelectElement>('select[name="media"]')?.value).toBe("m1");
  expect(reads).toContain("/api/projects/p1/voice-profiles");
  expect(reads).toContain("/api/projects/p1/speakers?media_file_id=m1");
});
it("allows editors to rename, disable and retry project voice profiles", async () => {
  const { host, writes } = await mount();
  const name = host.querySelector<HTMLInputElement>('[aria-label="Tên hồ sơ Lan"]'); expect(name).not.toBeNull();
  name!.value = "Lan Anh"; await act(() => name!.form!.requestSubmit());
  await act(() => [...host.querySelectorAll<HTMLButtonElement>("button")].find(button => button.textContent === "Tắt hồ sơ")!.click());
  await act(() => [...host.querySelectorAll<HTMLButtonElement>("button")].find(button => button.textContent === "Thử lại mẫu giọng")!.click());
  expect(writes).toEqual([
    { url: "/api/projects/p1/voice-profiles/v1", method: "PATCH", body: { display_name: "Lan Anh" } },
    { url: "/api/projects/p1/voice-profiles/v1", method: "PATCH", body: { enabled: false } },
    { url: "/api/projects/p1/voice-profiles/v1/retry", method: "POST", body: undefined },
  ]);
});
it("keeps the voice sample library readable for viewers without enrollment or mutation controls", async () => {
  const { host, writes } = await mount(false);
  expect(host.textContent).toContain("Hồ sơ giọng của dự án");
  expect(host.querySelector<HTMLInputElement>('[aria-label="Tên hồ sơ Lan"]')?.disabled).toBe(true);
  expect(host.querySelector('select[name="media"]')).toBeNull();
  expect([...host.querySelectorAll("button")].some(button => /Tắt hồ sơ|Thử lại mẫu giọng|Lưu tên/.test(button.textContent || ""))).toBe(false);
  expect(writes).toEqual([]);
});
