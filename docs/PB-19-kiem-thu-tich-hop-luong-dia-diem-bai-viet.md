# PB-19 — Biên bản đối soát kiểm thử tích hợp Sprint 2: luồng địa điểm → bài viết

Tài liệu ghi nhận kết quả kiểm thử tích hợp end-to-end cho **Issue #35 (PB-19)** trên toàn bộ luồng nghiệp vụ Sprint 2: **Đề xuất địa điểm → Bài chờ (`PENDING_PLACE`) → Quản trị viên duyệt / từ chối / retry → Xung đột REVIEW 30 ngày → Trang chi tiết Place & Đăng SHARE/REVIEW**, kèm bằng chứng API, cơ sở dữ liệu PostgreSQL 16 và log từ backend thật.

---

## 1. Phạm vi, phiên bản mã nguồn và môi trường chạy

### 1.1. Commit cơ sở & các nhánh tiền đề hợp nhất

| Thành phần | PR / Nhánh | Commit SHA | Vai trò trong luồng kiểm thử |
|---|---|---|---|
| Nhánh gốc | `origin/main` | `791aeb4` | Nền tảng Sprint 1 (PB-03, PB-11, PB-12, PB-13, PB-16, PB-18) |
| PB-14 | PR `#51` (`pb-14-trang-chi-tiet-dia-diem-hien-thi-ghim-va-mo-chi-duong-google-maps`) | `b245381` | Trang chi tiết Place `/places/{id}`, ghim read-only, nút **Chỉ đường** Google Maps |
| PB-15 | PR `#53` (`pb-15-quan-tri-vien-duyet-de-xuat-dia-diem-va-xu-ly-bai-cho`) | `4b56e47` | Duyệt/từ chối đề xuất (`POST /api/place-proposals/{id}/decision`), xử lý bài chờ, cooldown 30 ngày, `V6__proposal_decision_and_pending_posts.sql` |
| PB-17 | PR `#54` (`pb-17-form-tao-share-review-voi-che-do-cong-khai-ban-be`) | `cbeef56` | Form tạo SHARE/REVIEW, `PATCH /api/posts/{id}/visibility` (`FRIENDS → PUBLIC`), `GET /api/categories/{id}/attributes`, seed 12 thuộc tính chuẩn SRS §6.1 |
| Hợp nhất tiền đề PB-19 | `pb-19-kich-ban-kiem-thu-tich-hop-sprint-2-luong-dia-diem-bai-viet` | `101c677` | Hợp nhất 3 PR tiền đề, đánh số lại `V7__seed_place_attributes.sql` tránh trùng `V6` giữa PB-15 và PB-17 |

### 1.2. Môi trường thực thi backend thật

- **Thời điểm chạy phiên đối soát:** `2026-11-25 01:48–01:49 +07:00` (`2026-11-24T18:48–18:49Z`).
- **CSDL thật:** PostgreSQL `16.2` (`127.0.0.1:55439`, database `pb19_live_post` và `post_migration_test`), áp dụng đủ 7 migration Flyway (`V1` → `V7`) và xác thực Hibernate `ddl-auto: validate`.
- **Dịch vụ backend thật đang chạy:**
  - `api-gateway` (Spring Boot `3.3.4`, Netty cổng `18080`): bật `JwtAuthenticationFilter` + `JwtTokenProvider` xác thực JWT HS256 thật và loại bỏ `X-User-Id`/`X-User-Roles` giả mạo.
  - `post-service` (Spring Boot `3.3.4`, Tomcat `10.1.30` cổng `18084`): kết nối trực tiếp PostgreSQL 16.2 qua JDBC/Flyway/Hibernate; gọi OpenFeign HTTP tới stub nội bộ cổng `18089` cho các service lân cận (`auth-service`, `media-service`, `user-service`).
- **Frontend & trình duyệt:** Node `24`, Next.js `16.4.3` (production build), Headless Chrome chạy `frontend-web/tests/run_connected.py` (bao gồm kịch bản mới `test_connected_sprint2_flow.py`).
- **Lưu ý phạm vi hạ tầng cục bộ:** Môi trường máy cục bộ không khởi chạy Kafka broker/Redis; các bản ghi sự kiện `POST_CREATED` và `PLACE_PROPOSAL_NOTIFICATION` được kiểm chứng trực tiếp trong bảng `post_outbox` trên PostgreSQL 16.2 của `post-service`, đồng thời việc phát sự kiện đúng 1 lần qua `PostOutboxPublisher` và chống trùng phía `notification-service` được kiểm chứng tự động trong `Sprint2PlaceToPostFlowPostgresTest`, `ProposalPostgresTest` và `NotificationEventListenerTest`.

---

## 2. Bảng tổng hợp kết quả theo tiêu chí chấp nhận (AC1–AC5)

