# PB-37 — Biên bản đối soát kiểm thử Fanpage và nhắn tin

Tài liệu ghi nhận kết quả kiểm thử tích hợp Backend API, Live WebSocket STOMP và giao diện người dùng (UI) live cho **Issue #81 (PB-37)**, thực hiện theo ba đợt. Mỗi đợt ghi rõ commit và môi trường đã dùng.

- **Đợt 1 (`04ec7c0`, PR `#109`, đã merge tại `9b9f010`):** Kiểm thử tích hợp Backend API & Live WebSocket STOMP (`26/26` ca Live **PASS**; bộ kiểm thử JUnit tự động mới & hiện có **PASS 100%**).
- **Đợt 2 (`691270b`, nhánh `pb-37-kiem-thu-ui-nhan-tin-pb35`):** Sau khi **`#78 PB-35` (PR `#111`)** được merge vào `origin/main` tại `691270b` (bao gồm commit `a98dd8f`), hoàn tất kiểm thử giao diện **UI Live thật** cho hạng mục **`UI-2`** (**`6/6` ca Live PASS**: `UI2-1`..`UI2-6`) bằng trình duyệt Google Chrome thật chạy Next.js production build nối trực tiếp vào hệ thống backend Spring Boot thật + PostgreSQL `16.2` + MongoDB `7.0.14` + Kafka `3.7.0` + Redis `8.10.3` + WebSocket STOMP thật, cùng bộ hồi quy Unit/Fixture `frontend-web` ghi tách bạch riêng.

