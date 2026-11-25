# PB-20 — Rà soát và hợp nhất luồng Place / Proposal / Post

Tài liệu đối soát hợp đồng, kiểm thử tự động, kiểm chứng smoke live trên backend thật và điều kiện hợp nhất cho **Issue #36 (PB-20)** của học phần **SE347**. Bộ ca kiểm thử tích hợp chi tiết của Sprint 2 và bằng chứng từng ca AC1–AC5 thuộc **PB-19** tại [`docs/PB-19-kiem-thu-tich-hop-luong-dia-diem-bai-viet.md`](PB-19-kiem-thu-tich-hop-luong-dia-diem-bai-viet.md) (PR `#57`).

---

## 1. Thành phần hợp nhất trên nhánh tích hợp

Nhánh `pb-20-ra-soat-va-hop-nhat-luong-place-proposal-post` được dựng trên đỉnh tích hợp đầy đủ từ `origin/main` và toàn bộ các nhánh tiền đề Sprint 2 đã qua CI:

| Thành phần | PR / Nhánh | Commit SHA | Nội dung hợp nhất |
| --- | --- | --- | --- |
| Nền tảng Sprint 1 | `origin/main` | `791aeb4` | PB-03, PB-09, PB-10, PB-11, PB-12, PB-13, PB-16, PB-18, PB-51 |
| **PB-14** | PR `#51` (`pb-14-...`) | `b245381` | Trang chi tiết Place `/places/{id}`, ghim read-only, nút **Chỉ đường** Google Maps |
| **PB-15** | PR `#53` (`pb-15-...`) | `4b56e47` | Duyệt/từ chối Proposal (`POST /api/place-proposals/{id}/decision`), xử lý bài chờ, cooldown 30 ngày (`V6`) |
| **PB-17** | PR `#54` (`pb-17-...`) | `cbeef56` | Form SHARE/REVIEW, `PATCH /api/posts/{id}/visibility`, `GET /api/categories/{id}/attributes`, seed 12 thuộc tính (`V7`) |
| **PB-19** | PR `#57` (`pb-19-...`) | `9b5947a` | Đánh số lại `V7__seed_place_attributes.sql`, bộ E2E `Sprint2PlaceToPostFlowPostgresTest`, `test_connected_sprint2_flow.py` và biên bản PB-19 |

---

## 2. Đối chiếu tương thích hợp đồng FE / BE / Gateway / Migration / OpenAPI (AC1)

### 2.1. Bảng đối chiếu hợp đồng dùng chung (`PB-02_OpenAPI.json` `1.0.0-se347-sprint2`)

| Lớp / Hợp đồng | Phạm vi đã đối chiếu | Kết quả |
| --- | --- | --- |
| **OpenAPI (`docs/sprint0/PB-02_OpenAPI.json`)** | 19 path, 24 thao tác (19 `implemented` Sprint 1–2, 5 `planned-sprint-3`); toàn bộ enum `Visibility`, `LegacyPrivacy`, `BusinessStatus`, `RecordStatus`, `ProposalStatus`, `PublishStatus`, `PostType` (`SHARE`/`REVIEW`) và `Error` | **Khớp 100%** — kiểm định Draft 2020-12: `298/298` `$ref`, `18/18` `x-schema-test-cases`, `55/55` ví dụ request/response, `16/16` live HTTP JSON response PASS |
| **Migrations Flyway (`V1`–`V7`)** | `V1` legacy → `V2` foundation → `V3` categories → `V4` media URL length → `V5` integrity & indexes → `V6` proposal decision & discard metadata → `V7` 12 thuộc tính SRS §6.1; Hibernate `ddl-auto: validate` | **Khớp 100%** — nâng cấp sạch từ DB trống (`7` migration) và từ DB legacy (`6` migration sau baseline `V1`), không đụng hàng cũ |
| **`services/post-service`** | `CategoryController`, `PlaceController`, `PostController`, `ProposalController`, `InternalPostAccessController`, `PostPayloadExceptionHandler`, `ProposalExceptionHandler` | **Khớp 100%** — đồng nhất mã lỗi `400/401/403/404/409/422`, header `Idempotency-Key`, `Cache-Control: no-store` |
| **`services/feed-service`** | `PostClient` (`/internal/posts/batch`) & `PostDto` trả ra `GET /api/feed/me` | **Đã đồng bộ** — bổ sung trường tùy chọn `postType`, `placeId`, `version` (`@JsonInclude(NON_NULL)`) để không rơi thông tin Place sau reload feed |
| **`infra/api-gateway`** | `application.yml` (`post-service`, `place-read`, `place-update`), `JwtAuthenticationFilter` (allowlist GET guest có kiểm JWT tùy chọn + tước `X-User-Id`/`X-User-Roles` giả), `GatewayConfig` CORS (`Idempotency-Key`, `PATCH`) | **Khớp 100%** — mọi route Place/Proposal/Category/Post khớp method và rule JWT |
| **`frontend-web`** | `types.ts`, `backend.ts`, `adapters.ts`, `place-post.ts`, `place-proposal.ts`, `social-provider.tsx`, `composer.tsx`, `post-card.tsx`, `place-detail.tsx` | **Khớp 100%** — adapter đọc đồng thời `PostFull`/`PostOwnerState`, `PlacePostEntity` và `LegacyPost` (`placeId=null`, `postType=null`) |

