import json
import os
from concurrent.futures import ThreadPoolExecutor
from unittest.mock import Mock

import httpx
import pytest
from fastapi.testclient import TestClient

from app import main
from app.ai import privacy_prompt
from app.ai.base import AiProviderError
from app.ai.gemini import BASE_URL as GEMINI_URL
from app.ai.openai import BASE_URL as OPENAI_URL
from app.config import Settings

URL = "/api/recommendations/review-assist/privacy"
CONTENT = "Cà phê ngon. Mình là nhân viên ca tối ở đây nên biết rõ."
HARMLESS_REVIEW = "Cà phê ngon, không gian yên tĩnh."
WORKPLACE_HINT = {"kind": "WORKPLACE", "evidence": "Mình là nhân viên ca tối ở đây"}
HEADERS = {"X-User-Id": "caller-id", "X-User-Name": "Caller Name", "X-User-Email": "caller@example.test"}


class FakeIdentityHintDetector:
    configured = True

    def __init__(self):
        self.detect = Mock(return_value=json.dumps({"hints": [WORKPLACE_HINT]}))


@pytest.fixture
def app_factory(monkeypatch):
    def unexpected_db_session():
        pytest.fail("The privacy route must not open a DB session")

    monkeypatch.setattr(main.migrations, "upgrade_to_head", Mock())
    monkeypatch.setattr(main, "make_session_factory", Mock(return_value=unexpected_db_session))
    return lambda: main.create_app(Settings(eureka_enabled=False, kafka_enabled=False))


@pytest.fixture
def harness(app_factory, monkeypatch):
    detector = FakeIdentityHintDetector()
    monkeypatch.setattr(main, "build_identity_hint_detector", Mock(return_value=detector))
    with TestClient(app_factory()) as client:
        yield client, detector


def post_privacy(client, content=CONTENT, visibility="FRIENDS", headers=HEADERS):
    return client.post(URL, json={"content": content, "visibility": visibility}, headers=headers)


def test_friends_review_returns_workplace_hint_and_sends_only_content(harness):
    client, detector = harness

    response = post_privacy(client)

    assert response.status_code == 200
    assert response.headers["Cache-Control"] == "private, no-store"
    assert response.json()["success"] is True
    assert response.json()["data"] == [WORKPLACE_HINT]
    detector.detect.assert_called_once_with(CONTENT)


@pytest.mark.parametrize("configured", [True, False])
def test_public_review_skips_the_provider(harness, configured):
    client, detector = harness
    detector.configured = configured

    response = post_privacy(client, visibility="PUBLIC")

    assert response.status_code == 200
    assert response.json()["data"] == []
    detector.detect.assert_not_called()


def test_drops_inexact_and_blank_quotes_and_maps_unknown_kinds(harness):
    client, detector = harness
    detector.detect.return_value = json.dumps(
        {
            "hints": [
                {"kind": "WORKPLACE", "evidence": "mình là nhân viên ca tối ở đây"},
                {"kind": "WORKPLACE", "evidence": " Cà phê ngon"},
                {"kind": "SCHEDULE", "evidence": " "},
                {"kind": "NEW_KIND", "evidence": WORKPLACE_HINT["evidence"]},
                None,
            ]
        }
    )

    response = post_privacy(client)

    assert response.status_code == 200
    assert response.json()["data"] == [{**WORKPLACE_HINT, "kind": "OTHER"}]


def test_limits_the_number_of_valid_hints(harness):
    client, detector = harness
    quotes = [f"ca số {index}" for index in range(6)]
    hints = [{"kind": "SCHEDULE", "evidence": quote} for quote in quotes]
    detector.detect.return_value = json.dumps({"hints": hints})

    response = post_privacy(client, content=", ".join(quotes))

    assert response.status_code == 200
    assert response.json()["data"] == hints[:5]


@pytest.mark.parametrize("invalid_reply", ["not JSON", '{"hints": false}', '{"aspects": []}', '{"hints": [NaN]}'])
def test_invalid_provider_output_returns_502_and_is_not_cached(harness, invalid_reply):
    client, detector = harness
    detector.detect.side_effect = [invalid_reply, detector.detect.return_value]

    response = post_privacy(client)

    assert response.status_code == 502
    assert response.json()["message"] == "Phản hồi cảnh báo từ AI không hợp lệ"
    assert "data" not in response.json()
    assert post_privacy(client).json()["data"] == [WORKPLACE_HINT]


def test_provider_failure_returns_502(harness):
    client, detector = harness
    detector.detect.side_effect = AiProviderError("provider details")

    response = post_privacy(client)

    assert response.status_code == 502
    assert response.json()["message"] == "Không thể lấy cảnh báo lộ danh tính từ AI"
    assert "data" not in response.json()


def test_missing_api_key_returns_503_without_calling_provider(harness):
    client, detector = harness
    detector.configured = False

    response = post_privacy(client)

    assert response.status_code == 503
    assert response.json()["message"] == "AI chưa được cấu hình"
    assert "data" not in response.json()
    detector.detect.assert_not_called()


