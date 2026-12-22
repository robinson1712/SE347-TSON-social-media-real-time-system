"""Create scripted model replies and decode SSE data for acceptance assertions."""

import json
from typing import Any

from fastapi.testclient import TestClient

from app.llm.base import Message, Reply, ToolCall, Usage


def tool(name: str, args: Any) -> Reply:
    return Reply("fake-v1", Message("assistant", calls=(ToolCall(name, name, args),)), Usage(15, 5))


def answer(text: str) -> Reply:
    return Reply("fake-v1", Message("assistant", text), Usage(25, 10))


def turn(
    client: TestClient, message: str, caller: str = "viewer", history: list[Any] | None = None
) -> list[tuple[str, Any]]:
    response = client.post(
        "/api/chatbot/messages", json={"message": message, "history": history or []}, headers={"X-User-Id": caller}
    )
    assert response.status_code == 200
    assert response.headers["content-type"].startswith("text/event-stream")
    assert response.headers["x-accel-buffering"] == "no"
    return [
        (event.removeprefix("event: "), json.loads(data.removeprefix("data: ")))
        for frame in response.text.strip().split("\n\n")
        for event, data in [frame.split("\n", 1)]
    ]


def final_text(events: list[tuple[str, Any]]) -> str:
    return "".join(payload["text"] for event, payload in events if event == "delta")
