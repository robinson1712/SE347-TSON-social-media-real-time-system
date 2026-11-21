# PB-06 — Nghiệm thu Next.js sau tích hợp (SE347)

**Người phụ trách:** Nguyễn Tiến Sơn (@Jandz01), phụ trách toàn bộ frontend. **Trạng thái:** CHƯA CHẠY trên SE347.

## Checklist theo AC

- [ ] **AC1 – Điều hướng và hiển thị:** mở trực tiếp Login, Feed, Profile, Post và Place; refresh từng route; xác nhận không có trang trắng/lỗi hydration và liên kết dẫn đúng tài nguyên.
- [ ] **AC2 – API thật:** trên backend thật, đăng nhập, tạo Post rồi mở lại chi tiết; đối chiếu dữ liệu với API. Ghi rõ phần chưa có backend; không dùng fixture/mock làm bằng chứng tích hợp.
- [ ] **AC3 – Loading và lỗi/quyền:** kiểm tra trạng thái loading, empty, 401, 403, 404 và 5xx; giao diện không báo lưu thành công khi server từ chối và không lộ dữ liệu riêng tư.
- [ ] **AC4 – Build và khả năng sử dụng:** trên cùng commit chạy `npm ci`, lint, typecheck, test (nếu có) và build; kiểm tra màn hình hẹp/rộng, form/menu/nút không tràn và thao tác chính dùng được bằng bàn phím. Ghi blocker nếu script không tồn tại.
- [ ] **AC5 – Adapter và quyền:** dùng hai tài khoản có quan hệ Friend/Follow khác nhau; đọc cùng Post qua Feed, Profile và Place; UI tuân quyền API trả về, không tự hiện dữ liệu riêng khi thiếu field hoặc nhận 403.

**Bằng chứng cần lưu:** commit/branch, môi trường, lệnh và exit code, ảnh/log theo từng AC. Không kế thừa kết quả từ branch hoặc dự án nguồn.
