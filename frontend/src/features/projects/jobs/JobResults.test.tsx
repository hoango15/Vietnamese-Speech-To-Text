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
      transcript: { transcript_id: "t2", version_no: 2, segments: [{ start_ms: 0, end_ms: 1000, segment_text: "Bản ghi mới." }] },
      minutes: { minutes_id: "m1", transcript_id: "t1", transcript_version_no: 1, meeting_title: "Cuộc họp cũ",
        summary_text: "Tóm tắt cũ", topics: [{ topic_title: "Tiến độ", topic_summary: "Đánh giá tiến độ tuần" }],
        decisions: [{ decision_text: "Thống nhất kiểm tra" }], action_items: [{ item_description: "Thử nghiệm hệ thống", assignee_name: null, due_date: null, action_item_status_code: "OPEN" }] },
      exports: [{ export_file_id: "export-old", export_kind_code: "SRT", file_name: "phu-de-cu.srt" }], ocr: null,
    });
  });
  const host = document.createElement("div"); document.body.append(host); root = createRoot(host);
  await act(async () => root.render(<NoticeProvider><JobResults job={{ job_id: "job-old" } as Job} onClose={() => {}} /></NoticeProvider>));
  expect(requests[0]).toBe("/api/jobs/job-old/results");
  expect(document.body.textContent).toContain("Đánh giá tiến độ tuần");
  expect(document.body.textContent).toContain("Thống nhất kiểm tra");
  expect(document.body.textContent).toContain("Thử nghiệm hệ thống");
  expect(document.body.textContent).toContain("Chưa xác định");
  expect(document.body.textContent).toContain("Biên bản dựa trên bản ghi phiên bản 1");
  for (const button of document.body.querySelectorAll<HTMLButtonElement>("button")) {
    if (button.textContent?.includes("Tải tệp nguồn") || button.textContent?.includes("phu-de-cu.srt")) await act(async () => button.click());
  }
  expect(requests).toEqual(["/api/jobs/job-old/results", "/api/media/source-old/download", "/api/exports/export-old/download"]);
  expect(downloads).toEqual(["cuoc-hop-cu.wav", "phu-de-cu.srt"]);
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

const historicalJob = { job_id: 'job-history', project_id: 'p1', media_file_id: 'source-history' } as Job;
const historicalResult = {
  media: { media_file_id: 'source-history', file_name: 'historical.wav' },
  transcript: { transcript_id: 'transcript-history', project_id: 'p1', media_file_id: 'source-history', version_no: 3, revision: 1,
    speakers: [{ speaker_id: 's1', speaker_label: 'SPEAKER_1', display_name: 'Mai', color_hex: '#123456' }],
    segments: [{ start_ms: 1500, end_ms: 2500, speaker_id: 's1', original_text: 'Original source words', segment_text: 'Nội dung đã dịch' }] },
  minutes: { minutes_id: 'minutes-history', project_id: 'p1', media_file_id: 'source-history', transcript_id: 'transcript-history', transcript_version_no: 3,
    meeting_title: 'Họp lịch sử', meeting_date: '2026-12-01', meeting_time: '09:30', participants: ['Mai', 'An'], notes_text: 'Cần xác nhận ngân sách',
    summary_text: 'Tóm tắt lịch sử', version_no: 1, llm_model_name: 'test', created_at: '2026-12-01',
    topics: [{ topic_title: 'Ngân sách', topic_summary: 'Xác định ngân sách', source_start_ms: 1500, evidence: [{ text: 'Lời gốc lịch sử', source_start_ms: 2000 }] }],
    decisions: [{ decision_text: 'Duyệt ngân sách', source_start_ms: 3000 }],
    action_items: [{ item_title: 'Kiểm tra', item_description: 'Rà soát chi phí', assignee_name: 'Mai', due_date: '2026-12-03', action_item_status_code: 'IN_PROGRESS', source_start_ms: 4000 }] },
  exports: [], ocr: null,
};
async function mountHistory(result = historicalResult, onSource?: (ms: number) => void) {
  vi.stubGlobal('fetch', async () => Response.json(result));
  const host = document.createElement('div'); document.body.append(host); root = createRoot(host);
  await act(() => root.render(<NoticeProvider><JobResults job={historicalJob} onClose={() => {}} onSource={onSource} /></NoticeProvider>)); return host;
}
it('shows historical speaker names, original words and complete minutes metadata', async () => {
  const host = await mountHistory();
  expect(host.textContent).toContain('Mai'); expect(host.textContent).toContain('Original source words');
  expect(host.textContent).toContain('2026-12-01'); expect(host.textContent).toContain('09:30'); expect(host.textContent).toContain('Mai, An');
  expect(host.textContent).toContain('Cần xác nhận ngân sách'); expect(host.textContent).toContain('Đang thực hiện'); expect(host.textContent).toContain('Kiểm tra');
});
it('opens topic and evidence timestamps through the historical source handler', async () => {
  const selected: number[] = []; const host = await mountHistory(historicalResult, ms => selected.push(ms));
  const timestamps = host.querySelectorAll<HTMLAnchorElement>('.timestamp'); expect(timestamps.length).toBeGreaterThanOrEqual(2);
  for (const link of timestamps) await act(() => link.click()); expect(selected).toContain(1500); expect(selected).toContain(2000);
});
it('hides historical timestamp controls when no source handler is available', async () => {
  const host = await mountHistory(); expect(host.querySelector('.timestamp')).toBeNull(); expect(host.textContent).toContain('Lời gốc lịch sử');
});
it('does not render or navigate results returned for another source', async () => {
  const host = await mountHistory({ ...historicalResult, media: { media_file_id: 'foreign', file_name: 'wrong.wav' } });
  expect(host.querySelector('[role="alert"]')?.textContent).toMatch(/không khớp|không hợp lệ/); expect(host.textContent).not.toContain('wrong.wav');
});
it('does not expose negative historical source timestamps', async () => {
  const result = { ...historicalResult, transcript: { ...historicalResult.transcript, segments: [] }, minutes: { ...historicalResult.minutes,
    topics: [{ topic_title: 'Invalid time', topic_summary: 'Nội dung', source_start_ms: -1, evidence: [] }], decisions: [], action_items: [] } };
  const host = await mountHistory(result, () => {}); expect(host.querySelector('.timestamp')).toBeNull();
});