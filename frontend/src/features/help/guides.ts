export type Guide = [group: string, title: string, destination: string, path: string, ...steps: string[]];

const workspace: Guide[] = [
  ["Bắt đầu", "Tạo dự án đầu tiên và điền từng trường", "Dự án cá nhân", "/my-projects",
    "Mở Dự án cá nhân → Tạo dự án. Nếu thấy Phạm vi dự án, chọn Dự án cá nhân để làm riêng hoặc Dự án công ty để làm chung. Nếu hiện ô Công ty, chọn đúng đơn vị.",
    "Ở Loại dự án, chọn Video cho clip, Âm thanh cho bản ghi, Hình ảnh để đọc chữ hoặc Bài giảng cho video hay âm thanh bài học.",
    "Nhập Tên dự án, ví dụ “Họp nhóm ngày 14”. Mô tả có thể để trống hoặc ghi mục tiêu như “Tổng hợp việc cần làm”.",
    "Ở Ngôn ngữ đầu ra, chọn Tự nhận diện để giữ tiếng gốc. Chọn Tiếng Việt hoặc Tiếng Anh để dịch lời thoại sang ngôn ngữ đó.",
    "Nhấn Tạo dự án. Mở dự án vừa tạo rồi tìm phần Tải tệp lên."],
  ["Bắt đầu", "Tải âm thanh hoặc video và chọn từng ô đầu ra", "Dự án", "/projects",
    "Trong dự án, mở Tải tệp lên → Chọn tệp từ máy tính. Kiểm tra tên tệp.",
    "Tích Xử lý sau khi tải lên để tạo kết quả ngay. Bỏ tích nếu chỉ muốn lưu tệp và xử lý sau. Khi đó các ô đầu ra sẽ ẩn.",
    "Tích Transcript (TXT) để có tệp chữ. Tích Phụ đề (SRT, VTT) để có phụ đề rời. Bỏ tích những định dạng không cần. Bản ghi có thời gian vẫn được lưu sau khi xử lý.",
    "Tích Tự phân biệt người nói trong từng tệp để tách lời. Nhập số nguyên từ 1 đến 20 nếu biết số người, hoặc để trống để tự ước lượng.",
    "Tích Biên bản cuộc họp nếu cần tổng hợp nội dung. Phải tích phân biệt người nói hoặc biên bản, có thể tích cả hai. Chỉ tích TXT hay phụ đề chưa đủ.",
    "Nếu có Hình thức xử lý, kiểm tra lựa chọn miễn phí hoặc trả phí. Đọc thông báo chia sẻ dữ liệu trước khi nhấn Tải lên.",
    "Mở Lịch sử xử lý để xem tiến độ. Khi hoàn tất, chọn đúng tệp nguồn rồi mở Bản ghi nội dung để kiểm tra chữ và nhãn người nói."],
  ["Bắt đầu", "Lấy chữ từ ảnh bằng OCR", "Dự án cá nhân", "/my-projects",
    "Mở dự án Hình ảnh và chọn ảnh rõ chữ, đúng chiều. Kiểm tra tên ảnh trong phần Tải tệp lên.",
    "Tích Xử lý sau khi tải lên rồi tích Văn bản OCR (TXT). Nếu bỏ ô TXT, hệ thống sẽ yêu cầu chọn đầu ra. Ảnh không có ô người nói, biên bản hay phụ đề.",
    "Nhấn Tải lên. Khi tác vụ hoàn tất, mở Văn bản OCR để soát dấu tiếng Việt, số và tên riêng.",
    "Nếu ảnh đã tải nhưng chưa xử lý, chọn ảnh nguồn → Xử lý nội dung → Nhận dạng văn bản."],
  ["Bắt đầu", "Thu micro hoặc ghi tab cuộc họp Meet, Teams, Zoom", "Dự án", "/projects",
    "Mở Thu âm trực tiếp. Thông báo cho người tham gia và xin phép trước khi ghi.",
    "Nếu chỉ thu giọng qua micro, nhấn Bắt đầu thu và cho phép trình duyệt dùng micro.",
    "Nếu ghi cuộc họp trên web, tích Thu thêm micro của tôi khi ghi cuộc họp để thu cả giọng mình. Bỏ tích để chỉ thu tiếng từ tab.",
    "Nhấn Ghi tab cuộc họp, chọn đúng tab, bật chia sẻ âm thanh trong hộp thoại trình duyệt rồi xác nhận chia sẻ.",
    "Nhấn Dừng thu và nghe lại. Chọn Tải TXT để giữ bản nháp hoặc Tải âm thanh để lưu bản thu trên máy.",
    "Để lưu vào dự án, nhấn Dùng bản thu làm nguồn, kiểm tra các ô đầu ra rồi nhấn Tải lên. Chỉ dừng thu chưa lưu tệp vào dự án."],
  ["Bắt đầu", "Xử lý tệp đã tải lên trước đó", "Dự án", "/projects",
    "Mở dự án, chọn đúng tệp nguồn rồi tìm Xử lý nội dung. Nếu đang có tác vụ chạy, xem Lịch sử xử lý trước.",
    "Với âm thanh hoặc video, tích Tự phân biệt người nói hoặc Tạo biên bản sau khi nhận dạng. Có thể chọn cả hai. Nếu video cần phụ đề, tích thêm Xuất phụ đề (SRT, VTT).",
    "Nhấn Bắt đầu xử lý. Nếu có báo giá, kiểm tra chi phí trước khi xác nhận. Với ảnh, nhấn Nhận dạng văn bản."],
  ["Hỗ trợ", "Chọn xử lý miễn phí hoặc trả phí bằng điểm Redis", "Lịch sử thanh toán", "/payments/history",
    "Nếu thấy Hình thức xử lý, chọn Miễn phí · Colab khi đồng ý để âm thanh có thể được gửi tới Colab.",
    "Chọn Trả phí bằng điểm Redis · API nhận dạng nếu muốn dùng dịch vụ tính phí. Khi tải nhiều tệp, mở liên kết Thanh toán của từng tệp cần xử lý.",
    "Kiểm tra tên tệp và báo giá trong tab mới. Chỉ xác nhận khi đồng ý với chi phí. Nếu bật biên bản và hệ thống dùng AI bên ngoài, bản ghi có thể được gửi đến dịch vụ đó."],
  ["Hỗ trợ", "Ô người nói bị mờ hoặc báo thiếu tùy chọn", "Dự án", "/projects",
    "Kiểm tra đã chọn âm thanh hoặc video và đã tích Xử lý sau khi tải lên. Với ảnh, chỉ có đầu ra OCR.",
    "Nếu hệ thống chưa sẵn sàng phân biệt người nói, chọn Biên bản cuộc họp nếu đồng ý tạo biên bản. Nếu chỉ cần TXT và không muốn tạo biên bản, bỏ tích xử lý để lưu tệp rồi nhờ quản trị viên kiểm tra dịch vụ.",
    "Nếu báo sai số người, xóa giá trị để tự ước lượng hoặc nhập số nguyên 1–20. Nếu tệp đã tải xong và hiện Thử tạo tác vụ, sửa lựa chọn rồi nhấn nút này."],
  ["Kết quả", "Gắn chữ trực tiếp vào video Vietsub", "Dự án", "/projects",
    "Chọn video nguồn, kiểm tra bản chép lời tiếng Việt và lưu chỉnh sửa. Mở Phụ đề & xuất tệp → Tạo video Vietsub.",
    "Nhập 10–120 ký tự mỗi dòng. Tích Kèm tên người nói nếu muốn tên xuất hiện trên video. Nhấn Xem trước Vietsub để kiểm tra cách xuống dòng.",
    "Nếu có quyền chỉnh sửa, nhấn Xuất video Vietsub và chờ hoàn tất. Chọn Tải video Vietsub. Video gốc vẫn được giữ nguyên."],
  ["Kết quả", "Xuất bản ghi, biên bản hoặc OCR sang Word, PDF, TXT", "Kho tệp", "/files",
    "Mở dự án → Phụ đề & xuất tệp. Chọn Nội dung xuất trước, vì đổi nội dung sẽ đặt lại định dạng về TXT.",
    "Chọn Bản ghi nội dung để lấy lời thoại, Biên bản cuộc họp để lấy phần tổng hợp hoặc Văn bản OCR cho ảnh.",
    "Chọn DOCX để sửa trong Word, PDF để chia sẻ bản cố định hoặc TXT để lấy chữ thuần. Nhấn Tạo tệp xuất rồi kiểm tra Kho tệp."],
  ["Bắt đầu", "Tìm một câu trong bản ghi", "Tìm kiếm nội dung", "/search",
    "Nhập một cụm từ đặc trưng vào ô tìm kiếm rồi nhấn Enter.",
    "Chọn kết quả thuộc đúng dự án. Nếu không thấy câu cần tìm, thử cụm ngắn hơn và kiểm tra tệp đã xử lý xong chưa."],
  ["Kết quả", "Tạo và xem lại biên bản cuộc họp", "Biên bản cuộc họp", "/library/minutes",
    "Mở dự án có bản ghi đã xử lý. Kiểm tra lại tên người nói và các số liệu.",
    "Trong Biên bản & công việc, chọn Tạo biên bản. Đọc lại các quyết định và thời hạn trước khi lưu.",
    "Để tìm lại biên bản đã tạo, mở Biên bản cuộc họp trong thư viện."],
  ["Kết quả", "Xuất phụ đề SRT hoặc VTT", "Phụ đề", "/library/subtitles",
    "Trong dự án, chọn tệp âm thanh hoặc video có bản ghi và kiểm tra các mốc thời gian.",
    "Mở Phụ đề & xuất tệp → Nội dung xuất → Bản ghi nội dung. Chọn SRT hoặc VTT. Hai định dạng này sẽ ẩn nếu chọn biên bản hoặc OCR.",
    "Nhập số ký tự tối đa mỗi dòng từ 10 đến 120, ví dụ 42. Tích Kèm tên người nói để hiện nhãn, bỏ tích nếu chỉ cần lời thoại. Nhấn Tạo tệp xuất.",
    "Tải kết quả khi tệp đã sẵn sàng. Bạn có thể xem lại trong thư viện Phụ đề."],
  ["Kết quả", "Tải lại tệp đã xuất", "Kho tệp", "/files",
    "Tìm theo tên tệp hoặc lọc theo loại. Xóa bộ lọc nếu danh sách trống.",
    "Chọn tệp để xem trước hoặc tải xuống. Nếu chưa có tệp, mở dự án và tạo tệp trong Phụ đề & xuất tệp."],
  ["Hỗ trợ", "Tệp tải lên bị gián đoạn hoặc xử lý thất bại", "Dự án", "/projects",
    "Mở lại dự án. Nếu thấy Tiếp tục tải tệp, chọn lại đúng tệp gốc và nhấn Tiếp tục.",
    "Nếu đã tải xong, mở Lịch sử xử lý để xem trạng thái. Đợi tác vụ đang chạy hoàn tất trước khi thử lại.",
    "Nếu lỗi lặp lại, gửi tên dự án, thời điểm và thông báo lỗi cho quản trị viên."],
  ["Hỗ trợ", "Kiểm tra giao dịch thanh toán", "Lịch sử thanh toán", "/payments/history",
    "Mở lịch sử thanh toán và tìm giao dịch theo thời điểm, số tiền.",
    "Nếu đã bị trừ tiền nhưng trạng thái chưa cập nhật, lưu mã giao dịch để nhờ hỗ trợ trước khi thanh toán lại."],
];

