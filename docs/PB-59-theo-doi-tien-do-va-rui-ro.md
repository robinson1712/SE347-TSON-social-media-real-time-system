# PB-59 — Theo dõi tiến độ, đường găng P0 và sổ đăng ký rủi ro (SE347)

Tài liệu điều phối nội bộ theo dõi tiến độ thực tế, sổ quản lý điểm nghẽn (**Blocker P0**), phân tích đường găng (**Critical Path**) và rủi ro trễ mốc cho **Issue #90 (`PB-59`)** của đồ án học phần **SE347 — Công nghệ web và ứng dụng**.

- **Repository:** `robinson1712/SE347-TSON-social-media-real-time-system`
- **Issue / Milestone:** `#90` · `Sprint 3` · Ưu tiên `P0` · `3 SP`
- **Người phụ trách:** Nguyễn Tiến Sơn (`@Jandz01`) · **Reviewer chéo:** Võ Ngọc Diễm (`@lildiem1105`)
- **Thành viên tham gia (3 thành viên):** Nguyễn Tiến Sơn (`@Jandz01`), Nguyễn Hữu Trường Sơn (`@robinson1712`), Võ Ngọc Diễm (`@lildiem1105`)
- **Mốc đối chiếu dữ liệu thật:** nhánh `origin/main` tại commit `043a278` (`Merge pull request #99`, CI/CD run `#45806788551` đạt `SUCCESS` — kế tiếp mốc `b713597` / CI run `#45803376753`), toàn bộ `66` GitHub Issues (`38 CLOSED`, `28 OPEN`) và các Pull Requests tính đến ngày `26/11/2026`.

> **Ghi chú đồng bộ phân vai với tài liệu Sprint 0 (`PB-57`, `PB-58`):** So với bản nháp lập ngày `21/11/2026` trong [`docs/sprint0/PB-57_Phan_vai_3_thanh_vien.docx`](sprint0/PB-57_Phan_vai_3_thanh_vien.docx) và [`docs/sprint0/PB-58_Sprint_Plan_SE347.docx`](sprint0/PB-58_Sprint_Plan_SE347.docx), tài khoản GitHub của Võ Ngọc Diễm đã được xác minh là `@lildiem1105`, bổ sung cơ chế review chéo giữa 3 thành viên và tái cân bằng khối lượng Sprint 2–3 trực tiếp trên GitHub Issues. Toàn bộ số liệu dưới đây đối chiếu 100% theo dữ liệu thật trên GitHub Issues, Pull Requests và `git log origin/main`.

### Nguyên tắc ghi nhận tiến độ & chống số liệu ảo (AC1, AC4)

1. **Phân tách 3 trạng thái độc lập:**
   - **Hoàn thành (`Merged trên main`):** Issue ở trạng thái `CLOSED` và commit hợp nhất của PR tương ứng là tổ tiên trực tiếp của `origin/main` (`git merge-base --is-ancestor`), kèm bằng chứng tài liệu, mã nguồn hoặc kiểm thử/CI đã chạy pass.
   - **Đang chờ review (`PR mở, chưa merge`):** Đã mở Pull Request nhắm `main` nhưng **chưa hợp nhất vào `main`** — **tuyệt đối không cộng** vào số lượng hay tỷ lệ hoàn thành.
   - **Chưa làm (`Chưa có PR`):** Issue `OPEN`, chưa có Pull Request — ghi nhận `0%` (**Chưa thực thi**), không suy diễn tỷ lệ hoàn thành từng phần.
2. **Quản trị Blocker P0 (AC2):** Blocker đã phát hiện chỉ được chuyển sang danh mục **Đã gỡ** khi có commit/PR trên `main` và kiểm thử chứng minh; không xóa khỏi sổ theo dõi trước khi kiểm chứng.
3. **Bảo vệ phạm vi P0 trước P1 (AC3):** Toàn bộ `7` issue `P1` mở rộng (`#92`–`#98`, `37 SP`) bị áp dụng cổng đóng băng merge vào `main` cho tới khi chốt xong cổng bảo mật `#82 PB-38` và kiểm thử hồi quy toàn hệ thống `#85 PB-39` (riêng `#97 PB-66` có PR `#102` chuẩn bị sẵn độc lập `0%` xung đột nhưng **chỉ được merge sau cổng P0** và không tính vào hoàn thành).

---

## 1. Tổng hợp tiến độ định lượng & Bằng chứng kiểm thử (AC4)

### 1.1. Tiến độ theo từng Sprint và mức ưu tiên (Khớp 66/66 Issue)

| Giai đoạn / Nhóm | Phạm vi Issue | Tổng Issue | Hoàn thành (`Merged trên main`) | Đang chờ review (`PR mở`) | Chưa làm (`Chưa có PR`) | Tỷ lệ hoàn thành thật (`Merged`) | Story Points Sprint 3 (Đã merge / Tổng) |
| --- | --- | ---: | ---: | ---: | ---: | ---: | ---: |
| **Sprint 0 — Baseline (P0)** | `#2`–`#11` | 10 | 10 | 0 | 0 | **100,0%** (10/10) | — *(chưa gán SP theo PB-58)* |
| **Sprint 1 — Nền tảng MVP (P0)** | `#13`–`#21` | 9 | 9 | 0 | 0 | **100,0%** (9/9) | — |
| **Sprint 2 — Luồng cốt lõi (P0)** | `#32`–`#50` | 19 | 19 | 0 | 0 | **100,0%** (19/19) | — |
| **Sprint 3 — Đường găng MVP (P0)** | `#71`–`#91` | 21 | 0 | 3 | 18 | **0,0%** (0/21 — Chưa merge) | `0 / 118 SP` |
| **Sprint 3 — Mở rộng (P1 — Bảo vệ cổng P0)** | `#92`–`#98` | 7 | 0 | 1 | 6 | **0,0%** (0/7 — Chưa merge) | `0 / 37 SP` |
| **Tổng phạm vi P0 (Sprint 0–3)** | 59 Issue P0 | **59** | **38** | **3** | **18** | **64,4%** (38/59) | `0 / 118 SP` *(Sprint 3 P0)* |
| **Tổng toàn bộ Backlog SE347** | 66 Issue | **66** | **38** | **4** | **24** | **57,6%** (38/66) | `0 / 155 SP` *(Sprint 3)* |

- **Đối soát 4 Issue `Đang chờ review` (`0` tính vào hoàn thành):**
  - **Sprint 3 P0 (3 Issue):**
    - `#71 PB-23`: PR `#100` (`pb-23-12-thuoc-tinh-moi-tac-gia-mot-cau-tra-loi-hieu-luc`, HEAD `9ec6ecc`, CI run `#45808010081` PASS `2/2`, `MERGEABLE`; `post-service` `266/266` gồm `PlaceAttributePostgresTest` `9/9`, `api-gateway` `68/68`), chờ review chéo `@robinson1712`.
    - `#72 PB-24`: PR `#101` (`pb-24-hien-thi-uu-nhuoc-diem-kem-so-nguoi-phan-hoi`, HEAD `e71b086`, CI run `#45808268632` PASS `2/2`, `MERGEABLE`; FE unit `97/97`, Chrome connected `11/11`), chờ review chéo `@lildiem1105`.
    - `#90 PB-59`: tài liệu này (`docs/PB-59-theo-doi-tien-do-va-rui-ro.md`, nhánh `pb-59-theo-doi-tien-do-va-rui-ro`), mở PR chờ review chéo `@lildiem1105`.
  - **Sprint 3 P1 (1 Issue — hoãn merge sau cổng P0 `#82 PB-38` & `#85 PB-39`):**
    - `#97 PB-66`: PR `#102` (`pb-66-luu-bai-viet-xac-minh-api-saved-va-bo-sung-giao-dien`, HEAD `3327a26`, CI run `#45810960142` PASS `2/2`, `MERGEABLE`, kiểm chứng `6/6` hoán vị `0 conflict` với PR `#100` & `#101`), chờ review chéo `@robinson1712` và **chỉ merge sau cổng P0**.
- **Đối soát phép cộng:** `38 Hoàn thành + 4 Đang chờ review + 24 Chưa làm = 66 Issue` (trùng khớp 100% `38 CLOSED + 28 OPEN = 66` trên GitHub tại mốc `043a278`). Ngoài ra trên `main` còn có 2 PR hạ tầng/refactor không gắn số PB (`PR #1` commit `dea24b9` khởi tạo UI + hạ tầng ngày `02/11/2026` và `PR #25` commit `30f1288` lược bỏ 5 service ngoài phạm vi P0 ngày `22/11/2026`).

### 1.2. Tiến độ phân bổ theo từng thành viên (3 thành viên SE347)

| Thành viên | Vai trò chính hiện hành | Sprint 0 | Sprint 1 | Sprint 2 | Sprint 3 P0 | Sprint 3 P1 | Tổng hoàn thành (`Merged`) | Đang chờ review (`PR mở`) | Chưa làm (`Chưa có PR`) | Khối lượng Sprint 3 (P0 / P1) |
| --- | --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| **Nguyễn Tiến Sơn** (`@Jandz01`) | Frontend Next.js, QA/Tích hợp, Tài liệu & Điều phối | 10/10 | 3/3 | 8/8 | 0/9 | 0/1 | **21/31** (67,7%) | 4 (`#71`, `#72`, `#90`, `#97` P1) | 6 (6 P0 + 0 P1) | `47 SP` P0 / `3 SP` P1 (`0 SP` merged) |
| **Nguyễn Hữu Trường Sơn** (`@robinson1712`) | Backend lõi, Kiến trúc, Bảo mật, Chat STOMP, Azure | 0/0 | 4/4 | 6/6 | 0/8 | 0/2 | **10/20** (50,0%) | 0 | 10 (8 P0 + 2 P1) | `48 SP` P0 / `8 SP` P1 (`0 SP` merged) |
| **Võ Ngọc Diễm** (`@lildiem1105`) | Backend Place/Proposal/Fanpage, Bộ lọc, Kiểm duyệt | 0/0 | 2/2 | 5/5 | 0/4 | 0/4 | **7/15** (46,7%) | 0 | 8 (4 P0 + 4 P1) | `23 SP` P0 / `26 SP` P1 (`0 SP` merged) |
| **Tổng cộng toàn nhóm** | **3 thành viên** | **10/10** | **9/9** | **19/19** | **0/21** | **0/7** | **38/66** (57,6%) | **4** | **24** (18 P0 + 6 P1) | **`118 SP` P0 / `37 SP` P1** (`0 SP` merged) |

