// @vitest-environment happy-dom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { createMemoryRouter, RouterProvider } from "react-router-dom";
import { afterEach, expect, it, vi } from "vitest";
import { MinutesEditor } from "./MinutesEditor";
import { NoticeProvider } from "../../../shared/ui/NoticeProvider";
import type { Minutes, Project } from "../../../shared/types";

(globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;
let root: ReturnType<typeof createRoot>;
const current: Minutes = {
  minutes_id: "current", project_id: "p1", media_file_id: "source-a",
  meeting_title: "Current meeting", meeting_date: "2026-11-20", meeting_time: "09:30",
  participants: ["Lan"], notes_text: "Original notes", summary_text: "Summary",
  version_no: 2, llm_model_name: "", topics: [], decisions: [], action_items: [], created_at: "2026-11-20",
};
afterEach(async () => {
  if (root) await act(() => root.unmount());
  document.body.innerHTML = "";
  vi.unstubAllGlobals();
});
async function mount(fetcher: (url: string, init: RequestInit) => Response | Promise<Response>, minutesId?: string) {
  vi.stubGlobal("fetch", (url: string, init: RequestInit = {}) => fetcher(url, init));
  const host = document.createElement("div"); document.body.append(host); root = createRoot(host);
  const onSelect = vi.fn(), reportDirty = vi.fn();
  const router = createMemoryRouter([{ path: "*", element: <NoticeProvider><MinutesEditor
    project={{ project_id: "p1", can_edit: true } as Project} mediaId="source-a" minutesId={minutesId}
    seek={() => {}} reportDirty={reportDirty} onSelect={onSelect} /></NoticeProvider> }]);
  await act(async () => root.render(<RouterProvider router={router} />));
  return { host, onSelect, reportDirty };
}
function baseline(url: string) {
  return Response.json(url.includes("/latest") || url === "/api/minutes/current" ? current
    : url.includes("/capabilities") ? { llm: false } : { items: [], total: 0 });
}
async function edit(host: HTMLElement, selector: string, value: string) {
  const input = host.querySelector<HTMLInputElement | HTMLTextAreaElement>(selector)!;
  expect(input).not.toBeNull();
  await act(() => {
    const prototype = input instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
    Object.getOwnPropertyDescriptor(prototype, "value")!.set!.call(input, value);
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
}
async function submit(host: HTMLElement) {
  await act(async () => host.querySelector("form")!.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })));
}
async function generate(host: HTMLElement) {
  await act(async () => host.querySelector<HTMLButtonElement>(".row-actions .button")!.click());
}
async function openHistory(host: HTMLElement) {
  await act(async () => host.querySelector<HTMLButtonElement>(".row-actions .icon-button")!.click());
}

it("preserves edited meeting metadata after a failed save and retries the same draft", async () => {
  const bodies: unknown[] = [];
  const { host, onSelect, reportDirty } = await mount((url, init) => {
    if (init.method !== "PATCH") return baseline(url);
    const body = JSON.parse(String(init.body)); bodies.push(body);
    return bodies.length === 1 ? Response.json({ detail: "Save unavailable" }, { status: 503 })
      : Response.json({ ...current, ...body, minutes_id: "saved" });
  });
  await edit(host, "fieldset input", "Edited meeting");
  await edit(host, 'input[type="time"]', "14:15");
  await edit(host, "fieldset textarea", "Lan\nMinh");
  await edit(host, ".minutes-form fieldset:last-of-type > label:last-child textarea", "Draft notes");
  await submit(host);
  expect(document.querySelector('[role="alert"]')?.textContent).toContain("Save unavailable");
  expect(host.querySelector<HTMLInputElement>("fieldset input")?.value).toBe("Edited meeting");
  expect(reportDirty).toHaveBeenLastCalledWith(true);
  expect(onSelect).not.toHaveBeenCalled();
  await submit(host);
  expect(bodies).toHaveLength(2);
  expect(bodies[1]).toEqual(bodies[0]);
  expect(bodies[1]).toMatchObject({ meeting_title: "Edited meeting", meeting_time: "14:15", participants: ["Lan", "Minh"], notes_text: "Draft notes" });
  expect(onSelect).toHaveBeenCalledWith("saved");
  expect(reportDirty).toHaveBeenLastCalledWith(false);
});

it("preserves a draft after generation fails and allows generation retry", async () => {
  let attempts = 0;
  vi.stubGlobal("confirm", vi.fn(() => true));
  const { host, onSelect, reportDirty } = await mount((url, init) => init.method === "POST"
    ? ++attempts === 1 ? Response.json({ detail: "Generation unavailable" }, { status: 503 })
      : Response.json({ ...current, minutes_id: "generated", meeting_title: "Generated meeting" }) : baseline(url));
  await edit(host, "fieldset input", "Draft meeting");
  await generate(host);
  expect(document.querySelector('[role="alert"]')?.textContent).toContain("Generation unavailable");
  expect(host.querySelector<HTMLInputElement>("fieldset input")?.value).toBe("Draft meeting");
  expect(reportDirty).toHaveBeenLastCalledWith(true);
  expect(onSelect).not.toHaveBeenCalled();
  await generate(host);
  expect(onSelect).toHaveBeenCalledWith("generated");
  expect(host.querySelector<HTMLInputElement>("fieldset input")?.value).toBe("Generated meeting");
});

