// @vitest-environment happy-dom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { createMemoryRouter, RouterProvider } from "react-router-dom";
import { afterEach, expect, it, vi } from "vitest";
import { api } from "../../shared/api/client";
import { WorkspaceLayout } from "../../app/layouts/WorkspaceLayout";
import { AuthContext } from "../auth/AuthProvider";
import type { User } from "../../shared/types";

(globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;

const user: User = {
  user_id: "user-a", full_name: "Nguyễn An", email: "an@example.com",
  user_role_code: "MEMBER", is_active: true, created_at: "2026-11-20T00:00:00Z",
};
const now = "2026-11-20T00:00:00Z";
const support = {
  conversation_id: "support-a", title: "Hỗ trợ", scope: "SUPPORT", project_id: null, updated_at: now,
};
const project = {
  conversation_id: "project-a", title: "Họp quý", scope: "PROJECT", project_id: "prj-1", updated_at: now,
};
const proposal = {
  action_id: "action-1", kind: "update_project_metadata", status: "PENDING", project_id: "prj-1",
  before: { project_title: "Họp quý" }, params: { project_title: "Họp năm" },
  expires_at: "2099-11-20T00:00:00Z", result: null,
};
const message = {
  message_id: "reply-1", role: "assistant", content: "<script>window.unsafeAssistant = true</script>",
  response_type: "ACTION_PROPOSAL", resource_bindings: [], created_at: now,
  citations: [{ source_id: "source-1", title: "Bản chép lời", kind: "transcript", quote: "Nội dung họp",
    project_id: "prj-1", media_file_id: "media-1", start_ms: 1250 }],
  cards: [
    { kind: "navigation", page: "https://outside.test", label: "Liên kết bên ngoài" },
    { kind: "action", action: proposal },
  ],
};
const guides = { chat_free: true, items: [
  { source_id: "start", title: "Bắt đầu với dự án", steps: ["Mở Dự án và chọn Tạo dự án.", "Đặt tên rồi lưu dự án."], page: "projects" },
  { source_id: "upload", title: "Tải tệp và ghi âm", steps: ["Mở dự án cần xử lý.", "Trong Nội dung, tải tệp hoặc ghi âm."], page: "project", tab: "content" },
] };
const requests: { url: string; method: string; body: unknown; signal?: AbortSignal | null }[] = [];
let root: Root | undefined;

afterEach(async () => {
  if (root) await act(() => root?.unmount());
  document.body.replaceChildren();
  requests.length = 0;
  vi.unstubAllGlobals();
});

async function mount(path: string, respond: (url: string, method: string) => Response | Promise<Response> | undefined) {
  vi.stubGlobal("fetch", async (url: string, options: RequestInit = {}) => {
    const method = options.method ?? "GET";
    requests.push({ url, method, body: options.body ? JSON.parse(String(options.body)) : null, signal: options.signal });
    return await respond(url, method) ?? (url === "/api/assistant/guides" ? Response.json(guides) : Response.json({ items: [], total: 0 }));
  });
  const router = createMemoryRouter([{
    element: <AuthContext.Provider value={{ user, update: () => {}, sessionEnded: false }}><WorkspaceLayout /></AuthContext.Provider>,
    children: [{ path: "/", element: <h1>Tổng quan</h1> }, { path: "/projects/:id", element: <h1>Dự án</h1> }],
  }], { initialEntries: [path] });
  const host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  await act(async () => root?.render(<RouterProvider router={router} />));
  return { host, router };
}

function button(host: HTMLElement, name: string) {
  return [...host.querySelectorAll("button")].find(item => (item.getAttribute("aria-label") ?? item.textContent?.trim()) === name);
}

async function click(host: HTMLElement, name: string) {
  const control = button(host, name);
  expect(control, name).toBeDefined();
  await act(async () => control?.click());
}

const capability = (url: string) => url === "/api/assistant/capabilities"
  ? Response.json({ enabled: true, local_verified: true, model_ready: true, message: "" }) : undefined;

it.each([403, 404])("clears cached content when a history refresh denies access with %s", async status => {
  let histories = 0;
  let recovered = false;
  let finish!: (response: Response) => void;
  const { host } = await mount("/projects/prj-1", url => {
    if (url.includes("scope=PROJECT")) return recovered ? Response.json({ items: [project], total: 1 }) : ++histories === 1
      ? Response.json({ items: [{ ...project, title: "Private history title" }], total: 1 })
      : new Promise<Response>(resolve => { finish = resolve; });
    if (url === "/api/assistant/conversations/project-a") return Response.json({ ...project, items: [{ ...message, ...(recovered ? { content: "Fresh authorized reply" } : {}) }] });
    if (url.endsWith("/project-a/messages")) return Response.json({ ...project, items: [message] });
    return capability(url);
  });
  await click(host, "Trợ lý Thanh Âm");
  expect(host.textContent).toContain("Private history title");
  const input = host.querySelector("textarea")!;
  await act(() => {
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(input, "Read another source");
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
  await click(host, "Gửi");
  expect(host.textContent).toContain(message.content);
  await act(async () => finish(Response.json({ detail: "Access revoked" }, { status })));
  expect(host.textContent).not.toContain(message.content);
  expect(host.textContent).not.toContain("Nội dung họp");
  expect(host.textContent).not.toContain("Private history title");
  expect(button(host, "Xác nhận")).toBeUndefined();
  expect(host.querySelector("textarea")?.disabled).toBe(true);
  recovered = true;
  await click(host, "Thử lại");
  expect(host.textContent).toContain("Fresh authorized reply");
  expect(host.querySelector("textarea")?.disabled).toBe(false);
});

it.each([403, 404])("clears cached content when older history denies access with %s", async status => {
  const { host } = await mount("/projects/prj-1", url => {
    if (url.includes("before_id=")) return Response.json({ detail: "Access revoked" }, { status });
    if (url.includes("scope=PROJECT")) return Response.json({ items: [{ ...project, title: "Private history title" }], total: 51,
      next_cursor: { created_at: now, conversation_id: project.conversation_id } });
    if (url === "/api/assistant/conversations/project-a") return Response.json({ ...project, items: [message] });
    return capability(url);
  });
  await click(host, "Trợ lý Thanh Âm");
  expect(button(host, "Xác nhận")).toBeDefined();
  await click(host, "Tải thêm hội thoại");
  expect(host.textContent).not.toContain(message.content);
  expect(host.textContent).not.toContain("Private history title");
  expect(button(host, "Xác nhận")).toBeUndefined();
  expect(host.querySelector("textarea")?.disabled).toBe(true);
});

it("keeps a successful first reply visible after the initial detail fetch fails", async () => {
  let complete: (response: Response) => void = () => {};
  const { host } = await mount("/", (url, method) => {
    if (url === "/api/assistant/conversations" && method === "POST") return Response.json(support);
    if (url === "/api/assistant/conversations/support-a") return Response.json({ detail: "unavailable" }, { status: 503 });
    if (url.endsWith("/support-a/messages")) return new Promise<Response>(resolve => { complete = resolve; });
    return capability(url);
  });
  await click(host, "Trợ lý Thanh Âm");
  await click(host, "Hướng dẫn upload");
  await click(host, "Gửi");
  await act(async () => complete(Response.json({ ...support, items: [{
    ...message, content: "First reply delivered", cards: [], citations: [],
  }] })));
  expect(host.textContent).toContain("First reply delivered");
  expect(host.querySelector("textarea")?.disabled).toBe(false);
  expect(host.querySelector(".assistant-log [role=alert]")).toBeNull();
});

it.each([401, 403, 404])("hides a successful reply when a delayed detail fetch denies access with %s", async (status) => {
  let completeDetail: (response: Response) => void = () => {};
  const { host } = await mount("/projects/prj-1", (url, method) => {
    if (url === "/api/auth/refresh") return Response.json({ detail: "Session expired" }, { status: 401 });
    if (url === "/api/assistant/conversations" && method === "POST") return Response.json(project);
    if (url === "/api/assistant/conversations/project-a") return new Promise<Response>(resolve => { completeDetail = resolve; });
    if (url.endsWith("/project-a/messages")) return Response.json({ ...project, items: [message] });
    return capability(url);
  });
  await click(host, "Trợ lý Thanh Âm");
  await click(host, "Tóm tắt biên bản");
  await click(host, "Gửi");
  expect(host.textContent).toContain(message.content);
  expect(button(host, "Xác nhận")).toBeDefined();
  await act(async () => completeDetail(Response.json({ detail: "Access denied" }, { status })));
  expect(host.textContent).not.toContain(message.content);
  expect(host.textContent).not.toContain("Nội dung họp");
  expect(button(host, "Xác nhận")).toBeUndefined();
  expect(host.querySelector("textarea")?.disabled).toBe(true);
});

it("keeps the workspace available when the assistant is disabled", async () => {
  const { host } = await mount("/", (url) => url === "/api/assistant/capabilities"
    ? Response.json({ enabled: false, local_verified: false, model_ready: false, message: "" }) : undefined);
  expect(host.querySelector("h1")?.textContent).toBe("Tổng quan");
  expect(button(host, "Trợ lý Thanh Âm")).toBeUndefined();
  expect(requests.filter(entry => entry.url.startsWith("/api/assistant/")).map(entry => entry.url))
    .toEqual(["/api/assistant/capabilities"]);
});

it("opens the docked chat without blocking the workspace and returns focus on Escape", async () => {
  const { host } = await mount("/", capability);
  const bubble = button(host, "Trợ lý Thanh Âm")!;
  expect(bubble.closest("header")).toBeNull();
  expect(bubble.getAttribute("aria-expanded")).toBe("false");
  expect(host.querySelector("dialog")).toBeNull();

  await click(host, "Trợ lý Thanh Âm");
  const dialog = host.querySelector("dialog")!;
  const close = button(host, "Đóng trợ lý")!;
  expect(dialog.open).toBe(true);
  expect(dialog.getAttribute("aria-modal")).not.toBe("true");
  expect(bubble.getAttribute("aria-controls")).toBe(dialog.id);
  expect(bubble.getAttribute("aria-expanded")).toBe("true");
  expect(document.activeElement).toBe(close);

  await act(async () => close.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })));
  expect(host.querySelector("dialog")).toBeNull();
  expect(bubble.getAttribute("aria-expanded")).toBe("false");
  expect(document.activeElement).toBe(bubble);
});

