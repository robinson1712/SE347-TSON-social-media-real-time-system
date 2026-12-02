<h1 align="center">📍 SE347 — VibeSocial, mạng xã hội khám phá và đánh giá địa điểm</h1>

<p align="center">
  <a href="docs/sprint0/PB-08_SRS_SE347_v1.4.docx"><img alt="Đồ án SE347" src="https://img.shields.io/badge/SE347-SRS_v1.4-4338CA?style=for-the-badge"></a>
  <a href="frontend-web/package.json"><img alt="Giao diện Next.js" src="https://img.shields.io/badge/Web-Next.js_16-0F766E?style=for-the-badge"></a>
  <a href="pom.xml"><img alt="Backend Spring Boot" src="https://img.shields.io/badge/API-Spring_Boot_3-166534?style=for-the-badge"></a>
  <a href="docs/sprint0/PB-02_OpenAPI.json"><img alt="Hợp đồng API" src="https://img.shields.io/badge/OpenAPI-PB--02-B45309?style=for-the-badge"></a>
</p>

<p align="center">
  <a href="#phạm-vi-đồ-án">Tính năng</a> ·
  <a href="#luồng-place-và-bài-viết">Luồng sử dụng</a> ·
  <a href="#chạy-thử-trên-windows">Chạy thử</a> ·
  <a href="#kiểm-thử">Kiểm thử</a> ·
  <a href="#phát-hành">Phát hành</a> ·
  <a href="#tài-liệu">Tài liệu</a>
</p>

VibeSocial là đồ án SE347 về tìm kiếm địa điểm, chia sẻ trải nghiệm và đọc đánh giá gắn với từng Place. Người dùng đăng bài SHARE để chia sẻ hoặc REVIEW để chấm điểm. Giao diện Next.js gọi backend Spring Boot qua API Gateway; chat và thông báo hỗ trợ cập nhật thời gian thực.

## Phạm vi đồ án

- **Tìm địa điểm.** Tìm theo tên hoặc địa chỉ, lọc theo danh mục, tiện ích, điểm tổng hợp và thuộc tính. Place có thể đại diện cho từng chi nhánh.
- **Đề xuất địa điểm.** Khi chưa tìm thấy Place phù hợp, người dùng gửi đề xuất kèm ảnh và vị trí ghim. Admin duyệt hoặc từ chối đề xuất.
- **Chia sẻ và đánh giá.** SHARE và REVIEW gắn với một Place có sẵn hoặc một đề xuất đang chờ duyệt. Place tập hợp bài viết, đánh giá và điểm tổng hợp.
- **Tương tác cộng đồng.** Feed, hồ sơ, bạn bè/theo dõi, Fanpage, media, bình luận, reaction và kiểm duyệt hỗ trợ các hoạt động quanh bài viết.
- **Thời gian thực.** Chat và thông báo dùng WebSocket/STOMP.

## Luồng Place và bài viết

~~~mermaid
flowchart TD
    Search["🔎 Tìm Place theo tên hoặc địa chỉ"] --> Found{"Đã có Place phù hợp?"}
    Found -->|Có| Write["Đăng SHARE hoặc REVIEW"]
    Found -->|Chưa| Propose["Gửi đề xuất kèm ảnh và vị trí ghim"]
    Propose --> Pending["Bài gắn đề xuất ở trạng thái chờ"]
    Pending -->|Duyệt Place và bài hợp lệ| Place["📍 Place hiển thị bài theo quyền xem"]
    Pending -->|Từ chối hoặc bài không đủ điều kiện| Discard["Loại bài chờ và thông báo tác giả"]
    Write --> Place
    classDef search fill:#E0E7FF,stroke:#4338CA,color:#1E1B4B
    classDef pending fill:#FEF3C7,stroke:#B45309,color:#451A03
    classDef published fill:#CCFBF1,stroke:#0F766E,color:#042F2E
    classDef discarded fill:#FFE4E6,stroke:#BE123C,color:#4C0519
    class Search,Found search
    class Propose,Pending pending
    class Write,Place published
    class Discard discarded