it.each(["PATCH", "POST"].flatMap(method => [{ method, foreign: { project_id: "other-project" } }, { method, foreign: { media_file_id: "other-source" } }]))("rejects a foreign result from $method without replacing the draft ($foreign)", async ({ method, foreign }) => {

    vi.stubGlobal("confirm", () => true);
    const { host, onSelect, reportDirty } = await mount((url, init) => init.method === method
      ? Response.json({ ...current, ...foreign, minutes_id: "foreign", meeting_title: "Foreign meeting" }) : baseline(url));
    await edit(host, "fieldset input", "Draft meeting");
    if (method === "PATCH") await submit(host); else await generate(host);
    expect(host.querySelector<HTMLInputElement>("fieldset input")?.value).toBe("Draft meeting");
    expect(onSelect).not.toHaveBeenCalled();
    expect(reportDirty).toHaveBeenLastCalledWith(true);
    expect(document.querySelector('[role="alert"]')).not.toBeNull();

});

it("filters foreign history entries while retaining legacy unbound minutes", async () => {
  const items = [
    { ...current, minutes_id: "valid", meeting_title: "Valid history" },
    { ...current, minutes_id: "legacy", media_file_id: null, meeting_title: "Legacy history" },
    { ...current, minutes_id: "foreign-project", project_id: "p2", meeting_title: "Foreign project history" },
    { ...current, minutes_id: "foreign-source", media_file_id: "source-b", meeting_title: "Foreign source history" },
  ];
  const { host } = await mount((url) => url.includes("/minutes?") ? Response.json({ items, total: items.length }) : baseline(url));
  await openHistory(host);
  const dialog = document.querySelector('dialog')!;
  expect(dialog.textContent).toContain("Valid history");
  expect(dialog.textContent).toContain("Legacy history");
  expect(dialog.textContent).not.toContain("Foreign project history");
  expect(dialog.textContent).not.toContain("Foreign source history");
});

it("confirms dirty history selection and closes the modal only after acceptance", async () => {
  const confirm = vi.fn(() => false); vi.stubGlobal("confirm", confirm);
  const { host, onSelect } = await mount(url => url.includes("/minutes?")
    ? Response.json({ items: [{ ...current, minutes_id: "old", meeting_title: "Old meeting" }], total: 1 }) : baseline(url));
  await edit(host, "fieldset input", "Draft meeting");
  await openHistory(host);
  await act(() => document.querySelector<HTMLButtonElement>('.version-list button')!.click());
  expect(confirm).toHaveBeenCalledOnce();
  expect(onSelect).not.toHaveBeenCalled();
  expect(document.querySelector('dialog')).not.toBeNull();
  expect(host.querySelector<HTMLInputElement>("fieldset input")?.value).toBe("Draft meeting");
  confirm.mockReturnValue(true);
  await act(() => document.querySelector<HTMLButtonElement>('.version-list button')!.click());
  expect(onSelect).toHaveBeenCalledWith("old");
  expect(document.querySelector('dialog')).toBeNull();
});

it("allows generation when latest minutes do not exist", async () => {
  const { host, onSelect } = await mount((url, init) => init.method === "POST"
    ? Response.json({ ...current, minutes_id: "generated" }) : url.includes("/latest")
      ? Response.json({ detail: "No minutes" }, { status: 404 }) : baseline(url));
  expect(document.querySelector('[role="alert"]')).toBeNull();
  await generate(host);
  expect(onSelect).toHaveBeenCalledWith("generated");
  expect(host.querySelector<HTMLInputElement>("fieldset input")?.value).toBe("Current meeting");
});

it("shows an explicit missing version error and retries that version", async () => {
  let attempts = 0;
  const { host } = await mount(url => url === "/api/minutes/current"
    ? ++attempts === 1 ? Response.json({ detail: "Version missing" }, { status: 404 }) : Response.json(current)
    : baseline(url), "current");
  expect(document.querySelector('[role="alert"]')?.textContent).toContain("Version missing");
  await act(async () => document.querySelector<HTMLButtonElement>('.error-box button')!.click());
  expect(attempts).toBe(2);
  expect(host.querySelector<HTMLInputElement>("fieldset input")?.value).toBe("Current meeting");
});

it.each(["latest", "capabilities"])("disables generation while initial %s is pending", async pending => {
  let finish!: (response: Response) => void;
  const response = new Promise<Response>(resolve => { finish = resolve; });
  const { host } = await mount(url => url.includes("/" + pending) ? response : baseline(url));
  const generateButton = host.querySelector<HTMLButtonElement>(".row-actions .button")!;
  try {
    expect(generateButton.disabled).toBe(true);
  } finally {
    await act(async () => finish(Response.json(pending === "latest" ? current : { llm: false })));
  }
  expect(generateButton.disabled).toBe(false);
});

it("shows capability failure and enables fallback generation after retry", async () => {
  let attempts = 0;
  const { host } = await mount(url => url.includes("/capabilities")
    ? ++attempts === 1 ? Response.json({ detail: "Capabilities unavailable" }, { status: 503 }) : Response.json({ llm: false })
    : baseline(url));
  expect(document.querySelector('[role="alert"]')?.textContent).toContain("Capabilities unavailable");
  expect(host.querySelector<HTMLButtonElement>(".row-actions .button")?.disabled).toBe(true);
  await act(async () => document.querySelector<HTMLButtonElement>('.error-box button')!.click());
  expect(attempts).toBe(2);
  expect(host.querySelector<HTMLButtonElement>(".row-actions .button")?.disabled).toBe(false);
});