| AC | Tên kịch bản | Số ca kiểm tra | Kết quả | Bằng chứng chính |
|---|---|---|---|---|
| **AC1** | Đề xuất có ảnh và ghim | 3 ca live API (`AC1-1`..`AC1-3`) + FE Chrome + JUnit Postgres | **PASS** | `POST /api/place-proposals` hợp lệ → `201 PENDING` đúng tọa độ; thiếu ảnh → `422 INVALID_PROPOSAL`, bảng `places` = 0 |
| **AC2** | Bài chờ chưa được xuất bản | 9 ca live API (`AC2-1`..`AC2-3g`) + FE Chrome + JUnit Postgres | **PASS** | SHARE & REVIEW gắn `placeProposalId` → `201 PENDING_PLACE`; `batch`, `author`, `search`, `places` rỗng; khách/người lạ nhận `404`; `post_outbox` = 0 |
| **AC3** | Duyệt, từ chối và retry | 13 ca live API (`AC3-0a`..`AC3-10`) + FE Chrome + JUnit Postgres | **PASS** | User thường bị `403`; Admin duyệt tạo đúng 1 Place & publish 2 bài; retry cùng key trả bản sao `200`, quyết định khác key trả `409 PROPOSAL_ALREADY_DECIDED`; từ chối `DISCARDED` bài; `post_outbox` không nhân đôi |
| **AC4** | Review chờ xung đột 30 ngày | 11 ca live API (`AC4-1`..`AC4-9`) + FE Chrome + JUnit Postgres | **PASS** | Duyệt đề xuất trùng gắn `targetPlaceId` → REVIEW xung đột thành `DISCARDED` (`REVIEW_COOLDOWN` + `retryAt`), không tự xuất bản sau 30 ngày; SHARE đi kèm `PUBLISHED` bình thường, nâng quyền `FRIENDS → PUBLIC` (`200`), hạ `PUBLIC → FRIENDS` bị chặn (`409`) |
| **AC5** | Kết quả chạy có thể đối soát | 40/40 live HTTP calls + dump SQL PostgreSQL 16.2 + log JVM | **PASS** | Toàn bộ input, actor, expected, actual, JSON response, truy vấn DB và log backend được lưu đầy đủ tại tài liệu này |

---

## 3. Chi tiết từng ca kiểm thử & bằng chứng backend thật

### 3.0. Kiểm tra tiền đề qua `api-gateway` (`PRE-1`, `PRE-2`)

| Mã ca | Actor | Input | Expected | Actual | Status |
|---|---|---|---|---|---|
| `PRE-1` | `guest` (kèm header giả mạo `X-User-Id: admin-1`, `X-User-Roles: ADMIN`) | `GET /api/categories` | `200 OK`, trả đúng 3 danh mục MVP; gateway tước header danh tính giả | `200 OK`, `data` gồm `cafe`, `fashion-store`, `restaurant-food` | **PASS** |
| `PRE-2` | `guest` | `GET /api/categories/cafe/attributes` | `200 OK`, trả 4 thuộc tính chuẩn SRS §6.1 đã seed ở `V7` | `200 OK`, gồm `drink-quality`, `quiet-space`, `service-quality`, `study-work-friendly` | **PASS** |

---

### 3.1. AC1 — Đề xuất có ảnh và ghim

| Mã ca | Actor | Input | Expected | Actual | Status |
|---|---|---|---|---|---|
| `AC1-1` | `user-proposer` (`USER`) | `POST /api/place-proposals` (`Idempotency-Key: live-pb19-ac1-valid`) đủ tên `"Cà Phê Bách Khoa PB-19"`, `primaryCategoryId="cafe"`, `secondaryCategoryIds=["restaurant-food"]`, `imageIds=["img-live-place-1"]`, `address="268 Lý Thường Kiệt, Quận 10, TP.HCM"`, `latitude=10.77351234`, `longitude=106.65987654` | `201 Created`, `status="PENDING"`, `placeId` không có, tọa độ giữ chính xác `10.77351234, 106.65987654` | `201 Created`, `id="f2bae265-7fee-4536-a85b-f034d839cd3f"`, `status="PENDING"`, đúng tọa độ và ảnh | **PASS** |
| `AC1-2` | `user-proposer` (`USER`) | `POST /api/place-proposals` (`Idempotency-Key: live-pb19-ac1-missing-img`) thiếu ảnh (`imageIds: []`) | Bị từ chối `422 Unprocessable Entity` (`code="INVALID_PROPOSAL"`), không ghi vào `place_proposals` hay `places` | `422 Unprocessable Entity`, `code="INVALID_PROPOSAL"`, `"Cần tên, lĩnh vực và 1–20 ảnh hợp lệ không trùng"`; không tạo dòng DB mới | **PASS** |
| `AC1-3` | `guest` | `GET /api/places` | `200 OK`, `totalElements=0` (đề xuất chưa duyệt không xuất hiện công khai) | `200 OK`, `content=[]`, `totalElements=0` | **PASS** |

