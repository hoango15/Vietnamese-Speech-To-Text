// @vitest-environment happy-dom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { MemoryRouter } from "react-router-dom";
import { afterEach, expect, it, vi } from "vitest";
import { ProcessPanel } from "./ProcessPanel";
import { AuthContext } from "../../auth/AuthProvider";
import { NoticeProvider } from "../../../shared/ui/NoticeProvider";
import type { Capabilities, Media, Project, Role, User } from "../../../shared/types";

(globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;
const project = { project_id: 'p1', can_edit: true, can_manage: true, deleted_at: null } as Project;
const caps = { asr: true, ocr: true, diarization: true, llm: true, asr_model: 'base', max_upload_bytes: 1024 };
let root: ReturnType<typeof createRoot> | undefined;
let posts: Record<string, unknown>[] = [];
afterEach(async () => { if (root) await act(() => root!.unmount()); root = undefined; posts = []; document.body.innerHTML = ''; vi.unstubAllGlobals(); });
async function mount(capabilities: Partial<Capabilities> = {}, role: Role = 'MEMBER', kind = 'ORIGINAL_AUDIO', fail = false) {
  vi.stubGlobal('fetch', async (url: string, options: RequestInit = {}) => {
    if (url === '/api/system/capabilities') return Response.json({ ...caps, ...capabilities });
    if (url === '/api/projects/p1/jobs' && options.method === 'POST') {
      const body = JSON.parse(String(options.body)); posts.push(body);
      return fail ? Response.json({ detail: 'Cần xác nhận báo giá' }, { status: 402 }) : Response.json({ job_id: 'j1', project_id: 'p1', media_file_id: 'm1', job_status_code: 'QUEUED', progress_percent: 0, error_message: null, created_at: '2026-12-01' });
    }
    return Response.json({ items: [], total: 0 });
  });
  const media = { media_file_id: 'm1', project_id: 'p1', media_kind_code: kind, file_name: 'source', mime_type: kind === 'ORIGINAL_IMAGE' ? 'image/png' : kind === 'ORIGINAL_VIDEO' ? 'video/mp4' : 'audio/wav', file_size_bytes: 100, duration_ms: 1000, is_current: true, created_at: '2026-12-01' } as Media;
  const user = { user_id: 'u1', user_role_code: role } as User;
  const host = document.createElement('div'); document.body.append(host); root = createRoot(host);
  await act(() => root!.render(<MemoryRouter><AuthContext.Provider value={{ user, update() {}, sessionEnded: false }}><NoticeProvider><ProcessPanel project={project} media={media} onComplete={() => {}} /></NoticeProvider></AuthContext.Provider></MemoryRouter>));
  return host;
}
function startButton(host: HTMLElement) { return [...host.querySelectorAll<HTMLButtonElement>('button')].find(button => button.textContent?.includes('Bắt đầu xử lý') || button.textContent?.includes('Nhận dạng văn bản'))!; }
async function check(host: HTMLElement, label: string) { const input = host.querySelector<HTMLInputElement>(`[aria-label="${label}"]`); expect(input, label).not.toBeNull(); await act(() => input!.click()); }
async function select(host: HTMLElement, label: string, value: string) { const input = host.querySelector<HTMLSelectElement>(`[aria-label="${label}"]`); expect(input, label).not.toBeNull(); await act(() => { input!.value = value; input!.dispatchEvent(new Event('change', { bubbles: true })); }); }
it('offers paid confirmation when local ASR is unavailable and never submits an unconfirmed paid job', async () => {
  const host = await mount({ asr: false, billing_enabled: true, asr_options: { colab: false, deepgram: true } });
  expect(startButton(host).disabled).toBe(true); await select(host, 'Hình thức xử lý', 'paid'); await check(host, 'Tự phân biệt người nói');
  expect(startButton(host).disabled).toBe(false); await act(() => startButton(host).click());
  expect(posts).toEqual([]); const link = host.querySelector<HTMLAnchorElement>('a[href^="/payments?"]'); expect(link).not.toBeNull();
  expect(JSON.parse(new URL(link!.href).searchParams.get('options')!)).toMatchObject({ media_file_id: 'm1', billing_mode: 'paid' });
});
it('uses advertised free Colab even when the default ASR is unavailable', async () => {
  const host = await mount({ asr: false, billing_enabled: true, asr_options: { colab: true, deepgram: false } });
  await check(host, 'Tự phân biệt người nói'); expect(startButton(host).disabled).toBe(false); await act(() => startButton(host).click());
  expect(posts).toEqual([{ media_file_id: 'm1', billing_mode: 'free', is_minutes_requested: false, is_diarization_requested: true }]);
});
it('lets ADMIN select a ready Deepgram provider without attaching member billing mode', async () => {
  const host = await mount({ asr: false, billing_enabled: true, asr_options: { colab: false, deepgram: true } }, 'ADMIN');
  expect(host.querySelector('[aria-label="Hình thức xử lý"]')).toBeNull(); await select(host, 'Dịch vụ nhận dạng', 'deepgram'); await check(host, 'Tự phân biệt người nói');
  expect(host.textContent).toContain('Deepgram'); expect(startButton(host).disabled).toBe(false); await act(() => startButton(host).click());
  expect(posts[0]).toEqual({ media_file_id: 'm1', admin_asr_provider: 'deepgram', is_minutes_requested: false, is_diarization_requested: true });
});
it('blocks a provider explicitly advertised as unavailable', async () => {
  const host = await mount({ asr_options: { colab: false, deepgram: true } }, 'ADMIN');
  await select(host, 'Dịch vụ nhận dạng', 'colab'); expect(startButton(host).disabled).toBe(true); await act(() => startButton(host).click()); expect(posts).toEqual([]);
});
it.each<Role>(['MEMBER', 'COMPANY_OWNER', 'MANAGER', 'VIEWER'])('does not expose ADMIN provider override to %s', async role => {
  const host = await mount({}, role); expect(host.querySelector('[aria-label="Dịch vụ nhận dạng"]')).toBeNull();
});
it('includes chosen TXT and video subtitle exports for an existing source', async () => {
  const host = await mount({}, 'MEMBER', 'ORIGINAL_VIDEO'); await check(host, 'Tự phân biệt người nói'); await check(host, 'Xuất văn bản TXT'); await act(() => startButton(host).click());
  expect(posts[0]).toMatchObject({ requested_exports: ['TXT', 'SRT', 'VTT'] });
});
it('omits unselected optional exports without changing existing processing defaults', async () => {
  const host = await mount({}, 'MEMBER', 'ORIGINAL_VIDEO'); await check(host, 'Tự phân biệt người nói'); await check(host, 'Xuất phụ đề (SRT, VTT)'); await act(() => startButton(host).click());
  expect(posts[0]).not.toHaveProperty('requested_exports');
});
it('sends only OCR-safe export options for images', async () => {
  const host = await mount({ billing_enabled: true }, 'ADMIN', 'ORIGINAL_IMAGE');
  expect(host.querySelector('[aria-label="Dịch vụ nhận dạng"]')).toBeNull(); expect(host.querySelector('[aria-label="Hình thức xử lý"]')).toBeNull(); expect(host.querySelector('[aria-label="Xuất phụ đề (SRT, VTT)"]')).toBeNull();
  await check(host, 'Xuất văn bản TXT'); await act(() => startButton(host).click());
  expect(posts[0]).toEqual({ media_file_id: 'm1', is_minutes_requested: false, is_diarization_requested: false, requested_exports: ['TXT'] });
});
it('discards the previous quote after export settings change', async () => {
  const host = await mount({}, 'MEMBER', 'ORIGINAL_VIDEO', true); await check(host, 'Tự phân biệt người nói'); await act(() => startButton(host).click());
  expect(host.querySelector('a[href^="/payments?"]')).not.toBeNull(); await check(host, 'Xuất phụ đề (SRT, VTT)'); expect(host.querySelector('a[href^="/payments?"]')).toBeNull();
});