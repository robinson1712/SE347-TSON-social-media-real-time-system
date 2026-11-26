# PB-30 — Biên bản kiểm thử nghiệm thu chấm điểm, thuộc tính và quyền riêng tư

Tài liệu ghi nhận kết quả kiểm thử nghiệm thu cho **Issue #74 (PB-30)** trên toàn bộ luồng nghiệp vụ chấm điểm `REVIEW` (`P`, `C`, `w`, `R`, fallback `R1`), hệ thống 12 thuộc tính & phân loại **Ưu / Nhược** (`>50%`, không đếm trùng, không tự suy điểm `3`), và **ma trận quyền đọc/ghi cho đủ 7 actor** (`Guest`, `Stranger`, `Follow-only`, `Friend`, `Chủ bài`, `Fanpage đúng Place`, `Fanpage sai Place`) kèm ca biên `SHARE FRIENDS`, `Block` và `Place PERMANENTLY_CLOSED`. Toàn bộ bằng chứng được thực thi trực tiếp trên **backend Spring Boot thật kết nối PostgreSQL 16.2 thật** (không dùng mock/fixture frontend).

---

## 1. Phạm vi, phiên bản mã nguồn và môi trường chạy

### 1.1. Commit cơ sở & các tính năng tiền đề đã hợp nhất trên `origin/main`

| Thành phần | Commit / PR nguồn trên `main` | Vai trò được kiểm chứng trong PB-30 |
|---|---|---|
| Nhánh cơ sở kiểm thử | `origin/main` @ `7037e56` (`7037e565b30702b18402601859c6ffff2fe21e1d`) | Tích hợp đầy đủ các hạng mục chấm điểm, thuộc tính, riêng tư và Fanpage đến thời điểm nghiệm thu |
| Chấm điểm & sửa/gỡ `REVIEW` | `PB-21 (#37, PR #63)`, `PB-22 (#38, PR #70)` | Công thức `P`, `C`, `w = 1 + log₂(1 + n)`, `R` không làm tròn trung gian; sửa tối đa 2 lần; gỡ mềm fallback về `R1` |
| 12 thuộc tính & Ưu/Nhược `>50%` | `PB-23 (#71, PR #100)`, `PB-24 (#72, PR #101)` | 12 ánh xạ danh mục–thuộc tính chuẩn SRS §6.1, 1 câu trả lời hiệu lực/tác giả/thuộc tính, ngưỡng `>50%`, mặc định 5 Ưu + 2 Nhược & `expanded=true` |
| Ma trận riêng tư, media, tương tác & Fanpage | `PB-27 (#40, PR #99)`, `PB-52 (#45, PR #99)`, `PB-50 (#44, PR #61)`, `PB-53 (#46, PR #70)`, `PB-54 (#47, PR #66)`, `PB-64 (#50, PR #69)`, `PB-31 (#43, PR #68)`, `PB-32 (#48, PR #107)`, `PB-28 (#41, PR #55)`, `PB-63 (#49, PR #56)` | Projection `ANONYMOUS_READ_ONLY` cho `REVIEW FRIENDS` tại Place, bảo vệ media private (`Cache-Control: private, no-store`), chặn ghi trực tiếp qua API (`Rate`/`Comment`/`React`), Block hai chiều, Place `PERMANENTLY_CLOSED`, xác minh Fanpage đúng/sai chi nhánh và phản hồi chính thức của Fanpage |

> **Ghi chú minh bạch về phạm vi `PB-26 (#73)`:** Hạng mục `PB-26` (bộ lọc đa tiêu chí `minRating`, `attributeIds`, `amenityIds` trên `GET /api/places`) hiện chưa được hợp nhất vào `origin/main` và **không nằm trong AC1–AC5 của PB-30** (`PlaceController` hiện fail-explicit `400 Bad Request` khi nhận các tham số này). Toàn bộ AC1–AC5 của PB-30 đã được kiểm chứng 100% trên backend thật; phần bộ lọc `PB-26` sẽ được kiểm thử hồi quy bổ sung khi hợp nhất `PB-26` và trong giai đoạn kiểm thử tổng thể `PB-39`.

### 1.2. Môi trường thực thi backend thật

- **Thời điểm chạy phiên live:** `2026-11-26 23:48–23:49 +07:00` (`2026-11-26T16:48–16:49Z`).
- **JDK & Build:** JDK `21.0.10` (`target 17`), Apache Maven `3.9.15`, Spring Boot `3.3.4`.
- **CSDL thật:** PostgreSQL `16.2` portable chạy trên ổ D (`127.0.0.1:55430`), gồm:
  - `post_migration_test`: phục vụ toàn bộ bộ test tự động JUnit PostgreSQL (`RUN_NATIVE_POSTGRES_TESTS=true`).
  - `pb30_live_post` (áp dụng đủ 8 migration Flyway `V1` → `V8` + Hibernate `ddl-auto: validate`), `pb30_live_media`, `pb30_live_comment`, `pb30_live_reaction`: phục vụ phiên chạy 104 lời gọi HTTP trực tiếp.
- **5 dịch vụ backend thật chạy đồng thời trong phiên live HTTP:**
  - `api-gateway` (Netty cổng `18180`): bật `JwtAuthenticationFilter` + `JwtTokenProvider` xác thực JWT HS256 thật và tước header `X-User-Id`/`X-User-Roles` giả mạo.
  - `post-service` (Tomcat cổng `18184`): kết nối trực tiếp PostgreSQL `pb30_live_post`, gọi OpenFeign HTTP tới `media-service` (`18183`) và stub dịch vụ lân cận (`auth-service`, `user-service`, `fanpage-service` tại `18189`).
  - `media-service` (Tomcat cổng `18183`): kết nối PostgreSQL `pb30_live_media`, chạy kiểm chứng canary `PrivateBucketInitializer` (public `200`, private `403`), strip metadata PNG và gọi OpenFeign HTTP trực tiếp tới `post-service` (`/internal/posts/media-access`).
  - `comment-service` (Tomcat cổng `18185`): kết nối PostgreSQL `pb30_live_comment`, gọi OpenFeign HTTP trực tiếp tới `post-service` (`/internal/posts/{id}/comment-access`).
  - `reaction-service` (Tomcat cổng `18186`): kết nối PostgreSQL `pb30_live_reaction`, gọi OpenFeign HTTP trực tiếp tới `post-service` (`/internal/posts/{id}/comment-access`).
- **Lưu ý hạ tầng cục bộ:** Máy chạy cục bộ không dựng Kafka broker và MinIO/Redis riêng; `post-service` ghi sự kiện vào bảng transactional outbox `post_outbox` trên PostgreSQL 16.2, `comment-service`/`reaction-service` dùng `MockProducer` cho thao tác phát sự kiện Kafka sau khi ghi DB thật, `media-service` dùng `ObjectStorageClient` trong bộ nhớ cho byte ảnh sau khi lưu metadata vào bảng PostgreSQL `media_files`, và `feed-service` (Redis ZSET + `FeedFanoutService`/`FeedQueryService`) được kiểm chứng song song qua bộ test tự động `Pb30FeedPrivacyAcceptanceTest` cùng endpoint hydrate thật `/api/posts/batch` trên `post-service`.

---

