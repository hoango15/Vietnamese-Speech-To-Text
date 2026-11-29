import { useState } from "react";
import { Link } from "react-router-dom";
import { useResource } from "../../shared/hooks/useResource";
import type { Guides } from "./types";

const tabs = ["overview", "content", "transcript", "ocr", "minutes", "jobs"];

export function GuidePanel({ id, expanded, projectId, onNavigate }: {
  id: string; expanded: boolean; projectId?: string; onNavigate: () => void;
}) {
  const { data, loading, error, reload } = useResource<Guides>("/assistant/guides");
  const [selected, setSelected] = useState<string>();
  const items = (data?.items ?? []).filter(item => item.page === "projects"
    || (item.page === "project" && (!item.tab || tabs.includes(item.tab === "media" ? "content" : item.tab))));
  const guide = items.find(item => item.source_id === selected);
  const hasProject = Boolean(projectId && /^[a-z0-9_-]+$/i.test(projectId));
  const tab = guide?.tab === "media" ? "content" : guide?.tab;
  const href = guide?.page === "project" && hasProject
    ? "/projects/" + encodeURIComponent(projectId!) + (tab && tabs.includes(tab) ? "?" + new URLSearchParams({ tab }) : "")
    : "/projects";
  return <section id={id} className="assistant-card assistant-guide" aria-label="Hướng dẫn sử dụng" hidden={!expanded}>
    <h3>{guide ? guide.title : "Bạn muốn làm gì?"}</h3>
    {!guide && <p>Chọn hướng dẫn từng bước hoặc nhập câu hỏi bên dưới.</p>}
    {loading && <p role="status">Đang tải hướng dẫn…</p>}
    {error ? <div>
      <p role="alert">Không thể tải hướng dẫn. Bạn vẫn có thể trò chuyện hoặc mở dự án.</p>
      <button type="button" className="button small secondary" onClick={reload}>Tải lại hướng dẫn</button>
    </div> : !guide && <div className="assistant-actions">{items.map(item => <button type="button"
      className="assistant-suggestion" key={item.source_id} aria-pressed={selected === item.source_id}
      onClick={() => setSelected(item.source_id)}>{item.title}</button>)}</div>}
    {!loading && !error && !items.length && <p>Chưa có hướng dẫn. Hãy mở dự án hoặc nhập câu hỏi.</p>}
    {guide && <div className="assistant-guide-steps">
      <button type="button" className="assistant-suggestion" onClick={() => setSelected(undefined)}>Chọn hướng dẫn khác</button>
      <ol>{guide.steps.map((step, index) => <li key={index}>{step}</li>)}</ol>
      {guide.page === "project" && !hasProject && <p>Chọn một dự án trước để thực hiện các bước này.</p>}
      <Link to={href} onClick={onNavigate}>{guide.page === "project" && hasProject ? "Mở trong dự án này" : "Mở danh sách dự án"}</Link>
    </div>}
    {!guide && (error || !items.length) && <Link to="/projects" onClick={onNavigate}>Mở dự án</Link>}
  </section>;
}