**Bằng chứng HTTP response từ backend thật (`AC1-1` & `AC1-2`):**

```json
// AC1-1: HTTP 201 Created — POST http://127.0.0.1:18080/api/place-proposals
{
  "success": true,
  "message": "OK",
  "data": {
    "id": "f2bae265-7fee-4536-a85b-f034d839cd3f",
    "status": "PENDING",
    "name": "Cà Phê Bách Khoa PB-19",
    "primaryCategoryId": "cafe",
    "secondaryCategoryIds": ["restaurant-food"],
    "imageIds": ["img-live-place-1"],
    "address": "268 Lý Thường Kiệt, Quận 10, TP.HCM",
    "latitude": 10.77351234,
    "longitude": 106.65987654,
    "createdAt": "2026-11-24T18:49:14.185260Z"
  },
  "timestamp": "2026-11-24T18:49:14.201418900Z"
}
```

```json
// AC1-2: HTTP 422 Unprocessable Entity — POST http://127.0.0.1:18080/api/place-proposals (imageIds: [])
{
  "code": "INVALID_PROPOSAL",
  "timestamp": "2026-11-24T18:49:14.219076900Z",
  "message": "Cần tên, lĩnh vực và 1–20 ảnh hợp lệ không trùng",
  "success": false
}
```

---

### 3.2. AC2 — Bài chờ chưa được xuất bản

| Mã ca | Actor | Input | Expected | Actual | Status |
|---|---|---|---|---|---|
| `AC2-1` | `user-proposer` (`USER`) | `POST /api/posts` (`SHARE`, `PUBLIC`, `placeProposalId=f2bae265...`) | `201 Created`, `publishStatus="PENDING_PLACE"`, không có `placeId` | `201 Created`, `postId="730ee42c-d0b4-4f11-a7aa-3f204171cf03"`, `publishStatus="PENDING_PLACE"` | **PASS** |
| `AC2-2` | `user-proposer` (`USER`) | `POST /api/posts` (`REVIEW`, `PUBLIC`, `placeProposalId=f2bae265...`, `authorScore=4`, `attributes=[{drink-quality:5}]`, `mediaIds=["img-live-post-1"]`) | `201 Created`, `publishStatus="PENDING_PLACE"` | `201 Created`, `postId="82d06eed-ea4a-491a-b959-210dc1a517b0"`, `publishStatus="PENDING_PLACE"` | **PASS** |
| `AC2-3a` | `user-proposer` (`USER`) | `GET /api/posts/batch?ids=730ee42c...,82d06eed...` (đường hydrate của `feed-service`) | `200 OK`, `data=[]` (không phát bài chờ ra feed) | `200 OK`, `data=[]` | **PASS** |
| `AC2-3b` | `user-proposer` (`USER`) | `GET /api/posts/author/user-proposer` (hồ sơ tác giả) | `200 OK`, `content=[]`, `totalElements=0` | `200 OK`, `content=[]`, `totalElements=0` | **PASS** |
| `AC2-3c` | `user-stranger` (`USER`) | `GET /api/posts/search?q=PB19` (tìm kiếm bài công khai) | `200 OK`, `content=[]`, `totalElements=0` | `200 OK`, `content=[]`, `totalElements=0` | **PASS** |
| `AC2-3d` | `guest` | `GET /api/places` (danh sách Place công khai) | `200 OK`, `content=[]`, `totalElements=0` | `200 OK`, `content=[]`, `totalElements=0` | **PASS** |
| `AC2-3e` | `guest` | `GET /api/posts/82d06eed-ea4a-491a-b959-210dc1a517b0` | `404 Not Found` (`RESOURCE_NOT_FOUND`) | `404 Not Found`, `code="RESOURCE_NOT_FOUND"` | **PASS** |
| `AC2-3f` | `user-stranger` (`USER`) | `GET /api/posts/730ee42c-d0b4-4f11-a7aa-3f204171cf03` | `404 Not Found` (`RESOURCE_NOT_FOUND`) | `404 Not Found`, `code="RESOURCE_NOT_FOUND"` | **PASS** |
| `AC2-3g` | `user-proposer` (`USER`) | `GET /api/posts/82d06eed-ea4a-491a-b959-210dc1a517b0` | `200 OK`, chỉ chủ bài thấy `accessMode="OWNER_STATE"`, `publishStatus="PENDING_PLACE"` | `200 OK`, `accessMode="OWNER_STATE"`, `publishStatus="PENDING_PLACE"`, `placeProposalId="f2bae265..."` | **PASS** |

**Bằng chứng HTTP response từ backend thật (`AC2-3e` & `AC2-3g`):**

