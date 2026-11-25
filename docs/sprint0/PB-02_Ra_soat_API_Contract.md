# PB-02 — Rà soát hợp đồng API (SE347)

**Trạng thái:** Đã rà soát và đồng bộ thành bản hợp đồng chung Sprint 2 (`1.0.0-se347-sprint2`) trong **PB-20** (xem đối chiếu chi tiết tại [`docs/PB-20-ra-soat-hop-nhat-luong-place-proposal-post.md`](../PB-20-ra-soat-hop-nhat-luong-place-proposal-post.md)).

**Tệp đi kèm:** `PB-02_OpenAPI.json` · OpenAPI 3.1.1, 19 path, 24 thao tác (19 thao tác `implemented` cho Sprint 1–2 và 5 thao tác `planned-sprint-3`). D-06 mở rộng `post-service`, giữ REST/JSON qua API Gateway hiện có. `PB-02` · `PB-01` · `PB-03` · `PB-20`

## Đối chiếu AC

| Tiêu chí | Nội dung bàn giao |
| --- | --- |
| Request/response và enum | Tìm/xem/lọc Place, bài tại Place, điểm/thuộc tính, tạo/duyệt Proposal, đăng/sửa SHARE và REVIEW, đọc và upsert điểm. Có đường dẫn login để chỉ rõ nguồn JWT. Response dùng envelope `success/message/data/timestamp`. |
| Phân quyền và lỗi | Guest hoặc JWT tùy method/route, backend kiểm User/Admin và quyền trên tài nguyên. `Error.code` là trường bổ sung của API mới. Client cũ có thể tiếp tục đọc `message`. Error schema và ví dụ gắn theo HTTP status. |
| Privacy và tình huống biên | REVIEW FRIENDS ẩn danh chỉ tại Place. Điểm nguyên 1–5. Place tạm đóng cho SHARE và từ chối REVIEW mới. Place đóng vĩnh viễn cho đọc lịch sử theo quyền và từ chối tạo/sửa/chấm điểm/tương tác mới. Payload sai cấu trúc nằm ở `x-schema-test-cases`, hành vi theo actor/trạng thái ở `x-runtime-acceptance`. |
| Tương thích Post legacy | Hồ sơ nguồn từng đối chiếu DTO/Entity/Controller tại commit nguồn; cần chạy lại trên nhánh `main` của repo SE347. Ví dụ Post PRIVATE không có Place vượt kiểm tra schema cả chiều ghi cũ và đọc. PB-03 chạy AT-39 trên DB đã migration. |
| Kiểm tra hợp đồng | Ngày 17/11/2026, kiểm tra schema OpenAPI Initiative, toàn bộ tham chiếu nội bộ, tham số đường dẫn và các ví dụ. **51 ví dụ và 18 ca schema là dữ liệu kiểm tra từ hồ sơ tham khảo; chưa chạy lại trên SE347, không được ghi PASS.** Các ca backend tích hợp nằm trong kế hoạch nghiệm thu của ticket liên quan. |

## Ví dụ cần FE/BE dùng chung

| Kịch bản | Payload hoặc trạng thái | Kỳ vọng |
| --- | --- | --- |
| Privacy | Stranger xem REVIEW FRIENDS bằng `GET /api/places/{id}/posts` | `200 ANONYMOUS_READ_ONLY`, author null, quyền tương tác false, không kèm user ID hoặc URL media riêng tư. Cùng actor gọi Post trực tiếp nhận 404. |
| Privacy | Owner yêu cầu PUBLIC → FRIENDS sau khi xuất bản | `409 VISIBILITY_DOWNGRADE_NOT_ALLOWED`. FRIENDS → PUBLIC hợp lệ nếu quyền và trạng thái Place cho phép. |
| Rating | User có quyền gửi `{"score":5}`, sau đó đổi thành 3 | Upsert một bản ghi, số người chấm giữ nguyên ở lần đổi. Điểm 6 hoặc 4.5 bị từ chối. Tác giả tự chấm nhận `403 SELF_RATING_NOT_ALLOWED`. |
| Place | Place `TEMPORARILY_CLOSED`, gửi cùng địa điểm với hai loại bài | SHARE được tạo, REVIEW mới nhận `409 PLACE_CLOSED`. Với `PERMANENTLY_CLOSED`, đọc lịch sử vẫn được theo quyền, ghi mới bị chặn. |
| Legacy | Post cũ có `id`, `privacy: PRIVATE`, `mediaUrls`, không có `placeId` | Owner đọc lại bằng GET và JWT với dữ liệu/ID/quyền cũ. Người ngoài vẫn bị từ chối. Dùng AT-39 xác nhận sau migration. |

