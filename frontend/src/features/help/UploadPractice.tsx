import { useState } from "react";

const examples = [
  { name: "Bài giảng một người · TXT", count: "1", hint: "Nhập 1 nếu chỉ có giảng viên nói. Nếu có hỏi đáp, xóa số để tự ước lượng." },
  { name: "Họp nhóm · Biên bản", count: "", hint: "Để trống nếu chưa rõ số người. Có thể bỏ phân biệt người nói khi chỉ cần biên bản." },
  { name: "Video · Phụ đề rời", count: "", hint: "Bỏ TXT nếu chỉ cần phụ đề. Giữ phân biệt người nói khi không tạo biên bản." },
  { name: "Ảnh · Đọc chữ OCR", count: "", hint: "Chọn ảnh rõ chữ. Ảnh chỉ có đầu ra văn bản OCR." },
  { name: "Chỉ lưu tệp", count: "", hint: "Bỏ tích xử lý để lưu tệp trước. Khi cần, chọn tệp trong dự án và mở Xử lý nội dung." },
];

function PracticeOptions({ index }: { index: number }) {
  const image = index === 3;
  const [auto, setAuto] = useState(index !== 4);
  const [txt, setTxt] = useState(index !== 2);
  const [speakers, setSpeakers] = useState(index < 3);
  const [count, setCount] = useState(examples[index].count);
  const [sub, setSub] = useState(index === 2);
  const [minutes, setMinutes] = useState(index === 1);
  const invalid = count !== "" && (!Number.isInteger(+count) || +count < 1 || +count > 20);
  const outputs = ["Bản ghi có thời gian", txt && "TXT", speakers && "nhãn người nói", sub && "SRT và VTT", minutes && "biên bản"];
  function feedback() {
    if (!auto) return "Chỉ lưu tệp nguồn. Chưa tạo kết quả.";
    if (image) return txt ? "Dự kiến có văn bản OCR (TXT)." : "Tích Văn bản OCR (TXT) để xử lý ảnh.";
    if (!speakers && !minutes) return "Cần tích Tự phân biệt người nói hoặc Biên bản cuộc họp. Chỉ chọn TXT hay phụ đề chưa đủ.";
    if (speakers && invalid) return "Nhập số nguyên từ 1 đến 20 hoặc để trống.";
    return "Dự kiến có " + outputs.filter(Boolean).join(", ") + ".";
  }
  return <>
    <p>{examples[index].hint}</p>
    <label><input type="checkbox" checked={auto} onChange={e => setAuto(e.target.checked)} />Xử lý sau khi tải lên</label>
    {auto && <>
      <label><input type="checkbox" checked={txt} onChange={e => setTxt(e.target.checked)} />{image ? "Văn bản OCR (TXT)" : "Transcript (TXT)"}</label>
      {!image && <>
        <label><input type="checkbox" checked={speakers} onChange={e => setSpeakers(e.target.checked)} />Tự phân biệt người nói trong từng tệp</label>
        {speakers && <label>Số người nói (tùy chọn)<input type="number" min="1" max="20" placeholder="Tự ước lượng" value={count} onChange={e => setCount(e.target.value)} /></label>}
        <label><input type="checkbox" checked={sub} onChange={e => setSub(e.target.checked)} />Phụ đề (SRT, VTT)</label>
        <label><input type="checkbox" checked={minutes} onChange={e => setMinutes(e.target.checked)} />Biên bản cuộc họp</label>
      </>}
    </>}
    <p aria-live="polite">{feedback()}</p>
  </>;
}

export default function UploadPractice() {
  const [index, setIndex] = useState(0);
  return <details className="help-practice">
    <summary><strong>Thử tích ô theo 5 tình huống tải tệp</strong></summary>
    <div>
      <p>Chọn tình huống rồi thử tích hoặc bỏ tích. Đây là bản mô phỏng, không tải tệp, trừ điểm hay thay đổi dự án.</p>
      <label>Tình huống<select value={index} onChange={e => setIndex(Number(e.target.value))}>
        {examples.map(({name}, i) => <option key={name} value={i}>{name}</option>)}
      </select></label>
      <PracticeOptions key={index} index={index} />
      <p>Để làm thật, mở dự án → Tải tệp lên → Chọn tệp từ máy tính. Đặt lại các ô như mẫu, kiểm tra chi phí nếu có rồi nhấn Tải lên.</p>
    </div>
  </details>;
}
