import { TopicCards } from "./TopicCards";
import { useEffect, useState, type FormEvent } from "react";
import { Download, FileText, History, Mail, Plus, RefreshCw, Save, Trash2, X } from "lucide-react";
import { api } from "../../../shared/api/client";
import { useUnsavedChanges } from "../../../shared/hooks/useUnsavedChanges";
import type { Capabilities, List, Minutes, Project } from "../../../shared/types";
import { date } from "../../../shared/lib/format";
import { Empty, ErrorBox, Loading, Modal } from "../../../shared/ui/components";
import { useAction } from "../../../shared/hooks/useAction";
import { useFilterList } from "../../../shared/ui/ListFilters";
import { useResource } from "../../../shared/hooks/useResource";
import { SourceLink } from "./SourceLink";
import { downloadMinutes } from "./downloadMinutes";
import { useNotice } from "../../../shared/ui/NoticeProvider";

const participantEmail = /^[^\s@<>;,]+@[^\s@<>;,]+\.[^\s@<>;,]+$/;

export function MinutesEditor({
  project,
  mediaId,
  minutesId,
  onSelect,
  seek,
  reportDirty,
}: {
  project: Project;
  mediaId?: string;
  minutesId?: string;
  onSelect?: (id: string) => void;
  seek: (ms: number) => void;
  reportDirty: (dirty: boolean) => void;
}) {
  const resource = useResource<Minutes>(
      minutesId ? `/minutes/${encodeURIComponent(minutesId)}` : `/projects/${project.project_id}/minutes/latest${mediaId ? "?media_file_id=" + encodeURIComponent(mediaId) : ""}`,
      !minutesId,
    ),
    history = useFilterList<List<Minutes>>(
      `/projects/${project.project_id}/minutes${mediaId ? "?media_file_id=" + encodeURIComponent(mediaId) : ""}`,
      [["meeting_title","Tên cuộc họp"],["created_at","Ngày tạo","date"]],
    ),
    capabilities = useResource<Capabilities>("/system/capabilities"),
    [value, setValue] = useState<Minutes | null>(null),
    [edited, setDirty] = useState(false),
    [emailDraft, setEmailDraft] = useState(""),
    [showHistory, setShowHistory] = useState(false),
    [pendingVersion, setPendingVersion] = useState<string | null>(null),
    action = useAction();
  const notice = useNotice();
  const dirty = edited || Boolean(emailDraft.trim());
  const participants = value?.participants ?? [];
  const wrongDocument = Boolean(resource.data && (resource.data.project_id !== project.project_id
    || (mediaId && resource.data.media_file_id && resource.data.media_file_id !== mediaId)));
  useEffect(() => {
    setValue(wrongDocument ? null : resource.data);
    setDirty(false);
    setEmailDraft("");
  }, [resource.data, wrongDocument]);
  useUnsavedChanges(dirty, reportDirty);
  useEffect(() => {
    if (pendingVersion && !dirty && !action.busy && onSelect) {
      setPendingVersion(null);
      onSelect(pendingVersion);
    }
  }, [pendingVersion, dirty, action.busy, onSelect]);
  function update(patch: Partial<Minutes>) {
    if (value) {
      setValue({ ...value, ...patch });
      setDirty(true);
    }
  }
  function collectParticipants(raw: string) {
    const entries = raw.split(/[,;\n]+/).map(entry => entry.trim()).filter(Boolean);
    if (entries.some(entry => entry.length > 200 || (entry.includes("@") && !participantEmail.test(entry)))) {
      notice("Nhập tên tối đa 200 ký tự hoặc địa chỉ email hợp lệ.", true);
      return null;
    }
    const unique = new Set(participants.map(entry => participantEmail.test(entry.trim()) ? entry.trim().toLowerCase() : entry.trim()));
    entries.forEach(entry => unique.add(participantEmail.test(entry) ? entry.toLowerCase() : entry));
    return [...unique];
  }
  function addParticipant(text = emailDraft) {
    const updated = collectParticipants(text);
    if (!updated) return;
    if (updated.length > participants.length) {
      update({ participants: updated });
      if (text.includes("@")) notice("Đã thêm thẻ email. Lưu biên bản để gửi thông báo.");
    }
    setEmailDraft("");
  }
  async function save(event: FormEvent) {
    event.preventDefault();
    if (!value || !dirty || !project.can_edit) return;
    const pendingParticipants = emailDraft.trim() ? collectParticipants(emailDraft) : participants;
    if (!pendingParticipants) return;
    await action.run(async () => {
      const result = await api.request<Minutes>(
        "/minutes/" + value.minutes_id,
        {
          method: "PATCH",
          body: {
            meeting_title: value.meeting_title,
            meeting_date: value.meeting_date?.slice(0, 10) || null,
            meeting_time: value.meeting_time || null,
            participants: pendingParticipants.map(name => name.trim()).filter(Boolean),
            notes_text: value.notes_text ?? "",
            summary_text: value.summary_text ?? "",
            topics: value.topics.map(
              ({ topic_title, topic_summary, source_start_ms }) => ({
                topic_title,
                topic_summary: topic_summary ?? "",
                source_start_ms,
              }),
            ),
            decisions: value.decisions.map(
              ({ decision_text, source_start_ms }) => ({
                decision_text,
                source_start_ms,
              }),
            ),
            action_items: value.action_items.map(
              ({
                item_title,
                item_description,
                assignee_name,
                due_date,
                action_item_status_code,
                source_start_ms,
              }) => ({
                item_title: item_title || null,
                item_description,
                assignee_name: assignee_name || "",
                due_date: due_date?.slice(0, 10) || null,
                action_item_status_code: action_item_status_code || null,
                source_start_ms,
              }),
            ),
          },
        },
      );
      setValue(result);
      setDirty(false);
      setEmailDraft("");
      if (onSelect) setPendingVersion(result.minutes_id);
      history.reload();
    }, "Đã lưu biên bản.");
  }
  if (wrongDocument) return <ErrorBox error="Biên bản không thuộc dự án hoặc tệp nguồn đã chọn." />;
  return (
    <div className="card panel">
      <div className="section-heading">
        <div>
          <h2>Biên bản cuộc họp</h2>
          <p>
            {value
              ? `Phiên bản ${value.version_no}${dirty ? " · Chưa lưu" : ""}`
              : "Tổng hợp các nội dung quan trọng từ bản ghi"}
          </p>
        </div>
        <div className="row-actions">
          {value && !resource.loading && !resource.error && (
            <button type="button" className="button secondary small" disabled={action.busy || dirty}
              onClick={() => action.run(() => downloadMinutes(value))}>
              <Download size={16} />
              Tải xuống Word
            </button>
          )}
          <button
            className="icon-button"
            aria-label="Lịch sử biên bản"
            onClick={() => {
              history.reload();
              setShowHistory(true);
            }}
          >
            <History size={18} />
          </button>
          {project.can_edit && (
            <button
              className="button secondary small"
              disabled={action.busy}
              onClick={() => {
                if (
                  dirty &&
                  !confirm("Bỏ chỉnh sửa chưa lưu và tạo biên bản mới?")
                )
                  return;
                action.run(async () => {
                  const generated = await api.request<Minutes>(
                      `/projects/${project.project_id}/minutes/generate${mediaId ? "?media_file_id=" + encodeURIComponent(mediaId) : ""}`,
                      { method: "POST" },
                    );
                  setValue(generated);
                  setDirty(false);
                  setEmailDraft("");
                  if (onSelect) setPendingVersion(generated.minutes_id);
                  history.reload();
                }, "Đã tạo biên bản. Hãy rà soát nội dung.");
              }}
            >
              <RefreshCw size={15} />
              {value ? "Tạo lại" : "Tạo biên bản"}
            </button>
          )}
        </div>
      </div>
      {value?.media_file_id === null && <p className="muted small-text">{"Ngu\u1ed3n ch\u01b0a x\u00e1c \u0111\u1ecbnh"}</p>}
      {capabilities.data?.llm && (
        <p className="provider-note">
          Tổ chức đã bật LLM. Tạo biên bản có thể gửi nội dung bản ghi đến nhà
          cung cấp đã cấu hình.
        </p>
      )}
      {resource.error ? (
        <ErrorBox error={resource.error} retry={resource.reload} />
      ) : resource.loading ? (
        <Loading />
      ) : !value ? (
        <Empty
          title="Chưa có biên bản"
          description="Xử lý âm thanh hoặc video trước, rồi tạo biên bản từ bản ghi hiện hành."
        />
      ) : (
        <form className="stack minutes-form" onSubmit={save}>
          <div className="notice-inline">
            <FileText size={17} />
            {value.llm_model_name
              ? `Nguồn tổng hợp: ${value.llm_model_name}.`
              : "Bản trích xuất từ nội dung nguồn."}{" "}
            Hãy rà soát trước khi sử dụng.
          </div>
          <fieldset disabled={!project.can_edit || action.busy}>
            <label>
              Tiêu đề cuộc họp
              <input
                required
                maxLength={300}
                value={value.meeting_title ?? ""}
                onChange={(event) =>
                  update({ meeting_title: event.target.value })
                }
              />
            </label>
            <label>
              Ngày họp
              <input
                type="date"
                value={value.meeting_date?.slice(0, 10) ?? ""}
                onChange={(event) =>
                  update({ meeting_date: event.target.value })
                }
              />
            </label>
            <label>
              Giờ họp
              <input
                type="time"
                value={value.meeting_time ?? ""}
                onChange={event => update({ meeting_time: event.target.value || null })}
              />
            </label>
            <div className="participant-email-field">
              <label htmlFor={project.can_edit ? "participant-entry" : undefined}>Thành phần tham gia</label>
              {participants.length > 0 && <ul className="participant-email-tags" aria-label="Người tham gia">
                {participants.map((name, index) => <li key={index}>
                  {participantEmail.test(name.trim()) && <Mail size={14} aria-hidden="true" />} <span>{name}</span>
                  {project.can_edit && <button type="button" aria-label={"Bỏ thẻ " + name}
                    onClick={() => update({ participants: participants.filter((_, i) => i !== index) })}><X size={14} /></button>}
                </li>)}
              </ul>}
              {project.can_edit && <>
                <div className="participant-email-entry">
                  <input id="participant-entry" autoComplete="off" value={emailDraft}
                    onChange={event => setEmailDraft(event.target.value)}
                    onPaste={event => {
                      const text = event.clipboardData.getData("text");
                      if (!emailDraft.trim() && /[,;\n]/.test(text)) {
                        event.preventDefault();
                        addParticipant(text);
                      }
                    }}
                    onKeyDown={event => {
                      if (!event.nativeEvent.isComposing && ["Enter", ",", ";"].includes(event.key)) {
                        event.preventDefault();
                        if (emailDraft.trim()) addParticipant();
                      }
                    }}
                    placeholder="Nhập tên hoặc email" />
                  <button type="button" className="button secondary small" disabled={!emailDraft.trim()}
                    onClick={() => addParticipant()}>Gắn thẻ</button>
                </div>
                <p className="muted small-text">Khi lưu, người được gắn thẻ có quyền xem dự án sẽ nhận thông báo trong ứng dụng.</p>
              </>}
            </div>
            <label>
              Tóm tắt
              <textarea
                rows={5}
                value={value.summary_text ?? ""}
                onChange={(event) =>
                  update({ summary_text: event.target.value })
                }
              />
            </label>
          </fieldset>
          <fieldset disabled={action.busy}>
            <TopicCards key={value.minutes_id} minutes={value} canEdit={project.can_edit} seek={seek}
              onChange={topics => update({ topics })} />
          </fieldset>
          <fieldset disabled={!project.can_edit || action.busy}>
            <div className="subsection-heading">
              <h3>Quyết định</h3>
              {project.can_edit && (
                <button
                  type="button"
                  className="text-button"
                  onClick={() =>
                    update({
                      decisions: [...value.decisions, { decision_text: "" }],
                    })
                  }
                >
                  <Plus size={15} />
                  Thêm quyết định
                </button>
              )}
            </div>
            {value.decisions.map((decision, i) => (
              <div className="inline-form" key={i}>
                <SourceLink ms={value.media_file_id === null ? null : decision.source_start_ms} seek={seek} />
                <label className="grow">
                  Quyết định {i + 1}
                  <textarea
                    required
                    rows={2}
                    value={decision.decision_text}
                    onChange={(event) =>
                      update({
                        decisions: value.decisions.map((item, index) =>
                          index === i
                            ? { ...item, decision_text: event.target.value }
                            : item,
                        ),
                      })
                    }
                  />
                </label>
                {project.can_edit && (
                  <button
                    type="button"
                    className="icon-button danger"
                    aria-label={"Xóa quyết định " + (i + 1)}
                    onClick={() =>
                      update({
                        decisions: value.decisions.filter(
                          (_, index) => index !== i,
                        ),
                      })
                    }
                  >
                    <Trash2 size={15} />
                  </button>
                )}
              </div>
            ))}
            <div className="subsection-heading">
              <h3>Công việc cần thực hiện</h3>
              {project.can_edit && (
                <button
                  type="button"
                  className="text-button"
                  onClick={() =>
                    update({
                      action_items: [
                        ...value.action_items,
                        {
                          item_title: null,
                          item_description: "",
                          assignee_name: "",
                          due_date: null,
                          action_item_status_code: null,
                        },
                      ],
                    })
                  }
                >
                  <Plus size={15} />
                  Thêm công việc
                </button>
              )}
            </div>
            {value.action_items.map((item, i) => (
              <div className="nested-card" key={i}>
                <div className="nested-heading">
                  <strong>Công việc {i + 1}</strong>
                  <SourceLink ms={value.media_file_id === null ? null : item.source_start_ms} seek={seek} />
                  {project.can_edit && (
                    <button
                      type="button"
                      className="icon-button danger"
                      aria-label={"Xóa công việc " + (i + 1)}
                      onClick={() =>
                        update({
                          action_items: value.action_items.filter(
                            (_, index) => index !== i,
                          ),
                        })
                      }
                    >
                      <Trash2 size={15} />
                    </button>
                  )}
                </div>
                <label>
                  Tên công việc
                  <input
                    maxLength={300}
                    value={item.item_title ?? ""}
                    onChange={event => update({
                      action_items: value.action_items.map((item, index) =>
                        index === i ? { ...item, item_title: event.target.value || null } : item,
                      ),
                    })}
                  />
                </label>
                <label>
                  Nội dung công việc
                  <textarea
                    required
                    rows={2}
                    value={item.item_description}
                    onChange={(event) =>
                      update({
                        action_items: value.action_items.map((item, index) =>
                          index === i
                            ? { ...item, item_description: event.target.value }
                            : item,
                        ),
                      })
                    }
                  />
                </label>
                <div className="inline-form">
                  <label>
                    Người phụ trách
                    <input
                      value={item.assignee_name ?? ""}
                      maxLength={200}
                      placeholder="Chưa xác định"
                      onChange={(event) =>
                        update({
                          action_items: value.action_items.map((item, index) =>
                            index === i
                              ? { ...item, assignee_name: event.target.value }
                              : item,
                          ),
                        })
                      }
                    />
                  </label>
                  <label>
                    Hạn hoàn thành
                    {!item.due_date && <small className="muted">Chưa xác định</small>}
                    <input
                      type="date"
                      value={item.due_date?.slice(0, 10) ?? ""}
                      onChange={(event) =>
                        update({
                          action_items: value.action_items.map((item, index) =>
                            index === i
                              ? { ...item, due_date: event.target.value }
                              : item,
                          ),
                        })
                      }
                    />
                  </label>
                </div>
                <label>
                  Trạng thái
                  <select
                    value={item.action_item_status_code ?? ""}
                    onChange={(event) =>
                      update({
                        action_items: value.action_items.map((item, index) =>
                          index === i
                            ? {
                                ...item,
                                action_item_status_code: event.target.value || null,
                              }
                            : item,
                        ),
                      })
                    }
                  >
                    <option value="">Chưa xác định</option>
                    <option value="OPEN">Chưa thực hiện</option>
                    <option value="IN_PROGRESS">Đang thực hiện</option>
                    <option value="DONE">Hoàn thành</option>
                    <option value="CANCELED">Đã hủy</option>
                  </select>
                </label>
              </div>
            ))}
            <label>
              Nội dung cần lưu ý hoặc xác nhận lại
              <textarea
                rows={4}
                value={value.notes_text ?? ""}
                onChange={event => update({ notes_text: event.target.value })}
              />
            </label>
          </fieldset>
          <div className="form-actions">
            {project.can_edit && (
              <button type="submit" className="button" disabled={action.busy || !dirty}>
                <Save size={16} />
                Lưu biên bản
              </button>
            )}
            {dirty && <small className="muted">Lưu thay đổi để tải bản đã sửa.</small>}
          </div>
        </form>
      )}
      {showHistory && (
        <Modal title="Lịch sử biên bản" onClose={() => setShowHistory(false)}>
          {history.filters}
          {history.error ? (
            <ErrorBox error={history.error} retry={history.reload} />
          ) : history.loading ? (
            <Loading />
          ) : history.data?.items.length ? (
            <div className="version-list">
              {history.data.items.map((item) => (
                <div key={item.minutes_id}>
                  <div>
                    <strong>{item.meeting_title}</strong>
                    {item.media_file_id === null && <small>{"Ngu\u1ed3n ch\u01b0a x\u00e1c \u0111\u1ecbnh"}</small>}
                    <small>
                      Phiên bản {item.version_no} · {date(item.created_at)}
                    </small>
                  </div>
                  <button
                    className="button secondary small"
                    disabled={action.busy}
                    onClick={() => {
                      if (onSelect) { onSelect(item.minutes_id); return; }
                      if (
                        !dirty ||
                        confirm("Bỏ chỉnh sửa chưa lưu để mở phiên bản này?")
                      ) {
                        setValue(item);
                        setDirty(false);
                        setShowHistory(false);
                      }
                    }}
                  >
                    Mở
                  </button>
                </div>
              ))}
            </div>
          ) : (
            <Empty title="Chưa có lịch sử" />
          )}
        </Modal>
      )}
    </div>
  );
}