> **Nhận xét cân đối tải Sprint 3 P0:** Sau khi khép sổ 100% Sprint 2 (`19/19` với PR `#99`) và `@Jandz01` hoàn tất đợt 1 (`#71` 8 SP + `#72` 5 SP + `#90` 3 SP = `16 SP` P0 đang mở PR, kèm PR chuẩn bị sẵn `#97` 3 SP P1), khối lượng P0 còn lại chưa có PR là **`102 SP`**: `@robinson1712` giữ **`48 SP`** (nặng nhất, tập trung đường găng Chat STOMP `16 SP`, Bảo mật + Fix BE `13 SP`, Azure + Demo/Release `14 SP`, Thông báo `5 SP`), `@Jandz01` còn **`31 SP`** (chủ yếu ở khâu QA/Hồi quy/Tài liệu cuối Sprint phụ thuộc đầu nguồn), và `@lildiem1105` giữ **`23 SP`** (`Fanpage` `13 SP`, `Bộ lọc` `5 SP`, `Kiểm duyệt` `5 SP` — nút cổ chai mở khóa QA cho cả 2 thành viên còn lại).

### 1.3. Tổng hợp kết quả kiểm thử tự động hiện có trên `origin/main` (`043a278`)

Số liệu trích xuất trực tiếp từ GitHub Actions **CI/CD Run `#45806788551`** chạy trên commit mới nhất `043a278` (`Merge pull request #99`, ngày `26/11/2026`, kế tiếp mốc `b713597` run `#45803376753` vốn đạt `876/876` Maven tests):

| Hạng mục kiểm thử / Pipeline | Bộ công cụ & Cấu hình thực thi | Kết quả thực tế trên `main` (`043a278`) | Trạng thái |
| --- | --- | --- | --- |
| **Backend Maven (16 module Reactor)** | Java 17 + PostgreSQL native (`RUN_NATIVE_POSTGRES_TESTS=true`, `mvn -B clean install`, 04:09 phút) | **893/893 tests PASS** (`0` fail, `0` error, `0` skip; tăng `+17` test từ `876` tại `b713597` sau merge PR `#99`) trên 13 module có test + 3 module hạ tầng (`social-media-backend`, `eureka-server`, `config-server`) build `SUCCESS` | **PASS** |
| ↳ Chi tiết từng module Backend | Surefire reports (`ci_backend` job `#139864037030`) | `post-service` **268** (gồm `PostMigrationPostgresTest` **11/11** không skip), `user-service` **129**, `auth-service` **116**, `api-gateway` **65**, `media-service` **60**, `comment-service` **46**, `fanpage-service` **43**, `notification-service` **36**, `feed-service` **35**, `chat-service` **32**, `reaction-service` **30**, `moderation-service` **17**, `common-lib` **16** | **PASS** |
| **Hạ tầng triển khai & rollback Azure** | `python -m unittest discover -s infra/azure/tests` | **48/48 tests PASS** (`7,775s`, kiểm tra release gate, bootstrap gate, checksum, rollback) | **PASS** |
| **Frontend Next.js — Runner, Lint, Unit, Typecheck, Build** | `node --test ../infra/no-docker/nextjs/run.test.mjs`, `npm run lint`, `npm run test:unit`, `npm run typecheck`, `npm run build` | Runner **1/1 PASS**, ESLint **0 lỗi**, Unit **92/92 PASS**, `tsc --noEmit` **PASS**, Webpack build **PASS** (`8,4s`) | **PASS** |
| **Frontend Next.js — Trình duyệt Chrome tích hợp** | `test_chrome_startup.py` & `python tests/run_connected.py` (fixture HTTP/STOMP) | Chrome startup **8/8 PASS** (`0,050s`); Connected integration **10/10 nhóm PASS** (`profile`, `posts`, `screens`, `chat`, `password_reset`, `password_change`, `private_media`, `places`, `sprint2_flow`, `relationships`) | **PASS** |
| **Kiểm thử QA & Bảo mật Sprint 3** | `#74 PB-30`, `#81 PB-37`, `#82 PB-38`, `#85 PB-39` | **Chưa thực thi** (đang chờ hợp nhất các nhánh tiền đề Sprint 3) | **Chưa thực thi (0%)** |
| **Triển khai thực tế Staging / Azure / Cloudflare** | Workflow `Publish backend release` (`#45807664884`) & job `Deploy Next.js production to Cloudflare Workers` | **`SKIPPED`** (chưa kích hoạt biến triển khai & cấu hình hạ tầng thật; thuộc phạm vi `#86 PB-42`) | **Chưa thực thi (0%)** |

---

## 2. Bảng theo dõi trạng thái toàn bộ 66 Issue có bằng chứng (AC1)

### 2.1. Sprint 0 — Baseline (10/10 Hoàn thành — 100,0%)

Toàn bộ `10` issue Sprint 0 được hợp nhất vào `main` qua **PR `#12`** (merge commit `8232c08`, ngày `21/11/2026`, tác giả `@Jandz01`, `11 files changed, +5084 lines`):

| Issue | Mã PB | Hạng mục | Phụ trách | Trạng thái thực tế | Bằng chứng kiểm chứng trên repo (`origin/main`) |
| --- | --- | --- | --- | --- | --- |
| `#2` | `PB-01` | Chốt kiến trúc microservices và quyền sở hữu dữ liệu | `@Jandz01` | **Hoàn thành** (`Merged`) | PR `#12` (`8232c08`) · [`docs/sprint0/PB-01_Kien_truc_D06.md`](sprint0/PB-01_Kien_truc_D06.md) |
| `#3` | `PB-02` | Thiết kế DTO và hợp đồng API (OpenAPI) cho Place, Post, Review | `@Jandz01` | **Hoàn thành** (`Merged`) | PR `#12` (`8232c08`) · [`docs/sprint0/PB-02_OpenAPI.json`](sprint0/PB-02_OpenAPI.json) (đã đồng bộ tiếp ở PR `#58` `f7fb6ac`) & [`PB-02_Ra_soat_API_Contract.md`](sprint0/PB-02_Ra_soat_API_Contract.md) |
| `#4` | `PB-04` | Thiết lập môi trường phát triển native (không Docker) | `@Jandz01` | **Hoàn thành** (`Merged`) | PR `#12` (`8232c08`) · [`docs/sprint0/PB-04_Checklist_moi_truong.md`](sprint0/PB-04_Checklist_moi_truong.md) & `infra/no-docker/` |
| `#5` | `PB-05` | Kiểm thử tích hợp đăng nhập, đăng bài và tải lại | `@Jandz01` | **Hoàn thành** (`Merged`) | PR `#12` (`8232c08`) · [`docs/sprint0/PB-05_Kich_ban_smoke.md`](sprint0/PB-05_Kich_ban_smoke.md) |
| `#6` | `PB-06` | Rà soát giao diện Next.js trên nhánh main của SE347 | `@Jandz01` | **Hoàn thành** (`Merged`) | PR `#12` (`8232c08`) · [`docs/sprint0/PB-06_Checklist_Nextjs.md`](sprint0/PB-06_Checklist_Nextjs.md) |
| `#7` | `PB-08` | Đồng bộ đặc tả yêu cầu và quy tắc nghiệp vụ | `@Jandz01` | **Hoàn thành** (`Merged`) | PR `#12` (`8232c08`) · [`docs/sprint0/PB-08_SRS_SE347_v1.4.docx`](sprint0/PB-08_SRS_SE347_v1.4.docx) |
| `#8` | `PB-57` | Thống nhất ma trận trách nhiệm công việc | `@Jandz01` | **Hoàn thành** (`Merged`) | PR `#12` (`8232c08`) · [`docs/sprint0/PB-57_Phan_vai_3_thanh_vien.docx`](sprint0/PB-57_Phan_vai_3_thanh_vien.docx) |
| `#9` | `PB-58` | Lập kế hoạch Sprint và phân bổ khối lượng | `@Jandz01` | **Hoàn thành** (`Merged`) | PR `#12` (`8232c08`) · [`docs/sprint0/PB-58_Sprint_Plan_SE347.docx`](sprint0/PB-58_Sprint_Plan_SE347.docx) |
| `#10` | `PB-61` | Đối chiếu quy tắc nghiệp vụ và tính nhất quán | `@Jandz01` | **Hoàn thành** (`Merged`) | PR `#12` (`8232c08`) · [`docs/sprint0/PB-61_Ma_tran_truy_vet_SE347.docx`](sprint0/PB-61_Ma_tran_truy_vet_SE347.docx) |
| `#11` | `PB-62` | Xây dựng và rà soát tiêu chí chấp nhận MVP | `@Jandz01` | **Hoàn thành** (`Merged`) | PR `#12` (`8232c08`) · [`docs/sprint0/PB-62_AT_Test_Cases_SE347.docx`](sprint0/PB-62_AT_Test_Cases_SE347.docx) |

### 2.2. Sprint 1 — Nền tảng MVP (9/9 Hoàn thành — 100,0%)

