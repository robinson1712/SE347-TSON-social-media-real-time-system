# PB-41 — Sửa lỗi giao diện và trải nghiệm

Refs #84. Bản mã kiểm tra: `24324fdbcc689b2438202249af417473df86d388`; nền `9826c5cb1b5c12a39e22e6c49698b0fdbe761bc4`. Ngày kiểm tra: 29/11/2026 (+07:00). Chỉ thay đổi `frontend-web` và biên bản này; không đổi hợp đồng API hoặc nghiệp vụ backend.

## 1. Lỗi và thay đổi

| AC | Trước sửa / cách đối chiếu | Kết quả sau sửa |
|---|---|---|
| AC1 | Bằng chứng live trước sửa ở [PB-37 §4.2 UI2-5 và §6.3](PB-37-kiem-thu-fanpage-va-nhan-tin.md): người bị Block tải lại `/messages/{id}`, API hồ sơ trả 403, UI rơi vào “Conversation not found” dù còn hội thoại cũ. Đây là kết quả đã ghi trên `691270b`, không phải ca mới chạy lại trên nền. | Giữ lịch sử được backend cấp ở chế độ chỉ đọc, dùng nhãn ẩn danh khi không có hồ sơ được phép, khóa composer và hiển thị lý do Block. |
| AC2 | SHARE/REVIEW gặp 400/403/409; kiểm tra nội dung, điểm, Place, lỗi trường và thử gửi lại sau chỉnh sửa. | Ánh xạ thông báo theo response/fieldErrors, giữ nháp hợp lệ, không báo thành công khi backend từ chối; khóa Place không nhận bài mới. |
| AC3 | Đối chiếu DTO `accessMode`, `permissions`, trạng thái bài/Place qua adapter, Place, Post, Feed và Profile. | Khóa thao tác trái quyền; REVIEW ẩn danh không hiện tác giả/liên kết tác giả hoặc người tương tác. URL trực tiếp vẫn do backend kiểm tra. |
| AC4 | Kiểm tra màn hình 1280×800 và 390×844 với chuỗi dài, danh sách và điều hướng; tải lại dữ liệu. | Điều chỉnh wrap/overflow, trạng thái loading/empty/error và loại ID trùng trong feed/comment/review/notification. |
| AC5 | Các kiểm tra dưới đây chạy với mã `24324fd`. | Lint/typecheck/unit/build đạt; browser fixture và kiểm tra trực tiếp backend thật được phân biệt rõ. |

Bằng chứng trước sửa ở AC1 là kết quả live đã lưu trong repo. Những mô tả khác là đối chiếu mã nền và các kịch bản hồi quy; không gán số đo hoặc kết quả thực thi trước sửa khi không có log tương ứng.

## 2. Kiểm tra tự động và browser fixture

| Kiểm tra | Kết quả | Minh chứng cục bộ trên D |
|---|---|---|
| `npm run lint` | PASS, exit 0 | `D:\SE347-Swarm\pb-41-review\lint.log` |
| `npm run typecheck` | PASS, exit 0 | `D:\SE347-Swarm\pb-41-review\typecheck.log` |
| `npm run test:unit` | 122/122 PASS, 0 fail/skip | `D:\SE347-Swarm\pb-41-review\unit.log` |
| `npm run build` | PASS; bản live cũng build production thành công | `fixture-final-build-retry.log`, `live\verification-final.log` trong thư mục trên |
| Browser fixture | 14 nhóm có kết quả PASS qua hai lượt, không phải một lượt 14/14 | `fixture-first.json`, `fixture-retry.json` |

Lượt fixture đầu đạt 10/14. Các lỗi còn lại thuộc cấu hình Maps thử và Chrome profile bị Windows giữ tệp khi cleanup. Chạy lại 5 nhóm liên quan với Maps key/map ID chỉ dùng cho fixture và wrapper cleanup; cả 5/5 đạt, trong đó có nhóm PB-41. Không đổi mã sản phẩm giữa hai lượt. Fixture `live_java=false` không chứng minh dịch vụ Maps thật hoặc backend tích hợp.

Kịch bản lưu trong `frontend-web/tests/test_connected_ui_experience.py` và `ui-experience.test.mjs`: giữ nháp với 400/403/409, field errors và gửi lại; trạng thái đóng cửa/tạm đóng, REVIEW ẩn danh, Block/F5, responsive và chống trùng. Dùng runner sẵn có `tests/run_connected.py`.

## 3. Kiểm tra trực tiếp backend thật — 4/4 PASS

Phiên kết thúc lúc **23:14:33 +07:00, 29/11/2026**, Chrome headless, Next.js 16.4.3 production. Gateway 18680, Auth 18681, User 18682, Post 18684, Chat 18692; PostgreSQL 16.2 cổng 55444, MongoDB 7.0.14 cổng 27144, Kafka 3.7.0 cổng 19114, Next cổng 3432.