```json
// AC2-3e: HTTP 404 Not Found — Guest đọc bài REVIEW chờ duyệt
{
  "success": false,
  "code": "RESOURCE_NOT_FOUND",
  "message": "Post not found",
  "timestamp": "2026-11-24T18:49:14.625906200Z",
  "details": {}
}
```

```json
// AC2-3g: HTTP 200 OK — Tác giả đọc trạng thái bài chờ duyệt của chính mình
{
  "success": true,
  "message": "OK",
  "data": {
    "postId": "82d06eed-ea4a-491a-b959-210dc1a517b0",
    "postType": "REVIEW",
    "visibility": "PUBLIC",
    "placeProposalId": "f2bae265-7fee-4536-a85b-f034d839cd3f",
    "publishStatus": "PENDING_PLACE",
    "editCount": 0,
    "version": 1,
    "accessMode": "OWNER_STATE"
  },
  "timestamp": "2026-11-24T18:49:14.659564400Z"
}
```

*(Trong `Sprint2PlaceToPostFlowPostgresTest.ac2...`, xác minh thêm ngay trước khi duyệt: `post_outbox` = 0, `published_at IS NULL`, `review_creation_ledger` = 0 và cả `user-friend` lẫn `admin-1` đọc `GET /api/posts/{id}` đều nhận `404`.)*

---

### 3.3. AC3 — Duyệt, từ chối và retry

Tiền điều kiện: Tạo thêm Proposal B (`007598e7-d5e3-4069-98b6-da906656b51e`, `"Quán Sẽ Bị Từ Chối PB-19"`) kèm 1 SHARE (`aebc20de...`) và 1 REVIEW (`aa3e468f...`) ở trạng thái `PENDING_PLACE` (`AC3-0a`, `AC3-0b`, `AC3-0c` đều `201 Created`).

| Mã ca | Actor | Input | Expected | Actual | Status |
|---|---|---|---|---|---|
| `AC3-1` | `user-proposer` (`USER`) | `POST /api/place-proposals/f2bae265.../decision` `{"decision":"APPROVE"}` | `403 Forbidden` (chỉ Admin được duyệt) | `403 Forbidden`, `code="FORBIDDEN"`, `"Chỉ Admin được quyết định đề xuất"` | **PASS** |
| `AC3-2` | `admin-1` (`ADMIN`) | `POST /api/place-proposals/f2bae265.../decision` (`Idempotency-Key: live-pb19-ac3-approve-a`) `{"decision":"APPROVE"}` | `200 OK`, `status="APPROVED"`, sinh 1 `placeId`, xuất bản SHARE & REVIEW 1 lần | `200 OK`, `status="APPROVED"`, `placeId="36f0b190-aae1-468b-888f-d18e9e375596"` | **PASS** |
| `AC3-3` | `admin-1` (`ADMIN`) | Gửi lặp đúng `Idempotency-Key: live-pb19-ac3-approve-a` và payload cũ | `200 OK`, trả nguyên snapshot cũ; không nhân đôi Place, bài viết hay sự kiện outbox | `200 OK`, `data` trùng khớp 100% với `AC3-2`; bảng `places` giữ 1 dòng, outbox giữ nguyên | **PASS** |
| `AC3-4` | `admin-1` (`ADMIN`) | Gửi quyết định mới (`Idempotency-Key: live-pb19-ac3-approve-a-flip`, `REJECT`) sau khi đã duyệt | `409 Conflict` (`PROPOSAL_ALREADY_DECIDED`) | `409 Conflict`, `code="PROPOSAL_ALREADY_DECIDED"`, `"Đề xuất đã được xử lý"` | **PASS** |
| `AC3-5a..c` | `guest` | `GET /api/places/36f0b190...`, `/rating`, `/posts` | `200 OK`, Place có đúng tọa độ `10.77351234, 106.65987654`, `rating=4.0`, `nReview=1`, `totalElements=2` | `200 OK`, khớp đủ tọa độ, `rating=4.0`, `nReview=1`, danh sách gồm đủ `REVIEW` (`82d06eed...`) và `SHARE` (`730ee42c...`) | **PASS** |
| `AC3-6` | `admin-1` (`ADMIN`) | `POST /api/place-proposals/007598e7.../decision` (`Idempotency-Key: live-pb19-ac3-reject-b`) `{"decision":"REJECT","reason":"Ảnh mờ, thiếu biển hiệu"}` | `200 OK`, `status="REJECTED"`, không tạo Place, 2 bài chờ chuyển `DISCARDED` (`PROPOSAL_REJECTED`) | `200 OK`, `status="REJECTED"`, `rejectionReason="Ảnh mờ, thiếu biển hiệu"`, `places` vẫn 1 dòng | **PASS** |
| `AC3-7` | `admin-1` (`ADMIN`) | Retry `REJECT` với cùng `Idempotency-Key: live-pb19-ac3-reject-b` | `200 OK`, replay snapshot cũ, không nhân đôi thông báo outbox | `200 OK`, `data` trùng khớp 100% với `AC3-6`, không thêm bản ghi outbox | **PASS** |
| `AC3-8` | `admin-1` (`ADMIN`) | Gửi quyết định `APPROVE` mới cho đề xuất đã từ chối (`Idempotency-Key: live-pb19-ac3-reject-b-new`) | `409 Conflict` (`PROPOSAL_ALREADY_DECIDED`) | `409 Conflict`, `code="PROPOSAL_ALREADY_DECIDED"` | **PASS** |
| `AC3-9` | `user-proposer` (`USER`) | `GET /api/posts/aa3e468f-f2ed-49a5-9e76-e09b6ca51a08` | `200 OK`, `accessMode="OWNER_STATE"`, `publishStatus="DISCARDED"`, `discardReason="PROPOSAL_REJECTED"` | `200 OK`, khớp nguyên trường `publishStatus="DISCARDED"`, `discardReason="PROPOSAL_REJECTED"` | **PASS** |
| `AC3-10` | `guest` | `GET /api/posts/aebc20de-6d07-417d-ba67-fa59a8a37e29` | `404 Not Found` | `404 Not Found`, `code="RESOURCE_NOT_FOUND"` | **PASS** |