### 2.2. Các điểm lệch nhỏ phát hiện và đã khắc phục trước hợp nhất

1. **Đồng bộ `docs/sprint0/PB-02_OpenAPI.json` với thực thi Sprint 2:**
   - Bổ sung 6 thao tác đã triển khai nhưng còn thiếu trong bản nháp Sprint 0: `GET /api/categories`, `GET /api/categories/{id}/attributes`, `DELETE /api/places/{id}`, `GET /api/place-proposals`, `GET /api/place-proposals/mine`, `GET /api/place-proposals/{id}`.
   - Bổ sung trường `version` vào `PostFull` (trước đó `additionalProperties: false` làm lệch với response thật từ `PlaceLinkedPostService.fullView`), thêm query `postType` + schema `PlacePostEntity` trên `GET /api/places/{id}/posts`, chỉnh `Idempotency-Key` tùy chọn trên `PATCH /api/places/{id}`, và gắn nhãn `x-implementation-status` (`implemented` / `planned-sprint-3`).
2. **Sửa lỗi `feed-service` rơi metadata Place khi tải lại Feed:** `com.socialapp.feed.dto.PostDto` trước đó chưa khai báo `postType`, `placeId`, `version`, khiến bài SHARE/REVIEW mất liên kết Place và nút **Đổi quyền hiển thị** sau khi reload Feed. Đã bổ sung 3 trường tùy chọn với `@JsonInclude(NON_NULL)` và giữ constructor 14 tham số tương thích ngược + bổ sung unit test.
3. **Sửa lỗi `addComment` trên bài gắn Place ở `frontend-web`:** `social-provider.tsx` trước đó đọc `post.authorId` trực tiếp từ `GET /api/posts/{id}` (vốn trả `author.id` theo `PlaceLinkedPostDto`). Đã chuẩn hóa qua `normalizePostDto(...)` và đồng bộ đầy đủ type DTO trong `frontend-web/src/lib/backend.ts`.
4. **Hiển thị nhất quán nhãn & thuộc tính quyền Post legacy `PRIVATE`/`CUSTOM`:** bổ sung `visibilityLabel` (`Chỉ mình tôi` / `Tùy chỉnh`) và `data-post-visibility` (`PRIVATE` / `CUSTOM`) trên `PostCard` để không đánh đồng hoặc ẩn quyền bài legacy.

---

## 3. Kết quả kiểm tra tự động toàn repository (AC2)

| Bộ kiểm tra | Lệnh thực thi | Kết quả |
| --- | --- | --- |
| **Backend Maven (16 module) + PostgreSQL 16.2** | `RUN_NATIVE_POSTGRES_TESTS=true` (`127.0.0.1:55440`) `mvn -B install` | **PASS** — **685/685 test**, `0` fail, `0` error, `0` skip (`post-service` 191, `auth-service` 116, `user-service` 86, `media-service` 56, `fanpage-service` 36, `notification-service` 35, `api-gateway` 31, `chat-service` 29, `comment-service` 27, `feed-service` 25, `reaction-service` 22, `moderation-service` 17, `common-lib` 14) |
| **Next.js runner, lint, typecheck, unit, build** | `node --test ../infra/no-docker/nextjs/run.test.mjs`, `npm run lint`, `npm run typecheck`, `npm run test:unit`, `npm run build` | **PASS** — runner `1/1`, `eslint` sạch, `tsc --noEmit` sạch, unit `63/63`, production build thành công |
| **Trình duyệt Chrome (fixture)** | `python -m unittest discover -s tests -p 'test_chrome_startup.py' -v` & `python tests/run_connected.py` | **PASS** — Chrome startup `8/8`, connected regressions **`8/8` nhóm** (gồm `test_connected_sprint2_flow` phủ PB-19 AC1–AC4 + PB-20 AC5) |
| **Hợp đồng OpenAPI 3.1.1** | Python Draft 2020-12 validator trên `docs/sprint0/PB-02_OpenAPI.json` | **PASS** — `298/298` `$ref`, `18/18` `x-schema-test-cases`, `55/55` ví dụ |
| **Azure deploy scripts** | `python -m unittest discover -s infra/azure/tests -v` | Trên Windows cục bộ `46/48` pass (2 ca `test_release_environment` cần `pwsh` PowerShell 7); xác nhận **48/48 PASS** trên GitHub Actions Ubuntu CI |

