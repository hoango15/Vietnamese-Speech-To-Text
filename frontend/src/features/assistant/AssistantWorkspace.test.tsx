// @vitest-environment happy-dom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, expect, it, vi } from "vitest";
import App from "../../app/App";
import { api } from "../../shared/api/client";
import type { Session } from "../../shared/types";

(globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;
const date = "2026-11-12T00:00:00Z";
const session: Session = { access_token: "owner-token", user: { user_id: "owner", email: "owner@example.test", full_name: "Owner", user_role_code: "MANAGER", is_active: true, created_at: date } };
const project = { project_id: "p1", project_title: "Meeting source", project_description: "Source material", language_code: "vi", project_scope: "PERSONAL", project_type: "AUDIO", project_status_code: "DRAFT", owner_user_id: "owner", owner_name: "Owner", created_at: date, updated_at: date, deleted_at: null, can_manage: true, can_edit: true, member_count: 1 };
const media = { media_file_id: "m1", project_id: "p1", media_kind_code: "ORIGINAL_AUDIO", mime_type: "audio/wav", file_name: "meeting.wav", file_size_bytes: 2048, duration_ms: 65000, created_at: date, is_current: true };
const conversation = { conversation_id: "c1", title: "Private owner conversation", scope: "PROJECT", project_id: "p1", updated_at: date };
const message = { message_id: "msg1", role: "assistant", content: "Private owner answer", response_type: "ANSWER", citations: [], cards: [], resource_bindings: [], created_at: date };
let root: ReturnType<typeof createRoot> | undefined;
let host: HTMLDivElement;
type Handler = (url: string, options: RequestInit) => Response | Promise<Response> | undefined;

async function mount(handler: Handler = () => undefined, path = "/projects/p1") {
  api.setSession(null);
  window.history.replaceState(null, "", path);
  vi.stubGlobal("fetch", (url: string, options: RequestInit = {}) => Promise.resolve(handler(url, options) ?? (
    url === "/api/auth/refresh" ? Response.json(session)
      : url === "/api/assistant/capabilities" ? Response.json({ enabled: true, model_ready: true, local_verified: true, message: "" })
      : url === "/api/assistant/guides" ? Response.json({ chat_free: true, items: [{ source_id: "upload", title: "Upload guide", steps: ["Choose a source file"], page: "project", tab: "content" }] })
      : /^\/api\/projects\/p[12]$/.test(url) ? Response.json({ ...project, project_id: url.split("/").at(-1) })
      : /\/media$/.test(url) ? Response.json({ items: [media], total: 1 })
      : url.endsWith("/playback") ? Response.json({ url: "/api/media/m1/stream", expires_in: 300 })
      : url.includes("/transcripts/current") ? Response.json({ transcript_id: "tr1", project_id: "p1", media_file_id: "m1", version_no: 1, revision: 1, segments: [{ segment_id: "s1", segment_no: 1, start_ms: 12500, end_ms: 15000, segment_text: "Transcript evidence" }], speakers: [] })
      : /^\/api\/projects\/p1\/ocr\?/.test(url) ? Response.json({ ocr_document_id: "ocr1", project_id: "p1", revision: 1, text: "OCR evidence", language_code: "vi", created_at: date })
      : url === "/api/minutes/min1" ? Response.json({ minutes_id: "min1", project_id: "p1", media_file_id: "m1", meeting_title: "Meeting minutes evidence", meeting_date: null, summary_text: "Minutes evidence", version_no: 1, llm_model_name: "local", topics: [], decisions: [], action_items: [], created_at: date })
      : url === "/api/system/capabilities" ? Response.json({ asr: false, ocr: false, diarization: false, llm: false, asr_model: "", max_upload_bytes: 100000 })
      : Response.json({ items: [], total: 0 })
  )));
  host = document.createElement("div"); document.body.append(host);
  root = createRoot(host);
  await act(async () => root!.render(<App />));
}
async function openAssistant() {
  const trigger = host.querySelector<HTMLButtonElement>(".assistant-trigger");
  expect(trigger, "enabled assistant must be reachable from workspace").not.toBeNull();
  await act(() => trigger!.click());
  expect(host.querySelector("dialog.assistant-dialog")).not.toBeNull();
}
async function navigate(path: string) {
  await act(() => { window.history.pushState(null, "", path); window.dispatchEvent(new PopStateEvent("popstate")); });
}
async function send(content: string) {
  const input = host.querySelector<HTMLTextAreaElement>(".assistant-composer textarea")!;
  await act(() => {
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(input, content);
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
  await act(() => host.querySelector<HTMLFormElement>(".assistant-composer")!.requestSubmit());
}
afterEach(async () => {
  if (root) await act(() => root!.unmount());
  root = undefined; api.setSession(null); vi.unstubAllGlobals(); document.body.innerHTML = ""; localStorage.clear();
});

it.each([false, "missing"])("keeps project usable without assistant when capability is %s", async capability => {
  await mount(url => url === "/api/assistant/capabilities" ? capability === "missing" ? Response.json({ detail: "Not found" }, { status: 404 }) : Response.json({ enabled: false }) : undefined);
  expect(host.querySelector("main h1")?.textContent).toBe("Meeting source");
  expect(host.querySelector(".media-info")?.textContent).toContain("meeting.wav");
  expect(host.querySelector(".assistant-trigger")).toBeNull();
  expect(host.querySelector(".assistant-dialog")).toBeNull();
});

it("opens a global support assistant outside project routes", async () => {
  const history: string[] = [];
  await mount(url => { if (url.startsWith("/api/assistant/conversations?")) history.push(url); return undefined; }, "/projects");
  await openAssistant();
  expect(history).toContain("/api/assistant/conversations?order=created&scope=SUPPORT");
  expect(host.querySelector(".assistant-guide")?.textContent).toContain("Upload guide");
});

it("cancels the old project request and resets conversation when navigating to another project", async () => {
  const history: string[] = [];
  let signal: AbortSignal | undefined;
  let finish: ((response: Response) => void) | undefined;
  await mount((url, options) => {
    if (url.startsWith("/api/assistant/conversations?")) { history.push(url); return Response.json({ items: url.includes("project_id=p1") ? [conversation] : [], total: 1 }); }
    if (url.endsWith("/c1/messages")) { signal = options.signal as AbortSignal; return new Promise(resolve => { finish = resolve; }); }
    if (url.endsWith("/conversations/c1")) return Response.json({ ...conversation, items: [message] });
    return undefined;
  });
  await openAssistant();
  expect(host.querySelector(".assistant-log")?.textContent).toContain("Private owner answer");
  await send("Summarize this source");
  expect(signal).toBeDefined();
  await navigate("/projects/p2");
  expect(signal!.aborted).toBe(true);
  expect(history).toContain("/api/assistant/conversations?order=created&scope=PROJECT&project_id=p2");
  await act(async () => finish!(Response.json({ ...conversation, items: [{ ...message, content: "Late old project answer" }] })));
  expect(host.querySelector(".assistant-dialog")?.textContent).not.toContain("Private owner answer");
  expect(host.querySelector(".assistant-dialog")?.textContent).not.toContain("Late old project answer");
});

it("clears prior user's conversation after session ends and another user signs in", async () => {
  let owner = true;
  await mount(url => {
    if (url.startsWith("/api/assistant/conversations?")) return Response.json({ items: owner ? [conversation] : [], total: owner ? 1 : 0 });
    if (url.endsWith("/conversations/c1")) return Response.json({ ...conversation, items: [message] });
    return undefined;
  });
  await openAssistant();
  expect(host.querySelector(".assistant-log")?.textContent).toContain("Private owner answer");
  await act(() => api.setSession(null));
  expect(host.querySelector(".assistant-dialog")).toBeNull();
  owner = false;
  await act(() => api.setSession({ ...session, access_token: "reader-token", user: { ...session.user, user_id: "reader", email: "reader@example.test" } }));
  await navigate("/projects/p1");
  await openAssistant();
  expect(host.querySelector(".assistant-dialog")?.textContent).not.toContain("Private owner answer");
  expect(host.querySelector(".assistant-history")?.textContent).not.toContain("Private owner conversation");
});

it("keeps free guides available when model is unavailable without offering a paid upgrade", async () => {
  await mount(url => url === "/api/assistant/capabilities" ? Response.json({ enabled: true, model_ready: false, local_verified: false, message: "Unavailable" }) : undefined);
  await openAssistant();
  expect(host.querySelector(".assistant-unavailable")).not.toBeNull();
  const guide = [...host.querySelectorAll<HTMLButtonElement>(".assistant-guide button")].find(button => button.textContent === "Upload guide");
  expect(guide).toBeDefined();
  await act(() => guide!.click());
  expect(host.querySelector(".assistant-guide")?.textContent).toContain("Choose a source file");
  expect(host.querySelector('.assistant-dialog a[href="/payments"]')).toBeNull();
  expect(host.querySelector(".assistant-dialog")?.textContent).not.toMatch(/upgrade|nâng cấp/i);
});

it.each([
  { kind: "transcript", tab: "transcript", extra: "t", value: "12500" },
  { kind: "ocr", tab: "ocr", extra: null, value: null },
  { kind: "minutes", tab: "minutes", extra: "minutes", value: "min1" },
])("opens $kind citations in the matching project source view", async ({ kind, tab, extra, value }) => {
  await mount(url => {
    if (kind === "ocr" && url === "/api/projects/p1/media") return Response.json({ items: [{ ...media, media_kind_code: "ORIGINAL_IMAGE", mime_type: "image/png", file_name: "scan.png", duration_ms: 0 }], total: 1 });
    if (kind === "ocr" && url === "/api/media/m1/download") return new Response(new Blob(["image"], { type: "image/png" }));
    if (url.startsWith("/api/assistant/conversations?")) return Response.json({ items: [conversation], total: 1 });
    if (url.endsWith("/conversations/c1")) return Response.json({ ...conversation, items: [{ ...message, citations: [{ source_id: "source1", title: "Meeting evidence", kind, quote: "Verified source", project_id: "p1", media_file_id: "m1", ...(kind === "transcript" ? { start_ms: 12500 } : {}), ...(kind === "minutes" ? { minutes_id: "min1" } : {}) }] }] });
    return undefined;
  });
  await openAssistant();
  const link = host.querySelector<HTMLAnchorElement>(".assistant-sources a");
  expect(link).not.toBeNull();
  await act(() => link!.click());
  const params = new URLSearchParams(window.location.search);
  expect(window.location.pathname).toBe("/projects/p1");
  expect(params.get("tab")).toBe(tab);
  expect(params.get("media")).toBe("m1");
  if (extra) expect(params.get(extra)).toBe(value);
  expect(host.querySelector(".assistant-dialog")).toBeNull();
  expect(host.querySelector("main h1")?.textContent).toBe("Meeting source");
  const evidence = kind === "transcript" ? "Transcript evidence" : kind === "ocr" ? "OCR evidence" : "Minutes evidence";
  const visibleContent = host.querySelector("main")!.textContent + [...host.querySelectorAll<HTMLInputElement | HTMLTextAreaElement>("main input, main textarea")].map(input => input.value).join(" ");
  expect(visibleContent).toContain(evidence);
  if (kind === "transcript") {
    const player = host.querySelector<HTMLAudioElement>("audio");
    expect(player).not.toBeNull();
    await act(() => player!.dispatchEvent(new Event("loadedmetadata")));
    expect(player!.currentTime).toBe(12.5);
  }
});


it("seeks an already loaded source when a timestamp citation opens the same media", async () => {
  await mount(url => {
    if (url.startsWith("/api/assistant/conversations?")) return Response.json({ items: [conversation], total: 1 });
    if (url.endsWith("/conversations/c1")) return Response.json({ ...conversation, items: [{ ...message, citations: [{ source_id: "same-source", title: "Existing source", kind: "transcript", quote: "Timed evidence", project_id: "p1", media_file_id: "m1", start_ms: 12500 }] }] });
    return undefined;
  });
  const player = host.querySelector<HTMLAudioElement>("audio")!;
  expect(player).not.toBeNull();
  await act(() => player.dispatchEvent(new Event("loadedmetadata")));
  player.currentTime = 3;
  await openAssistant();
  const link = host.querySelector<HTMLAnchorElement>(".assistant-sources a")!;
  await act(() => link.click());
  expect(host.querySelector("audio")).toBe(player);
  expect(player.currentTime).toBe(12.5);
});