**Bằng chứng HTTP response từ backend thật (`AC3-2`, `AC3-4`, `AC3-9`):**

```json
// AC3-2: HTTP 200 OK — Admin phê duyệt Proposal A
{
  "success": true,
  "message": "OK",
  "data": {
    "id": "f2bae265-7fee-4536-a85b-f034d839cd3f",
    "status": "APPROVED",
    "name": "Cà Phê Bách Khoa PB-19",
    "primaryCategoryId": "cafe",
    "secondaryCategoryIds": ["restaurant-food"],
    "imageIds": ["img-live-place-1"],
    "address": "268 Lý Thường Kiệt, Quận 10, TP.HCM",
    "latitude": 10.77351234,
    "longitude": 106.65987654,
    "createdAt": "2026-11-24T18:49:14.185260Z",
    "placeId": "36f0b190-aae1-468b-888f-d18e9e375596"
  },
  "timestamp": "2026-11-24T18:49:14.812067800Z"
}
```

```json
// AC3-4: HTTP 409 Conflict — Gửi quyết định mới sau khi đã chốt
{
  "code": "PROPOSAL_ALREADY_DECIDED",
  "timestamp": "2026-11-24T18:49:14.847268200Z",
  "message": "Đề xuất đã được xử lý",
  "success": false
}
```

```json
// AC3-9: HTTP 200 OK — Tác giả đọc trạng thái bài chờ sau khi đề xuất bị từ chối
{
  "success": true,
  "message": "OK",
  "data": {
    "postId": "aa3e468f-f2ed-49a5-9e76-e09b6ca51a08",
    "postType": "REVIEW",
    "visibility": "PUBLIC",
    "placeProposalId": "007598e7-d5e3-4069-98b6-da906656b51e",
    "publishStatus": "DISCARDED",
    "editCount": 0,
    "version": 2,
    "accessMode": "OWNER_STATE",
    "discardReason": "PROPOSAL_REJECTED"
  },
  "timestamp": "2026-11-24T18:49:14.989769900Z"
}
```

---

### 3.4. AC4 — Review chờ xung đột 30 ngày & xử lý SHARE đi kèm

Tiền điều kiện: `user-proposer` đã có REVIEW `82d06eed...` (`authorScore=4`) xuất bản trên Place `36f0b190...` trong vòng 30 ngày (`review_creation_ledger.created_at = 2026-11-24T18:49:14.798304Z`). Tác giả tạo tiếp Proposal C (`1f1046c1...`, đề xuất trùng địa điểm) gắn 1 REVIEW chờ (`7cc5855e...`, `authorScore=2`) và 1 SHARE chờ (`990e1841...`, `visibility=FRIENDS`).

