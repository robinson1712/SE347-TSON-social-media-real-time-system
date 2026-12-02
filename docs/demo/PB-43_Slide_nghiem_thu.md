---
marp: true
theme: default
paginate: true
size: 16:9
title: Nghiệm thu SE347 — VibeSocial
style: |
  section { font-size: 26px; }
  h1 { color: #4338CA; }
  h2 { color: #0F766E; }
  table { font-size: 21px; }
  .ok { color: #166534; font-weight: bold; }
  .wip { color: #B45309; font-weight: bold; }
  .no { color: #BE123C; font-weight: bold; }
---

<!--
Slide nghiệm thu PB-43 (#87). Viết bằng Marp để sửa được như văn bản và xuất được ra PDF/PPTX (cần --html để các nhãn <span class="ok|wip|no"> không bị escape):
  npx @marp-team/marp-cli docs/demo/PB-43_Slide_nghiem_thu.md --html --pdf
  npx @marp-team/marp-cli docs/demo/PB-43_Slide_nghiem_thu.md --html --pptx
Kịch bản nói và các bước demo nằm trong PB-43_Kich_ban_demo_nghiem_thu.md.
Trước buổi demo: cập nhật slide "Trạng thái tính năng" theo main và điền SHA ở slide cuối.
-->

# VibeSocial

**Mạng xã hội khám phá, chia sẻ và đánh giá địa điểm**

SE347 — Công nghệ web và ứng dụng

Nguyễn Hữu Trường Sơn (`robinson1712`) · Nguyễn Tiến Sơn (`Jandz01`) · Võ Ngọc Diễm (`lildiem1105`)

---

## Bài toán

- Đánh giá quán xá rải rác, khó biết bài nào gắn đúng chi nhánh.
- VibeSocial gom mọi bài viết về **Place theo từng chi nhánh**:
  - **SHARE**: chia sẻ trải nghiệm, không chấm điểm.
  - **REVIEW**: chấm sao, trả lời thuộc tính, được cộng đồng chấm lại.
- Place mới do người dùng **đề xuất**, Admin **duyệt** trước khi xuất hiện.
- Chat và thông báo thời gian thực qua WebSocket/STOMP.

---

## Kiến trúc

- **Frontend:** Next.js 16, React 19, TypeScript.
- **Backend:** Spring Boot 3, 11 service nghiệp vụ, API Gateway, Eureka, Config Server.
- **Dữ liệu:** PostgreSQL + Flyway cho Place, Proposal, Post, Review. MongoDB cho chat và thông báo. Kafka chuyển sự kiện nghiệp vụ.
- **Thời gian thực:** STOMP qua Gateway, kiểm JWT khi kết nối.
- **Bảo mật:** JWT tại Gateway, giới hạn tần suất, media bài Bạn bè kiểm quyền trực tiếp.

---

## Luồng nghiệp vụ chính

```text
Tìm Place ──có──▶ Đăng SHARE / REVIEW ──▶ Trang Place
    │
   chưa
    ▼
Đề xuất (ảnh + ghim) ──▶ Bài chờ duyệt (PENDING_PLACE)
    │
 Admin duyệt ──▶ Place mới + bài chờ được xuất bản đúng 1 lần
 Admin từ chối ──▶ Bài chờ bị loại, tác giả nhận thông báo
```

---

## Quy tắc chấm điểm

- Điểm một REVIEW: `P = 50% A + 50% C`
  - `A`: điểm tác giả · `C`: trung bình điểm cộng đồng.
- Trọng số: `w = 1 + log₂(1 + n)`, với `n` là số phiếu cộng đồng.
- Điểm Place `R` = trung bình có trọng số các REVIEW hiệu lực, mỗi tác giả chỉ tính REVIEW mới nhất.
- REVIEW mới cùng Place cách nhau ≥ 30 ngày; tối đa 2 lượt sửa mỗi bài.

Ví dụ trong demo: `A = 4`, một phiếu `5` → `P = 4,5`, `w = 2`.

---

## Trạng thái tính năng (1/2)

| Nhóm | Trạng thái |
| --- | --- |
| Tìm Place, bộ lọc 4 tiêu chí, đề xuất kèm ảnh và ghim | <span class="ok">Đã chạy</span> |
| Admin duyệt/từ chối đề xuất | <span class="ok">Đã chạy (API)</span> · <span class="no">chưa có giao diện</span> |
| SHARE/REVIEW, công thức `P`/`R`, cooldown, 2 lượt sửa | <span class="ok">Đã chạy</span> |
| Chấm điểm cộng đồng | <span class="ok">Đã chạy (API)</span> · <span class="no">chưa có giao diện</span> |
| 12 thuộc tính, Ưu/Nhược, REVIEW Bạn bè ẩn danh | <span class="ok">Đã chạy</span> |
| Gộp địa điểm trùng, lọc giá và khu vực | <span class="no">Chưa có</span> |

---

## Trạng thái tính năng (2/2)

| Nhóm | Trạng thái |
| --- | --- |
| Chat STOMP, hộp yêu cầu tin nhắn | <span class="ok">Đã chạy</span> |
| Thông báo cơ bản, lưu bài viết | <span class="ok">Đã chạy</span> |
| Xác minh Fanpage, phản hồi REVIEW, phân quyền | <span class="ok">Đã chạy (API)</span> |
| Giao diện quản lý Fanpage | <span class="wip">Đang triển khai</span> |
| Rà soát JWT, sửa lỗi P0 riêng tư | <span class="wip">Đang triển khai</span> |
| Dashboard quản trị, thông báo khi Fanpage tiếp quản | <span class="wip">Đang triển khai</span> |
| Triển khai Azure | <span class="wip">Đang triển khai</span> |

---

## Kết quả kiểm thử trên `main`

| Biên bản | Phạm vi | Kết quả |
| --- | --- | --- |
| PB-19 | Đề xuất → bài chờ → duyệt/từ chối → cooldown | 40/40 lời gọi live `PASS` |
| PB-30 | Chấm điểm, 12 thuộc tính, quyền riêng tư, bộ lọc | 141/141 lời gọi live `PASS` |
| PB-37 | Fanpage, nhắn tin STOMP (backend) | 26/26 ca live `PASS` |
| PB-37 | Giao diện nhắn tin, hộp yêu cầu tin nhắn | 6/6 ca UI live `PASS` |

Môi trường: Spring Boot thật + PostgreSQL 16 + MongoDB 7 + Kafka 3.7.

---

## Demo trực tiếp

1. Guest tìm Place chưa có.
2. Đăng ký và đăng nhập.
3. Đề xuất Place kèm ảnh và ghim.
4. Viết REVIEW gắn đề xuất → chờ duyệt.
5. Admin duyệt (lệnh API có token và Idempotency-Key) → Place xuất hiện, REVIEW được xuất bản.
6. Người dùng khác đăng SHARE từ composer (xác nhận qua API) và chấm điểm REVIEW: P = 4,5.
7. Guest xem trang Place: REVIEW, điểm cộng đồng của Place, bản đồ, chỉ đường.

Nếu còn thời gian: nhắn tin qua hộp yêu cầu tin nhắn.

---

## Khi dịch vụ ngoài gặp sự cố

- **Google Maps lỗi:** form vẫn nhận địa chỉ bằng chữ; Admin bổ sung tọa độ khi duyệt.
- **WebSocket lỗi:** luồng chính chỉ dùng REST, tải lại trang để cập nhật.
- **Lưu trữ ảnh lỗi:** dùng bộ dữ liệu được tạo bằng script trước buổi demo; manifest lưu mã HTTP của từng bước làm bằng chứng.

Không thay dữ liệu thật bằng ảnh chụp hay số liệu giả.

---

## Hạn chế và hướng tiếp theo

- Bổ sung giao diện Admin duyệt đề xuất và giao diện chấm điểm cộng đồng.
- Hợp nhất giao diện quản lý Fanpage, rà soát JWT và các bản sửa lỗi P0 đang ở PR.
- Kiểm thử hồi quy toàn hệ thống, triển khai Azure, đối chiếu SHA bản live với tag phát hành.

---

# Hỏi đáp

Bản build demo: `main` @ `<SHA>` · CI run `<mã run>`

Mã nguồn: `github.com/robinson1712/SE347-TSON-social-media-real-time-system`