---

## 4. Bằng chứng kiểm thử smoke live + reload trên backend thật (AC3)

### 4.1. Cấu hình phiên chạy thật

- **CSDL:** PostgreSQL `16.2` (`127.0.0.1:55440/pb20_live_post`), Flyway áp dụng đủ `V1`–`V7`, Hibernate `ddl-auto: validate`.
- **Backend thật:** `post-service.jar` (`:18184`) + `api-gateway.jar` (`:18180`, bật `JwtAuthenticationFilter` xác thực JWT HS256 thật và routing `/api/posts/**`, `/api/place-proposals/**`, `/api/places/**`, `/api/categories/**` về `post-service`).
- **Frontend & trình duyệt thật:** Next.js `16.4.3` production server (`:3310`, `GATEWAY_UPSTREAM=http://127.0.0.1:18180`) + Headless Chrome. Đường đọc `/api/feed/me` gọi thẳng `post-service` `/internal/posts/batch` trên toàn bộ ID đã commit trong PostgreSQL để kiểm chứng lọc quyền và lọc bài chờ thật.

### 4.2. Kịch bản end-to-end có tải lại trang (`Page.reload`)

| Bước | Diễn biến thực thi trên Chrome & API thật | Kết quả |
| --- | --- | --- |
| 1. Đề xuất & duyệt Place | `user-proposer` đăng nhập UI → `/place-proposals/new` tải ảnh, kéo ghim `(10.77351234, 106.65987654)` tạo Proposal `"Cà Phê Tích Hợp PB-20"` (`2485ae2c...`); tạo thêm Proposal chờ `"Quán Chờ Duyệt PB-20"` (`0e4dd9d1...`). `admin-1` duyệt Proposal 1 → tạo Place `8ce382ce-ef07-429b-a4fc-bffcbccf03c6`. | **PASS** |
| 2. Đăng SHARE/REVIEW & bài chờ | Trên Feed (`/`), `user-proposer` tạo 3 bài gắn Place đã duyệt (`SHARE PUBLIC` `01820dc6...`, `REVIEW PUBLIC` 5★ + `drink-quality=5` `940101ae...`, `SHARE FRIENDS` `f218b812...`) và 1 bài `REVIEW` gắn Proposal 2 chưa duyệt (`1c88317c...` → `PENDING_PLACE`, không vào Feed). | **PASS** |
| 3. **Reload Feed `/` (`proposer`)** | Gọi `Page.reload` trình duyệt thật: cả 3 bài hợp lệ giữ đủ nội dung, quyền xem (`PUBLIC`/`FRIENDS`) và liên kết `📍 Cà Phê Tích Hợp PB-20` (`/places/8ce382ce...`); 2 bài legacy `PRIVATE`/`CUSTOM` giữ nguyên không gắn Place; bài `PENDING_PLACE` vắng mặt hoàn toàn. | **PASS** |
| 4. **Reload `/places/{id}` (`proposer`)** | Mở `/places/8ce382ce...` rồi gọi `Page.reload`: hiển thị đúng tên Place, điểm `5/5`, đánh giá `PB20 Live REVIEW PUBLIC`, ghim read-only (`gmpDraggable=false`), liên kết chỉ đường `https://www.google.com/maps/dir/?api=1&destination=10.77351234%2C106.65987654`; không lộ bài `PENDING_PLACE`. | **PASS** |
| 5. **Reload Feed `/` (`friend` & `stranger`)** | Đăng xuất và đổi tài khoản + `Page.reload`: `user-friend` thấy 2 bài `PUBLIC` + bài `SHARE FRIENDS`, không thấy `PENDING_PLACE` và không thấy legacy `PRIVATE`/`CUSTOM`; `user-stranger` chỉ thấy 2 bài `PUBLIC`, bị ẩn `SHARE FRIENDS` (`GET /api/posts/{id}` → `404`), `PENDING_PLACE` (`404`) và legacy `PRIVATE`/`CUSTOM` (`404`). | **PASS** |
| 6. Đối chiếu OpenAPI & CSDL | `16/16` live HTTP JSON response từ `api-gateway` vượt qua kiểm định Draft 2020-12 theo `PB-02_OpenAPI.json`; dữ liệu trả về khớp 100% bảng đã commit trong PostgreSQL 16.2 (`1` Place, `2` Proposals, `6` Posts gồm `3 PUBLISHED` + `1 PENDING_PLACE` + `2 legacy`, `1` `review_creation_ledger`, `4` `post_outbox` gồm `1 PLACE_PROPOSAL_APPROVED` + `3 POST_CREATED`, `0` outbox cho `PENDING_PLACE`). | **PASS** |