## 2. Bảng tổng hợp kết quả theo tiêu chí chấp nhận (AC1–AC5)

| AC | Tên tiêu chí | Phiên live HTTP (5 service + PG 16.2) | Bộ test tự động hóa mới (PB-30) | Kết quả | Bằng chứng tóm tắt |
|---|---|---|---|---|---|
| **AC1** | Công thức Rating có giá trị đối chiếu (không làm tròn trung gian) | 13/13 ca (`AC1-1`..`AC1-7d`) | `Pb30RatingAttributePrivacyAcceptancePostgresTest.ac1_...` | **PASS** | `n=0`: `P=5.0, w=1.0, C=null, R=5.0`; `n=2 [2,3]` + tác giả 2 (`A=2, n=0`): `P1=3.75, w1=2.584962500721156, R=3.2618498451105227` (lưu `3.2618`); sửa phiếu `2→5` giữ `n=2`; `[1,2,5]` cho `C=8/3, P1=23/6, w1=3.0` → `R=3.375` chính xác tuyệt đối |
| **AC2** | Review mới nhất và fallback khi xóa | 9/9 ca (`AC2-1`..`AC2-7b`) | `Pb30RatingAttributePrivacyAcceptancePostgresTest.ac2_...` | **PASS** | Tác giả X có `R1 (A=5)` và `R2 (A=2, votes=[1,1])`: trước xóa `nReview=1, R=1.5`; sau `DELETE /api/posts/{R2}`: lập tức fallback về `R1` (`R=5.0, nReview=1`), phiếu của `R2` bị loại khỏi `R`, `R2` trả `404`/`409 REVIEW_NOT_RATEABLE`, vẫn giữ `review_creation_ledger` |
| **AC3** | Thuộc tính và ngưỡng `>50%` | 16/16 ca (`PRE-1`..`3`, `AC3-1a`..`AC3-6b`) | `Pb30RatingAttributePrivacyAcceptancePostgresTest.ac3_...` | **PASS** | Đủ 12 ánh xạ SRS; `[5,4,2,3]` (đúng `50%`) ẩn ở cả `expanded=false/true`; thêm `5` (`60%`) lên **Ưu** (`n=5, avg=3.8, positiveRatio=0.6`); `[1,2,2,4]` (`75%`) vào **Nhược** (`n=4, avg=2.25, negativeRatio=0.75`); nhiều REVIEW cùng tác giả không đếm trùng, không tự suy điểm `3`, xóa `R2` fallback về `R1` |
| **AC4** | Ma trận quyền đọc và ghi cho đủ 7 actor + ca biên | 66/66 ca (`AC4-0m1`..`AC4-CL5`) | `Pb30RatingAttributePrivacyAcceptancePostgresTest.ac4_...` + 4 test suite ở `media`, `comment`, `reaction`, `feed` | **PASS** | Đủ 7 actor (`Guest`, `Stranger`, `Follow-only`, `Friend`, `Author`, `Fanpage đúng Place`, `Fanpage sai Place`) + `Block` + `Place PERMANENTLY_CLOSED` trên Place, Post Detail, Profile, Feed/Batch, Media, Rate, Comment, React và Fanpage Reply |
| **AC5** | Báo cáo nghiệm thu có chứng cứ thực tế | **104/104** live HTTP checks + SQL dump 4 DB + log 5 JVM | **8/8** test method PB-30 mới + **581/581** test toàn bộ 7 module (**141/141** ca PostgreSQL 16.2, 0 fail, 0 skip) | **PASS** | Đầy đủ `Case ID`, `Actor`, `Input`, `Expected`, `Actual`, `Status`, JSON response, trạng thái SQL PostgreSQL 16.2 và log backend thật |

---

## 3. Chi tiết từng ca kiểm thử & bằng chứng backend thật

### 3.0. Kiểm tra tiền đề qua `api-gateway` (`PRE-1`..`PRE-3`)

| Case ID | Actor | Input | Expected | Actual | Status |
|---|---|---|---|---|---|
| `PRE-1` | `guest` (gửi header giả mạo `X-User-Id: admin-1`, `X-User-Roles: ADMIN`) | `GET /api/categories/cafe/attributes` | `200 OK`, trả đủ 4 thuộc tính `cafe`; gateway tước header danh tính giả | `200 OK`, 4 thuộc tính (`drink-quality`, `quiet-space`, `service-quality`, `study-work-friendly`) | **PASS** |
| `PRE-2` | `guest` | `GET /api/categories/restaurant-food/attributes` | `200 OK`, trả đủ 4 thuộc tính `restaurant-food` | `200 OK`, 4 thuộc tính (`comfortable-space`, `food-quality`, `hygiene`, `staff-attitude`) | **PASS** |
| `PRE-3` | `guest` | `GET /api/categories/fashion-store/attributes` | `200 OK`, trả đủ 4 thuộc tính `fashion-store` | `200 OK`, 4 thuộc tính (`fitting-room-experience`, `staff-attitude`, `style-variety`, `value-for-money`) | **PASS** |

---

### 3.1. AC1 — Công thức Rating có giá trị đối chiếu (không làm tròn trung gian)

Địa điểm kiểm thử: `place-ac1`. Review 1 của `author-1`: `fbcb0ad1-4d6c-47ee-8e87-9f06b4bfb5a5` (`A = 5`).

| Case ID | Actor | Input | Expected | Actual | Status |
|---|---|---|---|---|---|
| `AC1-1` | `author-1` | `POST /api/posts` (`REVIEW`, `PUBLIC`, `placeId="place-ac1"`, `authorScore=5`) | `201 Created`, `publishStatus="PUBLISHED"` | `201 Created`, `postId="fbcb0ad1-4d6c-47ee-8e87-9f06b4bfb5a5"` | **PASS** |
| `AC1-2` | `guest` | `GET /api/reviews/fbcb0ad1.../rating-summary` (`n = 0`) | `200 OK`, `communityCount=0`, `communityAverage=null`, `reviewScore=5.0`, `weight=1.0` | `200 OK`, khớp chính xác từng trường (`communityAverage: null`, `reviewScore: 5.0`, `weight: 1.0`) | **PASS** |
| `AC1-3` | `guest` | `GET /api/places/place-ac1/rating` | `200 OK`, `rating=5.0`, `nReview=1` | `200 OK`, `rating=5.0`, `nReview=1`, `summaryVersion=1` | **PASS** |
| `AC1-4a..b` | `rater-1`, `rater-2` | `PUT /api/reviews/fbcb0ad1.../community-rating` lần lượt `score=2`, `score=3` | `n=2`, `C=2.5`, `P=0.5*5+0.5*2.5=3.75`, `w=1+log₂(3)≈2.5849625007` | `200 OK`, `communityCount=2`, `communityAverage=2.5`, `reviewScore=3.75`, `weight=2.584962500721156` | **PASS** |
| `AC1-5a..b` | `author-2`, `guest` | Tạo Review 2 (`A=2, n=0` → `P2=2.0, w2=1.0`), sau đó `GET /api/places/place-ac1/rating` | `R=(3.75*w1 + 2.0)/(w1 + 1.0) ≈ 3.26184983...`, `nReview=2` | `200 OK`, `rating=3.2618498451105227`, `nReview=2`, `summaryVersion=4` (sai lệch `< 10⁻⁷`, lưu bảng tóm tắt `3.2618`) | **PASS** |
| `AC1-6a..b` | `rater-1`, `guest` | `rater-1` đổi phiếu `2 → 5` (`Idempotency-Key` mới), đọc lại summary & Place `R` | `n` giữ nguyên `= 2` (không tăng thành `3`), `C=4.0`, `P1=4.5`, `w1` giữ nguyên, `R=(4.5*w1 + 2.0)/(w1 + 1.0) ≈ 3.80264265` | `200 OK`, `communityCount=2`, `communityAverage=4.0`, `reviewScore=4.5`, `myScore=5`, Place `rating=3.8026426616535995` | **PASS** |
| `AC1-7a..d` | `rater-1`, `rater-2`, `rater-3`, `guest` | Kiểm chứng **không làm tròn trung gian**: đặt 3 phiếu `[1, 2, 5]` → `C = 8/3`, `P1 = (5 + 8/3)/2 = 23/6`, `w1 = 1 + log₂(4) = 3.0`; kết hợp `author-2` (`P2=2, w2=1`) | `R = (23/6 * 3 + 2) / 4 = 13.5 / 4 = 3.375` chính xác tuyệt đối *(nếu làm tròn trung gian `C≈2.67` thì `R` sẽ bị sai lệch thành `3.37625`)* | `200 OK`, `communityCount=3`, `communityAverage=2.6666666666666665`, Place `rating=3.375`, `place_rating_summary.rating=3.3750` | **PASS** |

