# Xác thực email Thanh Âm

Áp dụng cho nhánh `back-end`. Đăng ký công khai cần mã email trước khi tạo tài khoản MEMBER. Admin tạo tài khoản qua API quản trị vẫn dùng mẫu dữ liệu riêng.

> Frontend dùng giao thức cũ tại commit a7aae92 gọi /auth/register/resend, /auth/register/verify và /auth/forgot-password/verify. Để dùng backend này, cập nhật client theo bốn API bên dưới. Client nhập OTP và mật khẩu mới cùng một lần khi đặt lại mật khẩu.

## Triển khai

1. Sao lưu cơ sở dữ liệu. Dùng PostgreSQL đã có lược đồ Thanh Âm gồm `organization`, `app_user`, `refresh_token`, `audit_log`, hàm `fn_current_organization_id()` và vai trò `role_app_api`. Từ thư mục backend chạy `psql -v ON_ERROR_STOP=1 -f migrations/otp.sql` với kết nối và quyền chủ lược đồ. Script tạo hai bảng OTP nếu chưa tồn tại, giữ nguyên bảng đã có. Nếu bảng có cấu trúc cũ, cần đối chiếu các cột trong SQL trước khi triển khai.
2. Cấp biến môi trường `GMAIL_SENDER` và `GMAIL_APP_PASSWORD` cho API bằng cấu hình riêng trên máy chủ. Dùng mật khẩu ứng dụng Gmail. Không đưa giá trị vào Git, frontend hoặc log. Cho phép SMTP SSL tới smtp.gmail.com cổng 465.
3. Giữ `JWT_SECRET` ổn định giữa các phiên bản API, cấu hình Redis, `ALLOWED_ORIGINS` và khởi động lại API. Triển khai đồng bộ frontend. Client gửi đăng ký trực tiếp không có OTP sẽ nhận 422.

## Hợp đồng API

Các yêu cầu dùng POST với JSON. OTP là chuỗi sáu chữ số, giữ cả số 0 đầu. Gọi lại bước gửi để nhận mã mới sau thời gian chờ.

| Đường dẫn | Trường JSON | Thành công |
|---|---|---|
| `/api/auth/register/otp` | email | 202, đã gửi yêu cầu qua SMTP |
| `/api/auth/register` | email, full_name, password, otp | 201, trả tài khoản. Đăng nhập qua /api/auth/login |
| `/api/auth/forgot-password` | email | 202, tiếp nhận xử lý nền, không xác nhận email có tồn tại |
| `/api/auth/reset-password` | email, otp, new_password | 200, đổi mật khẩu và thu hồi phiên |

Mỗi mã dùng một lần trong 5 phút, tối đa 5 lượt thử. Hai lần cấp mã cách nhau ít nhất 60 giây, tối đa 5 lần trong cửa sổ một giờ. Đăng ký và đặt lại mật khẩu dùng mã riêng. Lỗi thường gặp gồm 400 khi mã không hợp lệ, 409 nếu email đã đăng ký, 422 khi sai định dạng, 429 khi bị giới hạn và 503 khi chưa cấu hình email. Với khôi phục mật khẩu, HTTP 202 không bảo đảm giao thư.

## Kiểm thử

Dùng PostgreSQL thử nghiệm riêng, đã có lược đồ ứng dụng và hai bảng OTP. Cài requirements-dev.txt, đặt `TEST_DATABASE_URL` tới DB thử và `TEST_DATABASE_PREPARED=1` khi không có bootstrap. Dùng Redis thử riêng hoặc để Redis không kết nối nhằm kiểm tra giới hạn cục bộ. Chạy `python -m pytest -q tests/test_email_auth.py` từ backend. Bộ kiểm thử giả lập gửi thư.
