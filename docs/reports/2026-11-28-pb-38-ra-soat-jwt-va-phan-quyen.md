# PB-38 — Rà soát JWT và phân quyền trước khi hợp nhất

- Issue: #82 · Sprint 3 · P0
- Nhánh: `pb-38-ra-soat-jwt-va-phan-quyen`, tách từ `main` tại `691270b`
- Phạm vi rà soát: `api-gateway`, `common-lib` (`HeaderAuthFilter`, `JwtTokenProvider`), và đường gọi giữa các service của `auth`, `user`, `post`, `feed`, `fanpage`, `chat`, `notification`, `media`

## 1. Kết quả theo tiêu chí chấp nhận

| AC | Nội dung | Kết luận | Bằng chứng |
| --- | --- | --- | --- |
| AC1 | Token hợp lệ / hết hạn / sai chữ ký / refresh dùng làm access; tài khoản bị khóa; gọi thẳng service | Đạt sau bản vá FIX-01 | `PB38GatewayTrustBoundaryTest`, `PB38GatewayTrustHeaderAuthFilterTest`, `RevokedAccountFilterTest` (có sẵn) |
| AC2 | Ma trận actor cho SHARE/REVIEW FRIENDS qua detail, feed, Place, media, cache | Đạt cho các đường đã có test nghiệm thu G3 (PB-30). Đã bổ sung vá rò danh sách bạn bè và cache. Còn 5 mục chuyển PB-40 (mục 3) | `PB38FriendIdsAccessTest`, bộ `Pb30*PrivacyAcceptance*` (có sẵn) |
| AC3 | Fanpage chưa xác minh / chính thức / người lạ / bị Block: Reply, chat request, DM, đổi role | Đạt. Chat bổ sung chặn gọi không danh tính và ẩn trạng thái online qua Block | `PB38ChatDirectCallAndPresenceTest`, `PB38FanpageFollowersAccessTest`, bộ `Pb37*` (có sẵn) |
| AC4 | Build/test toàn bộ, không phá luồng cũ | Đạt: Maven toàn reactor trên PostgreSQL + MongoDB thật | Mục 4 |
| AC5 | 401 cho lỗi xác thực, 403 cho sai quyền, không tin role/authorId do client đặt | Đạt: header danh tính chỉ còn hiệu lực khi có chữ ký của gateway | `PB38GatewayTrustHeaderAuthFilterTest` |

## 2. Lỗ hổng đã vá trong PB-38

