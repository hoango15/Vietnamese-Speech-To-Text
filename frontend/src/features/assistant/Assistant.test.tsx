// @vitest-environment happy-dom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { createMemoryRouter, RouterProvider } from "react-router-dom";
import { afterEach, expect, it, vi } from "vitest";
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
    const body = options.body instanceof FormData ? options.body : options.body ? JSON.parse(String(options.body)) : null;
    requests.push({ url, method, body, signal: options.signal });
    return await respond(url, method) ?? Response.json({ items: [], total: 0 });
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

it("renames a conversation and edits a sent message with a text-only composer", async () => {
  let title = support.title;
  const userMessage = { ...message, role: "user", content: "Tin nhắn ban đầu", citations: [], cards: [] };
  const items = [userMessage];
  const url = "/api/assistant/conversations/support-a";
  const { host } = await mount("/", (path, method) => {
    const request = requests.at(-1)!;
    if (path.startsWith("/api/assistant/conversations?")) return Response.json({ items: [{ ...support, title }] });
    if (path === url && method === "PATCH") title = (request.body as { title: string }).title;
    if (path === url + "/messages/reply-1") userMessage.content = (request.body as { content: string }).content;
    if (path === url || path.startsWith(url + "/messages/")) return Response.json({ ...support, title, items });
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
  expect(host.querySelector('.assistant-composer input[type="file"]')).toBeNull();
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
  expect(links).toContain("/projects/prj-1?tab=content&media=media-1&at=1250");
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

it("answers upload questions locally and returns to the conversation", async () => {
  const { host } = await mount("/", capability);
  await click(host, "Trợ lý Thanh Âm");
  await click(host, "Hướng dẫn upload");
  await click(host, "Gửi");
  expect(host.querySelector(".guide-chat ol")?.textContent).toContain("Xử lý sau khi tải lên");
  expect(host.querySelector(".guide-chat a")?.getAttribute("href")).toBe("/projects");
  expect(requests.some(r => r.method === "POST")).toBe(false);
  expect(button(host, "Hướng dẫn")?.getAttribute("aria-pressed")).toBe("true");
  await click(host, "Trò chuyện");
  expect(host.querySelector(".guide-chat")).toBeNull();
  await click(host, "Hướng dẫn");
  expect(host.querySelector(".guide-chat ol")?.textContent).toContain("Xử lý sau khi tải lên");
  await click(host, "Trò chuyện");
  expect(button(host, "Hướng dẫn upload")).toBeDefined();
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
  await click(host, "Tư vấn gói nạp cho 30 giờ");
  await click(host, "Gửi");
  expect(host.textContent).not.toContain("ECONNRESET");
  await click(host, "Gửi lại tin nhắn");
  const bodies = requests.filter(entry => entry.url.endsWith("/support-a/messages")).map(entry => entry.body);
  expect(bodies).toEqual([
    { content: "Tư vấn gói nạp cho 30 giờ", request_id: expect.any(String) },
    { content: "Tư vấn gói nạp cho 30 giờ", request_id: expect.any(String) },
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
  expect(host.textContent).toContain("Không thể mở hội thoại");
  expect(button(host, "Xác nhận")).toBeUndefined();
});

it("previews upload choices and resets irrelevant fields for OCR", async () => {
  const { host } = await mount("/", capability);
  await click(host, "Trợ lý Thanh Âm");
  await click(host, "Hướng dẫn");
  expect(host.textContent).not.toContain("Kiểm tra tài khoản và phân quyền");
  expect(host.querySelector(".assistant-panel:not([hidden]) .assistant-composer")).toBeNull();
  const box = host.querySelector(".help-practice")!;
  const options = box.querySelectorAll<HTMLInputElement>("input[type=checkbox]");
  await act(async () => options[2].click());
  expect(box.textContent).toContain("Chỉ chọn TXT hay phụ đề chưa đủ");
  const select = box.querySelector("select")!;
  await act(async () => {
    select.value = "3";
    select.dispatchEvent(new Event("change", { bubbles: true }));
  });
  expect(box.querySelectorAll("input[type=checkbox]")).toHaveLength(2);
  expect(box.textContent).toContain("Dự kiến có văn bản OCR");
  await act(async () => box.querySelectorAll<HTMLInputElement>("input")[1].click());
  expect(box.textContent).toContain("Tích Văn bản OCR");
  await act(async () => box.querySelector<HTMLInputElement>("input")!.click());
  expect(box.textContent).toContain("Chỉ lưu tệp nguồn");
});