---

## 5. Bằng chứng bảo toàn Post legacy `PRIVATE` / `CUSTOM` (AC5)

- **Nâng cấp schema PostgreSQL thật (`PostMigrationPostgresTest.legacyUpgradePreservesRowsAndViewerRules`):** tạo 4 dòng legacy (`PUBLIC`, `FRIENDS`, `PRIVATE`, `CUSTOM` với `customAudienceUserIds=["allowed"]`) trên schema Hibernate cũ trước khi chạy Flyway `V2`–`V7`. Sau nâng cấp:
  - DB giữ nguyên `post_type IS NULL`, `place_id IS NULL`, `place_proposal_id IS NULL`, `publish_status IS NULL`.
  - Qua HTTP `PostController`: khách nhận `401`; chủ bài đọc lại đủ `privacy: "PRIVATE"` / `"CUSTOM"` không có `placeId`/`postType`; `"allowed"` đọc được `CUSTOM` (`200`) và bị chặn `PRIVATE` (`404`); cả `"friend"` lẫn `"stranger"` bị chặn `404` trên cả `PRIVATE` lẫn `CUSTOM`.
- **Đồng tồn tại cùng luồng Sprint 2 (`Sprint2PlaceToPostFlowPostgresTest.pb20Ac5LegacyPrivateAndCustomPostsSurviveIntegrationWithoutPlaceOrVisibilityMutation`):** xác nhận Post legacy `PRIVATE`/`CUSTOM` chạy song song cùng Place/Proposal/SHARE/REVIEW mới không bị ép điền Place, `PATCH /api/posts/{id}/visibility` trả `404` (không ép đổi quyền sang `PUBLIC`/`FRIENDS`), `batch` và `GET /api/posts/{id}` bảo toàn nguyên quyền xem cũ.
- **Giao diện `frontend-web` (`place-post.test.mjs`, `test_connected_sprint2_flow.py` và live smoke):** Post legacy `PRIVATE` và `CUSTOM` hiển thị đúng `data-post-visibility="PRIVATE"` / `"CUSTOM"` (`Chỉ mình tôi` / `Tùy chỉnh`), không hiển thị `.post-location`, và người dùng ngoài quyền bị chặn `404` ở API & ẩn khỏi Feed thật sau reload.

---

## 6. Checklist điều kiện hợp nhất nhánh tích hợp (AC4)

- [x] **AC1:** Không còn xung đột tên trường, enum, schema, migration (`V1`–`V7`) hoặc route; `docs/sprint0/PB-02_OpenAPI.json` đã được đồng bộ và xác thực trên cả schema tĩnh lẫn 16 live response.
- [x] **AC2:** Toàn bộ build, lint, typecheck, unit test, Postgres integration test (`685/685`) và trình duyệt Chrome (`8/8`) đều đạt xanh.
- [x] **AC3:** Smoke end-to-end trên backend thật (`api-gateway` + `post-service` + PostgreSQL 16.2 + Next.js + Chrome) có hard reload trên Feed và `/places/{id}` đạt; bài chờ không lọt feed, response khớp dữ liệu đã commit.
- [x] **AC5:** Post legacy `PRIVATE`/`CUSTOM` (`place_id = null`, `post_type = null`) được bảo toàn nguyên vẹn cả ở CSDL, API và UI, kèm test tự động trên PostgreSQL 16 và Next.js.
- [x] Bộ kiểm thử chi tiết của luồng Sprint 2 được liên kết tới PB-19 ([`docs/PB-19-kiem-thu-tich-hop-luong-dia-diem-bai-viet.md`](PB-19-kiem-thu-tich-hop-luong-dia-diem-bai-viet.md), PR `#57`).
- [ ] **Review chéo:** Chờ thành viên khác người phụ trách (`@robinson1712`) review và phê duyệt PR trước khi merge vào `main`.