| Mã ca | Actor | Input | Expected | Actual | Status |
|---|---|---|---|---|---|
| `AC4-1..3` | `user-proposer` (`USER`) | Tạo Proposal C (`1f1046c1...`), pending REVIEW (`7cc5855e...`), pending SHARE (`990e1841...`, `FRIENDS`) | Cả 3 trả `201 Created`, 2 bài ở trạng thái `PENDING_PLACE` | `201 Created` cho cả 3 bản ghi | **PASS** |
| `AC4-4` | `admin-1` (`ADMIN`) | `POST /api/place-proposals/1f1046c1.../decision` `{"decision":"APPROVE","targetPlaceId":"36f0b190-aae1-468b-888f-d18e9e375596"}` | `200 OK`, `status="APPROVED"`, liên kết vào `placeId="36f0b190..."`, không sinh Place mới | `200 OK`, `placeId="36f0b190-aae1-468b-888f-d18e9e375596"`, bảng `places` vẫn đúng 1 dòng | **PASS** |
| `AC4-5` | `user-proposer` (`USER`) | `GET /api/posts/7cc5855e-82a2-42b6-a5cb-b803d4aa1e61` (REVIEW xung đột) | `200 OK`, `publishStatus="DISCARDED"`, `discardReason="REVIEW_COOLDOWN"`, có `retryAt` = thời điểm review cũ + 30 ngày | `200 OK`, `publishStatus="DISCARDED"`, `discardReason="REVIEW_COOLDOWN"`, `retryAt="2026-12-24T18:49:14.798304Z"` | **PASS** |
| `AC4-6` | `guest` | `GET /api/posts/7cc5855e-82a2-42b6-a5cb-b803d4aa1e61` | `404 Not Found` | `404 Not Found`, `code="RESOURCE_NOT_FOUND"` | **PASS** |
| `AC4-7a` | `user-friend` (`USER`) | `GET /api/posts/990e1841-bd64-496f-905e-6287bbef2a9e` (SHARE đi kèm) | `200 OK`, `publishStatus="PUBLISHED"`, `visibility="FRIENDS"`, `placeId="36f0b190..."` | `200 OK`, `accessMode="FULL"`, `publishStatus="PUBLISHED"`, `visibility="FRIENDS"`, `version=2` | **PASS** |
| `AC4-7b` | `user-stranger` (`USER`) | `GET /api/posts/990e1841-bd64-496f-905e-6287bbef2a9e` | `404 Not Found` (bài `FRIENDS` ẩn với người lạ) | `404 Not Found`, `code="RESOURCE_NOT_FOUND"` | **PASS** |
| `AC4-8a` | `user-proposer` (`USER`) | `PATCH /api/posts/990e1841.../visibility` `{"visibility":"PUBLIC","expectedVersion":2}` | `200 OK`, nâng quyền `FRIENDS → PUBLIC`, `version=3` | `200 OK`, `visibility="PUBLIC"`, `version=3` | **PASS** |
| `AC4-8b` | `user-proposer` (`USER`) | `PATCH /api/posts/990e1841.../visibility` `{"visibility":"FRIENDS","expectedVersion":3}` | `409 Conflict` (`VISIBILITY_DOWNGRADE_NOT_ALLOWED`), giữ nguyên `PUBLIC` | `409 Conflict`, `code="VISIBILITY_DOWNGRADE_NOT_ALLOWED"` | **PASS** |
| `AC4-9` | `guest` | `GET /api/places/36f0b190.../rating` | `200 OK`, `rating=4.0`, `nReview=1` (REVIEW xung đột điểm 2 không ảnh hưởng điểm R) | `200 OK`, `rating=4.0`, `nReview=1` | **PASS** |

**Bằng chứng HTTP response từ backend thật (`AC4-5`, `AC4-8a`, `AC4-8b`):**

```json
// AC4-5: HTTP 200 OK — REVIEW xung đột 30 ngày chuyển DISCARDED kèm lý do và retryAt
{
  "success": true,
  "message": "OK",
  "data": {
    "postId": "7cc5855e-82a2-42b6-a5cb-b803d4aa1e61",
    "postType": "REVIEW",
    "visibility": "PUBLIC",
    "placeProposalId": "1f1046c1-6ded-4ac2-840f-a3908a519077",
    "publishStatus": "DISCARDED",
    "editCount": 0,
    "version": 2,
    "accessMode": "OWNER_STATE",
    "discardReason": "REVIEW_COOLDOWN",
    "retryAt": "2026-12-24T18:49:14.798304Z"
  },
  "timestamp": "2026-11-24T18:49:15.132308200Z"
}
```

```json
// AC4-8b: HTTP 409 Conflict — Chặn hạ quyền PUBLIC -> FRIENDS
{
  "success": false,
  "code": "VISIBILITY_DOWNGRADE_NOT_ALLOWED",
  "message": "Cannot change visibility from PUBLIC to FRIENDS after publication",
  "timestamp": "2026-11-24T18:49:15.225436900Z",
  "details": {}
}
```

*(Ngoài phiên live theo thời gian thực, `Sprint2PlaceToPostFlowPostgresTest.ac4...` còn tiến đồng hồ `MutableClock` qua mốc `retryAt + 5 ngày` và chạy lại `PostOutboxPublisher` để xác nhận bài REVIEW bị `DISCARDED` không bao giờ tự xuất bản về sau; chỉ khi tác giả chủ động gửi `POST /api/posts` mới sau 30 ngày thì bài mới được xuất bản.)*

---

## 4. Bằng chứng trạng thái CSDL PostgreSQL 16.2 & log backend thật (AC5)

### 4.1. Truy vấn trực tiếp PostgreSQL `127.0.0.1:55439/pb19_live_post` sau 40 lời gọi API

