// @vitest-environment happy-dom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, expect, it, vi } from "vitest";
import { NoticeProvider } from "../../shared/ui/NoticeProvider";
import { GlossaryCsvTools } from "./GlossaryCsvTools";
import { glossaryToCsv } from "./local-csv";
import { parseGlossaryCsv } from "./local-csv-import";

(globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;
const roots: ReturnType<typeof createRoot>[] = [];
afterEach(async () => {
  for (const root of roots) await act(() => root.unmount());
  roots.length = 0;
  document.body.innerHTML = "";
  vi.unstubAllGlobals();
});
async function mount(canImport = true, save: (body: unknown) => Response = () => Response.json({})) {
  vi.stubGlobal("fetch", async (_path: string, options: RequestInit) => save(JSON.parse(String(options.body))));
  const host = document.createElement("div"); document.body.append(host);
  const root = createRoot(host); roots.push(root);
  const terms = [{ canonical_text: "Alpha", aliases: ["A"] }];
  await act(() => root.render(<NoticeProvider><GlossaryCsvTools glossaryId="g1" terms={terms} visibleTerms={terms}
    canImport={canImport} ready reload={() => {}} /></NoticeProvider>));
  return host;
}
async function choose(host: HTMLElement, text: string, size?: number) {
  const control = host.querySelector<HTMLInputElement>('input[type="file"]')!;
  const file = new File([text], "terms.csv", { type: "text/csv" });
  if (size !== undefined) Object.defineProperty(file, "size", { value: size });
  Object.defineProperty(control, "files", { configurable: true, value: [file] });
  await act(() => control.dispatchEvent(new Event("change", { bubbles: true })));
}
function button(host: HTMLElement, text: string) {
  return [...host.querySelectorAll<HTMLButtonElement>("button")].find(item => item.textContent === text);
}

it("previews workspace aliases and skips existing terms before confirmed writes", async () => {
  const saved: unknown[] = [];
  const host = await mount(true, body => { saved.push(body); return Response.json({}); });
  await choose(host, 'canonical_text,aliases\nAlpha,[]\nBeta,"[""B,eta""]"');
  expect(saved).toEqual([]);
  expect(host.textContent).toContain("1 thuật ngữ đã có");
  await act(() => button(host, "Nhập 1 thuật ngữ")!.click());
  await vi.waitFor(() => expect(saved).toEqual([{ canonical_text: "Beta", aliases: ["B,eta"] }]));
});

it("keeps read-only workspace exports available without import controls", async () => {
  const host = await mount(false);
  expect(button(host, "Xuất CSV đang hiển thị")).toBeDefined();
  expect(host.querySelector('input[type="file"]')).toBeNull();
});

it("stops a partial workspace import without silently retrying a possibly saved row", async () => {
  const saved: unknown[] = [];
  const host = await mount(true, body => {
    saved.push(body);
    return saved.length === 1 ? Response.json({}) : Response.json({ detail: "Unavailable" }, { status: 503 });
  });
  await choose(host, "canonical_text,aliases\nBeta,[]\nGamma,[]\nDelta,[]");
  await act(() => button(host, "Nhập 3 thuật ngữ")!.click());
  await vi.waitFor(() => expect(host.querySelector('[role="alert"]')?.textContent).toContain("Đã nhập 1/3"));
  expect(saved).toHaveLength(2);
  expect(button(host, "Nhập 3 thuật ngữ")).toBeUndefined();
});

it("rejects oversized workspace CSV before writes", async () => {
  const saved: unknown[] = [];
  const host = await mount(true, body => { saved.push(body); return Response.json({}); });
  await choose(host, "canonical_text,aliases\nBeta,[]", 1024 * 1024 + 1);
  expect(host.querySelector('[role="alert"]')?.textContent).toContain("1 MiB");
  expect(saved).toEqual([]);
});

it.each(["-alpha", "=1+1", "\t@SUM(A1)", "'-alpha", "'normal"])("preserves protected workspace term %j when exporting and importing", canonical_text => {
  const source = [{ canonical_text, aliases: ["A, B", "one\ntwo"] }];
  expect(parseGlossaryCsv(glossaryToCsv(source))).toEqual([{ canonical_text, aliases: ["A, B", "one\ntwo"] }]);
});