| Issue | Mã PB | Hạng mục | Phụ trách | Trạng thái thực tế | Bằng chứng kiểm chứng trên repo (`origin/main`) |
| --- | --- | --- | --- | --- | --- |
| `#13` | `PB-03` | Lược đồ dữ liệu và migration cho Place, Post, Review, Attribute | `@robinson1712` | **Hoàn thành** (`Merged`) | PR `#29` (`791aeb4`, ngày `24/11/2026`) · Flyway `V1`–`V5` tại `services/post-service/src/main/resources/db/migration/`, `PostMigrationPostgresTest` (`11/11` PASS trên CI `#45806788551`) |
| `#14` | `PB-09` | Mất phiên đăng nhập sau khi tải lại trang vừa đăng bài | `@Jandz01` | **Hoàn thành** (`Merged`) | PR `#22` (`f79c1a0`, ngày `22/11/2026`, approved `@robinson1712`) · sửa vòng đời phiên Next.js + kiểm thử kết nối `test_connected_posts` |
| `#15` | `PB-10` | Quên/đổi mật khẩu bằng OTP qua email – rà soát và sửa | `@robinson1712` | **Hoàn thành** (`Merged`) | PR `#28` (`1c71143`, ngày `23/11/2026`) · Flyway `auth-service` `V3__password_reset_otps.sql`, [`docs/PB-10-nghiem-thu.md`](PB-10-nghiem-thu.md), `auth-service` `116/116` + `test_connected_password_reset/change` |
| `#16` | `PB-11` | API danh mục 3 lĩnh vực và địa điểm theo chi nhánh | `@lildiem1105` | **Hoàn thành** (`Merged`) | PR `#31` (`f012e3d`, ngày `23/11/2026`) · `CategoryController`, `PlaceController`, `V3__seed_place_categories.sql` & suite test `post-service` |
| `#17` | `PB-12` | Đề xuất địa điểm có ảnh và ghim tọa độ | `@Jandz01` | **Hoàn thành** (`Merged`) | PR `#23` (`ed3e888`, ngày `22/11/2026`, approved `@robinson1712`) · `ProposalController`/`ProposalService` & kiểm thử tích hợp đề xuất địa điểm |
| `#18` | `PB-13` | Chọn ghim tọa độ trên Google Maps khi đề xuất địa điểm | `@Jandz01` | **Hoàn thành** (`Merged`) | PR `#24` (`b1774dc`, ngày `22/11/2026`, approved `@lildiem1105`) · `place-proposal-form.tsx`, `google-maps.ts`, `test_connected_places` PASS |
| `#19` | `PB-16` | SHARE/REVIEW bắt buộc gắn địa điểm hoặc đề xuất đang chờ duyệt | `@lildiem1105` | **Hoàn thành** (`Merged`) | PR `#30` (`0b29d52`, ngày `23/11/2026`) · `PlaceLinkedPostService` buộc gắn `placeId`/`placeProposalId`, phân tách bài chờ `PENDING_PLACE` |
| `#20` | `PB-18` | Thiết lập lưu trữ media, CI và triển khai staging | `@robinson1712` | **Hoàn thành** (`Merged`) | PR `#27` (`f107c96`, ngày `24/11/2026`) · [`docs/PB-18-nghiem-thu.md`](PB-18-nghiem-thu.md), `media-service` `60/60`, `infra/azure/tests` `48/48`, `.github/workflows/ci-cd.yml` & `backend-release.yml` |
| `#21` | `PB-51` | Đăng ký bằng email và số điện thoại, kiểm trạng thái khi cấp token | `@robinson1712` | **Hoàn thành** (`Merged`) | PR `#26` (`16bcc76`, ngày `24/11/2026`) · Flyway `auth-service` `V2__active_phone_unique_index.sql`, kiểm trạng thái tài khoản khi cấp/refresh token (`auth-service` `116/116`) |

### 2.3. Sprint 2 — Luồng cốt lõi (19/19 Hoàn thành — 100,0%)

| Issue | Mã PB | Hạng mục | Phụ trách | Trạng thái thực tế | Bằng chứng kiểm chứng trên repo (`origin/main`) |
| --- | --- | --- | --- | --- | --- |
| `#32` | `PB-14` | Trang chi tiết địa điểm, hiển thị ghim và mở chỉ đường Google Maps | `@Jandz01` | **Hoàn thành** (`Merged`) | PR `#51` (`bcfbba0`, ngày `25/11/2026`, approved `@robinson1712`) · `place-detail.tsx` ghim read-only + URL chỉ đường `%2C`, `test_connected_places` PASS |
| `#33` | `PB-15` | Quản trị viên duyệt đề xuất địa điểm và xử lý bài chờ | `@Jandz01` | **Hoàn thành** (`Merged`) | PR `#53` (`1948b5c`, ngày `25/11/2026`, approved `@robinson1712`) · `V6__proposal_decision_and_pending_posts.sql`, `POST /api/place-proposals/{id}/decision`, `ProposalPostgresTest` |
| `#34` | `PB-17` | Form tạo SHARE/REVIEW với chế độ Công khai/Bạn bè | `@Jandz01` | **Hoàn thành** (`Merged`) | PR `#54` (`101c677`, ngày `25/11/2026`, approved `@robinson1712`, vào `main` qua PR `#57` `f0d7f89`) · `V7__seed_place_attributes.sql`, `PATCH /api/posts/{id}/visibility`, form tạo bài |
| `#35` | `PB-19` | Kịch bản kiểm thử tích hợp Sprint 2: luồng địa điểm → bài viết | `@Jandz01` | **Hoàn thành** (`Merged`) | PR `#57` (`f0d7f89`, ngày `25/11/2026`, approved `@robinson1712`) · [`docs/PB-19-kiem-thu-tich-hop-luong-dia-diem-bai-viet.md`](PB-19-kiem-thu-tich-hop-luong-dia-diem-bai-viet.md), `Sprint2PlaceToPostFlowPostgresTest`, `test_connected_sprint2_flow` |
| `#36` | `PB-20` | Rà soát và hợp nhất luồng Place/Proposal/Post | `@Jandz01` | **Hoàn thành** (`Merged`) | PR `#58` (`f7fb6ac`, ngày `25/11/2026`, approved `@robinson1712`) · [`docs/PB-20-ra-soat-hop-nhat-luong-place-proposal-post.md`](PB-20-ra-soat-hop-nhat-luong-place-proposal-post.md), đồng bộ `PB-02_OpenAPI.json` (`16/16` live response PASS) |
| `#37` | `PB-21` | Tính điểm REVIEW P = 50% A + 50% C, điểm địa điểm trọng số log2 | `@robinson1712` | **Hoàn thành** (`Merged`) | PR `#63` (`c49c8f3`, ngày `26/11/2026`) · `PUT /api/reviews/{id}/community-rating`, `GET /api/reviews/{id}/rating-summary`, `PlaceSummaryRepository`, `ReviewRatingPostgresTest` |
| `#38` | `PB-22` | Cooldown 30 ngày khi tạo REVIEW mới và tối đa 2 lượt sửa chung mỗi REVIEW | `@lildiem1105` | **Hoàn thành** (`Merged`) | PR gộp `#70` (`cb50b6b`, ngày `26/11/2026`, đưa nội dung từ PR xếp chồng `#64` `5b5050a` vào `main`) · `ReviewEditService`, đồng bộ cập nhật `place_rating_summary` (`1005a58`) |
| `#39` | `PB-25` | Tìm địa điểm theo tên hoặc địa chỉ | `@robinson1712` | **Hoàn thành** (`Merged`) | PR `#60` (`981c5f7`, ngày `26/11/2026`) · tìm kiếm không phân biệt dấu tiếng Việt BE + UI (`post-service` `268/268`) |
| `#40` | `PB-27` | REVIEW chế độ Bạn bè: ẩn danh và chỉ đọc cho người ngoài | `@robinson1712` | **Hoàn thành** (`Merged`) | PR gộp `#99` (`043a278`, ngày `26/11/2026`, đưa nội dung từ PR xếp chồng `#65` `367b050` vào `main`) · `FriendsReviewAnonymityTest`, `GlobalExceptionHandlerCodeTest`, `reaction-service` `403 PERMISSION_DENIED`, CI `#45806788551` PASS (`893/893`) *(lưu ý kiểm tra chéo lại trong `#74 PB-30` & `#82 PB-38`)* |
| `#41` | `PB-28` | Kết bạn, theo dõi, chặn – áp dụng ma trận riêng tư | `@Jandz01` | **Hoàn thành** (`Merged`) | PR `#55` (`53f2329`, ngày `26/11/2026`) · `RelationshipPrivacyMatrixTest`, fail-closed `resolveRelationship`, `test_connected_relationships` PASS |
| `#42` | `PB-29` | Giới hạn tần suất API và quan sát sức khỏe dịch vụ | `@Jandz01` | **Hoàn thành** (`Merged`) | PR `#52` (`a20b78a`, ngày `26/11/2026`, approved `@robinson1712`) · `GatewayErrorWebExceptionHandler`, `SensitiveDataMasker`, `/actuator/upstreams` (`ADMIN`), `api-gateway` `65/65` PASS |
| `#43` | `PB-31` | Đăng ký xác minh Fanpage theo từng chi nhánh | `@lildiem1105` | **Hoàn thành** (`Merged`) | PR `#68` (`1658a5c`, ngày `26/11/2026`) · xác minh Fanpage theo chi nhánh, `GET /internal/fanpages/{id}/place-access`, `fanpage-service` `43/43` PASS |
| `#44` | `PB-50` | Áp dụng quy tắc cho Place tạm đóng và đóng vĩnh viễn | `@lildiem1105` | **Hoàn thành** (`Merged`) | PR `#61` (`3c8be80`, ngày `26/11/2026`) · áp dụng `PLACE_CLOSED` nhất quán trên mọi đường ghi Place/Post/Review |
| `#45` | `PB-52` | Bảo vệ ảnh và video của bài Bạn bè khi truy cập bằng URL | `@robinson1712` | **Hoàn thành** (`Merged`) | PR gộp `#99` (`043a278`, ngày `26/11/2026`, đưa nội dung từ PR xếp chồng `#67` `b67f5aa` vào `main`) · `canReadMedia` kiểm lại quyền theo thời gian thực (Guest/Block/Unfriend), `media-service` `60/60`, CI `#45806788551` PASS *(lưu ý kiểm tra chéo lại trong `#74 PB-30` & `#82 PB-38`)* |
| `#46` | `PB-53` | Giới hạn hai lượt sửa nội dung và media cho mỗi SHARE | `@lildiem1105` | **Hoàn thành** (`Merged`) | PR gộp `#70` (`cb50b6b`, ngày `26/11/2026`, đưa nội dung từ PR xếp chồng `#62` `81072dc` vào `main`) · giới hạn 2 lượt sửa SHARE trong `post-service` (`268/268`) |
| `#47` | `PB-54` | Thực thi Block xuyên module ở Backend | `@lildiem1105` | **Hoàn thành** (`Merged`) | PR `#66` (`724ee12`, ngày `26/11/2026`) · chặn tương tác/đọc xuyên `user-service`, `post-service`, `comment-service`, `reaction-service`, `chat-service`, `feed-service` |
| `#48` | `PB-55` | Sửa và kiểm thử hồi quy Feed Follow và bộ đếm Reaction | `@robinson1712` | **Hoàn thành** (`Merged`) | PR `#59` (`3a52c9c`, ngày `26/11/2026`) · `FeedPage` cursor pagination, `FollowService.followerIds/followingIds`, `feed-service` `35/35` & `reaction-service` `30/30` |
| `#49` | `PB-63` | Hồ sơ cá nhân: xem/cập nhật và kiểm soát quyền truy cập | `@Jandz01` | **Hoàn thành** (`Merged`) | PR `#56` (`11dc820`, ngày `26/11/2026`) · `UserProfileRepository.searchVisibleByFullName()` lọc Block trong JPQL, `user-service` `129/129`, `test_connected_profile` PASS |
| `#50` | `PB-64` | Bình luận bài viết: tương tác và phân quyền xuyên API/Feed/Place | `@robinson1712` | **Hoàn thành** (`Merged`) | PR `#69` (`b713597`, ngày `26/11/2026`) · không lộ danh tính `REVIEW FRIENDS`, đồng bộ UI gửi bình luận, `comment-service` `46/46` PASS |