it("renders the verified citation and confirms the server proposal with its ID", async () => {
  const { host } = await mount("/projects/prj-1", (url) => {
    if (url.startsWith("/api/assistant/conversations?")) return Response.json({ items: [project], total: 1 });
    if (url === "/api/assistant/conversations/project-a") return Response.json({ ...project, items: [{
      ...message,
      citations: [...message.citations, { source_id: "minutes-source-1", title: "Biên bản cuộc họp", kind: "minutes",
        quote: "Kết luận cuộc họp", project_id: "prj-1", media_file_id: "media-1", minutes_id: "minutes-1" }],
    }] });
    if (url === "/api/assistant/actions/action-1/confirm") return Response.json({ ...proposal, status: "SUCCEEDED" });
    if (url === "/api/projects/prj-1") return Response.json({ project_title: "Họp quý" });
    return capability(url);
  });
  await click(host, "Trợ lý Thanh Âm");
  expect(host.textContent).toContain("Dự án: Họp quý");
  expect(host.querySelector("dialog script")).toBeNull();
  expect(host.textContent).toContain(message.content);
  const links = [...host.querySelectorAll("dialog a")].map(link => link.getAttribute("href"));
  expect(links).toContain("/projects/prj-1?tab=transcript&media=media-1&t=1250");
  expect(links).toContain("/projects/prj-1?tab=minutes&media=media-1&minutes=minutes-1");
  expect(links.some(href => href?.includes("outside.test"))).toBe(false);
  expect(host.textContent).toContain("Họp năm");
  expect(requests.some(entry => entry.url.includes("/actions/"))).toBe(false);
  await click(host, "Xác nhận");
  expect(requests.filter(entry => entry.url === "/api/assistant/actions/action-1/confirm"))
    .toEqual([expect.objectContaining({ method: "POST", body: { request_id: expect.any(String) } })]);
  expect(host.textContent).toContain("Thành công");
});

