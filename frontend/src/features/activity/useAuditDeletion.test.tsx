// @vitest-environment happy-dom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { useAuditDeletion } from "./useAuditDeletion";

(globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;
let root: ReturnType<typeof createRoot>;
let deletion: ReturnType<typeof useAuditDeletion>;
const reload = vi.fn();
const fetchRequest = vi.fn<typeof fetch>();

beforeEach(async () => {
  reload.mockReset();
  fetchRequest.mockReset().mockResolvedValue(new Response(null, { status: 204 }));
  vi.stubGlobal("fetch", fetchRequest);
  vi.stubGlobal("confirm", vi.fn().mockReturnValue(true));
  function Harness() { deletion = useAuditDeletion(reload); return null; }
  const host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  await act(() => root.render(<Harness />));
});

afterEach(async () => {
  await act(() => root.unmount());
  document.body.innerHTML = "";
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

it("does not delete or reload when confirmation is declined", async () => {
  vi.mocked(window.confirm).mockReturnValue(false);
  await act(async () => { await deletion.remove(); });
  expect(fetchRequest).not.toHaveBeenCalled();
  expect(reload).not.toHaveBeenCalled();
});

it("restricts bulk deletion to encoded search filters across every page", async () => {
  const filters = new URLSearchParams({ q: "Alice & Bob", entity: "project/file", action: "update+delete", page: "3", page_size: "20", user_id: "someone" });
  await act(async () => { await deletion.remove(undefined, filters); });
  expect(fetchRequest).toHaveBeenCalledExactlyOnceWith(
    "/api/audit-logs?q=Alice+%26+Bob&entity=project%2Ffile&action=update%2Bdelete",
    expect.objectContaining({ method: "DELETE" }),
  );
  expect(reload).toHaveBeenCalledOnce();
});

it("deletes only the encoded id even when filters are supplied", async () => {
  await act(async () => { await deletion.remove("log/1", new URLSearchParams({ q: "Alice" })); });
  expect(fetchRequest).toHaveBeenCalledExactlyOnceWith(
    "/api/audit-logs/log%2F1", expect.objectContaining({ method: "DELETE" }),
  );
  expect(reload).toHaveBeenCalledOnce();
});

it("does not reload when deletion fails", async () => {
  fetchRequest.mockResolvedValue(new Response(JSON.stringify({ detail: "Forbidden" }), { status: 403 }));
  await act(async () => { await deletion.remove("log-1"); });
  expect(fetchRequest).toHaveBeenCalledOnce();
  expect(reload).not.toHaveBeenCalled();
  expect(deletion.busy).toBe(false);
});