### 2.4. Sprint 3 — Phạm vi P0 bắt buộc cho MVP (0/21 Hoàn thành — 0,0%; 3 Đang chờ review, 18 Chưa làm)

| Issue | Mã PB | Hạng mục | SP | Phụ trách (Reviewer chéo) | Trạng thái thực tế | Hiện trạng & Bằng chứng / Phụ thuộc |
| --- | --- | --- | ---: | --- | --- | --- |
| `#71` | `PB-23` | 12 thuộc tính, mỗi tác giả một câu trả lời hiệu lực | 8 | `@Jandz01` (`@robinson1712`) | **Đang chờ review** *(Chưa merge)* | PR `#100` (`9ec6ecc`, CI run `#45808010081` PASS `2/2`, `MERGEABLE`, 15 file trong `post-service`/`api-gateway`/`PB-02_OpenAPI.json`, `PlaceAttributePostgresTest` `9/9`) — **chưa tính hoàn thành** |
| `#72` | `PB-24` | Hiển thị Ưu/Nhược điểm kèm số người phản hồi | 5 | `@Jandz01` (`@lildiem1105`) | **Đang chờ review** *(Chưa merge)* | PR `#101` (`e71b086`, CI run `#45808268632` PASS `2/2`, `MERGEABLE`, 8 file trong `frontend-web/**`, unit `97/97`, Chrome `11/11`) — **chưa tính hoàn thành** |
| `#73` | `PB-26` | Bộ lọc theo danh mục, điểm, tiện ích, thuộc tính | 5 | `@lildiem1105` (`@Jandz01`) | **Chưa làm** (`Chưa có PR`) | Chưa thực thi (`0%`). Phụ thuộc `#71 PB-23` (`attributeIds`) và `#75 PB-32` (`amenityIds`); phần `categoryId`/`minRating` có thể bắt đầu ngay |
| `#74` | `PB-30` | Kiểm thử nghiệm thu chấm điểm, thuộc tính và quyền riêng tư | 5 | `@Jandz01` (`@robinson1712`) | **Chưa làm** (`Chưa có PR`) | Chưa thực thi (`0%`). Tiền đề Sprint 2 (`#40`, `#45`…) đã lên `main`; hiện còn bị chặn bởi `#71`, `#72`, `#73` |
| `#75` | `PB-32` | Fanpage phản hồi REVIEW và phân quyền quản trị Fanpage | 8 | `@lildiem1105` (`@robinson1712`) | **Chưa làm** (`Chưa có PR`) | Chưa thực thi (`0%`). Tiền đề `#43 PB-31` & `#44 PB-50` đã trên `main` → **sẵn sàng làm ngay** |
| `#76` | `PB-33` | Giao diện quản lý Fanpage | 5 | `@lildiem1105` (`@Jandz01`) | **Chưa làm** (`Chưa có PR`) | Chưa thực thi (`0%`). Nối tiếp `#75 PB-32` (cùng phụ trách `@lildiem1105`) |
| `#77` | `PB-34` | Yêu cầu nhắn tin từ người lạ/Fanpage chờ chấp nhận (WebSocket STOMP) | 8 | `@robinson1712` (`@Jandz01`) | **Chưa làm** (`Chưa có PR`) | Chưa thực thi (`0%`). Tiền đề `#41`, `#43`, `#47` đã trên `main` → **sẵn sàng làm ngay** |
| `#78` | `PB-35` | Giao diện nhắn tin và hộp yêu cầu tin nhắn | 8 | `@robinson1712` (`@Jandz01`) | **Chưa làm** (`Chưa có PR`) | Chưa thực thi (`0%`). Nối tiếp `#77 PB-34` (cùng phụ trách `@robinson1712`) |
| `#79` | `PB-36` | Xử lý báo cáo, khóa tài khoản, nhật ký quản trị | 5 | `@lildiem1105` (`@robinson1712`) | **Chưa làm** (`Chưa có PR`) | Chưa thực thi (`0%`). Tiền đề `#21`, `#37` đã trên `main` → **sẵn sàng làm ngay** (phối hợp tính lại thuộc tính sau `#71`) |
| `#80` | `PB-65` | Thông báo cơ bản: danh sách và kiểm soát quyền riêng tư | 5 | `@robinson1712` (`@lildiem1105`) | **Chưa làm** (`Chưa có PR`) | Chưa thực thi (`0%`). Không có blocker đầu nguồn → **sẵn sàng làm ngay** |
| `#81` | `PB-37` | Kiểm thử Fanpage và nhắn tin | 5 | `@Jandz01` (`@lildiem1105`) | **Chưa làm** (`Chưa có PR`) | Chưa thực thi (`0%`). Bị chặn bởi `#75`, `#76` (Fanpage) và `#77`, `#78` (Chat STOMP) |
| `#82` | `PB-38` | Rà soát JWT và phân quyền trước khi hợp nhất | 5 | `@robinson1712` (`@Jandz01`) | **Chưa làm** (`Chưa có PR`) | Chưa thực thi (`0%`). Cổng bảo mật; phụ thuộc `#75`, `#77`, `#79`, `#80`, `#81` (và rà soát chéo thêm `#40`/`#45` đã vào `main` ở PR `#99`) |
| `#83` | `PB-40` | Sửa lỗi P0 về riêng tư và toàn vẹn dữ liệu (Backend) | 8 | `@robinson1712` (`@lildiem1105`) | **Chưa làm** (`Chưa có PR`) | Chưa thực thi (`0%`). Phụ thuộc phát hiện lỗi từ `#74 PB-30`, `#81 PB-37`, `#82 PB-38` |
| `#84` | `PB-41` | Sửa lỗi giao diện và trải nghiệm (Frontend) | 5 | `@Jandz01` (`@lildiem1105`) | **Chưa làm** (`Chưa có PR`) | Chưa thực thi (`0%`). Phụ thuộc phát hiện lỗi từ `#74 PB-30`, `#81 PB-37`, `#82 PB-38` |
| `#85` | `PB-39` | Kiểm thử hồi quy tích hợp toàn hệ thống | 8 | `@Jandz01` (`@robinson1712`) | **Chưa làm** (`Chưa có PR`) | Chưa thực thi (`0%`). Cổng hồi quy cuối; phụ thuộc `#74`, `#81`, `#82`, `#83`, `#84` |
| `#86` | `PB-42` | Triển khai phiên bản sản phẩm lên Microsoft Azure | 8 | `@robinson1712` (`@Jandz01`) | **Chưa làm** (`Chưa có PR`) | Chưa thực thi (`0%`). Phụ thuộc cổng `#82 PB-38` & `#85 PB-39` (tái sử dụng hạ tầng `PB-18` `infra/azure/`) |
| `#87` | `PB-43` | Chuẩn bị kịch bản demo và slide nghiệm thu | 3 | `@robinson1712` (`@Jandz01`) | **Chưa làm** (`Chưa có PR`) | Chưa thực thi (`0%`). Chốt sau `#85 PB-39` & `#86 PB-42` (dùng URL demo thật) |
| `#88` | `PB-44` | Hoàn thiện đặc tả và kết quả kiểm thử | 5 | `@Jandz01` (`@robinson1712`) | **Chưa làm** (`Chưa có PR`) | Chưa thực thi (`0%`). Chốt sau `#85 PB-39` & `#86 PB-42` |
| `#89` | `PB-45` | Gắn tag phiên bản v1.0 và ghi chú phát hành | 3 | `@robinson1712` (`@Jandz01`) | **Chưa làm** (`Chưa có PR`) | Chưa thực thi (`0%`). Phụ thuộc `#85`, `#86`, `#88` (chỉ tag khi không còn lỗi P0) |
| `#90` | `PB-59` | Theo dõi tiến độ và rủi ro | 3 | `@Jandz01` (`@lildiem1105`) | **Đang chờ review** *(Chưa merge)* | Tài liệu này (`docs/PB-59-theo-doi-tien-do-va-rui-ro.md`, nhánh `pb-59-theo-doi-tien-do-va-rui-ro`), mở PR chờ `@lildiem1105` review — **chưa tính hoàn thành** cho tới khi merge vào `main` |
| `#91` | `PB-60` | Tổ chức Sprint Review và tổng hợp kết quả | 3 | `@Jandz01` (`@lildiem1105`) | **Chưa làm** (`Chưa có PR`) | Chưa thực thi (`0%`). Chốt biên bản nghiệm thu sau khi hoàn tất các hạng mục chính của Sprint 3 |

