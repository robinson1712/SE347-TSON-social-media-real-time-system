"""Verify provider Decorators, NFR-06 logging and the Gemini/OpenAI wire formats."""

import asyncio
import json
import logging

import httpx
import pytest

from app.llm.base import Message, ProviderError, ToolSpec, Usage
from app.llm.decorators import CostTracking, Fallback, Retry
from app.llm.fake import FakeChat
from app.llm.gemini import GeminiChat
from app.llm.openai import OpenAIChat
from tests.helpers import answer, tool, turn


def test_fallback_recovers_and_two_provider_failures_emit_ai_provider_error(app_client):
    primary = FakeChat([ProviderError()])
    fallback = FakeChat([answer("Có thể giúp bạn tìm quán.")])
    with app_client(Fallback(Retry(primary), Retry(fallback))) as client:
        assert turn(client, "Tìm quán")[-1][0] == "done"
    assert len(primary.requests) == len(fallback.requests) == 1

    broken = Fallback(FakeChat([ProviderError()]), FakeChat([ProviderError()]))
    with app_client(broken) as client:
        assert turn(client, "Tìm quán") == [("error", {"code": "AI_PROVIDER_ERROR"})]


def test_provider_http_timeout_marks_timed_out_and_emits_ai_timeout(app_client):
    def handle(_request):
        raise httpx.ReadTimeout("slow provider")

    async def execute():
        async with httpx.AsyncClient(transport=httpx.MockTransport(handle)) as http:
            await GeminiChat(http, "example", "gemini").chat([Message("system", "instructions")], [])

    with pytest.raises(ProviderError) as failure:
        asyncio.run(execute())
    assert failure.value.transient and failure.value.timed_out

    with app_client(FakeChat([failure.value])) as client:
        assert turn(client, "Tìm quán") == [("error", {"code": "AI_TIMEOUT"})]


def test_retry_only_on_transient_errors():
    retryable = FakeChat([ProviderError(transient=True), answer("OK")])
    assert asyncio.run(Retry(retryable, delay=0).chat([], [])).message.text == "OK"
    assert len(retryable.requests) == 2

    permanent = FakeChat([ProviderError(), answer("unused")])
    with pytest.raises(ProviderError):
        asyncio.run(Retry(permanent, delay=0).chat([], []))
    assert len(permanent.requests) == 1


@pytest.mark.parametrize(
    ("status", "retry_after", "expected_wait"),
    [(429, "4", 4), (429, "0", 0), (429, "Thu, 31 Dec 2099 23:59:59 GMT", 8), (429, "invalid", 1), (None, None, 1)],
    ids=["header-seconds", "header-zero", "header-http-date", "invalid-header", "network-error"],
)
def test_retry_waits_for_retry_after_then_succeeds(status, retry_after, expected_wait):
    waits = []
    requests = []

    def handle(request):
        requests.append(request)
        if len(requests) == 1:
            if status is None:
                raise httpx.ConnectError("offline")
            headers = {"Retry-After": retry_after} if retry_after is not None else {}
            return httpx.Response(status, headers=headers)
        return httpx.Response(
            200,
            json={"candidates": [{"content": {"parts": [{"text": "OK"}]}}], "usageMetadata": {"promptTokenCount": 1}},
        )

    async def sleep(delay):
        waits.append(delay)

    async def execute():
        async with httpx.AsyncClient(transport=httpx.MockTransport(handle)) as http:
            provider = Retry(GeminiChat(http, "example", "gemini"), sleep=sleep)
            return await provider.chat([Message("system", "instructions")], [])

    assert asyncio.run(execute()).message.text == "OK"
    assert len(requests) == 2
    assert waits == [expected_wait]


@pytest.mark.parametrize("retry_after,expected_waits", [(None, [1, 2]), ("60", [8, 7])])
def test_retry_stops_after_three_attempts_with_bounded_waits(retry_after, expected_waits):
    waits = []
    statuses = iter([408, 503, 429])

    def handle(_request):
        headers = {"Retry-After": retry_after} if retry_after is not None else {}
        return httpx.Response(next(statuses), headers=headers)

    async def sleep(delay):
        waits.append(delay)

    async def execute():
        async with httpx.AsyncClient(transport=httpx.MockTransport(handle)) as http:
            provider = Retry(GeminiChat(http, "example", "gemini"), sleep=sleep)
            await provider.chat([Message("system", "instructions")], [])

    with pytest.raises(ProviderError) as failure:
        asyncio.run(execute())
    assert failure.value.status_code == 429
    assert waits == expected_waits


def test_retry_does_not_retry_http_400_and_drops_provider_body():
    requests = []

    def handle(request):
        requests.append(request)
        return httpx.Response(400, text="private provider body", headers={"Retry-After": "4"})

    async def sleep(_delay):
        pytest.fail("400 must not be retried")

    async def execute():
        async with httpx.AsyncClient(transport=httpx.MockTransport(handle)) as http:
            provider = Retry(GeminiChat(http, "example", "gemini"), sleep=sleep)
            await provider.chat([Message("system", "instructions")], [])

    with pytest.raises(ProviderError) as failure:
        asyncio.run(execute())
    assert failure.value.status_code == 400
    assert not failure.value.transient
    assert failure.value.__context__ is None
    assert "private provider body" not in repr(failure.value)
    assert len(requests) == 1