def test_same_content_reuses_empty_result_across_callers(harness):
    client, detector = harness
    detector.detect.return_value = '{"hints": []}'

    first = post_privacy(client, content=HARMLESS_REVIEW)
    second = post_privacy(client, content=HARMLESS_REVIEW, headers={"X-User-Id": "another-caller"})

    assert first.status_code == second.status_code == 200
    assert first.json()["data"] == second.json()["data"] == []
    detector.detect.assert_called_once_with(HARMLESS_REVIEW)


def test_concurrent_requests_share_detection(harness):
    client, detector = harness

    with ThreadPoolExecutor(max_workers=2) as executor:
        requests = [executor.submit(post_privacy, client) for _ in range(2)]
        responses = [request.result() for request in requests]

    assert [response.json()["data"] for response in responses] == [[WORKPLACE_HINT], [WORKPLACE_HINT]]
    detector.detect.assert_called_once_with(CONTENT)


def test_requires_gateway_identity(harness):
    client, detector = harness

    assert post_privacy(client, headers={}).status_code == 401
    detector.detect.assert_not_called()


@pytest.mark.parametrize(
    "body",
    [
        {"content": CONTENT, "visibility": "PRIVATE"},
        {"visibility": "FRIENDS"},
        {"content": 123, "visibility": "FRIENDS"},
        {"content": CONTENT, "visibility": "FRIENDS", "userId": "caller-id"},
        {"content": "a" * 4001, "visibility": "FRIENDS"},
    ],
)
def test_rejects_invalid_request_body(harness, body):
    client, detector = harness

    assert client.post(URL, json=body, headers=HEADERS).status_code == 400
    detector.detect.assert_not_called()


def test_friends_review_rejects_invalid_unicode_before_calling_ai(harness):
    client, detector = harness

    response = client.post(
        URL,
        content=rb'{"content":"\ud800","visibility":"FRIENDS"}',
        headers={**HEADERS, "Content-Type": "application/json"},
    )

    assert response.status_code == 400
    detector.detect.assert_not_called()


@pytest.mark.parametrize("provider", ["gemini", "openai"])
def test_configured_adapter_sends_only_the_review_as_user_data(app_factory, monkeypatch, provider):
    monkeypatch.setenv("AI_PROVIDER", provider)
    monkeypatch.setenv(f"{provider.upper()}_API_KEY", "test-key")
    settings = Settings()
    raw = json.dumps({"hints": [WORKPLACE_HINT]})

    def vendor(request):
        body = json.loads(request.content)
        assert request.method == "POST"
        assert all(value not in json.dumps(body) for value in HEADERS.values())
        if provider == "gemini":
            assert str(request.url) == f"{GEMINI_URL}/models/{settings.gemini_chat_model}:generateContent"
            assert request.headers["x-goog-api-key"] == "test-key"
            assert body["systemInstruction"]["parts"] == [{"text": privacy_prompt.SYSTEM}]
            assert body["contents"] == [{"role": "user", "parts": [{"text": CONTENT}]}]
            assert body["generationConfig"]["responseSchema"]["required"] == ["hints"]
            return httpx.Response(200, json={"candidates": [{"content": {"parts": [{"text": raw}]}}]})
        assert str(request.url) == f"{OPENAI_URL}/chat/completions"
        assert request.headers["authorization"] == "Bearer test-key"
        assert body["messages"] == [
            {"role": "system", "content": privacy_prompt.SYSTEM},
            {"role": "user", "content": CONTENT},
        ]
        assert body["response_format"] == {"type": "json_object"}
        return httpx.Response(200, json={"choices": [{"message": {"content": raw}}]})

    vendor_call = Mock(side_effect=vendor)
    ai_client = httpx.Client(transport=httpx.MockTransport(vendor_call))
    monkeypatch.setattr(main, "make_client", Mock(return_value=ai_client))
    with TestClient(app_factory()) as client:
        response = post_privacy(client)

    assert response.status_code == 200
    assert response.json()["data"] == [WORKPLACE_HINT]
    vendor_call.assert_called_once()


@pytest.fixture
def live_client(app_factory, monkeypatch):
    monkeypatch.setenv("AI_PROVIDER", "gemini")
    with TestClient(app_factory()) as client:
        yield client


@pytest.mark.live
@pytest.mark.skipif(not os.environ.get("GEMINI_API_KEY", "").strip(), reason="GEMINI_API_KEY is not set")
def test_live_gemini_flags_employee_detail(live_client):
    response = post_privacy(live_client)

    assert response.status_code == 200
    assert any("nhân viên" in hint["evidence"] for hint in response.json()["data"])


@pytest.mark.live
@pytest.mark.skipif(not os.environ.get("GEMINI_API_KEY", "").strip(), reason="GEMINI_API_KEY is not set")
def test_live_gemini_returns_no_hints_for_harmless_review(live_client):
    response = post_privacy(live_client, content=HARMLESS_REVIEW)

    assert response.status_code == 200
    assert response.json()["data"] == []
