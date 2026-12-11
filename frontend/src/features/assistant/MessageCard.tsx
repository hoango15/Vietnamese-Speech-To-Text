import { useEffect, useRef, useState } from "react";
import { Link } from "react-router-dom";
import { api, ApiError } from "../../shared/api/client";
import { time } from "../../shared/lib/format";
import { fileKindNames, statusNames } from "../../shared/ui/components";
import type { Action, Card, Citation } from "./types";

const tabs = ["overview", "content", "transcript", "ocr", "minutes", "jobs"];
const projectTrash = "/projects?deleted=true";
const projectTypes: Record<string, string> = { VIDEO: "Video", IMAGE: "Hình ảnh", LECTURE: "Bài giảng", AUDIO: "Âm thanh" };
const projectScopes: Record<string, string> = { PERSONAL: "Cá nhân", TEAM: "Công ty" };
const number = new Intl.NumberFormat("vi-VN");
const dateTime = new Intl.DateTimeFormat("vi-VN", { dateStyle: "short", timeStyle: "short" });

function checkedAt(value: string) {
  const date = Date.parse(value);
  return Number.isFinite(date) ? dateTime.format(date) : "—";
}

function validId(id: unknown): id is string {
  return typeof id === "string" && /^[a-z0-9_-]+$/i.test(id);
}

function projectPath(id: unknown, params?: URLSearchParams) {
  if (validId(id)) return "/projects/" + id + (params?.size ? "?" + params.toString() : "");
}

export function isAssistantAccessError(error: unknown) {
  return error instanceof ApiError && [401, 403, 404].includes(error.status);
}

export function assistantError(error: unknown) {
  if (isAssistantAccessError(error)) return "Phiên đăng nhập hoặc quyền truy cập đã thay đổi. Hãy thử mở lại hội thoại.";
  if (error instanceof ApiError) {
    if (error.status === 409) return "Yêu cầu đang được xử lý hoặc dữ liệu đã thay đổi. Hãy kiểm tra lại.";
    if (error.status === 429) return "Trợ lý đang bận. Hãy thử lại sau.";
    if (error.status === 502) return "Trợ lý chưa xác minh được câu trả lời. Hãy thử câu hỏi cụ thể hơn.";
    if (error.status === 504) return "Trợ lý hết thời gian phản hồi. Hãy thử lại.";
    if (error.status === 503) return "Mô hình local chưa khả dụng. Hãy thử lại sau.";
  }
  return "Không thể kết nối với trợ lý. Hãy thử lại.";
}

export function CitationList({ citations, projectId, onNavigate }: { citations: Citation[]; projectId?: string; onNavigate: () => void }) {
  if (!citations.length) return null;
  return <details className="assistant-sources">
    <summary>Nguồn ({citations.length})</summary>
    <ol>{citations.map(citation => {
      const timed = typeof citation.start_ms === "number" && Number.isFinite(citation.start_ms) && citation.start_ms >= 0;
      const hasMedia = validId(citation.media_file_id);
      const hasVersion = validId(citation.minutes_id);
      const params = new URLSearchParams({ tab: citation.kind === "minutes" ? "minutes" : citation.kind === "ocr" ? "ocr" : "transcript" });
      if (hasMedia) params.set("media", citation.media_file_id!);
      if (timed && hasMedia && citation.kind !== "ocr") params.set("t", String(citation.start_ms));
      if (citation.kind === "minutes" && hasVersion) params.set("minutes", citation.minutes_id!);
      const knownSource = citation.kind === "minutes" ? hasVersion : hasMedia;
      const href = citation.kind !== "help" && knownSource && citation.project_id === projectId ? projectPath(projectId, params) : undefined;
      return <li key={citation.source_id}>
        <strong>{citation.title}</strong>{timed && <> · {time(citation.start_ms!)}</>}
        {citation.version != null && <small> · Phiên bản {citation.version}</small>}
        <blockquote>{citation.quote}</blockquote>
        {href && <Link to={href} onClick={onNavigate}>Mở nguồn</Link>}
      </li>;
    })}</ol>
  </details>;
}