Năm dịch vụ mục tiêu và DB/broker chạy thật. Redis presence/rate-limit và các dịch vụ phụ ngoài mục tiêu dùng stub cục bộ; không coi đây là kiểm tra toàn hệ thống hay staging. Tài khoản được đăng ký qua Auth và đồng bộ User bằng Kafka, quan hệ bạn bè qua API; Place được seed và chuyển trạng thái trong DB thử trên D. JAR backend tái sử dụng từ lượt trước sau khi đối chiếu các module backend không khác nền mã đang kiểm tra.

| Ca | Actor / thao tác | Expected | Actual |
|---|---|---|---|
| LIVE-1 | Alice chọn Place đóng vĩnh viễn; sau đó gửi REVIEW thứ hai vào Place hoạt động trong cooldown | Chặn Place đóng; response 409 không mất nháp, chỉnh sửa/gửi lại được khi hợp lệ | PASS: có thông báo đóng cửa; `409 REVIEW_COOLDOWN`, giữ text/điểm 4/Place, hiển thị lý do và mở lại nút gửi; chuyển sang SHARE giữ nguyên nháp và đăng thành công. |
| LIVE-2 | Alice xem Place và Post đã đóng vĩnh viễn, desktop/mobile | Chỉ đọc dữ liệu cũ; khóa reaction/comment | PASS: card `canReact=false/canComment=false`; Post reaction disabled, không có input comment. |
| LIVE-3 | Charlie không phải bạn Bob xem REVIEW FRIENDS tại Place, F5 rồi mở URL bài trực tiếp | Card ẩn danh, khóa tương tác; không nhân đôi; backend từ chối URL trực tiếp | PASS: tác giả “Người dùng ẩn danh”, không có tên/link Bob trong card; 2 card/2 nội dung riêng sau F5; API trực tiếp `404 RESOURCE_NOT_FOUND`. |
| LIVE-4 | Alice/Bob gửi tin thật; Bob Block Alice; Alice F5 hai lần và mở hồ sơ Bob | API chặn quyền; giữ lịch sử chỉ đọc được phép, khóa gửi, không lộ hồ sơ | PASS: User/Chat trả 403, Chat `BLOCKED`; lịch sử có đúng 1 tin sau F5, nhãn “Người dùng không khả dụng”, input/submit disabled; hồ sơ hiển thị trạng thái bị chặn. |

LIVE-3 kiểm tra danh tính trong card REVIEW ẩn danh. Các liên kết hồ sơ ở khối gợi ý công khai riêng biệt không phải thông tin tác giả do card này cấp. JSON ghi rõ `outsideMatches` để tránh kết luận nhầm từ truy vấn toàn trang.

Có 9 số đo viewport cho Place/Post/Chat/tìm Place; tất cả `scrollWidth <= innerWidth` (390 hoặc 1280). Không suy rộng sang mọi trang/kích thước khác.