it("aborts the old history request when the workspace changes project", async () => {
  let complete: (response: Response) => void = () => {};
  const pending = new Promise<Response>((resolve) => { complete = resolve; });
  const { host, router } = await mount("/", (url) => {
    if (url.endsWith("scope=SUPPORT")) return Response.json({ items: [support], total: 1 });
    if (url === "/api/assistant/conversations/support-a") return pending;
    if (url.includes("scope=PROJECT")) return Response.json({ items: [project], total: 1 });
    if (url === "/api/assistant/conversations/project-a") return Response.json({ ...project, items: [] });
    if (url === "/api/projects/prj-1") return Response.json({ project_title: "Họp quý" });
    return capability(url);
  });
  await click(host, "Trợ lý Thanh Âm");
  const old = requests.find(entry => entry.url === "/api/assistant/conversations/support-a");
  expect(old?.signal?.aborted).toBe(false);
  await act(async () => router.navigate("/projects/prj-1"));
  expect(old?.signal?.aborted).toBe(true);
  await act(async () => complete(Response.json({ ...support, items: [{ ...message, content: "Dữ liệu cũ" }] })));
  expect(host.textContent).toContain("Dự án: Họp quý");
  expect(host.textContent).not.toContain("Dữ liệu cũ");
});

it("shows authorized project names, source files, and job status from the server card", async () => {
  const { host } = await mount("/projects/prj-1", (url) => {
    if (url.includes("scope=PROJECT")) return Response.json({ items: [project], total: 1 });
    if (url === "/api/assistant/conversations/project-a") return Response.json({ ...project, items: [{
      ...message, content: "Kết quả kiểm tra", citations: [],
      cards: [{
        kind: "projects", checked_at: now, page: 2, total: 12,
        items: [{
          project_id: "prj-1", project_title: "Cuộc họp bộ phận", project_scope: "TEAM",
          project_type: "AUDIO", project_status_code: "PROCESSING",
        }],
        sources: [{ media_file_id: "media-1", file_name: "bản ghi.wav", media_kind_code: "ORIGINAL_AUDIO", duration_ms: 12000 }],
        jobs: [{ job_id: "job-1", job_status_code: "RUNNING", progress_percent: 50 }],
      }, {
        kind: "projects", checked_at: now, page: 1, total: 1,
        items: [{ project_id: "deleted-1", project_title: "Dự án đã xóa", project_scope: "PERSONAL",
          project_type: "AUDIO", project_status_code: "COMPLETED", deleted_at: now }],
      }, {
        kind: "action", action: { ...proposal, kind: "soft_delete_project", status: "SUCCEEDED",
          params: {}, result: { project_id: "deleted-1" } },
      }],
    }] });
    return capability(url);
  });
  await click(host, "Trợ lý Thanh Âm");
  const links = [...host.querySelectorAll("dialog a")].map(link => [link.textContent, link.getAttribute("href")]);
  expect(links).toContainEqual(["Cuộc họp bộ phận", "/projects/prj-1"]);
  expect(links).toContainEqual(["bản ghi.wav", "/projects/prj-1?tab=content&media=media-1"]);
  expect(links).toContainEqual(["Dự án đã xóa", "/projects?deleted=true"]);
  expect(links).toContainEqual(["Mở thùng rác", "/projects?deleted=true"]);
  expect(host.textContent).toContain("Trang 2 · Hiển thị 1 trong 12 dự án");
  expect(host.textContent).toContain("Đang xử lý · 50%");
});

