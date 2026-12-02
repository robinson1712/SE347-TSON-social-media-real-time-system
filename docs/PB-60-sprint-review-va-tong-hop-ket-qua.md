# PB-60 — Sprint Review và tổng hợp kết quả Sprint 3 (SE347)

Bản cập nhật ngày **02/12/2026** cho [#91](https://github.com/robinson1712/SE347-TSON-social-media-real-time-system/issues/91). Snapshot backlog lấy từ GitHub và `origin/main` tại [`2645fc7`](https://github.com/robinson1712/SE347-TSON-social-media-real-time-system/commit/2645fc79b4d9f64f5c3690f5ab41c9a9a6b394bb). Các kết quả demo trong Phần 2 vẫn giữ SHA và môi trường của từng lượt trước. Agenda ở Phần 1.5 sẵn sàng để nhóm chạy; AC2 và biên bản kết luận AC4 vẫn chờ buổi demo có người chứng kiến. Chưa có bản ghi rằng buổi review đã diễn ra.

## Thông tin và mốc đối chiếu

- **Nhóm dự kiến** gồm Nguyễn Tiến Sơn (`@Jandz01`, điều phối và ghi biên bản), Nguyễn Hữu Trường Sơn (`@robinson1712`, Chat, Backend và Azure) và Võ Ngọc Diễm (`@lildiem1105`, Place, Fanpage và reviewer chéo #91).
- **Mốc `main` hiện tại** là [`2645fc7`](https://github.com/robinson1712/SE347-TSON-social-media-real-time-system/commit/2645fc79b4d9f64f5c3690f5ab41c9a9a6b394bb), đã gồm các PR PB-33, PB-38, PB-40, PB-43, PB-45, PB-49, PB-56 và PB-67 cùng bộ tài liệu PB-44. Bảng demo bên dưới giữ nguyên SHA đã chạy tại từng thời điểm; commit mới hơn không được xem là đã demo chỉ vì đã merge.
- **Build native đề xuất** là [`691270b`](https://github.com/robinson1712/SE347-TSON-social-media-real-time-system/commit/691270b173d1dc4f260a8c5a0da8a79d7ab22f5e) với [CI #46044466133](https://github.com/robinson1712/SE347-TSON-social-media-real-time-system/actions/runs/46044466133) đạt cả hai job bắt buộc và PB-37 ghi 6/6 ca UI-2 live trên SHA này. Ghim SHA thực tế ở buổi review nếu nhóm chọn build khác.
- **Fanpage UI-1:** [PR #114](https://github.com/robinson1712/SE347-TSON-social-media-real-time-system/pull/114) đã merge tại `ab4afec` và nằm trong `main`. [PR #122](https://github.com/robinson1712/SE347-TSON-social-media-real-time-system/pull/122) được duyệt/merge tại `5899766`: ghi riêng 5/5 ca trên `21b34bb` và 2/2 ca hồi quy R1/R2 trên `ab4afec`, không gộp thành 7/7 trên một SHA. Năm ca dùng backend nghiệp vụ thật; Redis phụ trợ dùng stub RESP. CI cũ của PR #122 không khởi chạy do giới hạn GitHub Actions; các CI mới trên PR #129/#132 được ghi ở Phần 1.4 và 3.2.
- **Triển khai** chưa có receipt Azure trên `main` cho [#86](https://github.com/robinson1712/SE347-TSON-social-media-real-time-system/issues/86). [Publish backend release #46153949732](https://github.com/robinson1712/SE347-TSON-social-media-real-time-system/actions/runs/46153949732) ở trạng thái `skipped`. Agenda dùng môi trường native đã cấu hình của nhóm.

### Trạng thái 66 issue ngày 02/12/2026

| Giai đoạn | Phạm vi issue | Đã đóng | Đang mở |
| --- | --- | ---: | ---: |
| Sprint 0 | `#2`–`#11` | 10/10 | 0 |
| Sprint 1 | `#13`–`#21` | 9/9 | 0 |
| Sprint 2 | `#32`–`#50` | 19/19 | 0 |
| Sprint 3 P0 | `#71`–`#91` | 12/21 (57,1%, 73/118 SP) | 9 |
| Sprint 3 P1 | `#92`–`#98` | 4/7 (57,1%) | 3 |
| **Tổng** | **66 issue** | **54/66 (81,8%)** | **12** |

Trạng thái issue lấy từ GitHub. Các tỷ lệ trên là tiến độ backlog. Cột kết luận từng ca tại buổi review nằm ở Phần 2.

### Mốc CI trước khi hợp nhất nhắn tin

- **Kết quả CI/CD trực tiếp trên `origin/main` (`823656a`):** GitHub Actions [CI #45990164738](https://github.com/robinson1712/SE347-TSON-social-media-real-time-system/actions/runs/45990164738) đạt **`SUCCESS` 2/2 job bắt buộc**:
  - `Build and test (19 services plus common library)`: **1.066 Maven tests** trên 13 module có test + 3 module hạ tầng (`0` fail, `0` error, `12` skip an toàn cho các test yêu cầu MongoDB native không cài sẵn trên GitHub runner — `9` trong `chat-service` và `3` trong `notification-service`); trên PostgreSQL native: **`PlaceFilterPostgresTest` 6/6 PASS**, **`Pb30RatingAttributePrivacyAcceptancePostgresTest` 8/8 PASS**, `PlaceAttributePostgresTest` **9/9 PASS**, `PostMigrationPostgresTest` **11/11 PASS** không skip (tổng `post-service` **309/309 PASS**); `infra/azure/tests` **48/48 PASS**.
  - `Test and build native Next.js UI`: native runner **1/1 PASS**, ESLint **0 lỗi**, unit **108/108 PASS** (gồm bộ test `PB-26` trong [`place-search.test.mjs`](../frontend-web/tests/place-search.test.mjs)), `tsc --noEmit` **PASS**, Webpack build **PASS**, Chrome startup **8/8 PASS**, fixture browser integration **12/12 nhóm PASS**.
  - `Deploy Next.js production to Cloudflare Workers` và workflow `Publish backend release` (Run `#45990812809`): **`SKIPPED`** (chưa kích hoạt triển khai thật; thuộc phạm vi `#86 PB-42`).

### Quy ước đối chiếu

1. Dùng AC trên issue gốc và [bộ ca chấp nhận PB-62](sprint0/PB-62_AT_Test_Cases_SE347.docx) để ghi kỳ vọng và kết quả thực tế.
2. Ghi SHA và môi trường theo từng lần chạy. Bộ fixture `frontend-web/tests/run_connected.py` và unit test là bằng chứng hồi quy tự động.
3. Ghi người chứng kiến, thời điểm và link log, HTTP response, ảnh màn hình hoặc STOMP frame cho từng ca nhóm xác nhận. Làm sạch token và dữ liệu nhạy cảm trước khi lưu.
4. Chuyển lỗi hoặc góp ý cần xử lý vào Phần 3 kèm tiêu chí xác nhận, nguồn và mốc theo dõi.

---

## Phần 1 — Danh sách chức năng demo từ bản build/test thật (AC1)

### 1.1. Môi trường & lệnh khởi chạy bản build thật phục vụ demo

Dùng stack native Windows với Next.js nối Gateway thật, theo [hướng dẫn môi trường](../NO_DOCKER_SETUP.md) và [README](../README.md). Chạy từ checkout trên ổ D, dùng dữ liệu demo cách ly. Dùng cấu hình môi trường của nhóm và đọc cổng Gateway từ `GATEWAY_PORT`.

```powershell
# 1. Cài dependency frontend và build 14 JAR backend (Eureka, Config, Gateway + 11 service P0)
Push-Location frontend-web
npm ci
Pop-Location
.\infra\no-docker\scripts\Build.ps1

# 2. Kiểm tra môi trường & kết nối CSDL/Storage/Valkey thật trong .runtime/env.ps1
.\infra\no-docker\scripts\Doctor.ps1
.\infra\no-docker\scripts\Test-CloudConnections.ps1

# 3. Khởi động toàn bộ backend + Next.js (UI: http://localhost:3000, Gateway: http://localhost:8080, Swagger: http://localhost:8080/swagger-ui.html)
.\infra\no-docker\scripts\Start.ps1
.\infra\no-docker\scripts\Status.ps1
```

> **Lưu ý kiểm thử độc lập trên CSDL thật:** Khi cần tái lập các bộ kiểm thử nghiệm thu backend mà không dựng toàn bộ stack cloud, dùng PostgreSQL 16 (`RUN_NATIVE_POSTGRES_TESTS=true`, `POST_TEST_POSTGRES_URL`) và MongoDB 7 (`RUN_NATIVE_MONGO_TESTS=true`) theo hướng dẫn ở [`docs/PB-30-kiem-thu-nghiem-thu-cham-diem-thuoc-tinh-va-quyen-rieng-tu.md`](PB-30-kiem-thu-nghiem-thu-cham-diem-thuoc-tinh-va-quyen-rieng-tu.md) §5 và [`docs/PB-37-kiem-thu-fanpage-va-nhan-tin.md`](PB-37-kiem-thu-fanpage-va-nhan-tin.md) §4.

### 1.2. Nhóm A — Bằng chứng Sprint 3 tại mốc `9826c5c` (lịch sử)

| Mã PB / Issue & PR đã merge | Tên luồng & Phạm vi đã hợp nhất | Tiêu chí chấp nhận (AC) đại diện | Trạng thái trên `main` (`9826c5c`) | Cách chạy & kiểm chứng thật (Route / API / Lệnh test) |
| --- | --- | --- | --- | --- |
| **`PB-23`**<br>`#71` · PR `#100` (`a244c32`) | 12 thuộc tính, mỗi tác giả một câu trả lời hiệu lực (`post-service`, `api-gateway`, `PB-02_OpenAPI.json`) | Đủ 12 thuộc tính đúng 3 lĩnh vực; nhiều `REVIEW` cùng tác giả không đếm trùng; gỡ mềm `R2` fallback về `R1`; ngưỡng `>50%` phân loại Ưu/Nhược; không tự suy điểm `3`. | **Đã hợp nhất (`CLOSED`)**<br>*(Backend thật + PG 16 PASS)* | **API qua Gateway:** `GET /api/categories/{slug}/attributes`, `POST /api/posts` (kèm `attributeRatings`), `GET /api/places/{id}/attributes?expanded=false\|true`.<br>**Test thật:** `mvn -B -pl services/post-service -Dtest=PlaceAttributePostgresTest test` (`RUN_NATIVE_POSTGRES_TESTS=true`). |
| **`PB-24`**<br>`#72` · PR `#101` (`d360060`) | Giao diện hiển thị Ưu/Nhược điểm kèm số người phản hồi & mở rộng (`frontend-web`) | Hiển thị tối đa 5 Ưu + 2 Nhược mặc định kèm `(n phản hồi)` & điểm trung bình; bấm nút mở rộng gọi `expanded=true`; ẩn thuộc tính `≤50%`; chịu lỗi API giữ nguyên trang Place. | **Đã hợp nhất (`CLOSED`)**<br>*(UI thật nối `PB-23`)* | **UI thật:** mở `http://localhost:3000/places/{id}` nối trực tiếp `GET /api/places/{id}/attributes` trên backend thật.<br>**Hồi quy FE:** `cd frontend-web && npm run test:unit` (`place-attributes.test.mjs`), `python tests/run_connected.py` *(chỉ tính hồi quy UI, demo phải nối BE thật)*. |
| **`PB-26`**<br>`#73` · PR `#110` (`0ff5ceb` / `24f29c9`) | Bộ lọc Place theo danh mục, điểm, tiện ích, thuộc tính (`post-service`, `frontend-web`, `PB-02_OpenAPI.json`) | Bật đủ 4 bộ lọc P0 (`categoryId`, `minRating` đọc điểm tổng hợp `R` từ `place_rating_summary`, `amenityIds` đọc `place_declared_amenities` tự khai, `attributeIds` khớp Ưu điểm `>50%` thuộc danh mục Place trong `place_attribute_summary`) kết hợp **AND** với `q`; giữ bộ lọc trên URL & phân trang chuẩn xác; chỉ trả `400 Bad Request` khi tham số sai/trùng/ID không tồn tại/`>20` ID hoặc gửi tham số P1 giá/khu vực (`PB-67`). | **Đã hợp nhất (`CLOSED`)**<br>*(Full-stack BE PG 16 + UI `/places`)* | **UI thật:** mở `http://localhost:3000/places` nối trực tiếp `GET /api/places` trên backend thật (lọc `categoryId`/`minRating`/`amenityIds`/`attributeIds`, giữ URL khi đổi trang hoặc quay lại từ `/places/{id}`, nút **Xóa bộ lọc**).<br>**Test PG 16 thật:** `RUN_NATIVE_POSTGRES_TESTS=true mvn -B -pl services/post-service -Dtest=PlaceFilterPostgresTest test` (`6/6 PASS` trong `post-service` `309/309` trên CI `#45990164738`; [`PlaceFilterPostgresTest.java`](../services/post-service/src/test/java/com/socialapp/post/search/PlaceFilterPostgresTest.java)).<br>**Unit FE:** `cd frontend-web && npm run test:unit` ([`place-search.test.mjs`](../frontend-web/tests/place-search.test.mjs), `108/108 PASS`). |
| **`PB-30`** *(QA hoàn tất)*<br>`#74` · PR `#108` (`9af0bf5`) & PR `#113` (`823656a`) | Kiểm thử nghiệm thu chấm điểm, 12 thuộc tính, ma trận riêng tư 7 actor & hồi quy bộ lọc `PB-26` | AC1–AC5 đợt 1 (`9af0bf5`, `104/104` live HTTP + `5` suite JUnit) và hồi quy bộ lọc `PB-26` đợt 2 (`823656a`, `37/37` live HTTP + `4` ca `pb26Filter_...` trên PG 16.2) đều đã hợp nhất trọn vẹn (`141/141` live HTTP, `602/602` test, `Pb30RatingAttributePrivacyAcceptancePostgresTest` `8/8` PASS, `0` lỗi P0). | **Đã hợp nhất (`CLOSED`)**<br>*(Đủ 100% AC1–AC5 + `PB-26`, approved `@robinson1712`)* | Xem biên bản đầy đủ [`docs/PB-30-kiem-thu-nghiem-thu-cham-diem-thuoc-tinh-va-quyen-rieng-tu.md`](PB-30-kiem-thu-nghiem-thu-cham-diem-thuoc-tinh-va-quyen-rieng-tu.md) (§3.1–§3.5) và [`Pb30RatingAttributePrivacyAcceptancePostgresTest.java`](../services/post-service/src/test/java/com/socialapp/post/integration/Pb30RatingAttributePrivacyAcceptancePostgresTest.java).<br>**Tái lập PG 16:** `RUN_NATIVE_POSTGRES_TESTS=true mvn -B -pl common/common-lib,services/post-service,services/media-service,services/comment-service,services/reaction-service,services/feed-service,infra/api-gateway -am test`. |
| **`PB-66`** *(P1)*<br>`#97` · PR `#102` (`222cea1`) | Lưu bài viết: xác minh API Saved kiểm quyền hiện hành & giao diện `/saved` (`reaction-service`, `frontend-web`) | Lưu/bỏ lưu idempotent; danh sách `/saved` kiểm lại quyền đọc hiện hành theo lô (unfriend/Block/gỡ bài bị lọc sạch); lỗi hạ tầng trả `503` không trả rỗng giả. | **Đã hợp nhất (`CLOSED`)**<br>*(Full-stack BE + UI)* | **UI thật:** nút Lưu trên thẻ bài viết & trang `http://localhost:3000/saved`.<br>**API:** `PUT/POST/DELETE /api/saved`, `GET /api/saved/me`, `GET /api/saved`.<br>**Test:** `mvn -B -pl services/reaction-service -Dtest=SavedItemControllerTest,SavedItemServiceTest,ReactionTargetAccessServiceTest test` & `saved-posts.test.mjs`. |
| **`PB-59`**<br>`#90` · PR `#103` (`93f2491`) | Bảng theo dõi tiến độ, đường găng P0 & sổ đăng ký rủi ro Sprint 3 | Tách rõ `Hoàn thành` / `Chờ review` / `Chưa làm`; sổ Blocker 4 yếu tố; phân tích Critical Path & chính sách cổng P0 trước P1; số liệu khớp CI/GitHub. | **Đã hợp nhất (`CLOSED`)**<br>*(Tài liệu điều phối)* | Đối chiếu trực tiếp [`docs/PB-59-theo-doi-tien-do-va-rui-ro.md`](PB-59-theo-doi-tien-do-va-rui-ro.md) với `gh issue list --state all`, `gh pr list --state all` và `git log origin/main`. |
| **`PB-32`**<br>`#75` · PR `#107` (`7037e56`) | Fanpage phản hồi `REVIEW`, thông tin tự khai & phân quyền `OWNER`/`ADMIN`/`EDITOR` (`fanpage-service`, `post-service`, `api-gateway`) | Chỉ Official Fanpage đúng chi nhánh mới phản hồi `REVIEW` (1 phản hồi gắn `fanpageId`, ẩn `repliedBy`); cấm sửa/xóa `REVIEW` khách hàng & trường chuẩn Place (`403 CANONICAL_FIELD_REQUIRES_ADMIN_REVIEW`); khóa leo thang quyền `OWNER`. | **Đã hợp nhất (`CLOSED`)**<br>*(**Chỉ Backend API** — UI chờ `#76 PB-33`)* | **Demo qua Swagger/HTTP trên BE thật:** `PUT/DELETE /api/reviews/{id}/fanpage-reply` (`X-Fanpage-Id`), `GET/PUT /api/places/{id}/self-declared`, `GET /api/places/amenities`, `POST/DELETE /api/pages/{id}/admins`.<br>**Test PG 16:** `mvn -B -pl services/fanpage-service,services/post-service -Dtest=FanpageServiceTest,FanpagePlacePostgresTest,FanpagePlaceServiceTest,FanpageReplyProjectionTest test`. |
| **`PB-34`**<br>`#77` · PR `#104` (`5a3a2d5`) | Yêu cầu nhắn tin người lạ/Fanpage chờ chấp nhận & WebSocket STOMP (`chat-service`, `common-lib`) | Friend nhắn trực tiếp; người lạ/Official Fanpage buộc tạo `ChatRequest` `PENDING` → `accept`/`reject`; hội thoại Fanpage gắn `fanpageId` ẩn danh tính quản trị; Block & gỡ quyền quản trị chặn ngay REST + STOMP; từ chối JWT WS không hợp lệ (`401`). | **Đã hợp nhất (`CLOSED`)**<br>*(Backend API + STOMP. Giao diện nằm ở PB-35.)* | **Demo qua API/STOMP client trên BE + MongoDB thật:** `POST/GET /api/chat/requests`, `POST /api/chat/requests/{id}/accept\|reject`, STOMP `ws://localhost:8080/ws/websocket` (`Sec-WebSocket-Protocol: v12.stomp, auth.<jwt>`, `/app/chat.send`, `/user/queue/chat-requests`, `/user/queue/messages`, `/user/queue/errors`).<br>**Test:** `RUN_NATIVE_MONGO_TESTS=true mvn -B -pl services/chat-service test`. |
| **`PB-35`**<br>[#78](https://github.com/robinson1712/SE347-TSON-social-media-real-time-system/issues/78) · [PR #111](https://github.com/robinson1712/SE347-TSON-social-media-real-time-system/pull/111) (`691270b`) | Hộp yêu cầu và giao diện nhắn tin | AC1–AC4 gồm tách `PENDING`, khóa DM, Accept/Decline đồng bộ và giữ nháp khi Block. | **Đã hợp nhất, issue đóng**. PB-37 ghi `6/6` ca UI-2 live. | Mở `/messages` ở các profile Chrome độc lập. Kiểm tra hộp *Message requests*, hội thoại, trạng thái ô soạn và frame STOMP. [PB-37 §4.2](PB-37-kiem-thu-fanpage-va-nhan-tin.md) |
| **`PB-65`**<br>`#80` · PR `#105` (`04ec7c0`) | Thông báo cơ bản: danh sách, đã đọc, idempotent & kiểm soát quyền riêng tư (`notification-service`, `comment-service`, `user-service`, `frontend-web`) | Tạo thông báo idempotent theo khóa sự kiện; lọc đúng người nhận; không lộ nội dung bài/bình luận riêng tư (`FRIENDS`/Block/gỡ quyền); đánh dấu đọc đơn lẻ/tất cả và đếm chưa đọc chuẩn xác. | **Đã hợp nhất (`CLOSED`)**<br>*(BE + màn hình `/notifications`)* | **UI thật:** mở `http://localhost:3000/notifications`.<br>**API:** `GET /api/notifications/me`, `PUT /api/notifications/{id}/read`, `PUT /api/notifications/read-all`, `GET /api/notifications/unread-count`, `DELETE /api/notifications/{id}`.<br>**Test:** `RUN_NATIVE_MONGO_TESTS=true mvn -B -pl services/notification-service test`. |
| **`PB-36`**<br>`#79` · PR `#106` (`a6b3762`) | Xử lý báo cáo nguyên tử, khóa/mở khóa tài khoản thu hồi phiên & nhật ký quản trị (`moderation-service`, `auth-service`, `api-gateway`, `common-lib`) | Gửi/xử lý báo cáo nguyên tử chống xử lý lặp; khóa tài khoản (`ban`) chặn tức thì qua `RevokedAccountFilter` tại Gateway và ghi `AdminAuditLog` qua Kafka `admin-audit-events`; mở khóa (`unban`) khôi phục sạch. | **Đã hợp nhất (`CLOSED`)**<br>*(**Backend API + Gateway**, chưa có Dashboard quản trị P1 `#95`)* | **API (`ADMIN`):** `POST/GET /api/moderation/reports`, `PUT /api/moderation/reports/{id}/resolve`, `GET /api/moderation/audit-logs`, `PUT /api/auth/admin/accounts/{accountId}/ban\|unban`.<br>**Test:** `mvn -B -pl infra/api-gateway,services/auth-service,services/moderation-service -Dtest=RevokedAccountFilterTest,AccountAdminServiceTest,ModerationServiceTest,AdminAuditServiceTest test`. |
| **`PB-37`**<br>[#81](https://github.com/robinson1712/SE347-TSON-social-media-real-time-system/issues/81) · [PR #109](https://github.com/robinson1712/SE347-TSON-social-media-real-time-system/pull/109), [PR #115](https://github.com/robinson1712/SE347-TSON-social-media-real-time-system/pull/115) | Kiểm thử Backend Fanpage, STOMP và UI-2 | AC1–AC4 có `26/26` ca Backend/STOMP live ở `04ec7c0`. UI-2 có `6/6` ca trên build `691270b`. | **Đã hợp nhất bằng chứng Backend và UI-2**<br>Issue còn mở. Bằng chứng UI-1 trên ứng viên nằm ở Phần 1.4. | Xem [PB-37 §3–4](PB-37-kiem-thu-fanpage-va-nhan-tin.md). Chạy UI-2 theo ca `UI2-1`–`UI2-6` ở §4.2. |

### 1.3. Nhóm B — Luồng nền tảng Sprint 1–2 đã hợp nhất trên `origin/main` (làm bối cảnh demo đầu-cuối)

Toàn bộ `38/38` issue Sprint 0–2 đã đóng và cung cấp các luồng nền tảng để chạy thông suốt kịch bản demo Sprint 3:

| Cụm luồng nền tảng | Mã PB / Issue & PR nguồn trên `main` | Tiêu chí chấp nhận đại diện | Trạng thái trên `main` | Cách chạy & kiểm chứng thật |
| --- | --- | --- | --- | --- |
| **Xác thực, đăng ký SĐT/Email, giữ phiên & OTP** | `PB-09` (`#14`, PR `#22`), `PB-10` (`#15`, PR `#28`), `PB-51` (`#21`, PR `#26`) | Đăng nhập/reload giữ phiên; đăng ký kiểm trùng email & SĐT hoạt động; quên/đổi mật khẩu OTP 10 phút, tối đa 5 lần sai; kiểm trạng thái tài khoản khi cấp/refresh token. | **Đã hợp nhất (`CLOSED`)** | UI `/login`, `/settings`; tài liệu [`docs/PB-10-nghiem-thu.md`](PB-10-nghiem-thu.md); `mvn -B -pl services/auth-service test` (`126/126` PASS trên CI `#45990164738`). |
| **Danh mục, Tìm Place, Đề xuất Google Maps, Duyệt & Đăng SHARE/REVIEW** | `PB-03` (`#13`), `PB-11` (`#16`), `PB-12` (`#17`), `PB-13` (`#18`), `PB-14` (`#32`), `PB-15` (`#33`), `PB-16` (`#19`), `PB-17` (`#34`), `PB-19` (`#35`), `PB-20` (`#36`), `PB-25` (`#39`), `PB-50` (`#44`) | Tìm Place không dấu; đề xuất kèm ảnh + ghim Google Maps; bài gắn đề xuất ở trạng thái chờ `PENDING_PLACE`; Admin duyệt/từ chối idempotent; Place đóng (`PLACE_CLOSED`) khóa ghi; trang `/places/[id]` mở chỉ đường. | **Đã hợp nhất (`CLOSED`)** | UI `/places`, `/places/{id}`, `/place-proposals/new`; biên bản [`docs/PB-19-kiem-thu-tich-hop-luong-dia-diem-bai-viet.md`](PB-19-kiem-thu-tich-hop-luong-dia-diem-bai-viet.md) & [`docs/PB-20-ra-soat-hop-nhat-luong-place-proposal-post.md`](PB-20-ra-soat-hop-nhat-luong-place-proposal-post.md); `mvn -B -pl services/post-service test` (`RUN_NATIVE_POSTGRES_TESTS=true`). |
| **Chấm điểm REVIEW, Cooldown/2 lượt sửa, Ẩn danh Bạn bè & Bảo vệ Media** | `PB-18` (`#20`, PR `#27`), `PB-21` (`#37`, PR `#63`), `PB-22` (`#38`, PR `#70`), `PB-27` (`#40`, PR `#99`), `PB-52` (`#45`, PR `#99`), `PB-53` (`#46`, PR `#70`) | `P = 50% A + 50% C`, `w = 1 + log₂(1 + n)`, không làm tròn trung gian; cooldown 30 ngày & tối đa 2 lượt sửa; `REVIEW FRIENDS` ẩn danh chỉ đọc cho người ngoài; media bài `FRIENDS` kiểm quyền trực tiếp (`404` nếu trái quyền, `private, no-store`). | **Đã hợp nhất (`CLOSED`)** | UI `/places/{id}`, `/post/{id}`; tài liệu [`docs/PB-18-nghiem-thu.md`](PB-18-nghiem-thu.md) & [`docs/PB-30-kiem-thu-nghiem-thu-cham-diem-thuoc-tinh-va-quyen-rieng-tu.md`](PB-30-kiem-thu-nghiem-thu-cham-diem-thuoc-tinh-va-quyen-rieng-tu.md); `media-service` (`61/61`) + `post-service` (`309/309`) PASS trên CI `#45990164738`. |
| **Quan hệ, Block xuyên module, Hồ sơ, Feed, Bình luận, Reaction, Xác minh Fanpage, Rate limit** | `PB-28` (`#41`), `PB-29` (`#42`), `PB-31` (`#43`), `PB-54` (`#47`), `PB-55` (`#48`), `PB-63` (`#49`), `PB-64` (`#50`) | Ma trận Friend/Follow/Block nhất quán 6 service; hồ sơ ẩn trường nhạy cảm với người ngoài; Feed phân trang cursor; xác minh Fanpage 1:1 theo chi nhánh; Gateway che dữ liệu nhạy cảm và khóa `/actuator/upstreams` cho `ADMIN`. | **Đã hợp nhất (`CLOSED`)** | UI `/profile`, `/friends`, `/fanpage-verifications`, `/post/{id}`; `api-gateway` (`80/80`), `user-service` (`131/131`), `comment-service` (`47/47`), `feed-service` (`36/36`), `fanpage-service` (`55/55`) PASS. |

### 1.4. Trạng thái issue, PR và việc còn lại tại mốc 02/12/2026

| Hạng mục | Bằng chứng hiện có | Phần còn lại |
| --- | --- | --- |
| [#76](https://github.com/robinson1712/SE347-TSON-social-media-real-time-system/issues/76) PB-33 và [#81](https://github.com/robinson1712/SE347-TSON-social-media-real-time-system/issues/81) PB-37 UI-1 | PR #114 đã merge tại `ab4afec`. PR #122 được reviewer duyệt và merge tại `5899766`, ghi 5/5 ca trên `21b34bb` và 2/2 hồi quy R1/R2 trên `ab4afec`; hai lượt giữ riêng SHA. Backend nghiệp vụ thật, Redis phụ trợ giả lập. | PR #81 đã có báo cáo được duyệt/merge; #76 vẫn mở để nhóm xác nhận luồng tích hợp theo AC sau khi merge và theo dõi các phần còn lại của PB-33. Không tính các ca khác SHA như một lượt 7/7. |
| [#82](https://github.com/robinson1712/SE347-TSON-social-media-real-time-system/issues/82) PB-38 và [#83](https://github.com/robinson1712/SE347-TSON-social-media-real-time-system/issues/83) PB-40 | PR #116 và #117 đã merge; hai issue đã đóng. PR #132 bổ sung 9/9 test privacy mục tiêu trên `main` `2645fc7`, CI hai job đạt; đây là kiểm tra service/MockMvc, không phải end-to-end. | Không còn việc sửa theo các phản hồi được nêu ở PR #116/#117. Giữ phạm vi 9/9 theo đúng lớp kiểm tra và SHA của PR #132. |
| [#84](https://github.com/robinson1712/SE347-TSON-social-media-real-time-system/issues/84) PB-41, [#85](https://github.com/robinson1712/SE347-TSON-social-media-real-time-system/issues/85) PB-39, [#86](https://github.com/robinson1712/SE347-TSON-social-media-real-time-system/issues/86) PB-42 | PR #129 (`26340c4`) đã nhập `main` `2645fc7` vào nhánh PR, đạt CI frontend/backend, 141 unit và 14/14 nhóm browser fixture; đang chờ review. PR #130 đã merge báo cáo PB-39 (40 Pass/1 Fail/16 Blocked trên baseline); PR #132 ghi 9/9 test privacy mục tiêu trên `2645fc7`, đang chờ review. #86 vẫn mở; chưa có receipt Azure. | Chờ review chéo cho #84/#85. PB-39 vẫn ghi rõ các ca Blocked/Fail và chưa kết luận phát hành đạt. Azure chỉ được cập nhật khi có receipt thật. |
| [#87](https://github.com/robinson1712/SE347-TSON-social-media-real-time-system/issues/87) PB-43, [#88](https://github.com/robinson1712/SE347-TSON-social-media-real-time-system/issues/88) PB-44, [#89](https://github.com/robinson1712/SE347-TSON-social-media-real-time-system/issues/89) PB-45 | PR #120 (kịch bản demo/script), #131 (bộ tài liệu) và #121 (ghi chú phát hành) đã merge. | #87 còn buổi diễn tập trên máy khác; #88 có bundle đã duyệt nhưng tiếp tục giữ trạng thái issue theo tracker; #89 chưa có release/tag `v1.0` trong GitHub. |
| [#91](https://github.com/robinson1712/SE347-TSON-social-media-real-time-system/issues/91) PB-60 | PR #123 đã được duyệt và merge, có agenda 25 phút cùng các trạng thái chờ thực thi. Snapshot backlog và phản hồi PR123 được cập nhật trong nhánh follow-up này. | Nhóm vẫn cần chạy buổi review có người chứng kiến, ghi SHA/môi trường/kết quả thật, rồi hoàn tất AC2/AC4. Chưa có bản ghi buổi họp. |
| P1 `#92`–`#94` và `#95`–`#98` | PR #118 (`#96`), #119 (`#95`), #121 (`#89`) và #124 (`#98`) đã merge; #97 đã đóng trước đó. Hiện #92–#94 còn mở; #95–#98 đã đóng. | Ba issue P1 còn mở (#92–#94); ghi quyết định ưu tiên/mốc xử lý tại buổi review. Không còn sáu issue P1 như snapshot cũ. |

### 1.5. Agenda Sprint Review nội bộ (25 phút dự kiến)

Chuẩn bị trước buổi review một Place demo có REVIEW và dữ liệu lọc hợp lệ, hai profile Chrome trở lên, tài khoản đã đăng ký cho người nhận và hai người gửi chưa kết bạn, một Official Fanpage đúng Place, một Fanpage khác Place và REVIEW thử có quyền `FRIENDS`. Dùng tài khoản và ID mới của môi trường demo. Lấy dữ liệu Place/Proposal từ [PB-19 §3](PB-19-kiem-thu-tich-hop-luong-dia-diem-bai-viet.md) và kịch bản tạo actor nhắn tin từ [PB-37 §4.1](PB-37-kiem-thu-fanpage-va-nhan-tin.md).

| Thời lượng | Điều phối dự kiến | Thao tác và thứ cần ghi lại |
| --- | --- | --- |
| 3 phút | `@Jandz01` | Ghi SHA, môi trường, `Status.ps1` và thời gian. Mở `/login` và đăng nhập qua Gateway thật. |
| 6 phút | `@lildiem1105` | Mở `/places`, bật danh mục và ngưỡng điểm, kiểm tra URL sau khi mở Place rồi quay lại. Mở `/places/{id}`, đối chiếu kết quả điểm và thuộc tính, bấm mở rộng và lưu response `expanded=true`. Đối chiếu #71–#74 với [ca PB-30](PB-30-kiem-thu-nghiem-thu-cham-diem-thuoc-tinh-va-quyen-rieng-tu.md). |
| 8 phút | `@robinson1712` | Mở `/messages` ở cửa sổ người nhận. Người gửi lạ C tạo yêu cầu, người nhận kiểm tra mục `PENDING` rồi Decline. Người gửi lạ D tạo yêu cầu mới, người nhận Accept, hai bên gửi tin, tải lại một cửa sổ để kiểm tra reconnect. Làm ca Block nếu còn thời gian. Lưu trạng thái inbox và frame STOMP theo #78 AC1–AC4 và #81 AC3–AC4. |
| 4 phút | `@lildiem1105` | Chạy qua Gateway `GET /api/places/{id}/posts` với Bearer JWT và `X-Fanpage-Id` cho Fanpage đúng và sai Place. Ghi `FULL` hoặc `ANONYMOUS_READ_ONLY` theo actor. Đối chiếu thao tác `PUT /api/reviews/{id}/fanpage-reply` với [PB-37 §3.1–3.2](PB-37-kiem-thu-fanpage-va-nhan-tin.md), phạm vi #75/#81 AC1–AC2. |
| 4 phút | Cả nhóm | Ghi kết luận theo từng ca ở Phần 2, người chứng kiến, link bằng chứng và các việc cần theo dõi. Dùng Phần 4.1 để chốt mốc tiếp theo. |

Nếu một phụ thuộc lỗi, ghi `Bị chặn` cùng bước dừng và log đã lọc. Có thể mở biên bản thực thi trước để minh họa phần đã có bằng chứng. Giữ lần chạy mới ở trạng thái bị chặn cho đến khi nhóm có kết quả thực thi.

---

## Phần 2 — Đối chiếu kết quả từng AC (AC2)

Bảng dưới ghi kết quả đã có theo phiên bản và mục cần xác minh tại buổi review. Người ở cột chứng kiến là phân công dự kiến. Chưa có bản ghi thời gian, người chứng kiến hoặc kết luận của phiên review ba thành viên.

- `Chờ thực thi` áp dụng cho ca có kế hoạch chạy và chưa có kết quả tại buổi review.
- `Đạt` hoặc `Chưa đạt` chỉ điền khi ca đã chạy trên build ghi nhận, có người khác chứng kiến và có bằng chứng để đối chiếu AC.
- `Bị chặn` ghi điều kiện còn thiếu, bước dừng và việc cần làm tiếp theo.

### 2.1. Bằng chứng đã thực thi và đối chiếu tại buổi review

| Mã PB / Issue | Người phụ trách | Chứng kiến dự kiến | Kịch bản / AC đối chiếu | Kết quả có bằng chứng theo phiên bản | Kết luận tại buổi review | Việc xác nhận tiếp theo |
| --- | --- | --- | --- | --- | --- | --- |
| **`PB-23`** (`#71`) | `@Jandz01` | `@robinson1712` | AC1–AC4: 12 thuộc tính đúng 3 danh mục; 1 câu trả lời hiệu lực/tác giả; gỡ mềm `R2` fallback `R1`; ngưỡng `>50%`, không tự suy điểm `3`. | PR `#100` (`a244c32`, approved `@robinson1712`); `PlaceAttributePostgresTest` (`9/9`) PASS; kiểm chứng live ở [`docs/PB-30`](PB-30-kiem-thu-nghiem-thu-cham-diem-thuoc-tinh-va-quyen-rieng-tu.md) §3.3 (`16/16` ca). | **Chờ thực thi** | `[Điền kết quả đối chiếu & link/trích response thật khi họp]` |
| **`PB-24`** (`#72`) | `@Jandz01` | `@lildiem1105` | AC1–AC4: Trang `/places/{id}` hiện mặc định tối đa 5 Ưu + 2 Nhược kèm `n phản hồi`, bấm mở rộng nạp `expanded=true`, ẩn `≤50%`, giữ ổn định khi API lỗi. | PR `#101` (`d360060`, approved `@robinson1712`); `place-attributes.test.mjs` & `test_connected_place_attributes.py` PASS trên CI `#45990164738`. | **Chờ thực thi** | `[Cần chạy trên trình duyệt nối BE thật, không dùng fixture]` |
| **`PB-26`** (`#73`) | `@lildiem1105` | `@Jandz01` | AC1–AC8: Lọc Place kết hợp **AND** theo `categoryId`, `minRating` (điểm tổng hợp `R`), `amenityIds` (tự khai), `attributeIds` (Ưu `>50%` đúng danh mục), giữ lọc trên URL/phân trang, không bật giá/khu vực (`PB-67`), chỉ trả `400` cho tham số sai/trùng/không tồn tại hoặc P1 giá/khu vực. | PR `#110` (`0ff5ceb` / `24f29c9`, `@Jandz01` review xác nhận đạt & merge, `#73` `CLOSED`); [`PlaceFilterPostgresTest.java`](../services/post-service/src/test/java/com/socialapp/post/search/PlaceFilterPostgresTest.java) `6/6` PASS trên PG 16 (`post-service` `309/309`) & [`place-search.test.mjs`](../frontend-web/tests/place-search.test.mjs) (`108/108` FE unit) PASS trên CI `#45990164738`; hồi quy mở rộng `37/37` live HTTP đã hợp nhất tại [`docs/PB-30`](PB-30-kiem-thu-nghiem-thu-cham-diem-thuoc-tinh-va-quyen-rieng-tu.md) §3.5 (`823656a`). | **Chờ thực thi** | `[Demo bộ lọc trên /places nối BE thật, kiểm tra giữ URL khi đổi trang/quay lại và 400 với tham số P1 giá/khu vực]` |
| **`PB-30`** (`#74`) | `@Jandz01` | `@robinson1712` | AC1–AC5: Công thức `P/C/w/R` không làm tròn trung gian; fallback `R1`; 12 thuộc tính; ma trận quyền 7 actor + Block + Place đóng + hồi quy bộ lọc `PB-26`. | PR `#108` (`9af0bf5`, `Refs #74`) & PR `#113` (`823656a`, `Closes #74`, approved `@robinson1712`, `#74` `CLOSED`); [`docs/PB-30`](PB-30-kiem-thu-nghiem-thu-cham-diem-thuoc-tinh-va-quyen-rieng-tu.md) (`141/141` live HTTP: `104` đợt 1 + `37` đợt 2 `PB-26`); [`Pb30RatingAttributePrivacyAcceptancePostgresTest.java`](../services/post-service/src/test/java/com/socialapp/post/integration/Pb30RatingAttributePrivacyAcceptancePostgresTest.java) `8/8` PASS trên CI `#45990164738` (`602/602` test PG 16.2, `0` lỗi P0). | **Chờ thực thi** | `[Đối chiếu biên bản docs/PB-30 & tái lập chọn lọc trên bản build thật tại buổi Review]` |
| **`PB-32`** (`#75`) | `@lildiem1105` | `@robinson1712` | AC1–AC4: Official Fanpage đúng Place phản hồi `REVIEW` (ẩn `repliedBy`), cập nhật thông tin tự khai, cấm ghi đè trường chuẩn Place & cấm leo thang quyền `OWNER`. | PR `#107` (`7037e56`); `FanpagePlacePostgresTest` + `FanpageServiceTest` PASS; kiểm chứng live tại [`docs/PB-37`](PB-37-kiem-thu-fanpage-va-nhan-tin.md) (`AC1`, `AC2`). | **Chờ thực thi** | `[Demo API thật theo mục 1.5 và lưu HTTP response theo actor]` |
| **`PB-33`** (`#76`) | `@lildiem1105` | `@Jandz01` | AC1–AC5 gồm trạng thái xác minh, dữ liệu tự khai, phản hồi REVIEW, quyền truy cập và giữ nháp khi lưu lỗi. | [PR #122](https://github.com/robinson1712/SE347-TSON-social-media-real-time-system/pull/122) ghi UI-1 `5/5` và unit `8/8` trên `21b34bb` ([PR #114](https://github.com/robinson1712/SE347-TSON-social-media-real-time-system/pull/114)). Backend nghiệp vụ thật, Redis phụ trợ giả lập. | **Bị chặn trên build tích hợp** | Review bằng chứng ứng viên ở PR #122. Theo dõi hai phản hồi AC2/AC5 ở Phần 3.2 và đối chiếu build tích hợp khi có. |
| **`PB-34`** (`#77`) | `@robinson1712` | `@Jandz01` | AC1–AC4: Friend nhắn trực tiếp; người lạ/Fanpage buộc `ChatRequest` `PENDING` → `accept`/`reject`; hội thoại gắn `fanpageId`; Block & JWT WS hết hạn/giả mạo bị chặn. | PR `#104` (`5a3a2d5`); `chat-service` `70/70` trên Mongo 7 live; kiểm chứng live STOMP tại [`docs/PB-37`](PB-37-kiem-thu-fanpage-va-nhan-tin.md) (`AC3`, `AC4`). | **Chờ thực thi** | `[Demo API + STOMP live theo PB-37, giao diện ở PB-35]` |
| **`PB-35`** (`#78`) | `@robinson1712` | `@Jandz01` | AC1–AC4 gồm inbox `PENDING`, khóa DM trước Accept, Accept/Decline và xử lý gửi bị từ chối. | `6/6` UI-2 live trên `691270b`, Chrome/Next.js/Gateway + Backend + STOMP thật. Minh chứng đã hợp nhất ở [PR #115](https://github.com/robinson1712/SE347-TSON-social-media-real-time-system/pull/115) và [PB-37](PB-37-kiem-thu-fanpage-va-nhan-tin.md) §4. | **Chờ thực thi** | So lại luồng người lạ gửi yêu cầu, Accept/Decline và từ chối khi Block. |
| **`PB-36`** (`#79`) | `@lildiem1105` | `@robinson1712` | AC1–AC4: Gửi/xử lý báo cáo nguyên tử; khóa/mở khóa tài khoản thu hồi truy cập tại Gateway; ghi `AdminAuditLog`. | PR `#106` (`a6b3762`), CI Run `#45990164738` PASS (`moderation-service` `25/25`, `auth-service` `126/126`, `api-gateway` `80/80`). | **Chờ thực thi** | `[Chạy live ban/unban + resolve report + đọc audit-logs qua Gateway]` |
| **`PB-65`** (`#80`) | `@robinson1712` | `@lildiem1105` | AC1–AC4: Danh sách thông báo `/notifications`, đánh dấu đọc/đọc tất cả, idempotent, không lộ nội dung bài/bình luận riêng tư. | PR `#105` (`04ec7c0`), CI Run `#45990164738` PASS (`notification-service` `57` tests — `54` PASS + `3` Mongo native skip trên CI, chạy đủ khi có MongoDB). | **Chờ thực thi** | `[Demo trên /notifications + kiểm tra kịch bản không lộ nội dung FRIENDS/Block]` |
| **`PB-37`** (`#81`) | `@Jandz01` | `@lildiem1105` | AC1–AC4 theo actor và AC5 về bằng chứng live, unit và fixture. | Backend/STOMP `26/26` ở `04ec7c0` (AC1 `9/9`, AC2 `6/6`, AC3 `6/6`, AC4 `5/5`) và UI-2 `6/6` ở `691270b` trong [PB-37](PB-37-kiem-thu-fanpage-va-nhan-tin.md). UI-1 `5/5` ở bản ứng viên `21b34bb` trong [PR #122](https://github.com/robinson1712/SE347-TSON-social-media-real-time-system/pull/122). | **Chờ thực thi** (Backend/STOMP và UI-2). **Bị chặn** (UI-1 trên build tích hợp). | So ca theo actor, lưu HTTP/STOMP và ghi lại UI-1 theo SHA tích hợp khi có. |
| **`PB-38`** (`#82`) | `@robinson1712` | `@Jandz01` | Rà soát JWT, quyền và riêng tư theo AC của issue. | [PR #116](https://github.com/robinson1712/SE347-TSON-social-media-real-time-system/pull/116) đang mở. | **Chờ thực thi** | Đối chiếu báo cáo và ghi kết quả theo build. |
| **`PB-40`** (`#83`) | `@robinson1712` | `@lildiem1105` | Xử lý lỗi P0 về riêng tư và toàn vẹn dữ liệu. | [PR #117](https://github.com/robinson1712/SE347-TSON-social-media-real-time-system/pull/117) đang mở, có phản hồi về tổng bài tại Place ở Phần 3.2. | **Chờ thực thi** | Xác nhận bản sửa và tiêu chí hiển thị theo quyền ở AC2. |
| **`PB-41`** (`#84`) | `@Jandz01` | `@lildiem1105` | Sửa lỗi giao diện & trải nghiệm Frontend phát hiện từ kiểm thử tích hợp. | Chưa có kết quả xác nhận trên bản tích hợp. | **Chờ thực thi** | Theo dõi phát hiện giao diện ở #76, #81 và Phần 3.2. |
| **`PB-39`** (`#85`) | `@Jandz01` | `@robinson1712` | Kiểm thử hồi quy tích hợp toàn hệ thống (không còn lỗi P0). | Chưa có biên bản hồi quy trên bản tích hợp ở mốc đối chiếu. | **Chờ thực thi** | Ghi kết quả theo phạm vi #85. Dùng kết quả PB-30 và PB-37 làm căn cứ đối chiếu. |
| **`PB-42`** (`#86`) | `@robinson1712` | `@Jandz01` | Triển khai phiên bản sản phẩm lên Microsoft Azure (+ frontend production) kèm receipt `PASS` mọi service `UP`. | Script `infra/azure/tests` đạt `48/48` ở CI #45990164738. Chưa có receipt Azure trên `main`. | **Chờ thực thi** | Ghi URL, SHA và receipt của bản triển khai khi có. |
| **`PB-43`** (`#87`) | `@robinson1712` | `@Jandz01` | AC1–AC4 gồm kịch bản, phạm vi, phương án dịch vụ ngoài và diễn tập. | [PR #120](https://github.com/robinson1712/SE347-TSON-social-media-real-time-system/pull/120) có bản nháp chạy seed trên Gateway giả lập và phản hồi về sai khác giữa kịch bản với build thật. | **Chờ thực thi** | Xử lý phản hồi ở Phần 3.2 và ghi diễn tập PB-43 trên build thật. Buổi review PB-60 có agenda native ở Phần 1.5. |
| **`PB-44`** (`#88`) | `@Jandz01` | `@robinson1712` | Hoàn thiện đặc tả SRS/OpenAPI/Ma trận truy vết & tổng hợp kết quả kiểm thử cuối. | Chưa có bản tổng hợp chốt ở mốc đối chiếu. | **Chờ thực thi** | Đối chiếu đặc tả và link kết quả theo SHA khi có báo cáo #88. |
| **`PB-45`** (`#89`) | `@robinson1712` | `@Jandz01` | Tag `v1.0` và ghi chú phát hành. | [PR #121](https://github.com/robinson1712/SE347-TSON-social-media-real-time-system/pull/121) đang mở. | **Chờ thực thi** | Xem kết quả tích hợp, triển khai và tài liệu ở #85, #86, #88 khi công việc tương ứng hoàn tất. |
| **`PB-59`** (`#90`) | `@Jandz01` | `@lildiem1105` | AC1–AC4: Bảng tiến độ trung thực, sổ Blocker 4 yếu tố, đường găng P0 & bảo vệ phạm vi. | PR `#103` (`93f2491`, approved `@robinson1712`); [`docs/PB-59`](PB-59-theo-doi-tien-do-va-rui-ro.md). | **Chờ thực thi** | `[Đối chiếu số liệu cập nhật cuối Sprint 3 trước khi chốt PB-60]` |
| **`PB-60`** (`#91`) | `@Jandz01` | `@lildiem1105` | AC1–AC4 gồm agenda, kết quả chứng kiến, phản hồi và biên bản chốt. | [PR #112](https://github.com/robinson1712/SE347-TSON-social-media-real-time-system/pull/112) đã hợp nhất khung. Bản cập nhật ghi SHA, kết quả trước buổi review, agenda và danh mục phản hồi. | **Chờ thực thi** (AC2 và chốt AC4). | Lưu kết quả thực của nhóm theo mẫu Phần 2.2 và xác nhận Phần 4.1. |
| **`PB-66`** (`#97`, P1) | `@Jandz01` | `@robinson1712` | AC1–AC5: Lưu/bỏ lưu bài viết idempotent, kiểm quyền đọc hiện hành ở `/saved`, lỗi hạ tầng trả `503`. | PR `#102` (`222cea1`); `reaction-service` `52/52`, `saved-posts.test.mjs`, `test_connected_saved_posts.py` PASS trên CI `#45990164738`. | **Chờ thực thi** | `[Demo thực tế nút Lưu + trang /saved + kịch bản mất quyền đọc trên BE thật]` |
| **Hồi quy Sprint 2 trọng yếu:** `PB-27` (`#40`) & `PB-52` (`#45`) | `@robinson1712` | `@Jandz01` | `REVIEW FRIENDS` ẩn danh chỉ đọc cho người ngoài; URL ảnh/video bài `FRIENDS` kiểm quyền trực tiếp (`404` khi Guest/Unfriend/Block). | PR `#99` (`043a278`); đã đối soát kỹ trên backend thật trong [`docs/PB-30`](PB-30-kiem-thu-nghiem-thu-cham-diem-thuoc-tinh-va-quyen-rieng-tu.md) §3.4 (`66/66` ca AC4). | **Chờ thực thi** | `[Xác nhận chéo bổ sung trong buổi Review & cổng #82 PB-38 vì PR #99 merge trước khi có approval GitHub]` |

### 2.2. Bản ghi thực thi dùng tại buổi review

Mỗi ca chạy dùng một dòng với **mã PB/AC và actor · SHA/môi trường · giờ chạy · kỳ vọng · kết quả quan sát · người chứng kiến · link bằng chứng · kết luận**. Có thể ghi trực tiếp tại PR cập nhật PB-60 nếu kèm bằng chứng của lần chạy. Khi xác nhận, ghi rõ SHA đã chạy và ca đã trực tiếp chứng kiến.

---

## Phần 3 — Phản hồi và việc theo dõi (AC3)

### 3.1. Cách ghi nhận

Mỗi mục ghi nguồn, tác động, điều kiện xác nhận và issue theo dõi. Nếu đề xuất mở rộng AC, ghi phần mở rộng và quyết định của nhóm trong biên bản. Ghi riêng các góp ý tối ưu.

### 3.2. Các mục đã ghi nhận trước buổi review

Các trạng thái dưới đây được cập nhật theo tracker đến 02/12/2026. Kết quả kiểm thử lịch sử tiếp tục gắn với SHA và môi trường đã chạy; bảng không chứng nhận buổi review đã diễn ra.

| Mã phản hồi | Hạng mục liên quan | Mô tả vấn đề / yêu cầu | Mức tác động | Có thay đổi phạm vi không? (khác biệt so với AC gốc) | Điều kiện nghiệm thu bổ sung (AC bổ sung) | Quyết định xử lý & Issue/PR | Người phụ trách | Trạng thái |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| **`FB-PRE-01`** | `#74 PB-30` & `#73 PB-26` | Trước khi hợp nhất `PB-26`, phần hồi quy bộ lọc đa tiêu chí của `#74 PB-30` chưa thể chạy trên `main`. Sau khi PR `#110` (`#73 PB-26`) merge tại `0ff5ceb`, nhóm đã hoàn tất bổ sung hồi quy `PB-26` (`37/37` live HTTP + `4` ca `pb26Filter_...` trên PG 16.2) trong PR `#113` và `@robinson1712` đã duyệt & merge tại `823656a` (`0` lỗi P0). | **Cao (P0)** | **Không** — nằm đúng trong luồng kiểm thử Sprint 3 đã chốt. | Đã hoàn tất 100%: PR `#110` (`0ff5ceb`) đóng `#73`; PR `#113` (`823656a`, approved `@robinson1712`) nâng biên bản [`docs/PB-30`](PB-30-kiem-thu-nghiem-thu-cham-diem-thuoc-tinh-va-quyen-rieng-tu.md) lên `141/141` live HTTP & `602/602` test (`Pb30RatingAttributePrivacyAcceptancePostgresTest` `8/8` PASS trên CI `#45990164738`) và đóng `#74`. | Đã đóng cả `#73 PB-26` (`0ff5ceb`) và `#74 PB-30` (`823656a`); tiếp tục giữ vào bộ hồi quy tổng `#85 PB-39`. | `@lildiem1105` (`#73`), `@Jandz01` (`#74`), `@robinson1712` (review `#113`) | **Đã hoàn tất & Đóng** (`0ff5ceb` & `823656a`) |
| **`FB-PRE-02`** | `#81 PB-37`, `#76 PB-33`, `#78 PB-35` | PR #115 ghi UI-2 `6/6` trên `691270b`. PR #122 đã được duyệt/merge: UI-1 `5/5` trên `21b34bb`, sau đó R1/R2 `2/2` trên `ab4afec`; hai SHA được ghi riêng. PR #114 đã merge tại `ab4afec`. | P0 nghiệm thu tích hợp | Không | Giữ kết quả theo từng SHA; khi review nhóm, chạy luồng trên build đã chốt và lưu bằng chứng cùng người chứng kiến. | Báo cáo PB-37 ở PR #122; issue #81 hiện đã có review chéo và PR merge. | `@lildiem1105` (#76), `@Jandz01` (#81) | Các ca đã có bằng chứng theo phiên bản; xác nhận demo tích hợp vẫn chờ buổi review. |
| **`FB-PRE-03`** | `#82 PB-38` | PR #116 đã merge và #82 đã đóng. PB-30 ghi phạm vi quyền ảnh; PR #117 xử lý các lỗi privacy PB-40 liên quan. | P0 rà soát quyền | Có nếu mở thêm quyền ảnh cho Fanpage. | Không mở rộng quyền ảnh nếu nhóm chưa duyệt; ghi quyết định nếu có đề xuất thay đổi. | Kết quả PB-38 ở PR #116; lỗi phát hiện theo dõi ở PB-40/PR #117. | `@robinson1712` | Rà soát đã có PR; chưa có quyết định mở thêm quyền ảnh. |
| **`FB-PRE-04`** | `#76 PB-33` & `api-gateway` | `GatewayConfig.corsWebFilter` chưa liệt kê header `X-Fanpage-Id` trong danh sách `allowedHeaders` ([`docs/PB-37`](PB-37-kiem-thu-fanpage-va-nhan-tin.md) §5 mục 2). Không ảnh hưởng nếu UI Next.js gọi qua same-origin proxy hoặc dùng query param `actingFanpageId`. | **Thấp (Tương thích UI)** | **Không** — chi tiết kỹ thuật tích hợp khi làm `#76 PB-33`. | Nếu `#76 PB-33` gọi cross-origin trực tiếp kèm header `X-Fanpage-Id`, bổ sung `X-Fanpage-Id` vào `GatewayConfig` kèm test CORS; nếu đi qua Next.js proxy/query param thì xác nhận hoạt động sạch ở `UI-1`. | Kiểm tra trực tiếp khi triển khai `#76 PB-33` (hoặc cập nhật nhỏ ở `#83 PB-40` nếu cần). | `@lildiem1105` (`#76`), `@robinson1712` (Gateway) | **Theo dõi khi làm `#76`** |
| **`FB-PRE-05`** | `#77 PB-34` & `#81 PB-37` | Tối ưu idempotency theo `clientMessageId` phía server khi client chủ động phát lại cùng 1 frame STOMP `/app/chat.send` trong tình huống rớt mạng giữa chừng ([`docs/PB-37`](PB-37-kiem-thu-fanpage-va-nhan-tin.md) §5 mục 1). | **Thấp (Tối ưu / Ngoài P0)** | **Có (mở rộng sau AC gốc)** — AC gốc `#77`/`#81` yêu cầu reconnect không nhận lặp tin nhắn và đã PASS ở `AC3-2` + `Pb37ChatStompLiveAcceptanceTest`; unique index `(conversationId, senderId, clientMessageId)` là cải tiến production ngoài phạm vi chặn nghiệm thu. | Không bắt buộc cho mốc `v1.0`; nếu bổ sung ở pha tối ưu sau, cần test trùng `clientMessageId` chỉ lưu 1 bản ghi trong MongoDB. | Ghi nhận riêng là góp ý tối ưu, **không chặn nghiệm thu P0**. | `@robinson1712` *(khi có quỹ tối ưu sau P0)* | **Hoãn (Ngoài P0)** |
| **`FB-PRE-06`** | `#97 PB-66`, `#90 PB-59`, nhóm P1 Sprint 3 | PR #102 đã merge #97 theo thứ tự kế hoạch. PR #118 (`#96`), #119 (`#95`), #121 (`#89`) và #124 (`#98`) đã merge; #90 cũng đã đóng. Snapshot 02/12 ghi Sprint 3 P1: `4/7` đóng, `3` còn mở (`#92`–`#94`). | Điều phối phạm vi | Có, thay đổi thứ tự hợp nhất #97. | Ghi rõ tiến độ tracker và quyết định ưu tiên/mốc cho ba việc P1 còn mở. | Cập nhật bảng backlog ở đầu biên bản; xin nhóm chốt mốc cho #92–#94 tại buổi review. | `@Jandz01` | Các PR/issue liên quan đã cập nhật; quyết định mốc P1 còn chờ nhóm. |
| **`FB-PRE-07`** | `#76 PB-33` AC2 | Upload đang chạy ở chi nhánh A có thể bị gắn vào nháp B. PR #114 đã merge tại `ab4afec`. PR #122 ghi R1 đạt sau khi đổi sang B trong lúc tải; Media delay stub được khai báo. | P0 vì có thể lưu sai dữ liệu chi nhánh | Không | Dùng kết quả R1 trên `ab4afec`; nếu có thay đổi mã tiếp theo, xác minh lại đúng nhánh tích hợp. | PR #122 §4.5; PR #114 hiện đã nằm trong `main`. | `@lildiem1105` | Đã kiểm tra lại trên `ab4afec`; bằng chứng dùng stub Media delay. |
| **`FB-PRE-08`** | `#76 PB-33` AC5 | Nháp tự khai/phản hồi khi hết phiên. PR #114 đã merge tại `ab4afec`; PR #122 ghi R2 `2/2` sau đăng nhập lại, khôi phục đúng Owner/A, không lẫn Owner/B hoặc ADMIN/A. | P0 vì người dùng mất nội dung nhập | Không | Dùng kết quả R2 trên `ab4afec`; tiếp tục kiểm tra theo đúng tài khoản/chi nhánh khi có thay đổi liên quan. | PR #122 §4.5; PR #114 hiện đã nằm trong `main`. | `@lildiem1105` | Đã kiểm tra lại trên `ab4afec`; giữ phạm vi kiểm tra theo dữ liệu và tài khoản đã ghi. |
| **`FB-PRE-09`** | `#83 PB-40` AC2 | Tổng/số trang Place có thể tính bài người xem không được phép đọc. PR #117 đã merge tại `f4bf955`, #83 đã đóng. PR #132 chạy lại 9 test PB40-01..05 trên `main` `2645fc7`, 9/9 đạt và CI hai job thành công. | P0 riêng tư | Không | Giữ phạm vi focused service/MockMvc; không suy rộng thành end-to-end toàn ma trận. | PR #117 xử lý; kết quả kiểm tra sau tích hợp được ghi ở PR #132. | `@robinson1712` | Bản sửa đã merge; kiểm tra focused sau tích hợp đạt, PR #132 chờ review. |
| **`FB-PRE-10`** | `#87 PB-43` AC1–AC2 | Phản hồi về ID bài, Bearer/Idempotency-Key và luồng UI được xử lý trong PR #120; PR đã merge tại `811181f`. | Ảnh hưởng chạy demo PB-43 | Không | Chạy diễn tập trọn kịch bản trên môi trường đã chuẩn bị và ghi kết quả thật; không coi tài liệu/script đã merge là buổi demo đã đạt. | PR #120; issue #87 còn mở cho bước diễn tập. | `@robinson1712` | Phần sửa tài liệu/script đã merge; diễn tập chờ thực hiện. |
| **`FB-PRE-11`** | `#81 PB-37`, `#84 PB-41` | Sau F5 khi Block, giao diện cần giữ lịch sử chỉ đọc và nêu trạng thái rõ. PR #129 đã cập nhật nhãn/trạng thái chat, đạt 141 unit, 14/14 nhóm browser và CI frontend/backend trên `26340c4`. | Trải nghiệm UI | Không | Review PR #129; sau merge, dùng kết quả live phù hợp để xác nhận build tích hợp. | PR #129 và báo cáo PB-41. | `@Jandz01` | Mã/test đã cập nhật; PR #129 đang chờ review. |
| **`FB-PRE-12`** | CI của PR frontend và hồi quy | Các lần CI trước từng dừng trước test do billing. Hai job kiểm thử trên PR #129 (`46706279304`) và PR #132 (`46700320603`) hiện đều `SUCCESS`. Workflow deploy production bị `SKIPPED` theo PR, không phải triển khai thật. | Thiếu kết quả CI mới | Không | Dùng CI của đúng SHA khi review; không gọi trạng thái `SKIPPED` là deploy hoặc nghiệm thu production. | PR #129/#132; giữ log cũ như lịch sử lần bị chặn. | Nhóm duy trì repo | CI kiểm thử đã chạy và đạt ở hai PR; chưa có kết quả triển khai thật. |

### 3.3. Phản hồi phát sinh tại buổi Sprint Review

Chờ nhóm tổ chức buổi review. Mỗi phản hồi từ buổi review dùng mã `FB-REV-…` và ghi theo các cột của Phần 3.2, kèm link kết quả thực thi.

---

## Phần 4 — Kết luận theo bằng chứng và bước chốt (AC4)

### 4.1. Kết luận ngày 29/11/2026

- **Sẵn sàng đưa vào agenda native.** Place và quyền đọc có biên bản PB-30 `141/141` ca HTTP live đến `823656a`. Fanpage Backend và Chat STOMP có PB-37 `26/26` trên `04ec7c0`. UI Chat có `6/6` trên `691270b`. Các bản chạy và phạm vi chi tiết nằm ở Phần 2.
- **Fanpage UI có kết quả trên ứng viên.** Reviewer có thể đối chiếu ngay kết quả `5/5` trên `21b34bb` ở PR #122. Hai phản hồi AC2/AC5 về luồng quản lý chi nhánh ở PR #114 vẫn mở.
- **Khó khăn hiện tại.** CI của `9826c5c` và PR #122 chưa thực thi do billing. Chưa có receipt của bản triển khai Azure tại mốc đối chiếu.
- **Lần review nội bộ.** Thời điểm, hình thức, SHA chạy, người chứng kiến và kết luận của nhóm chờ ghi sau khi thực thi.

### 4.2. Mốc tiếp theo

| Mốc | Việc cần xác nhận | Người phối hợp dự kiến |
| --- | --- | --- |
| Buổi review nội bộ tới | Ghim SHA và môi trường native, chạy agenda Phần 1.5, ghi từng ca ở Phần 2.2 và cập nhật phản hồi phát sinh. | `@Jandz01`, `@robinson1712`, `@lildiem1105` |
| Review PR #122 và theo dõi PR #114 | Đối chiếu 5 ca UI-1 trên ứng viên ngay ở PR #122. Theo dõi hai phản hồi AC2/AC5 ở PR #114 và ghi lượt đối chiếu trên build tích hợp khi có. | `@lildiem1105`, `@Jandz01` |
| Khi nhóm chốt biên bản | Ghi ngày giờ, build, kết quả, link bằng chứng và các việc còn mở ở PR PB-60. Review chéo #91 theo phân công. | `@Jandz01` ghi, `@lildiem1105` review chéo, các thành viên xác nhận phần đã chứng kiến |
| Mốc phát hành #89 | Đối chiếu #82–#88 theo [theo dõi PB-59](PB-59-theo-doi-tien-do-va-rui-ro.md) và kết quả thực. | Nhóm theo phân công từng issue |

Mẫu ghi tại PR khi nhóm chạy xong `[Ngày giờ, hình thức] · [SHA, môi trường] · [PB/AC đã chạy và kết luận] · [người chứng kiến] · [link bằng chứng] · [phản hồi hoặc việc tiếp theo]`. Bản cập nhật này liên kết `Refs #91` để nhóm ghi kết quả thực thi và xác nhận.

### 4.3. Mục lục cách xem & tái lập bằng chứng thực tế trong repository

Tài liệu trong bảng có trên `main` tại `9826c5c`. Kết quả ứng viên UI-1 nằm tại [PR #122](https://github.com/robinson1712/SE347-TSON-social-media-real-time-system/pull/122).

| Nhóm minh chứng | Tài liệu / Đường dẫn trong repo | Nội dung dùng để kiểm chứng |
| --- | --- | --- |
| **Điều phối, tiến độ & rủi ro** | [`docs/PB-59-theo-doi-tien-do-va-rui-ro.md`](PB-59-theo-doi-tien-do-va-rui-ro.md) | Ma trận 66 issue, sổ Blocker `BLK-01..05` & `RES-01..06`, Critical Path & chính sách cổng P0/P1. |
| **Bộ lọc Place đa tiêu chí (`PB-26`)** | [`PlaceFilterPostgresTest.java`](../services/post-service/src/test/java/com/socialapp/post/search/PlaceFilterPostgresTest.java) · [`PlaceController.java`](../services/post-service/src/main/java/com/socialapp/post/controller/PlaceController.java) · [`place-search.test.mjs`](../frontend-web/tests/place-search.test.mjs) | `6/6` test PG 16 thật trên `GET /api/places` (`minRating`, `amenityIds`, `attributeIds`, `categoryId`, AND, `400` P1) + unit test giữ bộ lọc trên URL `/places` (merge tại `0ff5ceb`, CI `#45990164738`). |
| **Nghiệm thu Sprint 3 (`PB-30`, `CLOSED`)** | [`docs/PB-30-kiem-thu-nghiem-thu-cham-diem-thuoc-tinh-va-quyen-rieng-tu.md`](PB-30-kiem-thu-nghiem-thu-cham-diem-thuoc-tinh-va-quyen-rieng-tu.md) · [`Pb30RatingAttributePrivacyAcceptancePostgresTest.java`](../services/post-service/src/test/java/com/socialapp/post/integration/Pb30RatingAttributePrivacyAcceptancePostgresTest.java) | Đủ `141/141` live HTTP checks (`104` đợt 1 AC1–AC4 + `37` đợt 2 hồi quy `PB-26`) + SQL dump PG 16.2 + `8/8` test `Pb30RatingAttributePrivacyAcceptancePostgresTest` (`602/602` test PG 16.2, merge hoàn tất tại `823656a`). |
| **Nghiệm thu Fanpage & Chat STOMP live** | [`docs/PB-37-kiem-thu-fanpage-va-nhan-tin.md`](PB-37-kiem-thu-fanpage-va-nhan-tin.md) | Backend/STOMP `26/26` tại `04ec7c0`, Chrome UI-2 `6/6` tại `691270b`, HTTP response và STOMP frame theo ca. |
| **Nghiệm thu Sprint 1–2** | [`docs/PB-10-nghiem-thu.md`](PB-10-nghiem-thu.md) · [`docs/PB-18-nghiem-thu.md`](PB-18-nghiem-thu.md) · [`docs/PB-19-kiem-thu-tich-hop-luong-dia-diem-bai-viet.md`](PB-19-kiem-thu-tich-hop-luong-dia-diem-bai-viet.md) · [`docs/PB-20-ra-soat-hop-nhat-luong-place-proposal-post.md`](PB-20-ra-soat-hop-nhat-luong-place-proposal-post.md) | Chính sách OTP, lưu trữ media private & lộ trình Azure 5 bước, tích hợp Place/Proposal/Post và đối soát OpenAPI (`16/16` live response). |
| **Đặc tả, Hợp đồng API & Checklist gốc** | [`docs/sprint0/PB-01_Kien_truc_D06.md`](sprint0/PB-01_Kien_truc_D06.md) · [`docs/sprint0/PB-02_OpenAPI.json`](sprint0/PB-02_OpenAPI.json) · [`docs/sprint0/PB-02_Ra_soat_API_Contract.md`](sprint0/PB-02_Ra_soat_API_Contract.md) · [`docs/sprint0/PB-05_Kich_ban_smoke.md`](sprint0/PB-05_Kich_ban_smoke.md) · [`docs/sprint0/PB-08_SRS_SE347_v1.4.docx`](sprint0/PB-08_SRS_SE347_v1.4.docx) · [`docs/sprint0/PB-61_Ma_tran_truy_vet_SE347.docx`](sprint0/PB-61_Ma_tran_truy_vet_SE347.docx) · [`docs/sprint0/PB-62_AT_Test_Cases_SE347.docx`](sprint0/PB-62_AT_Test_Cases_SE347.docx) | Căn cứ chuẩn để đối chiếu AC, ma trận truy vết và hợp đồng API khi đánh giá. |
| **Hướng dẫn chạy & Ma trận môi trường** | [`README.md`](../README.md) · [`NO_DOCKER_SETUP.md`](../NO_DOCKER_SETUP.md) · [`infra/no-docker/ACCEPTANCE_MATRIX.md`](../infra/no-docker/ACCEPTANCE_MATRIX.md) · [`docs/sprint0/PB-04_Checklist_moi_truong.md`](sprint0/PB-04_Checklist_moi_truong.md) · [`docs/sprint0/PB-06_Checklist_Nextjs.md`](sprint0/PB-06_Checklist_Nextjs.md) | Quy trình dựng môi trường native Windows/cloud và tiêu chí chấp nhận môi trường. |
| **Pipeline CI/CD & Phát hành** | [`.github/workflows/ci-cd.yml`](../.github/workflows/ci-cd.yml) · [`.github/workflows/backend-release.yml`](../.github/workflows/backend-release.yml) | Định nghĩa 2 job CI bắt buộc (Next.js + 16 module Maven + Postgres native + Azure tests) và pipeline phát hành backend. |

### Lệnh kiểm thử lại khi cần

```powershell
# 1. Xem lịch sử CI/CD trên nhánh main
gh run list -R robinson1712/SE347-TSON-social-media-real-time-system --branch main --limit 10

# 2. Chạy bộ kiểm thử Frontend (runner, lint, unit, typecheck, webpack build)
Push-Location frontend-web
node --test ../infra/no-docker/nextjs/run.test.mjs
npm run lint
npm run test:unit
npm run typecheck
npm run build
Pop-Location

# 3. Chạy kiểm thử script triển khai & rollback Azure
python -m unittest discover -s infra/azure/tests -v

# 4. Chạy bộ kiểm thử Backend Maven kèm PostgreSQL thật (đặt đúng mật khẩu/URL PostgreSQL local)
$env:RUN_NATIVE_POSTGRES_TESTS = "true"
$env:POST_TEST_POSTGRES_URL = "jdbc:postgresql://127.0.0.1:5432/post_migration_test"
$env:POST_TEST_POSTGRES_USER = "postgres"
$env:POST_TEST_POSTGRES_PASSWORD = "socialapp-ci"
mvn -B clean test
```

---

## Đối chiếu AC của PB-60

| AC | Trạng thái tại mốc đối chiếu | Căn cứ và bước còn lại |
| --- | --- | --- |
| AC1 | Danh sách và agenda đã chuẩn bị | Phần 1 ghi luồng, AC, phiên bản, kết quả trước review và cách chạy. Ứng viên Fanpage có dòng riêng với phạm vi môi trường đã dùng. |
| AC2 | Có kết quả kiểm thử trước review. Chờ nhóm thực thi. | Phần 2 ghi kết quả theo build và mẫu xác nhận của người chứng kiến để điền tại buổi review. |
| AC3 | Đã ghi các phản hồi có nguồn trước review | Phần 3 ghi mô tả, tác động, điều kiện xác nhận, quyết định theo dõi và trạng thái. Ghi thêm phản hồi tại buổi review khi phát sinh. |
| AC4 | Có tổng hợp theo mốc build. Chờ xác nhận kết luận cuối. | Phần 4 ghi build, kết quả thực, khó khăn, mốc tiếp theo và nguồn. Điền thời điểm, người chứng kiến và kết quả đã chạy khi chốt. |
