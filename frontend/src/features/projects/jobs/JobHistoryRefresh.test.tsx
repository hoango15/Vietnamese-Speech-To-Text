// @vitest-environment happy-dom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { createMemoryRouter, RouterProvider } from "react-router-dom";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { JobsPanel } from "./JobsPanel";
import { NoticeProvider } from "../../../shared/ui/NoticeProvider";
import type { Job, Project } from "../../../shared/types";

(globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;
const project = { project_id: 'p1', can_edit: true, deleted_at: null } as Project;
const job = (id = 'j1', status = 'SUCCEEDED'): Job => ({ job_id: id, project_id: 'p1', media_file_id: 'm-' + id, file_name: id + '.wav', job_status_code: status, progress_percent: status === 'SUCCEEDED' ? 100 : 25, error_message: null, created_at: '2026-12-01T00:00:00Z', stages: [] });
let root: ReturnType<typeof createRoot> | undefined;
beforeEach(() => vi.useFakeTimers());
afterEach(async () => { if (root) await act(() => root!.unmount()); root = undefined; document.body.innerHTML = ''; vi.useRealTimers(); vi.unstubAllGlobals(); });
async function mount(handler: (url: string, options: RequestInit) => Response | Promise<Response>, path = '/projects/p1?tab=jobs') {
  vi.stubGlobal('fetch', (url: string, options: RequestInit = {}) => Promise.resolve(handler(url, options)));
  const host = document.createElement('div'); document.body.append(host); root = createRoot(host);
  const router = createMemoryRouter([{ path: '/projects/:id', element: <NoticeProvider><JobsPanel project={project} /></NoticeProvider> }], { initialEntries: [path] });
  await act(() => root!.render(<RouterProvider router={router} />)); return { host, router };
}
async function tick(ms = 2000) { await act(() => vi.advanceTimersByTimeAsync(ms)); }
it('discovers a new job and updates the collection total without user refresh', async () => {
  let added = false, reads = 0;
  const { host } = await mount(() => { reads++; return Response.json({ items: added ? [job('new-job')] : [], total: added ? 1 : 0 }); });
  expect(host.textContent).toContain('Chưa có lần xử lý'); added = true; await tick();
  expect(reads).toBe(2); expect(host.textContent).toContain('new-job.wav'); expect(host.textContent).toContain('1 kết quả');
});
it('updates filtered membership when a running job finishes without duplicating per-card polling', async () => {
  let finished = false, listReads = 0, detailReads = 0;
  const { host } = await mount(url => {
    if (url.startsWith('/api/jobs/')) { detailReads++; return Response.json(job('running', 'SUCCEEDED')); }
    listReads++; return Response.json({ items: finished ? [] : [job('running', 'RUNNING')], total: finished ? 0 : 1 });
  }, '/projects/p1?tab=jobs&jobs_status=RUNNING');
  finished = true; await tick();
  expect(listReads).toBe(2); expect(detailReads).toBe(0); expect(host.querySelector('.job-card')).toBeNull(); expect(host.textContent).toContain('0 kết quả');
});
it('keeps loaded rows on a temporary background error and recovers automatically', async () => {
  let fails = false, updated = false;
  const { host } = await mount(() => fails ? Response.json({ detail: 'Lỗi cập nhật tạm thời' }, { status: 503 }) : Response.json({ items: [job(updated ? 'fresh' : 'retained')], total: updated ? 2 : 1 }));
  fails = true; await tick(); expect(host.textContent).toContain('retained.wav'); expect(host.querySelector('[role="alert"]')?.textContent).toContain('Lỗi cập nhật tạm thời');
  fails = false; updated = true; await tick(); expect(host.textContent).toContain('fresh.wav'); expect(host.querySelector('[role="alert"]')).toBeNull(); expect(host.textContent).toContain('2 kết quả');
});
it('does not overlap slow collection refresh requests', async () => {
  let reads = 0; let finish!: () => void;
  await mount(() => { if (++reads > 1) return new Promise(resolve => { finish = () => resolve(Response.json({ items: [], total: 0 })); }); return Response.json({ items: [], total: 0 }); });
  await tick(6000); const pendingReads = reads; if (finish) await act(async () => finish()); expect(pendingReads).toBe(2);
});
it('ignores an older background page after the status filter changes', async () => {
  let oldReads = 0; let finish!: () => void;
  const { host } = await mount(url => {
    if (url.includes('status=FAILED')) return Response.json({ items: [job('new-filter', 'FAILED')], total: 1 });
    if (++oldReads > 1) return new Promise(resolve => { finish = () => resolve(Response.json({ items: [job('old-filter')], total: 1 })); });
    return Response.json({ items: [job('initial')], total: 1 });
  });
  await tick(); expect(finish).toBeTypeOf('function');
  const select = host.querySelector<HTMLSelectElement>('[aria-label="Trạng thái tác vụ"]')!;
  await act(() => { select.value = 'FAILED'; select.dispatchEvent(new Event('change', { bubbles: true })); });
  await act(async () => finish()); expect(host.textContent).toContain('new-filter.wav'); expect(host.textContent).not.toContain('old-filter.wav');
});
it('does not restore an old running snapshot after cancellation refreshes history', async () => {
  let reads = 0, canceled = false; let finish!: () => void;
  const { host } = await mount(url => {
    if (url.endsWith('/cancel')) { canceled = true; return Response.json(job('active', 'CANCELED')); }
    if (url.startsWith('/api/jobs/')) return Response.json(job('active', canceled ? 'CANCELED' : 'RUNNING'));
    if (++reads === 2) return new Promise(resolve => { finish = () => resolve(Response.json({ items: [job('active', 'RUNNING')], total: 1 })); });
    return Response.json({ items: [job('active', canceled ? 'CANCELED' : 'RUNNING')], total: 1 });
  });
  await tick(); expect(finish).toBeTypeOf('function');
  await act(() => [...host.querySelectorAll('button')].find(button => button.textContent === 'Hủy xử lý')!.click());
  await act(async () => finish()); expect(host.querySelector('.job-card .status')?.textContent).toContain('Đã hủy'); expect(host.querySelector('.job-card .status')?.textContent).not.toContain('Đang xử lý');
});
it('repairs the final page while preserving the project tab and status filter', async () => {
  let changed = false;
  const { host, router } = await mount(url => {
    const page = new URL(url, 'http://local').searchParams.get('page');
    return Response.json({ items: changed && page === '2' ? [] : [job('kept')], total: changed ? 20 : 21 });
  }, '/projects/p1?tab=jobs&media=old-source&jobs_status=SUCCEEDED&jobs_q=meeting&jobs_page=2');
  changed = true; await tick(); const params = new URLSearchParams(router.state.location.search);
  expect(params.get('jobs_page')).toBe('1'); expect(params.get('jobs_status')).toBe('SUCCEEDED'); expect(params.get('jobs_q')).toBe('meeting'); expect(params.get('media')).toBe('old-source'); expect(params.get('tab')).toBe('jobs'); expect(host.textContent).toContain('kept.wav');
});
it('aborts the pending refresh and releases timers when leaving history', async () => {
  let reads = 0, signal: AbortSignal | null | undefined; let finish!: () => void;
  await mount((_url, options) => { if (++reads > 1) { signal = options.signal; return new Promise(resolve => { finish = () => resolve(Response.json({ items: [job('late')], total: 1 })); }); } return Response.json({ items: [], total: 0 }); });
  await tick(); expect(finish).toBeTypeOf('function'); await act(() => root!.unmount()); root = undefined; await act(async () => finish());
  expect(signal?.aborted).toBe(true); expect(vi.getTimerCount()).toBe(0); expect(document.body.textContent).not.toContain('late.wav');
});
it('normalizes unsafe page integers before querying the API', async () => {
  const urls: string[] = []; await mount(url => { urls.push(url); return Response.json({ items: [], total: 0 }); }, '/projects/p1?tab=jobs&jobs_page=9007199254740992');
  expect(new URL(urls[0], 'http://local').searchParams.get('page')).toBe('1');
});it('retains loaded rows after a manual refresh failure and recovers on the next timer', async () => {
  let fails = false, updated = false;
  const { host } = await mount(() => fails
    ? Response.json({ detail: 'Lỗi làm mới tạm thời' }, { status: 503 })
    : Response.json({ items: [job(updated ? 'recovered' : 'retained')], total: 1 }));
  fails = true;
  await act(() => host.querySelector<HTMLButtonElement>('[aria-label="Cập nhật lịch sử"]')!.click());
  expect(host.textContent).toContain('retained.wav');
  expect(host.querySelector('[role="alert"]')?.textContent).toContain('Lỗi làm mới tạm thời');
  fails = false; updated = true; await tick();
  expect(host.textContent).toContain('recovered.wav');
  expect(host.querySelector('[role="alert"]')).toBeNull();
});