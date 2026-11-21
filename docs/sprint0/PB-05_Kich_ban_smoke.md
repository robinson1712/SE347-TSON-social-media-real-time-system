# PB-05 — Kiểm thử đăng nhập → Post → reload (SE347)

**Trạng thái:** CHƯA CHẠY, không kế thừa PASS của repo khác.

| AC | Cho trước / Khi | Kết quả cần đạt | Kết quả SE347 |
|---|---|---|---|
| AC1 | Tài khoản hợp lệ; login UI, reload | Phiên hợp lệ, không lộ token URL, không tự logout | Chưa chạy |
| AC2 | Login → tạo Post → ghi ID → reload → GET qua Gateway | Một bản ghi ID/nội dung/author đúng DB/backend; không phải UI fixture | Chưa chạy |
| AC3 | Token sai/hết hạn, logout, gọi mutation bảo vệ | 401/403 theo hợp đồng; phiên đã thu hồi không tiếp tục thao tác | Chưa chạy |
| AC4 | Hai trình duyệt/phiên, cùng commit | Có dữ liệu đầu vào, expected/actual, log và PASS/FAIL từng bước | Chưa chạy |

**Bằng chứng:** mã commit/branch, môi trường, ngày chạy, curl/API log (che token), ID bài thử, ảnh hoặc log browser, DB read-only nếu có quyền.

**Kiểm chứng bổ sung:** Chat realtime nếu dùng làm gate phát hành riêng; không đánh dấu Chat PASS chỉ vì mock/fixture.
