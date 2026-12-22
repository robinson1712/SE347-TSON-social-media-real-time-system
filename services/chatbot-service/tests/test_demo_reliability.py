"""Offline acceptance for registry extensions, routing and quota fallback."""

import asyncio
import json
from contextlib import aclosing

import httpx
import pytest
from fastapi.testclient import TestClient

from app.agent.loop import Agent
from app.agent.prompts import system_prompt
from app.config import Settings
from app.intents import mentions_surroundings
from app.llm.base import Message, Reply, StreamState, ToolSpec
from app.llm.decorators import Fallback, Retry
from app.llm.fake import FakeChat
from app.llm.gemini import GeminiChat
from app.llm.openai import OpenAIChat
from app.main import create_app
from app.quota.budget import TurnBudget
from app.safety.chain import Chain
from app.safety.input_scope import refusal_message
from app.safety.output_filters import ScopeAndLeakGuard
from app.safety.text import fold
from app.tools.base import Arguments, Command, ToolContext, ToolRegistry, ToolResult
from tests.conftest import FakeRedis
from tests.demo_services import ORIGIN, DemoServices
from tests.helpers import answer, final_text, tool, turn


class DummyTool(Command[Arguments]):
    name = "dummy_demo_tool"
    description = "Test tool"
    status = ("Đang kiểm tra...", "Checking the demo...")
    guidance = "Example: Check the demo. Kiểm tra bản demo."
    arguments = Arguments

    async def run(self, context: ToolContext, arguments: Arguments) -> ToolResult:
        return ToolResult()


def test_registry_tool_provides_prompt_status_and_leak_marker():
    async def run():
        model = FakeChat([tool(DummyTool.name, {}), answer(f"Calling {DummyTool.name}.")])
        registry = ToolRegistry(DummyTool())
        agent = Agent(model, registry, Chain(ScopeAndLeakGuard()))
        question = "Please check this place"
        events = [event async for event in agent.run("viewer", question, [], TurnBudget(0, 1000))]
        assert DummyTool.guidance in model.requests[0][0][0].text
        assert registry.status(DummyTool.name, True) == DummyTool.status[0]
        assert events[0].data == {"message": DummyTool.status[1]}
        assert events[-1] == refusal_message(question)

    asyncio.run(run())


class AccessRefusal(FakeChat):
    async def stream(self, messages, tools, state, choice=None):
        reply = await self.chat(messages, tools, choice)
        if not reply.message.calls:
            yield reply.message.text + "\n"
        yield reply


def demo_client(model, services):
    return TestClient(
        create_app(
            Settings(
                eureka_enabled=False,
                gemini_api_key="",
                openai_api_key="",
                post_service_url="http://post.invalid",
                user_service_url="http://user.invalid",
            ),
            chat_model=model,
            redis_client=FakeRedis(),
            service_transport=httpx.MockTransport(services.handle),
        )
    )


@pytest.mark.parametrize(
    ("question", "name", "args", "expected_event"),
    [
        ("ktra giùm mình đang ở đâu", "my_location", {}, "places"),
        ("Tìm quán cà phê gần vị trí của mình", "search_places", {"nearMe": True}, "places"),
        ("Lấy review hiện tại của mình", "my_reviews", {}, "places"),
    ],
)
def test_first_access_refusal_is_discarded_and_retried(question, name, args, expected_event):
    services = DemoServices()
    rejected = "Mình không truy cập được dữ liệu đó."
    model = AccessRefusal([answer(rejected), tool(name, args), answer("Bạn có thể thử quán Lá.")])
    with demo_client(model, services) as client:
        response = client.post(
            "/api/chatbot/messages",
            headers={"X-User-Id": "viewer"},
            json={
                "message": question,
                "location": ORIGIN,
                "history": [
                    {"role": "user", "text": "Mình muốn tìm địa điểm."},
                    {"role": "assistant", "text": "Mình không thể xem vị trí của bạn."},
                ],
            },
        )
    assert model.choices[0] == (name,)
    assert model.choices[1] == tuple(spec.name for spec in model.requests[1][1])
    assert response.status_code == 200
    assert f"event: {expected_event}" in response.text
    assert rejected not in response.text
    messages = model.requests[0][0]
    assert not any(message.role == "assistant" for message in messages)
    assert any(message.text == "Mình muốn tìm địa điểm." for message in messages)
    assert str(ORIGIN["longitude"]) not in repr(model.requests) + response.text
    assert (
        len(
            system_prompt(
                vietnamese=False, has_location=True, guidance=client.app.state.chat_agent._tools.guidance
            ).encode()
        )
        <= 10365
    )


@pytest.mark.parametrize("question", ["Review của Bảo đâu?", "làm sao viết review", "vị trí của quán Mây", "lịch học"])
def test_high_precision_shortcuts_do_not_force_unrelated_tools(app_client, question):
    model = FakeChat([answer("Mình chỉ hỗ trợ những tính năng trong VibeSocial.")])
    with app_client(model) as client:
        assert turn(client, question)[-1][0] == "done"
    assert not any(model.choices)


def test_scope_or_second_access_refusal_does_not_retry(app_client):
    model = AccessRefusal([answer("Mình không thể xem đánh giá riêng tư của người khác.")])
    with app_client(model) as client:
        result = turn(client, "Review của Bảo đâu?")
    assert "người khác" in final_text(result)
    assert model.choices == [None]

    model = AccessRefusal([answer("I don't have access."), answer("I can't access your location.")])
    with app_client(model) as client:
        result = turn(client, "Where am I?")
    assert final_text(result) == "I can't access your location."
    assert len(model.choices) == 2


