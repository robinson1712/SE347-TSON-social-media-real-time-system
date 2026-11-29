# PB-43 (#87) — Kịch bản demo nghiệm thu VibeSocial

Tài liệu này là kịch bản chạy buổi demo nghiệm thu học phần SE347. Slide đi kèm nằm ở [PB-43_Slide_nghiem_thu.md](PB-43_Slide_nghiem_thu.md), còn dữ liệu demo được tạo bằng [`scripts/seed_demo_data.py`](../../scripts/seed_demo_data.py).

- **Phụ trách:** `robinson1712` · **Review chéo:** `Jandz01`
- **Thời lượng:** khoảng 25 phút (slide 6 phút, demo trực tiếp 14 phút, hỏi đáp 5 phút).
- **Bản build dùng để demo:** commit trên `main` đã qua CI. Ghi SHA vào [biên bản diễn tập](#6-biên-bản-diễn-tập-ac4) trước buổi demo.
- **Căn cứ trạng thái tính năng:** các biên bản kiểm thử đã merge vào `main`:
  - [PB-19: luồng địa điểm → bài viết](../PB-19-kiem-thu-tich-hop-luong-dia-diem-bai-viet.md), 40/40 lời gọi live `PASS`;
  - [PB-30: chấm điểm, thuộc tính, quyền riêng tư và bộ lọc](../PB-30-kiem-thu-nghiem-thu-cham-diem-thuoc-tinh-va-quyen-rieng-tu.md), 141/141 lời gọi live `PASS`;
  - [PB-37: Fanpage và nhắn tin](../PB-37-kiem-thu-fanpage-va-nhan-tin.md), 26/26 ca backend/STOMP và 6/6 ca UI nhắn tin `PASS`;
  - [PB-60: danh mục demo của Sprint Review](../PB-60-sprint-review-va-tong-hop-ket-qua.md).

## 1. Nguyên tắc của buổi demo

1. Chỉ trình diễn trực tiếp chức năng đã có kết quả `PASS` trên `main`. Chức năng đang ở PR chỉ được nhắc trên slide, kèm nhãn trạng thái.
2. Thao tác nào chưa có giao diện thì gọi API bằng lệnh PowerShell mẫu ở [mục 3.2](#32-lệnh-api-cho-thao-tác-chưa-có-giao-diện) và nói rõ điều đó. Hiện có hai thao tác như vậy: Admin duyệt đề xuất và chấm điểm cộng đồng. Không dùng Swagger UI: trên `main` OpenAPI chưa khai báo Bearer nên không có nút Authorize, và hai API này còn bắt buộc header `Idempotency-Key`.
3. Dữ liệu demo được tạo mới bằng script ngay trước buổi demo. Không dựa vào dữ liệu tình cờ còn sót trong DB.
4. Khi một dịch vụ ngoài lỗi, chuyển sang phương án dự phòng ở [mục 5](#5-phương-án-khi-dịch-vụ-ngoài-lỗi-ac3). Không thay dữ liệu thật bằng ảnh chụp hay số liệu giả.
5. Mật khẩu tài khoản demo nằm trong manifest ở `.runtime/demo/`. Thư mục này đã được Git bỏ qua; không chia sẻ màn hình khi đang mở file đó.

## 2. Chuẩn bị môi trường

### 2.1. Trước buổi demo một ngày

| Việc | Lệnh / thao tác | Đạt khi |
| --- | --- | --- |
| Build và kiểm tra môi trường | `.\infra\no-docker\scripts\Build.ps1` rồi `Doctor.ps1` | Doctor không còn mục `FAIL` |
| Kiểm tra kết nối dữ liệu | `.\infra\no-docker\scripts\Test-CloudConnections.ps1` | Mọi service `PASS login/schema` |
| Khởi động hệ thống | `.\infra\no-docker\scripts\Start.ps1` rồi `Status.ps1` | Gateway, 11 service và Next.js đều `UP` |
| Tài khoản Admin | Bootstrap một lần theo [NO_DOCKER_SETUP.md](../../NO_DOCKER_SETUP.md) | Đăng nhập `POST /api/auth/login` trả token có quyền `ADMIN` |
| Google Maps | Đặt `NEXT_PUBLIC_GOOGLE_MAPS_API_KEY` và `NEXT_PUBLIC_GOOGLE_MAPS_MAP_ID` trong `frontend-web/.env.local` | Form `/place-proposals/new` hiện bản đồ, chọn được ghim |
| Lệnh API cho Admin | Mở PowerShell, dán khối *Chuẩn bị* ở [mục 3.2](#32-lệnh-api-cho-thao-tác-chưa-có-giao-diện) | `Invoke-DemoApi Get '/api/place-proposals' $adminToken` trả danh sách (không lỗi `401`) |
| Diễn tập trọn buổi | Chạy hết [mục 3](#3-kịch-bản-chính-ac1) trên máy dùng để trình chiếu | Ghi kết quả vào [mục 6](#6-biên-bản-diễn-tập-ac4) |

### 2.2. Ba mươi phút trước buổi demo

```powershell
.\infra\no-docker\scripts\Status.ps1
$env:DEMO_ADMIN_EMAIL = '<email Admin đã bootstrap>'
$env:DEMO_ADMIN_PASSWORD = Read-Host 'Mật khẩu Admin'
python scripts/seed_demo_data.py --api http://localhost:8080 --web http://localhost:3000
```

Script chạy hết luồng chính qua API Gateway: đăng ký, tải ảnh, đề xuất, REVIEW chờ duyệt, Admin duyệt, kiểm tra REVIEW trong `GET /api/places/{id}/posts?postType=REVIEW`, SHARE rồi kiểm tra `postId` của SHARE trong `?postType=SHARE`, chấm điểm cộng đồng, đọc điểm Place. ID bài lấy từ `data.postId` của `POST /api/posts`; thiếu ID thì script dừng ngay. Script dừng với mã lỗi `1` ngay ở bước đầu tiên không đạt. Khi chạy đạt, script ghi `.runtime/demo/seed-<mã phiên>.json`, trong đó có:

- hai tài khoản demo mới (`Minh Demo` là tác giả, `Lan Demo` là người chấm điểm) kèm mật khẩu;
- `placeId`, `proposalId`, `reviewId`, `shareId`, phản hồi chấm điểm (`communityRating`, có `reviewScore`) và điểm Place đọc được sau khi chấm;
- danh sách lời gọi API kèm mã HTTP, dùng làm bằng chứng rằng hệ thống chạy đúng trước giờ demo.

Bộ dữ liệu này là **dữ liệu dự phòng**. Phần trình diễn trực tiếp vẫn tạo dữ liệu mới. Nếu bước nào lỗi giữa buổi, mở dữ liệu tương ứng trong manifest để tiếp tục.

### 2.3. Tài khoản dùng trong buổi demo

| Vai trò | Tài khoản | Tạo bằng | Dùng ở bước |
| --- | --- | --- | --- |
| Guest | Không đăng nhập (cửa sổ ẩn danh) | — | 1, 7 |
| Tác giả | Tài khoản mới đăng ký trực tiếp ở bước 2 (`demo.<giờ>@demo.example.com`) | Giao diện `/login` → Đăng ký | 2–4 |
| Người chấm điểm | `Lan Demo` trong manifest | `seed_demo_data.py` | 6 |
| Admin | Tài khoản ADMIN đã bootstrap | Quy trình bootstrap một lần | 5 (qua lệnh API ở mục 3.2) |

Mở sẵn ba cửa sổ: trình duyệt ẩn danh cho Guest, trình duyệt thường cho Tác giả và người chấm điểm, và một cửa sổ PowerShell đã chạy khối *Chuẩn bị* ở mục 3.2 (có sẵn `$adminToken` và `$lanToken`).

## 3. Kịch bản chính (AC1)

Luồng: **Đăng nhập → Đề xuất Place → Duyệt → SHARE/REVIEW → Xem Place**. Cột "API" là lời gọi gửi qua Gateway. Khi cần chứng minh, mở tab Network của DevTools hoặc chỉ vào phản hồi in ra trong cửa sổ PowerShell.

| Bước | Người thao tác | Thao tác | Dữ liệu nhập | Kết quả thấy được | API và trạng thái mong đợi | Căn cứ kiểm thử |
| --- | --- | --- | --- | --- | --- | --- |
| 1 | Guest | Mở `/places`, tìm theo tên quán sẽ đề xuất | `Cà phê Sách Lý Thường Kiệt` | Không có kết quả | `GET /api/places?q=...` → `200`, danh sách rỗng | PB-19 `AC1-3` |
| 2 | Tác giả | Mở `/login`, chọn Đăng ký rồi đăng nhập | Họ tên, email `demo.<giờ>@demo.example.com`, SĐT 10 số, mật khẩu | Vào trang chủ với tên vừa nhập | `POST /api/auth/register` → `200`; `GET /api/auth/me` → `200` | PB-09, PB-10 |
| 3 | Tác giả | Mở `/place-proposals/new`, tải ảnh, chọn ghim, gửi | Tên ở bước 1, danh mục `Café`, địa chỉ `268 Lý Thường Kiệt, Q.10`, 1 ảnh JPEG/PNG | Thông báo gửi đề xuất thành công | `POST /api/media/upload` → `200`; `POST /api/place-proposals` → `201`, `status=PENDING` | PB-19 `AC1-1`, `AC1-2` |
| 4 | Tác giả | Trong composer, chọn REVIEW, gắn đề xuất vừa gửi, chấm 4 sao, chọn Công khai | "Không gian yên tĩnh, phù hợp học nhóm." | Bài ở trạng thái chờ duyệt địa điểm; Guest tìm lại ở bước 1 vẫn chưa thấy | `POST /api/posts` → `201`, `publishStatus=PENDING_PLACE` | PB-19 `AC2-2` |
| 5 | Admin | **PowerShell (mục 3.2, bước 5):** `GET /api/place-proposals` lấy `id`, rồi `POST /api/place-proposals/{id}/decision` kèm `Authorization: Bearer <token Admin>` và `Idempotency-Key` | `{"decision":"APPROVE","location":{"address":"268 Lý Thường Kiệt, Q.10","latitude":10.7735,"longitude":106.659}}` | Phản hồi `status=APPROVED` kèm `placeId` | `200` (thiếu token → `401`, thiếu `Idempotency-Key` → `400`) | PB-19 `AC3` |
| 6 | Người chấm điểm (`Lan Demo`) | Ở trang chủ `/` (hoặc `/profile`), mở composer, chọn SHARE, gắn Place vừa duyệt, Công khai, đăng. Sau đó chạy **PowerShell (mục 3.2, bước 6)**: xác nhận SHARE qua API bằng `postId` vừa tạo, rồi chấm 5 điểm cho REVIEW của tác giả | SHARE: "Ghé thử theo review, quán mở đến 22h."; rating `{"score":5}` | SHARE hiện trong bảng tin của Lan; lệnh kiểm tra in `SHARE có trên Place: True`; phản hồi chấm điểm có `reviewScore = 4.5`, `weight = 2` | `POST /api/posts` (`SHARE`) → `201`, trả `postId`; `GET /api/places/{id}/posts?postType=SHARE` → `200`, có `postId` đó; `PUT /api/reviews/{id}/community-rating` → `200` | PB-30 AC1 |
| 7 | Guest | Mở `/places/{id}` | — | Thấy tên, địa chỉ, ghim bản đồ, REVIEW của tác giả (đã xuất bản sau khi duyệt) và dòng "Điểm cộng đồng" của Place; nút "Chỉ đường" mở Google Maps đúng tọa độ. Trang Place chỉ liệt kê REVIEW và không hiện điểm `P` riêng của từng REVIEW: SHARE đã xác nhận ở bước 6, `P` đọc từ phản hồi chấm điểm | `GET /api/places/{id}` → `200`; `GET /api/places/{id}/posts?postType=REVIEW` → `200`; `GET /api/places/{id}/rating` → `200` | PB-14, PB-19 `AC3` |

**Lời dẫn gợi ý cho bước 6–7:** điểm REVIEW `P = 50% điểm tác giả + 50% trung bình cộng đồng`, trọng số `w = 1 + log₂(1 + n)`. Với tác giả chấm 4 và một phiếu cộng đồng 5, phản hồi chấm điểm ở bước 6 có `reviewScore = 4.5` (`P = 4,5`) và `weight = 2`. Trang Place ở bước 7 chỉ hiện điểm tổng hợp của Place.

### 3.2. Lệnh API cho thao tác chưa có giao diện

Chạy trong Windows PowerShell 5.1 trở lên. Mọi lời gọi đều qua Gateway, gửi `Authorization: Bearer <token>` và một `Idempotency-Key` mới cho mỗi lần ghi. Lấy email/mật khẩu của `Lan Demo` trong manifest ở `.runtime/demo/` (không chia sẻ màn hình lúc mở file).

**Chuẩn bị** (làm trước buổi demo, giữ cửa sổ mở):

```powershell
$api = 'http://localhost:8080'
function Get-DemoToken($email, $password) {
  $body = [Text.Encoding]::UTF8.GetBytes((@{ email = $email; password = $password } | ConvertTo-Json))
  (Invoke-RestMethod -Method Post "$api/api/auth/login" -ContentType 'application/json; charset=utf-8' -Body $body).data.accessToken
}
function Invoke-DemoApi($method, $path, $token, $body) {
  $headers = @{ Authorization = "Bearer $token"; 'Idempotency-Key' = [guid]::NewGuid().ToString() }
  $json = if ($null -ne $body) { [Text.Encoding]::UTF8.GetBytes(($body | ConvertTo-Json -Depth 5)) } else { $null }
  (Invoke-RestMethod -Method $method "$api$path" -Headers $headers -ContentType 'application/json; charset=utf-8' -Body $json).data
}
$adminToken = Get-DemoToken $env:DEMO_ADMIN_EMAIL $env:DEMO_ADMIN_PASSWORD
$lanToken = Get-DemoToken '<email Lan trong manifest>' (Read-Host 'Mật khẩu Lan')
Invoke-DemoApi Get '/api/place-proposals' $adminToken | Select-Object id, name, status
```

**Bước 5** (Admin duyệt đề xuất vừa gửi ở bước 3):

```powershell
$proposal = Invoke-DemoApi Get '/api/place-proposals' $adminToken | Where-Object name -eq 'Cà phê Sách Lý Thường Kiệt' | Select-Object -First 1
$decision = Invoke-DemoApi Post "/api/place-proposals/$($proposal.id)/decision" $adminToken @{
  decision = 'APPROVE'
  location = @{ address = '268 Lý Thường Kiệt, Q.10'; latitude = 10.7735; longitude = 106.659 }
}
$decision | Select-Object status, placeId
$placeId = $decision.placeId
```

**Bước 6** (sau khi Lan đã đăng SHARE từ composer):

```powershell
# SHARE không hiện trên trang Place (UI chỉ tải REVIEW): xác nhận qua API.
$shares = (Invoke-DemoApi Get "/api/places/$placeId/posts?postType=SHARE" $lanToken).content
$shares | Select-Object postId, postType, visibility, content
"SHARE có trên Place: $([bool]($shares | Where-Object content -like 'Ghé thử theo review*'))"
# Lấy REVIEW của tác giả rồi chấm 5 điểm cộng đồng.
$review = (Invoke-DemoApi Get "/api/places/$placeId/posts?postType=REVIEW" $lanToken).content | Select-Object -First 1
Invoke-DemoApi Put "/api/reviews/$($review.postId)/community-rating" $lanToken @{ score = 5 } |
  Select-Object reviewId, authorScore, communityCount, communityAverage, reviewScore, weight
Invoke-DemoApi Get "/api/places/$placeId/rating" $lanToken
```

Nếu muốn đối chiếu chính xác `postId` của SHARE, lấy từ tab Network (phản hồi `POST /api/posts` có `data.postId`) rồi so với danh sách ở trên.

### 3.1. Phần mở rộng (chỉ chạy khi còn thời gian)

Các phần dưới đây đã `PASS` trên `main` nhưng không bắt buộc. Thứ tự ưu tiên từ trên xuống.

| Phần | Thao tác | Căn cứ |
| --- | --- | --- |
| Nhắn tin và hộp yêu cầu tin nhắn | Lan gửi yêu cầu nhắn tin cho tác giả; tác giả mở `/messages`, chấp nhận, hai bên nhắn qua STOMP | PB-37 `UI2-1`–`UI2-6` |
| Bộ lọc Place | `/places` lọc theo danh mục, điểm tối thiểu, tiện ích, thuộc tính | PB-30 (hồi quy bộ lọc PB-26, 37/37 live) |
| Ưu/Nhược điểm theo thuộc tính | Trang Place hiển thị nhóm Ưu/Nhược với số người phản hồi | PB-23, PB-24 |
| REVIEW Bạn bè ẩn danh | Đăng REVIEW chế độ Bạn bè; Guest thấy tác giả ẩn danh, không tương tác được | PB-27, PB-30 |
| Lưu bài viết | Bấm Lưu trên một bài, mở `/saved` | PB-66 |

Không đưa phần quản lý Fanpage vào demo trực tiếp vì giao diện quản lý Fanpage (PB-33) vẫn ở PR. Phần API Fanpage đã `PASS` (PB-37 AC1, AC2) và chỉ được nhắc trên slide.

## 4. Trạng thái tính năng dùng cho slide (AC2)

Trạng thái chốt tại `main` lúc lập tài liệu. Cập nhật lại bảng này nếu có PR được merge trước buổi demo.

| Nhóm | Đã chạy (có `PASS` trên `main`) | Đang triển khai (chưa merge) | Chưa có |
| --- | --- | --- | --- |
| Place & đề xuất | Tìm Place, bộ lọc 4 tiêu chí, đề xuất kèm ảnh và ghim, duyệt/từ chối qua API, bài chờ duyệt, Place tạm đóng/đóng vĩnh viễn | — | Giao diện Admin duyệt đề xuất; gộp địa điểm trùng (PB-46), lọc giá và khu vực (PB-67) |
| SHARE/REVIEW & chấm điểm | Công thức `P`, `R`, cooldown 30 ngày, tối đa 2 lượt sửa, 12 thuộc tính, Ưu/Nhược | — | Giao diện chấm điểm cộng đồng (hiện qua API) |
| Quyền riêng tư & bảo mật | REVIEW Bạn bè ẩn danh, bảo vệ media bài Bạn bè, Block xuyên module, giới hạn tần suất | Rà soát JWT (PB-38), sửa lỗi P0 riêng tư và toàn vẹn dữ liệu (PB-40) | — |
| Fanpage | Xác minh theo chi nhánh, phản hồi REVIEW, phân quyền OWNER/ADMIN/EDITOR (API) | Giao diện quản lý Fanpage (PB-33) | Tranh chấp Fanpage (PB-47), bài quảng bá (PB-48) |
| Nhắn tin & thông báo | Chat STOMP, hộp yêu cầu tin nhắn, thông báo cơ bản | Thông báo tác giả khi Fanpage tiếp quản Place (PB-56) | — |
| Quản trị | Báo cáo vi phạm, khóa/mở khóa tài khoản, nhật ký quản trị (API) | Dashboard quản trị nâng cao (PB-49) | — |
| Triển khai | Chạy native trên Windows theo README | Triển khai Azure (PB-42) | URL demo công khai |

## 5. Phương án khi dịch vụ ngoài lỗi (AC3)

| Sự cố | Dấu hiệu | Cách xử lý trong buổi demo | Điều không được làm |
| --- | --- | --- | --- |
| Google Maps không tải (key lỗi, hết quota, mất mạng) | Form hiện "Không tải được Google Maps. Bạn vẫn có thể gửi địa chỉ…" | Gửi đề xuất chỉ với địa chỉ. Ở bước 5, Admin gửi tọa độ trong trường `location` của quyết định duyệt. Trang Place vẫn hiện tên, địa chỉ, bài và điểm. Chưa có ca nghiệm thu riêng cho tình huống Maps tắt, nên phải diễn tập trước bằng cách xóa key trong `.env.local`. | Chụp màn hình bản đồ cũ để giả là đang chạy |
| WebSocket/STOMP lỗi | Chat hoặc thông báo không tự cập nhật | Luồng chính chỉ dùng REST: tải lại trang để thấy dữ liệu mới. Bỏ phần mở rộng nhắn tin. | Dựng hội thoại giả |
| Lưu trữ media lỗi (upload trả `5xx`) | Không tải được ảnh ở bước 3 | Đề xuất bắt buộc có ảnh nên không tạo mới được. Chuyển sang Place đã tạo bằng script ở mục 2.2, mở `uiUrls.place` trong manifest, chỉ cho hội đồng danh sách lời gọi API trong manifest làm bằng chứng. | Bỏ ràng buộc ảnh hoặc sửa DB tay |
| Một service backend chết | `Status.ps1` báo `DOWN`; UI trả lỗi `503` | Chạy lại bằng `Start.ps1` (khởi động theo đợt, khoảng 1–2 phút). Trong lúc chờ, trình bày slide kiến trúc. | Tắt kiểm tra quyền để demo nhanh |
| Hết thời gian | — | Bỏ phần mở rộng 3.1, giữ đủ 7 bước chính | Bỏ bước Admin duyệt (là điểm nối của cả luồng) |

## 6. Biên bản diễn tập (AC4)

Điền sau mỗi lần diễn tập trọn buổi. Phải có ít nhất một lần chạy trên máy khác máy phát triển.

| Lần | Ngày | Máy / trình duyệt | Commit SHA | Seed (`runTag`) | Bước lỗi | Thời lượng | Người chạy | Ghi chú |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| 1 | | | | | | | | |
| 2 | | | | | | | | |

Lưu kèm mỗi lần diễn tập:

- file `.runtime/demo/seed-<runTag>.json` (giữ trên máy, không commit);
- bản PDF hoặc PPTX xuất từ slide (cách xuất xem đầu file slide);
- ảnh chụp trang Place cuối cùng ở bước 7.
