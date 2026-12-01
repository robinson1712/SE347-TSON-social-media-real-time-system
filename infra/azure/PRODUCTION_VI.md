# Triển khai production lên Azure — PB-42

Tài liệu này mô tả cách đưa một commit đã kiểm thử lên VM production `doan1-backend`, kiểm tra sau triển khai, diễn tập rollback và ghi bằng chứng. Hạ tầng VM, updater và luồng phát hành backend được mô tả ở [DEPLOYMENT.md](DEPLOYMENT.md) và [AUTO_DEPLOY_VI.md](AUTO_DEPLOY_VI.md).

> **Trạng thái ngày 29/11/2026:** VM đang ở trạng thái deallocated; backend origin không phản hồi. Repository chưa cấu hình biến `AZURE_*` và secret cho luồng phát hành. Chưa có lần triển khai production nào cho Sprint 3, nên bảng bằng chứng ở mục 6 còn trống. Không ghi `PASS` cho tới khi chạy thật.

## 1. Chuẩn bị một lần

1. Tạo GitHub Environment `production`, chỉ cho phép `main`, bật required reviewer.
2. Thêm biến repository: `AZURE_BACKEND_DEPLOY_ENABLED=true`, `STAGING_DEPLOY_ENABLED=true`, `CLOUDFLARE_DEPLOY_ENABLED=true` (frontend), `CLOUDFLARE_ACCOUNT_ID`, `AZURE_BACKEND_HOST` (hostname, bỏ `https://`), `AZURE_PAGES_ORIGIN`, `AZURE_BACKEND_CLIENT_ID`, `AZURE_TENANT_ID`, `AZURE_SUBSCRIPTION_ID`, `AZURE_RELEASE_STORAGE_ACCOUNT`.
3. Thêm secret `BACKEND_ENV_PS1` theo mẫu [env.example.ps1](../no-docker/env.example.ps1). Ở environment `production`, thêm `SMOKE_EMAIL`, `SMOKE_PASSWORD` của tài khoản demo riêng, không phải tài khoản quản trị.
4. Không dán secret vào issue, PR, log Actions hoặc chat. Trước mỗi lần triển khai, chạy:

```bash
python infra/azure/production_exposure_check.py --repo . --output exposure-repo.json
```

Kết quả `FAIL` chỉ ghi `file:dòng` và loại bí mật. Thu hồi khóa bị lộ trước, sau đó mới xóa khỏi mã nguồn.

## 2. Triển khai đúng bản build (AC1)

1. Chọn SHA trên `main` có workflow `CI/CD` sự kiện `push` thành công. Không triển khai build local.
2. Sao lưu PostgreSQL production trước khi đưa lên bản có migration mới. Ghi tên bản sao lưu vào bảng ở mục 6.
3. Bật VM theo [VM_CONTROL_VI.md](VM_CONTROL_VI.md).
4. Workflow `Publish backend release` chạy sau `CI/CD` thành công. `release_gate.py` kiểm tra SHA đó đúng là HEAD của `main`, CI xanh và PR đã được duyệt. Workflow tải `packages/<sha>.tar.gz` lên container `releases`, sau đó cập nhật `latest.json`.
5. Updater trên VM nhận con trỏ trong tối đa 2 phút. Đọc kết quả qua kênh quản trị riêng:

```bash
sudo cat /var/lib/doan-deploy/state.json   # revision, active_revision, previous_revision, status
sudo journalctl -u doan-auto-update -n 30 --no-pager
```

6. Ghi biên nhận. Script chỉ trả `PASS` khi `state.json` cho thấy đúng SHA đang chạy với trạng thái `healthy` và health tổng hợp là `UP`:

```bash
python infra/azure/release_evidence.py --gate release-gate.json \
  --deployment-url "https://$AZURE_BACKEND_HOST" --run-url "<link run Publish backend release>" \
  --status state.json --health health.json --output release-evidence.json
```

Frontend: job `Deploy Next.js production to Cloudflare Workers` trong `CI/CD` build Next.js với `AZURE_BACKEND_HOST` cho API và WebSocket của cùng SHA. Ghi URL Worker và SHA của run đó. Nếu SHA của UI khác backend, ghi rõ ở mục 6.

## 3. Kiểm tra sau triển khai (AC2, AC3, AC5)

Chạy `Actions → Production verification → Run workflow` với `expected_sha` vừa triển khai. Lần đầu để `write_smoke=false`, sau đó chạy lại với `true`. Workflow lưu `exposure.json` và `smoke.json` làm artifact.

Chạy tương đương từ máy quản trị:

```bash
python infra/azure/production_exposure_check.py --origin "https://$AZURE_BACKEND_HOST" \
  --allowed-origin "$AZURE_PAGES_ORIGIN" --output exposure-origin.json
SMOKE_EMAIL=... SMOKE_PASSWORD=... python infra/azure/production_smoke.py "https://$AZURE_BACKEND_HOST" \
  --expected-sha <sha> --write --output smoke.json
```