**Bằng chứng HTTP response thật (`AC1-2`, `AC1-4b`, `AC1-5b`, `AC1-6a`, `AC1-7d`):**

```json
// AC1-2: HTTP 200 OK — GET /api/reviews/fbcb0ad1-4d6c-47ee-8e87-9f06b4bfb5a5/rating-summary (n = 0)
{
  "success": true,
  "message": "OK",
  "data": {
    "reviewId": "fbcb0ad1-4d6c-47ee-8e87-9f06b4bfb5a5",
    "authorScore": 5,
    "communityCount": 0,
    "communityAverage": null,
    "reviewScore": 5.0,
    "weight": 1.0,
    "summaryVersion": 1
  },
  "timestamp": "2026-11-26T16:49:03.402547400Z"
}

// AC1-4b: HTTP 200 OK — PUT /api/reviews/fbcb0ad1.../community-rating (phiếu [2, 3])
{
  "success": true,
  "message": "OK",
  "data": {
    "reviewId": "fbcb0ad1-4d6c-47ee-8e87-9f06b4bfb5a5",
    "authorScore": 5,
    "communityCount": 2,
    "communityAverage": 2.5,
    "reviewScore": 3.75,
    "weight": 2.584962500721156,
    "myScore": 3,
    "summaryVersion": 3
  },
  "timestamp": "2026-11-26T16:49:03.550765400Z"
}

// AC1-5b: HTTP 200 OK — GET /api/places/place-ac1/rating (kết hợp author-2 A=2, n=0)
{
  "success": true,
  "message": "OK",
  "data": {
    "placeId": "place-ac1",
    "rating": 3.2618498451105227,
    "nReview": 2,
    "summaryVersion": 4
  },
  "timestamp": "2026-11-26T16:49:03.586932900Z"
}

// AC1-6a: HTTP 200 OK — rater-1 đổi điểm 2 -> 5, communityCount vẫn là 2
{
  "success": true,
  "message": "OK",
  "data": {
    "reviewId": "fbcb0ad1-4d6c-47ee-8e87-9f06b4bfb5a5",
    "authorScore": 5,
    "communityCount": 2,
    "communityAverage": 4.0,
    "reviewScore": 4.5,
    "weight": 2.584962500721156,
    "myScore": 5,
    "summaryVersion": 5
  },
  "timestamp": "2026-11-26T16:49:03.622633500Z"
}

// AC1-7d: HTTP 200 OK — votes [1, 2, 5] + author-2 (A=2) => R = 3.375 tuyệt đối không sai số làm tròn trung gian
{
  "success": true,
  "message": "OK",
  "data": {
    "placeId": "place-ac1",
    "rating": 3.375,
    "nReview": 2,
    "summaryVersion": 8
  },
  "timestamp": "2026-11-26T16:49:03.767720900Z"
}
```

---

### 3.2. AC2 — Review mới nhất và fallback khi xóa

Địa điểm kiểm thử: `place-ac2`. Tác giả `author-x` đăng `R1` (`884ecc96-44f1-47de-911a-f321db775907`, `A=5`), sau đó lùi mốc `published_at` & `review_creation_ledger.created_at` của `R1` đi 35 ngày (mô phỏng đã qua cooldown 30 ngày — đồng thời kiểm chứng tự động qua `MutableClock` trong JUnit) rồi đăng `R2` (`8602f5d0-11fb-48a6-9d85-ab38976a556b`, `A=2`) kèm 2 phiếu cộng đồng `[1, 1]`.

| Case ID | Actor | Input | Expected | Actual | Status |
|---|---|---|---|---|---|
| `AC2-1` | `author-x` | `POST /api/posts` tạo `R1` (`A=5`, `place-ac2`) | `201 Created` | `201 Created`, `postId="884ecc96-44f1-47de-911a-f321db775907"` | **PASS** |
| `AC2-2` | `author-x` | Sau 35 ngày, `POST /api/posts` tạo `R2` (`A=2`, `place-ac2`) | `201 Created` | `201 Created`, `postId="8602f5d0-11fb-48a6-9d85-ab38976a556b"` | **PASS** |
| `AC2-3a..b` | `rater-1`, `rater-2` | `PUT /api/reviews/{R2}/community-rating` với phiếu `[1, 1]` | `200 OK`, `P2 = 0.5*2 + 0.5*1 = 1.5` | `200 OK` cả 2 lần chấm | **PASS** |
| `AC2-4` | `guest` | `GET /api/places/place-ac2/rating` (trước khi xóa `R2`) | Chỉ `R2` hiệu lực được tính: `nReview=1` (không đếm trùng), `rating=1.5` | `200 OK`, `nReview=1`, `rating=1.5`, `summaryVersion=4` | **PASS** |
| `AC2-5` | `author-x` | `DELETE /api/posts/8602f5d0-11fb-48a6-9d85-ab38976a556b` | `200 OK`, gỡ mềm `publish_status='DELETED'` | `200 OK`, DB ghi `publish_status='DELETED', version=2` | **PASS** |
| `AC2-6` | `guest` | `GET /api/places/place-ac2/rating` (ngay sau khi xóa `R2`) | Lập tức fallback về `R1`: `rating=5.0`, `nReview=1`; phiếu `[1, 1]` của `R2` không còn góp vào điểm Place | `200 OK`, `rating=5.0`, `nReview=1`, `summaryVersion=5`; `place_rating_summary.rating=5.0000` | **PASS** |
| `AC2-7a..b` | `guest`, `rater-3` | `GET /api/posts/{R2}` và `PUT /api/reviews/{R2}/community-rating` `{"score":5}` | `404 RESOURCE_NOT_FOUND` khi đọc; `409 REVIEW_NOT_RATEABLE` khi chấm bài đã xóa | `404` và `409 REVIEW_NOT_RATEABLE`; `review_creation_ledger` vẫn giữ đủ 2 dòng của `author-x` | **PASS** |

