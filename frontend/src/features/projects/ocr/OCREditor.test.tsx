// @vitest-environment happy-dom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { createMemoryRouter, RouterProvider } from "react-router-dom";
import { afterEach, expect, it, vi } from "vitest";
import { OCREditor } from "./OCREditor";
import type { Project } from "../../../shared/types";

(globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;
let root: ReturnType<typeof createRoot>;
afterEach(async () => { if (root) await act(() => root.unmount()); document.body.innerHTML = ""; vi.unstubAllGlobals(); });

it("locks OCR editing and reload while a save is pending", async () => {
  let finish!: (response: Response) => void;
  const response = new Promise<Response>(resolve => { finish = resolve; });
  const value = { ocr_document_id: "o1", project_id: "p1", revision: 1, language_code: "vi", text: "Source text", created_at: "2026-11-05T00:00:00Z" };
  vi.stubGlobal("fetch", async (url: string, init: RequestInit = {}) => {
    if (init.method === "PATCH") return response;
    if (url.endsWith("/versions")) return Response.json({ items: [], total: 0 });
    return Response.json(value);
  });
  const host = document.createElement("div"); document.body.append(host); root = createRoot(host);
  const router = createMemoryRouter([{ path: "*", element: <OCREditor project={{ project_id: "p1", can_edit: true } as Project} reportDirty={() => {}} /> }]);
  await act(async () => root.render(<RouterProvider router={router} />));
  const input = host.querySelector<HTMLTextAreaElement>("#ocr-text")!;
  await act(() => {
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(input, "Edited text");
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
  const save = [...host.querySelectorAll<HTMLButtonElement>("button")].find(button => button.textContent === "Lưu")!;
  await act(() => save.click());
  expect(input.readOnly).toBe(true);
  expect(host.querySelector<HTMLButtonElement>('[aria-label="Cập nhật OCR"]')!.disabled).toBe(true);
  await act(async () => finish(Response.json({ ...value, text: "Edited text", revision: 2 })));
  expect(input.readOnly).toBe(false);
  expect(input.value).toBe("Edited text");
});