### 2.5. Sprint 3 — Phạm vi P1 mở rộng (0/7 Hoàn thành — 1 PR chuẩn bị sẵn chờ cổng P0, 6 Đóng băng)

| Issue | Mã PB | Hạng mục | SP | Phụ trách (Reviewer chéo) | Trạng thái thực tế | Điều kiện mở khóa / Hiện trạng (AC3) |
| --- | --- | --- | ---: | --- | --- | --- |
| `#92` | `PB-46` | Gộp địa điểm trùng và chuyển địa chỉ | 8 | `@lildiem1105` (`@robinson1712`) | **Chưa làm** *(Đóng băng P1)* | Chưa thực thi (`0%`). Chỉ xem xét sau khi đóng `#82 PB-38` & `#85 PB-39` |
| `#93` | `PB-47` | Tranh chấp Fanpage và chuyển quyền chủ sở hữu | 8 | `@lildiem1105` (`@robinson1712`) | **Chưa làm** *(Đóng băng P1)* | Chưa thực thi (`0%`). Chỉ xem xét sau khi đóng `#82 PB-38` & `#85 PB-39` |
| `#94` | `PB-48` | Bài quảng bá, ưu đãi, sự kiện của Fanpage | 5 | `@lildiem1105` (`@Jandz01`) | **Chưa làm** *(Đóng băng P1)* | Chưa thực thi (`0%`). Chỉ xem xét sau khi đóng `#82 PB-38` & `#85 PB-39` |
| `#95` | `PB-49` | Dashboard quản trị nâng cao | 5 | `@robinson1712` (`@lildiem1105`) | **Chưa làm** *(Đóng băng P1)* | Chưa thực thi (`0%`). Chỉ xem xét sau khi đóng `#82 PB-38` & `#85 PB-39` |
| `#96` | `PB-56` | Thông báo cho tác giả REVIEW khi Fanpage tiếp quản Place | 3 | `@robinson1712` (`@lildiem1105`) | **Chưa làm** *(Đóng băng P1)* | Chưa thực thi (`0%`). Chỉ xem xét sau khi đóng `#82 PB-38` & `#85 PB-39` |
| `#97` | `PB-66` | Lưu bài viết: xác minh API Saved và bổ sung giao diện | 3 | `@Jandz01` (`@robinson1712`) | **Đang chờ review** *(P1 — Hoãn merge sau P0)* | PR `#102` (`3327a26`, CI run `#45810960142` PASS `2/2`, `MERGEABLE`, `6/6` hoán vị `0 conflict` với `#100`/`#101`/PB-59, reviewer `@robinson1712`). **Chưa tính hoàn thành**; chỉ merge sau khi chốt `#82 PB-38` & `#85 PB-39` |
| `#98` | `PB-67` | Bộ lọc giá và khu vực cho Place | 5 | `@lildiem1105` (`@Jandz01`) | **Chưa làm** *(Đóng băng P1)* | Chưa thực thi (`0%`). Chỉ xem xét sau khi đóng `#82 PB-38` & `#85 PB-39` |

---

## 3. Sổ theo dõi Blocker P0 (AC2)

### 3.1. Blocker P0 đang mở (`OPEN` — chưa được xóa khỏi sổ cho tới khi có commit/test chứng minh đã gỡ)

| Mã & Tên Blocker | (1) Mô tả tác động lên luồng cốt lõi | (2) Điều kiện tái hiện / Căn cứ thực tế trên repo | (3) Bước giải quyết tiếp theo & Người phụ trách | (4) Thời điểm & Điều kiện kiểm tra lại (Tiêu chí đóng) |
| --- | --- | --- | --- | --- |
| **BLK-01**<br>Chuỗi Thuộc tính & Bộ lọc (`#71`, `#72`, `#73`, `#75`) chặn cổng QA `#74 PB-30` | Khóa hoàn toàn việc chạy kiểm thử nghiệm thu chấm điểm, 12 thuộc tính Ưu/Nhược và lọc địa điểm (`#74 PB-30`), kéo theo chặn `#83 PB-40`, `#84 PB-41` và hồi quy `#85 PB-39`. | Trên `origin/main` (`043a278`), tiền đề Sprint 2 (`#40`, `#45` qua PR `#99`) cùng schema `place_attribute_summary` (`V2`) và seed 12 thuộc tính (`V7`) đã có mặt, nhưng endpoint `GET /api/places/{id}/attributes` (PR `#100`, `9ec6ecc`) và UI Ưu/Nhược (PR `#101`, `e71b086`) đang ở trạng thái PR mở chờ review, còn `#73 PB-26` (bộ lọc) và `#75 PB-32` (nguồn tiện ích tự khai cho `amenityIds`) đều `OPEN` chưa có PR. | (1) `@robinson1712` review/merge PR `#100` (`#71 PB-23`); `@lildiem1105` review/merge PR `#101` (`#72 PB-24`).<br>(2) `@lildiem1105` làm `#75 PB-32` và `#73 PB-26` (làm trước lọc `categoryId`/`minRating`/`attributeIds` rồi nối `amenityIds`).<br>(3) `@Jandz01` mở `#74 PB-30` khi đủ tiền đề. | Kiểm tra lại sau 2 mốc: (a) ngay khi PR `#100` + `#101` merge vào `main`; (b) khi `#73` merge vào `main`. **Đóng khi:** `#71`, `#72`, `#73` đều `CLOSED` trên `main`, CI xanh và `#74` bắt đầu thực thi. |
| **BLK-02**<br>Chuỗi Fanpage (`#75`, `#76`) & Nhắn tin STOMP (`#77`, `#78`) chặn cổng QA `#81 PB-37` | Hai cụm tính năng lõi lớn nhất Sprint 3 (`Fanpage` `13 SP` và `Chat STOMP` `16 SP`) chưa có PR nào; trễ ở một trong hai chuỗi sẽ chặn toàn bộ `#81 PB-37` và dồn lỗi sang cuối Sprint. | `gh issue list` xác nhận `#75`, `#76`, `#77`, `#78` đều `OPEN` với `PRs: []`. Các tiền đề Sprint 2 (`#43 PB-31` PR `#68`, `#44 PB-50` PR `#61`, `#41 PB-28` PR `#55`, `#47 PB-54` PR `#66`) đều đã có trên `main` (`043a278`), tức không còn blocker đầu nguồn. | `@lildiem1105` khởi động ngay `#75 PB-32` → `#76 PB-33` (ranh giới chính `fanpage-service`, giao diện Fanpage). `@robinson1712` khởi động ngay `#77 PB-34` → `#78 PB-35` (ranh giới chính `chat-service`, giao diện chat). | Rà soát tiến độ cuối mỗi chu kỳ merge PR (24–48 giờ/lần). **Đóng khi:** cả 4 issue `#75`, `#76`, `#77`, `#78` đều `MERGED` vào `main`, CI xanh và `#81 PB-37` sẵn sàng chạy. |
| **BLK-03**<br>Kiểm duyệt (`#79 PB-36`) & Thông báo (`#80 PB-65`) chặn Cổng bảo mật `#82 PB-38` | Chưa có đầy đủ luồng khóa tài khoản/nhật ký quản trị (`#79`) và kiểm soát quyền riêng tư thông báo (`#80`) nên không thể hoàn tất rà soát JWT & phân quyền toàn hệ thống ở `#82 PB-38`; đặc biệt gỡ mềm REVIEW do kiểm duyệt phải cập nhật lại cả điểm R lẫn thuộc tính. | `#79 PB-36` (`@lildiem1105`, `5 SP`) và `#80 PB-65` (`@robinson1712`, `5 SP`) đều `OPEN`, chưa có PR. Nền tảng `moderation-service` (`17/17` test), `notification-service` (`36/36` test, đã có `createAndPushOnce`) và khóa tài khoản (`#21 PB-51`) đã sẵn sàng trên `main`. | `@lildiem1105` triển khai `#79 PB-36` (nối gọi tính lại `place_attribute_summary` sau `#71`). `@robinson1712` triển khai `#80 PB-65` trong đúng phạm vi P0 (không gộp `#96 PB-56` P1). | Kiểm tra sau khi PR của `#79` và `#80` được mở. **Đóng khi:** cả 2 PR `MERGED` vào `main` kèm test quyền truy cập (`403`/`404`) pass trên CI `main`. |
| **BLK-04**<br>Hạ tầng Azure/Staging thật chưa kích hoạt (`#86 PB-42`), chặn `#87`, `#88`, `#89`, `#91` | Chưa có môi trường triển khai thật trên Microsoft Azure (và frontend production) để kiểm chứng vận hành cuối, chuẩn bị kịch bản demo (`#87`), biên bản bàn giao (`#88`) và gắn tag v1.0 (`#89`). | Theo [`docs/PB-18-nghiem-thu.md`](PB-18-nghiem-thu.md) §4–§5 và CI `043a278`, script `infra/azure/` đã pass `48/48` test nhưng `Publish backend release` (`#45807664884`) & `Deploy Next.js` đều `SKIPPED`; các bước thật trên Azure (bucket private `STORAGE_PRIVATE_BUCKET`, environment `staging`, OIDC, secret `BACKEND_ENV_PS1`, `staging-bootstrap.yml`, thu receipt VM `PASS`) chưa thực hiện. | `@robinson1712` rà soát trước quyền Azure OIDC, VM, bucket private và biến `staging` trong khi nhóm hoàn tất `#75`–`#85`; sau khi đóng `#82 PB-38` và `#85 PB-39`, thực hiện `#86 PB-42` đúng trình tự 5 bước ở `PB-18` §4. | Kiểm tra readiness cấu hình Azure trước khi kết thúc `#85 PB-39`; **Đóng khi:** `backend-release.yml` chạy `SUCCESS` trên commit ứng viên v1.0, `release_evidence.py` ghi receipt `PASS` (mọi service `UP`) và ảnh đọc được sau reload. |
| **BLK-05**<br>Rủi ro quy trình PR xếp chồng (Stacked PR) vào nhánh trung gian & bỏ qua approval review chéo | Gây tình trạng PR đã nhấn Merge nhưng code không tới `main` (đã lặp 2 lần ở Sprint 2: `#62/#64` và `#65/#67`), hoặc PR merge vào `main` khi chưa có bản ghi review chéo (`PR #99` có `reviews=[]`) khiến sai sót quyền riêng tư có nguy cơ lọt sang cuối kỳ. | Kiểm tra `git merge-base --is-ancestor` cho thấy 4 PR Sprint 2 (`#62`, `#64`, `#65`, `#67`) đều có `baseRefName != "main"` và `on_main=False`, buộc mở thêm PR gộp `#70` và `#99`; đồng thời PR `#99` merge vào `main` (`043a278`) trước khi có approval trên GitHub. | Cả 3 thành viên áp dụng quy tắc cứng Sprint 3: (1) 100% PR đặt `base: main`, tách ranh giới file 0 xung đột (đã kiểm chứng trên đợt `#100`/`#101`/`#102`/PB-59); (2) chờ review chéo trước khi merge; (3) đưa ca kiểm chứng `#40 PB-27` & `#45 PB-52` vào danh sách đối soát bắt buộc ở `#74 PB-30` & `#82 PB-38`. | Kiểm tra `baseRefName == "main"` và trạng thái review chéo cho 100% PR mở trong Sprint 3 tại mỗi kỳ cập nhật sổ theo dõi. **Đóng khi:** hoàn tất Sprint 3 không phát sinh PR xếp chồng lọt `main`. |

