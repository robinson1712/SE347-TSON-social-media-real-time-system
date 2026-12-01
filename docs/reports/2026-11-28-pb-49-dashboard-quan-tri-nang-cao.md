# PB-49 — Dashboard quản trị nâng cao

- Issue: #95 · Sprint 3 · P1
- Trang: `/admin/dashboard` (menu "Bảng điều khiển", chỉ hiện với tài khoản ADMIN)

## 1. API thống kê (chỉ ADMIN)

| Endpoint | Service | Nội dung |
| --- | --- | --- |
| `GET /api/posts/admin/stats?from&to&categoryId` | post-service | Địa điểm tạo trong kỳ (`total`) theo `record_status` và `business_status` hiện tại; khối `cumulative` riêng: trạng thái hiện tại của mọi địa điểm tạo trước `to` (lũy kế, không theo `from`); đề xuất theo trạng thái; bài SHARE/REVIEW đã xuất bản trong kỳ theo loại, bài thường; bài đang chờ, đã hủy, đã gỡ tách riêng |
| `GET /api/moderation/admin/stats?from&to` | moderation-service | Báo cáo tạo trong kỳ theo trạng thái, lý do, loại đối tượng |
| `GET /api/auth/admin/stats?from&to` | auth-service | Tài khoản đăng ký trong kỳ (`total`) theo trạng thái hiện tại; khối `cumulative` riêng: mọi tài khoản đăng ký trước `to` theo trạng thái hiện tại |

Chung: `from`/`to` là ISO-8601, khoảng nửa mở `[from, to)`; thiếu `from` → từ 2000-01-01, thiếu `to` → hiện tại; `from ≥ to` hoặc `categoryId` không tồn tại → 400. Không danh tính → 401, không phải ADMIN → 403, kiểm tra trước mọi truy vấn. Response `Cache-Control: no-store, private`.

## 2. Đối chiếu tiêu chí chấp nhận

| AC | Cách đáp ứng | Test |
| --- | --- | --- |
| AC1 — Chỉ Admin | 401/403 ở cả 3 API trước khi truy vấn; trang là client component nên HTML render không chứa số liệu; menu chỉ hiện với ADMIN | `AdminContentStatsPostgresTest.ac1…`, `ReportStatsServiceTest.ac1…`, `AccountStatsServiceTest.ac1…` |
| AC2 — Đối soát được | Số liệu đếm bằng SQL trên dữ liệu đã commit; chỉ `publish_status = 'PUBLISHED'` được tính là đã xuất bản, bài chờ/hủy/gỡ là nhóm riêng | `AdminContentStatsPostgresTest.ac2…` (đối chiếu với bảng nguồn) |
| AC3 — Bộ lọc | Khoảng ngày (theo lịch người dùng, bao gồm hai đầu) và danh mục chính; số liệu không phụ thuộc phân trang UI. Tổng và phân rã trạng thái của Địa điểm/Tài khoản chỉ tính bản ghi tạo trong khoảng đã chọn; số lũy kế hiển thị ở thẻ riêng, ghi rõ là trạng thái hiện tại của bản ghi tạo đến hết ngày kết thúc | `AdminContentStatsPostgresTest.ac3…` (2 ca), `AccountStatsServiceTest.ac2And3…`, `tests/admin-dashboard.test.mjs` |
| AC4 — Không lộ dữ liệu cá nhân | Chỉ trả số tổng hợp: không id bài, tác giả, nội dung, email, số điện thoại, token, người báo cáo | `…ac4…`, `…ac1And4HttpLayer…` |
| AC5 — Rỗng và lỗi | Mỗi khối tải riêng: đang tải / lỗi "Không lấy được số liệu" / "Chưa có dữ liệu"; lỗi một service không biến thành số 0 ở khối khác; dữ liệu rỗng trả số 0 thật từ DB | `…ac5…` |

## 3. Giới hạn

- Danh mục chỉ áp dụng cho địa điểm, đề xuất và bài gắn địa điểm; báo cáo và tài khoản không có thuộc tính danh mục nên không lọc theo danh mục (giao diện ghi rõ).
- Bài thường (không gắn địa điểm) bị loại khi chọn danh mục.
- Chưa có biểu đồ; số liệu hiển thị dạng bảng đếm.

## 4. Kiểm thử

- Maven toàn reactor trên PostgreSQL 16 + MongoDB 7 thật: **1080/1080 PASS · 0 skip**. Test mới: `AdminContentStatsPostgresTest` (6), `ReportStatsServiceTest` (4), `AccountStatsServiceTest` (4).
- Frontend: `npm run test:unit` 121/121 PASS (mới: `tests/admin-dashboard.test.mjs`, 5 ca, gồm đọc role từ token cho menu), `typecheck` và `lint` sạch.