it("retries a send with the same request ID after a lost response", async () => {
  let sends = 0;
  const { host } = await mount("/", (url) => {
    if (url.endsWith("scope=SUPPORT")) return Response.json({ items: [support], total: 1 });
    if (url === "/api/assistant/conversations/support-a") return Response.json({ ...support, items: [] });
    if (url.endsWith("/support-a/messages")) {
      if (++sends === 1) return Promise.reject(new TypeError("ECONNRESET secret path"));
      return Response.json({ ...support, items: [{ ...message, content: "Hướng dẫn đã tải", cards: [], citations: [] }] });
    }
    return capability(url);
  });
  await click(host, "Trợ lý Thanh Âm");
  await click(host, "Hướng dẫn upload");
  await click(host, "Gửi");
  expect(button(host, "Hướng dẫn")?.getAttribute("aria-expanded")).toBe("false");
  expect(host.textContent).not.toContain("ECONNRESET");
  await click(host, "Gửi lại tin nhắn");
  const bodies = requests.filter(entry => entry.url.endsWith("/support-a/messages")).map(entry => entry.body);
  expect(bodies).toEqual([
    { content: "Hướng dẫn upload", request_id: expect.any(String) },
    { content: "Hướng dẫn upload", request_id: expect.any(String) },
  ]);
  expect(bodies[0]).toEqual(bodies[1]);
  expect(host.textContent).toContain("Hướng dẫn đã tải");
});

