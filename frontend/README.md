# Thanh Âm frontend

`D:/HKDN/frontend` là thư mục mã nguồn frontend đầy đủ và duy nhất dùng để tiếp tục phát triển. Thư mục này giữ toàn bộ ứng dụng React 19, TypeScript và Vite, đồng thời gộp các bản sửa tương thích từ bản frontend đã công bố đến commit `8cfd0d7`. Các thư mục bản sao, bằng chứng và bản xuất cũ ngoài thư mục này chỉ phục vụ đối chiếu.

Có thể sao chép riêng thư mục `frontend` sang máy khác. Mã nguồn, lockfile, cấu hình Vite/TypeScript, Dockerfile và cấu hình Nginx đều nằm bên trong. Frontend cần backend Thanh Âm tương thích để đăng nhập, tải dữ liệu, xử lý tệp và thanh toán; thư mục này không chứa backend, database hoặc mô hình xử lý.

## Chạy cục bộ

Dùng Node.js 22.12 trở lên thuộc nhánh 22, hoặc Node.js 24. Mở terminal tại thư mục `frontend`:

```powershell
npm ci
npm run dev
```

Mở `http://localhost:5173`. Vite chuyển tiếp `/api` đến `http://localhost:8000`; cần chạy backend tại địa chỉ đó. Nếu backend dùng địa chỉ khác, sửa `server.proxy` trong `vite.config.ts`. Frontend không cần tệp `.env` để chạy với cấu hình mặc định.

```powershell
npm test
npm run typecheck
npm run build
```

`npm test` chạy Vitest, kiểm thử DOM dùng Happy DOM. `npm run build` kiểm tra TypeScript và tạo thư mục `dist/`. Các lệnh này không thay thế kiểm thử trình duyệt, micro, backend và VNPAY thật.

## Cấu trúc và chức năng

`src/main.tsx` khởi động ứng dụng. `src/app/App.tsx` khai báo router và provider; `src/app/layouts/WorkspaceLayout.tsx` quản lý sidebar, header và khung làm việc. `src/shared/` chứa HTTP client, kiểu dữ liệu, hook, component và style dùng chung.

Ứng dụng có đủ 13 nhóm trong `src/features/`:

| Thư mục | Chức năng |
| --- | --- |
| `auth` | Đăng nhập, đăng ký, đăng xuất và khôi phục phiên. |
| `dashboard` | Tổng quan, dự án gần đây và hoạt động. |
| `projects` | Dự án cá nhân/nhóm, nguồn, trình biên tập và xử lý. |
| `companies` | Công ty, thành viên và quyền tham gia dự án nhóm. |
| `admin` | Quản trị tài khoản, công ty, tác vụ, tệp và nhật ký theo quyền. |
| `files` | Kho tệp, bộ lọc, chi tiết, xem trước và tải xuống có xác thực. |
| `library` | Thư viện biên bản và phụ đề. |
| `glossary` | Từ điển thuật ngữ theo quyền quản trị. |
| `notifications` | Thông báo và trạng thái đã đọc. |
| `payments` | Ví Redis cá nhân/doanh nghiệp, báo giá, gói nạp VNPAY, lịch sử và kết quả giao dịch. |
| `profile` | Hồ sơ cá nhân và đổi mật khẩu. |
| `search` | Tìm kiếm và mở nội dung theo quyền truy cập. |
| `settings` | Cài đặt workspace, thành viên, thông báo và khả năng xử lý. |

Các tuyến chính gồm `/`, `/projects`, `/my-projects`, `/projects/:id`, `/search`, `/library/minutes`, `/library/subtitles`, `/files`, `/glossaries`, `/admin/*`, `/company`, `/settings`, `/profile`, `/notifications`, `/payments`, `/payments/history`, `/payments/:paymentId` và `/payment-result`. Truy cập thực tế phụ thuộc vai trò và quyền backend trả về.

Dự án có sáu tab qua tham số `tab`:

| Giá trị | Nội dung |
| --- | --- |
| `overview` | Tổng quan nguồn, thành viên, hoạt động và xử lý. |
| `content` | Nguồn, upload, thu âm; sửa bản ghi hoặc văn bản OCR tùy loại dự án. |
| `minutes` | Biên bản, chủ đề, quyết định, công việc và liên kết dấu thời gian. |
| `exports` | Tệp xuất, phụ đề và video Vietsub. |
| `members` | Thành viên và quyền dự án. |
| `jobs` | Lịch sử, tiến độ và kết quả từng tác vụ. |

Tham số `media` chọn tệp nguồn độc lập, ví dụ `/projects/<id>?tab=content&media=<media_id>`. Giữ nguồn đúng khi mở bản ghi, OCR, biên bản, phụ đề và kết quả cũ. Tệp kiểm thử `*.test.ts` và `*.test.tsx` nằm cạnh chức năng được kiểm tra.

## Các bản sửa được gộp

- Giữ đầy đủ router, trình biên tập, bảo vệ bản nháp, thu âm, upload tiếp tục, phân quyền và thanh toán của ứng dụng cục bộ.
- Gộp cải tiến bố cục dashboard và điều hướng tương thích với toàn bộ ứng dụng.
- Tiến độ tác vụ lấy từ máy chủ; đồng hồ hiển thị thời gian xử lý, không tự tăng phần trăm. Tác vụ đang chờ/chạy được thăm dò mỗi 2 giây.
- Callback hoàn tất chỉ thông báo một lần cho mỗi lần xử lý thành công. Phản hồi thăm dò cũ không ghi đè trạng thái hủy/thử lại.
- Lịch sử xử lý tải lại sau thay đổi; đổi dự án đóng kết quả đang xem. Kết quả và tệp tải xuống thuộc đúng tác vụ, không suy đoán từ nguồn hiện hành.
- Giữ liên kết trình biên tập, xuất phụ đề và video Vietsub; không thay bằng các màn hình rút gọn của bản công bố.

