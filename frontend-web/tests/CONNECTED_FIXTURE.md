# Kiểm thử kết nối frontend-web

Fixture mô phỏng hợp đồng Java qua HTTP và WebSocket/STOMP thật trên localhost. Kết quả này kiểm tra frontend gọi đúng API, xử lý phản hồi và lỗi; kiểm tra backend Java native là một bước riêng.

1. Tại `frontend-web`, build bằng PowerShell:

   ```powershell
   $env:GATEWAY_UPSTREAM = 'http://127.0.0.1:3399'
   $env:NEXT_PUBLIC_WS_BASE_URL = 'http://127.0.0.1:3399'
   npm run build
   ```

2. Chạy `python tests/run_connected.py`. Runner sở hữu fixture `3399`, Next production `3300`, Chrome headless dùng profile tạm; dừng các tiến trình của mình khi kết thúc. Các port đang có tiến trình khác sẽ bị từ chối, không dừng tiến trình đó.
3. Đọc `tests/connected_results.json`. Có thể chạy riêng `python tests/run_connected.py test_connected_posts` hoặc `test_connected_screens`. `CHROME_PATH`, `NEXT_PORT`, `BASE_URL`, `FIXTURE_PORT` là các cấu hình tùy chọn; nếu đổi fixture port phải build lại cùng upstream và WS URL tương ứng.

Tài khoản chỉ dành cho fixture: `son@example.test` / `Passw0rd!test` là `user-1` (Thiên Sơn); `friend@example.test` cùng mật khẩu là `user-2` (Bạn Kiểm Thử).

Control routes chỉ tồn tại trong fixture, không thêm vào ứng dụng:

- POST `/__test/reset`, body `{}`: xóa mutation, đóng socket cũ, khôi phục seed.
- POST `/__test/fail-next`, body `{path:"/api/posts",method:"POST",status:500,message:"Please retry"}`: lần gọi khớp tiếp theo thất bại và không đổi dữ liệu. STOMP dùng `method:"STOMP",path:"/app/chat.send"`.
- GET `/__test/state`: trả các array `profiles,posts,comments,reactions,saved,friendships,follows,conversations,messages,notifications,reports,uploads` và `requests:[{method,path,query,body,status}]` để assert request thật. Đừng dùng `profiles[userId]`; tìm phần tử theo `id`.

Runner reset fixture và mở Chrome profile mới cho từng module. Mỗi module export `async run(browser)` và đăng nhập qua UI; không seed session hay state React. HTTP resource creation trả 201 như backend Java, mutation còn lại thường 200; kiểm tra thành công bằng khoảng `200 <= status < 300`.

Chrome có tối đa 45 giây để ghi `DevToolsActivePort` và cung cấp page có WebSocket qua endpoint DevTools. Runner thăm dò tín hiệu sẵn sàng, không khởi động lại browser hoặc chạy lại tour để che lỗi. Profile mới bỏ qua first-run/default-browser prompts; Chrome thoát sớm sẽ fail ngay kèm exit code. Khi thất bại, stderr (tối đa 8000 byte cuối) được in vào log CI trước khi dọn process/profile.

Regression khởi động browser (SE214-78, GitHub #24):

```sh
python -m unittest discover -s tests -p 'test_chrome_startup.py' -v
```

Test dùng đồng hồ giả để kiểm tra cold start vượt mốc 15 giây cũ, file port ghi dở, HTTP listener chưa sẵn sàng, chưa có page/WebSocket, thoát sớm và timeout 45 giây. Đây là kiểm tra runner; cần chạy thêm cả ba nhóm fixture với Chrome thật. Log CI gốc đã bỏ stderr nên chưa đủ bằng chứng kết luận vì sao Chrome khởi động thất bại trên runner đó.
