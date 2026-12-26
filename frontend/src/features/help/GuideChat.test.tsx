// @vitest-environment happy-dom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { MemoryRouter } from "react-router-dom";
import { afterEach, expect, it, vi } from "vitest";
import { Assistant } from "../assistant/Assistant";

(globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;
let root: ReturnType<typeof createRoot> | undefined;
afterEach(async () => { await act(() => root?.unmount()); document.body.innerHTML = ""; vi.unstubAllGlobals(); });
it("adds offline upload practice without replacing server guides or sending a chat request", async () => {
  const writes: string[] = [];
  vi.stubGlobal("fetch", async (path: string, options: RequestInit = {}) => {
    if (options.method && options.method !== "GET") writes.push(path);
    return Response.json(path === "/api/assistant/capabilities" ? { enabled: true, model_ready: true }
      : path === "/api/assistant/guides" ? { chat_free: true, items: [{ source_id: "upload", title: "Server upload guide", steps: ["Choose a source file"], page: "projects" }] }
      : { items: [], total: 0 });
  });
  const host = document.createElement("div"); document.body.append(host); root = createRoot(host);
  await act(async () => root!.render(<MemoryRouter><Assistant /></MemoryRouter>));
  await act(async () => host.querySelector<HTMLButtonElement>('[aria-label="Trợ lý Thanh Âm"]')!.click());
  const help = [...host.querySelectorAll<HTMLButtonElement>("button")].find(button => button.textContent === "Hướng dẫn thao tác");
  expect(help).toBeDefined();
  await act(() => help!.click());
  expect(host.textContent).toContain("Thử tích ô theo 5 tình huống tải tệp");
  expect(host.textContent).toContain("Server upload guide");
  expect(writes).toEqual([]);
});