```text
=== FLYWAY_SCHEMA_HISTORY ===
1 | post legacy schema                  | t
2 | place review foundation             | t
3 | seed place categories               | t
4 | post media url length               | t
5 | place review integrity              | t
6 | proposal decision and pending posts | t
7 | seed place attributes               | t
(rows=7)

=== PLACES ===
36f0b190-aae1-468b-888f-d18e9e375596 | Cà Phê Bách Khoa PB-19 | cafe | ACTIVE | ACTIVE | 10.77351234 | 106.65987654 | f2bae265-7fee-4536-a85b-f034d839cd3f
(rows=1)

=== POSTS ===
id                                   | type   | privacy | place_id     | place_proposal_id | publish_status | discard_reason    | discard_retry_at              | ver
730ee42c-d0b4-4f11-a7aa-3f204171cf03 | SHARE  | PUBLIC  | 36f0b190-... | null              | PUBLISHED      | null              | null                          | 2
82d06eed-ea4a-491a-b959-210dc1a517b0 | REVIEW | PUBLIC  | 36f0b190-... | null              | PUBLISHED      | null              | null                          | 2
aebc20de-6d07-417d-ba67-fa59a8a37e29 | SHARE  | PUBLIC  | null         | 007598e7-...      | DISCARDED      | PROPOSAL_REJECTED | null                          | 2
aa3e468f-f2ed-49a5-9e76-e09b6ca51a08 | REVIEW | PUBLIC  | null         | 007598e7-...      | DISCARDED      | PROPOSAL_REJECTED | null                          | 2
7cc5855e-82a2-42b6-a5cb-b803d4aa1e61 | REVIEW | PUBLIC  | null         | 1f1046c1-...      | DISCARDED      | REVIEW_COOLDOWN   | 2026-12-25 01:49:14.798304+07 | 2
990e1841-bd64-496f-905e-6287bbef2a9e | SHARE  | PUBLIC  | 36f0b190-... | null              | PUBLISHED      | null              | null                          | 3
(rows=6)

=== REVIEW_ATTRIBUTE_ANSWERS ===
82d06eed-ea4a-491a-b959-210dc1a517b0 | drink-quality | 5
(rows=1)

=== REVIEW_CREATION_LEDGER ===
1 | user-proposer | 36f0b190-aae1-468b-888f-d18e9e375596 | 82d06eed-ea4a-491a-b959-210dc1a517b0 | 2026-11-25 01:49:14.798304+07
(rows=1)

=== POST_OUTBOX ===
event_type                  | aggregate_id | notif_type              | reason_code       | retry_at
POST_CREATED                | 730ee42c-... | null                    | null              | null
POST_CREATED                | 82d06eed-... | null                    | null              | null
PLACE_PROPOSAL_NOTIFICATION | 730ee42c-... | PENDING_POST_PUBLISHED  | null              | null
PLACE_PROPOSAL_NOTIFICATION | 82d06eed-... | PENDING_POST_PUBLISHED  | null              | null
PLACE_PROPOSAL_NOTIFICATION | 36f0b190-... | PLACE_PROPOSAL_APPROVED | null              | null
PLACE_PROPOSAL_NOTIFICATION | aebc20de-... | PENDING_POST_DISCARDED  | PROPOSAL_REJECTED | null
PLACE_PROPOSAL_NOTIFICATION | aa3e468f-... | PENDING_POST_DISCARDED  | PROPOSAL_REJECTED | null
PLACE_PROPOSAL_NOTIFICATION | 007598e7-... | PLACE_PROPOSAL_REJECTED | PROPOSAL_REJECTED | null
PLACE_PROPOSAL_NOTIFICATION | 7cc5855e-... | PENDING_POST_DISCARDED  | REVIEW_COOLDOWN   | 2026-12-24T18:49:14.798304Z
POST_CREATED                | 990e1841-... | null                    | null              | null
PLACE_PROPOSAL_NOTIFICATION | 990e1841-... | PENDING_POST_PUBLISHED  | null              | null
PLACE_PROPOSAL_NOTIFICATION | 36f0b190-... | PLACE_PROPOSAL_APPROVED | null              | null
(rows=12 — đúng 3 POST_CREATED và 9 PLACE_PROPOSAL_NOTIFICATION, 0 bản ghi trùng lặp)
```

### 4.2. Trích lục log thực tế của `post-service` và `api-gateway`

