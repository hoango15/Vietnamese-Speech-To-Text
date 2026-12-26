// @vitest-environment happy-dom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, expect, it, vi } from "vitest";
import { MinutesEditor } from "./MinutesEditor";
import { NoticeProvider } from "../../../shared/ui/NoticeProvider";
import type { Minutes, Project } from "../../../shared/types";

(globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;
const current: Minutes = {
  minutes_id: "current", project_id: "p1", media_file_id: "source-a", version_no: 2,
  meeting_title: "Họp dự án", meeting_date: "2026-12-01", meeting_time: "09:30", participants: ["Lan", "Minh"],
  notes_text: "Ghi chú cần giữ", summary_text: "Tóm tắt cần giữ", llm_model_name: "local", created_at: "2026-12-01",
  topics: [{ topic_title: "Ngân sách", topic_summary: "Ý một\nÝ hai", source_start_ms: 12000, source_speaker: "Lan" }],
  decisions: [{ decision_text: "Duyệt chi phí", source_start_ms: 13000 }],
  action_items: [{ item_title: "Kiểm tra", item_description: "Đối chiếu ngân sách", assignee_name: "Minh", due_date: null, action_item_status_code: "OPEN", source_start_ms: 14000 }],
};
const proposal = { topics: [{ topic_title: "Kế hoạch", topic_summary: "Đề xuất cần đối chiếu", source_start_ms: 15000, source_speaker: "Minh",
  evidence: [{ text: "Lời gốc trong bản ghi", source_start_ms: 15500 }] }], used_ai: true };
let root: ReturnType<typeof createRoot> | undefined;
afterEach(async () => { if (root) await act(() => root!.unmount()); root = undefined; document.body.innerHTML = ""; vi.restoreAllMocks(); vi.unstubAllGlobals(); });
type Handler = (url: string, options: RequestInit) => Response | Promise<Response> | undefined;
async function mount(handler: Handler = () => undefined, canEdit = true) {
  const writes: { url: string; method: string; body: unknown }[] = [], busy: boolean[] = [], dirty: boolean[] = [], seeks: number[] = [];
  vi.stubGlobal("fetch", (url: string, options: RequestInit = {}) => {
    if (options.method) writes.push({ url, method: options.method, body: options.body ? JSON.parse(String(options.body)) : undefined });
    const response = handler(url, options); if (response) return Promise.resolve(response);
    return Promise.resolve(Response.json(url === "/api/system/capabilities" ? { llm: false }
      : url.endsWith("/topics/preview") || url.includes("/topics/preview?") ? proposal
      : options.method === "PATCH" ? { ...current, ...JSON.parse(String(options.body)), minutes_id: "saved", version_no: 3 }
      : url.includes("/latest") || url === "/api/minutes/current" ? current
      : { items: [{ ...current, minutes_id: "older", version_no: 1 }], total: 1 }));
  });
  const host = document.createElement("div"); document.body.append(host); root = createRoot(host);
  let options = { minutesId: "current", canEdit, deleted: false };
  const reportBusy = (value: boolean) => busy.push(value), reportDirty = (value: boolean) => dirty.push(value);
  async function render(patch: Partial<typeof options> = {}) {
    options = { ...options, ...patch };
    await act(() => root!.render(<NoticeProvider><MinutesEditor project={{ project_id: "p1", can_edit: options.canEdit, deleted_at: options.deleted ? "2026-12-01" : null } as Project}
      mediaId="source-a" minutesId={options.minutesId} seek={ms => seeks.push(ms)} reportBusy={reportBusy} reportDirty={reportDirty} /></NoticeProvider>));
  }
  await render(); return { host, writes, busy, dirty, seeks, render };
}
function button(host: Element, text: string) {
  const result = [...host.querySelectorAll<HTMLButtonElement>("button")].find(item => item.textContent?.trim() === text);
  expect(result, text).toBeDefined(); return result!;
}
async function change(input: HTMLInputElement | HTMLTextAreaElement, value: string) {
  const prototype = input instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
  await act(() => { Object.getOwnPropertyDescriptor(prototype, "value")!.set!.call(input, value); input.dispatchEvent(new Event("input", { bubbles: true })); });
}
async function preview(host: Element) { await act(() => button(host, "Tạo lại chủ đề").click()); }
async function submit(host: Element) { await act(() => host.querySelector("form")!.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }))); }
it("mounts searchable topic cards and opens their bound source timestamps", async () => {
  const { host, seeks } = await mount(); expect(host.querySelectorAll(".topic-card")).toHaveLength(1);
  expect(host.textContent).toContain("Lan");
  await act(() => host.querySelector<HTMLAnchorElement>(".topic-card .timestamp")!.click()); expect(seeks).toEqual([12000]);
  const search = host.querySelector<HTMLInputElement>('[aria-label="Tìm chủ đề"]')!;
  await change(search, "ngan sach"); expect(host.querySelectorAll(".topic-card")).toHaveLength(1);
  await change(search, "không có"); expect(host.querySelectorAll(".topic-card")).toHaveLength(0);
});
it("applies a language-specific preview to the draft and saves only supported topic fields", async () => {
  const { host, writes, dirty, seeks } = await mount();
  await change(host.querySelector<HTMLInputElement>("fieldset input")!, "Tiêu đề bản nháp");
  const language = host.querySelector<HTMLSelectElement>('[aria-label="Ngôn ngữ chủ đề"]'); expect(language).not.toBeNull();
  await act(() => { language!.value = "original"; language!.dispatchEvent(new Event("change", { bubbles: true })); });
  await preview(host); expect(writes[0]).toMatchObject({ url: "/api/minutes/current/topics/preview?language=original", method: "POST" });
  expect(writes.some(write => write.method === "PATCH")).toBe(false);
  expect(host.querySelector(".topic-preview")).not.toBeNull(); expect(host.textContent).toContain("Lời gốc trong bản ghi");
  await act(() => host.querySelector<HTMLAnchorElement>(".topic-evidence .timestamp")!.click()); expect(seeks).toEqual([15500]);
  await act(() => button(host, "Áp dụng chủ đề").click()); expect(dirty.at(-1)).toBe(true);
  await submit(host);
  const saved = writes.find(write => write.method === "PATCH"); expect(saved?.body).toMatchObject({ meeting_title: "Tiêu đề bản nháp", meeting_time: "09:30", participants: ["Lan", "Minh"], notes_text: "Ghi chú cần giữ", summary_text: "Tóm tắt cần giữ", decisions: current.decisions, action_items: current.action_items,
    topics: [{ topic_title: "Kế hoạch", topic_summary: "Đề xuất cần đối chiếu", source_start_ms: 15000 }] });
  expect((saved?.body as Minutes).topics[0]).not.toHaveProperty("evidence");
  expect((saved?.body as Minutes).topics[0]).not.toHaveProperty("source_speaker");
});
it("discards preview proposals without changing the existing draft", async () => {
  const { host, writes, dirty } = await mount();
  await preview(host); await act(() => button(host, "Giữ bản hiện tại").click());
  expect(host.querySelector(".topic-preview")).toBeNull(); expect(host.textContent).toContain("Ngân sách");
  expect(host.textContent).not.toContain("Đề xuất cần đối chiếu"); expect(dirty.at(-1)).toBe(false);
  expect(writes).toHaveLength(1);
});
it("splits, merges and deletes topics in the editable document", async () => {
  const { host, writes, dirty } = await mount();
  await act(() => button(host, "Tách sau ý đầu").click()); expect(host.querySelectorAll(".topic-card")).toHaveLength(2);
  await act(() => button(host, "Gộp với mục sau").click()); expect(host.querySelectorAll(".topic-card")).toHaveLength(1);
  await act(() => button(host, "Xong").click()); expect(dirty.at(-1)).toBe(true);
  await submit(host); expect((writes.find(write => write.method === "PATCH")?.body as Minutes).topics).toEqual([{ topic_title: "Ngân sách", topic_summary: "Ý một\nÝ hai", source_start_ms: 12000 }]);
  await act(() => host.querySelector<HTMLButtonElement>('[aria-label="Xóa chủ đề 1"]')!.click());
  expect(host.querySelectorAll(".topic-card")).toHaveLength(0); expect(dirty.at(-1)).toBe(true);
});
it("reports pending preview work and locks save, regeneration and history selection", async () => {
  let finish!: (response: Response) => void;
  const { host, busy, writes } = await mount(url => url.includes("/topics/preview") ? new Promise<Response>(resolve => { finish = resolve; }) : undefined);
  await change(host.querySelector<HTMLInputElement>("fieldset input")!, "Bản nháp cần giữ");
  await preview(host); expect(busy.at(-1)).toBe(true); expect(host.querySelector<HTMLFieldSetElement>("fieldset")!.disabled).toBe(true);
  expect(button(host, "Lưu biên bản").disabled).toBe(true); expect(button(host, "Tạo lại").disabled).toBe(true);
  await act(() => host.querySelector<HTMLButtonElement>('[aria-label="Lịch sử biên bản"]')!.click()); expect(button(host, "Mở").disabled).toBe(true);
  await submit(host); expect(writes.filter(write => write.method === "PATCH")).toHaveLength(0);
  await act(() => finish(Response.json(proposal))); expect(busy.at(-1)).toBe(false);
});
it("retains the draft after a preview error and permits retry", async () => {
  let attempts = 0;
  const { host } = await mount(url => url.includes("/topics/preview") && ++attempts === 1 ? Response.json({ detail: "Chưa tạo được chủ đề" }, { status: 503 }) : undefined);
  await change(host.querySelector<HTMLInputElement>("fieldset input")!, "Bản nháp lỗi mạng");
  await preview(host); expect(host.querySelector('[role="alert"]')?.textContent).toContain("Chưa tạo được chủ đề");
  expect(host.querySelector<HTMLInputElement>("fieldset input")!.value).toBe("Bản nháp lỗi mạng");
  await preview(host); expect(host.querySelector(".topic-preview")).not.toBeNull();
});
it("omits mutation controls for readers and deleted projects", async () => {
  const { host, render, writes } = await mount(() => undefined, false);
  expect(host.querySelector(".topic-card")).not.toBeNull(); expect(host.querySelector('[aria-label="Ngôn ngữ chủ đề"]')).toBeNull();
  await render({ canEdit: true, deleted: true });
  expect([...host.querySelectorAll("button")].some(item => /Tạo lại chủ đề|Chỉnh sửa|Thêm chủ đề/.test(item.textContent || ""))).toBe(false);
  await submit(host); expect(writes).toEqual([]);
});
it("does not apply an existing preview after edit permission is revoked", async () => {
  const { host, render, writes } = await mount(); await preview(host); await render({ canEdit: false });
  const apply = [...host.querySelectorAll<HTMLButtonElement>("button")].find(item => item.textContent?.trim() === "Áp dụng chủ đề");
  expect(!apply || apply.disabled).toBe(true); await submit(host);
  expect(writes.filter(write => write.method === "PATCH")).toHaveLength(0);
});
it("aborts a pending preview when the editor closes and ignores its late response", async () => {
  let finish!: (response: Response) => void, signal: AbortSignal | null | undefined;
  const { host } = await mount((url, options) => {
    if (!url.includes("/topics/preview")) return;
    signal = options.signal; return new Promise<Response>(resolve => { finish = resolve; });
  });
  await preview(host); await act(() => root!.render(<NoticeProvider><p>Đã rời biên bản</p></NoticeProvider>));
  await act(() => finish(Response.json(proposal))); expect(signal?.aborted).toBe(true);
  expect(host.textContent).toBe("Đã rời biên bản");
});
it("rejects an empty preview without replacing existing topics", async () => {
  const { host, dirty } = await mount(url => url.includes("/topics/preview") ? Response.json({ topics: [], used_ai: false }) : undefined);
  await preview(host); expect(host.querySelector(".topic-preview")).toBeNull(); expect(host.querySelector('[role="alert"]')).not.toBeNull();
  expect(host.textContent).toContain("Ngân sách"); expect(dirty.at(-1)).toBe(false);
});
it("clears an unapplied preview when another minutes version opens", async () => {
  const { host, render } = await mount(url => url === "/api/minutes/older" ? Response.json({ ...current, minutes_id: "older", topics: [{ topic_title: "Chủ đề phiên bản cũ", topic_summary: "Nội dung cũ" }] }) : undefined);
  await preview(host); await render({ minutesId: "older" });
  expect(host.querySelector(".topic-preview")).toBeNull(); expect(host.textContent).toContain("Chủ đề phiên bản cũ");
  expect(host.textContent).not.toContain("Đề xuất cần đối chiếu");
});