it("clears a cached turn and its proposal when sending fails with lost access", async () => {
  let sends = 0;
  const { host } = await mount("/projects/prj-1", (url) => {
    if (url.includes("scope=PROJECT")) return Response.json({ items: [project], total: 1 });
    if (url.endsWith("scope=SUPPORT")) return Response.json({ items: [], total: 0 });
    if (url === "/api/assistant/conversations/project-a") return Response.json({ ...project, items: [] });
    if (url.endsWith("/project-a/messages")) {
      if (++sends === 1) return Response.json({ ...project, items: [message] });
      return Response.json({ detail: "Forbidden" }, { status: 403 });
    }
    return capability(url);
  });
  await click(host, "Trợ lý Thanh Âm");
  await click(host, "Tóm tắt biên bản");
  await click(host, "Gửi");
  expect(host.textContent).toContain(message.content);
  expect(button(host, "Xác nhận")).toBeDefined();
  const input = host.querySelector("textarea")!;
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(input, "Đọc thêm");
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
  await click(host, "Gửi");
  expect(host.textContent).toContain("quyền truy cập đã thay đổi");
  expect(host.textContent).not.toContain(message.content);
  expect(button(host, "Xác nhận")).toBeUndefined();
  expect(button(host, "Gửi lại tin nhắn")).toBeUndefined();
  const scope = host.querySelector<HTMLSelectElement>(".assistant-scope select")!;
  await act(async () => {
    scope.value = "SUPPORT";
    scope.dispatchEvent(new Event("change", { bubbles: true }));
  });
  expect(requests.some(entry => entry.url.endsWith("scope=SUPPORT"))).toBe(true);
  expect(button(host, "Hướng dẫn upload")).toBeDefined();
  expect(button(host, "Xác nhận")).toBeUndefined();
});

