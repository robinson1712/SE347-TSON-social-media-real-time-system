# PB-04 — Nghiệm thu môi trường native (SE347)

**Người phụ trách tài liệu PB-04:** Nguyễn Tiến Sơn (@Jandz01); Trường Sơn phụ trách chuyên môn môi trường/backend nền tảng. **Trạng thái:** CHƯA CHẠY trên repository SE347; kết quả của nguồn cũ chỉ phục vụ tham khảo.

## Môi trường
- Repo: https://github.com/robinson1712/SE347-TSON-social-media-real-time-system
- Web: Next.js (`frontend-web`), Backend: Java/Spring Boot microservices.
- Căn cứ chạy thực tế: `NO_DOCKER_SETUP.md`, `infra/no-docker/scripts/{Build,Doctor,Start}.ps1`, `frontend-web/package.json`.
- Không yêu cầu Docker, Flutter. Không commit file `.runtime/env.ps1`, token hoặc mật khẩu.

## Checklist theo AC
- [ ] **AC1:** Từ máy/môi trường sạch ghi OS, versions Java/Maven/Node, chạy `npm ci`; Build/Doctor/Start; kiểm Gateway và từng thành phần bắt buộc: Postgres, MongoDB, Redis/Valkey, Kafka, media.
- [ ] **AC2:** Cố tình tắt một service phụ thuộc; Doctor/health chỉ đúng lỗi, API không báo thành công giả; bật lại và ghi thời gian khôi phục.
- [ ] **AC3:** Đăng nhập → tạo bài → reload → GET ID từ backend thật; đối chiếu DB nếu được phép; phân biệt mock/fixture với API thật.
- [ ] **AC4:** Kiểm `.gitignore`, tệp ví dụ không chứa secret, biến bắt buộc thiếu phải báo lỗi an toàn và không lộ secret.

## Bằng chứng phải ghi trước khi Done
Commit SHA, ngày/giờ, môi trường, lệnh và exit code, log/ảnh chụp đã ẩn dữ liệu nhạy cảm, kết quả từng AC, do người phụ trách phần việc ghi nhận và đối chiếu.

**Kết quả hiện tại:** AC1–AC4: CHƯA XÁC NHẬN trên SE347.
