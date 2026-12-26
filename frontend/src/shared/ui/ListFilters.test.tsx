// @vitest-environment happy-dom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";
import { matchesFilters, useFilterList } from "./ListFilters";

it("combines Vietnamese text, inclusive local dates, boolean and MiB bounds", () => {
  const row = { name: "Đà Nẵng", date: "2026-12-24T17:00:00Z", read: false, size: 1048576 };
  expect(matchesFilters(row, [["name","Tên"],["date","Ngày","date"],["read","Đọc",{false:"Chưa"}],["size","MiB",1048576]],
    {name:"da nang",date:"2026-12-25","date:end":"2026-12-25",read:"false",size:"1","size:end":"1"})).toBe(true);
  expect(matchesFilters(row, [["date","Ngày","date"]], {"date:end":"2026-12-24"})).toBe(false);
  expect(matchesFilters(row, [["size","MiB",1048576]], {size:"2"})).toBe(false);
});

it("finds matches beyond page one within the original query and clears them", async () => {
  (globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;
  const host = document.createElement("div");
  const root = createRoot(host);
  const reset = vi.fn();
  const fetcher = vi.fn(async (url: string) => Response.json({
    total: 2, items: [{ name: url.includes("page=2") ? "B" : "A" }]
  }));
  vi.stubGlobal("fetch", fetcher);
  function List() {
    const list = useFilterList<{items:{name:string}[]}>("/files?trash=true&page=1&page_size=1",
      [["name","Tên",{B:"B"}]], reset);
    return <>{list.filters}<output>{list.data?.items[0]?.name}</output></>;
  }
  async function click(label: string) {
    await act(async () => Array.from(host.querySelectorAll("button")).find(b => b.textContent?.trim() === label)!.click());
  }
  try {
    await act(async () => root.render(<List/>));
    expect(host.querySelector("output")?.textContent).toBe("A");
    await click("Bộ lọc");
    const select = host.querySelector("select")!;
    await act(async () => { select.value = "B"; select.dispatchEvent(new Event("change", { bubbles: true })); });
    await click("Áp dụng");
    expect(fetcher.mock.calls.at(-1)?.[0]).toContain("trash=true&page=2&page_size=100");
    expect(host.querySelector("output")?.textContent).toBe("B");
    await click("Xóa bộ lọc");
    expect(host.querySelector("output")?.textContent).toBe("A");
    expect(reset).toHaveBeenCalledTimes(2);
  } finally {
    await act(() => root.unmount());
    vi.unstubAllGlobals();
  }
});
