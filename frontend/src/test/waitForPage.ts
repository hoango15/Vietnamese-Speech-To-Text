import { act } from "react";
import { expect, vi } from "vitest";

// Lazy route imports resolve outside the initial render's microtask queue.
export async function waitForPage(host: ParentNode, title?: string) {
  await vi.waitFor(async () => {
    await act(async () => {});
    const heading = host.querySelector("h1");
    expect(heading).not.toBeNull();
    if (title) expect(heading!.textContent).toBe(title);
  }, { timeout: 4000 });
}
