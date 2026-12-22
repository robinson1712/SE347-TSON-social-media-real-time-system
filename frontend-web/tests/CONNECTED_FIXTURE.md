# Kiểm thử kết nối frontend-web

Fixture mô phỏng hợp đồng Java qua HTTP và WebSocket/STOMP thật trên localhost. Kết quả này kiểm tra frontend gọi đúng API, xử lý phản hồi và lỗi; kiểm tra backend Java native là một bước riêng.

1. Tại `frontend-web`, build bằng PowerShell:

   ```powershell
   $env:GATEWAY_UPSTREAM = 'http://127.0.0.1:3399'
   $env:NEXT_PUBLIC_API_BASE_URL = ''
   $env:NEXT_PUBLIC_WS_BASE_URL = 'http://127.0.0.1:3399'
   $env:NEXT_PUBLIC_GOOGLE_MAPS_API_KEY = ''
   $env:CIRCLE_NODE_TOTAL = '2' # giới hạn worker Next trên máy local/CI nhỏ
   rtk proxy npm.cmd run build
   ```

2. Chạy `python tests/run_connected.py`. Runner sở hữu fixture `3399`, Next production `3300`, Chrome headless dùng profile tạm; dừng các tiến trình của mình khi kết thúc. Các port đang có tiến trình khác sẽ bị từ chối, không dừng tiến trình đó.
3. Đọc `tests/connected_results.json`. Có thể chạy riêng `python tests/run_connected.py test_connected_posts` hoặc `test_connected_screens`. `CHROME_PATH`, `NEXT_PORT`, `BASE_URL`, `FIXTURE_PORT` là các cấu hình tùy chọn; nếu đổi fixture port phải build lại cùng upstream và WS URL tương ứng.

Tài khoản chỉ dành cho fixture: `son@example.test` / `Passw0rd!test` là `user-1` (Thiên Sơn, vai hệ thống `USER`); `friend@example.test` cùng mật khẩu là `user-2` (Bạn Kiểm Thử, vai hệ thống `USER`); `admin@example.test` cùng mật khẩu là `admin-1` (Fixture Admin, vai hệ thống `ADMIN` tại `/api/auth/me` và profile cùng ID tại `/api/users/me`). Các kết quả HTTP/STOMP này chỉ chứng minh hành vi fixture local, không chứng minh backend Java.

Control routes chỉ tồn tại trong fixture, không thêm vào ứng dụng:

- POST `/__test/reset`, body `{}`: xóa mutation, đóng socket cũ, khôi phục seed.
- POST `/__test/fail-next`, body `{path:"/api/posts",method:"POST",status:500,message:"Please retry"}`: lần gọi khớp tiếp theo thất bại và không đổi dữ liệu. STOMP dùng `method:"STOMP",path:"/app/chat.send"`.
- Riêng proposal create (`POST /api/place-proposals`) và decision (`POST /api/place-proposals/{id}/decision`), thêm `phase:"after-write",response:"drop"|"status"|"invalid-json"` để ghi trước rồi mất phản hồi/5xx/JSON lỗi. `status` chỉ 500..599; `delayMs` tùy chọn 0..2000 để kiểm UI pending. Ledger có `committed:true,response`; dropped socket có `status:0` (không phải mã HTTP). Chi tiết ở contract chung.
- GET `/__test/state`: trả các array `profiles,posts,comments,reactions,saved,friendships,follows,conversations,messages,notifications,reports,uploads,placeProposals,places` và `requests:[{method,path,query,body,status}]` để assert request thật. Đừng dùng `profiles[userId]`; tìm phần tử theo `id`.

Runner reset fixture và mở Chrome profile mới cho từng module. Mỗi module export `async run(browser)` và đăng nhập qua UI; không seed session hay state React. HTTP resource creation trả 201 như backend Java, mutation còn lại thường 200; kiểm tra thành công bằng khoảng `200 <= status < 300`.

Default suite gồm posts, screens, chat, password reset, private media và proposals. Chạy riêng proposals bằng `rtk proxy python tests/run_connected.py test_connected_proposals`. Xem [hợp đồng mock](../PROPOSALS_MOCK_CONTRACT.md) để biết payload, lỗi và các ca nghiệm thu.

`test_connected_assistant` mở `/assistant` từ thanh điều hướng và dùng `POST /api/chatbot/messages` của fixture để kiểm tra HTTP 429, streaming SSE, Dừng, tải lại hội thoại và bảng so sánh ở 375px và 1280px. Chạy riêng bằng `python tests/run_connected.py test_connected_assistant`.

Trên Windows runner dừng đúng cây tiến trình Chrome do nó tạo trước khi xóa profile. Sau khi process đã thoát, cleanup chỉ retry lỗi khóa file Windows 5/32, tối đa 20 lần (100ms giữa các lần); hết giới hạn hoặc lỗi khác vẫn fail. Không kill Chrome hay process không thuộc runner.
Chrome có tối đa 45 giây để ghi `DevToolsActivePort` và cung cấp page có WebSocket qua endpoint DevTools. Runner thăm dò tín hiệu sẵn sàng, không khởi động lại browser hoặc chạy lại tour để che lỗi. Profile mới bỏ qua first-run/default-browser prompts; Chrome thoát sớm sẽ fail ngay kèm exit code. Khi thất bại, stderr (tối đa 8000 byte cuối) được in vào log CI trước khi dọn process/profile.

Regression khởi động browser (SE214-78, GitHub #24):

```sh
python -m unittest discover -s tests -p 'test_chrome_startup.py' -v
```

Test dùng đồng hồ giả để kiểm tra cold start vượt mốc 15 giây cũ, file port ghi dở, HTTP listener chưa sẵn sàng, chưa có page/WebSocket, thoát sớm và timeout 45 giây. Chạy thêm bộ mặc định với Chrome để kiểm tra các luồng giao diện.