const management: Guide[] = [
  ["Quản trị", "Kiểm tra tài khoản và phân quyền", "Người dùng & phân quyền", "/admin/users",
    "Tìm tài khoản theo email. Đối chiếu tên và công ty để tránh chọn nhầm người.",
    "Kiểm tra trạng thái và vai trò hiện tại. Đọc phần mô tả quyền trước khi thay đổi vai trò."],
  ["Quản trị", "Theo dõi tác vụ AI gặp lỗi", "Tác vụ AI", "/admin/jobs",
    "Tìm tác vụ theo dự án và thời điểm người dùng báo lỗi.",
    "Kiểm tra trạng thái và thông tin lỗi. Nếu nhiều dự án cùng gặp lỗi, mở Hệ thống để kiểm tra dịch vụ."],
  ["Quản trị", "Tra cứu nhật ký hoạt động", "Nhật ký hoạt động", "/admin/audit-logs",
    "Xác định thời điểm và tài khoản cần kiểm tra.",
    "Đối chiếu hành động và đối tượng được ghi lại với thay đổi người dùng phản ánh."],
];

function normalize(value: string) {
  return value.toLowerCase().normalize("NFD").replace(/\p{M}/gu, "").replaceAll("đ", "d");
}

export function topics(admin: boolean) {
  return admin ? [...management, ...workspace] : workspace;
}