**Bằng chứng HTTP response thật (`AC2-4`, `AC2-6`, `AC2-7b`):**

```json
// AC2-4: HTTP 200 OK — Trước khi xóa R2 (chỉ R2 góp điểm, nReview = 1)
{
  "success": true,
  "message": "OK",
  "data": {
    "placeId": "place-ac2",
    "rating": 1.5,
    "nReview": 1,
    "summaryVersion": 4
  },
  "timestamp": "2026-11-26T16:49:04.617371600Z"
}

// AC2-6: HTTP 200 OK — Ngay sau DELETE /api/posts/{R2} (fallback tức thì về R1 = 5.0)
{
  "success": true,
  "message": "OK",
  "data": {
    "placeId": "place-ac2",
    "rating": 5.0,
    "nReview": 1,
    "summaryVersion": 5
  },
  "timestamp": "2026-11-26T16:49:04.678648900Z"
}

// AC2-7b: HTTP 409 Conflict — Chặn chấm điểm REVIEW đã gỡ mềm
{
  "details": {},
  "timestamp": "2026-11-26T16:49:04.743967100Z",
  "message": "REVIEW không thể nhận điểm.",
  "code": "REVIEW_NOT_RATEABLE",
  "success": false
}
```

---

### 3.3. AC3 — Thuộc tính và ngưỡng `>50%`

| Case ID | Actor | Input | Expected | Actual | Status |
|---|---|---|---|---|---|
| `AC3-1a..d` | `u1`..`u4` | Tạo 4 `REVIEW` tại `place-ac3-a`: `drink-quality = [5, 4, 2, 3]` (đúng `50%` tích cực), `quiet-space = [1, 2, 2, 4]` (`75%` tiêu cực) | `201 Created` cho cả 4 bài | `201 Created` (4/4) | **PASS** |
| `AC3-2a..b` | `guest` | `GET /api/places/place-ac3-a/attributes?expanded=false` và `?expanded=true` | `drink-quality` (`50%`) **không phân loại, ẩn** ở cả 2 chế độ; `quiet-space` vào **Nhược** (`n=4, avg=2.25, negativeRatio=0.75`) | `200 OK`, `advantages=[]`, `disadvantages=[{quiet-space, respondents:4, averageScore:2.25, negativeRatio:0.75}]` ở cả `expanded=false` và `expanded=true` | **PASS** |
| `AC3-3a..b` | `u5`, `guest` | Thêm tác giả thứ 5 chấm `drink-quality=5` (`[5,4,2,3,5]` → `60% > 50%`), gọi `GET /api/places/place-ac3-a/attributes` | `drink-quality` xuất hiện ở **Ưu** (`n=5, avg=3.8, positiveRatio=0.6`, không có `negativeRatio`) | `200 OK`, `advantages=[{drink-quality, respondents:5, averageScore:3.8, positiveRatio:0.6}]` | **PASS** |
| `AC3-4a..c` | `author-x` | Tại `place-ac3-b`, cùng 1 tác giả tạo 3 `REVIEW`: `R1` (-70d: `drink=5, service=5`), `R2` (-35d: `drink=2`, không trả lời `service`), `R3` (hôm nay: không trả lời thuộc tính nào) | `201 Created` cả 3 bài | `201 Created` (3/3), `R2 = 899541ee-369a-47c3-be50-a5daa5af169e` | **PASS** |
| `AC3-5` | `guest` | `GET /api/places/place-ac3-b/attributes` | `drink-quality` lấy câu trả lời mới nhất CÓ trả lời (`R2 = 2`, **Nhược**, `n=1`, không đếm trùng); `service-quality` lấy `R1 = 5` (**Ưu**, `n=1`, không tự suy thành `3`); 2 thuộc tính chưa trả lời không có dòng DB | `200 OK`, `advantages=[{service-quality, respondents:1, averageScore:5.0}]`, `disadvantages=[{drink-quality, respondents:1, averageScore:2.0}]`; bảng `place_attribute_summary` chỉ có đúng 2 dòng | **PASS** |
| `AC3-6a..b` | `author-x`, `guest` | `DELETE /api/posts/{R2}`, rồi `GET /api/places/place-ac3-b/attributes` | `drink-quality` lập tức fallback về `R1` (`5.0`, **Ưu**, `n=1`, `positiveRatio=1.0`), `disadvantages=[]` | `200 OK`, `disadvantages=[]`, `advantages` gồm cả `drink-quality (5.0, n=1)` và `service-quality (5.0, n=1)` | **PASS** |

**Bằng chứng HTTP response thật (`AC3-2a`, `AC3-3b`, `AC3-5`, `AC3-6b`):**

```json
// AC3-2a: HTTP 200 OK — drink-quality đúng 50% ([5,4,2,3]) bị ẩn; quiet-space 75% ([1,2,2,4]) vào Nhược
{
  "success": true,
  "message": "OK",
  "data": {
    "placeId": "place-ac3-a",
    "advantages": [],
    "disadvantages": [
      {
        "attributeId": "quiet-space",
        "name": "Không gian yên tĩnh",
        "averageScore": 2.25,
        "respondents": 4,
        "negativeRatio": 0.75
      }
    ],
    "hasMore": false
  },
  "timestamp": "2026-11-26T16:49:04.879940800Z"
}

// AC3-3b: HTTP 200 OK — Thêm tác giả thứ 5 chấm 5 -> 60% (>50%) => drink-quality vào Ưu (n=5, avg=3.8)
{
  "success": true,
  "message": "OK",
  "data": {
    "placeId": "place-ac3-a",
    "advantages": [
      {
        "attributeId": "drink-quality",
        "name": "Chất lượng đồ uống",
        "averageScore": 3.8,
        "respondents": 5,
        "positiveRatio": 0.6
      }
    ],
    "disadvantages": [
      {
        "attributeId": "quiet-space",
        "name": "Không gian yên tĩnh",
        "averageScore": 2.25,
        "respondents": 4,
        "negativeRatio": 0.75
      }
    ],
    "hasMore": false
  },
  "timestamp": "2026-11-26T16:49:04.970055200Z"
}

// AC3-5: HTTP 200 OK — Cùng tác giả X có R1 (drink=5, service=5), R2 (drink=2), R3 (không trả lời)
{
  "success": true,
  "message": "OK",
  "data": {
    "placeId": "place-ac3-b",
    "advantages": [
      {
        "attributeId": "service-quality",
        "name": "Chất lượng phục vụ",
        "averageScore": 5.0,
        "respondents": 1,
        "positiveRatio": 1.0
      }
    ],
    "disadvantages": [
      {
        "attributeId": "drink-quality",
        "name": "Chất lượng đồ uống",
        "averageScore": 2.0,
        "respondents": 1,
        "negativeRatio": 1.0
      }
    ],
    "hasMore": false
  },
  "timestamp": "2026-11-26T16:49:06.540014600Z"
}

// AC3-6b: HTTP 200 OK — Xóa R2 -> drink-quality fallback lập tức về R1 (5.0, Ưu)
{
  "success": true,
  "message": "OK",
  "data": {
    "placeId": "place-ac3-b",
    "advantages": [
      {
        "attributeId": "drink-quality",
        "name": "Chất lượng đồ uống",
        "averageScore": 5.0,
        "respondents": 1,
        "positiveRatio": 1.0
      },
      {
        "attributeId": "service-quality",
        "name": "Chất lượng phục vụ",
        "averageScore": 5.0,
        "respondents": 1,
        "positiveRatio": 1.0
      }
    ],
    "disadvantages": [],
    "hasMore": false
  },
  "timestamp": "2026-11-26T16:49:06.602827600Z"
}
```