@pytest.mark.parametrize(
    ("payload", "error"),
    [
        ({"candidates": []}, "Gemini returned no candidates"),
        ({"promptFeedback": {"blockReason": "SAFETY"}}, "Gemini blocked the prompt"),
        ({"candidates": [{"finishReason": "SAFETY", "content": {"parts": [{"text": "private"}]}}]}, "usable content"),
        ({"candidates": [{"content": {"parts": [{"text": "hidden", "thought": True}]}}]}, "usable content"),
    ],
)
def test_gemini_blocked_or_empty_response_is_a_permanent_provider_error(payload, error):
    async def execute():
        transport = httpx.MockTransport(lambda _: httpx.Response(200, json=payload))
        async with httpx.AsyncClient(transport=transport) as http:
            await GeminiChat(http, "example", "gemini").chat([Message("system", "instructions")], [])

    with pytest.raises(ProviderError, match=error) as failure:
        asyncio.run(execute())
    assert not failure.value.transient


def test_router_logs_only_provider_error_class_and_http_status(app_client, caplog):
    model = FakeChat([ProviderError("private provider error", status_code=429)])
    with app_client(model) as client:
        assert turn(client, "private prompt") == [("error", {"code": "AI_PROVIDER_ERROR"})]
    records = [record for record in caplog.records if record.name == "app.chat.router"]
    assert [record.getMessage() for record in records] == ["Chat turn unavailable (ProviderError, status=429)"]
    assert records[0].exc_info is None


def test_fallback_keeps_the_provider_that_started_the_tool_followup(app_client):
    primary = FakeChat([tool("search_places", {}), answer("Thử Mây.")])
    secondary = FakeChat([])
    with app_client(Fallback(primary, secondary)) as client:
        assert turn(client, "Tìm quán")[-1][0] == "done"
    assert len(primary.requests) == 2 and not secondary.requests

    primary = FakeChat([ProviderError()])
    secondary = FakeChat([tool("search_places", {}), answer("Thử Mây.")])
    with app_client(Fallback(primary, secondary)) as client:
        assert turn(client, "Tìm quán")[-1][0] == "done"
    assert len(primary.requests) == 1 and len(secondary.requests) == 2


def test_cost_tracking_logs_usage_and_no_message_text(caplog):
    model = CostTracking(FakeChat([answer("private answer")]), {"fake-v1": (1, 2)})
    with caplog.at_level(logging.INFO, logger="app.llm.decorators"):
        asyncio.run(model.chat([Message("user", "private prompt"), Message("tool", "private review")], []))
    assert "model=fake-v1 prompt_tokens=25 completion_tokens=10 estimated_cost_usd=0.00004500" in caplog.text
    assert "private" not in caplog.text


def test_gemini_replays_signed_parts_and_fallback_translates_them_to_openai():
    signed = {"functionCall": {"name": "search_places", "args": {}, "id": "gemini-call"}, "thoughtSignature": "opaque"}
    requests = []

    def handle(request):
        body = json.loads(request.content)
        requests.append(body)
        if request.url.host == "api.openai.com":
            assert "thoughtSignature" not in request.content.decode()
            return httpx.Response(
                200,
                json={
                    "choices": [{"message": {"content": "Mây"}}],
                    "usage": {"prompt_tokens": 31, "completion_tokens": 2},
                },
            )
        assert request.headers["x-goog-api-key"] == "example"
        if len(requests) == 1:
            return httpx.Response(
                200,
                json={
                    "candidates": [{"content": {"parts": [signed]}}],
                    "usageMetadata": {"promptTokenCount": 24, "totalTokenCount": 36},
                },
            )
        return httpx.Response(503)

    async def execute():
        async with httpx.AsyncClient(transport=httpx.MockTransport(handle)) as http:
            provider = Fallback(
                GeminiChat(http, "example", "gemini-3.5-flash-lite"), OpenAIChat(http, "example", "gpt")
            )
            messages = [Message("system", "instructions"), Message("user", "Tìm quán")]
            tools = [ToolSpec("search_places", "search", {"type": "object"})]
            first = await provider.chat(messages, tools)
            assert first.usage == Usage(24, 12)
            messages.extend([first.message, Message("tool", '{"places":[]}', tool_call=first.message.calls[0])])
            assert (await provider.chat(messages, tools)).message.text == "Mây"

    asyncio.run(execute())
    assert requests[1]["contents"][-2]["parts"] == [signed]
    function_response = requests[1]["contents"][-1]["parts"][0]["functionResponse"]
    assert function_response == {"id": "gemini-call", "name": "search_places", "response": {"places": []}}
    assert requests[2]["messages"][-1] == {"role": "tool", "tool_call_id": "gemini-call", "content": '{"places":[]}'}