it("hides an inaccessible proposal until a fresh conversation is available", async () => {
  let detailRequests = 0;
  let complete: (response: Response) => void = () => {};
  const pending = new Promise<Response>((resolve) => { complete = resolve; });
  const { host } = await mount("/projects/prj-1", (url) => {
    if (url.includes("scope=PROJECT")) return Response.json({ items: [project], total: 1 });
    if (url === "/api/assistant/conversations/project-a") {
      return ++detailRequests === 1 ? Response.json({ ...project, items: [message] }) : pending;
    }
    if (url === "/api/assistant/actions/action-1/confirm") return Response.json({ detail: "Missing" }, { status: 404 });
    return capability(url);
  });
  await click(host, "Trợ lý Thanh Âm");
  await click(host, "Xác nhận");
  expect(host.textContent).not.toContain("Họp năm");
  expect(button(host, "Kiểm tra kết quả")).toBeUndefined();
  await click(host, "Thử lại");
  expect(host.textContent).not.toContain(message.content);
  await act(async () => complete(Response.json({ detail: "Missing" }, { status: 404 })));
  expect(host.textContent).toContain("quyền truy cập đã thay đổi");
  expect(button(host, "Xác nhận")).toBeUndefined();
});


it("loads history beyond fifty conversations, retries a failed page, and opens old content", async () => {
  const first = Array.from({ length: 50 }, (_, index) => ({ ...support,
    conversation_id: `history-${index}`, title: `History ${index}`, created_at: now }));
  const old = { ...support, conversation_id: "history-old", title: "Old conversation", created_at: now };
  let complete: (response: Response) => void = () => {};
  let pages = 0;
  const { host } = await mount("/", url => {
    if (url.includes("before_id=")) {
      pages++;
      if (pages === 1) return Promise.resolve(Response.json({ detail: "unavailable" }, { status: 503 }));
      return new Promise<Response>(resolve => { complete = resolve; });
    }
    if (url.includes("scope=SUPPORT")) return Response.json({ items: first, total: 51,
      next_cursor: { created_at: now, conversation_id: "history-49" } });
    if (url === "/api/assistant/conversations/history-0") return Response.json({ ...first[0], items: [] });
    if (url === "/api/assistant/conversations/history-old") return Response.json({ ...old,
      items: [{ ...message, content: "Content older than fifty conversations", citations: [], cards: [] }] });
    return capability(url);
  });
  await click(host, "Trợ lý Thanh Âm");
  expect(host.querySelectorAll(".assistant-history option")).toHaveLength(50);
  await click(host, "Tải thêm hội thoại");
  expect(host.textContent).toContain("Không thể tải thêm hội thoại");
  expect(host.querySelectorAll(".assistant-history option")).toHaveLength(50);
  await click(host, "Thử tải thêm lại");
  expect(button(host, "Đang tải hội thoại…")?.disabled).toBe(true);
  await act(async () => complete(Response.json({ items: [first[49], old], total: 51, next_cursor: null })));
  expect(host.querySelectorAll(".assistant-history option")).toHaveLength(51);
  expect(button(host, "Tải thêm hội thoại")).toBeUndefined();
  expect(host.textContent).toContain("Đã tải hết hội thoại");
  const select = host.querySelector<HTMLSelectElement>(".assistant-history select")!;
  await act(async () => { select.value = "history-old"; select.dispatchEvent(new Event("change", { bubbles: true })); });
  expect(host.textContent).toContain("Content older than fifty conversations");
  const pageRequests = requests.filter(entry => entry.url.includes("before_id="));
  expect(pageRequests[0].url).toBe(pageRequests[1].url);
  expect(new URL(pageRequests[0].url, "http://test").searchParams.get("order")).toBe("created");
});