~~~

### Các luồng và API trong repository

| Luồng | Thành phần |
| --- | --- |
| Tìm Place | <code>GET /api/places</code> hỗ trợ tên/địa chỉ và các bộ lọc P0. |
| Gửi đề xuất | Trang <code>/place-proposals/new</code>; API <code>POST /api/place-proposals</code> và quyết định tại <code>/api/place-proposals/{id}/decision</code>. |
| Xem Place | Trang <code>/places/{id}</code>; API Place, bài viết, điểm tổng hợp và thuộc tính. |
| Đăng SHARE/REVIEW | <code>POST /api/posts</code>; bài mới gắn đúng một Place hoặc Place Proposal. Bài theo Proposal chờ duyệt trước khi xuất hiện trên feed. |
| Chat và thông báo | Các service <code>chat-service</code> và <code>notification-service</code>, giao tiếp realtime qua Gateway. |

Bảng mô tả đường dẫn và hợp đồng trong mã nguồn. Kết quả nghiệm thu theo từng ca được ghi trong các checklist Sprint 0.

## Công nghệ

| Thành phần | Công nghệ |
| --- | --- |
| Frontend | Next.js 16, React 19, TypeScript, Tailwind CSS. Node.js 24 trở lên. |
| Backend | Java 17, Spring Boot 3.3.4, Spring Cloud 2023.0.3, Maven. |
| Giao tiếp | REST API qua API Gateway, Eureka Service Discovery, Kafka cho sự kiện, WebSocket/STOMP cho chat và thông báo. |
| Dữ liệu | PostgreSQL, MongoDB, Redis/Valkey, Kafka và object storage tương thích S3. |
| Kiểm thử | JUnit/Maven cho backend; Node.js test runner, ESLint và TypeScript cho frontend. |

Chi tiết phiên bản nằm trong [Maven POM](pom.xml) và [package.json của frontend](frontend-web/package.json).

## Kiến trúc

Maven reactor gồm 14 ứng dụng Spring Boot: 11 service nghiệp vụ cùng API Gateway, Eureka Server và Config Server. post-service xử lý Place, đề xuất, bài viết SHARE/REVIEW và dữ liệu đánh giá; Kafka chuyển sự kiện đến các service liên quan.

~~~text
Trình duyệt
    │
    ▼
Next.js Web ── REST / WebSocket ──► API Gateway
                                      │
             ┌───────────────────────┼─────────────────────┐
             ▼                       ▼                     ▼
       auth / user             post-service          chat / notification
                                  Place, Post,
                              Proposal, Review
             │                       │                     │
             └──────────── Eureka Service Discovery ──────┘
                                      │
                                      ▼
                             Kafka · PostgreSQL
                         MongoDB · Redis/Valkey
                          S3-compatible storage
~~~

### Cấu trúc repository

~~~text
.
├── frontend-web/        # Giao diện Next.js
├── services/            # 11 service nghiệp vụ Spring Boot
│   └── post-service/    # Place, đề xuất, SHARE, REVIEW và đánh giá
├── infra/               # API Gateway, Eureka, Config Server và script chạy local
├── common/              # Thư viện Java dùng chung
├── config-repo/          # Cấu hình Spring Cloud Config
├── docs/sprint0/         # SRS, OpenAPI, kế hoạch và checklist nghiệm thu
└── .github/workflows/    # CI và phát hành
~~~

## Chạy thử trên Windows

### 1. Clone repository và tạo cấu hình runtime

~~~powershell
git clone https://github.com/robinson1712/SE347-TSON-social-media-real-time-system.git
Set-Location SE347-TSON-social-media-real-time-system
.\infra\no-docker\scripts\Setup.ps1
~~~

Setup.ps1 khởi tạo cấu hình trong <code>.runtime/env.ps1</code>. Điền thông tin kết nối theo [hướng dẫn chạy local](NO_DOCKER_SETUP.md). Không commit file runtime có chứa thông tin nhạy cảm.

