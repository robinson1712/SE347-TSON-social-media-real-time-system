# PB-37 — Biên bản đối soát kiểm thử Fanpage và nhắn tin (phần Backend API & Live STOMP)

Tài liệu ghi nhận kết quả kiểm thử tích hợp Backend API và Live WebSocket STOMP cho **Issue #81 (PB-37)** trên nhánh `pb-37-kiem-thu-fanpage-va-nhan-tin` (xuất phát từ `origin/main` commit `04ec7c0`).

> **Trạng thái phạm vi (Refs #81):** 100% các ca kiểm thử **Backend API & Live WebSocket STOMP** của AC1–AC4 đã thực thi trên hệ thống backend chạy thật với PostgreSQL 16.2, MongoDB 7.0.14 và Kafka 3.7.0 (`26/26` ca Live **PASS**; bộ kiểm thử JUnit tự động mới & hiện có **PASS 100%**). Riêng 2 nhóm kiểm thử giao diện người dùng (UI) thuộc hạng mục phụ thuộc là **`#76 PB-33` (Giao diện quản lý Fanpage — `@lildiem1105`)** và **`#78 PB-35` (Giao diện nhắn tin & hộp yêu cầu tin nhắn — `@robinson1712`)** chưa mở PR / chưa merge vào `main` nên được đánh dấu trung thực là **`Blocked`** theo đúng AC5; Issue `#81` được giữ mở (`Refs #81`) để bổ sung kiểm thử UI live ngay sau khi 2 PR đó hợp nhất.

---

## 1. Phạm vi, phiên bản mã nguồn và môi trường chạy

### 1.1. Commit cơ sở & các hạng mục tiền đề

| Thành phần | Issue / PR | Commit SHA | Trạng thái trên `origin/main` | Vai trò trong PB-37 |
|---|---|---|---|---|
| Nhánh cơ sở | `origin/main` | `04ec7c0` | Đã hợp nhất | Toàn bộ nền tảng Sprint 1–3 backend |
| PB-31 | `#43` / PR `#68` | Đã merge trước `04ec7c0` | Đã hợp nhất | Xác minh Fanpage theo chi nhánh (`fanpage-service`, `post-service`, UI `/fanpage-verifications`) |
| PB-32 | `#75` / PR `#107` | `7037e56` | Đã hợp nhất | Fanpage phản hồi REVIEW, thông tin tự khai và phân quyền `OWNER`/`ADMIN`/`EDITOR` |
| PB-34 | `#77` / PR `#104` | `5a3a2d5` | Đã hợp nhất | Yêu cầu nhắn tin người lạ/Fanpage chờ chấp nhận, STOMP guard, hội thoại gắn `fanpageId` |
| PB-54 | `#47` / PR `#66` | Đã merge trước `04ec7c0` | Đã hợp nhất | Thực thi Block xuyên module (Post, Chat, Comment, Reaction) |
| PB-33 | `#76` (`@lildiem1105`) | Chưa có PR | **Chưa merge** | Giao diện quản lý Fanpage → **Blocked (`UI-1`)** |
| PB-35 | `#78` (`@robinson1712`) | Chưa có PR | **Chưa merge** | Giao diện nhắn tin & hộp yêu cầu tin nhắn → **Blocked (`UI-2`)** |

### 1.2. Môi trường thực thi phiên đối soát Live thật

- **Thời điểm thực thi phiên live:** `2026-11-27 14:13:19–14:13:27 +07:00` (`2026-11-27T07:13:19Z–07:13:27Z`).
- **Runtime:** Windows x64, OpenJDK `21.0.10`, Apache Maven `3.9.15`, Spring Boot `3.3.4`.
- **Cơ sở dữ liệu & broker thật:**
  - **PostgreSQL `16.2`** (`127.0.0.1:55437`): `pb37_fanpage_live` (schema `fanpage-service`), `pb37_post_live` (Flyway `V1`–`V8` + Hibernate `ddl-auto: validate`), `post_migration_test` (cho bộ JUnit PostgreSQL).
  - **MongoDB `7.0.14`** (`127.0.0.1:27137`): `pb37_chat_live` (cho phiên live `chat-service`, bật `auto-index-creation=true` tạo partial unique index `one_pending_per_pair`) và database cô lập cho bộ JUnit STOMP live.
  - **Apache Kafka `3.7.0` (KRaft mode)** (`127.0.0.1:19092`): nhận sự kiện thật `page-events`, `message-events`, `chat-request-events`.
- **4 dịch vụ backend thật chạy đồng thời & giao tiếp HTTP/WebSocket thật với nhau:**
  - `api-gateway` (`127.0.0.1:18080`, Netty): `JwtAuthenticationFilter` + `JwtTokenProvider` HS256 thật; xác thực cả REST (`Authorization: Bearer`) và WebSocket upgrade (`Sec-WebSocket-Protocol: v12.stomp, auth.<jwt>`), tước header `X-User-Id`/`X-User-Roles` giả mạo và định tuyến tới 3 service phía sau.
  - `fanpage-service` (`127.0.0.1:18090`, Tomcat): kết nối PostgreSQL `pb37_fanpage_live`; gọi HTTP thật sang `post-service:18084` (`GET /api/places/{id}`) khi nộp hồ sơ xác minh; phục vụ `/internal/fanpages/{id}/place-access`, `/chat-access`, `/chat-managers` cho `post-service` và `chat-service`.
  - `post-service` (`127.0.0.1:18084`, Tomcat): kết nối PostgreSQL `pb37_post_live`; gọi HTTP thật sang `fanpage-service:18090` khi đọc `GET /api/places/{id}/posts` với `X-Fanpage-Id` và khi lưu `PUT /api/reviews/{id}/fanpage-reply` hoặc `PUT /api/places/{id}/self-declared`.
  - `chat-service` (`127.0.0.1:18092`, Tomcat + Spring STOMP): kết nối MongoDB `pb37_chat_live` và Kafka `19092`; gọi HTTP thật sang `fanpage-service:18090` để kiểm tra quyền Official Fanpage và danh sách quản trị nhận tin trực tiếp.
- **Thành phần giả lập phạm vi hẹp ngoài 4 dịch vụ mục tiêu (ghi rõ để minh bạch):**
  - Dịch vụ lân cận `auth-service` (`/api/auth/me`), `user-service` (`/internal/users/relationship`, `/api/users/{id}/friends/ids`), `media-service` (`/api/media/{id}`) chạy qua HTTP stub điều khiển được (`127.0.0.1:18099`) nhằm bật/tắt động quan hệ `friends` và `blocked` trong kịch bản `AC1-3`, `AC3-1`, `AC4-1`.
  - Presence Redis của `chat-service` dùng RESP server cục bộ (`127.0.0.1:16379`) cho sự kiện `SessionConnectedEvent`/`SessionDisconnectEvent`.

### 1.3. Phân tách loại hình kiểm thử (tuân thủ AC5)

| Nhóm kiểm thử | Loại thực thi | Phạm vi chứng minh | Lưu ý trung thực |
|---|---|---|---|
| Phiên E2E 4 dịch vụ thật (`AC1-1`..`AC4-5`, 26 ca) | **Live thật** (Real Gateway + Real Services + Real Postgres 16.2 + Real MongoDB 7.0.14 + Real Kafka 3.7.0 + Real STOMP 1.2) | Bằng chứng live chính cho AC1–AC4 | Không dùng mock cho 4 dịch vụ mục tiêu, không dùng fixture UI |
| Bộ JUnit DB/STOMP mới (`Pb37FanpageVerificationAndRolePostgresTest`, `Pb37FanpageAcceptancePostgresTest`, `Pb37ChatStompLiveAcceptanceTest`, `Pb37GatewayWebSocketSecurityTest`) | **Tích hợp thật** (Real PostgreSQL 16.2 / Real MongoDB 7.0.14 / Real Netty Gateway + Real Tomcat STOMP) | Kiểm thử hồi quy tự động chạy lặp được | Các ca MongoDB gắn `@EnabledIfEnvironmentVariable(RUN_NATIVE_MONGO_TESTS=true)` để CI GitHub Actions xanh 100% |
| `Pb37ChatWebSocketSecurityGuardTest` & unit test sẵn có | **Unit / Guard** (chạy luôn trên CI không cần MongoDB) | Kiểm tra chốt chặn tầng `UserHandshakeInterceptor`, `ChatStompInboundGuard`, `ChatStompController` | Ghi rõ là ca Unit, **không dùng thay cho bằng chứng live** |
| Ca giao diện `UI-1` (`#76 PB-33`) & `UI-2` (`#78 PB-35`) | **UI Live (chưa có mã trên `main`)** | Chờ hợp nhất PR UI tương ứng | Đánh dấu **`Blocked`**, không lấy fixture browser test (`frontend-web/tests/run_connected.py`) làm bằng chứng live |

---

## 2. Bảng tổng hợp kết quả theo tiêu chí chấp nhận (AC1–AC5)

| AC | Nội dung tiêu chí | Ca Live thật | Ca Tự động (JUnit) | Ca UI | Trạng thái tổng |
|---|---|---|---|---|---|
| **AC1** | Xác minh Fanpage đúng Place (chưa duyệt, đúng Place A, sai Place B, user thường) | `9/9` **PASS** (`AC1-1`..`AC1-9`) | **PASS** (`Pb37FanpageVerificationAndRolePostgresTest`, `Pb37FanpageAcceptancePostgresTest`) | N/A (UI `/fanpage-verifications` của PB-31 đã có trên `main`, không tính thay live PB-33) | **PASS (Backend Live)** |
| **AC2** | Bảo vệ quyền sở hữu (`OWNER` vs `ADMIN`/`EDITOR` vs User thường, cấm sửa REVIEW khách hàng & trường chuẩn Place) | `6/6` **PASS** (`AC2-1`..`AC2-6`, gồm ma trận 16/16 lệnh thử sửa REVIEW) | **PASS** (`Pb37FanpageVerificationAndRolePostgresTest`, `Pb37FanpageAcceptancePostgresTest`) | **`Blocked` (`UI-1`)** — chờ `#76 PB-33` | **PASS (Backend Live)** / UI `Blocked` |
| **AC3** | Chat live smoke trên WebSocket STOMP thật (Friend, người lạ Reject/Accept, Fanpage Official, reconnect không lặp) | `6/6` **PASS** (`AC3-1`..`AC3-6`) | **PASS** (`Pb37ChatStompLiveAcceptanceTest`, `ChatRequestStompSmokeTest`) | **`Blocked` (`UI-2`)** — chờ `#78 PB-35` | **PASS (Backend Live)** / UI `Blocked` |
| **AC4** | Block & token WebSocket không hợp lệ / hết hạn / giả mạo & chặn STOMP vượt quyền | `5/5` **PASS** (`AC4-1`..`AC4-5`) | **PASS** (`Pb37GatewayWebSocketSecurityTest`, `Pb37ChatStompLiveAcceptanceTest`, `Pb37ChatWebSocketSecurityGuardTest`) | **`Blocked` (`UI-2`)** — chờ `#78 PB-35` | **PASS (Backend Live)** / UI `Blocked` |
| **AC5** | Biên bản đối soát Pass/Fail/Blocked theo actor, tách bạch Live vs Unit/Fixture, kèm response & log STOMP | `26/26` **PASS**, `0` FAIL, `2` UI **Blocked** | `512/512` **PASS** (full Postgres + Mongo) · CI mode `0` FAIL | Ghi nhận trung thực `UI-1`, `UI-2` là `Blocked` | **PASS (phần Backend, `Refs #81`)** |

---

## 3. Chi tiết kết quả thực thi theo từng actor & tình huống

Dữ liệu thực thể tạo ra trong phiên live (PostgreSQL `16.2` trên `127.0.0.1:55437`):
- **Place A (`ACTIVE`):** `4afec511-8a33-4cc5-9d32-f409cd1555fa` (*Cafe PB-37 Chi Nhánh A*)
- **Place B (`ACTIVE`):** `2e4078b2-2d79-443d-b59d-95a2db1c2144` (*Cafe PB-37 Chi Nhánh B*)
- **REVIEW khách hàng (`customer-1`, `FRIENDS`, `authorScore=4`):** `cecf2a73-abf1-4934-8520-1726ea986c6a`
- **Fanpage Official Place A (`APPROVED`):** `456e027a-36a5-441e-9224-049ab7d610dd` (`owner-a`, bổ nhiệm `admin-a` = `ADMIN`, `editor-a` = `EDITOR`)
- **Fanpage chưa duyệt Place A (`PENDING` → `CONFLICT` ở `AC1-9`):** `4c953e26-78ff-442e-a3f5-cd0ad985becc` (`owner-pending`)
- **Fanpage Official Place B (`APPROVED`):** `791447a1-4e9f-454a-8dcc-f974a569cb03` (`owner-b`, cố ý cấu hình là **Friend cá nhân** của `customer-1` để chứng minh ngữ cảnh Fanpage không bị rò quan hệ cá nhân)

### 3.1. AC1 — Xác minh Fanpage đúng Place

| Case ID | Actor | Kịch bản / Input | Loại thực thi | Expected | Actual | Trạng thái |
|---|---|---|---|---|---|---|
| `AC1-1` | `owner-a` (Official Place A) | `GET /api/places/{A}/posts` kèm `X-Fanpage-Id: 456e027a...` | **Live** | `200 OK`, thấy `REVIEW FRIENDS` ở `accessMode=FULL`, `author.id=customer-1`, không thấy `SHARE FRIENDS`, `canReact/canComment/canRate=false` | `HTTP 200`, `totalElements=1`, `accessMode="FULL"`, `author={"id":"customer-1"}`, `canViewAuthor=true`, các quyền tương tác khác đều `false` | **PASS** |
| `AC1-2` | `owner-pending` (Fanpage `PENDING`) | `GET /api/places/{A}/posts` kèm `X-Fanpage-Id: 4c953e26...` | **Live** | `200 OK`, chỉ thấy `ANONYMOUS_READ_ONLY`, `author=null`, không có `authorId` | `HTTP 200`, `accessMode="ANONYMOUS_READ_ONLY"`, `author=null`, `authorDisplay="Người dùng ẩn danh"`, không chứa `authorId` | **PASS** |
| `AC1-3` | `owner-b` (Official Place B, dù cá nhân là Friend) | `GET /api/places/{A}/posts` kèm `X-Fanpage-Id: 791447a1...` | **Live** | `200 OK`, bỏ qua quan hệ bạn bè cá nhân → `ANONYMOUS_READ_ONLY`, ẩn danh tính | `HTTP 200`, `accessMode="ANONYMOUS_READ_ONLY"`, `author=null`, không chứa `authorId` | **PASS** |
| `AC1-4` | `regular-user` (không quản trị Fanpage A) | `GET /api/places/{A}/posts` giả mạo `X-Fanpage-Id: 456e027a...` | **Live** | `403 Forbidden` | `HTTP 403`, `"You do not manage this Fanpage"` | **PASS** |
| `AC1-5` | `owner-pending` (Fanpage `PENDING`) | `PUT /api/reviews/{reviewId}/fanpage-reply` kèm `X-Fanpage-Id: 4c953e26...` | **Live** | `403 PERMISSION_DENIED` | `HTTP 403`, `code="PERMISSION_DENIED"`, `"This Fanpage is not the Official Fanpage of the Place"` | **PASS** |
| `AC1-6` | `owner-b` (Official Place B) | `PUT /api/reviews/{reviewId}/fanpage-reply` trên REVIEW của Place A | **Live** | `403 PERMISSION_DENIED` | `HTTP 403`, `code="PERMISSION_DENIED"`, `"This Fanpage is not the Official Fanpage of the Place"` | **PASS** |
| `AC1-7` | `regular-user` | `PUT /api/reviews/{reviewId}/fanpage-reply` giả mạo `X-Fanpage-Id: 456e027a...` | **Live** | `403 PERMISSION_DENIED` | `HTTP 403`, `code="PERMISSION_DENIED"`, `"You do not manage this Fanpage"` | **PASS** |
| `AC1-8` | `owner-a` (Official Place A) | `PUT /api/reviews/{reviewId}/fanpage-reply` `{"content":"Cảm ơn bạn đã ủng hộ Cafe Chi Nhánh A!"}` | **Live** | `200 OK`, gắn `fanpageId=456e027a...`, không lộ `repliedBy` | `HTTP 200`, `"Reply saved"`, `fanpageId="456e027a-36a5-441e-9224-049ab7d610dd"`, không có trường `repliedBy` | **PASS** |
| `AC1-9` | `platform-admin` (`ADMIN`) | `POST /api/pages/verifications/{verPending}/approve` cho Place A đã có Official Fanpage | **Live** | `409 Conflict`, `status="CONFLICT"`, giữ 1:1 Official Fanpage | `HTTP 409`, `data.status="CONFLICT"`, `"Place already has an Official Fanpage"` | **PASS** |

**Trích xuất HTTP response thật (`AC1-1`, `AC1-3`, `AC1-6`, `AC1-8`):**

```json
// AC1-1: HTTP 200 OK — Official Fanpage Place A đọc REVIEW FRIENDS tại Place A
{
  "success": true,
  "message": "OK",
  "data": {
    "content": [
      {
        "postId": "cecf2a73-abf1-4934-8520-1726ea986c6a",
        "postType": "REVIEW",
        "visibility": "FRIENDS",
        "placeId": "4afec511-8a33-4cc5-9d32-f409cd1555fa",
        "publishStatus": "PUBLISHED",
        "accessMode": "FULL",
        "author": { "id": "customer-1" },
        "content": "Cà phê rang xay thơm, không gian yên tĩnh",
        "permissions": {
          "canReact": false,
          "canViewAuthor": true,
          "canComment": false,
          "canRate": false
        }
      }
    ],
    "totalElements": 1
  }
}
```

```json
// AC1-3: HTTP 200 OK — Official Fanpage Place B (chủ trang là Friend cá nhân) đọc Place A
{
  "success": true,
  "message": "OK",
  "data": {
    "content": [
      {
        "postId": "cecf2a73-abf1-4934-8520-1726ea986c6a",
        "postType": "REVIEW",
        "visibility": "FRIENDS",
        "placeId": "4afec511-8a33-4cc5-9d32-f409cd1555fa",
        "accessMode": "ANONYMOUS_READ_ONLY",
        "author": null,
        "authorDisplay": "Người dùng ẩn danh",
        "permissions": {
          "canReact": false,
          "canViewAuthor": false,
          "canComment": false,
          "canRate": false
        }
      }
    ],
    "totalElements": 1
  }
}
```

```json
// AC1-6: HTTP 403 Forbidden — Official Fanpage Place B thử Reply REVIEW của Place A
{
  "details": {},
  "success": false,
  "code": "PERMISSION_DENIED",
  "message": "This Fanpage is not the Official Fanpage of the Place",
  "timestamp": "2026-11-27T07:13:19.972663400Z"
}
```

```json
// AC1-8: HTTP 200 OK — Official Fanpage Place A gửi Reply thành công
{
  "success": true,
  "message": "Reply saved",
  "data": {
    "reviewId": "cecf2a73-abf1-4934-8520-1726ea986c6a",
    "placeId": "4afec511-8a33-4cc5-9d32-f409cd1555fa",
    "fanpageId": "456e027a-36a5-441e-9224-049ab7d610dd",
    "content": "Cảm ơn bạn đã ủng hộ Cafe Chi Nhánh A!",
    "createdAt": "2026-11-27T07:13:20.048590Z",
    "updatedAt": "2026-11-27T07:13:20.048590Z"
  }
}
```

---

### 3.2. AC2 — Bảo vệ quyền sở hữu (OWNER vs MANAGER vs User thường & REVIEW khách hàng)

> Ghi chú vai trò hệ thống: `fanpage-service` định nghĩa 3 vai trò quản trị là `OWNER`, `ADMIN` (Manager cấp cao) và `EDITOR` (Manager/Biên tập viên). Mọi thao tác nâng/đổi/xóa `OWNER` đều bị khóa ở Fanpage API (chỉ quản trị viên hệ thống xử lý ở luồng chuyển quyền).

| Case ID | Actor | Kịch bản / Input | Loại thực thi | Expected | Actual | Trạng thái |
|---|---|---|---|---|---|---|
| `AC2-1` | `owner-a` (`OWNER`) | `POST /api/pages/{pageA}/admins` bổ nhiệm `admin-a` (`ADMIN`) và `editor-a` (`EDITOR`) | **Live** | `200 OK` cho cả hai | `admin-a`: `HTTP 200 (ADMIN)`; `editor-a`: `HTTP 200 (EDITOR)` | **PASS** |
| `AC2-2` | `admin-a` (`ADMIN` / Manager) | Thử (a) tự nâng mình lên `OWNER`, (b) hạ cấp `owner-a` xuống `EDITOR`, (c) `DELETE /admins/owner-a` | **Live** | `403 PERMISSION_DENIED` cho cả 3 | Cả 3 trả `HTTP 403` `code="PERMISSION_DENIED"`, vai trò `OWNER` giữ nguyên trong PostgreSQL | **PASS** |
| `AC2-3` | `editor-a` (`EDITOR`) & `regular-user` | `POST /api/pages/{pageA}/admins` thử thêm quản trị | **Live** | `403 Forbidden` cho cả hai | `editor-a`: `HTTP 403`; `regular-user`: `HTTP 403` (`"Only page admins or the owner may perform this action"`) | **PASS** |
| `AC2-4` | `admin-a` (Manager) vs `regular-user` | `PUT /api/reviews/{reviewId}/fanpage-reply` với `X-Fanpage-Id: 456e027a...` | **Live** | Manager `200 OK` (cập nhật 1 bản ghi gắn `fanpageId`); User thường `403 PERMISSION_DENIED` | `admin-a`: `HTTP 200` (`fanpageId=456e027a...`); `regular-user`: `HTTP 403` (`PERMISSION_DENIED`) | **PASS** |
| `AC2-5` | `owner-a`, `admin-a`, `editor-a`, `regular-user` | Mỗi actor thử đủ 4 lệnh sửa/xóa REVIEW khách hàng: `PATCH /api/reviews/{id}`, `PUT /api/posts/{id}`, `PATCH /api/posts/{id}/visibility`, `DELETE /api/posts/{id}` (16 lệnh) | **Live** | 16/16 trả `403 Forbidden`; bài REVIEW của `customer-1` giữ nguyên nội dung, `authorScore=4`, `visibility=FRIENDS`, `version=1`, `editCount=0` | 16/16 trả `HTTP 403`; kiểm tra lại `GET /api/posts/{id}` và bảng `posts`/`review_data` xác nhận 100% nguyên vẹn | **PASS** |
| `AC2-6` | `owner-a` (Official Place A) | `PUT /api/places/{A}/self-declared` thử ghi đè `{"name":"Tên giả mạo","rating":5}` | **Live** | `403 CANONICAL_FIELD_REQUIRES_ADMIN_REVIEW`, giữ nguyên tên/địa chỉ chuẩn Place A | `HTTP 403`, `code="CANONICAL_FIELD_REQUIRES_ADMIN_REVIEW"`, `details.fields=["name","rating"]` | **PASS** |

**Trích xuất HTTP response thật (`AC2-2`, `AC2-6`):**

```json
// AC2-2: HTTP 403 Forbidden — MANAGER (admin-a) thử tự nâng cấp lên OWNER
{
  "success": false,
  "message": "Fanpage ownership can only be transferred by a platform admin",
  "code": "PERMISSION_DENIED",
  "details": {},
  "timestamp": "2026-11-27T07:13:20.186786700Z"
}
```

```json
// AC2-6: HTTP 403 Forbidden — Official Fanpage thử ghi đè trường chuẩn Place & điểm rating
{
  "details": { "fields": ["name", "rating"] },
  "success": false,
  "code": "CANONICAL_FIELD_REQUIRES_ADMIN_REVIEW",
  "message": "A Fanpage cannot change canonical Place data or community ratings; propose the change for admin review",
  "timestamp": "2026-11-27T07:13:21.013960200Z"
}
```

---

### 3.3. AC3 — Chat live smoke trên WebSocket STOMP thật (qua `api-gateway` → `chat-service` + MongoDB)

| Case ID | Actor | Kịch bản / Input | Loại thực thi | Expected | Actual | Trạng thái |
|---|---|---|---|---|---|---|
| `AC3-1` | `friend-alice` → `friend-bob` (`observer-eve` nghe lén) | Mở hội thoại 2 Friend, kết nối STOMP thật qua `ws://127.0.0.1:18080/ws/websocket` với `Sec-WebSocket-Protocol: v12.stomp, auth.<jwt>`, gửi `SEND /app/chat.send` | **Live** | Upgrade `101`, gateway tước `auth.*` chỉ giữ `v12.stomp`; `friend-bob` nhận đúng 1 `MESSAGE`; `observer-eve` nhận 0 | `HTTP/1.1 101 Switching Protocols`, `sec-websocket-protocol: v12.stomp`, `CONNECTED user-name:friend-bob`, `friend-bob` nhận `"Chào bạn B qua live STOMP!"`, `observer-eve` = `None` | **PASS** |
| `AC3-2` | `friend-bob` (ngắt kết nối & reconnect) | Đóng phiên STOMP 1 → `friend-alice` gửi tin offline M2 → `friend-bob` mở phiên STOMP 2 → tải lịch sử REST → `friend-alice` gửi tin M3 | **Live** | Không phát lặp M1/M2 khi reconnect; lịch sử có đúng 2 tin không trùng `id`; M3 chỉ nhận đúng 1 frame STOMP (không nhận bản sao từ phiên cũ); tổng lưu MongoDB = 3 | `spuriousReplay=None`, lịch sử sau offline = `2` ID duy nhất, M3 nhận đúng `1` frame (`duplicateFrame=None`), tổng lưu = `3` | **PASS** |
| `AC3-3` | `stranger-reject` → `customer-chat` | Mở DM trực tiếp → gửi `POST /api/chat/requests` → người nhận gọi `POST /reject` → thử mở DM lại | **Live** | DM trước khi duyệt `403 CHAT_REQUEST_REQUIRED`; request `201 PENDING`; Reject `200 REJECTED`, `conversationId=null`; thử mở DM lại vẫn `403` | `dmBefore=403/CHAT_REQUEST_REQUIRED`, `req=201`, `reject=200/REJECTED` (`conversationId=null`), `dmAfter=403` | **PASS** |
| `AC3-4` | `stranger-accept` → `customer-chat` | Gửi `ChatRequest` → nhận STOMP push `PENDING` → `POST /accept` → nhận STOMP push `ACCEPTED` → gửi tin STOMP | **Live** | Push `PENDING` & `ACCEPTED` trên `/user/queue/chat-requests`; mở `dm:customer-chat:stranger-accept`; tin STOMP đến đúng `customer-chat` | `convId="dm:customer-chat:stranger-accept"`, push `PENDING` & `ACCEPTED` khớp, `customer-chat` nhận `"Cảm ơn bạn đã chấp nhận!"` | **PASS** |
| `AC3-5` | `owner-a` / `admin-a` / `editor-a` (Official A) vs `owner-pending` (PENDING) | Trang PENDING gửi `ChatRequest`; Trang Official A gửi `ChatRequest` → `customer-chat` Accept → `owner-a` nhắn tin STOMP | **Live** | PENDING bị `403 FANPAGE_CHAT_NOT_ALLOWED`; Official mở `dm-page:{pageA}:customer-chat`, push `PENDING` có `senderId=null`, tin nhắn gửi đi có `senderId=pageA` (không lộ `actingUserId`), `admin-a` & `editor-a` đều nhận live | `unverified=403/FANPAGE_CHAT_NOT_ALLOWED`, `convId="dm-page:456e027a...:customer-chat"`, `push.senderId=null`, `msg.senderId="456e027a..."`, không chứa `actingUserId`, cả 3 phía nhận đúng | **PASS** |
| `AC3-6` | `editor-a` (sau khi bị `OWNER` gỡ quyền trên `fanpage-service`) | `DELETE /api/pages/{pageA}/admins/editor-a` → `editor-a` gửi STOMP `/app/chat.send` & gọi `GET /messages` | **Live** | STOMP trả lỗi `403` trên `/user/queue/errors`, khách hàng nhận 0 tin, REST đọc lịch sử trả `403` | STOMP lỗi `status=403` (`clientMessageId="live-ed-revoked"`), `customerLeak=None`, REST `HTTP 403` | **PASS** |

**Trích xuất STOMP wire frame thật từ phiên live (`AC3-1`, `AC3-4`, `AC3-5`):**

```text
// AC3-1: STOMP CONNECTED & MESSAGE thật qua api-gateway:18080 -> chat-service:18092
CONNECTED
version:1.2
heart-beat:0,0
user-name:friend-bob

^@

MESSAGE
destination:/user/queue/messages
content-type:application/json
subscription:sub-msg
message-id:e73f3237-91c7-a221-0bc9-977bc0f779b0-15
content-length:293

{"id":"79711f66-607a-4f65-9a91-77658f8ff993","conversationId":"dm:friend-alice:friend-bob","senderId":"friend-alice","content":"Chào bạn B qua live STOMP!","mediaUrl":null,"storyReplyId":null,"storyReplyPreviewUrl":null,"sentAt":"2026-11-27T07:13:21.914176300Z","readBy":[],"deleted":false}^@
```

```text
// AC3-5: STOMP push PENDING & MESSAGE của Fanpage Official A (ẩn hoàn toàn danh tính cá nhân manager)
MESSAGE
destination:/user/queue/chat-requests
content-type:application/json
subscription:sub-req
message-id:abeb493d-8c63-af63-8933-14a6a7e03cd1-23
content-length:244

{"id":"46f7c73a-33cb-455e-bce5-1805e578e079","senderId":null,"fanpageId":"456e027a-36a5-441e-9224-049ab7d610dd","recipientId":"customer-chat","status":"PENDING","conversationId":null,"createdAt":"2026-11-27T07:13:25.062601Z","respondedAt":null}^@

MESSAGE
destination:/user/queue/messages
content-type:application/json
subscription:sub-msg
message-id:abeb493d-8c63-af63-8933-14a6a7e03cd1-24
content-length:360

{"id":"0bbc8d78-6627-4fe7-8edb-dc2ae9ebc03f","conversationId":"dm-page:456e027a-36a5-441e-9224-049ab7d610dd:customer-chat","senderId":"456e027a-36a5-441e-9224-049ab7d610dd","content":"Cafe Chi Nhánh A xin chào quý khách!","mediaUrl":null,"storyReplyId":null,"storyReplyPreviewUrl":null,"sentAt":"2026-11-27T07:13:25.975764300Z","readBy":[],"deleted":false}^@
```

---

### 3.4. AC4 — Block và phiên / token WebSocket hết hạn

| Case ID | Actor | Kịch bản / Input | Loại thực thi | Expected | Actual | Trạng thái |
|---|---|---|---|---|---|---|
| `AC4-1` | `friend-alice` (bị `friend-bob` Block sau khi đã là Friend) | Kích hoạt Block → gọi `POST /api/chat/conversations` và gửi STOMP `/app/chat.send` (`clientMessageId="live-blk-1"`) | **Live** | REST `403 BLOCKED`; STOMP trả lỗi `BLOCKED` (`403`, echo `live-blk-1`) trên `/user/queue/errors`; `friend-bob` nhận 0 tin; MongoDB giữ nguyên `3` tin | REST `HTTP 403 (BLOCKED)`; STOMP nhận `MESSAGE` trên `/user/queue/errors` với `code="BLOCKED"`, `status=403`, `clientMessageId="live-blk-1"`; `recipientLeak=None`; `storedCount=3` | **PASS** |
| `AC4-2` | `friend-alice` (thử vượt rào STOMP) | Gửi `SUBSCRIBE destination:/user/friend-bob/queue/messages` | **Live** | `ChatStompInboundGuard` chặn ngay bằng STOMP `ERROR` frame | Nhận STOMP `ERROR` (`message: Unsupported STOMP subscription destination`) | **PASS** |
| `AC4-3` | `friend-alice` (JWT hết hạn 120s) | Handshake `GET /ws/websocket` kèm `Sec-WebSocket-Protocol: v12.stomp, auth.<expired-jwt>` | **Live** | `HTTP/1.1 401 Unauthorized` (`code="UNAUTHENTICATED"`), từ chối ngay tại `api-gateway` | `upgraded=False`, `HTTP/1.1 401 Unauthorized`, `code="UNAUTHENTICATED"` | **PASS** |
| `AC4-4` | `attacker` (JWT sai chữ ký / Refresh token / giả mạo `X-User-Id`) | 3 lần handshake `GET /ws/websocket`: (a) `auth.tampered.jwt.token`, (b) `auth.<refresh-jwt>`, (c) không có JWT nhưng gửi `X-User-Id: friend-alice`, `X-User-Roles: ADMIN` | **Live** | Cả 3 nhận `HTTP/1.1 401 Unauthorized` (`UNAUTHENTICATED`), không mở được phiên | Cả 3 đều nhận `HTTP/1.1 401 Unauthorized` với `code="UNAUTHENTICATED"` | **PASS** |
| `AC4-5` | `owner-a` | Gọi trực tiếp `GET /internal/fanpages/{pageA}/place-access` qua `api-gateway` | **Live** | `404 Not Found` (gateway không lộ `/internal/**`) | `HTTP 404`, `code="NOT_FOUND"` | **PASS** |

**Trích xuất STOMP error frame & HTTP 401 handshake thật (`AC4-1`, `AC4-2`, `AC4-3`):**

```text
// AC4-1: STOMP /user/queue/errors khi gửi tin trong hội thoại bị Block
MESSAGE
destination:/user/queue/errors
content-type:application/json
subscription:sub-err
message-id:6b18d487-c56d-7d81-ea12-143afb2cf626-29
content-length:155

{"conversationId":"dm:friend-alice:friend-bob","clientMessageId":"live-blk-1","status":403,"code":"BLOCKED","message":"A block exists between these users"}^@

// AC4-2: STOMP ERROR từ ChatStompInboundGuard khi thử subscribe hàng đợi của user khác
ERROR
message:Unsupported STOMP subscription destination
content-length:0

^@

// AC4-3: HTTP 401 Unauthorized ngay tại api-gateway khi JWT WebSocket đã hết hạn
HTTP/1.1 401 Unauthorized
{"success":false,"code":"UNAUTHENTICATED","message":"Missing or invalid access token","traceId":"268d8828-835b-4c72-9110-ad4ee7067c76","timestamp":"2026-11-27T07:13:27.855093400Z"}
```

---

### 3.5. Kiểm chứng trạng thái CSDL PostgreSQL 16.2 sau phiên live

Truy vấn trực tiếp trên PostgreSQL `16.2` (`127.0.0.1:55437`) ngay sau khi kết thúc 26 ca live:

```text
-- Database pb37_post_live
POST_REVIEW:    id=cecf2a73-abf1-4934-8520-1726ea986c6a author=customer-1 privacy=FRIENDS status=PUBLISHED ver=1 score=4 edits=0
OFFICIAL_REPLY: review=cecf2a73-abf1-4934-8520-1726ea986c6a place=4afec511-8a33-4cc5-9d32-f409cd1555fa fanpage=456e027a-36a5-441e-9224-049ab7d610dd replied_by=admin-a
PLACE_A:        id=4afec511-8a33-4cc5-9d32-f409cd1555fa name="Cafe PB-37 Chi Nhánh A" address="123 Nguyễn Huệ, Q1, TP.HCM"

-- Database pb37_fanpage_live
OFFICIAL_GRANT: place=4afec511-8a33-4cc5-9d32-f409cd1555fa fanpage=456e027a-36a5-441e-9224-049ab7d610dd
PAGE_ADMIN:     user=owner-a role=OWNER
PAGE_ADMIN:     user=admin-a role=ADMIN   (editor-a đã bị gỡ ở AC3-6)
VERIFICATION:   fanpage=456e027a-36a5-441e-9224-049ab7d610dd place=4afec511-8a33-4cc5-9d32-f409cd1555fa status=APPROVED
VERIFICATION:   fanpage=4c953e26-78ff-442e-a3f5-cd0ad985becc place=4afec511-8a33-4cc5-9d32-f409cd1555fa status=CONFLICT
```

---

### 3.6. Các hạng mục kiểm thử giao diện (UI) — Đánh dấu trung thực `Blocked`

| Case ID | Actor | Kịch bản / Màn hình UI | Loại thực thi | Lý do `Blocked` | Trạng thái |
|---|---|---|---|---|---|
| `UI-1` | `OWNER`, `ADMIN`, `EDITOR`, `User thường` | Kiểm thử UI quản lý Fanpage: chuyển ngữ cảnh Fanpage, đăng phản hồi REVIEW, quản lý phân quyền quản trị, cập nhật thông tin tự khai | UI Live (phụ thuộc `#76 PB-33`) | Issue `#76` (*PB-33 — Giao diện quản lý Fanpage*, `@lildiem1105`) chưa mở PR và chưa merge vào `main`. Màn hình `/fanpage-verifications` của `PB-31` đã có trên `main` nhưng chưa đủ luồng quản trị & phản hồi của `PB-33`. | **Blocked** |
| `UI-2` | `Friend`, `Stranger`, `Fanpage Manager`, `Blocked User` | Kiểm thử UI nhắn tin & hộp yêu cầu tin nhắn: gửi/chấp nhận/từ chối `ChatRequest`, hiển thị lỗi draft khi bị Block, reconnect STOMP trên trình duyệt | UI Live (phụ thuộc `#78 PB-35`) | Issue `#78` (*PB-35 — Giao diện nhắn tin và hộp yêu cầu tin nhắn*, `@robinson1712`) chưa mở PR và chưa merge vào `main`. Không sử dụng bộ kiểm tra fixture (`frontend-web/tests/run_connected.py`) để báo cáo là bằng chứng UI live. | **Blocked** |

---

## 4. Kết quả bộ kiểm thử tự động Maven (JUnit 5)

| Module | File kiểm thử mới thêm cho PB-37 | Chế độ thực thi | Tổng test | Pass | Fail | Skip | Kết luận |
|---|---|---|---|---|---|---|---|
| `common-lib` | *(hồi quy)* | Unit | 17 | 17 | 0 | 0 | **PASS** |
| `api-gateway` | `Pb37GatewayWebSocketSecurityTest` (3 test) | Integration (Netty Gateway + WS thật) | 75 | 75 | 0 | 0 | **PASS** |
| `fanpage-service` | `Pb37FanpageVerificationAndRolePostgresTest` (2 test) | Integration (PostgreSQL 16.2 thật) | 55 | 55 | 0 | 0 | **PASS** |
| `post-service` | `Pb37FanpageAcceptancePostgresTest` (2 test) | Integration (PostgreSQL 16.2 + Flyway V1–V8 thật) | 295 | 295 | 0 | 0 | **PASS** |
| `chat-service` (Live Mongo) | `Pb37ChatStompLiveAcceptanceTest` (3 test) + `Pb37ChatWebSocketSecurityGuardTest` (4 test) | Live Tomcat STOMP + MongoDB 7.0.14 (`RUN_NATIVE_MONGO_TESTS=true`) | 70 | 70 | 0 | 0 | **PASS** |
| `chat-service` (CI mode) | `Pb37ChatWebSocketSecurityGuardTest` (4 test chạy trên CI; 9 test Mongo skip an toàn) | Không đặt `RUN_NATIVE_MONGO_TESTS` (mô phỏng GitHub Actions CI) | 70 | 61 | 0 | 9 | **PASS** |

---

## 5. Ghi nhận kỹ thuật không chặn merge (ngoài phạm vi P0)

Các nhận xét dưới đây không ảnh hưởng đến tiêu chí chấp nhận đã chốt của AC1–AC5 và được ghi riêng để đội ngũ lưu ý khi hoàn thiện phần UI / mở rộng sau MVP:

1. **Idempotency theo `clientMessageId` phía server khi client chủ động gửi lặp STOMP `/app/chat.send`:** Hiện `ChatStompController` dùng `clientMessageId` để phản hồi định danh bản nháp bị từ chối trên `/user/queue/errors`, chưa lưu chỉ mục chống trùng `clientMessageId` trong collection `messages`. Kịch bản reconnect không bị lặp hiện được bảo đảm bởi giải phóng phiên STOMP sạch (`ChatStompInboundGuard` + `SimpUserRegistry`) và tải bù lịch sử đối chiếu theo `message.id` duy nhất (đã chứng minh PASS ở `AC3-2` và `Pb37ChatStompLiveAcceptanceTest`). Nếu về sau cần chống client tự phát lại cùng 1 frame `/app/chat.send` khi mất mạng giữa chừng, có thể bổ sung unique partial index `(conversationId, senderId, clientMessageId)` ở bước tối ưu sau.
2. **CORS header `X-Fanpage-Id` tại `api-gateway`:** `GatewayConfig.corsWebFilter` hiện liệt kê `Authorization, Content-Type, Accept, Origin, X-Requested-With, Idempotency-Key, X-Request-Id`. Với kiến trúc Next.js proxy cùng origin (hoặc dùng query param `actingFanpageId` mà `PlaceController`/`FanpagePlaceController` đã hỗ trợ), luồng demo không bị ảnh hưởng; nếu PR `#76 PB-33` gọi cross-origin trực tiếp từ trình duyệt bằng header `X-Fanpage-Id` thì cần bổ sung header này vào `GatewayConfig`.