it("ignores a pending history page after scope changes", async () => {
  let complete: (response: Response) => void = () => {};
  const { host } = await mount("/projects/prj-1", url => {
    if (url.includes("before_id=")) return new Promise<Response>(resolve => { complete = resolve; });
    if (url.includes("scope=PROJECT")) return Response.json({ items: [project], total: 51,
      next_cursor: { created_at: now, conversation_id: project.conversation_id } });
    if (url.includes("scope=SUPPORT")) return Response.json({ items: [support], total: 1, next_cursor: null });
    if (url === "/api/assistant/conversations/project-a") return Response.json({ ...project, items: [] });
    if (url === "/api/assistant/conversations/support-a") return Response.json({ ...support, items: [] });
    return capability(url);
  });
  await click(host, "Trợ lý Thanh Âm");
  await click(host, "Tải thêm hội thoại");
  const pending = requests.find(entry => entry.url.includes("before_id="))!;
  const scope = host.querySelector<HTMLSelectElement>(".assistant-scope select")!;
  await act(async () => { scope.value = "SUPPORT"; scope.dispatchEvent(new Event("change", { bubbles: true })); });
  expect(pending.signal?.aborted).toBe(true);
  await act(async () => complete(Response.json({ items: [{ ...project, title: "Private old project" }], total: 51, next_cursor: null })));
  expect(host.textContent).not.toContain("Private old project");
  expect(host.querySelectorAll(".assistant-history option")).toHaveLength(1);
});


it("opens practical guides above existing messages and keeps chat usable", async () => {
  const { host } = await mount("/", url => {
    if (url.includes("scope=SUPPORT")) return Response.json({ items: [support], total: 1 });
    if (url.endsWith("/support-a")) return Response.json({ ...support, items: [{ ...message, content: "Tin nhắn cũ", cards: [], citations: [] }] });
    return capability(url);
  });
  await click(host, "Trợ lý Thanh Âm");
  expect(host.querySelector("dialog")?.textContent).toContain("Trợ lý miễn phí");
  expect(button(host, "Hướng dẫn")?.getAttribute("aria-expanded")).toBe("true");
  const log = host.querySelector<HTMLElement>(".assistant-log")!;
  Object.defineProperty(log, "scrollHeight", { configurable: true, value: 2000 });
  await click(host, "Tải tệp và ghi âm");
  expect(log.textContent).toContain("Trong Nội dung, tải tệp hoặc ghi âm.");
  expect(log.textContent).toContain("Tin nhắn cũ");
  expect(log.scrollTop).toBe(0);
  expect(host.querySelector("textarea")?.disabled).toBe(false);
  expect([...host.querySelectorAll("dialog a")].map(a => a.getAttribute("href"))).toContain("/projects");
  expect(host.querySelector("dialog")?.textContent).not.toContain("Tư vấn gói nạp");
  expect(host.querySelector('dialog a[href="/payments"]')).toBeNull();
  await click(host, "Hướng dẫn");
  expect(button(host, "Hướng dẫn")?.getAttribute("aria-expanded")).toBe("false");
  expect(log.scrollTop).toBe(2000);
  await click(host, "Hướng dẫn");
  expect(log.scrollTop).toBe(0);
});

it("navigates guides to the current project tab and closes the assistant", async () => {
  const { host, router } = await mount("/projects/prj-1", capability);
  await click(host, "Trợ lý Thanh Âm");
  await click(host, "Tải tệp và ghi âm");
  const link = [...host.querySelectorAll<HTMLAnchorElement>("dialog a")].find(a => a.getAttribute("href") === "/projects/prj-1?tab=content");
  expect(link).toBeDefined();
  await act(async () => link?.click());
  expect(router.state.location.pathname + router.state.location.search).toBe("/projects/prj-1?tab=content");
  expect(host.querySelector("dialog")).toBeNull();
});

it("keeps guides available when the model is unavailable without offering billing", async () => {
  const { host } = await mount("/", url => url === "/api/assistant/capabilities"
    ? Response.json({ enabled: true, model_ready: false, local_verified: false, message: "" }) : undefined);
  await click(host, "Trợ lý Thanh Âm");
  await click(host, "Bắt đầu với dự án");
  expect(host.textContent).toContain("Mở Dự án và chọn Tạo dự án.");
  expect(host.querySelector('dialog a[href="/payments"]')).toBeNull();
});

