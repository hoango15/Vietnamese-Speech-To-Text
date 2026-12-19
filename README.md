# Thanh Âm

**Chuyển lời nói tiếng Việt thành bản ghi có mốc thời gian, phụ đề và biên bản cuộc họp.**

Thanh Âm giúp cá nhân và nhóm làm việc với bản thu, video và tài liệu ảnh trong cùng một dự án. Người dùng có thể nghe lại đúng đoạn cần kiểm tra, sửa lời thoại, phân biệt người nói và xuất kết quả để chia sẻ.

[Chức năng](#chuc-nang) · [Kiến trúc](#kien-truc) · [Cài đặt](#cai-dat) · [API](#api) · [Kiểm thử](#kiem-thu) · [Đóng góp](#dong-gop)

> **Trạng thái tích hợp**
>
> Nhánh `main` lưu tài liệu chung. Mã giao diện và máy chủ nằm trên hai nhánh riêng. Để chạy toàn hệ thống từ đầu, cần thêm lược đồ PostgreSQL, các migration và cấu hình triển khai tương thích. Các thành phần này chưa có đầy đủ trong ba nhánh bên dưới.

| Muốn xem | Nơi bắt đầu |
|---|---|
| Giao diện, điều hướng, biểu mẫu và kiểm thử React | [Nhánh front-end](https://github.com/hoango15/Vietnamese-Speech-To-Text/tree/front-end/frontend) · [Hướng dẫn frontend](https://github.com/hoango15/Vietnamese-Speech-To-Text/blob/front-end/frontend/README.md) |
| API, phân quyền, xử lý AI và tác vụ nền | [Nhánh back-end](https://github.com/hoango15/Vietnamese-Speech-To-Text/tree/back-end/backend) · [Điểm khởi tạo FastAPI](https://github.com/hoango15/Vietnamese-Speech-To-Text/blob/back-end/backend/app/main.py) |
| Quy tắc làm việc của nhóm | [Quy ước Git](https://github.com/hoango15/Vietnamese-Speech-To-Text/blob/main/git-conventions.md) |

<a id="chuc-nang"></a>

## 1. Chức năng

### Từ một bản thu đến biên bản cuộc họp

1. **Tạo dự án** và cấp quyền cho những người cùng làm việc.
2. **Thêm nguồn** bằng cách tải âm thanh, video hoặc ảnh lên. Với dự án hỗ trợ ghi âm, người dùng có thể xem chữ nháp trong lúc thu.
3. **Chọn tác vụ** phù hợp. Đối với âm thanh hoặc video, bật phân biệt người nói, tạo biên bản hoặc cả hai. Với ảnh, dùng OCR để đọc văn bản.
4. **Theo dõi tiến độ** trong lịch sử xử lý. Khi tác vụ hoàn tất, đối chiếu mốc thời gian với bản gốc, sửa câu chữ và tên người nói.
5. **Xuất kết quả** theo nhu cầu. Dùng SRT hoặc VTT cho phụ đề, TXT cho văn bản thuần, DOCX hoặc PDF cho tài liệu. Định dạng khả dụng phụ thuộc loại nguồn.

### Sáu nhóm chức năng

| Nhóm | Phạm vi |
|---|---|
| Xử lý âm thanh và AI | Nhận dạng lời nói, phân nhóm giọng, đối chiếu mẫu giọng trong dự án, chữ trực tiếp, trợ lý hỏi đáp và xác nhận thao tác. |
| Dự án và tài liệu | Dự án cá nhân và nhóm, thành viên, phiên bản bản ghi, thuật ngữ, biên bản, đầu việc và xuất tài liệu. |
| Tài khoản và xác thực | Đăng nhập, làm mới phiên, đăng xuất, hồ sơ và đổi mật khẩu. Xem lưu ý về OTP bên dưới. |
| Công ty và phân quyền | Quản lý công ty, nhân viên, vai trò tài khoản và quyền đọc hoặc sửa dự án. |
| Kho tệp và tìm kiếm | Tải lên theo phần, phát lại, tải xuống, lọc, tìm nội dung và đánh dấu thời điểm. |
| Tài nguyên và quản trị | Ví tài nguyên, thanh toán VNPay, đối soát, thông báo, thống kê, nhật ký và giám sát tác vụ. |

**Giới hạn cần biết khi ghép hai nhánh**

- Giao diện đăng ký và khôi phục mật khẩu yêu cầu OTP. Nhánh `back-end` hiện có đăng ký trực tiếp và chưa có đủ API OTP mà giao diện yêu cầu. Xem [hợp đồng xác thực của frontend](https://github.com/hoango15/Vietnamese-Speech-To-Text/blob/front-end/frontend/docs/AUTHENTICATION.md) và [các route xác thực của backend](https://github.com/hoango15/Vietnamese-Speech-To-Text/blob/back-end/backend/app/api/auth.py). Khi thử tích hợp, dùng tài khoản thử đã được cấp.
- Phân biệt người nói tạo nhãn theo từng lần xử lý. Hệ thống chỉ gợi ý tên khi có mẫu phù hợp trong dự án. Người dùng nên kiểm tra lại tên, con số và thời hạn trước khi chia sẻ biên bản.
- Chữ trực tiếp là bản nháp. Hãy lưu âm thanh và chạy nhận dạng đầy đủ nếu cần mốc thời gian và phụ đề.

<a id="kien-truc"></a>

## 2. Kiến trúc

```mermaid
flowchart LR
    U["Trình duyệt"] --> FE["React · TypeScript · Vite"]
    FE -->|HTTP /api| API["FastAPI"]
    API --> DB[("PostgreSQL")]
    API --> FS[("Kho tệp dùng chung")]
    API -->|Gửi mã tác vụ| R[("Redis")]
    R --> W["Celery worker"]
    W --> FS
    W --> DB
    W --> ASR["Whisper, Colab hoặc Deepgram"]
    W --> SPK["Resemblyzer và scikit-learn"]
    W --> OCR["Tesseract OCR"]
    API --> CHAT["Trợ lý ngôn ngữ"]
    API --> PAY["VNPay"]
```

| Thành phần | Trách nhiệm | Mã nguồn |
|---|---|---|
| Giao diện | Quản lý trạng thái trang, gọi API, hiển thị tiến độ và kết quả | [frontend/src/features](https://github.com/hoango15/Vietnamese-Speech-To-Text/tree/front-end/frontend/src/features) |
| FastAPI và Pydantic | Kiểm tra đầu vào, phiên đăng nhập và quyền truy cập | [api](https://github.com/hoango15/Vietnamese-Speech-To-Text/tree/back-end/backend/app/api) · [core](https://github.com/hoango15/Vietnamese-Speech-To-Text/tree/back-end/backend/app/core) |
| PostgreSQL và kho tệp | Lưu quan hệ, phiên bản, trạng thái tác vụ và nội dung tệp | [db.py](https://github.com/hoango15/Vietnamese-Speech-To-Text/blob/back-end/backend/app/core/db.py) · [media.py](https://github.com/hoango15/Vietnamese-Speech-To-Text/blob/back-end/backend/app/api/media.py) |
| Redis và Celery | Chuyển tác vụ sang worker, tách xử lý dài khỏi yêu cầu HTTP | [jobs.py](https://github.com/hoango15/Vietnamese-Speech-To-Text/blob/back-end/backend/app/api/jobs.py) · [worker.py](https://github.com/hoango15/Vietnamese-Speech-To-Text/blob/back-end/backend/app/worker.py) |
| Dịch vụ AI | Chuẩn bị âm thanh bằng FFmpeg, nhận dạng, phân nhóm giọng, trích xuất nội dung và trả lời theo nguồn | [services](https://github.com/hoango15/Vietnamese-Speech-To-Text/tree/back-end/backend/app/services) |

### Vòng đời tác vụ

```mermaid
stateDiagram-v2
    [*] --> QUEUED
    QUEUED --> RUNNING
    QUEUED --> CANCELED
    RUNNING --> SUCCEEDED
    RUNNING --> FAILED
    RUNNING --> CANCELED
    FAILED --> QUEUED : Thử lại
```

Sơ đồ thể hiện các trạng thái chính mà người dùng theo dõi. Mã HTTP `201` cho biết API đã tạo tác vụ. Dùng `job_id` để kiểm tra trạng thái và lấy kết quả khi tác vụ đạt `SUCCEEDED`. Có thể hủy tác vụ đang chờ hoặc đang chạy. Chỉ tác vụ thất bại mới dùng được thao tác thử lại.

<a id="cai-dat"></a>

## 3. Cài đặt và chạy thử

Các lệnh dưới đây dùng PowerShell. Chọn cách phù hợp với bộ mã nguồn bạn đang có.

### Cách A · Làm việc với các nhánh GitHub

Tải một lần, sau đó dùng Git worktree để mở hai nhánh trong hai thư mục riêng.

```powershell
git clone https://github.com/hoango15/Vietnamese-Speech-To-Text.git
Set-Location Vietnamese-Speech-To-Text
git worktree add --detach ../thanh-am-web origin/front-end
git worktree add --detach ../thanh-am-api origin/back-end
```

Hai thư mục dùng chế độ detached HEAD tại commit vừa tải. Nếu cần chỉnh sửa, tạo nhánh làm việc bằng `git switch -c` trước khi commit.

#### Giao diện

Dùng Node.js 22.12 trở lên thuộc dòng 22 hoặc Node.js 24, kèm npm. Chạy các lệnh sau từ thư mục `Vietnamese-Speech-To-Text`.

```powershell
Set-Location ../thanh-am-web/frontend
npm ci
npm run dev
```

Mở [trang đăng nhập](http://localhost:5173/login). Vite chuyển các yêu cầu `/api` đến `http://localhost:8000`. Có thể kiểm tra giao diện khi API chưa chạy, nhưng đăng nhập và dữ liệu dự án cần backend tương thích.

#### API và worker

Mở cửa sổ PowerShell thứ hai tại thư mục `Vietnamese-Speech-To-Text`. Nên dùng Python 3.12 và môi trường ảo riêng.

```powershell
Set-Location ../thanh-am-api/backend
python -m venv .venv
.\.venv\Scripts\python.exe -m pip install -r requirements.txt
$env:JWT_SECRET = .\.venv\Scripts\python.exe -c "import secrets; print(secrets.token_urlsafe(48))"
.\.venv\Scripts\python.exe -m uvicorn app.main:app --host 127.0.0.1 --port 8000
```

Khóa trên chỉ dùng cho phiên thử cục bộ. Sau khi API khởi động, mở [Swagger UI](http://localhost:8000/docs) hoặc [kiểm tra tiến trình](http://localhost:8000/api/health). Để sử dụng nghiệp vụ, cần PostgreSQL đã có đúng lược đồ và dữ liệu khởi tạo, Redis và kho tệp dùng chung. Cấp biến môi trường cho các tiến trình trước khi khởi động.

| Biến hoặc nhóm cấu hình | Ý nghĩa |
|---|---|
| `JWT_SECRET` | Khóa ký phiên tối thiểu 32 ký tự. Dùng cùng một giá trị ổn định cho các tiến trình của một môi trường. |
| `DATABASE_URL`, `ORGANIZATION_ID` | Kết nối PostgreSQL và tổ chức đã được khởi tạo. |
| `REDIS_URL` | Redis dùng cho hàng đợi và các thao tác phối hợp. |
| `STORAGE_ROOT` | Thư mục lưu trữ mà API và worker cùng đọc, ghi được. |
| `ALLOWED_ORIGINS` | Các địa chỉ frontend được phép gọi API. |
| `ASR_PROVIDER`, `WHISPER_MODEL`, `WHISPER_MODEL_DIR` | Nguồn nhận dạng, tên và vị trí mô hình cục bộ. |

Tham khảo [cấu hình mẫu](https://github.com/hoango15/Vietnamese-Speech-To-Text/blob/back-end/.env.example) và [cách backend đọc cấu hình](https://github.com/hoango15/Vietnamese-Speech-To-Text/blob/back-end/backend/app/core/config.py). Không đưa khóa thật vào mã, bundle frontend hoặc Git.

Khi đã có hạ tầng, cài FFmpeg và các phụ thuộc cho tính năng cần dùng. Với OCR, chuẩn bị Tesseract cùng dữ liệu ngôn ngữ phù hợp. Để thử worker trên Windows, chạy trong terminal riêng tại `thanh-am-api/backend` với cùng cấu hình API.

```powershell
.\.venv\Scripts\python.exe -m pip install -r requirements-worker.txt
.\.venv\Scripts\python.exe -m celery -A app.worker:celery worker --pool=solo --loglevel=INFO
```

### Cách B · Chạy bộ tích hợp Docker của nhóm

Chỉ áp dụng nếu thư mục làm việc đã có `compose.yaml`, `scripts/configure.py`, `scripts/setup_assistant_light.py`, `database/`, `backend/migrations/` và mã nguồn tương ứng. Cần Docker Desktop chạy Linux containers, Python 3.12 trở lên và Internet cho lần tải mô hình đầu tiên.

```powershell
if (!(Test-Path .env)) { python scripts/configure.py }
python scripts/setup_assistant_light.py --download
docker compose up -d --build
docker compose ps
```

Mở [Thanh Âm](http://localhost:8080) và [Swagger UI](http://localhost:8000/docs). Khi sử dụng Whisper cục bộ hoặc cần chữ nháp trực tiếp, tải mô hình vào volume của worker một lần.

```powershell
docker compose exec -T worker python -c "import os, whisper; whisper.load_model(os.environ['WHISPER_MODEL'], download_root='/models')"
```

Nếu bản tích hợp yêu cầu OTP, cấu hình tài khoản gửi thư và mật khẩu ứng dụng ở phía máy chủ. Để tạo quản trị viên đầu tiên, thay địa chỉ mẫu bằng địa chỉ của bạn và nhập mật khẩu khi được hỏi.

```powershell
docker compose run --rm migrate python -m app.bootstrap admin --email admin@example.com
```

Dùng `docker compose stop` để dừng và `docker compose up -d` để mở lại. Lệnh `docker compose down -v` xóa volume, có thể làm mất dữ liệu.

<a id="api"></a>

## 4. API và ví dụ xử lý

Backend dùng tiền tố `/api`. Xem toàn bộ hợp đồng của phiên bản đang chạy tại [OpenAPI JSON](http://localhost:8000/openapi.json). Các thao tác trên dự án cần phiên hợp lệ và quyền tương ứng.

| Thao tác | Phương thức | Đường dẫn |
|---|---|---|
| Đăng nhập, làm mới hoặc kết thúc phiên | POST | `/api/auth/login`, `/api/auth/refresh`, `/api/auth/logout` |
| Liệt kê hoặc tạo dự án | GET, POST | `/api/projects` |
| Bắt đầu tải tệp | POST | `/api/uploads/init` |
| Gửi từng phần của tệp | PATCH | `/api/uploads/{upload_id}` |
| Hoàn tất tải tệp | POST | `/api/uploads/{upload_id}/complete` |
| Tạo hoặc liệt kê tác vụ | POST, GET | `/api/projects/{project_id}/jobs` |
| Đọc trạng thái | GET | `/api/jobs/{job_id}` |
| Lấy kết quả | GET | `/api/jobs/{job_id}/results` |
| Hủy hoặc chạy lại | POST | `/api/jobs/{job_id}/cancel`, `/api/jobs/{job_id}/retry` |
| Xem hoặc thêm mẫu giọng | GET, POST | `/api/projects/{project_id}/voice-profiles` |
| Đọc biên bản mới nhất | GET | `/api/projects/{project_id}/minutes/latest` |
| Tạo tệp xuất | POST | `/api/projects/{project_id}/exports` |
| Tải kết quả xuất | GET | `/api/exports/{export_id}/download` |
| Tìm kiếm | GET | `/api/search` |
| Gửi câu hỏi cho trợ lý | POST | `/api/assistant/conversations/{cid}/messages` |

### Ví dụ nhận dạng cuộc họp hai người

Sau khi tải tệp, thay UUID minh họa bằng `media_file_id` của nguồn thuộc dự án. Gửi JSON sau đến `POST /api/projects/{project_id}/jobs` khi chức năng phân biệt giọng đã sẵn sàng.

```json
{
  "media_file_id": "00000000-0000-4000-8000-000000000001",
  "is_diarization_requested": true,
  "expected_speaker_count": 2,
  "is_minutes_requested": true
}
```

Nếu chưa biết số người, bỏ trường `expected_speaker_count` để hệ thống ước lượng. Nếu nhập, giá trị hợp lệ là số nguyên từ 1 đến 20. Tác vụ nhận dạng cần ít nhất một trong hai tùy chọn phân biệt người nói hoặc tạo biên bản. Kiểm tra điều kiện sử dụng tài nguyên của tài khoản trước khi gửi.

<a id="kiem-thu"></a>

## 5. Kiểm thử và xử lý sự cố

**Frontend** · Chạy trong `frontend/` sau `npm ci`.

```powershell
npm run typecheck
npm test
npm run build
```

**Backend** · Chạy trong `backend/` với môi trường ảo đã cài phụ thuộc worker. Ví dụ dưới đây chỉ kiểm tra nhóm phân biệt người nói.

```powershell
.\.venv\Scripts\python.exe -m pip install -r requirements-dev.txt
.\.venv\Scripts\python.exe -m pytest -q tests/test_diarization.py
```

Một số kiểm thử cần cơ sở dữ liệu thử riêng qua `TEST_DATABASE_URL`. Không dùng dữ liệu vận hành cho kiểm thử. Nhánh backend còn tham chiếu `app.bootstrap`, `app.services.whisper_process` và `scripts/setup_assistant_light.py` trong bộ kiểm thử nhưng chưa chứa đủ các tệp này. Vì vậy chưa thể chạy trọn bộ chỉ từ nhánh này.

**Kiểm tra dịch vụ** · Dùng khi API đang chạy trên cổng mặc định.

```powershell
Invoke-RestMethod http://localhost:8000/api/health
Invoke-RestMethod http://localhost:8000/api/health/database
Invoke-RestMethod http://localhost:8000/api/system/capabilities
```

| Hiện tượng | Kiểm tra trước |
|---|---|
| Web mở được nhưng đăng nhập lỗi | Kiểm tra API cổng 8000, proxy Vite, origin và tài khoản trong đúng môi trường. |
| API hoạt động nhưng không đọc được dự án | Kiểm tra kết nối PostgreSQL, lược đồ, tổ chức và quyền thành viên. |
| Đăng ký hoặc quên mật khẩu báo 404 | Đối chiếu API OTP giữa hai nhánh trước khi kiểm tra SMTP. |
| Tác vụ chờ quá lâu | Kiểm tra Redis, worker và khả năng truy cập cùng kho tệp. Với Compose, chạy `docker compose logs --tail 100 api worker`. |
| Tạo tác vụ báo 409 hoặc 422 | Kiểm tra tác vụ đang chạy trên cùng nguồn, loại tệp, số người và tùy chọn xử lý. |
| Có bản ghi nhưng không thấy tên người nói | Kiểm tra tùy chọn phân giọng, trạng thái mẫu và dự án chứa mẫu. Giọng không khớp có thể giữ nhãn ẩn danh. |

## 6. Dữ liệu và quyền riêng tư

- Dùng bản thu có sự đồng ý của người tham gia. Kiểm tra nhà cung cấp được chọn trước khi gửi âm thanh tới Colab hoặc Deepgram.
- Chỉ đăng ký mẫu giọng khi được cho phép. Không dùng kết quả so khớp giọng để xác thực danh tính người đăng nhập.
- Khi báo lỗi, che token, thông tin thanh toán, email và nội dung nhạy cảm trong log hoặc ảnh chụp. Không commit `.env`, bản sao cấu hình, tệp người dùng hay trọng số mô hình.
- Thử thanh toán trong môi trường thử nghiệm trước khi cấu hình giao dịch thật.

<a id="dong-gop"></a>

## 7. Đóng góp

Đọc [quy ước Git của nhóm](https://github.com/hoango15/Vietnamese-Speech-To-Text/blob/main/git-conventions.md) trước khi tạo nhánh. Mỗi Pull Request nên mô tả mục tiêu, phạm vi thay đổi, cách kiểm tra và ảnh hưởng đến API hoặc dữ liệu. Với thay đổi liên quan cả giao diện và máy chủ, ghi rõ hai phiên bản tương thích và thứ tự triển khai.
