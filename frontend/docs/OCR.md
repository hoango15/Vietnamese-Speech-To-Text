# Xem và chỉnh sửa kết quả OCR

OCR dùng ảnh gốc được chọn trong dự án. Có thể mở văn bản ngay trong tab **Tệp nguồn** (`tab=content`) hoặc tab **OCR** (`tab=ocr`). Hai đường vào dùng cùng API và trình biên tập.

## Ảnh nguồn

- Tham số `media` chỉ định ảnh, ví dụ `/projects/<id>?tab=ocr&media=<media_id>`. Trình xem ảnh và văn bản phải trỏ tới cùng nguồn.
- Nếu không có `media`, chọn nguồn gốc hiện hành, hoặc nguồn gốc đầu tiên khi máy chủ không đánh dấu nguồn hiện hành. Với ảnh, ID được giữ trong URL để kết quả xử lý nền không tự đổi sang ảnh khác.
- Nếu ID được chỉ định không có trong danh sách nguồn gốc của dự án, hiển thị lỗi và liên kết **Mở nguồn mặc định**. Không tự đổi ID, tải ảnh hoặc lấy OCR của một nguồn khác. Tệp kết quả sinh ra không được dùng thay ảnh gốc.
- Chọn âm thanh/video trong tab OCR không gửi yêu cầu nhận dạng văn bản ảnh. Tệp mới vẫn tải lên qua tab Tệp nguồn; người xem không có quyền tải lên hoặc sửa OCR.

## Chỉnh sửa và bảo vệ bản nháp

- Người có quyền sửa chỉnh văn bản tối đa 2.000.000 ký tự. Nút Lưu chỉ hoạt động khi có thay đổi và không đang tải/lưu.
- Lưu gửi revision đang chỉnh. Máy chủ phải kiểm tra quyền và revision; xung đột HTTP 409 giữ nguyên bản nháp, cho người dùng kiểm tra hoặc tải lại sau xác nhận.
- Đang lưu sẽ khóa chọn/xóa nguồn, chuyển tab, cài đặt và điều hướng trong ứng dụng. Khi yêu cầu kết thúc, các thao tác được mở lại. Lỗi lưu vẫn giữ cảnh báo rời bản nháp.
- Tải lại, rời trang hoặc đổi tab khi còn bản nháp phải xác nhận bỏ thay đổi. Đóng/tải lại trình duyệt dùng cảnh báo beforeunload của trình duyệt.
- Kết quả OCR sạch cập nhật sau khi xử lý hoàn tất; bản nháp chưa lưu và ảnh đang chọn được giữ nguyên.
- Lịch sử chỉ đọc, có revision, thời gian và nội dung từng snapshot; không thay thế bản đang chỉnh và không có thao tác khôi phục.
- Khi upload đang chạy trong tab Tệp nguồn, vùng OCR chuyển sang chỉ đọc. Có bản nháp chưa lưu thì phải lưu hoặc bỏ trước khi bắt đầu thay nguồn.
- Khi tải lại danh sách nguồn, tạm khóa chỉnh OCR và chỉ chọn nguồn mặc định sau khi nhận danh sách mới. Xóa ảnh đang chọn sẽ mở ảnh còn lại hoặc trạng thái chưa có nguồn; không ghim lại ảnh đã xóa.

## Hợp đồng API

Các đường dẫn có tiền tố `/api` và dùng phiên xác thực hiện có.

| Yêu cầu | Kết quả |
|---|---|
| GET `/projects/{id}/media` | Danh sách nguồn có `media_file_id`, `media_kind_code`, `mime_type`, `is_current` |
| GET `/media/{media_id}/download` | Nội dung ảnh để xem trước, qua fetch có xác thực |
| GET `/projects/{id}/ocr?media_file_id={media_id}` | OCR hiện hành của ảnh; 404 là chưa có kết quả |
| GET `/projects/{id}/ocr/versions?media_file_id={media_id}` | `{items, total}` lịch sử ảnh |
| PATCH `/ocr/{ocr_document_id}` | Body `{revision, text}`; trả OCR với revision mới |

OCR gồm `ocr_document_id`, `project_id`, `revision`, `text`, `language_code`, `created_at`. Snapshot lịch sử có `ocr_version_id`, `ocr_document_id`, `revision`, `text`, `created_at`. Lịch sử lấy nguồn theo `media_file_id`, không suy đoán từ ảnh hiện hành ở máy chủ.

Backend vẫn quyết định quyền đọc/sửa, ảnh có thuộc dự án không, revision còn hiện hành không và giới hạn nội dung. Thay đổi frontend này không cập nhật backend, database hoặc mô hình nhận dạng.

## Kiểm chứng

```sh
npm test
npm run typecheck
npm run build
```

Kiểm thử dùng editor, router, API client và guard thật với HTTP giả lập. Bao phủ ảnh được chọn, nguồn sai, chọn lại mặc định, quyền chỉ xem, lịch sử, xung đột revision, cập nhật nền và điều hướng trong khi lưu. Kiểm thử này không xác nhận chất lượng nhận dạng ảnh hoặc kết nối backend OCR thật.
