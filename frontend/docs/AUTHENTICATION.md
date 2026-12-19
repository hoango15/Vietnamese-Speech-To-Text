# Xác thực email Thanh Âm

Giao diện dùng [backend OTP từ commit ac72995](https://github.com/hoango15/Vietnamese-Speech-To-Text/blob/ac7299592d4246bf159c361786bd95592236450c/backend/OTP.md). Cần áp dụng migration OTP và cấu hình Gmail trên máy chủ trước khi dùng. Vite chuyển tiếp /api đến API tại cổng 8000.

## Đăng ký

1. Nhập họ tên, email và mật khẩu 10–128 ký tự có chữ và số. Xác nhận lại mật khẩu.
2. POST `/api/auth/register/otp` chỉ gửi `email`. Khi nhận 202 với `{"ok":true}`, giao diện mở ô OTP.
3. POST `/api/auth/register` gửi `email`, `full_name`, `password`, `otp`. Mã là chuỗi sáu chữ số, giữ số 0 đầu.
4. Khi tài khoản được tạo, giao diện gọi POST `/api/auth/login` và chuyển tới trang đã yêu cầu. Nếu đăng nhập thất bại, nhập lại mật khẩu ở trang đăng nhập.

## Quên mật khẩu

1. POST `/api/auth/forgot-password` gửi `email`. Phản hồi 202 xác nhận tiếp nhận yêu cầu. Kiểm tra hộp thư và thư rác.
2. Nhập OTP, mật khẩu mới và xác nhận. POST `/api/auth/reset-password` gửi `email`, `otp`, `new_password`. Máy chủ kiểm tra mã và đổi mật khẩu trong cùng yêu cầu.
3. Khi thành công, đăng nhập lại bằng mật khẩu mới.

## Gửi lại và kiểm thử

Dùng lại API gửi mã tương ứng sau 60 giây. Mã hiệu lực 5 phút và dùng một lần. Máy chủ giới hạn 5 lần thử và 5 lần cấp mã mỗi giờ cho mỗi luồng. Kiểm tra cấu hình SMTP nếu nhận 503. Mật khẩu và OTP chỉ giữ trong trạng thái trang. Không thêm mật khẩu ứng dụng Gmail vào frontend.

Từ thư mục frontend, chạy `npm ci`, `npm test` và `npm run build`. Kiểm thử giao diện giả lập phản hồi HTTP.
