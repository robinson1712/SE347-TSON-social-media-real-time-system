# Ghi chú phát hành v1.0 — VibeSocial (SE347)

> **Trạng thái: BẢN NHÁP, CHƯA GẮN TAG.** Tag `v1.0` chỉ được tạo khi [điều kiện phát hành](#6-điều-kiện-gắn-tag-ac1-ac5) đạt hết. Lần kiểm tra gần nhất (28/11/2026, `main` @ `9826c5c`) còn 10 điều kiện chặn: 1 CI/CD, 8 issue P0 và chưa đối chiếu SHA bản live (thiếu `--deployed-sha` là điều kiện chặn, không chỉ là lưu ý). Chi tiết ở [mục 6.2](#62-kết-quả-kiểm-tra-gần-nhất).

- **Issue:** #89 (PB-45) · **Phụ trách:** `robinson1712` · **Review chéo:** `Jandz01`
- **Căn cứ kiểm thử:** các biên bản đã merge vào `main`:
  - [PB-19](../PB-19-kiem-thu-tich-hop-luong-dia-diem-bai-viet.md): luồng địa điểm → bài viết, 40/40 lời gọi live;
  - [PB-30](../PB-30-kiem-thu-nghiem-thu-cham-diem-thuoc-tinh-va-quyen-rieng-tu.md): chấm điểm, thuộc tính, quyền riêng tư, bộ lọc, 141/141 lời gọi live;
  - [PB-37](../PB-37-kiem-thu-fanpage-va-nhan-tin.md): Fanpage và nhắn tin, 26/26 ca backend/STOMP và 6/6 ca UI live.

  Bảng tổng hợp cuối cùng thuộc PB-44 (#88), hiện chưa có.
- **Phiên bản build:** Maven `1.0.0` (Java 17, Spring Boot 3.3.4) · Frontend Next.js 16, React 19.

## 1. Chức năng có trong v1.0 (AC2)

Bảng dưới chỉ liệt kê chức năng đã hợp nhất vào `main` **và** có kết quả `PASS` trong biên bản kiểm thử hoặc CI. Chức năng chỉ có API, chưa có giao diện, được ghi rõ.

| Nhóm | Chức năng | Căn cứ |
| --- | --- | --- |
| Tài khoản | Đăng ký bằng email và số điện thoại, đăng nhập giữ phiên, quên/đổi mật khẩu bằng OTP 10 phút | PB-09, PB-10, PB-51 (`auth-service` 126/126 test) |
| Place & đề xuất | Tìm Place theo tên/địa chỉ (không dấu); đề xuất kèm ảnh và ghim; bài gắn đề xuất ở trạng thái `PENDING_PLACE`; Admin duyệt/từ chối idempotent (**chỉ qua API**); Place tạm đóng/đóng vĩnh viễn khóa thao tác ghi | PB-19 AC1–AC5, PB-25, PB-50 |
| Trang Place | Thông tin chi nhánh, ghim đã xác nhận, nút "Chỉ đường", bài viết, điểm tổng hợp | PB-14, PB-19 |
| SHARE/REVIEW | Bắt buộc gắn Place hoặc đề xuất; chế độ Công khai/Bạn bè; SHARE tối đa 2 lượt sửa; REVIEW cooldown 30 ngày cùng Place và tối đa 2 lượt sửa | PB-16, PB-17, PB-22, PB-53, PB-19 AC4 |
| Chấm điểm | `P = 50% A + 50% C`, trọng số `w = 1 + log₂(1 + n)`, điểm Place `R` theo REVIEW hiệu lực mới nhất của mỗi tác giả; chấm điểm cộng đồng **chỉ qua API** | PB-21, PB-30 |
| Thuộc tính & bộ lọc | 12 cặp danh mục–thuộc tính, Ưu/Nhược theo ngưỡng > 50% kèm số người phản hồi; lọc Place theo danh mục, điểm, tiện ích, thuộc tính | PB-23, PB-24, PB-26, PB-30 |
| Quyền riêng tư | REVIEW Bạn bè ẩn danh và chỉ đọc với người ngoài; media bài Bạn bè kiểm quyền trực tiếp; Block xuyên module | PB-27, PB-52, PB-54, PB-30 |
| Mạng xã hội | Kết bạn, theo dõi, hồ sơ cá nhân, Feed, bình luận, reaction, lưu bài viết | PB-28, PB-55, PB-63, PB-64, PB-66 |
| Fanpage | Xác minh Official Fanpage theo chi nhánh; phản hồi REVIEW; phân quyền OWNER/ADMIN/EDITOR (**API**) | PB-31, PB-32, PB-37 AC1–AC2 |
| Nhắn tin & thông báo | Chat STOMP; người lạ và Fanpage phải gửi yêu cầu nhắn tin chờ chấp nhận; giao diện `/messages` và hộp yêu cầu tin nhắn; thông báo cơ bản | PB-34, PB-35, PB-65, PB-37 AC3 |
| Quản trị | Xử lý báo cáo vi phạm, khóa/mở khóa tài khoản, nhật ký quản trị (**API**); giới hạn tần suất tại Gateway | PB-29, PB-36 |

## 2. Giới hạn đã biết

### 2.1. Hạng mục P0 chưa hoàn tất

| Issue | Nội dung | Tình trạng |
| --- | --- | --- |
| #76 PB-33 | Giao diện quản lý Fanpage | PR #114 đang mở |
| #81 PB-37 | Kiểm thử UI quản lý Fanpage (`UI-1`) | Chờ PB-33 |
| #82 PB-38 | Rà soát JWT và phân quyền | PR #116 đang mở |
| #83 PB-40 | Sửa lỗi P0 về riêng tư và toàn vẹn dữ liệu | PR #117 đang mở |
| #84 PB-41 | Sửa lỗi giao diện và trải nghiệm | Chưa có PR |
| #85 PB-39 | Kiểm thử hồi quy toàn hệ thống | Chưa có PR |
| #88 PB-44 | Hoàn thiện đặc tả và kết quả kiểm thử | Chưa có PR |
| #86 PB-42 | Triển khai Azure | Chưa có PR |

Theo AC5, PB-38 và PB-40 là hạng mục bảo mật và riêng tư, nên **không** gắn tag trước khi hai PR này được merge và kiểm thử lại.

### 2.2. Chức năng chưa có giao diện

- Admin duyệt/từ chối đề xuất Place: gọi `POST /api/place-proposals/{id}/decision` qua Swagger UI.
- Chấm điểm cộng đồng cho REVIEW: gọi `PUT /api/reviews/{id}/community-rating`.
- Xử lý báo cáo, khóa tài khoản, nhật ký quản trị: chỉ có API.

### 2.3. Chức năng không có trong v1.0

Các hạng mục P1 chưa hợp nhất: gộp địa điểm trùng (PB-46), tranh chấp Fanpage (PB-47), bài quảng bá của Fanpage (PB-48), dashboard quản trị nâng cao (PB-49, PR #119), thông báo cho tác giả REVIEW khi Fanpage tiếp quản Place (PB-56, PR #118), lọc giá và khu vực (PB-67). Nếu PR nào được merge trước khi gắn tag, chuyển dòng tương ứng lên mục 1 kèm căn cứ kiểm thử.

### 2.4. Vận hành và bảo mật

- Bản chạy native trên Windows (`infra/no-docker`) chỉ dành cho môi trường demo cách ly, **không** mở cho người dùng Internet (xem [NO_DOCKER_SETUP.md](../../NO_DOCKER_SETUP.md)).
- Mặc định mọi service dùng chung một role PostgreSQL; schema chưa được cách ly quyền theo role riêng.
- Bucket media public-by-link không thực thi quyền xem của bài và chat. Chỉ dùng cho dữ liệu demo không riêng tư.
- `comment`, `fanpage`, `media`, `moderation`, `reaction` và `user-service` tự cập nhật schema bằng Hibernate (`ddl-auto: update`), không có migration có phiên bản.

## 3. Yêu cầu môi trường

| Thành phần | Phiên bản / yêu cầu |
| --- | --- |
| JDK | 17 (có `javac` cho `Test-CloudConnections.ps1`) |
| Maven | 3.9 trở lên |
| Node.js | 24 trở lên |
| Python | 3.10 trở lên (script phát hành, chỉ dùng thư viện chuẩn) |
| PostgreSQL | Một database có các schema theo `infra/no-docker/config/supabase/init-schemas.sql` |
| MongoDB | 2 database: `chat_db`, `notification_db` (theo `infra/no-docker/env.example.ps1`) |
| Redis-compatible | Valkey/Redis có TLS |
| Lưu trữ đối tượng | S3-compatible, bucket `social-media` |
| Kafka | 3.7.0 KRaft (các script `infra/no-docker` tự tải và chạy) |
| Google Maps | `NEXT_PUBLIC_GOOGLE_MAPS_API_KEY`, `NEXT_PUBLIC_GOOGLE_MAPS_MAP_ID` (tùy chọn; thiếu key thì form đề xuất vẫn nhận địa chỉ bằng chữ) |

Mọi thông tin kết nối nằm trong `.runtime/env.ps1`, do `Setup.ps1` tạo và đã được Git bỏ qua. Không có bí mật nào trong repo.

## 4. Thay đổi dữ liệu

Flyway tự chạy migration khi service khởi động. Migration chỉ đi tiến; muốn quay về bản trước thì phải khôi phục từ bản sao lưu database.

| Service | Migration trong v1.0 |
| --- | --- |
| `auth-service` | `V1__auth_schema` · `V2__active_phone_unique_index` · `V3__password_reset_otps` |
| `post-service` | `V1__post_legacy_schema` · `V2__place_review_foundation` · `V3__seed_place_categories` · `V4__post_media_url_length` · `V5__place_review_integrity` · `V6__proposal_decision_and_pending_posts` · `V7__seed_place_attributes` · `V8__fanpage_reply_and_self_declared_info` |

Lưu ý khi nâng cấp từ một bản build cũ hơn:

- `auth-service` `V2` chuẩn hóa số điện thoại đã lưu về dạng `+84…`, rồi tạo unique index cho số điện thoại của tài khoản `ACTIVE`. Nếu sau khi chuẩn hóa vẫn còn hai tài khoản `ACTIVE` trùng số, migration thất bại và service không khởi động, nên phải xử lý số trùng trước khi nâng cấp.
- `post-service` `V3` seed 3 danh mục; `V7` seed 12 cặp danh mục–thuộc tính. Không sửa tay các bảng này.

## 5. Tái lập từ checkout sạch (AC3)

```powershell
git clone https://github.com/robinson1712/SE347-TSON-social-media-real-time-system.git
Set-Location SE347-TSON-social-media-real-time-system
git checkout v1.0
git rev-parse HEAD                      # ghi SHA vào bảng đối chiếu ở mục 7
.\infra\no-docker\scripts\Setup.ps1     # tạo .runtime/env.ps1 rồi điền kết nối theo NO_DOCKER_SETUP.md
Push-Location frontend-web; npm ci; Pop-Location
.\infra\no-docker\scripts\Build.ps1
.\infra\no-docker\scripts\Doctor.ps1
.\infra\no-docker\scripts\Start.ps1
```

**Smoke login → Place → Post:** làm theo mục "4. Smoke đăng nhập → Place → Post" trong [README](../../README.md#4-smoke-đăng-nhập--place--post). Smoke đạt khi đăng nhập trả `200`, tìm Place trả `200` và đăng SHARE trả `201`, đồng thời bài hiện trên `http://localhost:3000/places/<id>`.

Tài khoản Admin đầu tiên tạo bằng quy trình bootstrap một lần trong [NO_DOCKER_SETUP.md](../../NO_DOCKER_SETUP.md). Không có tài khoản hay dữ liệu nào chỉ tồn tại trên máy tác giả.

## 6. Điều kiện gắn tag (AC1, AC5)

### 6.1. Quy trình

1. Mọi PR cần có trong v1.0 đã merge vào `main`; working tree sạch; checkout đúng `origin/main`.
2. Chạy kiểm tra (chỉ đọc). Miễn trừ #87 (PB-43), #89 (PB-45) và #91 (PB-60), vì đây là việc phát hành và tổng kết làm song song với việc gắn tag:

   ```powershell
   python infra/azure/release_readiness.py --tag v1.0 --allow-issue 87 --allow-issue 89 --allow-issue 91 --deployed-sha <SHA bản live>
   ```

   SHA bản live đọc từ `/var/lib/doan-deploy/state.json` trên VM (xem [AUTO_DEPLOY_VI.md](../../infra/azure/AUTO_DEPLOY_VI.md)).
3. Script trả mã `0` và in lệnh gắn tag khi:
   - CI/CD thành công cho đúng commit;
   - không còn issue P0 mở ngoài danh sách miễn trừ;
   - không còn lỗi `bug` + `P0`;
   - tag chưa trỏ sang commit khác;
   - đã truyền `--deployed-sha` và bản live trùng commit. Thiếu `--deployed-sha` thì script chặn, không in lệnh gắn tag.

   Chỉ khi đó mới chạy hai lệnh được in ra (`git tag -a v1.0 <sha> -F docs/release/RELEASE_NOTES_v1.0.md` và `git push origin v1.0`).
4. **Không dời tag.** Nếu phát hiện lỗi sau khi gắn, sửa bằng commit mới và phát hành `v1.0.1`. Không xóa rồi gắn lại `v1.0`.
5. Không đánh dấu ca chưa đạt thành `PASS` hay bỏ qua lỗi P0 để kịp gắn tag.

### 6.2. Kết quả kiểm tra gần nhất

Kiểm tra lúc 28/11/2026 trên `main` @ `9826c5c`, script trả mã `1`. Các điều kiện chặn:

| Điều kiện | Tình trạng |
| --- | --- |
| CI/CD cho `9826c5c` | `failure`. Job không được khởi chạy do giới hạn thanh toán GitHub Actions, không phải do test fail. Chạy lại khi hết giới hạn. |
| Issue P0 còn mở | #76, #81, #82, #83, #84, #85, #86, #88 (xem mục 2.1) |
| Đối chiếu bản live | Chưa thực hiện (chưa có `--deployed-sha`), phụ thuộc PB-42. Script tính đây là điều kiện chặn. |

## 7. Đối chiếu phiên bản (AC4)

Điền khi gắn tag. Mọi dòng phải trỏ cùng một commit; dòng nào khác thì ghi rõ và **không** gắn tag.

| Hạng mục | Giá trị | Cách lấy |
| --- | --- | --- |
| Tag | `v1.0` | `git rev-parse v1.0^{commit}` |
| Commit SHA | | `git rev-parse HEAD` trên `origin/main` |
| CI/CD run | | GitHub Actions, workflow `CI/CD`, sự kiện `push` lên `main` |
| Backend release | | Workflow `Publish backend release` của cùng SHA |
| Bản backend đang chạy | | `state.json` trên VM |
| Frontend đang chạy | | Bản deploy UI của cùng SHA |
| Ngày gắn tag / người gắn | | |

## 8. Phương án rollback

- **Ứng dụng:** updater trên VM giữ bản hiện tại và bản tốt trước đó, tự khôi phục unit, cấu hình và JAR khi health check lỗi ([AUTO_DEPLOY_VI.md](../../infra/azure/AUTO_DEPLOY_VI.md)). Muốn chủ động quay về bản trước thì deploy lại commit của bản trước.
- **Dữ liệu:** rollback ứng dụng không đảo ngược schema hay dữ liệu SQL. Trước khi triển khai v1.0, sao lưu PostgreSQL. Nếu cần quay về bản trước migration, khôi phục từ bản sao lưu đó.
- **Chạy local:** `git checkout <tag hoặc SHA trước>` rồi chạy lại `Build.ps1` và `Start.ps1`.
