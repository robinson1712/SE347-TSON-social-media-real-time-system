# PB-10 — Quên/đổi mật khẩu bằng OTP qua email

Tài liệu đối chiếu tiêu chí chấp nhận của PB-10 với mã nguồn, kiểm thử và cấu hình hiện có trong repository.

## Chính sách đã chốt

| Tham số | Giá trị | Biến môi trường ghi đè |
|---|---|---|
| Thời hạn OTP | **10 phút** | `PASSWORD_RESET_OTP_TTL` |
| Số lần nhập sai tối đa | **5** | `PASSWORD_RESET_MAX_ATTEMPTS` |

Giá trị mặc định nằm trong `services/auth-service/src/main/resources/application.yml`. Đổi ngưỡng phải được nhóm phê duyệt trước; khi chưa cấu hình hợp lệ (thời hạn ≤ 0 hoặc số lần ≤ 0) hoặc thiếu SMTP thì riêng chức năng đặt lại mật khẩu trả `503`, đăng nhập và đổi mật khẩu trong phiên vẫn hoạt động.

SMTP cấu hình qua `SMTP_HOST`, `SMTP_PORT` (mặc định 587), `SMTP_USERNAME`, `SMTP_PASSWORD`, `PASSWORD_RESET_FROM`, `SMTP_AUTH`, `SMTP_STARTTLS` (mặc định bật). Không commit thông tin đăng nhập; xem `infra/no-docker/env.example.ps1`.

## API

| Endpoint | Xác thực | Mô tả |
|---|---|---|
| `POST /api/auth/password-reset/request` `{email}` | Không | Luôn trả `202` với cùng nội dung |
| `POST /api/auth/password-reset/confirm` `{email, otp, newPassword}` | Không | Đặt lại mật khẩu bằng OTP; không trả token |
| `POST /api/auth/password/change` `{currentPassword, newPassword}` | JWT qua Gateway | Đổi mật khẩu trong phiên; trả cặp token mới cho phiên hiện tại |

Khi vượt ngưỡng thử sai, response có dạng `{"success":false,"code":"RATE_LIMITED","message":"..."}` với HTTP `429`.

## AC1 — Yêu cầu mã đặt lại mật khẩu

- Email tồn tại hay không, tài khoản bị khóa, hàng đợi đầy hay SMTP lỗi đều trả cùng một response `202`; việc tra tài khoản, sinh mã và gửi mail chạy nền sau khi trả response.
- Chỉ tài khoản `ACTIVE` mới được tạo OTP. Mỗi tài khoản chỉ có một mã còn hạn tại một thời điểm; yêu cầu lặp lại trong thời hạn không gửi mã mới và không làm mới số lần sai.
- Mỗi email (không phân biệt hoa/thường) được nhận tối đa 3 yêu cầu/phút trước khi tra tài khoản.

## AC2 — Xác minh OTP trước khi đổi

- OTP 6 chữ số được lưu dưới dạng BCrypt (`password_reset_otps.code_hash`), không lưu bản rõ.
- Chỉ OTP đúng, còn hạn, chưa dùng mới đổi được mật khẩu; sau khi thành công, mã bị đánh dấu đã dùng. OTP sai, hết hạn, đã dùng hoặc thuộc tài khoản khác đều bị từ chối `400` và mật khẩu giữ nguyên.
- Hai yêu cầu xác nhận đồng thời với cùng mã chỉ có một yêu cầu thành công (khóa dòng tài khoản `FOR UPDATE`).

## AC3 — Đổi mật khẩu trong phiên

- Trang **Settings** có form "Đổi mật khẩu" (mật khẩu hiện tại, mật khẩu mới, nhập lại). Form kiểm tra khớp xác nhận trước khi gọi API, xóa các ô mật khẩu sau khi thành công, không lưu mật khẩu vào browser storage.
- Chỉ thành công khi mật khẩu hiện tại đúng và mật khẩu mới đạt chính sách: 8 ký tự trở lên, tối đa 72 byte UTF-8, khác mật khẩu hiện tại. Sai mật khẩu hiện tại trả `400` và không đăng xuất người dùng.
- Mật khẩu hiện tại sai quá 5 lần trong 10 phút (dùng cùng ngưỡng với OTP) thì lần thứ 6 trả `429 RATE_LIMITED`, kể cả khi lần đó nhập đúng.
- Ngưỡng được kiểm tra lại sau khi lấy khóa dòng tài khoản, nên nhiều yêu cầu sai gửi đồng thời cũng không vượt quá 5 lần đối chiếu mật khẩu.
- Request DTO che dữ liệu khi `toString()`; lỗi parse JSON hoặc lỗi không mong đợi của các endpoint mật khẩu trả thông báo cố định, không lặp lại nội dung request.