Log/report: `D:\SE347-Swarm\pb-41-review\live\live_report.json`, `verification-final.log`, `logs\`. Script cục bộ: `live\focused.py`; dữ liệu riêng cho từng lượt theo timestamp. Lượt chẩn đoán trước có lỗi selector quá rộng và biến của script; kết quả 4/4 ở đây lấy từ lượt cuối hoàn tất exit 0. Các dịch vụ do script tạo đã được dừng.

## 4. Phạm vi kết luận

Các lỗi giao diện nêu trên đã có kiểm tra hồi quy và 4 ca trên backend thật. Bộ test không thay cho toàn bộ AT-01–AT-50/TC-N01–TC-N07 của PB-39, không chứng nhận Maps/upload/staging thật hoặc các bản sửa ở PR khác. Giữ issue #84 để review chéo theo AC; reviewer: @lildiem1105.


## 5. Phản hồi review và tích hợp main

Mã đã kiểm tra: `3545313124ece01879a1c3b457b9b9aba448ef9d`, tích hợp main `2645fc79b4d9f64f5c3690f5ab41c9a9a6b394bb` vào nhánh PR #129 bằng merge commit, không viết lại lịch sử nhánh. Build ID: `-k00HFv4Ijumq0F7TVdIS`. Kết quả ở các mục trước thuộc phiên bản cũ và được giữ nguyên.

- Đã tái hiện conflict thực tế ở `place-search.tsx`. Bản giải quyết giữ đầy đủ danh mục, điểm, tiện ích, ưu điểm và bộ lọc khu vực/giá từ/giá đến của PB-67; áp `min-w-0`, `max-w-full` và wrap cho label mới, giữ class select giới hạn chiều rộng.
- Góp ý chat được kiểm chứng bằng test đỏ trước sửa: hội thoại có sẵn nhưng thiếu profile cache bị trả `blocked-anonymous` dù không có quan hệ Block. Sau sửa, trường hợp đó trả contact với nhãn “Cuộc trò chuyện”; `anonymousBlocked=false`, trạng thái access vẫn giữ nguyên giá trị đầu vào. Các ca Block giữ nhãn ẩn danh và khóa gửi như trước.
- Fixture thêm hai catalog HTTP hiện hữu `/api/places/areas` và `/api/places/amenities`, gồm tên khu vực dài để kiểm responsive. Đây là dữ liệu test, không sửa route hay nghiệp vụ của backend.

| Kiểm tra sau tích hợp | Kết quả |
|---|---|
| `npm run lint` | PASS, exit 0 |
| `npm run typecheck` | PASS, exit 0 |
| `npm run test:unit` | 141/141 PASS, 0 fail/skip |
| `npm run build` | PASS, exit 0; lần đầu Next CLI dừng để hiện advisory, chạy lại cùng lệnh thành công, không đổi dependency |
| Browser fixture | 3/3 nhóm PASS: `test_connected_ui_experience`, `test_connected_places`, `test_connected_chat_requests` |

Browser kiểm tra desktop 1280×800 và mobile 390×844: các select khu vực/giá và label có kích thước dương, nằm trong viewport; catalog khu vực với tên dài tải được, không có lỗi catalog, trang không tràn ngang. Nhóm PB-41 tiếp tục kiểm giữ nháp 400/403/409, Block/F5 và trạng thái chỉ đọc; nhóm Place và chat request dùng fixture theo runner hiện có.

Lượt này dùng Next production tại 3437 với HTTP/STOMP fixture tại 3497, `live_java=false`; không thay thế bằng chứng backend thật 4/4 trên `24324fd` đã ghi ở §3. Minh chứng giữ ở `D:/SE347-Swarm/pb-41-review/review-20261202/`: lint/typecheck/unit/build log, `chat-red.log`, `chat-green.log`, `browser.log` và `browser-results.json`. Chỉ các nhóm cần xác minh phản hồi review được chạy lại.

Refs #84


### 5.1. Đồng bộ thao tác chat trong bộ browser đầy đủ

CI đầu trên head 4b4a0aa (run 46700315582) đạt backend nhưng browser có 12/14 nhóm đạt; test_connected_screens và test_connected_chat dừng ở bước gửi tin. Hai nhóm chạy lại có trace trên Windows đều đạt, nên không gán lỗi CI cho server mất tin.

Phép thử thao tác nhanh có kiểm soát đã xác nhận: native setter nhập text rồi requestSubmit ngay trong cùng tác vụ khi input/Send còn disabled khiến không có tin gửi; sau khi UI mở nút và bấm Send thì đúng một tin được lưu. JSON giữ buttonDisabled=true, inputDisabled=true, messagesBeforeButtonClick=0 và messagesAfterButtonClick=1. Đây là vấn đề đồng bộ thao tác của driver với trạng thái UI.

Đổi 7 lệnh gửi chat ở ba nhóm screens/chat/chat_requests sang helper click có sẵn trên nút Send đang enabled. Các assertion STOMP echo, từ chối, giữ nháp, reconnect và chống trùng cùng thời hạn kiểm tra được giữ nguyên; không đổi sản phẩm hoặc mở khóa Send để làm test đạt.

Sau chỉnh driver, **14/14 nhóm browser PASS trong một lượt**, exit 0, cùng mã sản phẩm 3545313; Next build ID uE_DGC5CBT9aitiPLUZqQ, fixture 3497/Next 3437 trên D. Minh chứng: browser-full.log, browser-full-results.json, chat-diagnostic.log, fast-submit-probe.log/JSON và script probe_fast_submit.py tại thư mục review-20261202 nêu trên. Đây vẫn là browser fixture, live_java=false.


### 5.2. Subscription của đúng phiên trình duyệt

Run CI 46704567511 xác nhận hai nhóm screens/chat đã đạt; browser còn 13/14 do chat_requests chưa nhận request live. Điều kiện cũ chỉ đếm SUBSCRIBE sau login, nhưng sau đó cả hai actor đều dùng Page.navigate tải tài liệu mới; dấu vết subscription cũ không chứng minh socket của tài liệu hiện tại đã sẵn sàng.

Nhóm chat_requests nay lưu số subscription từng actor ở mốc login và chờ số SUBSCRIBE queue chat-requests của cả hai tăng sau hai lần điều hướng, trước khi gửi request đầu tiên. Không tăng timeout, không thêm retry hoặc bỏ assertion nhận live. Kiểm tra riêng nhóm này đạt 1/1 trên cùng build fixture; log chat-request-readiness.log ghi fresh subscriptions rồi inbox live, Reject/Accept, trao đổi tin và Block đều đạt. Kết quả JSON giữ ở chat-request-readiness-results.json trên D. Mã sản phẩm không đổi trong bước sửa driver này.