### 3.2. Blocker P0 đã phát hiện và đã gỡ có bằng chứng kiểm chứng (Sprint 2 — tách riêng khỏi mục Đang mở)

| Mã & Blocker đã gỡ | Tác động từng gây ra | Căn cứ phát hiện | Hành động gỡ & Bằng chứng kiểm chứng trên `origin/main` | Trạng thái |
| --- | --- | --- | --- | --- |
| **RES-01**<br>Trùng số Flyway migration `V6` giữa `#33 PB-15` và `#34 PB-17` | Flyway lỗi validation, `post-service` không thể khởi động khi hợp nhất nhánh. | Hai PR `#53` và `#54` làm song song cùng tạo `V6__*.sql` ([`docs/PB-19`](PB-19-kiem-thu-tich-hop-luong-dia-diem-bai-viet.md) §6). | Đổi tên thành `V7__seed_place_attributes.sql` tại PR `#57` (`101c677` → merge `f0d7f89`), đối soát ở PR `#58` (`f7fb6ac`). `PostMigrationPostgresTest` đạt **11/11 PASS** không skip trên CI `main` (`#45806788551`). | **Đã gỡ** (`Verified`) |
| **RES-02**<br>Xung đột file dùng chung giữa `#48 PB-55`, `#41 PB-28`, `#49 PB-63`, `#39 PB-25` | Chặn merge song song 4 PR cốt lõi; nguy cơ rơi cursor pagination `FeedPage` hoặc hỏng ma trận riêng tư/Block. | PR `#59` (`3a52c9c`) đổi `/api/feed/me` sang `FeedPage`, trùng vùng sửa ở `FollowService`, `PostService`, `social-provider.tsx`, `backend.ts`, `backend-fixture.mjs`. | Gộp `origin/main` (`3a52c9c`) đồng bộ byte-to-byte, bổ sung lọc Block ngay trong JPQL `UserProfileRepository.searchVisibleByFullName()`; kiểm chứng 0 conflict trên toàn bộ ma trận hoán vị và merge sạch PR `#55` (`53f2329`), `#56` (`11dc820`), `#60` (`981c5f7`). CI `main` xanh (`893/893` Maven + `10/10` Chrome). | **Đã gỡ** (`Verified`) |
| **RES-03**<br>Lộ thông tin nhạy cảm ở `ErrorWebExceptionHandler` & `/actuator/info` (`#42 PB-29`) | Nguy cơ lộ token/SĐT/mật khẩu trong log lỗi Gateway và lộ chi tiết chẩn đoán upstream công khai. | Phát hiện trong review chéo của `@robinson1712` trên PR `#52`. | Thêm `GatewayErrorWebExceptionHandler` (`@Order(-2)`) che dữ liệu qua `SensitiveDataMasker`, rút gọn `/actuator/info` công khai, chuyển chẩn đoán chi tiết sang `/actuator/upstreams` (`ADMIN`) tại commit `52af095` → merge PR `#52` (`a20b78a`); `api-gateway` pass **65/65 test** trên CI `main`. | **Đã gỡ** (`Verified`) |
| **RES-04**<br>Lệch hợp đồng `feed-service` rơi `postType`/`placeId`/`version` & `addComment` đọc sai `authorId` (`#36 PB-20`) | Bài gắn Place mất liên kết địa điểm và nút đổi quyền sau khi reload Feed; lỗi xác định chủ bài khi bình luận. | Phát hiện khi đối soát hợp đồng & smoke live ở [`docs/PB-20`](PB-20-ra-soat-hop-nhat-luong-place-proposal-post.md) §2.2. | Bổ sung trường tùy chọn vào `feed-service` `PostDto`, chuẩn hóa `normalizePostDto` trong `social-provider.tsx` và đồng bộ `PB-02_OpenAPI.json` tại PR `#58` (`f7fb6ac`, `16/16` live response PASS); hoàn thiện tiếp phân quyền bình luận ở PR `#69` (`b713597`, `comment-service` `46/46`). | **Đã gỡ** (`Verified`) |
| **RES-05**<br>Stacked PR `#62` (`PB-53`) & `#64` (`PB-22`) chưa vào `main` | Quy tắc giới hạn 2 lượt sửa SHARE/REVIEW và cooldown 30 ngày không hiện diện trên `main`, `#38` & `#46` kẹt `OPEN`. | PR `#62` (`base=pb-50-...`) và `#64` (`base=pb-53-...`) đều có `on_main=False`. | `@lildiem1105` mở PR gộp `#70` vào `main` (commit `cb50b6b`), đóng `#38` & `#46`, đồng bộ cập nhật `place_rating_summary` khi sửa `authorScore` (`1005a58`). | **Đã gỡ** (`Verified`) |
| **RES-06**<br>Stacked PR `#65` (`#40 PB-27`) & `#67` (`#45 PB-52`) chưa vào `main` | Tại mốc `b713597`, `MediaService.java:190` vẫn chặn Guest đọc ảnh bài `PUBLIC`, `reaction-service` thiếu mã `403 PERMISSION_DENIED`, chặn `#74 PB-30` & `#82 PB-38`. | PR `#65` (`base=pb-21-...`) và `#67` (`base=pb-27-...`) có `on_main=False`, làm `#40` & `#45` kẹt `OPEN`. | `@robinson1712` mở và merge PR gộp `#99` vào `main` (commit `043a278`, ngày `26/11/2026`), đóng `#40` & `#45`; CI run `#45806788551` trên `main` xanh **893/893** Maven tests (gồm `FriendsReviewAnonymityTest`, `GlobalExceptionHandlerCodeTest`, `media-service` `60/60`). *(Ghi nhận kiểm tra chéo lại trong `#74`/`#82` ở `BLK-05`.)* | **Đã gỡ** (`Verified`) |

---

## 4. Phân tích Đường găng (Critical Path), Rủi ro trễ mốc & Bảo vệ phạm vi P0 (AC3)

### 4.1. Sơ đồ Đường găng P0 Sprint 3 tới Demo & Bàn giao v1.0