const actionNames: Record<Action["kind"], string> = {
  create_project: "Tạo dự án",
  update_project_metadata: "Cập nhật dự án",
  soft_delete_project: "Đưa dự án vào thùng rác",
  restore_project: "Khôi phục dự án",
};
const actionStatuses: Record<Action["status"], string> = {
  PENDING: "Đề xuất",
  SUCCEEDED: "Thành công",
  REJECTED: "Không thực hiện được",
  EXPIRED: "Đề xuất đã hết hạn",
  CANCELED: "Đã hủy đề xuất",
};
const actionFields = [
  ["project_title", "Tên dự án"],
  ["project_description", "Mô tả"],
  ["project_scope", "Phạm vi"],
  ["project_type", "Loại dự án"],
  ["language_code", "Ngôn ngữ"],
  ["company_id", "Mã công ty"],
] as const;

function fieldValue(key: string, value: unknown) {
  if (typeof value !== "string" || !value) return "—";
  if (key === "project_type") return projectTypes[value] ?? value;
  if (key === "project_scope") return projectScopes[value] ?? value;
  return value;
}

function ActionCard({ proposal, onNavigate, onAccessLost }: {
  proposal: Action; onNavigate: () => void; onAccessLost: (failure: unknown) => void;
}) {
  const [action, setAction] = useState(proposal);
  const [pending, setPending] = useState(false);
  const [uncertain, setUncertain] = useState(false);
  const [error, setError] = useState("");
  const request = useRef<AbortController | null>(null);
  const requestId = useRef<string | null>(null);

  useEffect(() => () => request.current?.abort(), []);

  async function submit(operation: "confirm" | "cancel" | "status") {
    if (request.current || !validId(action.action_id)) return;
    const controller = new AbortController();
    request.current = controller;
    setPending(true);
    setError("");
    const url = "/assistant/actions/" + action.action_id;
    try {
      if (operation === "confirm") requestId.current ??= crypto.randomUUID();
      const result = await api.request<Action>(
        operation === "status" ? url : url + "/" + operation,
        { signal: controller.signal, ...(operation === "status" ? {} : {
          method: "POST",
          body: operation === "confirm" ? { request_id: requestId.current } : {},
        }) },
      );
      if (controller.signal.aborted) return;
      setAction(result);
      setUncertain(false);
    } catch (failure) {
      if (controller.signal.aborted) return;
      if (isAssistantAccessError(failure)) onAccessLost(failure);
      else {
        setUncertain(true);
        setError(assistantError(failure));
      }
    } finally {
      if (!controller.signal.aborted) {
        request.current = null;
        setPending(false);
      }
    }
  }

  const name = actionNames[action.kind];
  if (!name) return null;
  const deleted = action.kind === "soft_delete_project";
  const link = deleted ? projectTrash : projectPath(action.result?.project_id);
  const fields = actionFields.filter(([key]) => Object.hasOwn(action.params, key));
  return <section className="assistant-card" aria-label={name}>
    <strong>{name}</strong>
    <p role="status">{pending ? "Đang thực hiện…" : actionStatuses[action.status]}</p>
    {action.before?.project_title != null && <p>Dự án hiện tại: {fieldValue("project_title", action.before.project_title)}</p>}
    {fields.length > 0 && <dl>{fields.map(([key, label]) => <div key={key}>
      <dt>{label}</dt>
      <dd>{Object.hasOwn(action.before ?? {}, key) && <><del>{fieldValue(key, action.before?.[key])}</del>{" → "}</>}{fieldValue(key, action.params[key])}</dd>
    </div>)}</dl>}
    {action.status === "PENDING" && <p className="muted">Hết hạn {checkedAt(action.expires_at)}</p>}
    {action.status === "REJECTED" && <p>{action.result?.detail ?? "Quyền hoặc dữ liệu dự án có thể đã thay đổi. Hãy yêu cầu đề xuất mới."}</p>}
    {error && <p role="alert">{error}</p>}
    {action.status === "SUCCEEDED" && link && <Link to={link} onClick={onNavigate}>{deleted ? "Mở thùng rác" : "Mở dự án"}</Link>}
    {uncertain ? <button type="button" className="button secondary small" disabled={pending} onClick={() => void submit("status")}>Kiểm tra kết quả</button>
      : action.status === "PENDING" && <div className="assistant-actions">
        <button type="button" className="button small" disabled={pending} onClick={() => void submit("confirm")}>Xác nhận</button>
        <button type="button" className="button secondary small" disabled={pending} onClick={() => void submit("cancel")}>Hủy đề xuất</button>
      </div>}
  </section>;
}

