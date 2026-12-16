# Kiểm tra UI đã nối backend

## Bộ hiện hành

1. `npm test` / `npm run test:unit`: Node24 `node:test`, HTTP fixture thực và WebSocket/STOMP; không cần test framework mới.
2. `npm run lint`, `npm run typecheck`, `npm run build`: ESLint, TypeScript và production Next Webpack.
3. `npm run test:connected`: Chrome headless với HTTP/STOMP fixture có trạng thái, ba module posts/screens/chat; hai profile cho chat, không seed session hoặc React internals.

Build riêng cho browser fixture trước khi chạy:

```powershell
$env:GATEWAY_UPSTREAM='http://127.0.0.1:3399'
$env:NEXT_PUBLIC_API_BASE_URL=''
$env:NEXT_PUBLIC_WS_BASE_URL=''
npm run build
npm run test:connected
```

Cần Chrome và Python `websockets`; có thể chỉ định `CHROME_PATH`. Cổng3300/3399 phải rảnh. Windows sandbox chặn loopback thì cần chạy bộ kiểm tra ngoài sandbox; không sửa client để bỏ kiểm tra mạng. Runner chỉ dừng process do nó tạo.

Chạy một nhóm: `python tests/run_connected.py test_connected_posts`, `test_connected_screens`, `test_connected_chat` hoặc `test_connected_chat_requests` (hộp yêu cầu tin nhắn PB-35). Kết quả tổng hợp ở `connected_results.json`; khi lỗi, snapshot fixture và screenshot chỉ phục vụ chẩn đoán, không phải dữ liệu Java live. Snapshot lỗi bị Git ignore.

Sau fixture, build lại cho gateway thật (máy đã kiểm tra dùng18080) trước khi dùng production. CI dùng3399 để kiểm tra, không phát hành artifact đó.

## Mức xác minh

Fixture kiểm tra browser request/response, persisted mutations, errors/retry, file upload, STOMP echo/dedup/read/reconnect. Nó không thay thế database, storage hoặc Java service thật.

Unit sau review còn có `provider-sync.test.mjs`: chạy callback provider thật sau transpile trong bộ nhớ với hooks/API/socket được kiểm soát, xác nhận race REST/MESSAGE, reconnect tải bù, ID cũ không xác nhận SEND mới, metadata tệp đính kèm và route notification. Đây là logic regression, không phải browser React lifecycle. `shared-post.test.mjs` kiểm tra adapter và render card thật, giữ liên kết bài gốc khi share không có lời dẫn.

`test_connected_private_media` kiểm tra ảnh Post được tải bằng Bearer header qua Blob URL, preview thu hồi URL khi đóng, logout/đổi tài khoản thu hồi bytes cũ và lỗi ACL không làm mất phiên. Chạy riêng: `python tests/run_connected.py test_connected_private_media`. `requestBlob` dùng `cache: no-store`, timeout 20 giây, retry refresh tối đa một lần và giới hạn đọc 50 MB kể cả response chunked. Video tải toàn bộ vào Blob trước phát theo trần upload hiện tại; nếu tăng trần hoặc cần streaming/range thực sự, chuyển sang proxy streaming có xác thực. Đây là lựa chọn giới hạn có chủ đích, không dùng URL chứa token hoặc signed capability.

## Ghi chú bộ helper trình duyệt

`test_next.py` và `browser_checks.py` cung cấp các helper trình duyệt Chrome/CDP dùng chung cho `run_connected.py` và các module `test_connected_*.py`. `npm run test:legacy-demo` giữ đường chạy demo cũ, không dùng làm nghiệm thu API hiện tại.

Chi tiết fixture: [CONNECTED_FIXTURE.md](CONNECTED_FIXTURE.md).
