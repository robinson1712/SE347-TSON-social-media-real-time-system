# PB-18 — Lưu trữ media, CI và triển khai staging

Tài liệu đối chiếu tiêu chí chấp nhận của PB-18 với mã nguồn, kiểm thử và cấu hình hiện có trong repository. Phần cần thao tác trên hạ tầng thật (bucket, GitHub environment, VM) được ghi rõ ở mục cuối.

## 1. Lưu trữ media qua kho đối tượng tương thích S3 (AC1)

- `media-service` ghi file qua `ObjectStorageClient`, có hai cài đặt: `S3ObjectStorageClient` (AWS SDK, dùng cho S3/Supabase/R2…) và `MinioObjectStorageClient` (MinIO khi chạy local).
- Upload kiểm tra Content-Type theo whitelist, giới hạn 50 MB (ảnh đại diện/ảnh bìa 10 MB). Với ảnh của bài viết, nội dung file còn được phân tích theo đúng định dạng khai báo (JPEG/PNG/GIF/WebP); file giả mạo định dạng bị từ chối `400`.
- Media của bài viết (`purpose=POST`) chỉ được lưu ở bucket private (`STORAGE_PRIVATE_BUCKET` / `CLOUD_STORAGE_PRIVATE_BUCKET`). Thiếu cấu hình thì upload trả `503`, không bao giờ rơi về bucket public.
- API trả `{id, url}` với `url = /api/media/{id}/content/media.<đuôi>`. URL này ổn định nên sau khi tải lại trang vẫn đọc được, nhưng mỗi lần đọc đều kiểm quyền lại.

## 2. Chặn truy cập media trái quyền (AC2)

- `GET /api/media/{id}/content/...` yêu cầu JWT qua Gateway. Chủ sở hữu được xem trước khi đăng; người khác chỉ đọc được khi có ít nhất một bài **của đúng chủ sở hữu** chứa media đó và người xem được phép xem bài theo quyền hiện tại (`PostService.canReadMedia`). Bài PUBLIC giả do người khác tạo kèm URL đó không cấp quyền.
- Người lạ, gọi ẩn danh hoặc sửa ID đều nhận `404` như media không tồn tại; không phân biệt "không có" và "không có quyền". Nếu `post-service` không xác minh được quyền, `media-service` từ chối (fail closed).
- Đổi quyền bài (ví dụ FRIENDS → PRIVATE) có hiệu lực ngay với cùng URL.
- Response bytes có `Cache-Control: private, no-store, max-age=0`, `Vary: Authorization`, `X-Content-Type-Options: nosniff`. Frontend tải bằng `fetch` có header Bearer, hiển thị qua Blob URL trong RAM, thu hồi Blob khi đóng preview, đăng xuất hoặc đổi tài khoản; token không bao giờ nằm trong URL.

### Không lộ danh tính qua URL, tên file, metadata

Áp dụng cho mọi media của bài viết, gồm cả đánh giá chỉ chia sẻ với bạn bè:

| Kênh | Xử lý |
|---|---|
| URL | `/api/media/{uuid}/content/media.<đuôi>`; không chứa userId, tên tệp gốc hay endpoint của kho lưu trữ |
| Object key | `POST/{uuid}`; không chứa userId hay tên tệp gốc |
| API metadata | `GET /api/media/{id}` trả `ownerId = null` cho người xem không phải chủ sở hữu (kể cả người có quyền đọc ảnh). Quyền đọc ảnh không đổi; chủ sở hữu và lời gọi nội bộ giữa service (không có người xem) vẫn nhận `ownerId` để kiểm tra quyền sở hữu |
| Metadata trong ảnh | `ImageMetadataStripper` gỡ EXIF (GPS, tên máy, Artist…), XMP, IPTC, comment, text chunk PNG, `tIME`, chunk EXIF/XMP của WebP, comment/XMP của GIF trước khi lưu. JPEG được lọc đến hết ảnh: với JPEG progressive/nhiều scan, các segment APPn/COM nằm giữa các scan cũng bị gỡ, dữ liệu nối sau `EOI` bị bỏ. JPEG chỉ giữ giá trị hướng xoay để ảnh không bị lật. Dữ liệu điểm ảnh được giữ nguyên byte, không nén lại |
| Cache | `private, no-store`, `Vary: Authorization`; Blob URL chỉ tồn tại trong phiên đang mở |

Giới hạn còn lại: metadata bên trong file video (MP4/WebM/MOV) chưa được gỡ. Media cũ tải lên trước thay đổi này vẫn giữ URL và object key cũ.

## 3. Pipeline CI và chặn triển khai khi kiểm thử lỗi (AC3, AC5)

Workflow `.github/workflows/ci-cd.yml` chạy trên mọi PR và push vào `main`:

1. **Test and build native Next.js UI** — `npm ci`, lint, unit test, typecheck, `next build`, kiểm thử trình duyệt trên fixture HTTP/STOMP.
2. **Build and test (services plus common library)** — `mvn -B clean install` trên Java 17 với PostgreSQL native; xác nhận test migration Post chạy thật (không skip); test hạ tầng `infra/azure/tests`.

Mỗi job hiển thị trạng thái đạt/trượt riêng trong tab Actions, kèm artifact `surefire-reports` và `nextjs-fixture-results`.

Workflow `.github/workflows/backend-release.yml` (publish staging) chỉ chạy qua `workflow_run` khi:

