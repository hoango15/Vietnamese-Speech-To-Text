import { Link } from "react-router-dom";
import { AudioLines, FileImage, HardDrive, Users } from "lucide-react";
import type { Capabilities } from "../../../shared/types";
import { bytes } from "../../../shared/lib/format";
import { useResource } from "../../../shared/hooks/useResource";
import { ErrorBox, Loading } from "../../../shared/ui/components";

export function ProcessingSettings() {
  const capabilities = useResource<Capabilities>("/system/capabilities");
  if (capabilities.error) return <ErrorBox error={capabilities.error} retry={capabilities.reload} />;
  if (capabilities.loading) return <Loading />;
  const data = capabilities.data;
  if (!data) return null;
  return <section className="card settings-card">
    <div className="section-heading"><div><h2>Khả năng xử lý</h2><p className="muted">Trạng thái hiện tại của dịch vụ nhận dạng và xuất nội dung.</p></div></div>
    <div className="processing-capabilities">
      {[
        { label: "Nhận dạng giọng nói", description: `${data.asr_provider === "colab" ? "Colab" : "Cục bộ"} · Model ${data.asr_model}`, available: data.asr, icon: AudioLines },
        { label: "Ảnh thành văn bản", description: "Nhận dạng chữ bằng OCR", available: data.ocr, icon: FileImage },
        { label: "Nhận diện người nói tự động", description: "Bạn luôn có thể gán người nói thủ công", available: data.diarization, icon: Users },
        { label: "Tóm tắt bằng LLM", description: data.text_provider === "colab" ? "Tóm tắt transcript qua Colab" : "Có thể tạo bản trích xuất cục bộ từ transcript", available: data.llm, icon: AudioLines },
        { label: data.text_provider === "local" ? "Chỉnh dấu câu" : "Sửa chính tả",
          description: data.text_provider === "local" ? "Chỉnh khoảng trắng trước dấu câu trên máy chủ" : "Sửa từng đoạn bản ghi qua Colab, rà soát trước khi lưu",
          available: !!data.grammar, icon: AudioLines },
      ].map(item => <div className="capability-row" key={item.label}>
        <div className="stat-icon teal"><item.icon size={19} /></div><div><h3>{item.label}</h3><p className="muted">{item.description}</p></div>
        <span className={`badge ${item.available ? "capability-ready" : ""}`}>{item.available ? "Sẵn sàng" : "Chưa bật"}</span>
      </div>)}
      <div className="capability-row"><div className="stat-icon teal"><HardDrive size={19} /></div><div><h3>Dung lượng tải lên tối đa</h3><p className="muted">Giới hạn cho một tệp nguồn</p></div><strong>{bytes(data.max_upload_bytes)}</strong></div>
    </div>
    <p className="muted processing-privacy">Chọn ngôn ngữ và từ điển thuật ngữ trong từng dự án. Khi Colab được bật, âm thanh hoặc văn bản được gửi tới dịch vụ đã cấu hình; giao diện thông báo trước khi sử dụng.</p>
    <Link className="button secondary" to="/projects">Mở dự án để xử lý</Link>
  </section>;
}
