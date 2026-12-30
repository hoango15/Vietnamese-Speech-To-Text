import { useState } from "react";
import { SlidersHorizontal } from "lucide-react";
import { api } from "../api/client";
import { useResource } from "../hooks/useResource";
import "./list-filters.css";

type Rows = { items: unknown[]; total?: number };
type Field = [keys: string, label: string, kind?: "date" | number | Record<string, string>];
type Values = Record<string, string>;
const day = new Intl.DateTimeFormat("sv-SE", { timeZone: "Asia/Ho_Chi_Minh" });
const fold = (s: string) => s.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase().replaceAll("đ", "d").trim();

export function matchesFilters(row: unknown, fields: Field[], values: Values) {
  const record = row as Record<string, unknown>;
  return fields.every(([key,,kind]) => {
    const min = values[key], max = values[key + ":end"];
    if (!min && !max) return true;
    if (!kind) return key.split(" ").some(k => fold(String(record[k] ?? "")).includes(fold(min)));
    const value = record[key];
    if (value == null) return false;
    if (typeof kind === "object") return String(value) === min;
    if (kind === "date") {
      const date = new Date(String(value));
      if (!Number.isFinite(date.getTime())) return false;
      const d = day.format(date);
      return (!min || d >= min) && (!max || d <= max);
    }
    const n = Number(value) / kind;
    return (!min || n >= Number(min)) && (!max || n <= Number(max));
  });
}

// Keep the permission scope and respect endpoints with a fixed page size. Load subsequent pages only on demand.
export async function collectPages<D extends Rows>(path: string, signal: AbortSignal): Promise<D> {
  const first = await api.request<D>(path, { signal });
  const items = first.items.slice();
  const [base, query] = path.split("?");
  const params = new URLSearchParams(query);
  for (let page = 2; items.length < (first.total ?? 0); page++) {
    params.set("page", String(page));
    const next = await api.request<D>(base + "?" + params, { signal });
    if (!next.items.length) break;
    items.push(...next.items);
  }
  return { ...first, items };
}

export function useFilters(fields: Field[], reset?: () => void) {
  const [open, toggle] = useState(false);
  const [draft, change] = useState<Values>({});
  const [values, apply] = useState<Values>({});
  const count = fields.filter(([key]) => values[key] || values[key + ":end"]).length;
  const invalid = fields.some(([key,,kind]) => {
    const a = draft[key], b = draft[key + ":end"];
    return a && b && (kind === "date" ? a > b : typeof kind === "number" && Number(a) > Number(b));
  });
  function save(next: Values) {
    change(next);
    apply(next);
    reset?.();
  }
  function props(key: string) {
    return { value: draft[key] ?? "", onChange: (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) =>
      change({ ...draft, [key]: e.target.value }) };
  }
  const filters = <div className="list-filters">
    <button type="button" className="button secondary small" aria-expanded={open} onClick={() => toggle(!open)}>
      <SlidersHorizontal size={15}/> Bộ lọc{count ? " (" + count + ")" : ""}
    </button>
    {count > 0 && <button type="button" className="text-link" onClick={() => save({})}>Xóa bộ lọc</button>}
    {open && <div className="filter-fields" onKeyDown={event => {
      if (event.key === "Enter" && event.target instanceof HTMLInputElement) {
        event.preventDefault();
        if (!invalid) save(draft);
      }
    }}>
      {fields.map(([key, label, kind]) => typeof kind === "object" ?
        <label key={key}>{label}<select {...props(key)}><option value="">Tất cả</option>
          {Object.entries(kind).map(([id, text]) => <option key={id} value={id}>{text}</option>)}
        </select></label> : kind ? ["", ":end"].map(suffix =>
        <label key={key+suffix}>{label} {suffix ? "đến" : "từ"}
          <input type={kind === "date" ? "date" : "number"} step="any" {...props(key+suffix)}/>
        </label>) : <label key={key}>{label}<input type="search" {...props(key)}/></label>)}
      <button type="button" className="button small" disabled={invalid} onClick={() => save(draft)}>Áp dụng</button>
      <button type="button" className="button secondary small" onClick={() => save({})}>Đặt lại</button>
      {invalid && <span role="alert">Giá trị đầu phải nhỏ hơn hoặc bằng giá trị cuối.</span>}
    </div>}
  </div>;
  return { filters, filtering: count > 0, matches: (row: unknown) => matchesFilters(row, fields, values) };
}

export function useFilterList<D extends Rows>(path: string | null, fields: Field[], reset?: () => void) {
  const { filters, filtering, matches } = useFilters(fields, reset);
  const [base, query] = (path ?? "").split("?");
  const params = new URLSearchParams(query);
  const page = Number(params.get("page")) || 1;
  const size = Number(params.get("page_size")) || 20;
  const paged = Boolean(reset);
  const localPages = base === "/notifications";
  params.set("page", "1");
  params.set("page_size", "100");
  const all = paged && filtering && !localPages;
  const resource = useResource<D>(path && all ? base + "?" + params : path, false, all ? collectPages<D> : undefined);
  let data = resource.data;
  if (data && (filtering || localPages)) {
    const items = data.items.filter(matches);
    data = { ...data, total: items.length, items: paged ? items.slice((page-1)*size, page*size) : items };
  }
  return { ...resource, data, filters, filtering };
}