```mermaid
flowchart LR
    subgraph D1["Đợt 1 — Đang chờ review (0% xung đột)"]
        PB23["PR #100: PB-23 (#71) — 12 thuộc tính"]
        PB24["PR #101: PB-24 (#72) — UI Ưu/Nhược"]
        PB59["PB-59 (#90) — Theo dõi tiến độ"]
    end

    subgraph D2["Đợt 2 — Tính năng lõi đầu nguồn (4 nhánh song song)"]
        PB32["PB-32 (#75, Diễm) — Fanpage phản hồi & quyền"]
        PB33["PB-33 (#76, Diễm) — UI Fanpage"]
        PB26["PB-26 (#73, Diễm) — Bộ lọc địa điểm"]
        PB36["PB-36 (#79, Diễm) — Kiểm duyệt & Khóa TK"]
        PB34["PB-34 (#77, Trường Sơn) — Chat STOMP BE"]
        PB35["PB-35 (#78, Trường Sơn) — UI Chat & Hộp yêu cầu"]
        PB65["PB-65 (#80, Trường Sơn) — Thông báo cơ bản"]
    end

    subgraph D3["Đợt 3 — Cổng QA, Bảo mật & Sửa lỗi P0"]
        PB30["PB-30 (#74, Tiến Sơn) — QA Điểm/Thuộc tính/Riêng tư"]
        PB37["PB-37 (#81, Tiến Sơn) — QA Fanpage & Chat"]
        PB38["PB-38 (#82, Trường Sơn) — Cổng Bảo mật JWT & Quyền"]
        PB40["PB-40 (#83, Trường Sơn) — Sửa lỗi P0 Backend"]
        PB41["PB-41 (#84, Tiến Sơn) — Sửa lỗi P0 Frontend"]
        PB39["PB-39 (#85, Tiến Sơn) — Hồi quy toàn hệ thống"]
    end

    subgraph D4["Đợt 4 — Triển khai Azure, Demo & Phát hành v1.0"]
        PB42["PB-42 (#86, Trường Sơn) — Deploy Azure"]
        PB43["PB-43 (#87, Trường Sơn) — Kịch bản Demo & Slide"]
        PB44["PB-44 (#88, Tiến Sơn) — Đặc tả & Kết quả Test"]
        PB45["PB-45 (#89, Trường Sơn) — Tag v1.0 & Release Notes"]
        PB60["PB-60 (#91, Tiến Sơn) — Sprint Review & Tổng kết"]
    end

    subgraph P1["Cổng bảo vệ P1 (37 SP) — Chỉ mở/merge sau PB-38 & PB-39"]
        P1LIST["#92 PB-46 · #93 PB-47 · #94 PB-48 · #95 PB-49 · #96 PB-56 · #97 PB-66 (PR #102 chờ cổng) · #98 PB-67"]
    end

    PB23 --> PB24
    PB23 --> PB26
    PB23 --> PB30
    PB24 --> PB30
    PB32 --> PB26
    PB32 --> PB33
    PB32 --> PB38
    PB26 --> PB30
    PB33 --> PB37
    PB34 --> PB35
    PB34 --> PB38
    PB35 --> PB37
    PB36 --> PB38
    PB65 --> PB38

    PB30 --> PB40
    PB30 --> PB41
    PB37 --> PB38
    PB37 --> PB40
    PB37 --> PB41
    PB38 --> PB40
    PB38 --> PB41
    PB40 --> PB39
    PB41 --> PB39
    PB38 --> PB42
    PB39 --> PB42

    PB42 --> PB43
    PB42 --> PB44
    PB39 --> PB43
    PB39 --> PB44
    PB44 --> PB45
    PB42 --> PB45
    PB39 --> PB60
    PB42 --> PB60

    PB38 -. "Điều kiện mở khóa P1" .-> P1LIST
    PB39 -. "Chỉ khi còn quỹ thời gian" .-> P1LIST
```

**Đường găng dài nhất (Longest Critical Path):**
`#77 PB-34 (8 SP)` → `#78 PB-35 (8 SP)` → `#81 PB-37 (5 SP)` → `#82 PB-38 (5 SP)` → `#83 PB-40 / #84 PB-41 (8/5 SP)` → `#85 PB-39 (8 SP)` → `#86 PB-42 (8 SP)` → `#88 PB-44 / #87 PB-43` → `#89 PB-45 (Tag v1.0)`.
Nhánh găng song song gần ngang bằng về phụ thuộc là `#75 PB-32 (8 SP)` → `#76 PB-33 (5 SP)` & `#73 PB-26 (5 SP)` → `#74 PB-30` / `#81 PB-37`.

### 4.2. Sổ đăng ký Rủi ro trễ mốc & Quyết định điều chỉnh điều phối (AC3)

| Mã rủi ro | Kịch bản trễ / Nguy cơ thực tế | Bước bị ảnh hưởng trực tiếp | Phạm vi phải lùi hoặc cắt giảm nếu trễ | Quyết định điều chỉnh điều phối cụ thể |
| --- | --- | --- | --- | --- |
| **RSK-01**<br>Chậm review & merge đợt PR đầu kỳ (`#100`, `#101`) | Chậm chốt 2 PR P0 đã có mã nguồn + CI xanh `2/2` dẫn đến đứt nhịp chuyển giao sang `#73 PB-26` và `#74 PB-30`. | `#73 PB-26` (lọc `attributeIds`), `#74 PB-30` (QA chấm điểm/thuộc tính/riêng tư), `#82 PB-38` (bảo mật). | Lùi tuyệt đối việc merge nhóm P1 (`#98 PB-67`, `#97 PB-66` PR `#102`, `#92 PB-46`). **Không** cắt bất kỳ ca kiểm thử riêng tư nào của `#74` hay `#82`. | Ưu tiên review & merge ngay **PR `#100`** (`#71`, `@robinson1712`) và **PR `#101`** (`#72`, `@lildiem1105`). Do `#100`, `#101` và PB-59 tách `0%` file giao nhau, merge thứ tự bất kỳ đều `CLEAN` không conflict. |
| **RSK-02**<br>Quá tải đường găng trên `@robinson1712` (`48 SP` P0 Sprint 3) | `@robinson1712` vừa gánh cụm Chat STOMP (`#77` + `#78` = `16 SP`), Thông báo (`#80` `5 SP`), vừa giữ các cổng cuối (`#82` `5 SP`, `#83` `8 SP`, `#86` `8 SP`, `#87` `3 SP`, `#89` `3 SP`); nếu trễ Chat STOMP sẽ kéo trễ toàn bộ lịch Demo. | `#81 PB-37` (QA Fanpage & Chat), `#82 PB-38` (bảo mật), `#83 PB-40` (fix BE), `#85 PB-39` (hồi quy), `#86 PB-42` (Azure), `#87/#89` (Demo & v1.0). | (1) Đóng băng 100% 2 issue P1 của `@robinson1712` (`#95 PB-49` `5 SP`, `#96 PB-56` `3 SP`).<br>(2) Ở `#78 PB-35`, bám sát đúng AC tối thiểu (hộp yêu cầu tin nhắn, chấp nhận/từ chối, chat 1-1 realtime STOMP), không mở rộng tính năng phụ.<br>(3) Nếu gấp mốc demo, chuyển khung soạn slide `#87 PB-43` và bản nháp release notes `#89 PB-45` cho `@Jandz01` hỗ trợ cùng `#88 PB-44`. | Áp dụng giới hạn WIP ≤ 2 theo `PB-58` và thứ tự cứng cho `@robinson1712`: **(1)** Review/merge PR `#100` → **(2)** `#77 PB-34` + `#78 PB-35` (mở khóa `#81`) → **(3)** `#80 PB-65` (mở khóa `#82`) → **(4)** `#82 PB-38` → `#83 PB-40` → `#86 PB-42`. |
| **RSK-03**<br>Tắc phụ thuộc chéo Fanpage (`#75`/`#76`), Bộ lọc (`#73`) và Kiểm duyệt (`#79`) ở `@lildiem1105` | `#75 PB-32` (`8 SP`) vừa chặn `#76 PB-33`, vừa cung cấp nguồn tiện ích tự khai cho `#73 PB-26` (`amenityIds`), vừa nằm trong tiền đề `#82 PB-38`. Nếu làm sai thứ tự sẽ chặn song song cả `#74 PB-30` lẫn `#81 PB-37`. | `#73 PB-26`, `#74 PB-30`, `#76 PB-33`, `#81 PB-37`, `#82 PB-38`. | (1) Đóng băng 100% 4 issue P1 của `@lildiem1105` (`#92`, `#93`, `#94`, `#98` = **`26 SP` P1**).<br>(2) Nếu `#75` kéo dài, tách `#73 PB-26` thành 2 bước: chốt trước bộ lọc `categoryId + minRating + attributeIds` để mở khóa sớm phần lớn `#74 PB-30`, nối tiếp `amenityIds` ngay sau khi `#75` merge. | Thứ tự cứng cho `@lildiem1105`: **(1)** `#75 PB-32` trước tiên (vì là nút cổ chai mở khóa 3 nhánh) → **(2)** `#73 PB-26` + `#79 PB-36` (mở khóa ngay `#74 PB-30` cho `@Jandz01` chạy QA song song) → **(3)** `#76 PB-33` (mở khóa `#81 PB-37`). |
| **RSK-04**<br>Dồn ứ QA/Hồi quy cuối kỳ ở `@Jandz01` (`#74`, `#81`, `#84`, `#85`, `#88`, `#91` = `31 SP`) | Nếu đợi đủ tất cả nhánh mới bắt đầu viết và chạy kiểm thử sẽ phát hiện lỗi quá muộn, không kịp cửa sổ sửa lỗi `#83`/`#84` trước buổi Demo. | `#83 PB-40`, `#84 PB-41`, `#85 PB-39`, `#86 PB-42`, `#88 PB-44`, `#91 PB-60`. | Hoãn merge PR `#102` (`#97 PB-66`, `3 SP` P1) cho tới sau `#82 PB-38` & `#85 PB-39`. Giữ nguyên đầy đủ phạm vi kiểm thử hồi quy P0; không bỏ qua kịch bản quyền truy cập, riêng tư hay reload dữ liệu thật. | Chạy QA gối đầu theo 2 đợt: **(1)** Soạn sẵn kịch bản `#74 PB-30` ngay sau khi PR `#100`/`#101` lên `main` (đồng thời rà chéo `#40`/`#45`), chốt ngay khi `#73` merge; **(2)** Chạy `#81 PB-37` ngay khi `#75`–`#78` merge; **(3)** Gom dần bằng chứng test mỗi đợt vào khung `#88 PB-44` & `#91 PB-60`. |
| **RSK-05**<br>Sự cố hạ tầng Azure / OIDC / Secret / Google Maps API Key sát ngày Demo (`#86 PB-42`) | Lỗi quyền OIDC, VM chưa nhận gói bootstrap, thiếu biến `STORAGE_PRIVATE_BUCKET` hoặc hết quota Maps key làm gián đoạn buổi Demo và chậm chốt tag v1.0. | `#86 PB-42`, `#87 PB-43`, `#88 PB-44`, `#89 PB-45`. | Không cắt nghiệm thu deploy Azure (`#86`), nhưng giữ sẵn cơ chế fallback UI địa chỉ văn bản + link Google Maps chỉ đường khi Maps JS lỗi (đã kiểm chứng ở `PB-14` AC3) và chuẩn bị bản chạy native local (`infra/no-docker/`) dự phòng tình huống mất mạng phòng báo cáo. | `@robinson1712` kiểm tra sớm (pre-flight check) tài khoản Azure, OIDC, container `releases`, bucket private và secret `BACKEND_ENV_PS1` trước khi `#85 PB-39` kết thúc ít nhất 1 chu kỳ; tuân thủ đúng trình tự 5 bước ở [`docs/PB-18-nghiem-thu.md`](PB-18-nghiem-thu.md) §4. |

