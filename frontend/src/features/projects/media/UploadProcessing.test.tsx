// @vitest-environment happy-dom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, expect, it, vi } from "vitest";
import { api } from "../../../shared/api/client";
import { AuthContext } from "../../auth/AuthProvider";
import { NoticeProvider } from "../../../shared/ui/NoticeProvider";
import type { Capabilities, Job, Project, Role, User } from "../../../shared/types";
import { UploadPanel } from "./UploadPanel";
import { browserRecording } from "./recording.test-helpers";

(globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;
const project: Project = { project_id: "p1", project_title: "Nguồn", project_description: "", language_code: "vi", project_scope: "TEAM", project_status_code: "DRAFT", owner_user_id: "owner", owner_name: "Chủ", member_count: 0, can_edit: true, can_manage: true, deleted_at: null, created_at: "2026-12-01", updated_at: "2026-12-01" };
const capabilities = { asr: true, ocr: true, diarization: true, llm: true, asr_model: "base", max_upload_bytes: 1024 };
let root: ReturnType<typeof createRoot> | undefined;
let requests: { url: string; method: string; body: any }[] = [];
const job = (id = "m1"): Job => ({ job_id: "j-" + id, project_id: "p1", media_file_id: id, job_status_code: "QUEUED", progress_percent: 0, error_message: null, created_at: "2026-12-01" });
const source = (name = "meeting.wav") => new File(["audio"], name, { type: name.endsWith('.png') ? 'image/png' : 'audio/wav' });
afterEach(async () => { if (root) await act(() => root!.unmount()); root = undefined; requests = []; document.body.innerHTML = ""; localStorage.clear(); api.setSession(null); vi.unstubAllGlobals(); });
async function mount(caps: Partial<Capabilities> & { billing_enabled?: boolean } = {}, role: Role = "MEMBER") {
  let index = 0, size = 0, offset = 0, fileName = '';
  const started = vi.fn(), completed = vi.fn();
  vi.stubGlobal('fetch', async (url: string, options: RequestInit = {}) => {
    const method = options.method ?? 'GET', body = typeof options.body === 'string' ? JSON.parse(options.body) : options.body;
    requests.push({ url, method, body });
    if (url === '/api/system/capabilities') return Response.json({ ...capabilities, ...caps });
    if (url === '/api/uploads/init') { index++; offset = 0; size = body.expected_size_bytes; fileName = body.file_name; }
    if (url === '/api/projects/p1/jobs' && method === 'POST') return Response.json(job(body.media_file_id));
    if (url.endsWith('/complete')) return Response.json({ media_file_id: 'm' + index, project_id: 'p1', media_kind_code: fileName.endsWith('.png') ? 'ORIGINAL_IMAGE' : 'ORIGINAL_AUDIO', mime_type: fileName.endsWith('.png') ? 'image/png' : 'audio/wav', file_name: fileName, file_size_bytes: size, duration_ms: 1000, is_current: true, created_at: '2026-12-01' });
    if (url.startsWith('/api/uploads/')) { if (method === 'PATCH') offset += (body as Blob).size; return Response.json({ upload_id: 'u' + index, uploaded_size_bytes: offset, expected_size_bytes: size, upload_status_code: 'UPLOADING' }); }
    throw new Error('Unexpected request: ' + url);
  });
  const host = document.createElement('div'); document.body.append(host); root = createRoot(host);
  const user: User = { user_id: 'owner', email: 'owner@example.test', full_name: 'Chủ', user_role_code: role, is_active: true, created_at: '2026-12-01' };
  await act(() => root!.render(<AuthContext.Provider value={{ user, update() {}, sessionEnded: false }}><NoticeProvider><UploadPanel project={project} canChangeSource={() => true} onComplete={completed} onUploading={() => {}} onStarted={started} /></NoticeProvider></AuthContext.Provider>));
  return { host, started, completed };
}
function button(host: HTMLElement, text: string) { const found = [...host.querySelectorAll<HTMLButtonElement>('button')].find(item => item.textContent?.trim() === text); expect(found, text).toBeDefined(); return found!; }
async function choose(host: HTMLElement, files = [source()]) { const data = new DataTransfer(); files.forEach(file => data.items.add(file)); await act(() => { const input = host.querySelector<HTMLInputElement>('input[type="file"]')!; Object.defineProperty(input, 'files', { value: data.files, configurable: true }); input.dispatchEvent(new Event('change', { bubbles: true })); }); }
async function check(host: HTMLElement, label: string) { const input = host.querySelector<HTMLInputElement>(`[aria-label="${label}"]`); expect(input, label).not.toBeNull(); await act(() => input!.click()); }
async function upload(host: HTMLElement) { await act(() => button(host, 'Tải lên').click()); }
const posts = () => requests.filter(item => item.url === '/api/projects/p1/jobs' && item.method === 'POST');
it('starts the uploaded source with selected outputs only after opting in', async () => {
  const { host, started, completed } = await mount(); await choose(host);
  await check(host, 'Xử lý sau khi tải lên'); await upload(host);
  expect(posts().map(item => item.body)).toEqual([{ media_file_id: 'm1', is_minutes_requested: true, is_diarization_requested: true, requested_exports: ['TXT', 'SRT', 'VTT'] }]);
  expect(completed).toHaveBeenCalledOnce(); expect(started).toHaveBeenCalledWith(job());
  expect(localStorage.length).toBe(0);
});
it('uses selected export and speaker options without inventing outputs', async () => {
  const { host } = await mount(); await choose(host); await check(host, 'Xử lý sau khi tải lên');
  await check(host, 'Phụ đề (SRT, VTT)'); await check(host, 'Biên bản cuộc họp');
  const count = host.querySelector<HTMLInputElement>('[aria-label="Số người nói"]')!;
  await act(() => { Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(count, '3'); count.dispatchEvent(new Event('input', { bubbles: true })); });
  await upload(host);
  expect(posts()[0].body).toEqual({ media_file_id: 'm1', is_minutes_requested: false, is_diarization_requested: true, expected_speaker_count: 3, requested_exports: ['TXT'] });
});
it('processes each source kind correctly in a mixed image and audio batch', async () => {
  const { host, started, completed } = await mount(); await choose(host, [source('scan.png'), source('meeting.wav')]);
  await check(host, 'Xử lý sau khi tải lên'); await upload(host);
  expect(posts().map(item => item.body)).toEqual([
    { media_file_id: 'm1', is_minutes_requested: false, is_diarization_requested: false, requested_exports: ['TXT'] },
    { media_file_id: 'm2', is_minutes_requested: true, is_diarization_requested: true, requested_exports: ['TXT', 'SRT', 'VTT'] },
  ]);
  expect(completed).toHaveBeenCalledTimes(2); expect(started).toHaveBeenCalledTimes(1); expect(started).toHaveBeenCalledWith(job('m2'));
});
it('retries failed job creation with uploaded media and never uploads its bytes again', async () => {
  const { host, started } = await mount(); const original = globalThis.fetch; let failed = true;
  vi.stubGlobal('fetch', (url: string, options: RequestInit = {}) => url === '/api/projects/p1/jobs' && failed ? Promise.resolve(Response.json({ detail: 'Hàng đợi chưa sẵn sàng' }, { status: 503 })) : original(url, options));
  await choose(host); await check(host, 'Xử lý sau khi tải lên'); await upload(host);
  expect(host.querySelector('[role="alert"]')?.textContent).toContain('Hàng đợi chưa sẵn sàng');
  expect(button(host, 'Chọn tệp từ máy tính').disabled).toBe(true); expect(started).not.toHaveBeenCalled();
  failed = false; await act(() => button(host, 'Thử tạo tác vụ').click());
  expect(requests.filter(item => item.url === '/api/uploads/init')).toHaveLength(1);
  expect(requests.filter(item => item.method === 'PATCH')).toHaveLength(1); expect(started).toHaveBeenCalledWith(job());
});
it('keeps the unuploaded remainder after a failed job then resumes it after retry', async () => {
  const { host, completed, started } = await mount(); const original = globalThis.fetch; let failed = true;
  vi.stubGlobal('fetch', (url: string, options: RequestInit = {}) => url === '/api/projects/p1/jobs' && failed ? Promise.resolve(Response.json({ detail: 'offline' }, { status: 503 })) : original(url, options));
  await choose(host, [source('one.wav'), source('two.wav')]); await check(host, 'Xử lý sau khi tải lên'); await upload(host);
  expect(completed).toHaveBeenCalledTimes(1); expect(host.textContent).toContain('two.wav');
  failed = false; await act(() => button(host, 'Thử tạo tác vụ').click()); expect(started).not.toHaveBeenCalled();
  await upload(host); expect(completed).toHaveBeenCalledTimes(2);
  expect(requests.filter(item => item.url === '/api/uploads/init').map(item => item.body.file_name)).toEqual(['one.wav', 'two.wav']);
  expect(started).toHaveBeenCalledWith(job('m2'));
});
it('offers checkout after HTTP 402 without starting or charging another job', async () => {
  const { host, started } = await mount(); const original = globalThis.fetch;
  vi.stubGlobal('fetch', (url: string, options: RequestInit = {}) => url === '/api/projects/p1/jobs' ? Promise.resolve(Response.json({ detail: 'Không đủ điểm' }, { status: 402 })) : original(url, options));
  await choose(host); await check(host, 'Xử lý sau khi tải lên'); await upload(host);
  const link = host.querySelector<HTMLAnchorElement>('a[href^="/payments?"]'); expect(link).not.toBeNull();
  const query = new URL(link!.href).searchParams; expect(query.get('project_id')).toBe('p1');
  expect(JSON.parse(query.get('options')!)).toMatchObject({ media_file_id: 'm1', requested_exports: ['TXT', 'SRT', 'VTT'] });
  expect(started).not.toHaveBeenCalled(); expect(requests.some(item => item.url.includes('/payments/topup'))).toBe(false);
});
it('requires quote confirmation before sending a paid processing request', async () => {
  const { host } = await mount({ billing_enabled: true }); await choose(host); await check(host, 'Xử lý sau khi tải lên');
  const input = host.querySelector<HTMLSelectElement>('[aria-label="Hình thức xử lý"]'); expect(input).not.toBeNull();
  await act(() => { input!.value = 'paid'; input!.dispatchEvent(new Event('change', { bubbles: true })); }); await upload(host);
  expect(posts()).toEqual([]); const link = host.querySelector<HTMLAnchorElement>('a[href^="/payments?"]'); expect(link).not.toBeNull();
  expect(JSON.parse(new URL(link!.href).searchParams.get('options')!).billing_mode).toBe('paid');
});
it('does not offer member-only paid mode to an administrator', async () => {
  const { host } = await mount({ billing_enabled: true }, 'ADMIN'); await choose(host); await check(host, 'Xử lý sau khi tải lên');
  expect(host.querySelector('[aria-label="Hình thức xử lý"]')).toBeNull(); await upload(host);
  expect(posts()[0].body).not.toHaveProperty('billing_mode');
});
it('checks speaker count before uploading or creating jobs', async () => {
  const { host } = await mount(); await choose(host); await check(host, 'Xử lý sau khi tải lên');
  const input = host.querySelector<HTMLInputElement>('[aria-label="Số người nói"]')!;
  await act(() => { Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, '21'); input.dispatchEvent(new Event('input', { bubbles: true })); });
  await upload(host); expect(requests.some(item => item.url === '/api/uploads/init')).toBe(false);
  expect(host.querySelector('[role="alert"]')?.textContent).toContain('1 đến 20');
});
it('requires a supported audio processing option before changing the source', async () => {
  const { host } = await mount({ diarization: false }); await choose(host); await check(host, 'Xử lý sau khi tải lên'); await check(host, 'Biên bản cuộc họp');
  await upload(host); expect(requests.some(item => item.url === '/api/uploads/init')).toBe(false);
  expect(host.querySelector('[role="alert"]')?.textContent).toContain('ít nhất một tùy chọn');
});
it('never starts a job for media returned from a different project', async () => {
  const { host, started } = await mount(); const original = globalThis.fetch;
  vi.stubGlobal('fetch', (url: string, options: RequestInit = {}) => url.endsWith('/complete') ? Promise.resolve(Response.json({ media_file_id: 'foreign', project_id: 'another', media_kind_code: 'ORIGINAL_AUDIO' })) : original(url, options));
  await choose(host); await check(host, 'Xử lý sau khi tải lên'); await upload(host);
  expect(posts()).toEqual([]); expect(started).not.toHaveBeenCalled(); expect(host.querySelector('[role="alert"]')).not.toBeNull();
});
it('uploads and processes the real microphone recording without opening the microphone early', async () => {
  const browser = browserRecording(); const { host, started } = await mount(); expect(browser.microphone).not.toHaveBeenCalled();
  await act(() => button(host, 'Bắt đầu thu').click()); await act(() => button(host, 'Dừng thu').click());
  await act(() => button(host, 'Dùng bản thu làm nguồn').click()); await check(host, 'Xử lý sau khi tải lên'); await upload(host);
  expect(await (requests.find(item => item.method === 'PATCH')!.body as Blob).text()).toBe('recorded-audio');
  expect(posts()[0].body.media_file_id).toBe('m1'); expect(started).toHaveBeenCalledWith(job());
});
it('never notifies a departed project when job creation completes late', async () => {
  const { host, started } = await mount(); const original = globalThis.fetch; let finish!: () => void;
  vi.stubGlobal('fetch', (url: string, options: RequestInit = {}) => url === '/api/projects/p1/jobs' ? new Promise<Response>(resolve => { finish = () => resolve(Response.json(job())); }) : original(url, options));
  await choose(host); await check(host, 'Xử lý sau khi tải lên'); await upload(host);
  await act(() => root!.unmount()); root = undefined; await act(async () => finish()); expect(started).not.toHaveBeenCalled();
});it('keeps earlier checkout links when a later batch file starts successfully', async () => {
  const { host, started, completed } = await mount(); const original = globalThis.fetch;
  vi.stubGlobal('fetch', (url: string, options: RequestInit = {}) => url === '/api/projects/p1/jobs' && JSON.parse(String(options.body)).media_file_id === 'm1'
    ? Promise.resolve(Response.json({ detail: 'Không đủ điểm cho tệp đầu' }, { status: 402 })) : original(url, options));
  await choose(host, [source('first.wav'), source('last.wav')]); await check(host, 'Xử lý sau khi tải lên'); await upload(host);
  expect(completed).toHaveBeenCalledTimes(2); expect(posts()[0].body.media_file_id).toBe('m2');
  expect(host.querySelector('a[href^="/payments?"]')?.textContent).toContain('first.wav'); expect(started).not.toHaveBeenCalled();
});
it('can keep an uploaded source and continue the remaining batch after skipping its failed job', async () => {
  const { host, completed } = await mount(); const original = globalThis.fetch; let failed = true;
  vi.stubGlobal('fetch', (url: string, options: RequestInit = {}) => url === '/api/projects/p1/jobs' && failed
    ? Promise.resolve(Response.json({ detail: 'Hàng đợi chưa sẵn sàng' }, { status: 503 })) : original(url, options));
  await choose(host, [source('first.wav'), source('last.wav')]); await check(host, 'Xử lý sau khi tải lên'); await upload(host);
  expect(host.querySelector('a[href="/projects/p1?tab=jobs&media=m1"]')).not.toBeNull();
  await act(() => button(host, 'Chỉ giữ tệp đã tải').click()); failed = false; await check(host, 'Xử lý sau khi tải lên'); await upload(host);
  expect(completed).toHaveBeenCalledTimes(2);
  expect(requests.filter(item => item.url === '/api/uploads/init').map(item => item.body.file_name)).toEqual(['first.wav', 'last.wav']);
});