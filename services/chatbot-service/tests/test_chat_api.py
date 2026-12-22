"""Acceptance tests for place discovery, SSE sequencing, authentication and daily admission."""

import re
from datetime import UTC, datetime, timedelta
from hashlib import sha256

from app.config import Settings
from app.llm.base import ProviderError
from app.llm.fake import FakeChat
from tests.helpers import answer, final_text, tool, turn


def test_search_thu_duc_quiet_and_sse_sequence(app_client, services, redis):
    model = FakeChat(
        [
            tool("search_places", {"areaId": "Thủ Đức", "categoryId": "cafe", "attributeIds": ["quiet-space"]}),
            answer("Bạn có thể thử [Mây](/places/cafe-a) hoặc /places/fabricated."),
        ]
    )
    with app_client(model) as client:
        events = turn(client, "Quán nào yên tĩnh học nhóm gần Thủ Đức?")

    assert [name for name, _ in events] == ["status", "places", "delta", "done"]
    assert [request.url.path for request in services.calls] == [
        "/api/areas",
        "/api/places",
        "/api/places/cafe-a/rating",
    ]
    assert dict(services.calls[1].url.params) == {
        "size": "6",
        "categoryId": "cafe",
        "areaId": "hcm-thu-duc",
        "attributeIds": "quiet-space",
    }
    assert all(request.headers["x-user-id"] == "viewer" for request in services.calls)
    assert re.findall(r"/places/[a-z-]+", final_text(events)) == ["/places/cafe-a"]
    assert [place["placeId"] for place in events[1][1]["places"]] == ["cafe-a"]
    assert events[-1] == ("done", {"usage": {"promptTokens": 40, "completionTokens": 15, "totalTokens": 55}})
    assert list(redis.values.values()) == [55]


def test_quota_rejects_before_any_llm_call(app_client, redis):
    redis.seed = 100
    model = FakeChat([])
    with app_client(model, chatbot_daily_token_budget=100) as client:
        assert turn(client, "Có quán nào yên tĩnh không?") == [("error", {"code": "QUOTA_EXCEEDED"})]
    assert not model.requests
    assert not redis.values and not redis.active


def test_daily_token_budget_defaults_to_150000_and_reads_env_override(monkeypatch):
    monkeypatch.delenv("CHATBOT_DAILY_TOKEN_BUDGET", raising=False)
    assert Settings().chatbot_daily_token_budget == 150_000
    monkeypatch.setenv("CHATBOT_DAILY_TOKEN_BUDGET", "175000")
    assert Settings().chatbot_daily_token_budget == 175_000


def test_usage_is_charged_on_failure_and_expires_at_utc_midnight(app_client, redis):
    model = FakeChat([tool("search_places", {}), ProviderError()])
    with app_client(model) as client:
        assert turn(client, "Có quán nào yên tĩnh không?")[-1] == ("error", {"code": "AI_PROVIDER_ERROR"})
    caller = sha256(b"viewer").hexdigest()
    now = datetime.now(UTC)
    key = f"chatbot:tokens:{caller}:{now.date()}"
    assert redis.values == {key: 20}
    assert redis.expiries[key] == (now + timedelta(days=1)).replace(hour=0, minute=0, second=0, microsecond=0)


def test_missing_key_and_missing_identity(app_client):
    with app_client() as client:
        assert turn(client, "Xin chào") == [("error", {"code": "AI_NOT_CONFIGURED"})]
        response = client.post("/api/chatbot/messages", json={"message": "Xin chào"})
        assert response.status_code == 401


def test_history_sanitizer_and_message_length(app_client):
    model = FakeChat([answer("Bạn cần tìm ở đâu?")])
    history = [
        {"role": "user", "text": "discarded old turn"},
        {"role": "tool", "text": "discarded tool"},
        {"role": "system", "text": "discarded system"},
        {"role": "assistant", "text": "discarded tool shape", "calls": []},
        {"role": "assistant", "text": "valid message"},
    ]
    with app_client(model, chatbot_history_turns=1, chatbot_history_text_limit=5, chatbot_message_limit=10) as client:
        assert turn(client, "a" * 11) == [("error", {"code": "INVALID_MESSAGE"})]
        assert turn(client, "Hỏi tiếp", history=history)[-1][0] == "done"
    assert [message.text for message in model.requests[0][0][1:]] == ["valid", "Hỏi tiếp"]


def test_history_hides_review_author_name_from_the_model(app_client):
    # NFR-10: the server's attribution answer comes back in client history and must not reach the LLM.
    model = FakeChat([answer("Bạn cần gì nữa?")])
    history = [
        {"role": "user", "text": "Minh An là bạn mình"},
        {"role": "assistant", "text": "Review này do Minh An viết. Bạn muốn xem thêm không?"},
    ]
    with app_client(model, chatbot_history_text_limit=200) as client:
        assert turn(client, "Hỏi tiếp", history=history)[-1][0] == "done"
    texts = [message.text for message in model.requests[0][0][1:]]
    assert texts[0] == "Minh An là bạn mình"
    assert "Minh An" not in texts[1] and "Bạn muốn xem thêm không?" in texts[1]
