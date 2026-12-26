// @vitest-environment happy-dom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { createMemoryRouter, RouterProvider } from "react-router-dom";
import { afterEach, expect, it, vi } from "vitest";
import { MinutesEditor } from "./MinutesEditor";
import type { Minutes, Project } from "../../../shared/types";

(globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;
let root: ReturnType<typeof createRoot>;
afterEach(async () => { if (root) await act(() => root.unmount()); document.body.innerHTML = ""; vi.unstubAllGlobals(); });

it.each([true, false])("loads meeting metadata and respects edit permission (editable: %s)", async canEdit => {
  const value = { minutes_id: "m1", project_id: "p1", meeting_title: "Họp tuần", meeting_date: "2026-11-20",
    meeting_time: "09:30", participants: ["Lan", "Minh"], notes_text: "Cần xác nhận ngân sách", summary_text: "Tiến độ",
    version_no: 1, llm_model_name: "", topics: [], decisions: [], created_at: "2026-11-20",
    action_items: [{ item_title: "Kiểm tra", item_description: "Kiểm tra bản thử", action_item_status_code: null }] };
  vi.stubGlobal("fetch", async (url: string) => url.includes("/latest") ? Response.json(value) : Response.json({ items: [], total: 0 }));
  const host = document.createElement("div"); document.body.append(host); root = createRoot(host);
  const router = createMemoryRouter([{ path: "*", element: <MinutesEditor project={{ project_id: "p1", can_edit: canEdit } as Project} seek={() => {}} reportDirty={() => {}} /> }]);
  await act(async () => root.render(<RouterProvider router={router} />));
  const controls = [...host.querySelectorAll<HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement>("fieldset input, fieldset textarea, fieldset select")];
  expect(controls.map(control => control.value)).toEqual(expect.arrayContaining(["09:30", "Lan\nMinh", "Cần xác nhận ngân sách", "Kiểm tra"]));
  expect([...host.querySelectorAll("label")].find(label => label.textContent?.trim().startsWith("Trạng thái"))?.querySelector("select")?.value).toBe("");
  expect(host.querySelector<HTMLFieldSetElement>("fieldset")?.disabled).toBe(!canEdit);
});

it("saves edited meeting metadata and keeps new action status unknown", async () => {
  const value = { minutes_id: "m1", project_id: "p1", meeting_title: "Họp tuần", meeting_date: null,
    summary_text: "Tiến độ", version_no: 1, llm_model_name: "", topics: [], decisions: [], action_items: [], created_at: "2026-11-20" };
  let saved: Record<string, unknown> | undefined;
  vi.stubGlobal("fetch", async (url: string, init: RequestInit = {}) => {
    if (init.method === "PATCH") { saved = JSON.parse(String(init.body)); return Response.json({ ...value, ...saved }); }
    return url.includes("/latest") ? Response.json(value) : Response.json({ items: [], total: 0 });
  });
  const host = document.createElement("div"); document.body.append(host); root = createRoot(host);
  const router = createMemoryRouter([{ path: "*", element: <MinutesEditor project={{ project_id: "p1", can_edit: true } as Project} seek={() => {}} reportDirty={() => {}} /> }]);
  await act(async () => root.render(<RouterProvider router={router} />));
  await act(() => [...host.querySelectorAll("button")].find(button => button.textContent?.includes("Thêm công việc"))!.click());
  const edit = async (label: string, text: string) => {
    const control = [...host.querySelectorAll("label")].find(item => item.textContent?.trim().startsWith(label))?.querySelector<HTMLInputElement | HTMLTextAreaElement>("input, textarea");
    expect(control, label).toBeTruthy();
    await act(() => {
      const prototype = control instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
      Object.getOwnPropertyDescriptor(prototype, "value")!.set!.call(control, text);
      control!.dispatchEvent(new Event("input", { bubbles: true }));
    });
  };
  await edit("Giờ họp", "14:15");
  await edit("Thành phần tham gia", " Lan \n\n Minh ");
  await edit("Nội dung cần lưu ý", "Chưa thống nhất ngày bàn giao");
  await edit("Tên công việc", "Bản thử");
  await edit("Nội dung công việc", "Chuẩn bị bản thử");
  await act(async () => host.querySelector("form")!.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })));
  expect(saved).toMatchObject({ meeting_time: "14:15", participants: ["Lan", "Minh"], notes_text: "Chưa thống nhất ngày bàn giao",
    action_items: [{ item_title: "Bản thử", item_description: "Chuẩn bị bản thử", assignee_name: "", due_date: null, action_item_status_code: null }] });
});

it.each([false, true])("opens the requested minutes version and rejects a foreign source (foreign: %s)", async foreign => {
  const value = { minutes_id: "old", project_id: "p1", media_file_id: foreign ? "source-b" : "source-a", meeting_title: "Phiên bản được chọn", meeting_date: null,
    summary_text: "Nội dung cũ", version_no: 1, llm_model_name: "", topics: [], decisions: [], action_items: [], created_at: "2026-11-09" };
  vi.stubGlobal("fetch", async (url: string) => url === "/api/minutes/old" ? Response.json(value)
    : url.includes("/latest") ? Response.json({ ...value, minutes_id: "latest", meeting_title: "Phiên bản mới" })
      : Response.json({ items: [], total: 0 }));
  const host = document.createElement("div"); document.body.append(host); root = createRoot(host);
  const router = createMemoryRouter([{ path: "*", element: <MinutesEditor minutesId="old" mediaId="source-a" project={{ project_id: "p1", can_edit: true } as Project} seek={() => {}} reportDirty={() => {}} /> }]);
  await act(async () => root.render(<RouterProvider router={router} />));
  if (foreign) {
    expect(host.querySelector("[role=alert]")?.textContent).toContain("không thuộc");
    expect(host.querySelector("fieldset")).toBeNull();
  } else expect(host.querySelector<HTMLInputElement>("fieldset input")?.value).toBe("Phiên bản được chọn");
});