- **Đợt 3 (`21b34bb`, PR #114):** Kiểm thử giao diện quản lý Fanpage `UI-1`, đạt **5/5** ca đã chạy trên Chrome và backend Spring Boot cục bộ. Lượt này chưa phủ đổi chi nhánh khi upload và nháp sau hết phiên; hai ca đó đã được kiểm thử riêng trên ab4afec tại Mục 4.5. Xem Mục 4.4.

> **Trạng thái phạm vi (Refs #81).** Backend/STOMP và UI-2 đã lên main qua PR #109/#115. UI-1 có 5 ca đạt trên 21b34bb; hai lỗi upload đổi chi nhánh và mất nháp khi hết phiên đã được kiểm thử lại, 2/2 PASS trên ab4afec ngày 30/11/2026 với giới hạn Media stub nêu tại Mục 4.5. Không gộp hai commit thành một lượt chạy. Issue #81 giữ Refs #81 để review chéo.

---

## 1. Phạm vi, phiên bản mã nguồn và môi trường chạy

### 1.1. Commit cơ sở & các hạng mục tiền đề

| Thành phần | Issue / PR | Commit SHA | Trạng thái trên `origin/main` | Vai trò trong PB-37 |
|---|---|---|---|---|
| Nhánh cơ sở Đợt 1 | `origin/main` | `04ec7c0` | Đã hợp nhất | Nền tảng backend Sprint 1–3 cho phiên Backend/STOMP live (PR `#109`, merge `9b9f010`) |
| Nhánh cơ sở Đợt 2 | `origin/main` | `691270b` | Đã hợp nhất | Bao gồm PR `#111` (`PB-35`) và commit `a98dd8f` cho phiên UI Live `UI-2` |
| PB-31 | `#43` / PR `#68` | Đã merge trước `04ec7c0` | Đã hợp nhất | Xác minh Fanpage theo chi nhánh (`fanpage-service`, `post-service`, UI `/fanpage-verifications`) |
| PB-32 | `#75` / PR `#107` | `7037e56` | Đã hợp nhất | Fanpage phản hồi REVIEW, thông tin tự khai và phân quyền `OWNER`/`ADMIN`/`EDITOR` |
| PB-34 | `#77` / PR `#104` | `5a3a2d5` | Đã hợp nhất | Yêu cầu nhắn tin người lạ/Fanpage chờ chấp nhận, STOMP guard, hội thoại gắn `fanpageId` |
| PB-54 | `#47` / PR `#66` | Đã merge trước `04ec7c0` | Đã hợp nhất | Thực thi Block xuyên module (Post, Chat, Comment, Reaction, Profile) |
| PB-35 | `#78` / PR `#111` | `691270b` (`a98dd8f`) | **Đã hợp nhất** | Giao diện nhắn tin & hộp yêu cầu tin nhắn → **Đã gỡ chặn & hoàn tất `UI-2` (`6/6` Live PASS)** |
| PB-33 | #76 / PR #114 | `21b34bb` | Chưa hợp nhất tại thời điểm kiểm thử | `UI-1` đạt 5/5 ca đã chạy; hai kịch bản bổ sung đạt trên ab4afec tại Mục 4.5 |

### 1.2. Môi trường thực thi phiên đối soát Live thật — Đợt 1 (`04ec7c0`, Backend & STOMP)

- **Thời điểm thực thi phiên live Đợt 1:** `2026-11-27 14:13:19–14:13:27 +07:00` (`2026-11-27T07:13:19Z–07:13:27Z`).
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
- **Thành phần giả lập phạm vi hẹp ngoài 4 dịch vụ mục tiêu ở Đợt 1 (ghi rõ để minh bạch):**
  - Dịch vụ lân cận `auth-service` (`/api/auth/me`), `user-service` (`/internal/users/relationship`, `/api/users/{id}/friends/ids`), `media-service` (`/api/media/{id}`) chạy qua HTTP stub điều khiển được (`127.0.0.1:18099`) nhằm bật/tắt động quan hệ `friends` và `blocked` trong kịch bản `AC1-3`, `AC3-1`, `AC4-1`.
  - Presence Redis của `chat-service` dùng RESP server cục bộ (`127.0.0.1:16379`) cho sự kiện `SessionConnectedEvent`/`SessionDisconnectEvent`.

### 1.3. Môi trường thực thi phiên đối soát UI Live thật — Đợt 2 (`691270b`, `UI-2 / PB-35`)

- **Thời điểm thực thi phiên UI live Đợt 2:** `2026-11-28 08:27:23–08:27:43 +07:00` (`2026-11-28T01:27:23Z–01:27:43Z`).
- **Runtime & Trình duyệt thật:** Windows x64, OpenJDK `21.0.10`, Apache Maven `3.9.15`, Spring Boot `3.3.4`, Node.js `24`, Next.js `16.4.3` (production build `next build --webpack` + `next start` tại `http://127.0.0.1:3410`), Google Chrome headless thật điều khiển qua CDP (hồ sơ cô lập độc lập cho từng tài khoản, bật `Network.enable` để ghi trực tiếp HTTP response và STOMP wire frame).
- **Cấu hình nối thẳng Backend thật (KHÔNG dùng `backend-fixture.mjs` hay bất kỳ HTTP stub nào):**
  - `GATEWAY_UPSTREAM=http://127.0.0.1:18180` (Next.js rewrite `/api/*` tới `api-gateway` thật).
  - `NEXT_PUBLIC_WS_BASE_URL=http://127.0.0.1:18180` (Chrome mở WebSocket trực tiếp tới `ws://127.0.0.1:18180/ws/websocket` và `/ws-notifications/websocket` với `Origin: http://127.0.0.1:3410`).
- **Hạ tầng CSDL, Cache & Broker thật:**
  - **PostgreSQL `16.2`** (`127.0.0.1:55438`): 5 CSDL thật `auth_db` (Flyway `V1`–`V3`), `user_db`, `post_db` (Flyway `V1`–`V8`), `fanpage_db`, `reaction_db`.
  - **MongoDB `7.0.14`** (`127.0.0.1:27138`): `chat_db` (`auto-index-creation=true`) và `notification_db`.
  - **Apache Kafka `3.7.0` (KRaft mode)** (`127.0.0.1:19093`): đồng bộ thật sự kiện `user-registered` (`auth-service` → `user-service`), `message-events`, `chat-request-events`, `page-events`.
  - **Redis `8.10.3`** (`127.0.0.1:16380`): dùng trực tiếp bởi `api-gateway` (`RedisRateLimiter`), `auth-service`, `chat-service` (presence), `feed-service`.
- **9 microservice Spring Boot thật chạy đồng thời (`127.0.0.1:18180..18194`):**
  - `api-gateway` (`18180`), `auth-service` (`18181`), `user-service` (`18182`), `post-service` (`18184`), `reaction-service` (`18186`), `fanpage-service` (`18190`), `chat-service` (`18192`), `notification-service` (`18193`), `feed-service` (`18194`).
  - Toàn bộ đăng ký/đăng nhập tài khoản, tạo quan hệ kết bạn, duyệt Official Fanpage, mở hội thoại, gửi/nhận/chấp nhận/từ chối `ChatRequest`, nhắn tin STOMP 2 chiều, Block trên trang `/profile/{id}` và từ chối JWT hết hạn đều đi qua dịch vụ thật 100%. (Duy nhất bản ghi `Place A` chuẩn trong `post_db.places` được seed trước để `fanpage-service` gọi thật `GET /api/places/{placeA}` khi xác minh & duyệt Official Fanpage.)

### 1.4. Phân tách loại hình kiểm thử (tuân thủ AC5)

| Nhóm kiểm thử | Loại thực thi | Phạm vi chứng minh | Lưu ý trung thực |
|---|---|---|---|
| Đợt 1 — Phiên E2E Backend & STOMP (`AC1-1`..`AC4-5`, 26 ca) | **Backend/STOMP Live thật** (Real Gateway + Real Services + Postgres 16.2 + MongoDB 7.0.14 + Kafka 3.7.0 + STOMP 1.2) | Bằng chứng live Backend cho AC1–AC4 | Không dùng mock cho 4 dịch vụ mục tiêu, không dùng fixture UI |
| Đợt 2 — Phiên E2E Giao diện `UI-2` (`UI2-1`..`UI2-6`, 6 ca) | **UI Live thật** (Real Chrome + Real Next.js build + Real Gateway + 9 Real Spring Boot services + Postgres 16.2 + MongoDB 7.0.14 + Kafka 3.7.0 + Redis 8.10.3 + STOMP 1.2) | Bằng chứng UI live cho `#78 PB-35` (AC3, AC4, AC5) và xác minh commit `a98dd8f` | 0 fixture, 0 mock service; ghi nhận trung thực cả 1 phát hiện UX sau `F5` ở `UI2-5` |
| Bộ JUnit DB/STOMP mới (Đợt 1) | **Tích hợp thật** (Real PostgreSQL 16.2 / Real MongoDB 7.0.14 / Real Netty Gateway + Real Tomcat STOMP) | Hồi quy tự động Backend chạy lặp được | Các ca MongoDB gắn `@EnabledIfEnvironmentVariable(RUN_NATIVE_MONGO_TESTS=true)` để CI xanh 100% |
| `Pb37ChatWebSocketSecurityGuardTest` & Unit/Fixture `frontend-web` (`lint`, `typecheck`, `test:unit`, `build`, `run_connected.py`) | **Unit / Fixture (`live_java: false`)** | Kiểm tra hợp đồng giao diện & chốt chặn tầng guard | Ghi tách bạch riêng tại Mục 5; **tuyệt đối không dùng làm bằng chứng live** |
| Đợt 3 — `UI-1` (#76 PB-33) | Chrome + Next.js + Gateway/Fanpage/Post thật cục bộ | 5/5 ca quản lý Fanpage trên commit `21b34bb` | Redis phụ trợ giả lập; chưa phủ upload đổi chi nhánh và nháp sau hết phiên. Môi trường và bằng chứng tại Mục 4.4; hai ca kiểm thử lại trên ab4afec tại Mục 4.5. |

---

## 2. Bảng tổng hợp kết quả theo tiêu chí chấp nhận (AC1–AC5)

| AC | Nội dung tiêu chí | Ca Backend/STOMP Live (Đợt 1) | Ca UI Live (Đợt 2 và Đợt 3) | Ca Tự động (JUnit / Unit / Fixture) | Trạng thái tổng |
|---|---|---|---|---|---|
| **AC1** | Xác minh Fanpage đúng Place (chưa duyệt, đúng Place A, sai Place B, user thường) | `9/9` **PASS** (`AC1-1`..`AC1-9`) | `UI2-4` có tạo và duyệt Fanpage. `UI1-1`, `UI1-3`, `UI1-4` đạt trên `21b34bb` | JUnit Postgres **PASS** | **PASS (Backend Live)** |
| **AC2** | Bảo vệ quyền sở hữu (`OWNER` vs `ADMIN`/`EDITOR` vs User thường, cấm sửa REVIEW khách hàng & trường chuẩn Place) | `6/6` **PASS** (`AC2-1`..`AC2-6`, gồm 16/16 lệnh thử sửa REVIEW) | UI1-2/UI1-4 đạt trên 21b34bb; UI1-R1 đạt trên ab4afec (Media response stub, Mục 4.5) | JUnit Postgres **PASS** | **PASS (Backend Live)** / UI-1 đã có kiểm thử lại lỗi upload trên ab4afec; chờ review chéo |
| **AC3** | Chat live smoke trên WebSocket STOMP thật (Friend, người lạ Reject/Accept, Fanpage Official, reconnect không lặp) | `6/6` **PASS** (`AC3-1`..`AC3-6`) | `4/4` **PASS** (`UI2-1`, `UI2-2`, `UI2-3`, `UI2-4` — gồm xác minh `a98dd8f`) | JUnit Live STOMP **PASS**; `frontend-web` Unit `116/116` & Fixture `13/13` **PASS** | **PASS (Backend Live + UI-2 Live)** |
| **AC4** | Block & token WebSocket không hợp lệ / hết hạn / giả mạo & chặn STOMP vượt quyền | `5/5` **PASS** (`AC4-1`..`AC4-5`) | `2/2` **PASS** (`UI2-5` *(kèm 1 ghi nhận UX không chặn sau F5)*, `UI2-6`) | JUnit Gateway/STOMP Guard **PASS**; `frontend-web` Unit & Fixture **PASS** | **PASS (Backend Live + UI-2 Live)** |
| **AC5** | Biên bản đối soát Pass/Fail/Blocked theo actor, tách bạch Live vs Unit/Fixture, kèm response & log STOMP | `26/26` **PASS**, `0` FAIL | `6/6` **PASS** (`UI-2` trên `691270b`); `5/5` ca UI-1 đã chạy **PASS** trên `21b34bb`, không phủ upload đổi chi nhánh và mất nháp; UI1-R1/R2 được chạy riêng, 2/2 PASS trên ab4afec tại Mục 4.5 | Backend JUnit `512/512` (full) · Frontend Unit `116/116` · Fixture `13/13` (tách bạch) | **Có bằng chứng Backend, UI-2, 5 ca UI-1 cũ và 2 ca kiểm thử lại**; ghi riêng commit và giới hạn Media, chờ review chéo (`Refs #81`) |

---

## 3. Chi tiết kết quả thực thi Đợt 1 — Backend API & Live STOMP (`04ec7c0`)

Dữ liệu thực thể tạo ra trong phiên live Đợt 1 (PostgreSQL `16.2` trên `127.0.0.1:55437`):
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

**Trích xuất STOMP wire frame thật từ phiên live Đợt 1 (`AC3-1`, `AC3-4`, `AC3-5`):**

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

**Trích xuất STOMP error frame & HTTP 401 handshake thật Đợt 1 (`AC4-1`, `AC4-2`, `AC4-3`):**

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

### 3.5. Kiểm chứng trạng thái CSDL PostgreSQL 16.2 sau phiên live Đợt 1

Truy vấn trực tiếp trên PostgreSQL `16.2` (`127.0.0.1:55437`) ngay sau khi kết thúc 26 ca live Đợt 1:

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

## 4. Chi tiết kết quả thực thi Đợt 2 — Kiểm thử giao diện Live thật `UI-2` (`691270b`, `PB-35`)

### 4.1. Thực thể & tài khoản thử tạo thật trên hệ thống backend Đợt 2

Toàn bộ tài khoản được đăng ký qua `POST /api/auth/register` (`auth-service` → Kafka `user-registered` → `user-service` tạo hồ sơ trên `user_db`), kết bạn qua `/api/users/{id}/friend-request` & `/accept`, và Fanpage Official được tạo + xác minh + Admin phê duyệt qua `/api/pages` + `/api/pages/{id}/verifications` + `/approve`:

- **Platform Admin:** `29507912-ca9e-477d-a500-1c0d5a9a9aad` (`admin@pb37.test`, bootstrap qua `/internal/auth/bootstrap-admin`)
- **User A (Friend):** `b0b76079-914f-493e-8b84-83cc03d72d97` (`usera@pb37.test`, *Nguyễn Minh Anh*) — đã kết bạn thật với User B (`friendshipId=62b56087-de57-4743-8480-ae257670bf74`)
- **User B (Người nhận chính):** `e0c9fc4f-55a7-4609-91be-12a594d59202` (`userb@pb37.test`, *Trần Bảo Bình*)
- **Stranger C (Người lạ — Reject):** `6e95246f-9450-4581-a8ec-7a1f72e189e5` (`strangerc@pb37.test`, *Lê Văn Cường*)
- **Stranger D (Người lạ — Accept → Block):** `962d8d3d-b9d9-4351-9071-714abd169bd2` (`strangerd@pb37.test`, *Phạm Thị Dung*)
- **Fanpage Owner (Quản trị viên ẩn danh):** `dd2070a9-5f1e-42ba-a6be-e9b15c8f9dd5` (`ownerpage@pb37.test`, *Quản Trị Viên Ẩn Danh*)
- **Place A (`ACTIVE`, `cafe`):** `27fa3542-70ad-4839-9a26-effe42494941` (*Quán Cà Phê Phố Cổ Chi Nhánh 1*)
- **Official Fanpage Place A (`APPROVED`):** `1846b150-216e-4a35-894c-f7cc6e301a34` (*Quán Cà Phê Phố Cổ Official*, `verificationId=19b2f302-d171-4e6e-9924-38e7ed8f9dbd`)

### 4.2. Bảng đối soát chi tiết `UI2-1`..`UI2-6` (Trình duyệt Chrome thật + Backend & STOMP thật)

| Case ID | Actor | Kịch bản / Hành động UI | Loại thực thi | Expected | Actual (HTTP / STOMP / DOM thực tế) | Trạng thái |
|---|---|---|---|---|---|---|
| `UI2-1` | `User A` ↔ `User B` (Friend) | Đăng nhập thật qua `/login` trên 2 profile Chrome độc lập → mở `/messages/{id}` → A gửi tin M1, B trả lời M2 qua STOMP live → B tải lại trang (`F5`) để STOMP reconnect → A gửi tiếp M3 | **UI Live thật** | Cả hai kết nối STOMP `1.2` (`CONNECTED` + `SUBSCRIBE` 3 queue); M1/M2 hiện realtime không cần tải lại; sau `F5` giữ nguyên `2` tin không lặp; M3 sau reconnect chỉ nhận đúng `1` STOMP frame và hiện đúng `1` bong bóng (tổng `3`), `0` lỗi JS | A & B đều nhận `CONNECTED user-name:<id>`; M1 & M2 hiện realtime trên cả 2 trình duyệt; sau `F5` trên B `total=2 (m1=1, m2=1)`; sau reconnect B nhận đúng `1` frame STOMP cho M3 (`total=3, m1=1, m2=1, m3=1`); `exceptionsA=[]`, `exceptionsB=[]` | **PASS** |
| `UI2-2` | `Stranger C` → `User B` | C mở `/messages/{userB}` → xác minh composer khóa & REST từ chối → bấm `Send message request` → B đang mở `/messages` thấy yêu cầu đến live → mở chi tiết yêu cầu → bấm `Decline` | **UI Live thật** | Composer C khóa (`disabled=true`, `data-locked="true"`), REST `POST /api/chat/conversations` trả `403 CHAT_REQUEST_REQUIRED`; B nhận push STOMP `PENDING`, hiện đúng trong hộp *Message requests* với badge `1`, tách biệt khỏi danh sách hội thoại chính; trang chi tiết không có composer; sau `Decline` yêu cầu biến mất, không tạo hội thoại, C vẫn bị `403` và khóa composer | `dmBefore=403/CHAT_REQUEST_REQUIRED`; C thấy `[data-testid="chat-request-pending"]` & `[data-testid="chat-request-sent"]`; B nhận STOMP `PENDING` (`id=c9dc86be...`), badge=`"1"`, `inMainList=false`, detail `hasComposer=false`; sau `Decline`: `reqCount=0`, `badge=null`, `inMainList=false`, `dmAfter=403/CHAT_REQUEST_REQUIRED`, C vẫn khóa | **PASS** |
| `UI2-3` | `Stranger D` ↔ `User B` | D gửi yêu cầu từ `/messages/{userB}` → B nhận live trong hộp yêu cầu, mở chi tiết và bấm `Accept` → D & B nhắn tin 2 chiều qua STOMP | **UI Live thật** | B chuyển sang `/messages/{strangerD}`, yêu cầu rời hộp yêu cầu và xuất hiện trong danh sách hội thoại chính; D nhận push STOMP `ACCEPTED` và tự mở khóa composer không cần `F5`; tin nhắn 2 chiều đến realtime | Request `599f5afe...` rời inbox (`reqRemaining=0`), `inMainList=true`; D nhận frame `ACCEPTED` (`conversationId="dm:962d8d3d...:e0c9fc4f..."`) và composer mở khóa live; tin D→B và B→D đều hiện `1` bong bóng realtime trên cả hai màn hình | **PASS** |
| `UI2-4` | `Official Fanpage` (`ownerPage`) ↔ `User B` *(xác minh commit `a98dd8f`)* | Official Fanpage gửi `ChatRequest` tới B → B kiểm tra danh tính trong hộp yêu cầu & chi tiết → bấm `Accept` → kiểm tra danh sách hội thoại, ô tìm kiếm theo tên Fanpage, tải lại (`F5`) trực tiếp trên `/messages/{fanpageId}` → trao đổi STOMP 2 chiều | **UI Live thật** | STOMP push `PENDING` có `senderId=null`, `fanpageId=1846b150...`; toàn bộ UI B chỉ hiện `"Quán Cà Phê Phố Cổ Official"` (tuyệt đối không lộ tên `"Quản Trị Viên Ẩn Danh"` hay userId manager); danh sách hội thoại + bộ lọc tìm kiếm `"Phố Cổ"` khớp đúng tên Fanpage; `F5` trên `/messages/{fanpageId}` không gọi `/api/users/{fanpageId}` (`0` lỗi `404` / toast giả — xác minh `a98dd8f`); STOMP 2 chiều chạy chuẩn với `senderId=fanpageId` | `requestPushBody.senderId=null`, `leaksManagerName=false`, `leaksManagerId=false`; header & sidebar đều hiện `"Quán Cà Phê Phố Cổ Official"` + `"Fanpage conversation"`; tìm `"Phố Cổ"` khớp `1/1`; sau `F5` `reloadBadUserProfileCalls=[]`, `reloadToasts=[]`; tin từ Fanpage hiện nhãn `"Quán Cà Phê Phố Cổ Official"` (không có `actingUserId`), tin B gửi tới manager nhận realtime qua STOMP | **PASS** |
| `UI2-5` | `User B` Block `Stranger D` | B mở `/profile/{strangerD}` bấm nút `Block` trên UI → D (đang mở sẵn `/messages/{userB}`) thử gửi tin STOMP → kiểm chứng REST `POST /api/chat/conversations` → D tải lại trang (`F5`) trên `/messages/{userB}` | **UI Live thật** | Backend từ chối STOMP qua `/user/queue/errors` (`403 BLOCKED`) và REST (`403 BLOCKED`); UI D giữ nguyên bản nháp, hiện cảnh báo chặn, chuyển sang trạng thái bị chặn và khóa composer, không hiện bong bóng đã gửi ở cả D lẫn B; sau `F5` backend vẫn chặn `403` và không mở composer cho gửi tin | STOMP `/user/queue/errors` trả `status=403, code="BLOCKED"`; D giữ nguyên draft, alert `"Không thể nhắn tin vì một trong hai bên đã chặn người kia. Tin chưa được gửi."`, `[data-access="blocked"]`, `refusedBubbleCount=0` trên cả D & B; REST trả `403 BLOCKED`; sau `F5`: `GET /api/users/{userB}` trả `403` (`"This profile is not accessible due to block settings"`), UI báo lỗi block, `hasComposer=false`, `0` tin gửi/lọt *(xem Ghi nhận UX #3 ở Mục 6 về màn hình fallback `"Conversation not found"` sau F5)* | **PASS** *(AC4 đạt; ghi nhận 1 điểm UX không chặn)* |
| `UI2-6` | Token JWT hết hạn / bị sửa sai (`User A` / ẩn danh) | (a) Handshake WS `ws://127.0.0.1:18180/ws/websocket` với JWT hết hạn 120s & JWT sửa chữ ký (cả probe trực tiếp & `new WebSocket()` trong Chrome); (b) Nạp JWT hết hạn + refresh token sai vào `sessionStorage` rồi vào `/messages/{userB}`; (c) Phiên đang mở của A bị hết hạn token + `F5` | **UI Live thật** | `api-gateway` từ chối handshake WS bằng `HTTP 401 UNAUTHENTICATED`, Chrome đóng socket ngay (`opened=false`); API trả `401`, UI xóa phiên và điều hướng về `/login`, `0` phiên STOMP `CONNECTED`, không rò rỉ bất kỳ tin nhắn nào | `expired_jwt` & `tampered_jwt` đều bị `api-gateway` chặn `HTTP 401` (`code="UNAUTHENTICATED"`), Chrome WS `opened=false, code=1006`; cả 2 kịch bản UI (seed mới & phiên đang đăng nhập) đều nhận `HTTP 401`, `sessionCleared=true`, chuyển sạch về `/login`, `expiredStompConnectedCount=0`, `leaksMsg=false`, `bubbleCount=0` | **PASS** |

### 4.3. Trích xuất STOMP wire frame & HTTP response thật thu trực tiếp từ Chrome CDP (Đợt 2)

```text
// UI2-1: Frame CONNECTED, SEND và MESSAGE thật ghi nhận qua Chrome CDP trên ws://127.0.0.1:18180/ws/websocket
CONNECTED
version:1.2
heart-beat:0,0
user-name:b0b76079-914f-493e-8b84-83cc03d72d97

^@

SEND
destination:/app/chat.send
content-type:application/json
content-length:202

{"conversationId":"dm:b0b76079-914f-493e-8b84-83cc03d72d97:e0c9fc4f-55a7-4609-91be-12a594d59202","content":"Xin chào Bình qua STOMP thật #1","clientMessageId":"f6d66d1a-deb3-4dd9-b037-dd861c2036b1"}^@

MESSAGE
destination:/user/queue/messages
content-type:application/json
subscription:user-events
message-id:301cdd15-8e78-d0f8-de89-fec7a21a2044-3
content-length:373

{"id":"952be4d5-9c69-4e22-8952-b0112c5b4740","conversationId":"dm:b0b76079-914f-493e-8b84-83cc03d72d97:e0c9fc4f-55a7-4609-91be-12a594d59202","senderId":"b0b76079-914f-493e-8b84-83cc03d72d97","content":"Xin chào Bình qua STOMP thật #1","mediaUrl":null,"storyReplyId":null,"storyReplyPreviewUrl":null,"sentAt":"2026-11-28T01:27:30.561619100Z","readBy":[],"deleted":false}^@
```

```text
// UI2-4: STOMP push PENDING (senderId=null) & tin nhắn Official Fanpage (senderId=fanpageId, không có actingUserId)
MESSAGE
destination:/user/queue/chat-requests
content-type:application/json
subscription:user-events-1

{"id":"67bc7bab-766f-4787-9fb5-b8bf38fee386","senderId":null,"fanpageId":"1846b150-216e-4a35-894c-f7cc6e301a34","recipientId":"e0c9fc4f-55a7-4609-91be-12a594d59202","status":"PENDING","conversationId":null,"createdAt":"2026-11-28T01:27:37.049351200Z","respondedAt":null}^@

MESSAGE
destination:/user/queue/messages
content-type:application/json
subscription:user-events
message-id:63d547d4-d98f-23a2-a781-6f5d32287a02-29
content-length:400

{"id":"73a27253-f676-4c33-8212-a52b7b8b9b31","conversationId":"dm-page:1846b150-216e-4a35-894c-f7cc6e301a34:e0c9fc4f-55a7-4609-91be-12a594d59202","senderId":"1846b150-216e-4a35-894c-f7cc6e301a34","content":"Quán Cà Phê Phố Cổ Official xin chào quý khách!","mediaUrl":null,"storyReplyId":null,"storyReplyPreviewUrl":null,"sentAt":"2026-11-28T01:27:38.345895300Z","readBy":[],"deleted":false}^@
```

```text
// UI2-5: STOMP /user/queue/errors trả 403 BLOCKED cho trình duyệt Stranger D sau khi User B bấm Block
MESSAGE
destination:/user/queue/errors
content-type:application/json
subscription:user-events-2
message-id:75a88f18-3458-3606-bbd7-29133cddb6dd-33
content-length:231

{"conversationId":"dm:962d8d3d-b9d9-4351-9071-714abd169bd2:e0c9fc4f-55a7-4609-91be-12a594d59202","clientMessageId":"0032145f-c550-4a47-a3c4-53583309004f","status":403,"code":"BLOCKED","message":"A block exists between these users"}^@

// UI2-6: HTTP 401 từ api-gateway khi trình duyệt mở WebSocket bằng JWT hết hạn / bị sửa
HTTP/1.1 401 Unauthorized
{"success":false,"code":"UNAUTHENTICATED","message":"Missing or invalid access token","traceId":"e931c4cd-0676-4585-a648-c6048ba8df0a","timestamp":"2026-11-28T01:27:40.812785900Z"}
```

### 4.4. Đợt 3 — Kiểm thử giao diện quản lý Fanpage (`UI-1`, `21b34bb`)

- **Phiên kiểm thử.** Ngày 29/11/2026, giao dịch ca UI ghi từ `14:54:41` đến `14:54:46 +07:00`. Mã chạy từ commit `21b34bb8e43fde7e56fe946129024130e3d08289` của PR #114.
- **Môi trường.** Chrome `158.0.8127.38`, Next.js `16.4.3` production build, Node.js `24.15.0`, Spring Boot `3.3.4`, PostgreSQL `16.2` và Kafka `3.7.0`. Giao diện gọi Gateway, Auth, User, Fanpage và Post cục bộ. Redis dùng stub RESP cho hạ tầng phụ trợ. Chat, thông báo và upload nằm ngoài phiên UI-1 này.
- **Dữ liệu thử.** Tạo hai tài khoản qua Auth và một Fanpage qua API. Seed ba Place và ba hồ sơ xác minh `APPROVED`, `PENDING`, `REJECTED` trong PostgreSQL thử. Tài khoản khách đăng REVIEW `FRIENDS` cho chi nhánh A qua API. Hai tài khoản đăng nhập trên hai Chrome profile riêng.

> **Giới hạn kết quả 5/5:** Năm ca UI1-1–UI1-5 trên 21b34bb không bao gồm upload đổi chi nhánh hoặc khôi phục nháp sau hết phiên; UI1-5 chỉ kiểm 409 trong cùng phiên. Hai lỗi được ghi ở [review PR #114](https://github.com/robinson1712/SE347-TSON-social-media-real-time-system/pull/114#issuecomment-7238566539) và PB-60 (FB-PRE-07/FB-PRE-08). Kết quả kiểm thử lại trên ab4afec nằm riêng ở Mục 4.5; không suy ra hai ca đó PASS từ 5 ca cũ.

| Ca | Actor và bước chạy | Kỳ vọng | Kết quả quan sát | Trạng thái |
|---|---|---|---|---|
| `UI1-1` | Owner mở `/fanpage-management` | Chỉ chi nhánh đã duyệt có quyền quản lý. Hồ sơ còn lại hiển thị trạng thái. | `GET /api/pages/me/managed` trả `200`. Danh sách chọn có một chi nhánh, hiển thị hồ sơ `PENDING` và lý do của hồ sơ `REJECTED`. | **PASS** |
| `UI1-2` | Owner thêm khung giờ Thứ 2 `08:00–17:00`, lưu và tải lại | Giờ mở cửa được lưu, dữ liệu chuẩn của Place giữ nguyên. | `PUT /api/places/{id}/self-declared` trả `200`. Sau tải lại, giờ mở `08:00` hiện trên form. API đọc lại trả đúng khung giờ, tên và địa chỉ Place. | **PASS** |
| `UI1-3` | Owner mở REVIEW `FRIENDS`, gửi phản hồi và tải lại | Fanpage đúng chi nhánh thấy tác giả và phản hồi đã lưu. | API trả `accessMode=FULL`, giao diện có liên kết hồ sơ tác giả. `PUT /api/reviews/{id}/fanpage-reply` trả `200`. Phản hồi xuất hiện ngay, sau tải lại vẫn xuất hiện và API đọc lại có `officialReply.content`. | **PASS** |
| `UI1-4` | Khách không thuộc Fanpage mở trực tiếp `/fanpage-management` và thử gửi phản hồi dưới danh nghĩa Fanpage | Giao diện không cấp quyền quản lý. Backend từ chối thao tác. | Giao diện không hiện bộ chọn chi nhánh, form hoặc danh sách quản lý. API trả `403 PERMISSION_DENIED`. | **PASS** |
| `UI1-5` | Owner đang mở form, Place chuyển sang `PERMANENTLY_CLOSED`, sau đó gửi phản hồi mới | Backend từ chối. UI giữ nháp và báo lỗi. | Gateway ghi `409`. UI hiện thông báo chi nhánh đã đóng cửa, giữ nguyên nội dung nhập và không hiện thông báo thành công. | **PASS** |

Hai kịch bản bổ sung (không cộng vào 5 ca PASS trên 21b34bb; kết quả chi tiết tại Mục 4.5):

| Ca | Liên kết | Bước kiểm thử lại và kỳ vọng | Trạng thái |
|---|---|---|---|
| `UI1-R1` | PB-33 AC2 · `FB-PRE-07` · PR #114 | Owner bắt đầu upload ảnh ở chi nhánh A, thử đổi sang B khi ảnh chưa tải xong. UI khóa đổi chi nhánh hoặc bỏ kết quả upload cũ; nháp và dữ liệu lưu của B không chứa ảnh của A. | **PASS trên ab4afec**, ngày 30/11/2026; phạm vi và bằng chứng tại Mục 4.5 |
| `UI1-R2` | PB-33 AC5 · `FB-PRE-08` · PR #114 | Owner nhập nháp tự khai và phản hồi, để phiên hết hạn rồi đăng nhập lại. Đúng tài khoản và chi nhánh khôi phục được cả hai nháp để thử lưu; tài khoản/chi nhánh khác không nhận nhầm nháp. | **PASS trên ab4afec**, ngày 30/11/2026; phạm vi và bằng chứng tại Mục 4.5 |

Log Gateway theo thứ tự `UI1-2/3/5/4` lần lượt ghi `PUT self-declared 200` (`ab4d8cbf`), `PUT fanpage-reply 200` (`1aa6f240`), `PUT fanpage-reply 409` (`705ce6a0`) và `PUT fanpage-reply 403` (`570413a9`).

Bộ unit test `fanpage-management.test.mjs` trên cùng commit đạt **8/8**. Bảng trên ghi riêng kết quả chạy qua trình duyệt và dịch vụ thật. Các ca Backend về Fanpage sai Place và phân quyền `ADMIN`/`EDITOR` nằm ở Mục 3. Phiên UI-1 tập trung vào Owner và khách thường. Xem [commit kiểm thử](https://github.com/robinson1712/SE347-TSON-social-media-real-time-system/commit/21b34bb8e43fde7e56fe946129024130e3d08289) và [PR PB-33](https://github.com/robinson1712/SE347-TSON-social-media-real-time-system/pull/114).

---

### 4.5. Kiểm thử lại hai lỗi UI-1 trên bản sửa `ab4afec`

Ngày **30/11/2026**, lượt `ui1-20261130-000424`, kiểm tra đúng commit `ab4afec1097f9404ce8736a221e58904ee3afd71` của PR #114. Next.js production build ID `OMnjFhLkd5gpv1IvzH7lc`, Chrome headless, Gateway/Auth/User/Post/Fanpage thật, PostgreSQL 16.2 và Kafka 3.7.0 cục bộ; tái sử dụng JAR backend đã đối chiếu. Dữ liệu, profile, cache/build và log đặt trên D. Hai chi nhánh cùng Fanpage đã duyệt cùng quyền Owner/ADMIN được seed trong DB thử; đăng nhập và hết phiên qua Auth thật.

**Phạm vi giả lập:** Redis phụ trợ dùng stub; riêng response upload Media được điều khiển trễ qua HTTP để tái hiện race. R1 kiểm tra cách UI xử lý response upload, không xác minh lưu object storage hoặc pipeline Media thật.

| Ca | Actor và thao tác | Kết quả quan sát | Kết luận |
|---|---|---|---|
| `UI1-R1` | Owner bắt đầu upload ở A; dùng chuột/phím thử chọn B trong lúc upload; sau đó chủ động phát change để ép race và cho HTTP upload hoàn tất | Select `disabled=true`, thao tác người dùng giữ A. Khi ép change sang B, upload trả `201` nhưng B có `photoCount=0` và cảnh báo ảnh thuộc chi nhánh trước. API đọc `photoIds` A/B đều `[]`; kết quả upload cũ không gắn vào B. | **PASS** trên `ab4afec`, upload response có stub như trên |
| `UI1-R2` | Owner nhập giờ mở `08:37` và phản hồi chưa gửi ở A; chờ JWT thật 30 giây với refresh token đã revoke trong auth DB thử; app tự chuyển login, đăng nhập lại; kiểm tra A/B và ADMIN khác cùng Fanpage | Có refresh `401`, chuyển `/login`, đăng nhập thật `200`. Đúng Owner/A khôi phục `08:37` và `PB37 R2 nhap phan hoi chua gui 08:37`, có thông báo khôi phục. Owner/B và ADMIN khác/A không có hai nháp đó. Không seed token hoặc localStorage. | **PASS** trên `ab4afec` |

Minh chứng cục bộ: `D:\SE347-Swarm\pb-37-retest\ui1-20261130-000424\cases.json`, `network.json` và 3 ảnh PNG; script `D:\SE347-Swarm\pb-37-retest\verify_retest.py`. Các lượt trước có lỗi readiness/input/CDP của harness; không dùng chúng làm kết quả sản phẩm. Kết luận dựa trên hai record PASS của lượt cuối và HTTP/DOM thực tế.

Hai lỗi nêu ở review #114 đã được kiểm tra lại trong phạm vi trên. **Không gộp 5 ca `21b34bb` và 2 ca `ab4afec` thành một lượt 7/7 trên cùng build**; chưa chạy lại toàn bộ 5 ca cũ trên `ab4afec`. Issue #81 giữ `Refs #81` để review chéo kết quả theo từng phiên bản.

## 5. Kết quả bộ kiểm thử tự động (Tách bạch rõ khỏi Live thật)

### 5.1. Bộ kiểm thử tự động Maven Backend (JUnit 5 — Đợt 1)

| Module | File kiểm thử mới thêm cho PB-37 | Chế độ thực thi | Tổng test | Pass | Fail | Skip | Kết luận |
|---|---|---|---|---|---|---|---|
| `common-lib` | *(hồi quy)* | Unit | 17 | 17 | 0 | 0 | **PASS** |
| `api-gateway` | `Pb37GatewayWebSocketSecurityTest` (3 test) | Integration (Netty Gateway + WS thật) | 75 | 75 | 0 | 0 | **PASS** |
| `fanpage-service` | `Pb37FanpageVerificationAndRolePostgresTest` (2 test) | Integration (PostgreSQL 16.2 thật) | 55 | 55 | 0 | 0 | **PASS** |
| `post-service` | `Pb37FanpageAcceptancePostgresTest` (2 test) | Integration (PostgreSQL 16.2 + Flyway V1–V8 thật) | 295 | 295 | 0 | 0 | **PASS** |
| `chat-service` (Live Mongo) | `Pb37ChatStompLiveAcceptanceTest` (3 test) + `Pb37ChatWebSocketSecurityGuardTest` (4 test) | Live Tomcat STOMP + MongoDB 7.0.14 (`RUN_NATIVE_MONGO_TESTS=true`) | 70 | 70 | 0 | 0 | **PASS** |
| `chat-service` (CI mode) | `Pb37ChatWebSocketSecurityGuardTest` (4 test chạy trên CI; 9 test Mongo skip an toàn) | Không đặt `RUN_NATIVE_MONGO_TESTS` (mô phỏng GitHub Actions CI) | 70 | 61 | 0 | 9 | **PASS** |

### 5.2. Bộ kiểm thử tự động `frontend-web` (Unit / Fixture — Đợt 2 trên `691270b`)

> **Lưu ý tách bạch (AC5):** Bảng dưới đây là kết quả kiểm tra tĩnh, Unit test và hồi quy trình duyệt chạy trên `tests/backend-fixture.mjs` (`live_java: false`), chỉ phục vụ kiểm soát hồi quy giao diện và **không được dùng làm bằng chứng live** (bằng chứng live nằm riêng ở Mục 3 và Mục 4).

| Lệnh kiểm tra | Loại thực thi | Phạm vi / Ghi chú | Kết quả |
|---|---|---|---|
| `npm run lint` | Static analysis (`eslint src`) | Toàn bộ mã nguồn `frontend-web/src` | **PASS** (0 lỗi) |
| `npm run typecheck` | TypeScript (`tsc --noEmit`) | Kiểm tra kiểu toàn dự án Next.js | **PASS** (0 lỗi) |
| `npm run test:unit` | **Unit** (`node --experimental-strip-types --test tests/*.test.mjs`) | Gồm `chat-requests.test.mjs`, `realtime.test.mjs` và toàn bộ hợp đồng UI | **PASS** (`116/116` test, 0 fail, 0 skip) |
| `npm run build` | Production build (`next build --webpack`) | Biên dịch production Next.js `16.4.3` (10 trang tĩnh + các route động) | **PASS** |
| `python tests/run_connected.py` | **Fixture browser regression** (`backend-fixture.mjs`, `live_java: false`) | Chạy đủ 13 nhóm hồi quy trình duyệt (gồm `test_connected_chat` 7.80s, `test_connected_chat_requests` 3.58s, `test_connected_relationships` 4.31s, `test_connected_places` 5.22s, `test_connected_sprint2_flow` 5.45s...) | **PASS** (`13/13` nhóm) |

---

## 6. Ghi nhận kỹ thuật & phát hiện UX không chặn merge (ngoài phạm vi P0)

Các nhận xét dưới đây không vi phạm tiêu chí chấp nhận đã chốt của AC1–AC5 và được ghi riêng để đội ngũ lưu ý khi tối ưu sau MVP:

1. **Idempotency theo `clientMessageId` phía server khi client chủ động gửi lặp STOMP `/app/chat.send` (Đợt 1):** Hiện `ChatStompController` dùng `clientMessageId` để phản hồi định danh bản nháp bị từ chối trên `/user/queue/errors`, chưa lưu chỉ mục chống trùng `clientMessageId` trong collection `messages`. Kịch bản reconnect không bị lặp hiện được bảo đảm bởi giải phóng phiên STOMP sạch (`ChatStompInboundGuard` + `SimpUserRegistry`) và tải bù lịch sử đối chiếu theo `message.id` duy nhất (đã chứng minh PASS ở `AC3-2`, `Pb37ChatStompLiveAcceptanceTest` và `UI2-1`). Nếu về sau cần chống client tự phát lại cùng 1 frame `/app/chat.send` khi mất mạng giữa chừng, có thể bổ sung unique partial index `(conversationId, senderId, clientMessageId)` ở bước tối ưu sau.
2. **CORS header `X-Fanpage-Id` tại `api-gateway` (Đợt 1):** `GatewayConfig.corsWebFilter` hiện liệt kê `Authorization, Content-Type, Accept, Origin, X-Requested-With, Idempotency-Key, X-Request-Id`. Với kiến trúc Next.js proxy cùng origin (hoặc dùng query param `actingFanpageId` mà `PlaceController`/`FanpagePlaceController` đã hỗ trợ), luồng demo không bị ảnh hưởng; nếu PR `#114` (`#76 PB-33`) gọi cross-origin trực tiếp từ trình duyệt bằng header `X-Fanpage-Id` thì cần bổ sung header này vào `GatewayConfig`.
3. **Trải nghiệm sau khi tải lại trang (`F5`) trên `/messages/{blockedUserId}` khi đối phương đã Block (phát hiện từ phiên UI Live Đợt 2 — `UI2-5`):**
   - **Hiện tượng ghi nhận trực tiếp trên backend thật:** Khi User B chặn Stranger D, `user-service` thực thi đúng PB-63 AC6 trả `HTTP 403` (`"This profile is not accessible due to block settings"`) cho `GET /api/users/{userB}`. Trên `frontend-web`, `MessagesScreen` (`frontend-web/src/components/screens.tsx#L278`) gọi `await loadProfile(name)` trước `openConversation(name)` và hàm `contactOf(name)` phụ thuộc `profileCache`. Vì vậy, khi người bị chặn tải lại trang `/messages/{userB}`, `loadProfile` ném lỗi `403`, khiến khung chat bên phải rơi vào màn hình placeholder `"Conversation not found"` kèm toast `"This profile is not accessible due to block settings"` (trong khi cột trái vẫn hiển thị mục `"Conversation"` của lịch sử cũ từ `GET /api/chat/conversations`), thay vì hiển thị lịch sử cũ ở chế độ chỉ đọc kèm banner `[data-testid="chat-access"][data-access="blocked"]` như lúc chưa `F5`.
   - **Đánh giá không chặn AC4:** Quyền bảo mật và AC4 được thực thi chặt 100% — backend chặn cả STOMP (`403 BLOCKED`) lẫn REST (`403 BLOCKED` và `403` ẩn hồ sơ), giao diện báo rõ lý do bị chặn, không mở ô soạn tin và không gửi/rò rỉ tin nhắn hay hồ sơ của bên chặn. Ghi nhận riêng để cải thiện trải nghiệm đọc lại lịch sử hội thoại sau Block (cho phép mở lịch sử `conversations[name]` với nhãn ẩn danh + banner `blocked` khi `loadProfile` trả `403`) ở lượt tinh chỉnh UI tiếp theo.
