// @vitest-environment happy-dom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, expect, it, vi } from "vitest";
import { JobResults } from "./JobResults";
import { NoticeProvider } from "../../../shared/ui/NoticeProvider";
import type { Job } from "../../../shared/types";

(globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;
let root: ReturnType<typeof createRoot>;
afterEach(async () => { if (root) await act(() => root.unmount()); document.body.innerHTML = ""; vi.restoreAllMocks(); vi.unstubAllGlobals(); });

it("shows complete historical minutes and downloads the exact source and export", async () => {
  const requests: string[] = [];
  const downloads: string[] = [];
  vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(function (this: HTMLAnchorElement) { downloads.push(this.download); });
  vi.stubGlobal("fetch", async (url: string) => {
    requests.push(url);
    if (url.endsWith("/download")) return new Response("result bytes");
    return Response.json({
      media: { media_file_id: "source-old", file_name: "cuoc-hop-cu.wav" },
      transcript: { transcript_id: "t2", version_no: 2,
        speakers: [{ speaker_id: "s1", display_name: "Chủ trì", speaker_label: "SPEAKER_01" },
          { speaker_id: "s2", display_name: "", speaker_label: "SPEAKER_02" }],
        segments: [{ start_ms: 0, end_ms: 1000, segment_text: "Bản ghi mới.", speaker_id: "s1" },
          { start_ms: 1000, end_ms: 2000, segment_text: "Ý kiến tiếp theo.", speaker_id: "s2" },
          { start_ms: 2000, end_ms: 3000, segment_text: "Đoạn chưa gán người nói.", speaker_id: null }] },
      minutes: { minutes_id: "m1", version_no: 3, transcript_id: "t1", transcript_version_no: 1, meeting_title: "Cuộc họp cũ",
        meeting_date: "2026-11-20", meeting_time: "09:30", participants: ["Lan", "Minh"], notes_text: "Cần xác nhận kinh phí",
        summary_text: "Tóm tắt cũ", topics: [{ topic_title: "Tiến độ", topic_summary: "Đánh giá tiến độ tuần" }],
        decisions: [{ decision_text: "Thống nhất kiểm tra" }], action_items: [
          { item_title: "Bản thử", item_description: "Thử nghiệm hệ thống", assignee_name: null, due_date: null, action_item_status_code: "DONE" },
          { item_title: null, item_description: "Xác nhận đầu việc", assignee_name: null, due_date: null, action_item_status_code: null }] },
      exports: [{ export_file_id: "export-old", export_kind_code: "SRT", file_name: "phu-de-cu.srt" }], ocr: null,
    });
  });
  const host = document.createElement("div"); document.body.append(host); root = createRoot(host);
  await act(async () => root.render(<NoticeProvider><JobResults job={{ job_id: "job-old" } as Job} onClose={() => {}} /></NoticeProvider>));
  expect(requests[0]).toBe("/api/jobs/job-old/results");
  const segment = (content: string) => [...document.body.querySelectorAll(".preview-text > p")]
    .find(paragraph => paragraph.textContent?.includes(content));
  expect(segment("Bản ghi mới.")?.querySelector("strong")?.textContent).toBe("Chủ trì");
  expect(segment("Ý kiến tiếp theo.")?.querySelector("strong")?.textContent).toBe("SPEAKER_02");
  expect(segment("Đoạn chưa gán người nói.")?.querySelector("strong")).toBeNull();
  expect(document.body.textContent).toContain("Đánh giá tiến độ tuần");
  expect(document.body.textContent).toContain("Thống nhất kiểm tra");
  expect(document.body.textContent).toContain("Thử nghiệm hệ thống");
  expect(document.body.textContent).toContain("2026-11-20");
  expect(document.body.textContent).toContain("09:30");
  expect(document.body.textContent).toContain("Lan, Minh");
  expect(document.body.textContent).toContain("Cần xác nhận kinh phí");
  expect(document.body.textContent).toContain("Bản thử");
  expect(document.body.textContent).toContain("Trạng thái: Hoàn thành");
  expect(document.body.textContent).toContain("Trạng thái: Chưa xác định");
  expect(document.body.textContent).toContain("Chưa xác định");
  expect(document.body.textContent).toContain("Biên bản dựa trên bản ghi phiên bản 1");
  for (const button of document.body.querySelectorAll<HTMLButtonElement>("button")) {
    if (["Tải tệp nguồn", "Tải xuống biên bản Word", "phu-de-cu.srt"].some(label => button.textContent?.includes(label)))
      await act(async () => button.click());
  }
  expect(requests).toEqual(["/api/jobs/job-old/results", "/api/media/source-old/download", "/api/minutes/m1/download", "/api/exports/export-old/download"]);
  expect(downloads).toEqual(["cuoc-hop-cu.wav", "bien-ban-v3.docx", "phu-de-cu.srt"]);
});

it("ignores an old result response after selecting a different job", async () => {
  let finishOld!: (response: Response) => void;
  vi.stubGlobal("fetch", (url: string) => url === "/api/jobs/old/results"
    ? new Promise<Response>(resolve => { finishOld = resolve; })
    : Promise.resolve(Response.json({ media: { media_file_id: "new-source", file_name: "new.png" }, transcript: null, minutes: null,
      exports: [], ocr: { document_text: "Nội dung mới" } })));
  const host = document.createElement("div"); document.body.append(host); root = createRoot(host);
  const view = (id: string) => <NoticeProvider><JobResults job={{ job_id: id } as Job} onClose={() => {}} /></NoticeProvider>;
  await act(async () => root.render(view("old")));
  await act(async () => root.render(view("new")));
  await act(async () => finishOld(Response.json({ media: { media_file_id: "old-source", file_name: "old.png" }, transcript: null, minutes: null,
    exports: [], ocr: { document_text: "Nội dung cũ" } })));
  expect(document.body.textContent).toContain("Nội dung mới");
  expect(document.body.textContent).not.toContain("Nội dung cũ");
});