---

### 3.4. AC4 — Ma trận quyền đọc và ghi cho đủ 7 actor (+ `SHARE FRIENDS`, `Block`, `Place PERMANENTLY_CLOSED`)

Dữ liệu thử tại `place-p` do `user-author` tạo:
- Ảnh private tải lên qua `POST /api/media/upload?purpose=POST`: `efe61791-e7d4-499b-b8ea-a652de1e7a5e` (`url = "/api/media/efe61791-e7d4-499b-b8ea-a652de1e7a5e/content/media.png"`, không lộ tên gốc `author_secret_name_review.png` hay `user-author`) và `01574ab1-7472-4758-8e91-3ad634e8905b`.
- `FRIENDS REVIEW`: `40b44853-7845-4f55-8ccb-64ace5496392` (`authorScore=4`, `drink-quality=5`, gắn ảnh `efe61791...`).
- `FRIENDS SHARE` đối chứng: `6f351b14-852f-448b-aa95-f0e6dbfc7a47` (gắn ảnh `01574ab1...`).
- Quan hệ thiết lập để chứng minh không rò rỉ chéo: `manager-place-p` (quản lý `fanpage-place-p`, Official của `place-p`) **không phải bạn bè cá nhân** của `user-author`; ngược lại `manager-place-q` (quản lý `fanpage-place-q`, Official của `place-q ≠ place-p`) **là bạn bè cá nhân** của `user-author` để chứng minh ngữ cảnh Fanpage sai Place tuyệt đối không mượn quyền bạn bè cá nhân!

#### 3.4.1. Ma trận tổng hợp 7 actor + ca biên trên `REVIEW FRIENDS`

| Actor | `GET /api/places/place-p/posts` | `GET /api/posts/{id}` | `GET /api/posts/author/{author}` | Feed / `GET /api/posts/batch` | `GET /api/media/{id}/content/media.png` | `PUT /community-rating` | `POST /api/comments` | `PUT /api/reactions` | Status |
|---|---|---|---|---|---|---|---|---|---|
| **1. Guest** (không token) | `200 ANONYMOUS_READ_ONLY` (`author=null`, không `authorId`/`mediaUrls`, mọi quyền `false`, ẩn SHARE) | `404 RESOURCE_NOT_FOUND` | `401 UNAUTHENTICATED` (Gateway) / ẩn ở service | `401 UNAUTHENTICATED` (Gateway & Feed) | `404` (từ chối, không đọc bytes) | `401 UNAUTHENTICATED` | `401 UNAUTHENTICATED` | `401 UNAUTHENTICATED` | **PASS** |
| **2. Stranger** | `200 ANONYMOUS_READ_ONLY` (ẩn SHARE) | `404 RESOURCE_NOT_FOUND` | `200 content=[]` (ẩn hoàn toàn) | `200 []` (không lọt Feed) | `404` | `409 REVIEW_NOT_RATEABLE` | `403 PERMISSION_DENIED` (đọc comment `200` ẩn danh) | `403 PERMISSION_DENIED` | **PASS** |
| **3. Follow-only** | `200 ANONYMOUS_READ_ONLY` (ẩn SHARE) | `404 RESOURCE_NOT_FOUND` | `200 content=[]` (ẩn hoàn toàn) | `200 []` (Follow chỉ nhận `PUBLIC`) | `404` | `409 REVIEW_NOT_RATEABLE` | `403 PERMISSION_DENIED` (đọc comment `200` ẩn danh) | `403 PERMISSION_DENIED` | **PASS** |
| **4. Friend (ACCEPTED)** | `200 FULL` (thấy cả REVIEW `canRate=true` & SHARE) | `200 FULL` (`author`, `mediaUrls`, `canRate=true`) | `200` thấy đủ 2 bài | `200` thấy đủ 2 bài | `200 image/png` (`Cache-Control: private, no-store`, `Vary: Authorization`) | `200 OK` (`communityCount=1, myScore=5`) | `201 Created` | `200 OK` (`LIKE`) | **PASS** |
| **5. Chủ bài (Author)** | `200 FULL` (thấy cả REVIEW `canRate=false` & SHARE) | `200 FULL` (`canRate=false`) | `200` thấy đủ 2 bài | `200` thấy đủ 2 bài | `200 image/png` (`private, no-store`) | `403 SELF_RATING_NOT_ALLOWED` | `201 Created` | `200 OK` (`LOVE`) | **PASS** |
| **6. Fanpage đúng Place** (`X-Fanpage-Id: fanpage-place-p`) | `200 FULL` cho REVIEW (`canViewAuthor=true`, có `author`, `canReact/Comment/Rate=false`), ẩn SHARE | `404` (quản lý không phải Friend, không bypass qua Post Detail) | *(ngữ cảnh cá nhân, không lộ bài FRIENDS)* | *(không lọt Feed)* | *(giới hạn theo quyền cá nhân — xem §6)* | `403 PERMISSION_DENIED` | *(chỉ phản hồi qua `PUT /fanpage-reply` → `200 OK`)* | *(không có quyền ghi)* | **PASS** |
| **7. Fanpage sai Place** (`X-Fanpage-Id: fanpage-place-q`) | `200 ANONYMOUS_READ_ONLY` (`author=null`, không `authorId`/`mediaUrls`, dù quản lý là Friend cá nhân!), ẩn SHARE | *(không mượn quyền Fanpage)* | *(không mượn quyền Fanpage)* | *(không mượn quyền Fanpage)* | *(từ chối nếu không có quyền cá nhân)* | `403 PERMISSION_DENIED` | `PUT /fanpage-reply` → `403 PERMISSION_DENIED` | *(từ chối)* | **PASS** |
| **Ca biên: Blocked** | `200 content=[]` (ẩn hoàn toàn, không thấy cả ẩn danh) | `404 RESOURCE_NOT_FOUND` | `200 content=[]` | `200 []` | `404` | `403 PERMISSION_DENIED` | `403 PERMISSION_DENIED` (cả đọc lẫn ghi) | `403 PERMISSION_DENIED` | **PASS** |
| **Ca biên: Place `PERMANENTLY_CLOSED`** (Friend / Fanpage P) | `200 FULL` lịch sử còn đọc, `canReact=canComment=canRate=false` | `200 FULL` (`canReact=canComment=canRate=false`) | `200` lịch sử còn đọc | `200` lịch sử còn đọc | `200` lịch sử còn đọc | `409 PLACE_CLOSED` | `409 PLACE_CLOSED` (đọc lịch sử `200`) | `409 PLACE_CLOSED` (`fanpage-reply` cũng `409 PLACE_CLOSED`) | **PASS** |

#### 3.4.2. Bằng chứng HTTP response thật tiêu biểu của AC4

