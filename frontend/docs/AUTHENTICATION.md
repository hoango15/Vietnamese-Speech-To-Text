# Đăng nhập, đăng ký OTP và khôi phục mật khẩu

Frontend sử dụng luồng email OTP từ bản HKDN. Đăng nhập và khôi phục phiên giữ nguyên API hiện có. Mật khẩu, mã OTP và quyền đặt lại mật khẩu chỉ giữ trong bộ nhớ trang; không lưu vào localStorage/sessionStorage.

## Điều kiện tích hợp backend

**Cần triển khai backend OTP trước khi dùng đăng ký hoặc quên mật khẩu của frontend này.** Tại thời điểm tích hợp 29/11/2026, nhánh `back-end` commit `9ad826804feb7bcb4a69a1972e03c3e97fded286` còn đăng ký trực tiếp, chưa có các endpoint OTP/reset bên dưới.

Backend tương thích từ bản HKDN cần:

- Các handler email trong `backend/app/api/auth.py` cùng `services/email_codes.py` và `services/mailer.py`.
- Migration `013_email_challenges.sql`, được đăng ký trong bootstrap; chạy migration theo quy trình nâng cấp và sao lưu database hiện có.
- Cấu hình SMTP trên máy chủ: `SMTP_HOST`, `SMTP_PORT`, `SMTP_USERNAME`, `SMTP_PASSWORD`, `SMTP_FROM_EMAIL`, `SMTP_SECURITY` (`starttls` hoặc `ssl`). Không đưa thông tin SMTP vào bundle frontend hay Git.
- Backend kiểm tra origin, quyền hạn, thời hạn, số lần gửi/nhập sai và thu hồi phiên khi đổi mật khẩu. Bộ đếm frontend chỉ hỗ trợ người dùng; không thay kiểm tra máy chủ.

Frontend từ chối phản hồi đăng ký cũ không có challenge hợp lệ và không báo đã xác minh email. Tuy nhiên, nếu gửi POST đăng ký đến backend cũ, backend đó vẫn có thể tạo tài khoản ngay. Kiểm tra đúng phiên bản backend trước khi mở đăng ký; kiểm thử giao diện giả lập không ngăn hành vi đó của backend cũ.

## Hợp đồng API

Tất cả đường dẫn dưới đây có tiền tố `/api`; yêu cầu dùng JSON và cookie cùng origin.

| Phương thức và đường dẫn | Nội dung yêu cầu | Phản hồi thành công |
|---|---|---|
| POST `/auth/login` | `email`, `password` | `access_token`, `user` |
| POST `/auth/refresh` | Refresh cookie HttpOnly | `access_token`, `user` |
| POST `/auth/logout` | Phiên hiện tại | Kết thúc phiên, xóa refresh cookie |
| POST `/auth/register` | `full_name`, `email`, `password` | HTTP 202, challenge |
| POST `/auth/register/resend` | `challenge_id` | HTTP 202, challenge mới |
| POST `/auth/register/verify` | `challenge_id`, `code` | HTTP 201, user đã tạo; chưa đăng nhập |
| POST `/auth/forgot-password` | `email` | HTTP 202, challenge |
| POST `/auth/forgot-password/verify` | `challenge_id`, `code` | `reset_token`, `expires_in` |
| POST `/auth/reset-password` | `challenge_id`, `reset_token`, `new_password` | `{"ok": true}` |

Challenge gồm `challenge_id` (UUID), `expires_in` (số nguyên dương, giây), `resend_after` (số nguyên không âm, giây), `message`. Backend HKDN trả thời hạn 600 giây và thời gian chờ gửi lại 60 giây. Reset proof gồm `reset_token` không rỗng và `expires_in` dương, thường 600 giây. Phản hồi thiếu/sai các trường bắt buộc không được chuyển giao diện sang bước tiếp theo.

## Hành vi

- Đăng ký yêu cầu họ tên, email, mật khẩu và xác nhận. Chưa hiển thị đăng ký thành công trước khi `/register/verify` thành công. Sau xác nhận, quay về đăng nhập với mật khẩu đã xóa.
- OTP gồm đúng sáu chữ số, giữ nguyên số 0 ở đầu. Gửi lại dùng challenge mới nhất và xóa mã đang nhập. Không cho gửi trùng trong khi đang chờ yêu cầu.
- Quên mật khẩu luôn dùng thông báo chung: “Nếu email này có tài khoản đang hoạt động, bạn sẽ nhận được mã đặt lại mật khẩu.” Phản hồi được nhận không chứng minh email tồn tại hoặc thư đã tới hộp thư.
- Chỉ mở form mật khẩu mới sau khi máy chủ trả reset proof hợp lệ. Khi thành công, xóa trạng thái nhạy cảm/phiên cục bộ, quay về đăng nhập; backend phải thu hồi các phiên cũ.
- Đổi luồng, sửa thông tin đăng ký hoặc tải lại trang làm mất mã/quyền reset đang giữ trong bộ nhớ. Có thể cần yêu cầu mã mới.
- SMTP chưa cấu hình, mã sai/hết hạn hoặc yêu cầu thất bại phải hiển thị lỗi và cho phép thử lại. Không đưa mã OTP hoặc reset token vào URL, log, thông báo hay bộ nhớ bền vững.
- Mật khẩu mới dài 10–128 ký tự, có chữ A–Z và chữ số. Đăng nhập vẫn chấp nhận mật khẩu cũ ngắn hơn để backend quyết định tính hợp lệ.
- Access token giữ trong bộ nhớ; refresh dùng cookie HttpOnly. Sau đăng nhập, quay lại đường dẫn nội bộ đã yêu cầu, gồm query và phần neo. Đăng xuất cần xác nhận; lỗi mạng không được báo đã đăng xuất.

## Kiểm tra

```sh
npm test
npm run typecheck
npm run build
```

Kiểm thử dùng component/provider/API client thật và giả lập ranh giới HTTP. Bao phủ xác nhận đăng ký, gửi lại, lỗi SMTP/mã OTP, reset proof, chống gửi trùng và các hành vi phiên sẵn có. Chưa xác nhận giao thư SMTP thật hay luồng đầu cuối trên backend đã triển khai chỉ bằng các kiểm thử này.
