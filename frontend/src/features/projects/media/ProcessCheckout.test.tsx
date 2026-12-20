// @vitest-environment happy-dom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { MemoryRouter } from "react-router-dom";
import { afterEach, expect, it, vi } from "vitest";
import { ProcessPanel } from "./ProcessPanel";
import { NoticeProvider } from "../../../shared/ui/NoticeProvider";
import type { Media, Project } from "../../../shared/types";

(globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;
const project = { project_id: 'p1', project_title: 'Dự án', can_edit: true, can_manage: true, deleted_at: null } as Project;
const media = (id: string): Media => ({ media_file_id: id, project_id: 'p1', media_kind_code: 'ORIGINAL_AUDIO', mime_type: 'audio/wav', file_name: `${id}.wav`, file_size_bytes: 100, duration_ms: 1000, is_current: true, created_at: '2026-12-01' });
let root: ReturnType<typeof createRoot> | undefined;
let host: HTMLDivElement;
afterEach(async () => { if (root) await act(() => root!.unmount()); root = undefined; document.body.innerHTML = ''; vi.unstubAllGlobals(); });
const view = (id: string | null) => <MemoryRouter><NoticeProvider>{id ? <ProcessPanel project={project} media={media(id)} onComplete={() => {}} /> : <p>Another screen</p>}</NoticeProvider></MemoryRouter>;
async function mount(response: (options: RequestInit) => Response | Promise<Response> = () => Response.json({ detail: 'Xác nhận báo giá' }, { status: 402 })) {
  vi.stubGlobal('fetch', async (url: string, options: RequestInit = {}) => {
    if (url === '/api/system/capabilities') return Response.json({ asr: true, ocr: true, diarization: true, llm: true, asr_model: 'base', max_upload_bytes: 1024 });
    if (url === '/api/projects/p1/jobs' && options.method === 'POST') return response(options);
    return Response.json({ items: [], total: 0 });
  });
  host = document.createElement('div'); document.body.append(host); root = createRoot(host);
  await act(() => root!.render(view('m1')));
  await act(() => host.querySelector<HTMLInputElement>('[aria-label="Tự phân biệt người nói"]')!.click());
}
async function start() { await act(() => [...host.querySelectorAll('button')].find(button => button.textContent?.includes('Bắt đầu xử lý'))!.click()); }
it('keeps a current checkout link bound to the submitted source and options', async () => {
  await mount(); await start();
  const link = host.querySelector<HTMLAnchorElement>('a[href^="/payments?"]'); expect(link).not.toBeNull();
  expect(JSON.parse(new URL(link!.href).searchParams.get('options')!)).toMatchObject({ media_file_id: 'm1', is_diarization_requested: true });
});
it('clears checkout when the selected source changes', async () => {
  await mount(); await start(); expect(host.querySelector('a[href^="/payments?"]')).not.toBeNull();
  await act(() => root!.render(view('m2'))); expect(host.querySelector('a[href^="/payments?"]')).toBeNull();
});
it('clears a checkout when its processing options change', async () => {
  await mount(); await start();
  const minutes = [...host.querySelectorAll<HTMLLabelElement>('label')].find(label => label.textContent?.includes('Tạo biên bản'))!.querySelector<HTMLInputElement>('input')!;
  await act(() => minutes.click()); expect(host.querySelector('a[href^="/payments?"]')).toBeNull();
});
it('ignores an old media quote failure returned after switching sources', async () => {
  let finish!: () => void; let signal: AbortSignal | null | undefined;
  await mount(options => { signal = options.signal; return new Promise(resolve => { finish = () => resolve(Response.json({ detail: 'Old media only' }, { status: 402 })); }); });
  await start(); await act(() => root!.render(view('m2'))); await act(async () => finish());
  expect(host.querySelector('a[href^="/payments?"]')).toBeNull(); expect(host.textContent).not.toContain('Old media only'); expect(signal?.aborted).toBe(true);
});
it('ignores late submission errors after navigating away', async () => {
  let finish!: () => void;
  await mount(() => new Promise(resolve => { finish = () => resolve(Response.json({ detail: 'Departed error' }, { status: 503 })); }));
  await start(); await act(() => root!.render(view(null))); await act(async () => finish());
  expect(host.textContent).toContain('Another screen'); expect(host.textContent).not.toContain('Departed error');
});
it('does not show a stale success notice after source selection changes', async () => {
  let finish!: () => void;
  await mount(() => new Promise(resolve => { finish = () => resolve(Response.json({ job_id: 'j1', project_id: 'p1', media_file_id: 'm1', job_status_code: 'QUEUED', progress_percent: 0, error_message: null, created_at: '2026-12-01' })); }));
  await start(); await act(() => root!.render(view('m2'))); await act(async () => finish());
  expect(host.textContent).not.toContain('Đã đưa yêu cầu vào hàng chờ.');
});