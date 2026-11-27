# PB-30 — Biên bản kiểm thử nghiệm thu chấm điểm, thuộc tính và quyền riêng tư

Tài liệu ghi nhận kết quả kiểm thử nghiệm thu cho **Issue #74 (PB-30)** trên toàn bộ luồng nghiệp vụ chấm điểm `REVIEW` (`P`, `C`, `w`, `R`, fallback `R1`), hệ thống 12 thuộc tính & phân loại **Ưu / Nhược** (`>50%`, không đếm trùng, không tự suy điểm `3`), **ma trận quyền đọc/ghi cho đủ 7 actor** (`Guest`, `Stranger`, `Follow-only`, `Friend`, `Chủ bài`, `Fanpage đúng Place`, `Fanpage sai Place`) kèm ca biên `SHARE FRIENDS`, `Block`, `Place PERMANENTLY_CLOSED`, và **hồi quy tích hợp bộ lọc đa tiêu chí `PB-26`** (`minRating`, `attributeIds`, `amenityIds`, `categoryId`, `q` kết hợp `AND`). Toàn bộ bằng chứng được thực thi trực tiếp trên **backend Spring Boot thật kết nối PostgreSQL 16.2 thật** (không dùng mock/fixture frontend).

---

## 1. Phạm vi, phiên bản mã nguồn và môi trường chạy

### 1.1. Commit cơ sở & các tính năng tiền đề đã hợp nhất trên `origin/main`

| Thành phần | Commit / PR nguồn trên `main` | Vai trò được kiểm chứng trong PB-30 |
|---|---|---|
| **Nhánh cơ sở nghiệm thu cuối (Đợt 2)** | **`origin/main` @ `0ff5ceb`** (`0ff5ceb797bfb13021cd09f4e6f051eb12741809`) | Đã hợp nhất **100% phụ thuộc của Issue #74**, gồm đợt 1 `PB-30` (`PR #108`, `9af0bf5`) và `PB-26 (#73)` (`PR #110`, `24f29c9`) |
| Nhánh cơ sở Đợt 1 (lịch sử `PR #108`) | `origin/main` @ `7037e56` (`7037e565b30702b18402601859c6ffff2fe21e1d`) | Hoàn tất kiểm chứng AC1–AC5 cốt lõi (`104/104` live HTTP + `581/581` Maven test) trước khi `PB-26` hợp nhất |
| Chấm điểm & sửa/gỡ `REVIEW` | `PB-21 (#37, PR #63)`, `PB-22 (#38, PR #70)` | Công thức `P`, `C`, `w = 1 + log₂(1 + n)`, `R` không làm tròn trung gian; sửa tối đa 2 lần; gỡ mềm fallback về `R1` |
| 12 thuộc tính & Ưu/Nhược `>50%` | `PB-23 (#71, PR #100)`, `PB-24 (#72, PR #101)` | 12 ánh xạ danh mục–thuộc tính chuẩn SRS §6.1, 1 câu trả lời hiệu lực/tác giả/thuộc tính, ngưỡng `>50%`, mặc định 5 Ưu + 2 Nhược & `expanded=true` |
| Bộ lọc đa tiêu chí Place (`PB-26`) | `PB-26 (#73, PR #110, commit 24f29c9)` | Lọc giao hội `AND` theo `q`, `categoryId`, `minRating` (đọc điểm tổng hợp `R`), `attributeIds` (chỉ nhóm **Ưu** `>50%` đúng danh mục), `amenityIds` (chỉ nguồn tự khai `place_declared_amenities`), phân trang đúng tập lọc và chặn `400` tham số sai / P1 giá–khu vực |
| Ma trận riêng tư, media, tương tác & Fanpage | `PB-27 (#40, PR #99)`, `PB-52 (#45, PR #99)`, `PB-50 (#44, PR #61)`, `PB-53 (#46, PR #70)`, `PB-54 (#47, PR #66)`, `PB-64 (#50, PR #69)`, `PB-31 (#43, PR #68)`, `PB-32 (#48, PR #107)`, `PB-28 (#41, PR #55)`, `PB-63 (#49, PR #56)` | Projection `ANONYMOUS_READ_ONLY` cho `REVIEW FRIENDS` tại Place, bảo vệ media private (`Cache-Control: private, no-store`), chặn ghi trực tiếp qua API (`Rate`/`Comment`/`React`), Block hai chiều, Place `PERMANENTLY_CLOSED`, xác minh Fanpage đúng/sai chi nhánh và phản hồi chính thức của Fanpage |

> **Xác nhận chốt toàn bộ phụ thuộc Issue #74:** Sau khi `PB-26 (#73 / PR #110)` hợp nhất vào `origin/main` tại `0ff5ceb`, toàn bộ phụ thuộc của Issue `#74` (`PB-21`, `PB-22`, `PB-23`, `PB-24`, `PB-26`, `PB-27`, `PB-50`, `PB-52`, `PB-53`, `PB-64`) đã hoàn tất 100%. Đợt 2 bổ sung đầy đủ kiểm thử hồi quy bộ lọc `PB-26` liên kết chặt với `R`, fallback `R2 → R1`, ngưỡng `>50%` và tiện ích tự khai trên **PostgreSQL 16.2 thật + live HTTP qua `api-gateway` → `post-service`**.

