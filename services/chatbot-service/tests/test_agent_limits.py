"""Bound agent steps even when the provider keeps asking for tools."""

import json

from app.llm.base import Message, Reply, ToolCall
from app.llm.fake import FakeChat
from tests.helpers import answer, final_text, tool, turn


def searches(services):
    return [call for call in services.calls if call.url.path == "/api/places"]


def test_repeated_tool_choices_stop_after_four_steps(app_client, services):
    model = FakeChat([tool("search_places", {})] * 4 + [answer("Thử Mây.")])
    with app_client(model) as client:
        events = turn(client, "Tìm quán")
    assert len(model.requests) == 5 and len(searches(services)) == 4
    assert model.requests[-1][1] == []
    assert final_text(events) == "Thử Mây."
    assert events[-1] == ("done", {"usage": {"promptTokens": 85, "completionTokens": 30, "totalTokens": 115}})


def test_final_tool_free_call_checks_budget(app_client):
    model = FakeChat([tool("search_places", {})] * 4)
    with app_client(model, chatbot_daily_token_budget=80) as client:
        events = turn(client, "Tìm quán")
    assert len(model.requests) == 4
    assert events[-1] == ("error", {"code": "QUOTA_EXCEEDED"})


def test_tool_errors_and_call_limit_preserve_other_results(app_client, services):
    calls = (
        ToolCall("invalid", "search_places", []),
        *(ToolCall(str(index), "search_places", {}) for index in range(1, 5)),
    )
    model = FakeChat([Reply("fake", Message("assistant", calls=calls)), answer("Thử Mây.")])
    with app_client(model) as client:
        events = turn(client, "Tìm quán")
    assert [name for name, _ in events] == ["status"] * 4 + ["places"] * 3 + ["delta", "done"]
    assert len(searches(services)) == 3
    tool_messages = [message for message in model.requests[-1][0] if message.tool_call]
    assert [message.tool_call for message in tool_messages] == list(calls)
    assert json.loads(tool_messages[0].text)["error"] == "INVALID_TOOL_ARGUMENTS"
    assert json.loads(tool_messages[-1].text) == {"error": "TOO_MANY_TOOL_CALLS"}