### 2. Cài dependency, build và khởi động

Cài Java 17+, Maven và Node.js 24+. Cài dependency frontend:

~~~powershell
Push-Location frontend-web
npm ci
Pop-Location
~~~

Build và khởi động hệ thống:

~~~powershell
.\infra\no-docker\scripts\Build.ps1
.\infra\no-docker\scripts\Doctor.ps1
.\infra\no-docker\scripts\Test-CloudConnections.ps1
.\infra\no-docker\scripts\Start.ps1
~~~

Mở [giao diện web](http://localhost:3000). API Gateway mặc định ở <code>http://localhost:8080</code>, Eureka ở <code>http://localhost:8761</code>, Swagger UI qua Gateway ở <code>http://localhost:8080/swagger-ui.html</code>. Cổng Gateway có thể đổi trong <code>.runtime/env.ps1</code>.

Dừng hệ thống local bằng lệnh:

~~~powershell
.\infra\no-docker\scripts\Stop.ps1
~~~

### 3. Thử tìm Place qua API

~~~powershell
$api = 'http://localhost:8080'
$query = [uri]::EscapeDataString((Read-Host 'Tên hoặc địa chỉ Place'))
Invoke-RestMethod "$api/api/places?q=$query" | ConvertTo-Json -Depth 6
~~~

Mở Swagger UI để xem request và response đầy đủ trong [OpenAPI PB-02](docs/sprint0/PB-02_OpenAPI.json).

### 4. Smoke đăng nhập → Place → Post

Cần một tài khoản đăng nhập được và ít nhất một Place. Với DB mới chưa có dữ liệu, chuẩn bị trước:

1. Tạo tài khoản ở `http://localhost:3000/login` → Đăng ký (dùng luôn tài khoản này cho smoke).
2. Bằng tài khoản đó, gửi đề xuất Place ở `http://localhost:3000/place-proposals/new` (cần một ảnh).
3. Admin (bootstrap theo [NO_DOCKER_SETUP.md](NO_DOCKER_SETUP.md)) duyệt đề xuất qua API; phản hồi có `placeId`. Nếu đề xuất gửi không có ghim, thêm `location = @{ address = '...'; latitude = ...; longitude = ... }` vào body:

~~~powershell
$api = 'http://localhost:8080'
$admin = Get-Credential -Message 'Email và mật khẩu Admin'
$adminLogin = Invoke-RestMethod "$api/api/auth/login" -Method Post -ContentType 'application/json' `
  -Body (@{ email = $admin.UserName; password = $admin.GetNetworkCredential().Password } | ConvertTo-Json)
$adminHeaders = @{ Authorization = "Bearer $($adminLogin.data.accessToken)" }
(Invoke-RestMethod "$api/api/place-proposals" -Headers $adminHeaders).data | Format-Table id, name, status
$proposalId = Read-Host 'ID đề xuất'
$adminHeaders['Idempotency-Key'] = [guid]::NewGuid().ToString()
$decision = @{ decision = 'APPROVE' } | ConvertTo-Json
(Invoke-RestMethod "$api/api/place-proposals/$proposalId/decision" -Method Post -Headers $adminHeaders `
  -ContentType 'application/json' -Body $decision).data | Format-List status, placeId
~~~

Sau đó đăng nhập, tìm Place rồi đăng một SHARE công khai:

~~~powershell
$api = 'http://localhost:8080'
$account = Get-Credential -Message 'Email và mật khẩu tài khoản demo'
$loginBody = @{ email = $account.UserName; password = $account.GetNetworkCredential().Password } | ConvertTo-Json
$login = Invoke-RestMethod "$api/api/auth/login" -Method Post -ContentType 'application/json' -Body $loginBody

$query = [uri]::EscapeDataString((Read-Host 'Tên hoặc địa chỉ Place'))
(Invoke-RestMethod "$api/api/places?q=$query").data.content | Format-Table id, name
$placeId = Read-Host 'ID Place'

