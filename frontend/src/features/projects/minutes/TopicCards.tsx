import { useEffect, useRef, useState } from "react";
import { ChevronDown, Plus, RefreshCw, Search, Languages, BookOpen } from "lucide-react";
import { api } from "../../../shared/api/client";
import { useAction } from "../../../shared/hooks/useAction";
import type { Minutes } from "../../../shared/types";
import { SourceLink } from "./SourceLink";
import "./topics.css";

type Topics = Minutes["topics"];
type Preview = { topics: Topics; used_ai: boolean };
type Props = {
  minutes: Minutes;
  canEdit: boolean;
  disabled?: boolean;
  reportBusy?: (busy: boolean) => void;
  seek?: (ms: number) => void;
  onChange: (topics: Topics) => void;
};

const status: Record<string, string> = {
  OPEN: "Chưa thực hiện", IN_PROGRESS: "Đang thực hiện", DONE: "Hoàn thành", CANCELED: "Đã hủy",
};

export function TopicCards({ minutes, canEdit, disabled = false, reportBusy, seek, onChange }: Props) {
  const action = useAction();
  const [preview, setPreview] = useState<Preview>();
  const [editing, edit] = useState<number>();
  const [language, setLanguage] = useState("vi");
  const [query, search] = useState("");
  const [expand, expandAll] = useState<boolean | null>(null);
  const request = useRef<AbortController | null>(null);
  const context = JSON.stringify([minutes.project_id, minutes.media_file_id, minutes.minutes_id, canEdit, disabled]);
  const latestContext = useRef(context); latestContext.current = context;
  useEffect(() => {
    if (!canEdit) { setPreview(undefined); edit(undefined); }
    return () => request.current?.abort();
  }, [context, canEdit]);
  useEffect(() => {
    reportBusy?.(action.busy);
    return () => reportBusy?.(false);
  }, [action.busy, reportBusy]);
  const topics = preview?.topics ?? minutes.topics;
  const editable = canEdit && !disabled && !preview && !action.busy;
  const normalize = (text: string) => text.toLowerCase().normalize("NFD").replace(/\p{M}/gu, "").replaceAll("đ", "d");
  const filter = normalize(query.trim());
  const matches = topics.map(t => normalize(t.topic_title + " " + (t.topic_summary || "")).includes(filter));
  function replace(i: number, count: number, ...items: Topics) {
    if (!editable) return;
    const next = topics.slice();
    next.splice(i, count, ...items);
    onChange(next);
  }
  function regenerate() {
    if (!editable) return;
    action.run(async () => {
      const controller = new AbortController(); request.current = controller;
      const current = () => !controller.signal.aborted && latestContext.current === context;
      try {
        const result = await api.request<Preview>("/minutes/" + encodeURIComponent(minutes.minutes_id) + "/topics/preview" + (language === "vi" ? "" : "?language=original"), { method: "POST", signal: controller.signal });
        if (!current()) return;
        if (!Array.isArray(result.topics) || !result.topics.length || result.topics.length > 100 || result.topics.some(topic =>
          !topic || typeof topic.topic_title !== "string" || !topic.topic_title.trim() || topic.topic_title.length > 300 || typeof topic.topic_summary !== "string" || topic.topic_summary.length > 100000
          || (topic.source_speaker != null && typeof topic.source_speaker !== "string")
          || (topic.evidence != null && (!Array.isArray(topic.evidence) || topic.evidence.some(row => !row || typeof row.text !== "string")))))
          throw new Error("Bản xem trước chủ đề trống hoặc không hợp lệ. Nội dung hiện tại được giữ nguyên.");
        search(""); expandAll(null); setPreview(result); edit(undefined);
      } catch (cause) { if (current()) throw cause; }
      finally { if (request.current === controller) request.current = null; }
    });
  }
  return <section className="topic-section">
    <div className="subsection-heading">
      <h3>Chủ đề thảo luận <small>({topics.length})</small></h3>
      {editable && <div className="row-actions">
        <label className="topic-language"><Languages size={16} />
          <select aria-label="Ngôn ngữ chủ đề" value={language} onChange={e => setLanguage(e.target.value)}>
            <option value="vi">Tiếng Việt</option><option value="original">Giữ tiếng gốc</option>
          </select>
        </label>
        <button type="button" className="button small" onClick={regenerate}>
          <RefreshCw size={15} /> Tạo lại chủ đề
        </button>
        <button type="button" className="text-button" disabled={topics.length >= 100} onClick={() => {
          search("");
          onChange([...topics, { topic_title: "", topic_summary: "" }]);
          edit(topics.length);
        }}><Plus size={15} /> Thêm chủ đề</button>
      </div>}
    </div>
    {editable && <p className="muted">Chọn ngôn ngữ rồi tạo lại để xem đề xuất trước khi lưu. Các ý chưa dịch được sẽ giữ nguyên lời gốc.</p>}
    {action.busy && <p role="status">Đang phân tích bản ghi để tạo bản xem trước…</p>}
    {preview && <div className="topic-preview">
      <strong>Xem trước · {minutes.topics.length} → {topics.length} chủ đề · {preview.used_ai ? "AI cục bộ" : "Theo nội dung nguồn"}</strong>
      <p>Đối chiếu các ý với bản ghi trước khi áp dụng. Chỉ phần chủ đề thay đổi. Trích đoạn đối chiếu chỉ có trong bản xem trước và bản nháp. Bấm Lưu biên bản để tạo phiên bản mới.</p>
      <div className="row-actions">
        <button type="button" className="button small" disabled={!canEdit || disabled || action.busy} onClick={() => { if (!canEdit || disabled || action.busy) return; onChange(topics); search(""); setPreview(undefined); }}>Áp dụng chủ đề</button>
        <button type="button" className="button secondary small" onClick={() => { search(""); setPreview(undefined); }}>Giữ bản hiện tại</button>
      </div>
    </div>}
    {topics.length > 0 && <div className="topic-tools">
      <label><Search size={16} />
        <input aria-label="Tìm chủ đề" type="search" value={query} disabled={editing !== undefined} onKeyDown={e => { if (e.key === "Enter") e.preventDefault(); }}
          placeholder="Tìm trong tiêu đề và nội dung" onChange={e => search(e.target.value)} />
      </label>
      <span className="muted">{matches.filter(Boolean).length}/{topics.length}</span>
      <button className="text-button" type="button" onClick={() => expandAll(!expand)}>{expand ? "Thu gọn" : "Mở tất cả"}</button>
    </div>}
    {filter && !matches.includes(true) && <p role="status">Không tìm thấy chủ đề. Hãy thử từ khóa ngắn hơn.</p>}
    {topics.map((topic, i) => {
      if (!matches[i] && editing !== i) return null;
      const lines = (topic.topic_summary || "").split(/\n/).map(s => s.trim()).filter(Boolean);
      const source = new Set([...lines, ...(topic.evidence ?? []).map(row => row.text.trim())]);
      const decisions = minutes.decisions.filter(d => source.has(d.decision_text.trim()));
      const tasks = minutes.action_items.filter(t => source.has(t.item_description.trim()));
      const following = topics[i + 1];
      const active = editing === i;
      return <details className="topic-card" key={i + ":" + Boolean(preview) + ":" + expand} open={active || !!filter || (expand ?? i === 0)}>
        <summary>
          <span className="topic-index">{String(i + 1).padStart(2, "0")}</span>
          <span className="topic-title"><strong>{topic.topic_title || "Chủ đề mới"}</strong>
            <span className="topic-teaser">{lines[0]}</span></span>
          {decisions.length > 0 && <small>Có quyết định</small>}
          <ChevronDown size={17} />
        </summary>
        <div className="topic-body">
          {minutes.media_file_id && topic.source_start_ms != null && <div className="row-actions">
            <SourceLink ms={topic.source_start_ms} seek={seek} />
            {topic.source_speaker && <span className="muted">Người nói tại mốc này · {topic.source_speaker}</span>}
          </div>}
          {active && editable ? <>
            <label>Tên chủ đề<input required maxLength={300} value={topic.topic_title}
              onChange={e => replace(i, 1, { ...topic, topic_title: e.target.value })} /></label>
            <label>Nội dung · mỗi ý một dòng<textarea rows={6} maxLength={100000} value={topic.topic_summary || ""}
              onChange={e => replace(i, 1, { ...topic, evidence: undefined, topic_summary: e.target.value })} /></label>
          </> : <ul>{lines.map((line, n) => <li key={n}>{line}</li>)}</ul>}
          {topic.evidence?.length && !active ? <details className="topic-evidence">
            <summary><BookOpen size={15} /> Đối chiếu lời gốc ({topic.evidence.length})</summary>
            {topic.evidence.map((row, n) => <blockquote key={n}>
              {minutes.media_file_id && <SourceLink ms={row.source_start_ms} seek={seek} />} {row.text}
            </blockquote>)}
          </details> : null}
          {decisions.map((d, n) => <div className="topic-result" key={n}><strong>Quyết định</strong> {d.decision_text}</div>)}
          {tasks.map((t, n) => <div className="topic-result" key={n}><strong>Công việc</strong> {t.item_description}
            <div>{[t.assignee_name, t.due_date, status[t.action_item_status_code || ""]].filter(Boolean).join(" · ")}</div>
          </div>)}
          {editable && <div className="row-actions">
            <button type="button" className="text-button" disabled={active && !topic.topic_title.trim()} onClick={() => edit(active ? undefined : i)}>
              {active ? "Xong" : "Chỉnh sửa"}
            </button>
            {following && <button type="button" className="text-button" disabled={!!filter || (topic.topic_summary || "").length + (following.topic_summary || "").length >= 100000}
              onClick={() => {
                replace(i, 2, { ...topic, evidence: [...(topic.evidence || []), ...(following.evidence || [])], topic_summary: [topic.topic_summary, following.topic_summary].filter(Boolean).join("\n") });
                edit(i);
              }}>Gộp với mục sau</button>}
            {lines.length > 1 && topics.length < 100 && <button type="button" className="text-button" onClick={() => {
              const tail = lines.slice(1);
              replace(i, 1, { ...topic, evidence: topic.evidence?.slice(0,1), topic_summary: lines[0] }, { source_start_ms: topic.evidence?.[1]?.source_start_ms, evidence: topic.evidence?.slice(1), topic_title: tail[0].slice(0, 80), topic_summary: tail.join("\n") });
              search(""); edit(i + 1);
            }}>Tách sau ý đầu</button>}
            <button type="button" className="text-button danger" aria-label={"Xóa chủ đề " + (i + 1)}
              onClick={() => { replace(i, 1); edit(undefined); search(""); }}>Xóa</button>
          </div>}
        </div>
      </details>;
    })}
  </section>;
}
