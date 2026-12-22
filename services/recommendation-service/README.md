# recommendation-service (Python)

"Gu của bạn" (taste profile): an LLM reads the reviews a user wrote (aspect-based sentiment analysis + embeddings) and
builds a taste profile that only that user can see and correct. Python because the next stories (discovery and beyond) add
learning with numpy / scikit-learn. "Khám phá cho bạn" (discovery) reuses those signals to rank active places.
FastAPI + SQLAlchemy 2 + Alembic, PostgreSQL `recommendation_db`, port 8096,
registered in Eureka as `RECOMMENDATION-SERVICE`.

## Endpoints (behind the gateway, which sets `X-User-Id`)
- `GET /api/recommendations/me/taste`
- `PUT /api/recommendations/me/taste/aspects/{key}` with `{"hidden": true|false}` ("Không đúng")
- `GET /api/recommendations` trả về `items`, `surprise`, `coldStart`, `profileConfidence`, `modelVersion`,
  `requestId` và `learnedModel`. Khi có mô hình học đang hoạt động, `learnedModel` chứa
  `{samples, trainedAt}`. `samples` đếm số impression trong tập fit có click, save hoặc dismiss
  (tối đa một mẫu mỗi impression). Với trọng số mặc định, `learnedModel` là `null`.
  `limit` mặc định 10, tối đa 30. `intent` nhận `study`, `date`, `quick`, `chill`. Giá trị khác trả 400.
  `locale` nhận `vi` (mặc định) hoặc `en` cho nội dung lý do. Vị trí có thể gửi qua `X-Recommendation-Origin`
  hoặc cặp tham số `lat` và `lng`.
- `POST /api/recommendations/{placeId}/dismiss` ẩn gợi ý. Body tùy chọn chứa `requestId`, `position` và `modelVersion`.
  `DELETE /api/recommendations/{placeId}/dismiss` hoàn tác.
- `PUT` và `DELETE /api/recommendations/saved/{placeId}` lưu hoặc bỏ lưu quán.
  Body của `PUT` nhận cùng ngữ cảnh tùy chọn như dismiss.
  `GET /api/recommendations/saved` trả danh sách của người gọi, gồm tên, danh mục, điểm và thời điểm lưu.
- `POST /api/recommendations/events` nhận `{requestId, modelVersion, events: [{placeId, type, position}]}` với
  `type` là `impression` hoặc `click`, và vị trí bắt đầu từ 1.
- `GET /actuator/health`

## Kiến trúc

```text
HTTP / X-User-Id        taste/router.py              recommendations/router.py
                              │                                │
Điều phối                taste/service.py  ←  recommendations/service.py
                              │                       │        │
Miền thuần               taste/calculator.py           │        ├─ candidates → intents / scoring / MMR
                                                      │        ├─ presentation.py · reasons.py
                                                      │        └─ profile.py
Adapters               client/* · analysis/* · ai/* · PostgreSQL stores
```

CLI `training/retrain.py` và HTTP nội bộ `app/training/router.py` gọi chung
`app/training/service.py` → `app/training/domain.py`. `app/main.py` ghép các adapter
`app/training/postgres.py` và `app/training/logistic.py` vào tầng điều phối.

Router xử lý hợp đồng HTTP và danh tính từ gateway. Tầng điều phối gọi adapter qua các interface đầu vào
và truyền dữ liệu vào các hàm miền thuần. Miền thuần không import HTTP client, ORM hay cấu hình triển khai.
`app/main.py` ghép các dependency và khởi tạo migration trước khi phục vụ HTTP.

- **Gu của bạn.** Theo `taste/router.py` → `TasteProfileService.snapshot` →
  `PostTasteClient.taste_input`. `analysis/service.py` dùng các Strategy và Adapter Gemini/OpenAI,
  kiểm tra hash nội dung và claim PostgreSQL trước khi gọi AI. `taste/calculator.py` tính interest,
  strictness, confidence và vector. Service áp dụng các mục người dùng ẩn rồi lưu `user_taste_vector`.
- **Khám phá cho bạn.** Theo `recommendations/service.py` từ Bước 1 đến Bước 7.
  `place_profiles.py` tái sử dụng phân tích theo review của taste profile, tính sentiment, số lượt nhắc
  và trung bình embedding. Cache dùng fingerprint của tập review, nội dung và điểm thuộc tính.
  Khi còn review chờ AI, lần tải sau tiếp tục xử lý theo giới hạn phân tích đang cấu hình.
  Composite hợp nhất ứng viên từ TasteMatch, Quality, Nearby, Friends và NewPlaces theo ID.
  Service loại quán người dùng đã review hoặc ẩn, áp dụng trọng số intent cho khía cạnh hiện có rồi xếp bằng MMR.
  `reasons.py` chọn tối đa ba lý do và một nhãn ngắn theo đóng góp có bằng chứng. `presentation.py` đặt tier
  theo hai tín hiệu gu gốc và chọn một đoạn trích đã phân tích. Ô bất ngờ lấy một quán khác hero từ NewPlaces
  (tối đa ba lượt đánh giá). Độ hiểu gu dùng W/(W+3), với W là số review sau suy giảm theo thời gian.
  Hai review mới cho W = 2 và độ hiểu 40%.
