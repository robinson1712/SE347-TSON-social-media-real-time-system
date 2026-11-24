# Bật VM và sử dụng backend ổn định

## Hành vi sau khi áp dụng

1. GitHub kiểm thử, build Java 17 và đóng gói 19 JAR executable vào release private trên Azure Blob.
2. Khi VM bật, `doan-start` chạy bản đã cài: Kafka → Eureka → Config Server → Auth → User → Gateway, rồi các service nghiệp vụ còn lại. Mỗi service phải qua health-check trước bước tiếp theo. Lỗi service phụ được ghi `BACKEND_DEGRADED`, tiếp tục thử các service phụ khác; Auth/Gateway đã hoạt động vẫn được giữ chạy. `BACKEND_READY` chỉ được ghi khi tất cả thành công.
3. Khởi động thành công được ghi `BACKEND_READY` vào journal của `doan-start`. Sau đó timer mới chạy updater; việc lấy bản mới không chặn boot bản hiện có.
4. Updater tải JAR, kiểm checksum, chuẩn bị cấu hình/database, chuyển bản và rollback nếu có lỗi. VM không gọi Maven để build release mới.
5. Service lỗi được retry sau 60 giây, tối đa 3 lần start trong cửa sổ 15 phút; health-check có ngân sách 300 giây. Các lỗi cần xử lý sẽ xuất hiện rõ trong systemd/journal.

VM `Running` là trạng thái máy, chưa phải trạng thái backend. Cần chờ native startup hoàn tất; thời gian thực tế sẽ được đo trong lần cold boot nghiệm thu. Database/MongoDB phải truy cập được. Chủ VM đã chọn Redis nội bộ khi hostname Redis Aiven cũ không phân giải được DNS: Redis bind `127.0.0.1:6379`, AUTH, AOF và `noeviction`, giới hạn bộ nhớ 512 MB. PostgreSQL/MongoDB giữ nguyên; dữ liệu Redis cũ không được chuyển. Giữ VM deallocated khi không dùng theo yêu cầu tiết kiệm credit.

Mật khẩu Redis native được sinh trên VM và lưu tại `/opt/doan/env/native-redis.env` (0600), không in ra log/commit. Drop-in cho các service nạp file này sau environment của release; unit mới cũng nạp override nếu có. Updater không ghi đè file native. Redis do systemd tự khởi động, service ứng dụng có dependency vào Redis. Chạy lại cấu hình native giữ nguyên mật khẩu; bootstrap từ chối tự nhận một Redis đã cài mà chưa được đánh dấu là instance của dự án.

## Cài một lần trên VM hiện có

Updater đang cài là Python cũ và không tự đổi code khi source repository đổi, nên phải nâng updater và boot policy trước khi phát hành định dạng JAR mới. GitHub chỉ cho chạy thủ công workflow đã có trên `main`, vì vậy thứ tự là: merge khi publisher còn tắt → publish gói bootstrap cho SHA trên `main` → nâng updater trên VM → mới bật publisher backend.

1. **Trước khi merge**: giữ biến repository `AZURE_BACKEND_DEPLOY_ENABLED` khác `true` để `Publish backend release` không chạy khi merge. Bật `STAGING_DEPLOY_ENABLED=true` (workflow bootstrap cần biến này).
2. **Merge PR vào `main`** sau khi được approve. CI/CD chạy trên lượt push vào `main`; publisher backend bị bỏ qua vì cờ đang tắt. Ghi nhận **full commit SHA** của commit merge.
3. **Publish gói bootstrap.** Repository là private nên VM không tải được file từ `raw.githubusercontent.com` (trả `404` khi không xác thực). Sau khi CI/CD của SHA đó xanh, vào Actions → **Publish staging bootstrap bundle** → Run workflow, nhập `FULL_REVIEWED_COMMIT_SHA`. Workflow chạy trong environment `staging` (OIDC) và:
   - từ chối nếu SHA không nằm trên `main` hoặc không có lượt CI/CD push vào `main` cho đúng SHA đó với cả hai job bắt buộc **Test and build native Next.js UI** và **Build and test (19 services plus common library)** đều `success` (`infra/azure/bootstrap_gate.py`, đọc qua GitHub API);
   - checkout đúng SHA, đóng gói tái lập được bảy file (`REVISION` và sáu file bên dưới) thành `bootstrap/<SHA>.tar.gz`, ghi checksum `bootstrap/<SHA>.sha256` vào container private `releases` với `--overwrite false`, checksum ghi sau cùng. Checksum được in ở Summary của lượt chạy;
   - chạy lại được sau lỗi giữa chừng: blob nào đã có thì được tải về đối chiếu checksum với gói vừa đóng, khớp thì giữ nguyên và chỉ ghi phần còn thiếu, lệch thì dừng và không ghi đè.