$headers = @{ Authorization = "Bearer $($login.data.accessToken)"; 'Idempotency-Key' = [guid]::NewGuid().ToString() }
$postBody = @{ postType = 'SHARE'; placeId = $placeId; visibility = 'PUBLIC'; content = 'Smoke test sau khi cài đặt.' } | ConvertTo-Json
$postBody = [Text.Encoding]::UTF8.GetBytes($postBody)
$post = (Invoke-RestMethod "$api/api/posts" -Method Post -Headers $headers -ContentType 'application/json; charset=utf-8' -Body $postBody).data
$post | Format-List postId, postType, publishStatus

# Trang Place trên web chỉ liệt kê REVIEW, nên xác nhận SHARE qua API bằng postId vừa tạo.
$shares = (Invoke-RestMethod "$api/api/places/$placeId/posts?postType=SHARE" -Headers @{ Authorization = $headers.Authorization }).data.content
"SHARE có trên Place: $([bool]($shares | Where-Object postId -eq $post.postId))"
~~~

Smoke đạt khi các lời gọi đều thành công, `publishStatus` là `PUBLISHED` và dòng cuối in `SHARE có trên Place: True`. Trang `http://localhost:3000/places/<id>` vẫn mở được nhưng chỉ hiện REVIEW và điểm Place, không hiện SHARE.

## Kiểm thử

Các lệnh frontend được cấu hình trong workflow CI:

~~~powershell
Push-Location frontend-web
npm run lint
npm run test:unit
npm run typecheck
npm run build
Pop-Location
~~~

Backend chạy Maven tests bằng <code>mvn -B clean install</code>. Workflow CI chuẩn bị PostgreSQL và các biến môi trường backend trước khi chạy lệnh này. Workflow cũng chạy kiểm tra frontend bằng browser fixture.

## Phát hành

Ghi chú phát hành, yêu cầu môi trường, thay đổi dữ liệu và phương án rollback của bản `v1.0` nằm trong [docs/release/RELEASE_NOTES_v1.0.md](docs/release/RELEASE_NOTES_v1.0.md). Để chạy đúng bản đã phát hành, checkout tag thay cho `main`:

~~~powershell
git checkout v1.0
~~~

Trước khi gắn tag, kiểm tra điều kiện phát hành bằng script chỉ đọc. Truyền SHA đầy đủ của bản đang chạy trên môi trường triển khai qua `--deployed-sha`; thiếu SHA hoặc SHA khác HEAD đều là điều kiện chặn. Script không tự tạo tag; chỉ khi đủ điều kiện (gồm SHA bản live trùng commit), nó mới in lệnh gắn tag để chạy thủ công:

~~~powershell
python infra/azure/release_readiness.py --tag v1.0 --deployed-sha <SHA bản live> --allow-issue 87 --allow-issue 89 --allow-issue 91
~~~

## Tài liệu

- [SRS SE347 v1.4](docs/sprint0/PB-08_SRS_SE347_v1.4.docx), [kế hoạch Sprint](docs/sprint0/PB-58_Sprint_Plan_SE347.docx).
- [OpenAPI PB-02](docs/sprint0/PB-02_OpenAPI.json), [rà soát hợp đồng API](docs/sprint0/PB-02_Ra_soat_API_Contract.md).
- [Ma trận truy vết PB-61](docs/sprint0/PB-61_Ma_tran_truy_vet_SE347.docx), [Acceptance Test Cases PB-62](docs/sprint0/PB-62_AT_Test_Cases_SE347.docx).
- [Hướng dẫn chạy local](NO_DOCKER_SETUP.md), [kịch bản smoke test PB-05](docs/sprint0/PB-05_Kich_ban_smoke.md), [checklist Next.js PB-06](docs/sprint0/PB-06_Checklist_Nextjs.md), [ma trận nghiệm thu môi trường](infra/no-docker/ACCEPTANCE_MATRIX.md).