- **Lưu và hoàn tác.** Router chuyển danh tính người gọi vào service. Service lấy thông tin quán qua
  đầu vào đọc hiện có của post-service. Store đọc và xoá theo cặp người dùng–địa điểm. Migration 0003
  thêm `recommendation_saved_place` và cho phép sự kiện `save`. Lần lưu mới ghi cả bookmark và sự kiện
  trong một giao dịch. Hoàn tác xoá dismissal của người gọi, giữ lại lịch sử sự kiện.
- **Cấu hình.** `recommendations/domain.py::RankingConfig` chứa trọng số, trung bình prior 3.8
  với sức nặng tương đương 10 review, bán rã khoảng cách 2 km, ngưỡng cosine bỏ qua 0.85,
  và MMR λ = 0.85. Mỗi danh mục có tối đa 4 vị trí trong top 10. Tập ứng viên ít danh mục có thể
  trả ít hơn 10 kết quả. Cold start dùng chất lượng, khám phá và các tín hiệu vị trí/bạn bè nếu có.
- **Dữ liệu đọc.** Qua Eureka, post-service cung cấp `/internal/reviews/taste-input` và
  `/internal/places/recommendation-input` phân trang theo ID. Điểm R và số review chính thức
  dùng lại `ReviewScoring` của post-service (invariant 8.3-7). Chỉ địa điểm active, đang hoạt động và
  chưa bị nhập vào địa điểm khác được đề xuất (BR-37, BR-40). User-service cung cấp
  `/internal/users/recommendation-relationships` gồm bạn bè đã chấp nhận và chặn cả hai chiều.
- **Quyền riêng tư.** Post-service bỏ ID tác giả của review FRIENDS trước khi trả dữ liệu (BR-09).
  Hồ sơ chung có thể dùng nội dung ẩn danh. Tín hiệu bạn bè chỉ dùng review PUBLIC và chỉ hiện số bạn bè.
  Đoạn trích chỉ dùng review PUBLIC của tác giả không bị chặn, kiểm tra lại nội dung với phân tích đã lưu.
  Nếu người xem có quan hệ chặn, lý do và vector theo người xem dùng review PUBLIC của tác giả đã lọc.
  NFR-15 giữ lat/lng trong request, xoá query khỏi access log của Uvicorn và đặt `Cache-Control: private, no-store`.
  Trang web gửi cặp toạ độ qua header `X-Recommendation-Origin` để URL ghi khi proxy lỗi không chứa vị trí.
  Gateway ghi path và cấu hình ingress cần dùng path cho access log.
- **Migration 0002.** `place_ai_profile` chứa fingerprint, thống kê khía cạnh, vector, cờ hoàn tất và thời điểm cập nhật.
  `recommendation_dismissal` khóa theo người dùng và địa điểm. `recommendation_event` lưu người dùng,
  địa điểm, loại sự kiện, vị trí, thời điểm và phiên bản mô hình. Dismiss và sự kiện đầu tiên được ghi chung giao dịch.
- **Migration 0004 · Học từ phản hồi.** Mỗi lần xếp hạng lưu snapshot theo `requestId`, người dùng và địa điểm.
  Sáu tín hiệu là semantic, aspect (đã gồm trọng số intent), quality, distance decay, friends và novelty.
  Snapshot còn lưu danh mục, mức trừ do dismissal và độ tương đồng từng cặp để phát lại MMR.
  Theo NFR-15, khoảng cách 2 km chỉ đi vào log dưới dạng tín hiệu 0,5. Tọa độ, khoảng cách thô,
  embedding và nội dung review không có trong snapshot. Sự kiện khớp cả ba khóa lấy phiên bản của snapshot.
  Feedback cũ thiếu `requestId` vẫn ghi được như trước và nằm ngoài tập huấn luyện.