| Kiểm tra | Script | Đạt khi |
| --- | --- | --- |
| Gateway → post-service → DB | `production_smoke.py` | `GET /api/places` trả 200 và có trang dữ liệu |
| Route đăng nhập | `production_smoke.py` | Body rỗng bị từ chối 400 |
| Mở Place | `production_smoke.py` | `GET /api/places/{id}` trả đúng Place |
| Đăng nhập, phiên | `production_smoke.py --write` | Có access token, `GET /api/auth/me` 200 |
| Tải ảnh (media/storage) | `production_smoke.py --write` | `POST /api/media/upload` 200 |
| Tạo SHARE (Kafka/outbox) | `production_smoke.py --write` | `POST /api/posts` 201 |
| Dữ liệu sau reload | `production_smoke.py --write` | Đọc lại bài và ảnh bằng request mới, ảnh có `no-store` |
| Route nội bộ, actuator, docs, `.env`, `.git` | `production_exposure_check.py` | Trả 401/403/404 |
| TLS | `production_exposure_check.py` | HTTP chuyển hướng sang HTTPS |
| CORS | `production_exposure_check.py` | Origin lạ không được echo, origin frontend được phép |
| Chat STOMP, Google Maps | Thử tay trên trình duyệt | Smoke luôn ghi `NOT_TESTED`; chỉ ghi đạt khi đã thử thật |

Smoke không ghi mật khẩu hay token vào kết quả. Bài SHARE thử có nội dung bắt đầu bằng `[PB-42 smoke]` để dễ nhận diện khi dọn dữ liệu demo.

## 4. Rollback (AC4)

**Tự động:** nếu health nội bộ lỗi khi chuyển bản, updater khôi phục unit, cấu hình Caddy và JAR trước đó. Updater ghi `status=failed` cùng `failed_revision` và không thử lại SHA đó.

**Chủ động** khi smoke sau triển khai thất bại:

1. Lấy `previous_revision` trong `state.json`. Tải `latest.json` của SHA đó từ artifact `backend-release-evidence-<sha>` (giữ 30 ngày).
2. Kiểm tra blob `packages/<sha-cũ>.tar.gz` vẫn còn trong container `releases`. Ghi đè `latest.json` bằng con trỏ của bản cũ:

```bash
az storage blob upload --account-name "$AZURE_RELEASE_STORAGE_ACCOUNT" --container-name releases \
  --name latest.json --file latest-<sha-cũ>.json --auth-mode login --overwrite true -o none
```

3. Đợi updater báo `DEPLOY_SUCCESS <sha-cũ>`. Chạy lại toàn bộ mục 3 với `expected_sha=<sha-cũ>`.

**Điều kiện không được rollback:**

- Rollback chỉ đổi bản ứng dụng. Không xóa bảng, không chạy `flyway clean`, không đảo migration bằng tay.
- Nếu bản mới đã áp dụng migration mà bản cũ không đọc được (đổi tên/xóa cột, đổi kiểu, thêm `NOT NULL` không có default), **không** quay về bản cũ. Sửa tiến bằng bản `v1.0.x`. Chỉ khôi phục từ bản sao lưu ở mục 2, bước 2 khi chấp nhận mất dữ liệu phát sinh sau lúc sao lưu, và phải ghi rõ quyết định đó.
- Migration chỉ thêm (bảng/cột nullable/index) thì bản cũ vẫn chạy được, nên rollback ứng dụng là an toàn.

**Diễn tập:** dùng một commit thử trên nhánh riêng với test cố ý lỗi. CI đỏ thì `release_gate.py` chặn, `latest.json` giữ nguyên. Sau đó diễn tập rollback chủ động ở trên với hai SHA đều tốt. Ghi cả hai kết quả vào mục 6.

## 5. Dừng sau demo

Deallocate VM theo [VM_CONTROL_VI.md](VM_CONTROL_VI.md) để tiết kiệm credit. Khi VM tắt, frontend vẫn mở được nhưng mọi tính năng cần backend đều ngừng.

## 6. Bằng chứng triển khai

Điền sau khi chạy thật. Thiếu ô nào thì giữ trống, không suy đoán.

| Hạng mục | Giá trị |
| --- | --- |
| SHA backend đang chạy | |
| SHA / URL frontend | |
| Endpoint backend | |
| Thời điểm triển khai (UTC) | |
| Run `Publish backend release` | |
| Bản sao lưu PostgreSQL | |
| `release-evidence.json` | |
| `exposure.json` (route/TLS/CORS) | |
| `smoke.json` read-only / write | |
| Chat STOMP thử tay | |
| Maps thử tay | |
| Diễn tập CI đỏ bị chặn | |
| Diễn tập rollback chủ động | |
