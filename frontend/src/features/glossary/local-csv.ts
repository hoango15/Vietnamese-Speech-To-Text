export interface GlossaryCsvEntry {
  canonical_text: string;
  aliases: string[];
}

function cell(value: string): string {
  // Spreadsheet applications can evaluate a quoted field as a formula.
  const safe = /^[\s\u0000-\u001f]*[=+\-@]/.test(value) ? "'" + value : value;
  return `"${safe.replaceAll('"', '""')}"`;
}

export function glossaryToCsv(terms: GlossaryCsvEntry[]): string {
  const rows = [terms.length ? ["Thuật ngữ", "Biến thể", "Mã hóa thuật ngữ"] : ["Thuật ngữ", "Biến thể"],
    ...terms.map(item => {
      // Mark the escape explicitly so an import preserves genuine leading apostrophes.
      const encoded = /^[\s\u0000-\u001f]*[=+\-@]/.test(item.canonical_text) || item.canonical_text.startsWith("'");
      return [encoded ? "'" + item.canonical_text : item.canonical_text, JSON.stringify(item.aliases), encoded ? "apostrophe-v1" : ""];
    })];
  return "\uFEFF" + rows.map(row => row.map(cell).join(",")).join("\r\n");
}

export function downloadGlossaryCsv(content: string, fileName: string): void {
  const url = URL.createObjectURL(new Blob([content], { type: "text/csv;charset=utf-8" }));
  const link = document.createElement("a");
  link.href = url;
  link.download = fileName;
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