- **Gán nhãn và đánh giá.** Sau 7 ngày từ lúc phục vụ, click/save có nhãn 1, dismiss có nhãn 0, cả hai
  dùng trọng số mẫu 1. Click/save thắng khi cùng có dismiss. Impression đã báo hiển thị mà không tương tác
  có nhãn 0 với trọng số 0,3. Snapshot thiếu tín hiệu hiển thị hoặc phản hồi không sinh mẫu.
  Logistic regression dùng class balancing, chuẩn hóa theo tập train và L2. Hệ số 0,8 với độ lệch chuẩn 0,2
  thành độ dốc 4 trên thang gốc. Bỏ phần hằng số, đưa độ dốc âm về 0 rồi chuẩn hóa tổng về 1 để giữ thang điểm MMR.
  Ví dụ độ dốc `[4, 2, -1]` thành trọng số `[2/3, 1/3, 0]`.
  Trọng số ứng viên là `α × trọng số học được + (1 − α) × trọng số mặc định`, với
  `α = 0,8 × n_train / (n_train + 500)` và `n_train` là số impression dùng để fit. Mỗi tín hiệu
  giữ ít nhất 20% trọng số mặc định. Với 500 mẫu train, α = 0,4. Nếu quality học được bằng 0 thì
  quality của ứng viên là 0,6 × 0,24 = 0,144.
  Giữ 20% request mới nhất để test, giữ nguyên các request cùng thời điểm và bỏ mẫu train có cửa sổ
  phản hồi chạm mốc test. NDCG@10 tính theo request xếp hạng rồi lấy trung bình theo người dùng.
  Ô bất ngờ có thể góp nhãn fit khi được mở, còn phép đo MMR dùng các ô thuộc danh sách xếp hạng.
  Phép đo offline dựa vào những địa điểm đã thấy và vẫn chịu ảnh hưởng của vị trí hiển thị.
- **Kích hoạt.** Cần ít nhất 200 impression có nhãn, 25 mẫu dương, mức tăng NDCG@10 từ 0,005 và
  cận dưới 95% lớn hơn 0. Với mỗi người dùng holdout, lấy NDCG@10 của ứng viên trừ NDCG@10 của mô
  hình hiện hành. Lấy mẫu có hoàn lại theo người dùng 2.000 lần (seed `21486`), mỗi lần lấy trung bình
  chênh lệch. Cận dưới là phân vị 2,5% của các trung bình bootstrap. Ví dụ chênh lệch của hai người
  là +0,10 và −0,02, mức tăng trung bình là +0,04 nhưng cận dưới là −0,02 nên ứng viên bị từ chối.
  Các mã từ chối gồm `no_ndcg_improvement` khi mức tăng dưới 0,005, `insufficient_holdout_users` khi
  không đủ hai người dùng để bootstrap và `uncertain_ndcg_improvement` khi cận dưới bằng 0 hoặc âm.
  `ranking_model` lưu phiên bản, phiên bản đối chiếu, trọng số, số mẫu, kết quả và mã từ chối. Lần chạy
  không thể fit có trọng số `null`. Một giao dịch kiểm tra lại phiên bản đối chiếu trước khi đổi cờ active.
  Request đọc một bộ trọng số cho cả lần phục vụ. Cache có TTL 30 giây và được xóa sau khi kích hoạt trong
  cùng tiến trình. Khi chưa có phiên bản active, ranker dùng trọng số `default`.

## Huấn luyện lại

Chạy trong thư mục service với cấu hình DB của môi trường cần huấn luyện.

```bash
python -m training.retrain
```

`POST /internal/recommendations/retrain` gọi trực tiếp recommendation-service, bên ngoài route
`/api/recommendations/**` của gateway. Đặt biến `RECOMMENDATION_RETRAIN_TOKEN` trên service và gửi giá trị
qua header `X-Recommendation-Retrain-Token`. Endpoint tắt khi biến trống. CLI và HTTP cùng trả số mẫu,
trọng số, NDCG@10, cận dưới bootstrap (`ndcg_gain_lower_bound`) và quyết định kích hoạt.

## Đánh giá offline

Chạy `python -m pip install -r evaluation/requirements.txt` và `python -m evaluation.run` từ
thư mục service. Báo cáo và biểu đồ xuất ở `evaluation/`. Dữ liệu, cảm xúc và vector dùng trong phép thử
đều được mô phỏng với seed cố định. Ranker AI gọi cùng hàm tính điểm và MMR với API.

Đánh giá học từ phản hồi chạy bằng `python -m evaluation.learning_to_rank` với cùng requirements ở trên.
Script chạy pipeline huấn luyện trên log **MÔ PHỎNG (SIMULATED)** trong bộ nhớ và xuất
`evaluation/LEARNING_TO_RANK.md` cùng `evaluation/learning-to-rank.png`.

## Run
```bash
python -m venv .venv && . .venv/bin/activate        # Windows: .runtime\venvs\recommendation-service via Build.ps1
pip install -r requirements-dev.txt
uvicorn app.asgi:app --port 8096                     # runs Alembic migrations on startup
```

