import { useEffect, useRef, useState, type ChangeEvent } from "react";
import { api } from "../../shared/api/client";
import { useAction } from "../../shared/hooks/useAction";
import { message } from "../../shared/lib/errors";
import { downloadGlossaryCsv, glossaryToCsv, type GlossaryCsvEntry } from "./local-csv";
import { glossaryTermKey, parseGlossaryCsv } from "./local-csv-import";

export function GlossaryCsvTools({ glossaryId, terms, visibleTerms, canImport, ready, reload }: {
  glossaryId: string;
  terms: GlossaryCsvEntry[];
  visibleTerms: GlossaryCsvEntry[];
  canImport: boolean;
  ready: boolean;
  reload: () => void;
}) {
  const [entries, setEntries] = useState<GlossaryCsvEntry[]>([]), [error, setError] = useState("");
  const [result, setResult] = useState(""), [reading, setReading] = useState(false), [failed, setFailed] = useState(false);
  const action = useAction(), generation = useRef(0), request = useRef<AbortController | null>(null);
  useEffect(() => () => { generation.current++; request.current?.abort(); }, []);
  const existing = new Set(terms.map(item => glossaryTermKey(item.canonical_text)));
  const pending = entries.filter(item => !existing.has(glossaryTermKey(item.canonical_text)));
  async function selectFile(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0], revision = ++generation.current;
    event.target.value = "";
    setEntries([]); setError(""); setResult(""); setFailed(false);
    if (!file) return;
    if (file.size > 1024 * 1024) { setError("Tệp CSV tối đa 1 MiB."); return; }
    setReading(true);
    try {
      const parsed = parseGlossaryCsv(await file.text());
      if (revision === generation.current) setEntries(parsed);
    } catch (reason) { if (revision === generation.current) setError(message(reason)); }
    finally { if (revision === generation.current) setReading(false); }
  }
  function apply() {
    if (!canImport || !ready || failed || !pending.length) return;
    void action.run(async () => {
      const controller = new AbortController();
      request.current = controller;
      const batch = pending.slice();
      let completed = 0;
      setError("");
      try {
        for (const entry of batch) {
          await api.request(`/glossaries/${encodeURIComponent(glossaryId)}/terms`, { method: "POST", body: entry, signal: controller.signal });
          completed++;
          if (controller.signal.aborted) return;
          setResult(`Đã nhập ${completed}/${batch.length} thuật ngữ.`);
        }
        setEntries([]);
        setResult(`Đã nhập ${completed} thuật ngữ.`);
      } catch (reason) {
        if (controller.signal.aborted) return;
        setFailed(true);
        setError(`${message(reason)} Đã nhập ${completed}/${batch.length} thuật ngữ. Kiểm tra danh sách trước khi chọn lại tệp; yêu cầu lỗi mạng có thể đã được lưu.`);
      } finally {
        if (!controller.signal.aborted) reload();
        request.current = null;
      }
    });
  }
  return <section className="glossary-csv" aria-label="Nhập xuất CSV từ điển">
    <div className="row-actions">
      <button type="button" className="button secondary small" disabled={!ready || action.busy}
        onClick={() => downloadGlossaryCsv(glossaryToCsv(visibleTerms), "thuat-ngu.csv")}>Xuất CSV đang hiển thị</button>
      {canImport && <>
        <button type="button" className="button secondary small" onClick={() => downloadGlossaryCsv(glossaryToCsv([]), "mau-thuat-ngu.csv")}>Tải mẫu CSV</button>
        <label className="glossary-csv-file">Nhập CSV
          <input type="file" accept=".csv,text/csv" aria-label="Chọn tệp CSV thuật ngữ" disabled={!ready || action.busy || reading} onChange={selectFile} />
        </label>
      </>}
    </div>
    {canImport && <p className="muted small-text">Tối đa 1 MiB, 500 thuật ngữ. Cột Thuật ngữ và Biến thể (mảng JSON hoặc ngăn bằng |). Thuật ngữ đã có sẽ được bỏ qua.</p>}
    {reading && <p role="status">Đang đọc CSV…</p>}
    {error && <p className="error-box" role="alert">{error}</p>}
    {result && <p role="status">{result}</p>}
    {entries.length > 0 && !failed && <div className="glossary-csv-preview">
      <p>{pending.length} thuật ngữ mới · {entries.length - pending.length} thuật ngữ đã có. Xem trước tối đa 5 dòng:</p>
      <div className="table-wrap"><table><thead><tr><th>Thuật ngữ</th><th>Biến thể</th></tr></thead>
        <tbody>{pending.slice(0, 5).map(entry => <tr key={entry.canonical_text}><td>{entry.canonical_text}</td><td>{entry.aliases.join(" · ")}</td></tr>)}</tbody></table></div>
      <div className="row-actions">
        <button type="button" className="button small" disabled={!ready || action.busy || !pending.length} onClick={apply}>
          {action.busy ? "Đang nhập…" : `Nhập ${pending.length} thuật ngữ`}</button>
        <button type="button" className="button secondary small" disabled={action.busy} onClick={() => setEntries([])}>Hủy nhập</button>
      </div>
    </div>}
  </section>;
}