```text
2026-11-25T01:48:57.433+07:00  INFO 15288 --- [post-service] [main] org.flywaydb.core.FlywayExecutor         : Database: jdbc:postgresql://127.0.0.1:55439/pb19_live_post (PostgreSQL 16.2)
2026-11-25T01:48:57.472+07:00  INFO 15288 --- [post-service] [main] o.f.core.internal.command.DbValidate     : Successfully validated 7 migrations (execution time 00:00.019s)
2026-11-25T01:48:57.841+07:00  INFO 15288 --- [post-service] [main] o.f.core.internal.command.DbMigrate      : Successfully applied 7 migrations to schema "public", now at version v7 (execution time 00:00.233s)
2026-11-25T01:49:05.980+07:00  INFO 15288 --- [post-service] [main] o.s.b.w.embedded.tomcat.TomcatWebServer  : Tomcat started on port 18084 (http) with context path '/'
2026-11-25T01:49:06.022+07:00  INFO 15288 --- [post-service] [main] c.socialapp.post.PostServiceApplication  : Started PostServiceApplication in 14.037 seconds

2026-11-25T01:49:06.323+07:00  INFO 17572 --- [api-gateway] [main] o.s.b.web.embedded.netty.NettyWebServer  : Netty started on port 18080 (http)
2026-11-25T01:49:06.409+07:00  INFO 17572 --- [api-gateway] [main] c.s.gateway.ApiGatewayApplication        : Started ApiGatewayApplication in 6.987 seconds
```

---

## 5. Bộ kiểm thử tự động hóa bổ sung trong repository

| Bộ kiểm thử | Đường dẫn | Nội dung kiểm chứng |
|---|---|---|
| Backend E2E trên PostgreSQL 16 | `services/post-service/src/test/java/com/socialapp/post/integration/Sprint2PlaceToPostFlowPostgresTest.java` | 5 ca kiểm thử tích hợp qua `HeaderAuthFilter` + `ProposalController` + `PostController` + `PlaceController` + `CategoryController` + `PostOutboxPublisher` trên schema PostgreSQL 16 thật (Flyway V1–V7 + Hibernate `validate`), phủ đủ AC1–AC4 và luồng Sprint 2 hoàn chỉnh |
| Trình duyệt E2E Chrome (Next.js) | `frontend-web/tests/test_connected_sprint2_flow.py` (đăng ký trong `frontend-web/tests/run_connected.py`) | Chạy Headless Chrome trên bản build production Next.js kiểm chứng đủ AC1–AC4 (gửi đề xuất có ảnh & kéo ghim, chặn thiếu ảnh, tạo SHARE/REVIEW chờ duyệt ẩn khỏi feed/author/places/người khác, duyệt/từ chối/retry, mở trang `/places/{id}` kiểm ghim read-only + URL **Chỉ đường**, và REVIEW xung đột 30 ngày bị `DISCARDED` kèm `retryAt`) |

### Hướng dẫn tái lập kiểm thử cục bộ

```sh
# 1. Backend tích hợp PostgreSQL 16 (chạy cả Sprint2PlaceToPostFlowPostgresTest & toàn bộ suite liên quan)
RUN_NATIVE_POSTGRES_TESTS=true \
POST_TEST_POSTGRES_URL="jdbc:postgresql://127.0.0.1:5432/post_migration_test" \
POST_TEST_POSTGRES_USER="postgres" \
POST_TEST_POSTGRES_PASSWORD="socialapp-ci" \
mvn -B -pl common/common-lib,infra/api-gateway,services/post-service,services/notification-service -am test

# 2. Frontend Next.js & kiểm thử tích hợp trình duyệt Chrome
cd frontend-web
npm ci --no-audit --no-fund
node --test ../infra/no-docker/nextjs/run.test.mjs
npm run lint && npm run test:unit && npm run typecheck
GATEWAY_UPSTREAM=http://127.0.0.1:3399 NEXT_PUBLIC_WS_BASE_URL=http://127.0.0.1:3399 \
NEXT_PUBLIC_GOOGLE_MAPS_API_KEY=test-only-maps-key NEXT_PUBLIC_GOOGLE_MAPS_MAP_ID=test-only-map-id \
npm run build
python -m unittest discover -s tests -p 'test_chrome_startup.py' -v
python tests/run_connected.py
```

## 6. Ghi nhận lỗi / sai lệch phát hiện trong quá trình tích hợp

- **Xung đột số thứ tự migration `V6` giữa PB-15 (#53) và PB-17 (#54):** Hai PR được phát triển song song từ `main` nên cùng đánh số `V6__proposal_decision_and_pending_posts.sql` (PB-15) và `V6__seed_place_attributes.sql` (PB-17). Khi hợp nhất trên nhánh tích hợp PB-19, đã đổi tên migration của PB-17 thành `V7__seed_place_attributes.sql` và cập nhật số lượng migration mong đợi trong `PostMigrationPostgresTest` + `services/post-service/MIGRATION.md`. Cả 7 migration (`V1`–`V7`) chạy sạch không lỗi trên PostgreSQL 16.2 mới lẫn nâng cấp từ schema legacy.
- **Không phát hiện lỗi chức năng chặn nghiệm thu** nào trong luồng AC1–AC5 sau khi hợp nhất PB-14, PB-15 và PB-17.