## Test and lint (needs a real PostgreSQL: the claim and unique-label guarantees are database features)
```bash
ruff check . && ruff format --check .
python -m pytest            # database recommendation_test is created on DB_HOST:DB_PORT with DB_USER/DB_PASSWORD
GEMINI_API_KEY=... python -m pytest tests/test_live_gemini.py   # real Gemini call, skipped without a key
```

## Environment
| Variable | Default |
|---|---|
| `SERVER_PORT` | 8096 |
| `DB_HOST` `DB_PORT` `DB_USER` `DB_PASSWORD` `DB_NAME` | localhost, 5432, sma, sma, recommendation_db |
| `CLOUD_POSTGRES_JDBC_URL` `CLOUD_POSTGRES_USERNAME` `CLOUD_POSTGRES_PASSWORD` | cloud-free profile; `currentSchema` becomes the search_path (`sma_recommendation`) |
| `EUREKA_URI` / `EUREKA_ENABLED` / `EUREKA_INSTANCE_HOST` | http://localhost:8761/eureka/ / true / auto |
| `POST_SERVICE_URL` | empty: discover POST-SERVICE in Eureka |
| `AI_PROVIDER` | `gemini` (or `openai`) |
| `GEMINI_API_KEY` `GEMINI_CHAT_MODEL` `GEMINI_EMBEDDING_MODEL` | -, gemini-3.5-flash-lite, gemini-embedding-001 (768 dims) |
| `OPENAI_API_KEY` `OPENAI_CHAT_MODEL` `OPENAI_EMBEDDING_MODEL` | -, gpt-4o-mini, text-embedding-3-small |
| `TASTE_MAX_NEW_ANALYSES` | 15 new LLM analyses per request |
| `TASTE_ANALYSIS_CLAIM_TIMEOUT_SECONDS` | 300 |
| `RECOMMENDATION_RETRAIN_TOKEN` | trống, endpoint huấn luyện nội bộ tắt |

Without an API key the service still serves stored analyses and reports `aiConfigured=false`; it never invents AI output.
Keys come only from the environment and are never logged.

## Gợi ý chủ động

- Worker Kafka đọc `place-moderation-events` và `post-created-events`. Đặt `KAFKA_ENABLED=false` để tắt worker
  (các API vẫn hoạt động), và dùng `KAFKA_BOOTSTRAP_SERVERS` cho địa chỉ broker, mặc định `localhost:9092`.
  Worker khởi động nền và thử lại khi broker chưa sẵn sàng. Khi nhóm consumer chưa có offset, worker đọc từ đầu
  để ghi nhận thời gian duyệt từ dữ liệu Kafka còn lưu.
- Quán phải còn hoạt động và được duyệt trong **14 ngày** gần nhất (`NEW_PLACE_WINDOW`). Ví dụ, lượt duyệt từ
  đúng 14 ngày trước đã hết hạn. Chỉ xét khi có ít nhất **2 bài review PUBLIC** có tác giả xác định và phân tích
  khớp với nội dung hiện tại (`MIN_ANALYZED_REVIEWS`). Một bài PUBLIC và một bài FRIENDS chỉ tính là một.
- Dùng cùng bộ tính điểm và trọng số đang dùng trên For You, kể cả mô hình đã học khi được kích hoạt. Tier
  **Rất hợp gu** của cả hai luồng yêu cầu cosine ≥ 0,65 và điểm khía cạnh ≥ 0,50. Ví dụ, 0,70 và 0,60 đạt;
  0,64 và 0,60 chưa đạt. Thông báo dựa vào khía cạnh tích cực đóng góp mạnh nhất, dùng câu cố định để bảo vệ
  danh tính tác giả (BR-09).
- Mỗi người nhận tối đa **1 thông báo mỗi ngày UTC** (`MAX_PER_DAY`) và chỉ một lần cho mỗi quán. Bỏ qua
  quán đã review hoặc đã ẩn, và bỏ qua khi có Block với bất kỳ tác giả PUBLIC nào góp vào bằng chứng.
  Worker chỉ xét người đã có vector gu (được tạo khi mở Gu của bạn hoặc For You).
- `GET/PUT /api/recommendations/me/proactive` đọc và lưu `{"enabled": true|false}` cho người gọi.
  Mặc định bật. Khi nhận được phản hồi lưu tắt, các lượt gửi tiếp theo bị chặn, kể cả bản ghi đang chờ gửi.
- Migration `0005` lưu ID đầu vào đã xử lý, thời gian duyệt, tùy chọn và outbox `proactive_notification`.
  Với `PostCreatedEvent`, ID bài viết định danh lượt đăng. Offset chỉ commit sau giao dịch PostgreSQL.
  Outbox giữ nguyên `eventId` khi gửi lại và đặt `sent_at` sau khi nhận ACK. notification-service dùng
  `eventId` chống trùng và hiển thị thông báo trên trang quán.
