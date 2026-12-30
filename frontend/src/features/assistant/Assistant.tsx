import { collectPages, useFilters } from "../../shared/ui/ListFilters";
import { ArrowUp, AudioLines, FolderOpen, MessageCircle, Paperclip, Pencil, Plus, Square, Trash2, X } from "lucide-react";
import { useEffect, useId, useRef, useState, type FormEvent } from "react";
import { Link } from "react-router-dom";
import { api } from "../../shared/api/client";
import { useResource } from "../../shared/hooks/useResource";
import type { List, Project } from "../../shared/types";
import { ErrorBox, Loading } from "../../shared/ui/components";
import { assistantError, CitationList, isAssistantAccessError, MessageCard } from "./MessageCard";
import type { Capabilities, Conversation, ConversationDetail, Scope } from "./types";
import "./assistant.css";
import { GuideChat } from "../help/GuideChat";
import { isGuideQuestion } from "../help/guides";
import { useAuth } from "../auth/AuthProvider";

const paths = "/assistant/conversations";
const suggestions = ["So sánh gói nạp cá nhân và công ty", "Tư vấn gói nạp cho 30 giờ", "Cách ghi cuộc họp Google Meet", "Hướng dẫn upload", "Xem dự án của tôi", "Tạo dự án"];

function conversationUrl(id: string) {
  return paths + "/" + encodeURIComponent(id);
}

type Turn = { content: string; request_id: string; creationId: string; conversationId?: string };
type Work = "send" | "create" | "delete" | "edit";
type Editor = { text: string; messageId?: string };