export function MessageCard({ card, onNavigate, onAccessLost }: {
  card: Card; onNavigate: () => void; onAccessLost: (failure: unknown) => void;
}) {
  switch (card.kind) {
    case "projects":
      return <section className="assistant-card">
        <strong>Dự án</strong>
        {(card.page > 1 || card.items.length < card.total) && <p className="muted">
          Trang {number.format(card.page)} · Hiển thị {number.format(card.items.length)} trong {number.format(card.total)} dự án
        </p>}
        {card.items.length > 0 && <ul>{card.items.map(item => {
          const href = item.deleted_at ? projectTrash : projectPath(item.project_id);
          return <li key={item.project_id}>{href ? <Link to={href} onClick={onNavigate}>{item.project_title}</Link> : item.project_title}
            <small>{[projectTypes[item.project_type ?? ""], projectScopes[item.project_scope],
              item.deleted_at ? "Trong thùng rác" : statusNames[item.project_status_code] ?? item.project_status_code
            ].filter(Boolean).join(" · ")}</small>
          </li>;
        })}</ul>}
        {Boolean(card.sources?.length) && <><strong>Tệp nguồn</strong><ul>{card.sources?.map(source => {
          const href = validId(source.media_file_id) ? projectPath(card.items[0]?.project_id, new URLSearchParams({
            tab: "content", media: source.media_file_id,
          })) : undefined;
          return <li key={source.media_file_id}>
            {href ? <Link to={href} onClick={onNavigate}>{source.file_name}</Link> : source.file_name}
            <small>{fileKindNames[source.media_kind_code] ?? source.media_kind_code}
              {source.duration_ms != null && source.duration_ms > 0 && <> · {time(source.duration_ms)}</>}</small>
          </li>;
        })}</ul></>}
        {Boolean(card.jobs?.length) && <><strong>Tác vụ</strong><ul>{card.jobs?.map(job => <li key={job.job_id}>
          {statusNames[job.job_status_code] ?? job.job_status_code} · {number.format(job.progress_percent)}%
          <small>{job.job_id}</small>
          {job.diagnostic && <small>{job.diagnostic}</small>}
        </li>)}</ul></>}
        <small className="muted">Kiểm tra lúc {checkedAt(card.checked_at)}</small>
      </section>;
    case "billing":
      return <section className="assistant-card">
        <strong>{card.audience === "BUSINESS" ? "Ví công ty" : "Ví cá nhân"}</strong>
        <p>{card.billing_enabled ? <>{number.format(card.balance)} điểm Redis · {number.format(card.free_remaining)} lượt miễn phí</> : "Hệ thống đang tắt tính phí."}</p>
        {card.billing_enabled && <p>Cần {number.format(card.required_points)} điểm · Thiếu {number.format(card.shortfall)} điểm</p>}
        {!!card.files?.length && <ul>{card.files.map(file => <li key={file.media_file_id}>
          {file.file_name}<small>{time(file.duration_ms)} · {number.format(file.required_points)} điểm</small>
        </li>)}</ul>}
        {card.assumption && <p>{card.assumption}</p>}
        {card.package && <p>{card.package.name} · {number.format(card.package.amount_vnd)} ₫ · {number.format(card.package.points)} điểm</p>}
        {card.package?.remaining_points != null && <p>Còn {number.format(card.package.remaining_points)} điểm sau khi xử lý.</p>}
        <small className="muted">Kiểm tra lúc {checkedAt(card.checked_at)}</small>
      </section>;
    case "navigation": {
      const tab = card.tab === "media" ? "content" : card.tab;
      const href = card.page === "projects" ? "/projects"
        : card.page === "project" && (!tab || tabs.includes(tab)) ? projectPath(card.project_id, tab ? new URLSearchParams({ tab }) : undefined) : undefined;
      return href ? <p><Link to={href} onClick={onNavigate}>{card.label}</Link></p> : null;
    }
    case "action":
      return <ActionCard key={card.action.action_id + card.action.status} proposal={card.action} onNavigate={onNavigate} onAccessLost={onAccessLost} />;
    default:
      return null;
  }
}