it("updates the selected version after saving so a refresh opens the saved minutes", async () => {
  const value = { minutes_id: "old", project_id: "p1", media_file_id: "source-a", meeting_title: "Biên bản cũ", meeting_date: null,
    summary_text: "Nội dung cũ", version_no: 1, llm_model_name: "", topics: [], decisions: [], action_items: [], created_at: "2026-11-09" };
  vi.stubGlobal("fetch", async (url: string, init: RequestInit = {}) => init.method === "PATCH" ? Response.json({ ...value, minutes_id: "saved", meeting_title: "Biên bản đã sửa", version_no: 2 })
    : url === "/api/minutes/old" ? Response.json(value) : Response.json({ items: [], total: 0 }));
  const host = document.createElement("div"); document.body.append(host); root = createRoot(host);
  const onSelect = vi.fn();
  const router = createMemoryRouter([{ path: "*", element: <MinutesEditor minutesId="old" mediaId="source-a" onSelect={onSelect} project={{ project_id: "p1", can_edit: true } as Project} seek={() => {}} reportDirty={() => {}} /> }]);
  await act(async () => root.render(<RouterProvider router={router} />));
  const title = host.querySelector<HTMLInputElement>("fieldset input")!;
  await act(() => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(title, "Biên bản đã sửa");
    title.dispatchEvent(new Event("input", { bubbles: true }));
  });
  await act(async () => title.form!.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })));
  expect(onSelect).toHaveBeenCalledWith("saved");
});

it("prevents switching minutes versions until a pending save finishes", async () => {
  let finish!: (response: Response) => void;
  const response = new Promise<Response>(resolve => { finish = resolve; });
  const value: Minutes = { minutes_id: "m1", project_id: "p1", meeting_title: "Current", meeting_date: null,
    summary_text: "Summary", version_no: 2, llm_model_name: "", topics: [], decisions: [], action_items: [], created_at: "2026-11-05T00:00:00Z" };
  vi.stubGlobal("fetch", async (url: string, init: RequestInit = {}) => {
    if (init.method === "PATCH") return response;
    if (url.endsWith("/latest")) return Response.json(value);
    if (url.endsWith("/capabilities")) return Response.json({ llm: false });
    return Response.json({ items: [{ ...value, minutes_id: "old", meeting_title: "Old", version_no: 1 }], total: 1 });
  });
  const host = document.createElement("div"); document.body.append(host); root = createRoot(host);
  const router = createMemoryRouter([{ path: "*", element: <MinutesEditor project={{ project_id: "p1", can_edit: true } as Project} seek={() => {}} reportDirty={() => {}} /> }]);
  await act(async () => root.render(<RouterProvider router={router} />));
  const title = host.querySelector<HTMLInputElement>("fieldset input")!;
  await act(() => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(title, "Edited");
    title.dispatchEvent(new Event("input", { bubbles: true }));
  });
  await act(() => host.querySelector("form")!.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })));
  await act(async () => host.querySelector<HTMLButtonElement>('[aria-label="Lịch sử biên bản"]')!.click());
  const open = [...document.querySelectorAll<HTMLButtonElement>("button")].find(button => button.textContent === "Mở")!;
  expect(open.disabled).toBe(true);
  await act(async () => finish(Response.json({ ...value, meeting_title: "Edited" })));
  const reopened = [...document.querySelectorAll<HTMLButtonElement>("button")].find(button => button.textContent === "Mở")!;
  expect(reopened.disabled).toBe(false);
});

it("labels unbound minutes and never seeks their unknown source",async()=>{
 const current:Minutes={minutes_id:"current",project_id:"p1",media_file_id:"m1",meeting_title:"Current",meeting_date:null,summary_text:"Current summary",version_no:2,llm_model_name:"",topics:[],decisions:[],action_items:[],created_at:"2026-01-01"};
 const legacy={...current,minutes_id:"legacy",media_file_id:null,meeting_title:"Legacy",decisions:[{decision_text:"Old decision",source_start_ms:1000}]};
 vi.stubGlobal("fetch",async(url:string)=>url.includes("/minutes/latest")?Response.json(current):url.includes("/minutes")?Response.json({items:[legacy],total:1}):Response.json({llm:false}));
 const host=document.createElement("div");document.body.append(host);root=createRoot(host);
 const seek=vi.fn();const router=createMemoryRouter([{path:"*",element:<MinutesEditor mediaId="m1" project={{project_id:"p1",can_edit:true} as Project} seek={seek} reportDirty={()=>{}}/>}]);
 await act(async()=>root.render(<RouterProvider router={router}/>));
 await act(()=>host.querySelector<HTMLButtonElement>('[aria-label="L\u1ecbch s\u1eed bi\u00ean b\u1ea3n"]')!.click());
 expect(host.textContent).toContain("Ngu\u1ed3n ch\u01b0a x\u00e1c \u0111\u1ecbnh");
 await act(()=>[...host.querySelectorAll("button")].find(b=>b.textContent?.trim()==="M\u1edf")!.click());
 expect(host.textContent).toContain("Old decision");expect(host.textContent).toContain("Ngu\u1ed3n ch\u01b0a x\u00e1c \u0111\u1ecbnh");
 expect(host.querySelector(".timestamp")).toBeNull();expect(seek).not.toHaveBeenCalled();
});
