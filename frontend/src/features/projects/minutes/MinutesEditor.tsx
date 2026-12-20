import { useEffect, useState, type FormEvent } from "react";
import { Download, FileText, History, Plus, RefreshCw, Save, Trash2 } from "lucide-react";
import { api } from "../../../shared/api/client";
import type { Capabilities, List, Minutes, Project } from "../../../shared/types";
import { date } from "../../../shared/lib/format";
import { Empty, ErrorBox, Loading, Modal } from "../../../shared/ui/components";
import { useAction } from "../../../shared/hooks/useAction";
import { useResource } from "../../../shared/hooks/useResource";
import { SourceLink } from "./SourceLink";
import { downloadMinutes } from "./downloadMinutes";
import "./minutes.css";

export function MinutesEditor({
  project,
  mediaId,
  minutesId,
  onSelect,
  seek,
  reportDirty,
  reportBusy,
}: {
  project: Project;
  mediaId?: string;
  minutesId?: string;
  onSelect?: (id: string) => void;
  seek: (ms: number) => void;
  reportDirty: (dirty: boolean) => void;
  reportBusy?: (busy: boolean) => void;
}) {
  const resource = useResource<Minutes>(
      minutesId ? `/minutes/${encodeURIComponent(minutesId)}` : `/projects/${project.project_id}/minutes/latest${mediaId ? "?media_file_id=" + encodeURIComponent(mediaId) : ""}`,
      !minutesId,
    ),
    history = useResource<List<Minutes>>(
      `/projects/${project.project_id}/minutes${mediaId ? "?media_file_id=" + encodeURIComponent(mediaId) : ""}`,
    ),
    capabilities = useResource<Capabilities>("/system/capabilities"),
    [value, setValue] = useState<Minutes | null>(null),
    [dirty, setDirty] = useState(false),
    [showHistory, setShowHistory] = useState(false),
    [pendingVersion, setPendingVersion] = useState<string | null>(null),
    action = useAction();
  const belongsHere = (document: Minutes) => document.project_id === project.project_id
    && (!mediaId || !document.media_file_id || document.media_file_id === mediaId);
  const wrongDocument = Boolean(resource.data && !belongsHere(resource.data));
  const versions = history.data?.items.filter(belongsHere) ?? [];
  const generationBlocked = action.busy || resource.loading || Boolean(resource.error)
    || capabilities.loading || Boolean(capabilities.error);
  useEffect(() => {
    setValue(wrongDocument ? null : resource.data);
    setDirty(false);
  }, [resource.data, wrongDocument]);
  useEffect(() => {
    reportDirty(dirty);
    return () => reportDirty(false);
  }, [dirty, reportDirty]);
  useEffect(() => {
    reportBusy?.(action.busy);
    return () => reportBusy?.(false);
  }, [action.busy, reportBusy]);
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
  async function save(event: FormEvent) {
    event.preventDefault();
    if (!value || !project.can_edit || action.busy || resource.loading || resource.error || wrongDocument) return;
    await action.run(async () => {
      const result = await api.request<Minutes>(
        "/minutes/" + value.minutes_id,
        {
          method: "PATCH",
          body: {
            meeting_title: value.meeting_title,
            meeting_date: value.meeting_date || null,
            meeting_time: value.meeting_time || null,
            participants: (value.participants ?? []).map(name => name.trim()).filter(Boolean),
            notes_text: value.notes_text ?? "",
            summary_text: value.summary_text,
            topics: value.topics.map(
              ({ topic_title, topic_summary, source_start_ms }) => ({
                topic_title,
                topic_summary,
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
                due_date: due_date || null,
                action_item_status_code,
                source_start_ms,
              }),
            ),
          },
        },
      );
      if (!belongsHere(result)) throw new Error("Biên bản không thuộc dự án hoặc tệp nguồn đã chọn.");
      setValue(result);
      setDirty(false);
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
          {value && <button type="button" className="button secondary small minutes-download" onClick={() => action.run(() => downloadMinutes(value))}>
            <Download size={15} /> Tải Word
          </button>}
        </div>
        <div className="row-actions">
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
              disabled={generationBlocked}
              onClick={() => {
                if (generationBlocked) return;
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
                  if (!belongsHere(generated)) throw new Error("Biên bản không thuộc dự án hoặc tệp nguồn đã chọn.");
                  setValue(generated);
                  setDirty(false);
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
      {value && !value.media_file_id && <p className="muted small-text">Nguồn chưa xác định</p>}
      {capabilities.error && <ErrorBox error={capabilities.error} retry={capabilities.reload} />}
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
                value={value.meeting_title}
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
            <label>
              Thành phần tham gia (mỗi người một dòng)
              <textarea
                rows={3}
                value={(value.participants ?? []).join("\n")}
                onChange={event => update({ participants: event.target.value.split("\n") })}
              />
            </label>
            <label>
              Tóm tắt
              <textarea
                rows={5}
                value={value.summary_text}
                onChange={(event) =>
                  update({ summary_text: event.target.value })
                }
              />
            </label>
            <div className="subsection-heading">
              <h3>Chủ đề thảo luận</h3>
              {project.can_edit && (
                <button
                  type="button"
                  className="text-button"
                  onClick={() =>
                    update({
                      topics: [
                        ...value.topics,
                        { topic_title: "", topic_summary: "" },
                      ],
                    })
                  }
                >
                  <Plus size={15} />
                  Thêm chủ đề
                </button>
              )}
            </div>
            {value.topics.map((topic, i) => (
              <div className="nested-card" key={i}>
                <div className="nested-heading">
                  <strong>Chủ đề {i + 1}</strong>
                  <SourceLink ms={!value.media_file_id ? null : topic.source_start_ms} seek={seek} />
                  {project.can_edit && (
                    <button
                      type="button"
                      className="icon-button danger"
                      aria-label={"Xóa chủ đề " + (i + 1)}
                      onClick={() =>
                        update({
                          topics: value.topics.filter(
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
                  Tên chủ đề
                  <input
                    required
                    value={topic.topic_title}
                    onChange={(event) =>
                      update({
                        topics: value.topics.map((item, index) =>
                          index === i
                            ? { ...item, topic_title: event.target.value }
                            : item,
                        ),
                      })
                    }
                  />
                </label>
                <label>
                  Nội dung
                  <textarea
                    rows={3}
                    value={topic.topic_summary}
                    onChange={(event) =>
                      update({
                        topics: value.topics.map((item, index) =>
                          index === i
                            ? { ...item, topic_summary: event.target.value }
                            : item,
                        ),
                      })
                    }
                  />
                </label>
              </div>
            ))}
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
                <SourceLink ms={!value.media_file_id ? null : decision.source_start_ms} seek={seek} />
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
                  <SourceLink ms={!value.media_file_id ? null : item.source_start_ms} seek={seek} />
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
          {project.can_edit && (
            <div className="form-actions">
              <button className="button" disabled={action.busy || !dirty}>
                <Save size={16} />
                Lưu biên bản
              </button>
            </div>
          )}
        </form>
      )}
      {showHistory && (
        <Modal title="Lịch sử biên bản" onClose={() => setShowHistory(false)}>
          {history.error ? (
            <ErrorBox error={history.error} retry={history.reload} />
          ) : history.loading ? (
            <Loading />
          ) : versions.length ? (
            <div className="version-list">
              {versions.map((item) => (
                <div key={item.minutes_id}>
                  <div>
                    <strong>{item.meeting_title}</strong>
                    {!item.media_file_id && <small>Nguồn chưa xác định</small>}
                    <small>
                      Phiên bản {item.version_no} · {date(item.created_at)}
                    </small>
                  </div>
                  <button
                    className="button secondary small"
                    disabled={action.busy}
                    onClick={() => {
                      if (
                        !dirty ||
                        confirm("Bỏ chỉnh sửa chưa lưu để mở phiên bản này?")
                      ) {
                        setValue(item);
                        setDirty(false);
                        setShowHistory(false);
                        if (onSelect) setPendingVersion(item.minutes_id);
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