function ConversationPanel({ projectId, onClose, admin, openGuide }: { projectId?: string; onClose: () => void; admin: boolean; openGuide: (question: string) => void }) {
  const scope: Scope = projectId ? "PROJECT" : "SUPPORT";
  const scopeQuery = new URLSearchParams({ scope, ...(projectId ? { project_id: projectId } : {}) });
  const view = useFilters([["title","Tên hội thoại"],["updated_at","Cập nhật","date"]]);
  const history = useResource<List<Conversation>>(paths + "?" + scopeQuery.toString(), false, view.filtering ? collectPages<List<Conversation>> : undefined);
  const matchesScope = (item: Conversation) => item.scope === scope && (item.project_id ?? undefined) === projectId;
  const conversations = (history.data?.items ?? []).filter(matchesScope);
  const [selected, setSelected] = useState<string>();
  const id = selected ?? conversations[0]?.conversation_id;
  const detail = useResource<ConversationDetail>(id ? conversationUrl(id) : null);
  const [updated, setUpdated] = useState<ConversationDetail | null>(null);
  const [accessError, setAccessError] = useState("");
  const latest = updated?.conversation_id === id ? updated : detail.data;
  const conversation = !accessError && !detail.error && latest && latest.conversation_id === id && matchesScope(latest) ? latest : null;
  const [draft, setDraft] = useState("");
  const [editor, setEditor] = useState<Editor>();
  const [retry, setRetry] = useState<Turn | null>(null);
  const [busy, setBusy] = useState<Work | null>(null);
  const [error, setError] = useState("");
  const [deletePrompt, setDeletePrompt] = useState(false);
  const createId = useRef<string | null>(null);
  const request = useRef<AbortController | null>(null);
  const composer = useRef<HTMLTextAreaElement>(null);
  const log = useRef<HTMLDivElement>(null);

  useEffect(() => () => request.current?.abort(), []);
  useEffect(() => {
    if (log.current) log.current.scrollTop = log.current.scrollHeight;
  }, [conversation?.items.length, id, busy, deletePrompt, error, accessError, detail.error, history.error]);

  function choose(next?: string) {
    setSelected(next);
    setUpdated(null);
    setDraft("");
    setEditor(undefined);
    setRetry(null);
    setError("");
    setAccessError("");
    setDeletePrompt(false);
    createId.current = null;
  }

  function start(work: Work) {
    if (request.current) return null;
    const controller = new AbortController();
    request.current = controller;
    setBusy(work);
    setError("");
    setDeletePrompt(false);
    return controller;
  }

  function finish(controller: AbortController) {
    if (request.current !== controller) return;
    request.current = null;
    setBusy(null);
  }

  function stop() {
    request.current?.abort();
    request.current = null;
    setBusy(null);
    setError("Đã dừng chờ. Máy chủ có thể vẫn đang xử lý tin nhắn.");
  }

  function showAccessLost(failure: unknown) {
    request.current?.abort();
    request.current = null;
    setBusy(null);
    setRetry(null);
    setDraft("");
    setEditor(undefined);
    setError("");
    setAccessError(assistantError(failure));
    setUpdated(null);
    detail.setData(null);
  }

  function showFailure(failure: unknown) {
    if (isAssistantAccessError(failure)) showAccessLost(failure);
    else setError(assistantError(failure));
  }

  function reloadDetail() {
    setUpdated(null);
    detail.setData(null);
    setAccessError("");
    if (id) detail.reload();
    else history.reload();
  }

  async function create(requestId: string, signal: AbortSignal) {
    const item = await api.request<Conversation>(paths, {
      method: "POST",
      signal,
      body: { scope, ...(projectId ? { project_id: projectId } : {}), request_id: requestId },
    });
    if (!matchesScope(item)) throw new Error("Conversation scope mismatch");
    return item;
  }

  function selectCreated(item: Conversation) {
    setSelected(item.conversation_id);
    history.reload();
  }

  async function newConversation() {
    const controller = start("create");
    if (!controller) return;
    createId.current ??= crypto.randomUUID();
    try {
      const item = await create(createId.current, controller.signal);
      if (controller.signal.aborted) return;
      choose(item.conversation_id);
      selectCreated(item);
      composer.current?.focus();
    } catch (failure) {
      if (!controller.signal.aborted) showFailure(failure);
    } finally {
      finish(controller);
    }
  }

  async function send(turn: Turn) {
    const controller = start("send");
    if (!controller) return;
    setRetry(turn);
    try {
      let conversationId = turn.conversationId;
      if (!conversationId) {
        const item = await create(turn.creationId, controller.signal);
        if (controller.signal.aborted) return;
        selectCreated(item);
        conversationId = item.conversation_id;
        setRetry({ ...turn, conversationId });
      }
      const response = await api.request<ConversationDetail>(conversationUrl(conversationId) + "/messages", {
        method: "POST",
        signal: controller.signal,
        body: { content: turn.content, request_id: turn.request_id },
      });
      if (controller.signal.aborted) return;
      if (!matchesScope(response) || response.conversation_id !== conversationId) throw new Error("Conversation scope mismatch");
      setUpdated(response);
      setDraft("");
      setRetry(null);
      history.reload();
    } catch (failure) {
      if (!controller.signal.aborted) showFailure(failure);
    } finally {
      finish(controller);
    }
  }

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const content = draft.trim();
    if (!content || content.length > 4000 || retry || busy) return;
    if (isGuideQuestion(content, admin)) {
      setDraft("");
      openGuide(content);
      return;
    }
    void send({ content, request_id: crypto.randomUUID(), creationId: createId.current ?? crypto.randomUUID(), conversationId: id });
  }

  async function saveEdit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const text = editor?.text.trim();
    if (!id || !editor || !text) return;
    const controller = start("edit");
    if (!controller) return;
    try {
      const messageId = editor.messageId;
      const response = await api.request<ConversationDetail>(
        conversationUrl(id) + (messageId ? "/messages/" + encodeURIComponent(messageId) : ""),
        { method: "PATCH", body: messageId ? { content: text } : { title: text }, signal: controller.signal },
      );
      if (controller.signal.aborted) return;
      if (!matchesScope(response) || response.conversation_id !== id) throw new Error("Conversation scope mismatch");
      setUpdated(response);
      setEditor(undefined);
      history.reload();
    } catch (failure) {
      if (!controller.signal.aborted) showFailure(failure);
    } finally {
      finish(controller);
    }
  }

  async function remove() {
    if (!id) return;
    const controller = start("delete");
    if (!controller) return;
    try {
      await api.request(conversationUrl(id), { method: "DELETE", signal: controller.signal });
      if (controller.signal.aborted) return;
      history.setData({ items: conversations.filter(item => item.conversation_id !== id), total: Math.max(0, (history.data?.total ?? 1) - 1) });
      choose();
      history.reload();
    } catch (failure) {
      if (!controller.signal.aborted) showFailure(failure);
    } finally {
      finish(controller);
    }
  }

  const loading = (history.loading && !history.data) || (detail.loading && !conversation);
  const ready = !loading && (!id || Boolean(conversation)) && !accessError && !history.error;
  return <>
    {(view.filtering || conversations.length > 1) && view.filters}
      <div className="assistant-history">
      <label>
        <MessageCircle size={16} aria-hidden="true" />
        <span className="sr-only">Hội thoại</span>
        <select value={id ?? ""} disabled={Boolean(busy) || !conversations.length} onChange={event => choose(event.target.value)}>
          {id && !conversations.some(item => item.conversation_id === id) && <option value={id}>Hội thoại mới</option>}
          {!id && <option value="">Chưa có hội thoại</option>}
          {conversations.filter(item => item.conversation_id === id || view.matches(item)).map(item => <option key={item.conversation_id} value={item.conversation_id}>
            {conversation?.conversation_id === item.conversation_id ? conversation.title : item.title}
          </option>)}
        </select>
      </label>
      <button type="button" className="assistant-control" aria-label="Hội thoại mới" title="Hội thoại mới"
        disabled={Boolean(busy)} onClick={() => void newConversation()}><Plus size={18} /></button>
      {conversation && <button type="button" className="assistant-control" aria-label="Đổi tên hội thoại" title="Đổi tên hội thoại"
        disabled={Boolean(busy)} onClick={() => setEditor({ text: conversation.title })}><Pencil size={16} /></button>}
      {id && <button type="button" className="assistant-control" aria-label="Xóa hội thoại" title="Xóa hội thoại"
        disabled={Boolean(busy)} onClick={() => setDeletePrompt(true)}><Trash2 size={16} /></button>}
    </div>
    <div className="assistant-log" ref={log} role="log" aria-label="Tin nhắn" tabIndex={0}>
      {loading && <Loading />}
      {ready && !busy && !conversation?.items.length && <div className="assistant-starters">
        <span className="assistant-greeting-icon"><AudioLines size={27} /></span>
        <h3>Chào bạn!</h3>
        <p>Bạn muốn làm gì trong Thanh Âm hôm nay?</p>
        <div className="assistant-actions">
          {(projectId
            ? ["Tiến độ dự án", "Mở tác vụ", "Mở biên bản", "Tóm tắt biên bản", ...suggestions]
            : ["Liệt kê dự án đang xử lý", "Liệt kê dự án bị lỗi", ...suggestions]).map(text => <button type="button"
            className="assistant-suggestion" disabled={Boolean(retry)} key={text}
            onClick={() => { setDraft(text); composer.current?.focus(); }}>{text}</button>)}
        </div>
      </div>}
      {conversation?.items.map(message => <article className={"assistant-message assistant-" + message.role} key={message.message_id}>
        <strong>{message.role === "user" ? "Bạn" : "Trợ lý Thanh Âm"}</strong>
        {message.content && <p className="assistant-text">{message.content}</p>}
        {message.attachment && id && <button type="button" className="button secondary small assistant-file"
          onClick={() => void api.download(conversationUrl(id) + "/messages/" + encodeURIComponent(message.message_id) + "/attachment",
            message.attachment!.file_name).catch(showFailure)}>
          <Paperclip size={15} />{message.attachment.file_name}
        </button>}
        {message.role === "user" && !message.redacted && (message.content || message.attachment) && <div className="assistant-actions">
          <button type="button" className="button secondary small" disabled={Boolean(busy)}
            onClick={() => setEditor({ text: message.content, messageId: message.message_id })}>Sửa tin nhắn</button>
          {message.edited && <small className="muted">Đã chỉnh sửa</small>}
        </div>}
        <CitationList citations={message.citations} projectId={projectId} onNavigate={onClose} />
        {message.cards.map((card, index) => <MessageCard key={index} card={card} onNavigate={onClose} onAccessLost={showAccessLost} />)}
      </article>)}
      {busy === "send" && <>
        {retry && <article className="assistant-message assistant-user">
          <strong>Bạn</strong><p className="assistant-text">{retry.content}</p>
        </article>}
        <div className="assistant-waiting" role="status">
          <span className="assistant-typing" aria-hidden="true"><i /><i /><i /></span>
          Đang chờ phản hồi…
        </div>
      </>}
      {history.error && <ErrorBox error="Không thể tải danh sách hội thoại." retry={history.reload} />}
      {(accessError || detail.error) && <ErrorBox
        error={accessError || "Không thể mở hội thoại. Quyền truy cập có thể đã thay đổi."} retry={reloadDetail} />}
      {error && <p className="assistant-error" role="alert">{error}</p>}
      {retry && !busy && <div className="assistant-actions">
        <button type="button" className="button small secondary" onClick={() => void send(retry)}>Gửi lại tin nhắn</button>
        <button type="button" className="button small secondary" onClick={() => {
          setRetry(null);
          setError("");
          reloadDetail();
        }}>Về hội thoại</button>
      </div>}
      {deletePrompt && <div className="assistant-card">
        <p>Xóa lịch sử của hội thoại này?</p>
        <div className="assistant-actions">
          <button type="button" className="button small danger" onClick={() => void remove()}>Xóa lịch sử</button>
          <button type="button" className="button secondary small" onClick={() => setDeletePrompt(false)}>Giữ hội thoại</button>
        </div>
      </div>}
    </div>
    {editor && <form className="assistant-edit stack compact" onSubmit={saveEdit}>
      <label>
        {editor.messageId ? "Nội dung tin nhắn" : "Tên hội thoại"}
        {editor.messageId
          ? <textarea autoFocus required rows={2} maxLength={4000} value={editor.text}
              onChange={event => setEditor({ ...editor, text: event.target.value })} />
          : <input autoFocus required maxLength={200} value={editor.text}
              onChange={event => setEditor({ ...editor, text: event.target.value })} />}
      </label>
      <div className="assistant-actions">
        <button className="button small" disabled={Boolean(busy) || !editor.text.trim()}>Lưu</button>
        <button type="button" className="button secondary small" disabled={Boolean(busy)} onClick={() => setEditor(undefined)}>Hủy</button>
      </div>
    </form>}
    <form className="assistant-composer" onSubmit={submit}>
      <label className="sr-only" htmlFor="assistant-input">Tin nhắn của bạn</label>
      <textarea id="assistant-input" ref={composer} rows={2} maxLength={4000} placeholder="Nhập tin nhắn…"
        value={draft} onChange={event => setDraft(event.target.value)} disabled={Boolean(busy) || Boolean(retry) || !ready} />
      {busy === "send" ? <button type="button" className="assistant-send" aria-label="Dừng chờ" title="Dừng chờ" onClick={stop}><Square size={17} /></button>
        : <button type="submit" className="assistant-send" aria-label="Gửi" title="Gửi"
          disabled={!draft.trim() || Boolean(busy) || Boolean(retry) || !ready}><ArrowUp size={21} /></button>}
    </form>
  </>;
}

