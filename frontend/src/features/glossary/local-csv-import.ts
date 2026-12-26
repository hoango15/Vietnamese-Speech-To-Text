import type { GlossaryCsvEntry } from "./local-csv";

function readRows(input: string): string[][] {
  const rows: string[][] = [[]];
  let value = "", quoted = false, closed = false;
  for (let i = 0; i < input.length; i++) {
    const char = input[i];
    if (quoted) {
      if (char === '"' && input[i + 1] === '"') { value += '"'; i++; }
      else if (char === '"') { quoted = false; closed = true; }
      else value += char;
    } else if (char === '"' && !value && !closed) quoted = true;
    else if (char === ",") { rows.at(-1)!.push(value); value = ""; closed = false; }
    else if (char === "\n" || char === "\r") {
      rows.at(-1)!.push(value); value = ""; closed = false;
      if (char === "\r" && input[i + 1] === "\n") i++;
      rows.push([]);
    } else if (closed || char === '"') throw new Error("Cấu trúc CSV không hợp lệ sau dấu ngoặc kép.");
    else value += char;
  }
  if (quoted) throw new Error("Tệp CSV có dấu ngoặc kép chưa đóng.");
  rows.at(-1)!.push(value);
  return rows.filter(row => row.some(cell => cell.trim()));
}

export const glossaryTermKey = (value: string) => value.normalize("NFKC").trim().toLocaleLowerCase("vi");

function headerName(value: string): string {
  return value.trim().toLocaleLowerCase("vi").normalize("NFD").replace(/\p{M}/gu, "").replace(/[^a-z]/g, "");
}

export function parseGlossaryCsv(input: string): GlossaryCsvEntry[] {
  const rows = readRows(input.replace(/^\uFEFF/, ""));
  const header = rows.shift();
  if (!header) throw new Error("Tệp CSV chưa có dữ liệu.");
  const columns = header.map(headerName);
  const termColumns = columns.flatMap((column, i) => ["canonicaltext", "thuatngu"].includes(column) ? [i] : []);
  const aliasColumns = columns.flatMap((column, i) => ["aliases", "bienthe"].includes(column) ? [i] : []);
  const encodingColumns = columns.flatMap((column, i) => column === "mahoathuatngu" ? [i] : []);
  if (termColumns.length > 1 || aliasColumns.length > 1 || encodingColumns.length > 1) throw new Error("CSV có cột bị lặp.");
  if (!termColumns.length) throw new Error("CSV cần cột “Thuật ngữ” hoặc canonical_text; dùng mẫu CSV của trang này.");
  if (columns.some(column => !["canonicaltext", "thuatngu", "aliases", "bienthe", "mahoathuatngu"].includes(column)))
    throw new Error("CSV có cột không hỗ trợ. Dùng mẫu Thuật ngữ và Biến thể để tránh mất dữ liệu.");
  if (!rows.length) throw new Error("Tệp CSV chưa có thuật ngữ.");
  if (rows.length > 500) throw new Error("Mỗi lần chỉ có thể nhập tối đa 500 thuật ngữ.");
  const seen = new Set<string>();
  return rows.map((row, index) => {
    const fail = (reason: string): never => { throw new Error(`Dòng ${index + 2}: ${reason}`); };
    if (row.length !== header.length) fail("số cột không khớp tiêu đề CSV.");
    let canonical_text = row[termColumns[0]].trim();
    const encoding = encodingColumns.length ? row[encodingColumns[0]].trim() : "";
    if (encoding && encoding !== "apostrophe-v1") fail("mã hóa thuật ngữ không được hỗ trợ.");
    if (encoding === "apostrophe-v1") {
      if (!canonical_text.startsWith("'")) fail("thuật ngữ mã hóa thiếu dấu nháy bảo vệ.");
      canonical_text = canonical_text.slice(1);
    }
    if (!canonical_text) fail("cần có thuật ngữ chuẩn.");
    if (canonical_text.length > 300) fail("thuật ngữ tối đa 300 ký tự.");
    const raw = aliasColumns.length ? row[aliasColumns[0]].trim() : "";
    let aliases: unknown;
    if (raw.startsWith("[")) {
      try { aliases = JSON.parse(raw); } catch { fail("danh sách biến thể JSON không hợp lệ."); }
    } else aliases = raw ? raw.split("|") : [];
    if (!Array.isArray(aliases) || aliases.some(value => typeof value !== "string")) fail("biến thể phải là danh sách chuỗi.");
    const clean = [...new Set((aliases as string[]).map(value => value.trim()).filter(Boolean))];
    if (clean.length > 50 || clean.some(value => value.length > 300)) fail("tối đa 50 biến thể, mỗi biến thể tối đa 300 ký tự.");
    const key = glossaryTermKey(canonical_text);
    if (seen.has(key)) fail("thuật ngữ bị lặp trong tệp CSV.");
    seen.add(key);
    return { canonical_text, aliases: clean };
  });
}