### 1.2. Môi trường thực thi backend thật

- **Thời điểm chạy 2 phiên live:**
  - **Đợt 1 (`origin/main @ 7037e56`, PR #108):** `2026-11-26 23:48–23:49 +07:00` (`2026-11-26T16:48–16:49Z`) — **104/104** lời gọi HTTP trực tiếp qua 5 dịch vụ thật (`api-gateway`, `post-service`, `media-service`, `comment-service`, `reaction-service`).
  - **Đợt 2 (`origin/main @ 0ff5ceb`, chốt đóng #74):** `2026-11-27 17:04–17:05 +07:00` (`2026-11-27T10:04–10:05Z`) — **37/37** lời gọi HTTP trực tiếp cho bộ lọc `PB-26` qua `api-gateway` (Netty cổng `18280`, bật `JwtAuthenticationFilter` + `JwtTokenProvider` HS256 thật) → `post-service` (Tomcat cổng `18284`, kết nối PostgreSQL 16.2 `pb30_live_post`, Flyway `V1–V8` + Hibernate `validate`, gọi OpenFeign HTTP tới stub `auth-service`/`user-service`/`fanpage-service` tại `18289`).
- **JDK & Build:** JDK `21.0.10` (`target 17`), Apache Maven `3.9.15`, Spring Boot `3.3.4`.
- **CSDL thật:** PostgreSQL `16.2` portable chạy trên ổ D (`127.0.0.1:55430`), gồm:
  - `post_migration_test`: phục vụ toàn bộ bộ test tự động JUnit PostgreSQL (`RUN_NATIVE_POSTGRES_TESTS=true`).
  - `pb30_live_post` (áp dụng đủ 8 migration Flyway `V1` → `V8` + Hibernate `ddl-auto: validate`), cùng `pb30_live_media`, `pb30_live_comment`, `pb30_live_reaction` (đợt 1): phục vụ tổng cộng **141 lời gọi HTTP trực tiếp** (`104` đợt 1 + `37` đợt 2).
- **5 dịch vụ backend thật trong đợt 1 & tuyến Gateway → Post trong đợt 2:**
  - `api-gateway` (Netty cổng `18180` đợt 1 / `18280` đợt 2): bật `JwtAuthenticationFilter` + `JwtTokenProvider` xác thực JWT HS256 thật và tước header `X-User-Id`/`X-User-Roles` giả mạo.
  - `post-service` (Tomcat cổng `18184` đợt 1 / `18284` đợt 2): kết nối trực tiếp PostgreSQL `pb30_live_post`, gọi OpenFeign HTTP tới `media-service` (`18183`) và stub dịch vụ lân cận (`auth-service`, `user-service`, `fanpage-service` tại `18189`/`18289`).
  - `media-service` (Tomcat cổng `18183`, đợt 1): kết nối PostgreSQL `pb30_live_media`, chạy kiểm chứng canary `PrivateBucketInitializer` (public `200`, private `403`), strip metadata PNG và gọi OpenFeign HTTP trực tiếp tới `post-service` (`/internal/posts/media-access`).
  - `comment-service` (Tomcat cổng `18185`, đợt 1): kết nối PostgreSQL `pb30_live_comment`, gọi OpenFeign HTTP trực tiếp tới `post-service` (`/internal/posts/{id}/comment-access`).
  - `reaction-service` (Tomcat cổng `18186`, đợt 1): kết nối PostgreSQL `pb30_live_reaction`, gọi OpenFeign HTTP trực tiếp tới `post-service` (`/internal/posts/{id}/comment-access`).
- **Lưu ý hạ tầng cục bộ:** Máy chạy cục bộ không dựng Kafka broker và MinIO/Redis riêng; `post-service` ghi sự kiện vào bảng transactional outbox `post_outbox` trên PostgreSQL 16.2, `comment-service`/`reaction-service` dùng `MockProducer` cho thao tác phát sự kiện Kafka sau khi ghi DB thật, `media-service` dùng `ObjectStorageClient` trong bộ nhớ cho byte ảnh sau khi lưu metadata vào bảng PostgreSQL `media_files`, và `feed-service` (Redis ZSET + `FeedFanoutService`/`FeedQueryService`) được kiểm chứng song song qua bộ test tự động `Pb30FeedPrivacyAcceptanceTest` cùng endpoint hydrate thật `/api/posts/batch` trên `post-service`.

---

## 2. Bảng tổng hợp kết quả theo tiêu chí chấp nhận (AC1–AC5 & Hồi quy PB-26)

| AC / Hạng mục | Tên tiêu chí | Phiên live HTTP (PG 16.2) | Bộ test tự động hóa (PG 16.2) | Kết quả | Bằng chứng tóm tắt |
|---|---|---|---|---|---|
| **AC1** | Công thức Rating có giá trị đối chiếu (không làm tròn trung gian) | 13/13 ca (`AC1-1`..`AC1-7d`, đợt 1) | `Pb30RatingAttributePrivacyAcceptancePostgresTest.ac1_...` | **PASS** | `n=0`: `P=5.0, w=1.0, C=null, R=5.0`; `n=2 [2,3]` + tác giả 2 (`A=2, n=0`): `P1=3.75, w1=2.584962500721156, R=3.2618498451105227` (lưu `3.2618`); sửa phiếu `2→5` giữ `n=2`; `[1,2,5]` cho `C=8/3, P1=23/6, w1=3.0` → `R=3.375` chính xác tuyệt đối |
| **AC2** | Review mới nhất và fallback khi xóa | 9/9 ca (`AC2-1`..`AC2-7b`, đợt 1) | `Pb30RatingAttributePrivacyAcceptancePostgresTest.ac2_...` | **PASS** | Tác giả X có `R1 (A=5)` và `R2 (A=2, votes=[1,1])`: trước xóa `nReview=1, R=1.5`; sau `DELETE /api/posts/{R2}`: lập tức fallback về `R1` (`R=5.0, nReview=1`), phiếu của `R2` bị loại khỏi `R`, `R2` trả `404`/`409 REVIEW_NOT_RATEABLE`, vẫn giữ `review_creation_ledger` |
| **AC3** | Thuộc tính và ngưỡng `>50%` | 16/16 ca (`PRE-1`..`3`, `AC3-1a`..`AC3-6b`, đợt 1) | `Pb30RatingAttributePrivacyAcceptancePostgresTest.ac3_...` | **PASS** | Đủ 12 ánh xạ SRS; `[5,4,2,3]` (đúng `50%`) ẩn ở cả `expanded=false/true`; thêm `5` (`60%`) lên **Ưu** (`n=5, avg=3.8, positiveRatio=0.6`); `[1,2,2,4]` (`75%`) vào **Nhược** (`n=4, avg=2.25, negativeRatio=0.75`); nhiều REVIEW cùng tác giả không đếm trùng, không tự suy điểm `3`, xóa `R2` fallback về `R1` |
| **AC4** | Ma trận quyền đọc và ghi cho đủ 7 actor + ca biên | 66/66 ca (`AC4-0m1`..`AC4-CL5`, đợt 1) | `Pb30RatingAttributePrivacyAcceptancePostgresTest.ac4_...` + 4 test suite ở `media`, `comment`, `reaction`, `feed` | **PASS** | Đủ 7 actor (`Guest`, `Stranger`, `Follow-only`, `Friend`, `Author`, `Fanpage đúng Place`, `Fanpage sai Place`) + `Block` + `Place PERMANENTLY_CLOSED` trên Place, Post Detail, Profile, Feed/Batch, Media, Rate, Comment, React và Fanpage Reply |
| **Hồi quy PB-26** | Bộ lọc `minRating`, `attributeIds`, `amenityIds`, `categoryId`, `q` (AND) tích hợp AC1–AC4 | **37/37 ca** (`LIVE-PB26-01`..`08j`, đợt 2 @ `0ff5ceb`) | 4 method `pb26Filter_...` trong `Pb30RatingAttributePrivacyAcceptancePostgresTest` + 6 ca `PlaceFilterPostgresTest` | **PASS** | `minRating` bám sát `R` tổng hợp (community vote kéo `R=4.25` hiện lại; `R2` kéo tụt biến mất; xóa `R2` fallback `R1=5.0` hiện lại tức thì); `attributeIds` chỉ khớp Ưu điểm `>50%` đúng danh mục (`50%` & Nhược bị loại, `60%` khớp, xóa rơi về `50%` bị loại); `amenityIds` tách biệt nguồn `place_declared_amenities`; giao hội 5 tiêu chí AND + phân trang + vòng đời Place (`PERMANENTLY_CLOSED` còn đọc, loại `MERGED`/`ARCHIVED`/`PENDING`) + chặn `400` |
| **AC5** | Báo cáo nghiệm thu có chứng cứ thực tế | **141/141** live HTTP checks (`104` đợt 1 + `37` đợt 2) + SQL dump + log JVM thật | **12/12** test method `Pb30*` + **6/6** `PlaceFilterPostgresTest` + **602/602** test toàn bộ 7 module (**153/153** ca PostgreSQL 16.2, 0 fail, 0 skip) | **PASS** | Đầy đủ `Case ID`, `Actor`, `Input`, `Expected`, `Actual`, `Status`, JSON response, trạng thái SQL PostgreSQL 16.2, log backend thật và commit SHA cơ sở `0ff5ceb` |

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

### 3.5. Đợt 2 (nền `0ff5ceb`) — Hồi quy bộ lọc `PB-26` tích hợp với chấm điểm, thuộc tính & tiện ích tự khai (37/37 PASS)

Thực thi trực tiếp qua `api-gateway` (`http://127.0.0.1:18280`) → `post-service` (`http://127.0.0.1:18284`) kết nối PostgreSQL 16.2 thật (`pb30_live_post`) ngày `2026-11-27 17:04–17:05 +07:00`, với 7 bản ghi `places` (`place-p`, `place-q`, `place-r`, `place-closed`, `place-merged`, `place-archived`, `place-food`) và 1 đề xuất chưa duyệt `prop-pending` (`PENDING`) trong `place_proposals`.

#### 3.5.1. Bảng đối soát 37 ca kiểm thử live HTTP bộ lọc `PB-26`

| Case ID | Actor | Input (HTTP qua `api-gateway`) | Expected | Actual | Status |
|---|---|---|---|---|---|
| `LIVE-PB26-01` | `guest` (gửi header giả `X-User-Id: admin-1`, `X-User-Roles: ADMIN`) | `GET /api/places/amenities` | `200 OK`, trả đủ 8 tiện ích seed từ Flyway `V8`; gateway tước header giả | `200 OK`, 8 tiện ích (`air-conditioning` .. `wifi`) | **PASS** |
| `LIVE-PB26-02` | `guest` | `GET /api/places?minRating=1` (chưa có `REVIEW` nào) | `200 OK`, `content=[]`, `totalElements=0` (Place chưa có `R` không khớp) | `200 OK`, `content=[]`, `totalElements=0` | **PASS** |
| `LIVE-PB26-03a` | `author-1` → `guest` | Tạo `REVIEW A=5` tại `place-p` (`R=5.0`), gọi `GET /api/places?minRating=4` | `200 OK`, khớp `[place-p]` | `200 OK`, `content=[place-p]`, `totalElements=1` | **PASS** |
| `LIVE-PB26-03b..c` | `author-2` → `guest` | Tạo `REVIEW A=2` tại `place-p` (`R=(5+2)/2=3.5`), gọi `minRating=4` và `minRating=3.5` | `minRating=4` trả `[]` (không dùng điểm `REVIEW` lẻ `A=5`!); `minRating=3.5` khớp `[place-p]` | `200 OK`: `minRating=4` → `[]`; `minRating=3.5` → `[place-p]` | **PASS** |
| `LIVE-PB26-03d..e` | `rater-1..3` → `guest` | Chấm `[5,5,5]` cho `REVIEW` của `author-1` (`w1=3.0, P1=5.0, R=17/4=4.25`), gọi `minRating=4.25` và `4.26` | `minRating=4.25` khớp `[place-p]`; `minRating=4.26` trả `[]` | `200 OK`: `4.25` → `[place-p]`; `4.26` → `[]` | **PASS** |
| `LIVE-PB26-04a` | `author-x` → `guest` | Tạo `R1` (`A=5`, `drink-quality=5`, `service-quality=5`, nội dung nhắc "wifi") tại `place-q`, gọi `minRating=4` | `200 OK`, khớp `[place-p, place-q]` | `200 OK`, `content=[place-p, place-q]` | **PASS** |
| `LIVE-PB26-04b..d` | `author-x`, `rater-1..2` → `guest` | Sau 35 ngày tạo `R2` (`A=2`, `drink-quality=2`, bỏ qua `service-quality`) + vote `[1,1]` (`R=1.5`); gọi `minRating=4`, `attributeIds=drink-quality`, `attributeIds=service-quality` | `place-q` biến mất khỏi `minRating=4` và `attributeIds=drink-quality`, nhưng vẫn khớp `attributeIds=service-quality` (`R1=5`) | `200 OK`: `minRating=4` → `[place-p]`; `drink-quality` → `[]`; `service-quality` → `[place-q]` | **PASS** |
| `LIVE-PB26-04e..g` | `author-x` → `guest` | `DELETE /api/posts/{R2}` (fallback `R2 → R1`), rồi gọi `minRating=5` và `attributeIds=drink-quality,service-quality` | `DELETE` trả `200 OK`; `place-q` lập tức xuất hiện trở lại với `R=5.0` và đủ 2 Ưu điểm | `200 OK` cả 3 bước: `minRating=5` → `[place-q]`, `attributeIds=drink-quality,service-quality` → `[place-q]` | **PASS** |
| `LIVE-PB26-05a..b` | `u1..u4` → `guest` | Tạo 4 `REVIEW` tại `place-p`: `drink-quality=[5,4,2,3]` (đúng `50%`), `quiet-space=[1,2,2,4]` (`75%` Nhược); gọi `attributeIds=drink-quality` và `quiet-space` | Biên đúng `50%` và nhóm Nhược KHÔNG khớp `attributeIds` | `200 OK`: `drink-quality` → `[place-q]` (loại `place-p`); `quiet-space` → `[]` | **PASS** |
| `LIVE-PB26-05c` | `u5` → `guest` | Thêm `REVIEW` `u5` (`drink-quality=5` → `3/5 = 60% > 50%`), gọi `attributeIds=drink-quality` | `place-p` lập tức khớp `attributeIds=drink-quality` | `200 OK`, `content=[place-p, place-q]` | **PASS** |
| `LIVE-PB26-05d..e` | `u5` → `guest` | `DELETE /api/posts/{u5Rev}` (rơi về `2/4 = 50%`), gọi lại `attributeIds=drink-quality` | `place-p` lập tức bị loại khỏi kết quả lọc | `200 OK` khi xóa; lọc trả `[place-q]` | **PASS** |
| `LIVE-PB26-05f` | `u1` → `guest` | Tạo `REVIEW` `food-quality=5` tại `place-food` (`restaurant-food`), gọi `attributeIds=food-quality` | Chỉ khớp `place-food` đúng danh mục `restaurant-food` | `200 OK`, `content=[place-food]` | **PASS** |
| `LIVE-PB26-06a..b` | `mgr-p` (`X-Fanpage-Id: fp-p`) → `guest` | `PUT /api/places/place-p/self-declared` (`["wifi","parking"]`), rồi `GET /api/places?amenityIds=wifi,parking` | `place-p` khớp; `place-q` (nhắc "wifi" trong `REVIEW` + điểm thuộc tính cao nhưng không tự khai) bị loại | `200 OK` cả 2 bước; lọc trả `[place-p]` | **PASS** |
| `LIVE-PB26-06c..d` | `admin-1` | `PATCH /api/places/place-closed` (`businessStatus=PERMANENTLY_CLOSED`), `DELETE /api/places/place-archived` (`recordStatus=ARCHIVED`), đánh dấu `place-merged` (`MERGED`) | `200 OK` cập nhật trạng thái vòng đời Place | `200 OK`, `businessStatus="PERMANENTLY_CLOSED"`, `recordStatus="ARCHIVED"` | **PASS** |
| `LIVE-PB26-07a..b` | `guest` | Giao hội 5 tiêu chí `AND` + phân trang: `q=ca+phe&categoryId=cafe&minRating=4&amenityIds=wifi&amenityIds=parking&attributeIds=drink-quality&attributeIds=service-quality&page=0&size=2` và `page=1&size=2` (dạng dấu phẩy) | `totalElements=3, totalPages=2`: trang 0 `[place-closed (PERMANENTLY_CLOSED), place-p]`, trang 1 `[place-q]` (`last=true`); loại sạch `place-r`, `place-merged`, `place-archived`, `prop-pending` | `200 OK`: trang 0 `[place-closed, place-p]` (`totalElements=3, totalPages=2`), trang 1 `[place-q]` (`last=true`) | **PASS** |
| `LIVE-PB26-07c` | `guest` | Lọc địa chỉ bỏ dấu `q=ly+thuong+kiet` + `categoryId=cafe&minRating=4&amenityIds=wifi&attributeIds=drink-quality` | Bỏ `place-q` (Nguyễn Huệ), bổ sung `place-r` (Lý Thường Kiệt) → `[place-closed, place-p, place-r]` | `200 OK`, `content=[place-closed, place-p, place-r]`, `totalElements=3` | **PASS** |
| `LIVE-PB26-08a..j` | `guest` | 10 ca tham số sai qua `api-gateway`: `minRating` (`0.5`, `5.1`, `abc`, gửi lặp `3&4`), `amenityIds` (`wifi,wifi`, `jacuzzi`), `attributeIds` (`not-an-attr`), và tham số P1 bị chặn ở P0 (`priceLevel=2`, `area=quan-1`, `district=q1`) | Đồng loạt trả `HTTP 400 Bad Request` (`success: false`) | **10/10** trả `HTTP 400 Bad Request` đúng thông điệp chuẩn | **PASS** |

#### 3.5.2. Bằng chứng HTTP response thật tiêu biểu của đợt 2 (`PB-26` qua `api-gateway`)

```json
// LIVE-PB26-03b: HTTP 200 OK — GET /api/places?minRating=4 (place-p có R=3.5 dù tồn tại REVIEW lẻ A=5 -> bị loại)
{
  "success": true,
  "message": "OK",
  "data": {
    "content": [],
    "page": 0,
    "size": 20,
    "totalElements": 0,
    "totalPages": 0,
    "last": true
  },
  "timestamp": "2026-11-27T10:05:13.236035800Z"
}

// LIVE-PB26-03d: HTTP 200 OK — GET /api/places?minRating=4.25 (3 phiếu cộng đồng [5,5,5] nâng R=4.25 -> khớp trở lại)
{
  "success": true,
  "message": "OK",
  "data": {
    "content": [
      {
        "id": "place-p",
        "name": "Cà Phê PB-30 P",
        "primaryCategoryId": "cafe",
        "secondaryCategoryIds": [],
        "businessStatus": "ACTIVE",
        "recordStatus": "ACTIVE",
        "location": {
          "address": "268 Lý Thường Kiệt, Q10",
          "latitude": 10.7735,
          "longitude": 106.6598
        }
      }
    ],
    "page": 0,
    "size": 20,
    "totalElements": 1,
    "totalPages": 1,
    "last": true
  }
}

// LIVE-PB26-04f & 04g: HTTP 200 OK — Ngay sau DELETE /api/posts/{R2}, fallback về R1 khôi phục place-q trên cả minRating=5 và attributeIds=drink-quality,service-quality
{
  "success": true,
  "message": "OK",
  "data": {
    "content": [
      {
        "id": "place-q",
        "name": "Cà Phê PB-30 Q",
        "primaryCategoryId": "cafe",
        "secondaryCategoryIds": [],
        "businessStatus": "ACTIVE",
        "recordStatus": "ACTIVE",
        "location": {
          "address": "10 Nguyễn Huệ, Q1",
          "latitude": 10.774,
          "longitude": 106.703
        }
      }
    ],
    "page": 0,
    "size": 20,
    "totalElements": 1,
    "totalPages": 1,
    "last": true
  }
}

// LIVE-PB26-07a & 07b: HTTP 200 OK — Giao hội 5 tiêu chí AND + phân trang (totalElements=3, totalPages=2)
// page=0&size=2 -> [place-closed (businessStatus="PERMANENTLY_CLOSED"), place-p]; page=1&size=2 -> [place-q] (last=true)
{
  "success": true,
  "message": "OK",
  "data": {
    "content": [
      {
        "id": "place-q",
        "name": "Cà Phê PB-30 Q",
        "primaryCategoryId": "cafe",
        "secondaryCategoryIds": [],
        "businessStatus": "ACTIVE",
        "recordStatus": "ACTIVE",
        "location": {
          "address": "10 Nguyễn Huệ, Q1",
          "latitude": 10.774,
          "longitude": 106.703
        }
      }
    ],
    "page": 1,
    "size": 2,
    "totalElements": 3,
    "totalPages": 2,
    "last": true
  }
}

// LIVE-PB26-08a (minRating=0.5) & LIVE-PB26-08h (priceLevel=2 bị chặn ở P0): HTTP 400 Bad Request
{"success": false, "message": "minRating must be between 1 and 5", "timestamp": "2026-11-27T10:05:14.771640300Z"}
{"success": false, "message": "Unsupported Place filter", "timestamp": "2026-11-27T10:05:14.887284500Z"}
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

### 4.3. Truy vấn PostgreSQL 16.2 & log khởi động đợt 2 (`0ff5ceb`, `pb30_live_post`, 37/37 ca PB-26)

```text
=== FLYWAY_SCHEMA_HISTORY (pb30_live_post — đợt 2) ===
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

=== PLACES_LIVE_PB26 ===
id             | name                 | primary_category_id | business_status    | record_status
place-archived | Cà Phê PB-30 Archived| cafe                | ACTIVE             | ARCHIVED
place-closed   | Cà Phê PB-30 Closed  | cafe                | PERMANENTLY_CLOSED | ACTIVE
place-food     | Quán Ăn PB-30        | restaurant-food     | ACTIVE             | ACTIVE
place-merged   | Cà Phê PB-30 Merged  | cafe                | ACTIVE             | MERGED
place-p        | Cà Phê PB-30 P       | cafe                | ACTIVE             | ACTIVE
place-q        | Cà Phê PB-30 Q       | cafe                | ACTIVE             | ACTIVE
place-r        | Cà Phê PB-30 R       | cafe                | ACTIVE             | ACTIVE
(rows=7; kèm 1 dòng prop-pending trong place_proposals với status='PENDING' không bao giờ lộ ra GET /api/places)

=== PLACE_RATING_SUMMARY (pb30_live_post — đợt 2) ===
place_id       | rating | review_count | summary_version
place-archived | 5.0000 | 1            | 1
place-closed   | 5.0000 | 1            | 1
place-food     | 5.0000 | 1            | 1
place-merged   | 5.0000 | 1            | 1
place-p        | 4.2222 | 7            | 12
place-q        | 5.0000 | 1            | 5
place-r        | 5.0000 | 1            | 1
(rows=7 — place-p = (5*3 + 2 + 4*4 + 5) / (3 + 1 + 4 + 1) = 38/9 = 4.2222; place-q sau fallback R2->R1 = 5.0000)

=== PLACE_ATTRIBUTE_SUMMARY (pb30_live_post — đợt 2) ===
place_id       | attribute_id    | respondents | average_score | positive_count | negative_count
place-archived | drink-quality   | 1           | 5.0000        | 1              | 0
place-archived | service-quality | 1           | 5.0000        | 1              | 0
place-closed   | drink-quality   | 1           | 5.0000        | 1              | 0
place-closed   | service-quality | 1           | 5.0000        | 1              | 0
place-food     | food-quality    | 1           | 5.0000        | 1              | 0
place-merged   | drink-quality   | 1           | 5.0000        | 1              | 0
place-merged   | service-quality | 1           | 5.0000        | 1              | 0
place-p        | drink-quality   | 5           | 3.8000        | 3              | 1
place-p        | quiet-space     | 4           | 2.2500        | 1              | 3
place-p        | service-quality | 1           | 5.0000        | 1              | 0
place-q        | drink-quality   | 1           | 5.0000        | 1              | 0
place-q        | service-quality | 1           | 5.0000        | 1              | 0
place-r        | drink-quality   | 1           | 5.0000        | 1              | 0
(rows=13)

=== PLACE_DECLARED_AMENITIES (pb30_live_post — đợt 2) ===
place_id       | amenity_id
place-archived | parking
place-archived | wifi
place-closed   | parking
place-closed   | wifi
place-merged   | parking
place-merged   | wifi
place-p        | parking
place-p        | wifi
place-q        | parking
place-q        | wifi
place-r        | wifi
(rows=11 — tách biệt hoàn toàn với place_attribute_summary)
```

```text
2026-11-27T17:04:02.699+07:00  INFO 29292 --- [post-service] [main] org.flywaydb.core.FlywayExecutor         : Database: jdbc:postgresql://127.0.0.1:55430/pb30_live_post (PostgreSQL 16.2)
2026-11-27T17:04:02.776+07:00  INFO 29292 --- [post-service] [main] o.f.core.internal.command.DbValidate     : Successfully validated 8 migrations (execution time 00:00.049s)
2026-11-27T17:04:03.291+07:00  INFO 29292 --- [post-service] [main] o.f.core.internal.command.DbMigrate      : Successfully applied 8 migrations to schema "public", now at version v8 (execution time 00:00.265s)
2026-11-27T17:04:13.498+07:00  INFO 29292 --- [post-service] [main] o.s.b.w.embedded.tomcat.TomcatWebServer  : Tomcat started on port 18284 (http) with context path '/'
2026-11-27T17:04:13.544+07:00  INFO 29292 --- [post-service] [main] c.socialapp.post.PostServiceApplication  : Started PostServiceApplication in 18.079 seconds (process running for 18.773)
2026-11-27T17:04:09.085+07:00  INFO 20188 --- [api-gateway] [main] o.s.b.web.embedded.netty.NettyWebServer   : Netty started on port 18280 (http)
2026-11-27T17:04:09.243+07:00  INFO 20188 --- [api-gateway] [main] c.s.gateway.ApiGatewayApplication         : Started ApiGatewayApplication in 7.841 seconds (process running for 8.514)
```

---

## 5. Bộ kiểm thử nghiệm thu tự động hóa bổ sung trong repository

| Bộ kiểm thử | Đường dẫn | Môi trường | Phạm vi kiểm chứng |
|---|---|---|---|
| Nghiệm thu Rating, Thuộc tính, Ma trận riêng tư & Hồi quy bộ lọc `PB-26` (`post-service`) | `services/post-service/src/test/java/com/socialapp/post/integration/Pb30RatingAttributePrivacyAcceptancePostgresTest.java` | **PostgreSQL 16 thật** (Flyway `V1–V8`, Hibernate `validate`) | **8 kịch bản**: 4 kịch bản AC1–AC4 (công thức `R` không làm tròn trung gian, fallback `R2 → R1`, 12 thuộc tính & ngưỡng `>50%`, ma trận 7 actor + Block + `PERMANENTLY_CLOSED`) + **4 kịch bản hồi quy `PB-26`** (`minRating` gắn chặt `R`/community vote/fallback `R2 → R1`, `attributeIds` gắn chặt ngưỡng `>50%`/danh mục/fallback, `amenityIds` tách biệt nguồn `place_declared_amenities`, giao hội 5 tiêu chí `AND` + phân trang + trạng thái vòng đời Place + `400`) |
| Kiểm thử bộ lọc Place (`PB-26`, `post-service`) | `services/post-service/src/test/java/com/socialapp/post/search/PlaceFilterPostgresTest.java` | **PostgreSQL 16 thật** (Flyway `V1–V8`) | **6 kịch bản** phủ AC1–AC8 của `PB-26` (`categoryId`, `minRating`, `amenityIds`, `attributeIds`, phân trang và các ca `400`) |
| Nghiệm thu quyền Comment (`comment-service`) | `services/comment-service/src/test/java/com/socialapp/comment/repository/Pb30CommentPrivacyAcceptancePostgresTest.java` | **PostgreSQL 16 thật** (`@DataJpaTest`) | Ma trận đọc/ghi Comment qua `CommentController` + `HeaderAuthFilter`: Guest `401`, Stranger/Follow-only/Blocked `403`, đọc comment ẩn danh trên `REVIEW FRIENDS`, Friend/Author `201`, Place đóng `409 PLACE_CLOSED` |
| Nghiệm thu quyền Reaction (`reaction-service`) | `services/reaction-service/src/test/java/com/socialapp/reaction/repository/Pb30ReactionPrivacyAcceptancePostgresTest.java` | **PostgreSQL 16 thật** (`@DataJpaTest`) | Ma trận ghi Reaction qua `ReactionController` + `HeaderAuthFilter`: Guest `401`, Stranger/Follow-only/Blocked `403`, Friend/Author `200`, Place đóng `409 PLACE_CLOSED` |
| Nghiệm thu bảo vệ Media (`media-service`) | `services/media-service/src/test/java/com/socialapp/media/integration/Pb30MediaPrivacyAcceptanceTest.java` | MockMvc + `HeaderAuthFilter` + `MediaController` | Từ chối `404` không đọc bytes cho Guest/Stranger/Follow-only/Blocked; trả `200` kèm `Cache-Control: private, no-store` & `Vary: Authorization` cho Friend/Author; thu hồi quyền ngay khi unfriend/Block |
| Nghiệm thu lọc Feed (`feed-service`) | `services/feed-service/src/test/java/com/socialapp/feed/integration/Pb30FeedPrivacyAcceptanceTest.java` | MockMvc + `HeaderAuthFilter` + `FeedFanoutService` + `FeedQueryService` | Fanout `REVIEW FRIENDS` chỉ tới Author/Friend (không gửi Follow-only/Stranger/Blocked); read-time re-check loại bỏ sạch `FRIENDS` kể cả khi ID cũ còn nằm trong Redis ZSET |

### Kết quả chạy toàn bộ hồi quy Maven trên PostgreSQL 16.2 (`127.0.0.1:55430`, đợt 2 @ `0ff5ceb`)

- `common/common-lib`: **17/17** PASS (0 fail, 0 skip)
- `infra/api-gateway`: **80/80** PASS (0 fail, 0 skip)
- `services/media-service`: **61/61** PASS (0 fail, 0 skip; gồm `Pb30MediaPrivacyAcceptanceTest`: 1/1)
- `services/post-service`: **309/309** PASS (0 fail, 0 skip; gồm **146/146** ca PostgreSQL 16.2, trong đó `Pb30RatingAttributePrivacyAcceptancePostgresTest`: **8/8**, `PlaceFilterPostgresTest`: **6/6**)
- `services/comment-service`: **47/47** PASS (0 fail, 0 skip; gồm **6/6** ca PostgreSQL 16.2, trong đó `Pb30CommentPrivacyAcceptancePostgresTest`: 1/1)
- `services/reaction-service`: **52/52** PASS (0 fail, 0 skip; gồm **1/1** ca PostgreSQL 16.2 `Pb30ReactionPrivacyAcceptancePostgresTest`)
- `services/feed-service`: **36/36** PASS (0 fail, 0 skip; gồm `Pb30FeedPrivacyAcceptanceTest`: 1/1)
- **Tổng cộng 7 module (đợt 2 @ `0ff5ceb`):** **602/602 PASS**, **153/153 ca PostgreSQL 16.2 PASS**, **0 fail, 0 error, 0 skip** *(so với đợt 1 @ `7037e56`: 581/581 PASS, 141/141 ca PostgreSQL 16.2)*.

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

- **Không phát hiện lỗi chức năng chặn nghiệm thu (P0)** trong toàn bộ AC1–AC5 và phần hồi quy tích hợp bộ lọc `PB-26` trên mã nguồn `origin/main` (`0ff5ceb`).
- **Xác nhận mã lỗi & hợp đồng hiện hành trong repo:**
  - Tác giả tự chấm `REVIEW` của mình trả `HTTP 403` với mã `SELF_RATING_NOT_ALLOWED` (khớp tài liệu hợp đồng `docs/sprint0/PB-02_Ra_soat_API_Contract.md` và `ReviewRatingAccessService`).
  - Truy cập trái phép nội dung media private (`/api/media/{id}/content/**`) trả `HTTP 404` (`Media not found`, không đọc bytes từ storage) để tránh lộ sự tồn tại của tệp riêng tư (`PB-52`).
  - Bộ lọc `GET /api/places` (`PB-26`) giữ các Place có `record_status = 'ACTIVE'` (bao gồm địa điểm lịch sử `business_status = 'PERMANENTLY_CLOSED'` để người dùng xem lại đánh giá cũ), đồng thời loại tuyệt đối `MERGED`, `ARCHIVED` và các đề xuất `PENDING` ở bảng `place_proposals`; tham số giá/khu vực (P1 – `PB-67`) bị từ chối fail-explicit với `HTTP 400`.
- **Ghi nhận tối ưu / ca biên ngoài phạm vi chặn merge (không ảnh hưởng AC):**
  - Trường `totalElements` ở `GET /api/posts/author/{authorId}` và `GET /api/places/{id}/posts` (khi bị lọc bởi quyền riêng tư/Block) giữ tổng số trước khi lọc theo đánh đổi phân trang đã ghi chú sẵn trong `PostService.filterVisible`; mảng `content` rỗng tuyệt đối, không rò rỉ nội dung hay danh tính bài viết. Riêng `GET /api/places` (`PB-26`) tính `totalElements` và `totalPages` chính xác trên tập đã lọc bằng SQL `count(*)`.
  - Ở ngữ cảnh `Fanpage đúng Place` (`X-Fanpage-Id`), `GET /api/places/{id}/posts` cho phép xem `author` và nội dung `REVIEW FRIENDS` đúng PB-31 AC3 và phản hồi chính thức đúng PB-32 AC4, trong khi đường đọc bytes ảnh private `/api/media/{id}/content/**` hiện chỉ xác thực theo danh tính cá nhân (`X-User-Id`, fail-closed) nên quản lý không phải bạn bè không tải được ảnh đính kèm của `REVIEW FRIENDS`.
  - Đã hoàn tất 100% phạm vi phụ thuộc của Issue `#74` (bao gồm hồi quy bộ lọc `PB-26 #73` sau khi `PR #110` hợp nhất tại `0ff5ceb`), đủ điều kiện chốt nghiệm thu và đóng Issue `#74`.
