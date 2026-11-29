# PB-40 — Sửa lỗi P0 về riêng tư và toàn vẹn dữ liệu (Backend)

- Issue: #83 · Sprint 3 · P0
- Nhánh: `pb-40-sua-loi-rieng-tu-va-toan-ven-du-lieu`, tách từ `main` tại `691270b`
- Nguồn lỗi: 5 mục PB-38 chuyển sang (`docs/reports/2026-11-28-pb-38-ra-soat-jwt-va-phan-quyen.md`, mục 3). Nghiệm thu G3 (PB-30, `docs/PB-30-...md`) và G4 (PB-37, `docs/PB-37-...md`) không ghi nhận thêm lỗi P0 backend còn mở.

## 1. Lỗi và bản sửa

| Mã | Nguyên nhân | Bản sửa | Test tái hiện | Trước → sau |
| --- | --- | --- | --- | --- |
| PB40-01 | `PostService.searchPublicPosts` lọc với người xem `null`, nên quan hệ Block không được kiểm tra: người bị Block vẫn thấy bài PUBLIC của người đã Block mình | Tìm kiếm dùng người xem hiện tại; bài của người có Block hai chiều bị loại khỏi kết quả và tổng | `PB40SearchAndVisibleTotalsTest.searchLeavesOutPostsOfSomeoneInABlockWithTheSearcher` | FAIL → PASS |
| PB40-02 | `filterVisible` lọc sau khi phân trang và giữ `totalElements` của truy vấn chưa lọc: tổng số lộ số bài bị ẩn (Block, FRIENDS, PRIVATE); trang có thể thiếu phần tử | `visiblePage`: quét tối đa 500 ứng viên, lọc theo quyền rồi mới phân trang, tổng = số bài thấy được; quan hệ tra một lần cho mỗi tác giả. Áp dụng cho tìm kiếm, bài theo tác giả, theo Fanpage, theo Place. `GET /api/places/{id}/posts` (`getPublishedPlacePostProjections`) cũng quét tối đa 500 ứng viên, dựng projection theo người xem rồi mới phân trang; tổng = số projection thực sự trả (REVIEW FRIENDS ẩn danh vẫn tính, bài bị Block và SHARE FRIENDS không có quyền thì không) | `PB40SearchAndVisibleTotalsTest.authorListTotalCountsOnlyWhatTheViewerMaySee`, `placePostTotalCountsOnlyTheProjectionsTheViewerGets` | FAIL → PASS |
| PB40-03 | `MediaService.get` trả đủ metadata kể cả `ownerId` khi không có người xem; 3 Feign client dựa vào đường công khai `/api/media/{id}` | `get` công khai yêu cầu người xem (401), chỉ chủ tệp thấy `ownerId` với mọi loại tệp; `getInternal` cho `/internal/media/{id}`; `PostMediaClient`, `ProposalMediaClient`, `UserMediaClient` chuyển sang đường nội bộ | `PB40MediaMetadataPrivacyTest` (3) | Hành vi cũ được chính `PrivateMediaTest` cũ khẳng định (gọi `get` không có người xem vẫn trả `ownerId`); nay PASS theo hành vi mới |
| PB40-04 | `FollowService.status` trả số follower/following của đối phương dù có Block | Có Block một trong hai chiều → `following=false`, hai số đếm = 0 | `PB40BlockAndDirectReadTest.followStatusShowsNothingAcrossABlock` | FAIL → PASS |
| PB40-05 | `GET /api/users/{id}`, `/api/users/search`, `/api/users/{id}/follow-status` khi không có người xem (gọi thẳng service) bỏ qua quy tắc Block | Controller trả 401 khi thiếu người xem; qua Gateway các route này vốn bắt buộc JWT nên luồng hợp lệ không đổi | `PB40BlockAndDirectReadTest.readsWithoutAViewerAreRefused` | FAIL → PASS |

Tái hiện trên mã cũ: tạm bỏ các thay đổi `src/main`, giữ test mới → 4 ca FAIL (`post-service` 2, `user-service` 2). Sau khi sửa → 8/8 ca PB-40 PASS.

## 2. Thay đổi hành vi cần lưu ý

- Tổng số bài trong tìm kiếm và danh sách nay là số bài người xem thấy được. Khi một truy vấn có hơn 500 bài ứng viên, tổng có thể thấp hơn thực tế (không bao giờ cao hơn), và chỉ 500 bài đầu theo thứ tự sắp xếp được xét.
- Gọi thẳng `GET /api/media/{id}`, `/api/users/{id}`, `/api/users/search`, `/api/users/{id}/follow-status` không có danh tính trả 401.
- Test cũ được cập nhật theo hành vi mới: `MediaServiceTest.get_*` và một phần `PrivateMediaTest` chuyển sang `getInternal`; `UserProfileFollowBlockTest`, `RelationshipBlockUnitTest` (số đếm qua Block = 0); `UserProfileSecurityMvcTest`, `UserProfileControllerBindingTest` (đọc hồ sơ cần người xem); `PostServiceTest`, `PostProfilePrivacyTest`, `PostRelationshipMatrixTest`, `FriendsReviewAnonymityTest` (stub repository nhận mọi `Pageable` vì truy vấn nay quét theo trang 500).

## 3. AC3 — retry/đồng thời

Không có lỗi mới về trùng bản ghi hoặc vượt giới hạn sửa: các test đồng thời hiện có cho duyệt Place, sửa Review/SHARE và chấm cộng đồng (`ReviewEditPostgresTest`, `ShareEditPostgresTest`, `ProposalPostgresTest`, `Pb30RatingAttributePrivacyAcceptancePostgresTest`) chạy lại trên PostgreSQL thật đều PASS trong lần chạy toàn reactor.

## 4. Kiểm thử

Maven toàn reactor trên PostgreSQL 16 + MongoDB 7 thật (`RUN_NATIVE_POSTGRES_TESTS=true`, `RUN_NATIVE_MONGO_TESTS=true`): **1074/1074 PASS · 0 skip**.

Test mới: `PB40SearchAndVisibleTotalsTest` (2), `PB40MediaMetadataPrivacyTest` (3), `PB40BlockAndDirectReadTest` (3).
