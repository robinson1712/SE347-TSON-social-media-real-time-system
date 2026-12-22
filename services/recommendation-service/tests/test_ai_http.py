import json
from contextlib import ExitStack
from unittest.mock import Mock

import httpx
import pytest

from app.ai import http
from app.ai.base import AiProviderError
from app.config import Settings

URL = "https://vendor.invalid/chat"
KEY = "private-api-key"
REVIEW = "private-review-content"
REPLY = {"answer": "ok"}


@pytest.fixture
def sleep(monkeypatch):
    mock = Mock()
    monkeypatch.setattr(http, "sleep", mock)
    return mock


@pytest.fixture
def call_vendor():
    with ExitStack() as stack:

        def call(*results):
            handler = Mock(side_effect=results)
            client = stack.enter_context(httpx.Client(transport=httpx.MockTransport(handler)))
            return handler, lambda: http.post_json(client, "Gemini", URL, {"x-goog-api-key": KEY}, {"review": REVIEW})

        yield call


def test_two_overload_responses_then_success(call_vendor, sleep):
    handler, post = call_vendor(httpx.Response(503), httpx.Response(503), httpx.Response(200, json=REPLY))

    assert post() == REPLY
    assert handler.call_count == 3
    first, second = [call.args[0] for call in sleep.call_args_list]
    assert 0.5 <= first <= 0.75
    assert 1.0 <= second <= 1.25


def test_exhausted_retries_raise_from_last_failure(call_vendor, sleep):
    last_response = httpx.Response(503, text=REVIEW)
    handler, post = call_vendor(httpx.Response(503), httpx.Response(503), last_response)

    with pytest.raises(AiProviderError, match=r"^Gemini request failed: HTTPStatusError$") as error:
        post()

    assert isinstance(error.value.__cause__, httpx.HTTPStatusError)
    assert error.value.__cause__.response is last_response
    assert handler.call_count == 3
    assert sleep.call_count == 2


@pytest.mark.parametrize("status", [400, 401, 403, 404])
def test_permanent_http_errors_do_not_retry(call_vendor, sleep, status):
    handler, post = call_vendor(httpx.Response(status))

    with pytest.raises(AiProviderError, match=r"^Gemini request failed: HTTPStatusError$"):
        post()

    assert handler.call_count == 1
    sleep.assert_not_called()


def test_invalid_json_does_not_retry(call_vendor, sleep):
    handler, post = call_vendor(httpx.Response(200, text="not json"))

    with pytest.raises(AiProviderError, match=r"^Gemini request failed: JSONDecodeError$") as error:
        post()

    assert isinstance(error.value.__cause__, json.JSONDecodeError)
    assert handler.call_count == 1
    sleep.assert_not_called()


@pytest.mark.parametrize("exception", [httpx.ReadTimeout, httpx.ConnectError])
def test_transport_failure_then_success(call_vendor, sleep, exception):
    handler, post = call_vendor(exception(REVIEW), httpx.Response(200, json=REPLY))

    assert post() == REPLY
    assert handler.call_count == 2
    sleep.assert_called_once()


@pytest.mark.parametrize("status", [429, 500, 502, 503, 504])
def test_retry_after_is_capped_at_two_seconds(call_vendor, sleep, status):
    handler, post = call_vendor(httpx.Response(status, headers={"Retry-After": "10"}), httpx.Response(200, json=REPLY))

    assert post() == REPLY
    assert handler.call_count == 2
    sleep.assert_called_once_with(2.0)


def test_retry_after_below_cap_is_honored(call_vendor, sleep):
    _, post = call_vendor(httpx.Response(429, headers={"Retry-After": "1.5"}), httpx.Response(200, json=REPLY))

    assert post() == REPLY
    sleep.assert_called_once_with(1.5)


def test_retry_logs_only_vendor_attempt_and_failure_kind(call_vendor, sleep, caplog):
    _, post = call_vendor(httpx.Response(503, text=REVIEW), httpx.ReadTimeout(REVIEW), httpx.Response(200, json=REPLY))

    assert post() == REPLY
    assert caplog.messages == ["Gemini retry attempt 2 after 503", "Gemini retry attempt 3 after ReadTimeout"]
    assert REVIEW not in caplog.text
    assert KEY not in caplog.text
    assert URL not in caplog.text


def test_retry_shrinks_timeouts_and_stops_when_backoff_will_not_fit(monkeypatch, sleep):
    clock = Mock(side_effect=[0, 9, 11, 17])
    monkeypatch.setattr(http, "monotonic", clock)
    handler = Mock(side_effect=[httpx.ReadTimeout("first"), httpx.Response(503, headers={"Retry-After": "10"})])
    with (
        httpx.Client(transport=httpx.MockTransport(handler), timeout=httpx.Timeout(8.0, connect=5.0)) as client,
        pytest.raises(AiProviderError, match=r"^Gemini request failed: HTTPStatusError$"),
    ):
        http.post_json(client, "Gemini", URL, {}, {})

    first, second = [call.args[0].extensions["timeout"] for call in handler.call_args_list]
    assert first["read"] == 8.0
    assert second["read"] < first["read"]
    assert second["connect"] < first["connect"]
    assert sum(second.values()) <= 6.5
    sleep.assert_called_once()


def test_read_timeout_default_and_environment_override(monkeypatch):
    monkeypatch.delenv("AI_READ_TIMEOUT", raising=False)
    assert Settings().ai_read_timeout == 8.0

    monkeypatch.setenv("AI_READ_TIMEOUT", "6.5")
    with http.make_client(Settings()) as client:
        assert client.timeout.read == 6.5