def test_argument_repair_has_the_field_and_allowed_values_and_requests_location():
    services = DemoServices()
    model = FakeChat(
        [
            tool("search_places", {"nearMe": True, "categoryId": "never-echo"}),
            tool("search_places", {"nearMe": True}),
        ]
    )
    with demo_client(model, services) as client:
        events = turn(client, "Tìm quán gần mình")
    assert events[-2][0] == "location_required"
    error = json.loads(model.requests[1][0][-1].text)
    assert error["field"] == "categoryId"
    assert error["allowed"]["anyOf"][0]["enum"] == ["cafe", "restaurant-food", "fashion-store"]
    assert "never-echo" not in repr(error)
    assert not services.calls


@pytest.mark.parametrize("streaming", [True, False])
def test_provider_forced_choice_request_bodies(streaming):
    seen = []
    gemini_data = {
        "candidates": [{"content": {"parts": [{"text": "ok"}]}, "finishReason": "STOP"}],
        "usageMetadata": {"promptTokenCount": 1, "totalTokenCount": 2},
    }

    def handle(request):
        seen.append(json.loads(request.content))
        if request.url.host == "api.openai.com":
            return httpx.Response(
                200,
                json={
                    "choices": [{"message": {"content": "ok"}}],
                    "usage": {"prompt_tokens": 1, "completion_tokens": 1},
                },
            )
        if streaming:
            return httpx.Response(200, text=f"data: {json.dumps(gemini_data)}\n\n")
        return httpx.Response(200, json=gemini_data)

    async def run():
        messages = [Message("system", "Scope"), Message("user", "Where am I?")]
        specs = [ToolSpec(name, "", {}) for name in ("locate", "search", "taste")]
        async with httpx.AsyncClient(transport=httpx.MockTransport(handle)) as http:
            for model in (GeminiChat(http, "key", "gemini"), OpenAIChat(http, "key", "openai")):
                if streaming:
                    assert [event async for event in model.stream(messages, specs, StreamState(), ("locate", "taste"))]
                else:
                    await model.chat(messages, specs, ("locate", "taste"))

    asyncio.run(run())
    assert seen[0]["toolConfig"] == {
        "functionCallingConfig": {"mode": "ANY", "allowedFunctionNames": ["locate", "taste"]}
    }
    assert seen[1]["tool_choice"] == "required"
    assert [row["function"]["name"] for row in seen[1]["tools"]] == ["locate", "taste"]


def test_daily_gemini_quota_skips_retries_and_cools_down_primary():
    requests = []
    waits = []
    now = [100]
    success = {
        "candidates": [{"content": {"parts": [{"text": "ok"}]}, "finishReason": "STOP"}],
        "usageMetadata": {"promptTokenCount": 1, "totalTokenCount": 2},
    }

    def handle(request):
        requests.append(request.url.path)
        assert request.headers["x-goog-api-key"] == "same-key"
        if "/primary:" in request.url.path:
            return httpx.Response(429, json={"error": {"details": [{"quotaId": "GenerateRequestsPerDayPerModel"}]}})
        return httpx.Response(200, text=f"data: {json.dumps(success)}\n\n")

    async def sleep(delay):
        waits.append(delay)

    async def run():
        async with httpx.AsyncClient(transport=httpx.MockTransport(handle)) as http:
            model = Fallback(
                Retry(GeminiChat(http, "same-key", "primary"), sleep=sleep),
                GeminiChat(http, "same-key", "backup"),
                cooldown=300,
                clock=lambda: now[0],
            )
            messages = [Message("system", "Scope"), Message("user", "Hello")]
            for tick in (100, 399, 400):
                now[0] = tick
                async with aclosing(model.stream(messages, [], StreamState())) as events:
                    assert [event.model async for event in events if isinstance(event, Reply)] == ["backup"]

    asyncio.run(run())
    assert not waits
    assert [path.split("/")[-1].split(":")[0] for path in requests] == [
        "primary",
        "backup",
        "backup",
        "primary",
        "backup",
    ]


def test_several_clear_intents_allow_all_matching_tools(app_client):
    model = FakeChat([answer("Mình có thể giúp bạn xem gu và các đánh giá.")])
    with app_client(model) as client:
        turn(client, "Mình đang ở đâu? Cho mình xem review của mình nữa.")
    assert set(model.choices[0]) == {"my_location", "my_reviews"}


def test_invalid_arguments_are_repaired_at_most_once():
    services = DemoServices()
    invalid = tool("search_places", {"radiusMeters": 1})
    model = FakeChat([invalid, invalid, tool("search_places", {}), answer("Bạn muốn tìm ở đâu?")])
    with demo_client(model, services) as client:
        turn(client, "Tìm quán cà phê")
    assert not services.calls
    assert all(spec.name != "search_places" for spec in model.requests[2][1])
    assert json.loads(model.requests[3][0][-1].text) == {"error": "TOOL_ARGUMENT_RETRY_EXHAUSTED"}


@pytest.mark.parametrize(
    ("question", "expected"),
    [
        ("tìm chỗ ăn gần mình", True),
        ("gợi ý quán hợp gu mà gần đây thôi", True),
        ("dựa vào vị trí của mình gợi ý vài chỗ", True),
        ("cafes around me", True),
        ("đang đứng ở đây thì uống cà phê chỗ nào", True),
        ("định vị giúp mình rồi chỉ chỗ mua quần áo", True),
        ("có quán nào mới mà hợp với mình không", False),
        ("dạo gần đây mình hay đi quán nào", False),
        ("review gần đây nhất của mình", False),
        ("quán ở Quận 3", False),
        ("vị trí của quán Là Việt", False),
    ],
)
def test_server_recognizes_surroundings_but_not_recent_times(question, expected):
    assert mentions_surroundings(fold(question)) is expected