| Mã | Mức | Vấn đề trên `main` | Bản vá |
| --- | --- | --- | --- |
| FIX-01 | Cao | Service tin `X-User-Id` / `X-User-Roles` của bất kỳ ai gọi tới cổng service; ai chạm được cổng (cùng máy, cấu hình mạng sai) có thể tự xưng ADMIN | `GatewayTrustSignature` (HMAC-SHA256, khóa dẫn xuất từ `JWT_SECRET`, lệch giờ tối đa 300 s, so sánh thời gian hằng). Gateway ký `X-Gateway-Auth` + `X-Gateway-Timestamp`; `HeaderAuthFilter` luôn từ chối chữ ký sai (401) và từ chối header danh tính không có chữ ký. `app.security.require-gateway-auth` mặc định `true` ngay trong Java, nên service khởi động mà không lấy được cấu hình từ Config Server (import optional) vẫn fail-closed; `config-repo/application.yml` và biến môi trường Azure (`package_backend.py`) cũng bật. Chỉ test được nới: test MockMvc dựng filter bằng constructor không tham số, 4 test `@SpringBootTest` gửi header không ký đặt rõ `app.security.require-gateway-auth=false` |
| FIX-02 | Cao | `PostAccountClient` gọi `/api/auth/me` bằng cách tự đặt `X-User-Id`, nên không thể bật FIX-01 | Endpoint nội bộ `GET /internal/auth/accounts/{id}` (chỉ trả `id`, `status`); `post-service` chuyển sang dùng |
| FIX-03 | Trung bình | Client có thể gửi `X-Gateway-*`, `X-Internal-*` xuyên qua gateway; `/internal/**` chỉ được bảo vệ vì chưa có route nào trỏ tới | Gateway xóa mọi header `X-Gateway-*`, `X-Internal-*`, `X-User-*` của client; `InternalPathBlockWebFilter` trả 404 cho mọi đường dẫn có đoạn `internal`, kể cả dạng mã hóa kép, `\`, `;` |
| FIX-04 | Cao | `GET /api/users/{id}/friend-ids` cho mọi người dùng đăng nhập đọc danh sách bạn bè của người khác (lộ quan hệ FRIENDS dùng để mở REVIEW/SHARE FRIENDS) | API công khai chỉ trả danh sách của chính mình (401/403 còn lại, `no-store`); `post-service`, `feed-service` đọc qua `/internal/users/{id}/friend-ids` |
| FIX-05 | Trung bình | `GET /api/pages/{id}/followers` cho mọi người xem danh sách người theo dõi Fanpage | Chỉ người quản lý Fanpage hoặc ADMIN; `feed-service` đọc qua `/internal/pages/{id}/followers` |
| FIX-06 | Trung bình | Chat: các endpoint đọc/xóa không kiểm tra người gọi (lỗi 500/hành vi lạ khi gọi thẳng); `presence` cho người bị Block biết đối phương đang online | Mọi endpoint `/api/chat/**` trả 401 khi thiếu danh tính; `presence` trả `false` khi có Block một trong hai chiều hoặc không kiểm tra được quan hệ; batch giới hạn 100 id |
| FIX-07 | Thấp | Response theo người xem (feed, hồ sơ, danh sách) không có `Cache-Control`, có thể bị proxy/trình duyệt dùng lại cho người khác | Gateway đặt `Cache-Control: no-store, private` và `Vary: Authorization` cho mọi request có xác thực nếu service chưa tự đặt |

Các điểm đã kiểm tra và **không** cần sửa:

- `JwtTokenProvider.validateAccessToken` chỉ nhận token `type=access`, đúng chữ ký, còn hạn, có `sub`.
- `RevokedAccountFilter` chặn token còn hạn của tài khoản bị khóa (401 `ACCOUNT_DISABLED`); `AuthService` không cấp token mới khi `status != ACTIVE`.
- Actuator: chỉ `health`, `info` công khai; còn lại cần ADMIN; đường dẫn có `..`, `;`, `%` bị từ chối.
- `X-Fanpage-Id` là ngữ cảnh client chọn, mọi controller dùng nó đều xác minh người gọi đang quản lý Fanpage đó; xung đột với `actingFanpageId` trả 400.
- Bản deploy Azure bind service vào `127.0.0.1`; FIX-01 là lớp bảo vệ thêm, không thay thế việc này.

## 3. Lỗi riêng tư/dữ liệu chuyển sang PB-40 (#83)

Các mục dưới đây không được đánh dấu là đã giải quyết trong PB-38.

| Mã | Mức | Vị trí | Mô tả |
| --- | --- | --- | --- |
| PB40-01 | Cao | `PostService.searchPublicPosts` | Gọi `filterVisible(..., null)`: người bị Block vẫn thấy bài PUBLIC của người đã Block mình trong tìm kiếm |
| PB40-02 | Trung bình | `PostService.filterVisible` | Trả `totalElements` gốc của trang chưa lọc, lộ số bài bị ẩn (Block, FRIENDS) qua tổng số |
| PB40-03 | Cao | `MediaService.get` / `GET /api/media/{id}` | Khi không có người xem (gọi thẳng service) trả đủ metadata kể cả `ownerId`; 3 Feign client (`PostMediaClient`, `ProposalMediaClient`, `UserMediaClient`) đang dựa vào đường công khai này |
| PB40-04 | Thấp | `FollowService.status` | Khi có Block vẫn trả số follower/following của đối phương |
| PB40-05 | Trung bình | `UserProfileService` (tìm kiếm khi `viewer == null`) | Bỏ qua kiểm tra Block khi không có người xem |

## 4. Kiểm thử

Lệnh (PostgreSQL 16 + MongoDB 7 thật):

```
RUN_NATIVE_POSTGRES_TESTS=true RUN_NATIVE_MONGO_TESTS=true \
POST_TEST_POSTGRES_URL=jdbc:postgresql://127.0.0.1:25432/se347_post_test \
AUTH_TEST_POSTGRES_URL=jdbc:postgresql://127.0.0.1:25432/auth_bootstrap_test \
CHAT_TEST_MONGO_URI=mongodb://127.0.0.1:27037 NOTIFICATION_TEST_MONGO_URI=mongodb://127.0.0.1:27037 \
mvn -B clean install -DargLine=-Duser.timezone=UTC
```

Test mới:

| Lớp | Số ca | Nội dung |
| --- | --- | --- |
| `PB38GatewayTrustHeaderAuthFilterTest` | 9 | chữ ký đúng/sai, nâng role, dùng lại chữ ký người khác, hết hạn, khóa khác, gọi nội bộ ẩn danh |
| `PB38GatewayTrustBoundaryTest` | 13 | gateway ký đúng, xóa header giả, refresh/sửa/khóa lạ/hết hạn → 401, cache header, chặn 6 dạng `/internal` |
| `PB38FriendIdsAccessTest` | 4 | 403 người khác, 401 ẩn danh, chính mình + `no-store`, đường nội bộ |
| `PB38FanpageFollowersAccessTest` | 4 | người lạ 403, ẩn danh 401, quản lý + ADMIN đọc được, fan-out nội bộ |
| `PB38ChatDirectCallAndPresenceTest` | 4 | 7 endpoint 401 khi thiếu danh tính, Block ẩn online, lỗi tra quan hệ → offline |

Kết quả toàn reactor: xem mô tả PR.