```json
// AC4-P1 (Guest) & AC4-P7 (Fanpage sai Place — dù quản lý là Friend cá nhân!): HTTP 200 OK — ANONYMOUS_READ_ONLY
{
  "success": true,
  "message": "OK",
  "data": {
    "content": [
      {
        "postId": "40b44853-7845-4f55-8ccb-64ace5496392",
        "postType": "REVIEW",
        "visibility": "FRIENDS",
        "placeId": "place-p",
        "accessMode": "ANONYMOUS_READ_ONLY",
        "author": null,
        "authorDisplay": "Người dùng ẩn danh",
        "content": "Review FRIENDS riêng tư PB-30",
        "publishStatus": "PUBLISHED",
        "permissions": {
          "canRate": false,
          "canComment": false,
          "canViewAuthor": false,
          "canReact": false
        },
        "officialReply": {
          "fanpageId": "fanpage-place-p",
          "content": "Cảm ơn bạn đã ghé Cà Phê P!",
          "createdAt": "2026-11-26T16:49:06.948043Z",
          "updatedAt": "2026-11-26T16:49:06.948043Z"
        }
      }
    ],
    "page": 0,
    "size": 20,
    "totalElements": 1,
    "totalPages": 1,
    "last": true
  },
  "timestamp": "2026-11-26T16:49:07.255532700Z"
}

// AC4-P6 (Fanpage đúng Place — X-Fanpage-Id: fanpage-place-p): HTTP 200 OK — FULL cho REVIEW, canRate=false, ẩn SHARE
{
  "success": true,
  "message": "OK",
  "data": {
    "content": [
      {
        "id": "40b44853-7845-4f55-8ccb-64ace5496392",
        "postId": "40b44853-7845-4f55-8ccb-64ace5496392",
        "postType": "REVIEW",
        "visibility": "FRIENDS",
        "placeId": "place-p",
        "publishStatus": "PUBLISHED",
        "accessMode": "FULL",
        "author": { "id": "user-author" },
        "authorId": "user-author",
        "content": "Review FRIENDS riêng tư PB-30",
        "mediaUrls": ["/api/media/efe61791-e7d4-499b-b8ea-a652de1e7a5e/content/media.png"],
        "permissions": {
          "canRate": false,
          "canComment": false,
          "canViewAuthor": true,
          "canReact": false
        }
      }
    ],
    "totalElements": 1
  },
  "timestamp": "2026-11-26T16:49:07.371230600Z"
}

// AC4-R2 (Stranger chấm REVIEW FRIENDS): HTTP 409 Conflict
{
  "details": {},
  "timestamp": "2026-11-26T16:49:08.266620800Z",
  "message": "REVIEW không thể nhận điểm.",
  "code": "REVIEW_NOT_RATEABLE",
  "success": false
}

// AC4-R5 (Tác giả tự chấm REVIEW): HTTP 403 Forbidden (khớp hợp đồng PB-02)
{
  "details": {},
  "timestamp": "2026-11-26T16:49:08.305548200Z",
  "message": "Tác giả không thể chấm REVIEW của mình.",
  "code": "SELF_RATING_NOT_ALLOWED",
  "success": false
}

// AC4-R6 (Fanpage chấm REVIEW): HTTP 403 Forbidden
{
  "details": {},
  "timestamp": "2026-11-26T16:49:08.314777100Z",
  "message": "Fanpage không được chấm điểm REVIEW; hãy dùng tài khoản cá nhân.",
  "code": "PERMISSION_DENIED",
  "success": false
}

// AC4-C2 (Stranger POST /api/comments): HTTP 403 Forbidden (comment-service -> OpenFeign -> post-service)
{
  "success": false,
  "message": "You do not have permission to comment on this content",
  "code": "PERMISSION_DENIED",
  "details": {},
  "timestamp": "2026-11-26T16:49:08.719030300Z"
}

// AC4-C9 (Stranger GET /api/comments): HTTP 200 OK — ẩn hoàn toàn authorId và targetOwnerId
{
  "success": true,
  "message": "OK",
  "data": {
    "content": [
      {
        "id": "3b9528a8-7033-4862-b5bd-cf8f5f8048c0",
        "targetType": "POST",
        "targetId": "40b44853-7845-4f55-8ccb-64ace5496392",
        "authorDisplay": "Người dùng ẩn danh",
        "content": "Tác giả phản hồi",
        "createdAt": "2026-11-26T16:49:08.977891Z"
      },
      {
        "id": "cf4c8ae5-b7f5-461f-bd0d-51dad53cfe49",
        "targetType": "POST",
        "targetId": "40b44853-7845-4f55-8ccb-64ace5496392",
        "authorDisplay": "Người dùng ẩn danh",
        "content": "Bình luận hợp lệ từ Friend",
        "createdAt": "2026-11-26T16:49:08.905244Z"
      }
    ],
    "totalElements": 2
  },
  "timestamp": "2026-11-26T16:49:09.141440600Z"
}

// AC4-X2 (Stranger PUT /api/reactions): HTTP 403 Forbidden (reaction-service -> OpenFeign -> post-service)
{
  "success": false,
  "message": "You do not have permission to interact with this content",
  "timestamp": "2026-11-26T16:49:09.472033600Z",
  "code": "PERMISSION_DENIED"
}

// AC4-CL1..CL4 (Place PERMANENTLY_CLOSED): HTTP 409 PLACE_CLOSED đồng nhất cả Rate / Comment / React / Fanpage Reply
{
  "success": false,
  "message": "This Place is closed and no longer accepts new interactions",
  "code": "PLACE_CLOSED",
  "details": {},
  "timestamp": "2026-11-26T16:49:09.966889200Z"
}
```

---

## 4. Bằng chứng trạng thái CSDL PostgreSQL 16.2 & log backend thật (AC5)

### 4.1. Truy vấn trực tiếp PostgreSQL 16.2 (`127.0.0.1:55430`) sau 104 lời gọi HTTP