## AC4 — Phiên và đăng nhập sau khi đổi

Chính sách thu hồi, áp dụng giống nhau cho đặt lại bằng OTP và đổi trong phiên:

- Mọi refresh token đã cấp trước đó của tài khoản bị thu hồi ngay, nên phiên cũ không lấy được access token mới.
- Access token đã cấp chỉ còn hiệu lực đến khi hết hạn ngắn (`jwt.access-expiration-ms`, mặc định 15 phút).
- Đổi trong phiên: phiên đang thao tác nhận cặp token mới và tiếp tục đăng nhập; các thiết bị khác phải đăng nhập lại.
- Đặt lại bằng OTP không cấp token; người dùng đăng nhập lại bằng mật khẩu mới. Mã đã dùng không cấp được token hay đổi mật khẩu lần nữa.
- Đổi mật khẩu trong phiên cũng vô hiệu hóa OTP đặt lại đang chờ.
- Mật khẩu cũ không đăng nhập được; mật khẩu mới đăng nhập bình thường.
- Login dùng cùng khóa dòng tài khoản (`FOR UPDATE`) với đổi/đặt lại mật khẩu: login chạy song song hoặc chờ thao tác đổi xong rồi đối chiếu với mật khẩu mới, hoặc hoàn tất trước và refresh token của nó bị thao tác đổi thu hồi.
- Ở client, kết quả refresh gửi bằng refresh token đã được thay (sau khi đổi mật khẩu) bị bỏ qua: `401` từ token cũ không xóa phiên mới, yêu cầu gốc được gửi lại bằng token mới.

## AC5 — Thời hạn OTP và giới hạn thử lại

- Mã dùng trước mốc 10 phút thì hợp lệ; đúng tại mốc `expiresAt` đã coi là hết hạn.
- Lần nhập sai thứ 1–5 trả `400`; từ lần thứ 6 trả `429` với `code: RATE_LIMITED`, kể cả khi nhập mã đúng, cho đến khi mã hết hạn và người dùng yêu cầu mã mới.
- Response và log không chứa OTP, mật khẩu hay trạng thái tồn tại của tài khoản; lỗi SMTP/SQL không được ghi nội dung ra log.

## Kiểm thử

| Bộ kiểm thử | Nội dung |
|---|---|
| `PasswordResetApiTest` | AC1, AC2, AC5: không lộ email, hash OTP, mốc 10 phút, lần sai thứ 6 trả `RATE_LIMITED`, mã đã dùng, thu hồi phiên |
| `PasswordChangeApiTest` | AC3, AC4: sai/đúng mật khẩu hiện tại, chính sách mật khẩu, giới hạn thử sai, thu hồi refresh token, không lộ mật khẩu |
| `PasswordResetPostgresTest`, `PasswordChangePostgresTest` | Chạy lại các bộ trên với PostgreSQL thật, thêm kiểm tra đồng thời: xác nhận OTP, đổi mật khẩu, login trong lúc đổi mật khẩu (hai thứ tự), nhiều lần nhập sai mật khẩu hiện tại cùng lúc |
| `JwtAuthenticationFilterTest` | Reset là public; đổi mật khẩu bắt buộc JWT và chỉ chuyển tiếp danh tính từ token |
| `frontend-web/tests/api.test.mjs` | API client: đổi mật khẩu có Bearer, giữ phiên khi lỗi, bỏ qua kết quả nếu đã đăng xuất, refresh bằng token cũ không đăng xuất tab vừa đổi mật khẩu |
| `test_connected_password_reset.py`, `test_connected_password_change.py` | Luồng trình duyệt trên fixture: lỗi cấu hình, OTP sai, `429`, thành công, xóa dữ liệu nhạy cảm, đăng nhập lại bằng mật khẩu mới |

Chạy test PostgreSQL: đặt `RUN_NATIVE_POSTGRES_TESTS=true`, `AUTH_TEST_POSTGRES_URL`, `DB_USER`, `DB_PASSWORD`.

## Giới hạn

- Bộ đếm thử sai của đổi mật khẩu trong phiên và giới hạn 3 yêu cầu/phút của reset nằm trong bộ nhớ của một instance `auth-service`; khi chạy nhiều instance cần chuyển sang Redis.