function AssistantDialog({ id, capability, routeProjectId, onClose }: {
  id: string; capability: Capabilities; routeProjectId?: string; onClose: () => void;
}) {
  const admin = useAuth().user?.user_role_code === "ADMIN";
  const [showGuide, setShowGuide] = useState(false);
  const [question, ask] = useState("");
  const titleId = useId();
  const closeButton = useRef<HTMLButtonElement>(null);
  const [projectScope, setProjectScope] = useState(Boolean(routeProjectId));
  const projectId = projectScope ? routeProjectId : undefined;
  const { data: project } = useResource<Project>(routeProjectId ? "/projects/" + encodeURIComponent(routeProjectId) : null);
  const projectLabel = project?.project_title ? "Dự án: " + project.project_title : "Dự án đang chọn";
  const status = capability.model_ready !== true ? "Mô hình chưa sẵn sàng"
    : capability.local_verified === true ? "AI cục bộ · Sẵn sàng" : "Sẵn sàng";
  useEffect(() => closeButton.current?.focus(), []);
  return <dialog open id={id} className="assistant-dialog" aria-labelledby={titleId}>
    <div className="assistant-heading">
      <span className="assistant-brand"><AudioLines size={23} /></span>
      <div>
        <h2 id={titleId}>Trợ lý Thanh Âm</h2>
        <p className="assistant-status" data-ready={capability.model_ready === true}>{status}</p>
      </div>
      <button ref={closeButton} type="button" className="assistant-control assistant-close"
        aria-label="Đóng trợ lý" title="Đóng trợ lý" onClick={onClose}><X size={21} /></button>
    </div>
    <div className="assistant-modes" role="group" aria-label="Chế độ trợ lý">
      <button type="button" aria-pressed={!showGuide} onClick={() => setShowGuide(false)}>Trò chuyện</button>
      <button type="button" aria-pressed={showGuide} onClick={() => setShowGuide(true)}>Hướng dẫn</button>
    </div>
    {showGuide && <section className="assistant-panel">
      <GuideChat question={question} ask={ask} admin={admin} onClose={onClose} />
    </section>}
    <section className="assistant-panel" hidden={showGuide}>
      {routeProjectId && <div className="assistant-scope">
        <label>
          <FolderOpen size={16} aria-hidden="true" />
          <span className="sr-only">Phạm vi</span>
          <select value={projectScope ? "PROJECT" : "SUPPORT"} onChange={event => setProjectScope(event.target.value === "PROJECT")}>
            <option value="SUPPORT">Hỗ trợ hệ thống</option>
            <option value="PROJECT">{projectLabel}</option>
          </select>
        </label>
      </div>}
      {capability.model_ready !== true && <div className="assistant-card assistant-unavailable">
        <p>Bạn vẫn có thể mở các trang của Thanh Âm.</p>
        <div className="assistant-actions"><Link onClick={onClose} to="/projects">Mở dự án</Link><Link onClick={onClose} to="/payments">Gói nạp</Link></div>
      </div>}
      <ConversationPanel key={projectId ?? "support"} projectId={projectId} onClose={onClose}
        admin={admin} openGuide={text => { ask(text); setShowGuide(true); }} />
    </section>
  </dialog>;
}

export function Assistant({ projectId }: { projectId?: string }) {
  const { data } = useResource<Capabilities>("/assistant/capabilities");
  const [open, setOpen] = useState(false);
  const dialogId = useId();
  const trigger = useRef<HTMLButtonElement>(null);
  if (data?.enabled !== true) return null;
  function close() {
    setOpen(false);
    trigger.current?.focus();
  }
  return <div className="assistant-dock" onKeyDown={event => {
    if (open && event.key === "Escape" && !event.defaultPrevented) {
      event.preventDefault();
      event.stopPropagation();
      close();
    }
  }}>
    <button ref={trigger} type="button" className="assistant-trigger" aria-label="Trợ lý Thanh Âm" title="Trợ lý Thanh Âm"
      aria-haspopup="dialog" aria-controls={open ? dialogId : undefined} aria-expanded={open}
      onClick={() => open ? close() : setOpen(true)}>
      {open ? <X size={25} /> : <MessageCircle size={27} />}
    </button>
    {open && <AssistantDialog id={dialogId} key={projectId ?? "support"} capability={data} routeProjectId={projectId} onClose={close} />}
  </div>;
}
