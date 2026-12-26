// @vitest-environment happy-dom
import { act, useState } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, expect, it, vi } from "vitest";
import { Modal } from "./components";
import { NoticeProvider, useNotice } from "./NoticeProvider";

(globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;
let root: ReturnType<typeof createRoot>;
afterEach(async () => {
  if (root) await act(() => root.unmount());
  document.body.innerHTML = "";
});
async function mount(children: React.ReactNode) {
  const host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  await act(async () => root.render(children));
  return host;
}
it("keeps a modal open when its padding is clicked and closes on its backdrop", async () => {
  const close = vi.fn();
  const host = await mount(<Modal title="Edit" onClose={close}><input aria-label="Name" /></Modal>);
  const dialog = host.querySelector("dialog")!;
  dialog.getBoundingClientRect = () => ({ left: 100, right: 500, top: 100, bottom: 400 } as DOMRect);
  await act(() => dialog.dispatchEvent(new MouseEvent("click", { bubbles: true, clientX: 110, clientY: 110 })));
  expect(close).not.toHaveBeenCalled();
  await act(() => dialog.dispatchEvent(new MouseEvent("click", { bubbles: true, clientX: 50, clientY: 50 })));
  expect(close).toHaveBeenCalledOnce();
});
it("keeps notifications inside the active modal and visible after it closes", async () => {
  function Content() {
    const notify = useNotice();
    const [open, setOpen] = useState(true);
    return open ? <Modal title="Edit" onClose={() => setOpen(false)}>
      <button onClick={() => notify("Save failed", true)}>Save</button>
    </Modal> : <p>Closed</p>;
  }
  const host = await mount(<NoticeProvider><Content /></NoticeProvider>);
  const save = Array.from(host.querySelectorAll<HTMLButtonElement>("dialog button")).find(button => button.textContent === "Save")!;
  await act(() => save.click());
  expect(host.querySelector('dialog [role="alert"]')?.textContent).toContain("Save failed");
  await act(() => host.querySelector<HTMLButtonElement>('[aria-label="Đóng hộp thoại"]')!.click());
  expect(host.querySelector('[role="alert"]')?.textContent).toContain("Save failed");
});