- CI/CD của lượt **push vào main** kết thúc `success`, đúng repository; nếu bất kỳ bước lint/test/build nào trượt thì publisher không chạy;
- `infra/azure/release_gate.py` xác nhận lại qua GitHub API: run đúng workflow/nhánh/SHA, SHA là commit mới nhất của main, gắn với PR đã merge và có approval của người khác tác giả trên đúng head SHA; `CHANGES_REQUESTED` còn hiệu lực sẽ chặn;
- cả hai biến repository `AZURE_BACKEND_DEPLOY_ENABLED=true` và `STAGING_DEPLOY_ENABLED=true` đã bật.

Gói backend được build từ đúng SHA đã kiểm tra, upload `packages/<SHA>.tar.gz` với `--overwrite false`; artifact `backend-release-evidence-<SHA>` lưu SHA, PR, CI run, reviewer. Log chỉ in metadata đã lọc, không in secret.

## 4. Khởi động staging từ cấu hình an toàn (AC4)

- Cấu hình runtime đến từ GitHub **environment secret** `BACKEND_ENV_PS1` của environment `staging` và Azure OIDC; repository không chứa khóa dịch vụ. Package chứa cấu hình chỉ nằm trong Blob private.
- Sau khi publish, receipt ở trạng thái `PENDING_VM_VERIFICATION`. `infra/azure/release_evidence.py` chỉ ghi `PASS` khi `active_revision` trên VM khớp SHA và health của **tất cả** service là `UP`.
- Rollback: deploy agent giữ `previous_revision` và tự phục hồi khi promote lỗi; rollback thủ công bằng cách trỏ `latest.json` về package cũ (không ghi đè package), rồi thu lại state/health và lưu receipt riêng. Migration DB không tự đảo ngược.
- Repository là private nên VM không tải script trực tiếp từ GitHub. Workflow `.github/workflows/staging-bootstrap.yml` (chạy tay, environment `staging`, OIDC) đóng gói các file khởi động tại một SHA thành `bootstrap/<SHA>.tar.gz` kèm checksum trong container private `releases`. Trước khi đăng nhập Azure, `infra/azure/bootstrap_gate.py` xác nhận qua GitHub API rằng SHA nằm trên `main` và có lượt CI/CD push vào `main` cho đúng SHA đó với hai job build/test bắt buộc đều `success`. Lượt chạy lại sau lỗi upload đối chiếu checksum của blob đã có và chỉ ghi phần còn thiếu nếu khớp; lệch thì dừng, không ghi đè. `infra/azure/apply-startup-fix.sh` chạy qua Azure Run Command, tải gói bằng managed identity của VM và kiểm checksum, danh sách file, `REVISION` trước khi cài.
- Thứ tự triển khai lần đầu (chi tiết ở `infra/azure/RELIABLE_STARTUP_VI.md`): giữ `AZURE_BACKEND_DEPLOY_ENABLED` tắt → merge PR (workflow bootstrap có mặt trên `main`, publisher backend không chạy) → chạy workflow bootstrap cho SHA merge sau khi CI/CD xanh → nâng updater trên VM → bật `AZURE_BACKEND_DEPLOY_ENABLED=true` và chạy lại CI/CD của SHA đó để phát hành backend.
- Frontend production (Cloudflare Workers) chỉ deploy khi bật biến `CLOUDFLARE_DEPLOY_ENABLED=true`.

## 5. Đối chiếu tiêu chí chấp nhận

| AC | Bằng chứng tự động | Còn cần trên hạ tầng thật |
|---|---|---|
| AC1 | `MediaServiceTest`, `PrivateMediaTest`, `S3PrivateWireTest`, `S3ObjectStorageClientTest`, `PrivateBucketInitializerTest`; browser `test_connected_private_media` | Tạo bucket private và đặt biến `STORAGE_PRIVATE_BUCKET` |
| AC2 | `PrivateMediaTest` (người lạ/ẩn danh/đổi quyền/fail closed/tên trung tính/gỡ metadata), `ImageMetadataStripperTest`, `PostServiceTest`, `PostMigrationPostgresTest`, `JwtAuthenticationFilterTest`; unit `api.test.mjs`, `shared-post.test.mjs` | Chuyển media bài viết cũ sang bucket private nếu có dữ liệu thật |
| AC3 | Job CI tách bước; `test_release_gate.py`, `test_release_package_check.py` | Cấu hình environment `staging`, OIDC, secret |
| AC4 | `test_release_evidence.py`, `test_release_environment.py`, `test_reliable_startup.py` (gói bootstrap private: managed identity, checksum, danh sách file, revision), `test_bootstrap_gate.py` (SHA trên `main` qua CI/CD bắt buộc, chạy lại sau upload dở dang), `test_auto_deploy.py` | Theo thứ tự: merge khi publisher tắt, chạy workflow bootstrap cho SHA merge, chạy script trên VM, rồi mới bật `AZURE_BACKEND_DEPLOY_ENABLED`, thu state/health VM và lưu receipt `PASS`; xác nhận ảnh vẫn đọc được sau khi tải lại trang |
| AC5 | Publisher chỉ nhận `workflow_run` thành công; `test_release_gate.py` chặn CI lỗi, sai nhánh, sai SHA, push trực tiếp, thiếu approval | Chạy thử một nhánh cố ý làm test lỗi và chụp lại Actions |

## 6. Chạy kiểm thử local

```sh
mvn -B clean verify                              # backend, Java 17
python -m unittest discover -s infra/azure/tests # cần pwsh cho test_release_environment
cd frontend-web
npm run lint && npm run test:unit && npm run typecheck && npm run build
python tests/run_connected.py                    # cần Chrome, CHROME_PATH
```