it.each(["PATCH", "POST"])("aborts pending document %s requests after leaving the editor", async method => {
  let finish!: (response: Response) => void, signal: AbortSignal | null | undefined;
  const { host } = await mount((url, options) => {
    if (method === "PATCH" ? options.method !== "PATCH" : !url.includes("/minutes/generate")) return;
    signal = options.signal; return new Promise<Response>(resolve => { finish = resolve; });
  });
  await change(host.querySelector<HTMLInputElement>("fieldset input")!, "Bản nháp đang xử lý");
  vi.stubGlobal("confirm", () => true);
  if (method === "PATCH") await submit(host); else await act(() => button(host, "Tạo lại").click());
  expect(finish).toBeTypeOf("function");
  await act(() => root!.render(<NoticeProvider><p>Đã rời trang</p></NoticeProvider>));
  await act(() => finish(Response.json({ ...current, minutes_id: "late" })));
  expect(signal?.aborted).toBe(true); expect(host.textContent).toBe("Đã rời trang");
});
it("rejects malformed preview evidence without losing the existing document", async () => {
  const { host, dirty } = await mount(url => url.includes("/topics/preview") ? Response.json({ ...proposal,
    topics: [{ ...proposal.topics[0], evidence: [{ text: null, source_start_ms: 1000 }] }] }) : undefined);
  await preview(host); expect(host.querySelector(".topic-preview")).toBeNull();
  expect(host.querySelector('[role="alert"]')).not.toBeNull(); expect(host.textContent).toContain("Ngân sách");
  expect(dirty.at(-1)).toBe(false);
});

it("keeps native reader search and expand controls enabled outside disabled editing fields", async () => {
  const { host } = await mount(() => undefined, false);
  const search = host.querySelector<HTMLInputElement>('[aria-label="Tìm chủ đề"]')!;
  expect(search.closest<HTMLFieldSetElement>('fieldset')?.disabled ?? false).toBe(false);
  const expand = button(host, "Mở tất cả"); expect(expand.closest<HTMLFieldSetElement>('fieldset')?.disabled ?? false).toBe(false);
  await change(search, "ngan sach"); expect(host.querySelectorAll('.topic-card')).toHaveLength(1);
  await change(search, "không tồn tại"); expect(host.querySelectorAll('.topic-card')).toHaveLength(0);
  await change(search, ""); await act(() => expand.click());
  expect(button(host, "Thu gọn")).toBeDefined();
  expect(host.querySelector<HTMLFieldSetElement>('fieldset')?.disabled).toBe(true);
});