function words(text: string) {
  return normalize(text).replace(/[^a-z0-9]+/g, " ").trim();
}

const intents: [RegExp, string][] = [
  [/phan quyen|tai khoan nguoi dung/, "Kiểm tra tài khoản"],
  [/nhat ky hoat dong/, "Tra cứu nhật ký"],
  [/tac vu ai/, "Theo dõi tác vụ"],
  [/bi mo|khong tich|thieu tuy chon/, "Ô người nói"],
  [/gian doan|that bai|loi tai/, "Tệp tải lên"],
  [/vietsub|gan phu de/, "Gắn chữ"],
  [/pdf|docx|word/, "Xuất bản ghi"],
  [/ocr|chu tu anh|hinh anh/, "Lấy chữ"],
  [/meet|teams|zoom|thu am|ghi am|micro|ghi tab/, "Thu micro"],
  [/tich o|chon o|upload|tai len|tai tep len|tai video|tai am thanh|phan biet nguoi noi/, "Tải âm thanh"],
  [/tao du an|lap du an|dien tung truong/, "Tạo dự án"],
  [/phu de|srt|vtt/, "Xuất phụ đề"],
  [/bien ban/, "Tạo và xem lại"],
  [/mien phi|tra phi|diem redis/, "Chọn xử lý"],
  [/thanh toan|giao dich/, "Kiểm tra giao dịch"],
  [/da tai|xu ly tep/, "Xử lý tệp"],
  [/tai lai|tai xuong/, "Tải lại"],
  [/tim kiem|tim mot cau/, "Tìm một câu"],
];

export function answerFor(question: string, admin: boolean) {
  const text = words(question);
  const guides = topics(admin);
  const exact = guides.find(([, title]) => words(title) === text);
  if (exact) return exact;
  for (const [pattern, prefix] of intents) {
    if (pattern.test(text)) return guides.find(([, title]) => title.startsWith(prefix));
  }
}

export function isGuideQuestion(question: string, admin: boolean) {
  const text = words(question);
  if (/^(huong dan( su dung( he thong)?)?|tro giup)$/.test(text)) return true;
  return /\b(huong dan|cach|lam sao|the nao|tich o|chon o|chi minh|chi toi)\b/.test(text)
    && Boolean(answerFor(question, admin));
}