4. **Nâng updater trên VM.** Chờ lượt updater cũ hoàn tất (`ActiveState=inactive` hoặc `failed`). Từ một bản checkout ở đúng SHA đó, chạy script qua Azure Run Command (đăng nhập `az` là kênh xác thực, không cần token GitHub trên VM):

```bash
revision='FULL_REVIEWED_COMMIT_SHA'
git checkout "$revision"
az vm run-command invoke --resource-group '<RESOURCE_GROUP>' --name '<VM_NAME>' \
  --command-id RunShellScript --scripts @infra/azure/apply-startup-fix.sh \
  --parameters "$revision" --native-redis
```

Script lấy token managed identity của VM qua IMDS (giữ token trong file header 0600, không đưa lên dòng lệnh hay log), tải `bootstrap/<SHA>.tar.gz` và `.sha256` từ storage account/container trong cấu hình VM — cùng kênh updater dùng để tải release, nên identity của VM cần quyền đọc container `releases` như hiện tại. Script từ chối nếu thiếu gói cho SHA đó, checksum sai, danh sách file khác dự kiến hoặc `REVISION` trong gói khác SHA truyền vào.

Script tải đúng sáu file từ cùng commit khi chọn native Redis, dùng lại storage account trong cấu hình VM, cài Redis qua kho Ubuntu, updater và boot script, sửa ordering, áp dụng policy cho các unit hiện có và gỡ đúng override tạm `99-se214-recovery.conf`. Nó giữ chung khóa với boot/deploy và từ chối cài nếu đang boot hoặc deploy; không ngắt updater đang chạy. Nó không đổi VM size, NSG, credential database hoặc resource Azure, và không bật/tắt VM. Lần cài đặt này khởi động lại trình điều phối để khởi động các service còn thiếu. VM đã có native Redis chỉ cần chạy lại bootstrap không có `--native-redis` khi cập nhật boot policy.

5. **Bật publisher backend.** Khi `BACKEND_READY` và thử login bản cũ thành công, đặt `AZURE_BACKEND_DEPLOY_ENABLED=true`, rồi Re-run lượt CI/CD push của SHA đó trên `main` (nếu `main` chưa có commit mới hơn; nếu có, lượt push kế tiếp sẽ phát hành commit mới nhất). Publish backend release chạy qua `release_gate.py`; updater mới nhận release JAR. Không bật lại publisher repo Jandz.
6. Sau khi release mới healthy, được phép cold boot VM một lần để nghiệm thu. Khởi động lại VM là thao tác riêng cần được chủ VM cho phép; script cài đặt không thực hiện.

## Nghiệm thu

Trên VM:

```bash
systemctl show doan-start doan-auto-update doan-api-gateway doan-auth-service \
  -p Id -p ActiveState -p SubState -p Result --no-pager
journalctl -u doan-start -n 15 --no-pager -o cat
journalctl -u doan-auto-update -n 15 --no-pager -o cat
```

- Boot phải có `BACKEND_READY`; Gateway/Auth `active/running`.
- Cấu hình mới không có `Wants=doan-auto-update.service`/`After=doan-auto-update.service` trên boot. Updater có `After=doan-start.service`.
- Trong boot không có Maven/javac. Với `latest.json` không truy cập được, bản cài sẵn vẫn phải boot; lỗi kiểm tra update được ghi riêng.
- Kiểm tra qua Worker: gửi login thiếu thông tin phải nhận lỗi ứng dụng dự kiến thay vì 502; tài khoản thật phải đăng nhập được. Kiểm tra thêm feed và chat với người dùng thật.
- Sau cold boot, xác nhận cùng các điều kiện trên và ghi thời gian từ VM Running tới backend ready. Local test không thay thế bước này.

## Khôi phục

Binary updater giữ cơ chế rollback unit/Caddy khi promotion thất bại. Nếu một service bị rate-limit, đọc lỗi gốc trước; sau khi sửa dependency/config dùng `systemctl reset-failed doan-<service>` và khởi động lại `doan-start`. Source-only release sẽ bị updater mới từ chối trước khi dừng backend đang chạy; phát hành commit mới có JAR thay vì xóa trạng thái failed revision để ép compile.

Kiểm tra cục bộ được chạy trong suite `infra/azure/tests`: binary packaging, rollback, core-first/degraded boot, legacy installer, bootstrap ghim revision qua gói private (checksum, danh sách file, REVISION) và native Redis idempotence/secret handling. Build và kiểm định dạng đóng gói đủ 19 JAR, application bytecode Java 17; Bash syntax và PowerShell parser được kiểm tra riêng. Các kiểm tra cục bộ không xác nhận trạng thái production. Chỉ xác nhận vận hành thật sau khi có kết quả nghiệm thu từ VM và Worker.
