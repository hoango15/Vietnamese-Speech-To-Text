import { existsSync, readFileSync } from "node:fs";
import { Window } from "happy-dom";
import { expect, it } from "vitest";

function page(width: number) {
  const window = new Window({ width, height: 900 });
  const files = ["./styles.css", "../app/layouts/workspace.css", "./responsive.css", "../features/files/files.css", "../features/admin/admin.css", "../features/projects/ocr/ocr.css"];
  const style = window.document.createElement("style");
  style.textContent = files.map(file => {
    const url = new URL(file, import.meta.url);
    return existsSync(url) ? readFileSync(url, "utf8") : "";
  }).join("\n");
  window.document.head.append(style);
  window.document.body.innerHTML = `<div class="app"><main class="content">
    <div class="toolbar"><select aria-label="Trạng thái"><option>Hoàn thành</option></select><button class="button">Lọc</button></div>
    <div class="tabs"><button>Phụ đề SRT</button><a href="/files">Tất cả</a></div>
    <div class="panel"><div class="section-heading"><div class="row-actions"><button class="button small">Lưu</button></div></div></div>
    <textarea class="ocr-text" aria-label="Nội dung OCR">Văn bản nhận dạng từ hình ảnh</textarea>
    <div class="card table-wrap"><table class="responsive-table"><thead><tr><th>Tên</th><th class="desktop-column">Công ty</th></tr></thead>
    <tbody><tr><td>Tên dài<details class="mobile-row-details"><summary>Chi tiết</summary><dl><dt>Công ty</dt><dd>Công ty A</dd></dl></details></td><td class="desktop-column">Công ty A</td><td><a class="text-link" href="/projects/p1">Mở biên bản</a></td></tr></tbody></table></div>
  </main></div>`;
  const styleOf = (selector: string) => window.getComputedStyle(window.document.querySelector(selector)!);
  return { window, styleOf };
}

it.each([320, 390, 760])("keeps controls readable and touchable at %ipx despite existing mobile rules", width => {
  const { window, styleOf } = page(width);
  try {
    expect(parseFloat(styleOf("select").fontSize)).toBeGreaterThanOrEqual(16);
    for (const selector of [".toolbar .button", ".panel .button", ".responsive-table .text-link", ".tabs button", ".tabs a"]) {
      expect(parseFloat(styleOf(selector).fontSize)).toBeGreaterThanOrEqual(14);
      expect(parseFloat(styleOf(selector).minHeight)).toBeGreaterThanOrEqual(44);
    }
  } finally { window.close(); }
});

it.each([390, 760])("preserves the OCR editing area on mobile at %ipx", width => {
  const { window, styleOf } = page(width);
  try {
    expect(parseFloat(styleOf(".ocr-text").minHeight)).toBeGreaterThanOrEqual(500);
    expect(parseFloat(styleOf(".ocr-text").fontSize)).toBeGreaterThanOrEqual(16);
  } finally { window.close(); }
});

it.each([320, 390, 760])("shows mobile details and removes the forced table width at %ipx", width => {
  const { window, styleOf } = page(width);
  try {
    expect(styleOf(".desktop-column").display).toBe("none");
    expect(styleOf("details").display).not.toBe("none");
    expect(parseFloat(styleOf("table").minWidth)).toBe(0);
    expect(styleOf("table").whiteSpace).toBe("normal");
  } finally { window.close(); }
});

it.each([820, 1280])("retains all desktop columns and hides duplicate details at %ipx", width => {
  const { window, styleOf } = page(width);
  try {
    expect(styleOf(".desktop-column").display).not.toBe("none");
    expect(styleOf("details").display).toBe("none");
    expect(parseFloat(styleOf("select").minHeight)).toBeGreaterThanOrEqual(42);
  } finally { window.close(); }
});