Kiểm thử hồi quy nằm cùng mã nguồn. Kết quả bàn giao ngày 2026-11-16: 35 tệp kiểm thử, 303 kiểm thử đạt; typecheck và build đạt. [SOURCE_MANIFEST.json](SOURCE_MANIFEST.json) ghi nguồn đối chiếu và SHA-256 của các tệp trong bản chuyển giao. Chưa kiểm tra trình duyệt/backend thật hoặc build image Docker; không coi các báo cáo lịch sử là xác minh môi trường đang chạy.

## API, quyền và dữ liệu

HTTP client dùng đường dẫn cùng origin `/api`. Backend cung cấp tài liệu API tại `/docs` và `/openapi.json`. Token truy cập nằm trong bộ nhớ; khôi phục phiên dùng refresh cookie HttpOnly. Backend phải cấu hình origin và cookie phù hợp địa chỉ triển khai. Không đưa mật khẩu, khóa VNPAY hoặc token vào mã frontend.

Backend quyết định quyền qua vai trò và các cờ như `can_manage`, `can_edit`, `can_invite`. Giao diện thanh toán gọi API ví/báo giá/giao dịch thực; khả năng tính phí và VNPAY phụ thuộc cấu hình backend. Kết quả thanh toán lấy từ máy chủ, không tin riêng tham số trả về trên URL.

Upload lưu ID phiên và metadata trong local storage. Sau khi tải lại trang, chọn lại cùng tệp để tiếp tục; trình duyệt không giữ nội dung tệp gốc trong local storage. Lưu hoặc bỏ bản nháp trước khi đổi/xóa nguồn. Xem trước và tải xuống dùng fetch có xác thực; tệp lớn có thể cần đáng kể bộ nhớ trình duyệt.

## Thu âm và chọn tệp

Trong dự án Âm thanh/Bài giảng, mở tab nội dung để dùng **Thu âm trực tiếp**. Chrome/Edge cần micro, `MediaRecorder`, `SpeechRecognition` hoặc `webkitSpeechRecognition`, và localhost hoặc HTTPS. Chỉ thao tác bắt đầu mới xin quyền micro. Nhận dạng của trình duyệt có thể gửi âm thanh tới nhà cung cấp và cần mạng.

Sau khi dừng, có thể nghe lại, sửa chữ, tải TXT/âm thanh hoặc dùng bản thu làm tệp nguồn rồi tải lên. Chữ trực tiếp là bản nháp trong bộ nhớ, chưa tự trở thành transcript dự án và không có dấu thời gian đủ tin cậy để xuất phụ đề. Chạy tác vụ backend để tạo bản ghi có thời gian, biên bản và phụ đề. Giới hạn thu là 60 phút hoặc khoảng 100 MiB, đồng thời tuân thủ giới hạn thấp hơn của máy chủ; nên tải bản thu xuống sớm.

Vùng upload nhận kéo thả hoặc chọn một hay nhiều tệp từ máy tính, lọc theo loại Video/Hình ảnh/Âm thanh/Bài giảng. Tệp trống, sai loại hoặc quá giới hạn được báo lỗi. Các tệp hợp lệ được tải lần lượt; upload chia phần giữ cơ chế tạm dừng/tiếp tục và xác thực hiện có.

## Docker và triển khai

Docker build context là chính thư mục `frontend`:

```powershell
docker build -t thanh-am-frontend .
```

Image dùng Node 24 để build rồi Nginx phục vụ `dist/`. `nginx.conf` bên trong thư mục này giữ SPA fallback, các header bảo mật, giới hạn body và proxy API của cấu hình gốc. Nginx chuyển `/api/`, `/docs` và `/openapi.json` đến `http://api:8000`; container backend phải có tên DNS `api` trên cùng Docker network. Ví dụ khi backend từ Compose gốc đang chạy trên network mặc định:

```powershell
docker run --rm -p 8080:80 --network thanh-am_default thanh-am-frontend
```

Nếu network/backend khác, điều chỉnh network hoặc địa chỉ upstream trong `nginx.conf`. Nginx cần phân giải được `api` khi khởi động. Khi dùng toàn bộ dự án `D:/HKDN`, service `web` trong `compose.yaml` đã dùng context `./frontend`; các service backend vẫn giữ cấu hình hiện có.

Nếu triển khai `dist/` bằng web server khác, cần SPA fallback về `index.html`, proxy `/api` cùng origin, các header bảo mật tương đương và cookie backend phù hợp HTTPS/origin. Không mở `index.html` trực tiếp bằng `file://`.

## Chuyển giao mã nguồn

Sao chép mã nguồn, `package.json`, `package-lock.json`, cấu hình, `public/` nếu có và README này. Bỏ `node_modules/`, `dist/`, cache, coverage, log, `*.tsbuildinfo` và mọi tệp `.env` chứa bí mật; `.gitignore` và `.dockerignore` đã loại các nhóm này khỏi Git/Docker context. Máy nhận chạy `npm ci` để cài lại dependency theo lockfile.