## Các thay đổi cần đối chiếu khi tích hợp

- **Gateway:** route mới cho Places/Proposals/Reviews/Shares về `post-service`. Allowlist GET có thể đọc công khai theo method. JWT hợp lệ được giữ context khi đọc tùy người xem. Cho phép `Idempotency-Key` trong CORS cho các mutation mới. `Gateway hiện hành` (đường dẫn nguồn, cần xác minh đường dẫn tương đương trong SE347) · `JWT filter` (đường dẫn nguồn, cần xác minh đường dẫn tương đương trong SE347)
- **Frontend:** adapter phân biệt `PostFull`, `AnonymousReview`, trạng thái của bài chờ và `LegacyPost`. Nhánh legacy giữ `id/authorId/privacy/mediaUrls`. Nhánh mới dùng `postId/author/visibility` và tham chiếu `mediaIds` lấy từ kết quả upload. `DTO tạo Post cũ` (đường dẫn nguồn, cần xác minh đường dẫn tương đương trong SE347) · `DTO upload` (đường dẫn nguồn, cần xác minh đường dẫn tương đương trong SE347)
- **Backend:** giữ POST/PUT legacy trong giai đoạn tương thích. PATCH dành cho bài mới, không đi vòng bộ đếm BR-44/45 qua PUT. Khi có `attributes` ở PATCH REVIEW, thay toàn bộ tập câu trả lời hiện hành; bỏ field để giữ nguyên. Kiểm trùng theo `attributeId`, tính phù hợp category và trạng thái với DB. `Controller hiện hành` (đường dẫn nguồn, cần xác minh đường dẫn tương đương trong SE347)
- **Quy ước cần đối chiếu:** `Idempotency-Key`, `expectedVersion`, `accessMode`, tên query filter, thao tác quản trị `PATCH /api/places/{id}` và map HTTP status. Nhóm dùng 409 cho xung đột trạng thái và 422 cho payload sai quy tắc. Giữ FR/BR/AT của SRS khi chỉnh hình dạng wire.

**Phân công đã chốt:** Nguyễn Tiến Sơn (@Jandz01) là người phụ trách tài liệu PB-02 của Sprint 0 và tích hợp frontend; Trường Sơn chịu trách nhiệm chuyên môn API và backend lõi; Diễm phụ trách API/DTO backend Place/Proposal, luồng duyệt và các phần Fanpage được giao (PB-31/PB-32). Không yêu cầu reviewer.

**Nguồn** — SRS SE347 (`PB-08_SRS_SE347_v1.4.docx`) và quyết định kiến trúc D-06 (`PB-01_Kien_truc_D06.md`). `PB-08_SRS_SE347_v1.4.docx`, §8.1–8.6, §9.1–9.9, §11 và phụ lục A. [OpenAPI 3.1.1](https://spec.openapis.org/oas/v3.1.1.html) · [Schema OpenAPI 3.1](https://spec.openapis.org/oas/3.1/schema/2026-11-05)

## Điều kiện nghiệm thu PB-02 trên SE347

- [ ] Đối chiếu nội dung OpenAPI so với `PB-08_SRS_SE347_v1.4.docx` và Controller/DTO tại commit hiện hành trên `main`.
- [ ] Chạy contract test cho ví dụ hợp lệ/sai quyền/sai trạng thái/migration; ghi lệnh, log, commit SHA và kết quả từng case.
- [ ] Trường Sơn đối chiếu backend lõi; Diễm đối chiếu Place/Proposal backend và luồng duyệt; Tiến Sơn đối chiếu mapping frontend và hồ sơ tài liệu theo phần việc đã chốt.
- [ ] Chỉ đóng Issue khi đáp ứng AC của phần việc và có bằng chứng thực thi mới trên repo SE347; không yêu cầu review chéo.

**Lưu ý:** Kiểm tra JSON `$ref` và cấu trúc OpenAPI chỉ là static validation, không thay cho contract test với backend thực.