it("loads and retries guides independently of the chat", async () => {
  let complete: (response: Response) => void = () => {};
  let attempts = 0;
  const { host } = await mount("/", url => {
    if (url === "/api/assistant/guides") {
      if (++attempts === 1) return new Promise<Response>(resolve => { complete = resolve; });
      return Response.json(guides);
    }
    return capability(url);
  });
  await click(host, "Trợ lý Thanh Âm");
  expect(host.textContent).toContain("Đang tải hướng dẫn");
  expect(host.querySelector("textarea")?.disabled).toBe(false);
  await act(async () => complete(Response.json({ detail: "failed" }, { status: 503 })));
  expect(host.textContent).toContain("Không thể tải hướng dẫn");
  expect(host.querySelector("textarea")?.disabled).toBe(false);
  await click(host, "Tải lại hướng dẫn");
  await click(host, "Bắt đầu với dự án");
  expect(host.textContent).toContain("Đặt tên rồi lưu dự án.");
});


it("replaces the guide menu with selected steps and lets users choose another guide", async () => {
  const { host } = await mount("/", capability);
  await click(host, "Trợ lý Thanh Âm");
  await click(host, "Bắt đầu với dự án");
  const panel = host.querySelector('[aria-label="Hướng dẫn sử dụng"]')!;
  expect(panel.querySelector("h3")?.textContent).toBe("Bắt đầu với dự án");
  expect(panel.querySelector("ol")?.textContent).toContain("Mở Dự án và chọn Tạo dự án.");
  expect(button(host, "Tải tệp và ghi âm")).toBeUndefined();
  expect(panel.querySelectorAll("h3, h4")).toHaveLength(1);
  await click(host, "Chọn hướng dẫn khác");
  expect(panel.querySelector("ol")).toBeNull();
  await click(host, "Tải tệp và ghi âm");
  expect(panel.querySelector("ol")?.textContent).toContain("Trong Nội dung, tải tệp hoặc ghi âm.");
});

it("renames a conversation, edits a sent message, and downloads message attachments", async () => {
  const download = vi.spyOn(api, "download").mockResolvedValue(undefined);
  let title = support.title;
  const userMessage = { ...message, role: "user" as const, content: "Tin nhắn ban đầu", citations: [], cards: [],
    attachment: { file_name: "ghi-chu.txt", size: 12 }, edited: false };
  const url = "/api/assistant/conversations/support-a";
  const { host } = await mount("/", (path, method) => {
    const request = requests.at(-1)!;
    if (path.startsWith("/api/assistant/conversations?")) return Response.json({ items: [{ ...support, title }], total: 1 });
    if (path === url && method === "PATCH") title = (request.body as { title: string }).title;
    if (path === url + "/messages/reply-1" && method === "PATCH") {
      userMessage.content = (request.body as { content: string }).content;
      userMessage.edited = true;
    }
    if (path === url || path.startsWith(url + "/messages/")) return Response.json({ ...support, title, items: [userMessage] });
    return capability(path);
  });
  const change = async (field: HTMLInputElement | HTMLTextAreaElement, value: string) => act(() => {
    Object.getOwnPropertyDescriptor(Object.getPrototypeOf(field), "value")!.set!.call(field, value);
    field.dispatchEvent(new Event("input", { bubbles: true }));
  });
  await click(host, "Trợ lý Thanh Âm");
  await click(host, "Đổi tên hội thoại");
  await change(host.querySelector(".assistant-edit input")!, "Ghi chú tuần");
  await click(host, "Lưu");
  expect(host.querySelector(".assistant-history option")?.textContent).toContain("Ghi chú tuần");
  await click(host, "Sửa tin nhắn");
  await change(host.querySelector(".assistant-edit textarea")!, "Tin đã sửa");
  await click(host, "Lưu");
  expect(host.querySelector(".assistant-log")?.textContent).toContain("Tin đã sửa");
  expect(host.querySelector(".assistant-log")?.textContent).toContain("Đã chỉnh sửa");
  await click(host, "ghi-chu.txt");
  expect(download).toHaveBeenCalledWith("/assistant/conversations/support-a/messages/reply-1/attachment", "ghi-chu.txt");
  download.mockRestore();
});
