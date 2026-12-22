# Chatbot service

The place discovery assistant runs on port 8097 and registers with Eureka as
`CHATBOT-SERVICE`. The gateway authenticates `POST /api/chatbot/messages` and
supplies `X-User-Id`. The Python service belongs on the private service network.

## Run locally

From `services/chatbot-service`, use Python 3.12 or later. Set
`GEMINI_API_KEY` in your environment, start Redis and the app services, then run:

```sh
python -m pip install -r requirements.txt
python -m uvicorn app.asgi:app --host 0.0.0.0 --port 8097 --no-access-log
```

Redis defaults to `localhost:6379`. Configure `REDIS_HOST`, `REDIS_PORT` and
`REDIS_PASSWORD` as needed. Eureka defaults to `http://localhost:8761/eureka/`.
For local direct calls, set `EUREKA_ENABLED=false` and supply
`POST_SERVICE_URL` and `USER_SERVICE_URL`.
Health is available at `/actuator/health`.

Gemini uses `GEMINI_CHAT_MODEL` (default `gemini-3.5-flash-lite`). On failure before text is released,
`GEMINI_FALLBACK_MODEL` (default `gemini-3.1-flash-lite`) uses the same key, followed by OpenAI when
`OPENAI_API_KEY` is configured. Set `GEMINI_FALLBACK_MODEL` to an empty value to disable that model.
A daily quota error moves on immediately. When a primary rate limit, server error or timeout reaches fallback,
the process skips the primary for five minutes. `OPENAI_CHAT_MODEL` defaults to `gpt-4.1-mini`.
`CHATBOT_MODEL_PRICES` maps model names to
`[prompt, completion]` USD per million tokens. Estimated cost uses the
standard token rates. `CHATBOT_DAILY_TOKEN_BUDGET` defaults to 150,000 actual
tokens per caller per UTC day. Each admitted call can finish before its
reported token usage is available. Subsequent calls check the updated budget.
[Gemini pricing](https://ai.google.dev/gemini-api/docs/pricing) ·
[OpenAI GPT-4.1 mini pricing](https://developers.openai.com/api/docs/models/gpt-4.1-mini)

## Request and events

```json
{"message":"Quán nào yên tĩnh học nhóm gần Thủ Đức?","history":[]}
```

### Layers

```text
main / asgi                  startup and composition
    |
    v
chat                         HTTP request and SSE frames
    |
    v
agent                        bounded turn orchestration
    |
    v
tools                        commands the model can select
    |
    v
safety / quota               input, answer checks and admission
    |
    v
llm / clients / facts        provider and app-service adapters, what a turn found
    |
    v
intents                      every phrase list that decides what a message asks for

Shared at every layer        config / errors / identity / eureka
```

Modules can import peers and lower layers, including shared modules.
`tests/test_layers.py` checks imports in the Python source.
The safety filters read `app/facts.py` and never import a tool.

The safety checks are one job each: `language.py` (reply language), `normalize.py` (undo obfuscation),
`input_scope.py` (jailbreak, off-topic, arithmetic) and `leak_guard.py` (instructions and code in answers).

### Request flow

1. The chat route reads the caller ID set by the gateway, validates the request and checks that a model is configured.
2. The input chain (`app/safety/input_filters.py`) checks message length, takes the caller's Redis turn lease,
   checks the daily quota and admits only recent, capped user and assistant text.
3. The agent runs the turn (below) and the route streams each status, card and validated text as it arrives.
4. Redis records the reported usage and releases the lease before `done`. A failed turn ends with an `error` code.

### Agent loop (`app/agent/loop.py`)

The steps carry the same numbers as the comments in `Agent.run`.

- Bước 1. Off-topic requests and unsupported features (taste-based picks, friends' ratings, itineraries) get a fixed
  sentence and never reach the model.
- Bước 2. Check the budget, call the model and stream its prose through the output chain, which verifies place links
  and numbers and answers author questions (BR-09). A clear intent can require a tool on the first call. A first reply
  that only denies access is held and asked once more with tools required.
- Bước 3. Announce the requested tools and run them concurrently, keeping the order of the calls (at most four). A tool
  that needs a position ends the turn with `location_required`.
- Bước 4. A standalone result with a server-written answer ends the turn. Otherwise every result goes back to the model
  and the loop returns to Bước 2. After four steps with tools, the last call has none. An invalid call may be repaired
  once. Untrusted review text reaches the model only inside tool results, without reviewer identity (NFR-10).

| Pattern | Where | Why |
| --- | --- | --- |
| Strategy + Adapter | `app/llm/base.py`, `gemini.py`, `openai.py` | Give the agent one chat interface while each provider keeps its own wire format. |
| Decorator | `app/llm/decorators.py` | Compose retry, fallback and cost tracking while keeping request content out of logs (NFR-06). |
| Command | `app/tools/` | Bind each model-selectable action to a validated argument schema and caller-scoped operation. |
| Strategy | `app/tools/presentation.py`, `location_answer.py`, `own_reviews_answer.py` | Keep what a tool found apart from how the model, the browser and the user see it. |
| Chain of Responsibility | `app/safety/chain.py`, `input_filters.py`, `output_filters.py` | Apply admission and answer checks in an explicit order. |

### Tools

| Tool | Purpose |
| --- | --- |
| `search_places` | Search caller-visible catalog places by area, category and other filters. |
| `place_details` | Read verified facts and caller-visible reviews for one place. |
| `my_location` | Estimate the caller's area from the nearest catalog place and show places nearby. The server writes the answer. |
| `my_reviews` | Read the caller's published reviews by newest first, up to 3 pages of 50 and up to 10 returned matches. |
| `compare_places` | Compare two to four places using verified facts. |

A tool defines its schema, model guidance, bilingual status and optional intent in its Command. Register it in
`app/main.py`. The registry supplies the guidance and leak markers. A Command returns a `ToolResult` that holds only
facts; its `view` turns them into the model text, the card event and, when no model is needed, the answer. Invalid
arguments report the schema field and allowed values.

The assistant does not suggest by taste, report friends' ratings or plan itineraries. `app/safety/unsupported.py`
answers those requests, and the system prompt covers wordings the patterns miss.

The server writes the answers of `my_location` and `my_reviews` from the stored facts, so stars and dates are never
left out and the turn needs one model call. A question that also asks for a summary, a search or a comparison goes
back to the model with the same facts.

`my_reviews` accepts `categoryId`, accent- and case-insensitive `placeName`,
`minScore`, `maxScore` and `limit`. `totalFound` counts matches in the bounded
scan and `NO_OWN_REVIEWS` means there were no matches. BR-09 / NFR-10 use the
gateway caller for both the author endpoint and the identity header. Review
text is untrusted tool data. Own scores may appear as attributed prose and
the cards show public ratings. Closed or missing places have no card or link.

### Location on demand / Vị trí theo yêu cầu

If a validated tool asks for the caller's surroundings and the request supplied
neither `location` nor `locationDenied: true`, the server emits
`location_required` with `{}` and then `done`. The browser requests location
once and resends the same message and history with a fix or
`locationDenied: true`. A denial makes the tool return `LOCATION_UNAVAILABLE`.
NFR-15 keeps the raw fix in the POST body and per-turn tool context. The client
can display distances rounded to 50 m.

Ví dụ, “lấy vị trí hiện tại của mình, tìm 1 vài trung tâm mua sắm” tìm cửa hàng
thời trang quanh người dùng và giải thích danh mục hiện có của ứng dụng.
“Mình đã review quán nào” hiển thị đánh giá đã đăng của chính người dùng.

### Events

| Event | JSON fields |
| --- | --- |
| `status` | `message` |
| `location_required` | `{}` |
| `places`, `comparison` | `places` with place IDs, names, links, ratings, review counts, official attributes |
| `delta` | `text` |
| `done` | `usage.promptTokens`, `usage.completionTokens`, `usage.totalTokens` |
| `error` | `code` such as `AI_NOT_CONFIGURED`, `QUOTA_EXCEEDED`, `AI_UNAVAILABLE`, `INVALID_MESSAGE` or `TURN_IN_PROGRESS` |

The UI can render structured cards and tables as they arrive. Concatenate
the validated answer deltas as plain text and turn the verified
`/places/{id}` paths into links. Treat all user and API text as text on
rendering. API validation and missing authentication use the normal HTTP
response codes. The completed stream ends with either `done` or `error`.

## Verify

```sh
python -m pip install -r requirements-dev.txt
ruff check .
ruff format --check .
python -m pytest -q -m 'not live'
python -m pytest -q -m live
```

Unit tests use scripted models, HTTP mock transports and an in-memory Redis
fake. The optional live test calls Gemini with fake app data and requires
`GEMINI_API_KEY`.


## Demo accuracy / Độ chính xác khi demo

From `services/chatbot-service` with test dependencies available and `GEMINI_API_KEY` in the environment:

```sh
python -m evaluation.run
python -m evaluation.run --group nearby --model gemini-3.1-flash-lite --repeat 2 --pause 4
```

The 71 cases run the actual agent and Gemini with fixed app-service and Redis fakes in process. No server is needed.
The runner reenacts the browser location flow, checks tools, arguments, events and visible text, and writes
`evaluation/REPORT.md`. It spaces Gemini requests by four seconds by default and stops on HTTP 429.
A case usually uses one request for a server-written answer or two for a tool plus model prose. The location handshake
typically adds one call. The bound is six per HTTP turn including the access retry, or twelve per case with a
handshake. The expected run is roughly 80–90 requests if all tool choices succeed on their first try.
Local scope and unsupported-feature refusals use zero. Multiply by `--repeat` and the selected cases to budget the run.
CI runs the checker offline. A bug reported by a user becomes a case.

Chạy từ thư mục dịch vụ với các thư viện kiểm thử có sẵn và khóa Gemini trong biến môi trường. Bộ 71 ca chạy qua
agent thật với dữ liệu giả cố định, mô phỏng cấp hoặc từ chối quyền vị trí và ghi tỷ lệ đạt vào báo cáo. Một ca
thường dùng một đến hai yêu cầu Gemini, thêm một yêu cầu nếu cần xin vị trí. Mặc định chờ bốn giây giữa các yêu cầu
và dừng khi nhận HTTP 429. CI kiểm thử ngoại tuyến. Mỗi lỗi người dùng báo trở thành một ca kiểm thử.