### 4.3. Chính sách cứng bảo vệ phạm vi P0 trước P1

- **Danh sách 7 Issue P1 áp dụng cổng bảo vệ P0 (`37 SP`):** `#92 PB-46` (`8 SP`), `#93 PB-47` (`8 SP`), `#94 PB-48` (`5 SP`), `#95 PB-49` (`5 SP`), `#96 PB-56` (`3 SP`), `#97 PB-66` (`3 SP` — đã chuẩn bị sẵn **PR `#102`** độc lập `0%` xung đột, CI xanh `2/2`, nhưng **áp dụng chung cổng hoãn merge sau P0**), `#98 PB-67` (`5 SP`).
- **3 điều kiện bắt buộc (cần thỏa đồng thời) mới được mở khóa / merge bất kỳ Issue P1 nào vào `main`:**
  1. `100%` issue P0 chức năng (`#71`–`#81`) đã `MERGED` vào `main` và CI xanh.
  2. Đã chốt xong **Cổng bảo mật `#82 PB-38`** và **Kiểm thử hồi quy toàn hệ thống `#85 PB-39`** (không còn lỗi P0 về quyền truy cập, riêng tư hay toàn vẹn dữ liệu).
  3. Cả 3 thành viên đồng thuận còn đủ thời gian thực thi + review chéo trước mốc nộp/demo học phần mà không làm ảnh hưởng `#86 PB-42`, `#87 PB-43`, `#88 PB-44`, `#89 PB-45`.
- **Xử lý khi không đủ thời gian:** Toàn bộ 7 issue P1 (kể cả PR `#102` chuẩn bị sẵn cho `#97 PB-66`) giữ nguyên trạng thái chưa merge vào `main` và được ghi rõ trong biên bản Sprint Review (`#91 PB-60`) & ghi chú phát hành (`#89 PB-45`) — không tính % hoàn thành giả.

### 4.4. Thứ tự ưu tiên điều phối hành động tiếp theo (Mở khóa QA sớm)

| Đợt ưu tiên | Nguyễn Tiến Sơn (`@Jandz01`) | Nguyễn Hữu Trường Sơn (`@robinson1712`) | Võ Ngọc Diễm (`@lildiem1105`) | Mục tiêu mở khóa |
| --- | --- | --- | --- | --- |
| **Đợt 1 (Ngay lập tức)** | Hoàn tất phản hồi review & merge PR `#100` (`#71`), PR `#101` (`#72`), PR PB-59 (`#90`); giữ PR `#102` (`#97` P1) chờ cổng P0 | Review chéo & duyệt PR `#100` (`#71 PB-23`); khởi động ngay `#77 PB-34` (Chat STOMP BE) | Review chéo & duyệt PR `#101` (`#72 PB-24`) và PR PB-59 (`#90`); khởi động ngay `#75 PB-32` (Fanpage BE) | Đưa cụm 12 thuộc tính & Ưu/Nhược lên `main`, mở đường cho `#73`, `#74`, `#76`, `#78` |
| **Đợt 2 (Lõi Sprint 3)** | Chuẩn bị khung kiểm thử `#74 PB-30` (kèm rà chéo `#40`/`#45`) trên `main` sau `#100/#101`; review chéo `#73`, `#76`, `#77`, `#78` | Hoàn tất `#77 PB-34` → `#78 PB-35` (Chat STOMP) và `#80 PB-65` (Thông báo P0); pre-flight check Azure | Hoàn tất `#75 PB-32` → `#73 PB-26` (Bộ lọc) + `#79 PB-36` (Kiểm duyệt) → `#76 PB-33` (UI Fanpage) | Hoàn thiện 100% tính năng P0 Sprint 3 để mở khóa đồng thời `#74`, `#81`, `#82` |
| **Đợt 3 (Cổng QA & Bảo mật)** | Thực thi `#74 PB-30` (ngay khi `#73` merge) & `#81 PB-37` (ngay khi `#75–#78` merge) → `#84 PB-41` → `#85 PB-39` | Thực thi cổng bảo mật `#82 PB-38` → sửa lỗi BE `#83 PB-40` | Review chéo `#81`, `#83`, `#84`, `#80`; hỗ trợ vá nhanh lỗi thuộc phạm vi Place/Fanpage/Moderation nếu phát sinh | Chốt sạch toàn bộ lỗi P0 về quyền, riêng tư và toàn vẹn dữ liệu |
| **Đợt 4 (Azure, Demo & v1.0)** | Hoàn thiện `#88 PB-44` & `#91 PB-60`; hỗ trợ đối chiếu kịch bản demo `#87` | Triển khai Azure `#86 PB-42` → chuẩn bị Demo/Slide `#87 PB-43` → gắn tag v1.0 `#89 PB-45` | Review chéo `#91 PB-60` & kiểm thử chạy thử trên URL demo thật | Nghiệm thu, demo và bàn giao phiên bản `v1.0` ổn định |

---

## 5. Đối chiếu tiêu chí chấp nhận PB-59 (AC1–AC4) & Chu kỳ cập nhật

| Tiêu chí | Yêu cầu cốt lõi của Issue #90 | Mục đáp ứng trong tài liệu | Bằng chứng đối chiếu |
| --- | --- | --- | --- |
| **AC1** | Phân tách `Chưa làm` / `Đang làm (Chờ review)` / `Hoàn thành`; mọi mục hoàn thành có bằng chứng commit/PR/test/tài liệu; mục đang làm/chưa làm không tính vào hoàn thành. | Mục **1.1**, **2.1–2.5** | Đối chiếu đủ `66/66` issue (`38` đã `MERGED` kèm PR + commit SHA + test/doc; `4` đang chờ review có PR mở gồm `#100`, `#101`, PB-59 và `#102` P1; `24` chưa làm ghi `0%`, không tính gộp). |
| **AC2** | Phát hiện & ghi nhận Blocker P0 với đủ 4 yếu tố: tác động, điều kiện tái hiện/căn cứ, bước giải quyết & người phụ trách, thời điểm/điều kiện kiểm tra lại; không xóa blocker khi chưa chứng minh đã gỡ. | Mục **3.1** (`BLK-01`..`BLK-05`) & **3.2** (`RES-01`..`RES-06`) | Căn cứ trực tiếp mã nguồn, `git merge-base --is-ancestor`, CI `043a278` (`#45806788551`), biên bản `PB-18`/`PB-19`/`PB-20`; tách riêng `5` blocker `Đang mở` và `6` blocker `Đã gỡ (Verified)`. |
| **AC3** | Phân tích đường phụ thuộc & rủi ro trễ mốc cụ thể: nêu bước bị ảnh hưởng, phạm vi lùi/cắt giảm (bảo vệ cổng P0 trước 7 issue P1 `#92–#98`), quyết định điều chỉnh điều phối cụ thể. | Mục **4.1–4.4** | Sơ đồ Critical Path đầy đủ 4 đợt, bảng 5 rủi ro `RSK-01`..`RSK-05`, chính sách cổng P0 trước `7` issue P1 (`37 SP`) và thứ tự thực thi theo từng thành viên. |
| **AC4** | Tổng hợp định lượng nhất quán theo giai đoạn và thành viên, đối chiếu khớp kết quả kiểm thử trên repo; phần chưa thực thi không có tỷ lệ hoàn thành giả. | Mục **1.1–1.3** | Khớp tuyệt đối `10 + 9 + 19 + 21 + 7 = 66` issue, `31 + 20 + 15 = 66` issue theo thành viên, `118 SP P0 + 37 SP P1 = 155 SP`, trích xuất trực tiếp CI run `#45806788551` (`893` Maven + `48` Azure + `92` FE unit + `10/10` Chrome). |

### Chu kỳ cập nhật sổ theo dõi trong phần còn lại của Sprint 3

Tài liệu này sẽ được cập nhật tối thiểu tại **3 cột mốc** trước khi chốt sang `#91 PB-60`:
1. **Sau khi chốt Đợt 1:** khi PR `#100` (`#71`) và PR `#101` (`#72`) đã `MERGED` vào `main` (cập nhật tiến độ Sprint 3 P0 lên `2/21` hoặc `3/21`, kiểm tra khởi động `#73`/`#75`/`#77`).
2. **Sau khi chốt Đợt 2:** khi `#73`, `#75`–`#80` đã `MERGED` vào `main` (đóng `BLK-01`, `BLK-02`, `BLK-03` và ghi nhận kết quả mở `#74`, `#81`, `#82`).
3. **Sau cổng Bảo mật & Hồi quy (`#82`, `#85`) và Deploy Azure (`#86`):** chốt quyết định giữ đóng băng hay mở khóa nhóm P1 (bắt đầu từ PR `#102`), và chuyển số liệu cuối cùng sang biên bản Sprint Review `#91 PB-60`.
