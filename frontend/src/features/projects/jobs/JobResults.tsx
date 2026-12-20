import { api } from "../../../shared/api/client";
import type { ExportFile, Job, Minutes, Transcript } from "../../../shared/types";
import { useAction } from "../../../shared/hooks/useAction";
import { useResource } from "../../../shared/hooks/useResource";
import { Empty, ErrorBox, Loading, Modal } from "../../../shared/ui/components";
import { time } from "../../../shared/lib/format";
import { downloadMinutes } from "../minutes/downloadMinutes";
import { TopicCards } from "../minutes/TopicCards";
import { SourceLink } from "../minutes/SourceLink";

const actionStatus: Record<string, string> = {
  OPEN: "Chưa thực hiện", IN_PROGRESS: "Đang thực hiện", DONE: "Hoàn thành", CANCELED: "Đã hủy",
};

export function JobResults({ job, onClose, onSource }: { job: Job; onClose: () => void; onSource?: (ms: number) => void }) {
  const resource = useResource<{
    media: { media_file_id: string; file_name: string };
    transcript: Transcript | null;
    minutes: (Minutes & { transcript_id: string; transcript_version_no: number }) | null;
    exports: ExportFile[];
    ocr: { document_text: string } | null;
  }>(`/jobs/${job.job_id}/results`);
  const action = useAction();
  const value = resource.data;
  const sourceMismatch = value && job.media_file_id && value.media.media_file_id !== job.media_file_id;
  return <Modal title="Kết quả tác vụ" onClose={onClose}>
    {resource.error || sourceMismatch ? <ErrorBox error={resource.error || "Tệp nguồn kết quả không khớp với tác vụ."} retry={resource.reload} /> : resource.loading ? <Loading /> : value ? <div className="stack job-results">
      <p>{value.media.file_name}</p>
      <button className="button secondary small" disabled={action.busy} onClick={() => action.run(() =>
        api.download(`/media/${value.media.media_file_id}/download`, value.media.file_name))}>Tải tệp nguồn</button>
      {value.transcript && <>
        <h3>Bản ghi · phiên bản {value.transcript.version_no}</h3>
        <p className="muted small-text">Bản ghi thuộc lần xử lý này. Các tệp bên dưới giữ phiên bản tại thời điểm xuất.</p>
        <div className="preview-text">{value.transcript.segments.map((segment, index) => {
          const speaker = value.transcript!.speakers?.find(row => row.speaker_id === segment.speaker_id);
          return <p key={index}>
            <small>{time(segment.start_ms)} – {time(segment.end_ms)}</small>{" "}
            <SourceLink ms={segment.start_ms} seek={onSource} />
            {speaker && <strong> · {speaker.display_name || speaker.speaker_label}</strong>}<br />{segment.segment_text}
            {segment.original_text && <><br /><small>Lời gốc: {segment.original_text}</small></>}
          </p>;
        })}</div>
      </>}
      {value.ocr && <pre className="preview-text">{value.ocr.document_text}</pre>}
      {value.minutes && <>
        <h3>{value.minutes.meeting_title}</h3>
        <p className="muted small-text">Ngày: {value.minutes.meeting_date || "Chưa xác định"} · Giờ: {value.minutes.meeting_time || "Chưa xác định"}</p>
        <p>Thành phần tham dự: {value.minutes.participants?.join(", ") || "Chưa xác định"}</p>
        <button className="button secondary small" disabled={action.busy} onClick={() => action.run(() => downloadMinutes(value.minutes!))}>Tải biên bản Word</button>
        <p className="muted small-text">Biên bản dựa trên bản ghi phiên bản {value.minutes.transcript_version_no}.</p>
        {value.transcript && value.minutes.transcript_id !== value.transcript.transcript_id &&
          <p className="provider-note">Bản ghi đã thay đổi sau khi tạo biên bản. Nội dung biên bản cần được rà soát.</p>}
        <p className="preview-text">{value.minutes.summary_text}</p>
        <TopicCards minutes={{ ...value.minutes, media_file_id: value.media.media_file_id }} canEdit={false} seek={onSource} onChange={() => undefined} />
        <h4>Quyết định</h4>
        {value.minutes.decisions.length ? <ul>{value.minutes.decisions.map((decision, index) =>
          <li key={index}>{decision.decision_text} <SourceLink ms={decision.source_start_ms} seek={onSource} /></li>)}</ul> : <p>Chưa xác định</p>}
        <h4>Công việc cần làm</h4>
        {value.minutes.action_items.length ? <ul>{value.minutes.action_items.map((item, index) => <li key={index}>
          {item.item_title && <strong>{item.item_title}</strong>}
          <p>{item.item_description}</p>
          <p className="muted small-text">Người phụ trách: {item.assignee_name || "Chưa xác định"} · Hạn: {item.due_date || "Chưa xác định"} · {actionStatus[item.action_item_status_code || ""] || item.action_item_status_code || "Chưa xác định"}</p>
          <SourceLink ms={item.source_start_ms} seek={onSource} />
        </li>)}</ul> : <p>Chưa xác định</p>}
        {value.minutes.notes_text && <><h4>Ghi chú</h4><p className="preview-text">{value.minutes.notes_text}</p></>}
      </>}
      {value.exports.length ? <><h3>Tệp kết quả của tác vụ</h3>{value.exports.map(file => <button key={file.export_file_id}
        className="button secondary small" disabled={action.busy} onClick={() => action.run(() =>
          api.download(`/exports/${file.export_file_id}/download`, file.file_name))}>{file.export_kind_code} · {file.file_name}</button>)}</>
        : <Empty title="Chưa xuất tệp" description="Tác vụ này chưa có tệp kết quả để tải xuống." />}
    </div> : null}
  </Modal>;
}