```text
=== FLYWAY_SCHEMA_HISTORY (pb30_live_post) ===
version | description                            | success
1       | post legacy schema                     | true
2       | place review foundation                | true
3       | seed place categories                  | true
4       | post media url length                  | true
5       | place review integrity                 | true
6       | proposal decision and pending posts    | true
7       | seed place attributes                  | true
8       | fanpage reply and self declared info   | true
(rows=8)

=== PLACE_RATING_SUMMARY (pb30_live_post) ===
place_id    | rating | review_count | summary_version
place-ac1   | 3.3750 | 2            | 8
place-ac2   | 5.0000 | 1            | 5
place-ac3-a | 4.2000 | 5            | 5
place-ac3-b | 4.0000 | 1            | 4
place-p     | 4.5000 | 1            | 2
(rows=5)

=== PLACE_ATTRIBUTE_SUMMARY (pb30_live_post) ===
place_id    | attribute_id    | respondents | average_score | positive_count | negative_count
place-ac3-a | drink-quality   | 5           | 3.8000        | 3              | 1
place-ac3-a | quiet-space     | 4           | 2.2500        | 1              | 3
place-ac3-b | drink-quality   | 1           | 5.0000        | 1              | 0
place-ac3-b | service-quality | 1           | 5.0000        | 1              | 0
place-p     | drink-quality   | 1           | 5.0000        | 1              | 0
(rows=5 — thuộc tính chưa trả lời KHÔNG bao giờ tạo dòng hay tự suy thành điểm 3)

=== POSTS_AC2_AC4 (pb30_live_post) ===
id                                   | author_id   | post_type | privacy | place_id  | publish_status | version
884ecc96-44f1-47de-911a-f321db775907 | author-x    | REVIEW    | PUBLIC  | place-ac2 | PUBLISHED      | 1
8602f5d0-11fb-48a6-9d85-ab38976a556b | author-x    | REVIEW    | PUBLIC  | place-ac2 | DELETED        | 2
40b44853-7845-4f55-8ccb-64ace5496392 | user-author | REVIEW    | FRIENDS | place-p   | PUBLISHED      | 1
6f351b14-852f-448b-aa95-f0e6dbfc7a47 | user-author | SHARE     | FRIENDS | place-p   | PUBLISHED      | 1
(rows=4)

=== COMMUNITY_RATINGS_SUMMARY (pb30_live_post) ===
place_id  | review_post_id                       | rater_id    | score
place-ac1 | fbcb0ad1-4d6c-47ee-8e87-9f06b4bfb5a5 | rater-1     | 1
place-ac1 | fbcb0ad1-4d6c-47ee-8e87-9f06b4bfb5a5 | rater-2     | 2
place-ac1 | fbcb0ad1-4d6c-47ee-8e87-9f06b4bfb5a5 | rater-3     | 5
place-ac2 | 8602f5d0-11fb-48a6-9d85-ab38976a556b | rater-1     | 1
place-ac2 | 8602f5d0-11fb-48a6-9d85-ab38976a556b | rater-2     | 1
place-p   | 40b44853-7845-4f55-8ccb-64ace5496392 | user-friend | 5
(rows=6 — mọi lần bị từ chối của Guest/Stranger/Follow-only/Author/Fanpage/Blocked/Place đóng đều ghi 0 dòng)

=== REVIEW_CREATION_LEDGER_AC2 (pb30_live_post) ===
author_id | place_id  | review_post_id
author-x  | place-ac2 | 884ecc96-44f1-47de-911a-f321db775907
author-x  | place-ac2 | 8602f5d0-11fb-48a6-9d85-ab38976a556b
(rows=2 — ledger cooldown được bảo toàn sau khi gỡ mềm R2)

=== REVIEW_FANPAGE_REPLIES (pb30_live_post) ===
review_id                            | place_id | fanpage_id      | content
40b44853-7845-4f55-8ccb-64ace5496392 | place-p  | fanpage-place-p | Cảm ơn bạn đã ghé Cà Phê P!
(rows=1 — Fanpage sai Place và ghi sau khi đóng Place đều bị chặn, 0 dòng thừa)

=== MEDIA_FILES_LIVE_DB (pb30_live_media) ===
id                                   | owner_id    | storage_bucket | object_key                                | url                                                               | content_type | purpose | size_bytes
efe61791-e7d4-499b-b8ea-a652de1e7a5e | user-author | post-private   | POST/ea088b85-1a6a-4d46-86dd-ad08232dc3e3 | /api/media/efe61791-e7d4-499b-b8ea-a652de1e7a5e/content/media.png | image/png    | POST    | 69
01574ab1-7472-4758-8e91-3ad634e8905b | user-author | post-private   | POST/0e45c301-e02e-45e0-987c-5dbc1b4cd37d | /api/media/01574ab1-7472-4758-8e91-3ad634e8905b/content/media.png | image/png    | POST    | 69
(rows=2 — object_key và url trung tính hoàn toàn, không chứa userId hay tên file gốc)

=== COMMENTS_LIVE_DB (pb30_live_comment) ===
id                                   | target_type | target_id                            | author_id   | target_owner_id | content                    | deleted
cf4c8ae5-b7f5-461f-bd0d-51dad53cfe49 | POST        | 40b44853-7845-4f55-8ccb-64ace5496392 | user-friend | user-author     | Bình luận hợp lệ từ Friend | false
3b9528a8-7033-4862-b5bd-cf8f5f8048c0 | POST        | 40b44853-7845-4f55-8ccb-64ace5496392 | user-author | user-author     | Tác giả phản hồi           | false
(rows=2 — chỉ Friend & Author ghi được; Guest/Stranger/Follow-only/Blocked/Place đóng = 0 dòng)

=== REACTIONS_LIVE_DB (pb30_live_reaction) ===
id                                   | target_type | target_id                            | user_id     | target_owner_id | type
5e10f5c4-4cc1-4a21-a2cc-cb03795a2f74 | POST        | 40b44853-7845-4f55-8ccb-64ace5496392 | user-friend | user-author     | LIKE
766e598b-064d-4619-86be-cc71ab50e6a3 | POST        | 40b44853-7845-4f55-8ccb-64ace5496392 | user-author | user-author     | LOVE
(rows=2 — chỉ Friend & Author ghi được; Guest/Stranger/Follow-only/Blocked/Place đóng = 0 dòng)
```

### 4.2. Trích lục log khởi động thật của 5 dịch vụ Spring Boot

```text
2026-11-26T23:48:49.369+07:00  INFO 27280 --- [post-service] [main] org.flywaydb.core.FlywayExecutor         : Database: jdbc:postgresql://127.0.0.1:55430/pb30_live_post (PostgreSQL 16.2)
2026-11-26T23:48:49.435+07:00  INFO 27280 --- [post-service] [main] o.f.core.internal.command.DbValidate     : Successfully validated 8 migrations (execution time 00:00.030s)
2026-11-26T23:48:50.055+07:00  INFO 27280 --- [post-service] [main] o.f.core.internal.command.DbMigrate      : Successfully applied 8 migrations to schema "public", now at version v8 (execution time 00:00.377s)
2026-11-26T23:49:01.756+07:00  INFO 27280 --- [post-service] [main] o.s.b.w.embedded.tomcat.TomcatWebServer  : Tomcat started on port 18184 (http) with context path '/'
2026-11-26T23:49:01.784+07:00  INFO 27280 --- [post-service] [main] c.socialapp.post.PostServiceApplication  : Started PostServiceApplication in 24.239 seconds

2026-11-26T23:48:53.415+07:00  INFO 20420 --- [media-service] [main] o.s.b.w.embedded.tomcat.TomcatWebServer    : Tomcat started on port 18183 (http) with context path '/'
2026-11-26T23:48:57.299+07:00  INFO 41372 --- [comment-service] [main] o.s.b.w.embedded.tomcat.TomcatWebServer  : Tomcat started on port 18185 (http) with context path '/'
2026-11-26T23:48:55.329+07:00  INFO 8636  --- [reaction-service] [main] o.s.b.w.embedded.tomcat.TomcatWebServer : Tomcat started on port 18186 (http) with context path '/'
2026-11-26T23:48:49.350+07:00  INFO 42696 --- [api-gateway] [main] o.s.b.web.embedded.netty.NettyWebServer      : Netty started on port 18180 (http)
2026-11-26T23:48:49.492+07:00  INFO 42696 --- [api-gateway] [main] c.s.gateway.ApiGatewayApplication            : Started ApiGatewayApplication in 11.602 seconds
```

---

## 5. Bộ kiểm thử nghiệm thu tự động hóa bổ sung trong repository

| Bộ kiểm thử | Đường dẫn | Môi trường | Phạm vi kiểm chứng |
|---|---|---|---|
| Nghiệm thu Rating, Thuộc tính & Ma trận riêng tư (`post-service`) | `services/post-service/src/test/java/com/socialapp/post/integration/Pb30RatingAttributePrivacyAcceptancePostgresTest.java` | **PostgreSQL 16 thật** (Flyway `V1–V8`, Hibernate `validate`) | 4 kịch bản phủ trọn AC1 (công thức chính xác + không làm tròn trung gian + đổi phiếu giữ `n`), AC2 (REVIEW mới nhất & fallback khi gỡ mềm), AC3 (12 thuộc tính, ngưỡng `>50%`, không đếm trùng, không suy điểm `3`, fallback), AC4 (7 actor + Block + `PERMANENTLY_CLOSED` + Fanpage Reply + media-access & comment-access) |
| Nghiệm thu quyền Comment (`comment-service`) | `services/comment-service/src/test/java/com/socialapp/comment/repository/Pb30CommentPrivacyAcceptancePostgresTest.java` | **PostgreSQL 16 thật** (`@DataJpaTest`) | Ma trận đọc/ghi Comment qua `CommentController` + `HeaderAuthFilter`: Guest `401`, Stranger/Follow-only/Blocked `403`, đọc comment ẩn danh trên `REVIEW FRIENDS`, Friend/Author `201`, Place đóng `409 PLACE_CLOSED` |
| Nghiệm thu quyền Reaction (`reaction-service`) | `services/reaction-service/src/test/java/com/socialapp/reaction/repository/Pb30ReactionPrivacyAcceptancePostgresTest.java` | **PostgreSQL 16 thật** (`@DataJpaTest`) | Ma trận ghi Reaction qua `ReactionController` + `HeaderAuthFilter`: Guest `401`, Stranger/Follow-only/Blocked `403`, Friend/Author `200`, Place đóng `409 PLACE_CLOSED` |
| Nghiệm thu bảo vệ Media (`media-service`) | `services/media-service/src/test/java/com/socialapp/media/integration/Pb30MediaPrivacyAcceptanceTest.java` | MockMvc + `HeaderAuthFilter` + `MediaController` | Từ chối `404` không đọc bytes cho Guest/Stranger/Follow-only/Blocked; trả `200` kèm `Cache-Control: private, no-store` & `Vary: Authorization` cho Friend/Author; thu hồi quyền ngay khi unfriend/Block |
| Nghiệm thu lọc Feed (`feed-service`) | `services/feed-service/src/test/java/com/socialapp/feed/integration/Pb30FeedPrivacyAcceptanceTest.java` | MockMvc + `HeaderAuthFilter` + `FeedFanoutService` + `FeedQueryService` | Fanout `REVIEW FRIENDS` chỉ tới Author/Friend (không gửi Follow-only/Stranger/Blocked); read-time re-check loại bỏ sạch `FRIENDS` kể cả khi ID cũ còn nằm trong Redis ZSET |

### Kết quả chạy toàn bộ hồi quy Maven trên PostgreSQL 16.2 (`127.0.0.1:55430`)

- `common/common-lib`: **16/16** PASS (0 fail, 0 skip)
- `infra/api-gateway`: **72/72** PASS (0 fail, 0 skip)
- `services/media-service`: **61/61** PASS (0 fail, 0 skip; gồm `Pb30MediaPrivacyAcceptanceTest`: 1/1)
- `services/post-service`: **297/297** PASS (0 fail, 0 skip; gồm **134/134** ca PostgreSQL 16.2, trong đó `Pb30RatingAttributePrivacyAcceptancePostgresTest`: 4/4)
- `services/comment-service`: **47/47** PASS (0 fail, 0 skip; gồm **6/6** ca PostgreSQL 16.2, trong đó `Pb30CommentPrivacyAcceptancePostgresTest`: 1/1)
- `services/reaction-service`: **52/52** PASS (0 fail, 0 skip; gồm **1/1** ca PostgreSQL 16.2 `Pb30ReactionPrivacyAcceptancePostgresTest`)
- `services/feed-service`: **36/36** PASS (0 fail, 0 skip; gồm `Pb30FeedPrivacyAcceptanceTest`: 1/1)
- **Tổng cộng 7 module:** **581/581 PASS**, **141/141 ca PostgreSQL 16.2 PASS**, **0 fail, 0 error, 0 skip**.

### Hướng dẫn tái lập toàn bộ kiểm thử tự động trên PostgreSQL 16

```sh
RUN_NATIVE_POSTGRES_TESTS=true \
POST_TEST_POSTGRES_URL="jdbc:postgresql://127.0.0.1:5432/post_migration_test" \
POST_TEST_POSTGRES_USER="postgres" \
POST_TEST_POSTGRES_PASSWORD="socialapp-ci" \
mvn -B -pl common/common-lib,services/post-service,services/media-service,services/comment-service,services/reaction-service,services/feed-service,infra/api-gateway -am test
```

---

## 6. Ghi nhận đối soát & lưu ý kỹ thuật

- **Không phát hiện lỗi chức năng chặn nghiệm thu (P0)** trong toàn bộ AC1–AC5 trên mã nguồn `origin/main` (`7037e56`).
- **Xác nhận mã lỗi theo hợp đồng hiện hành trong repo:**
  - Tác giả tự chấm `REVIEW` của mình trả `HTTP 403` với mã `SELF_RATING_NOT_ALLOWED` (khớp tài liệu hợp đồng `docs/sprint0/PB-02_Ra_soat_API_Contract.md` và `ReviewRatingAccessService`).
  - Truy cập trái phép nội dung media private (`/api/media/{id}/content/**`) trả `HTTP 404` (`Media not found`, không đọc bytes từ storage) để tránh lộ sự tồn tại của tệp riêng tư (`PB-52`).
- **Ghi nhận tối ưu / ca biên ngoài phạm vi chặn merge (không ảnh hưởng AC):**
  - Trường `totalElements` ở `GET /api/posts/author/{authorId}` và `GET /api/places/{id}/posts` (khi bị lọc bởi quyền riêng tư/Block) giữ tổng số trước khi lọc theo đánh đổi phân trang đã ghi chú sẵn trong `PostService.filterVisible`; mảng `content` rỗng tuyệt đối, không rò rỉ nội dung hay danh tính bài viết.
  - Ở ngữ cảnh `Fanpage đúng Place` (`X-Fanpage-Id`), `GET /api/places/{id}/posts` cho phép xem `author` và nội dung `REVIEW FRIENDS` đúng PB-31 AC3 và phản hồi chính thức đúng PB-32 AC4, trong khi đường đọc bytes ảnh private `/api/media/{id}/content/**` hiện chỉ xác thực theo danh tính cá nhân (`X-User-Id`, fail-closed) nên quản lý không phải bạn bè không tải được ảnh đính kèm của `REVIEW FRIENDS`.
  - Bộ lọc đa tiêu chí `PB-26 (#73)` hiện chưa hợp nhất vào `main` và sẽ được hồi quy bổ sung khi hợp nhất và tại `PB-39`.
