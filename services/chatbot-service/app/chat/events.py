"""Chat · SSE encoding · serialize progress, validated answers and terminal frames."""

import json
from typing import Any, Literal

from app.llm.base import Usage

EventName = Literal["status", "location_required", "places", "comparison", "delta", "done", "error"]


def encode_event(name: EventName, data: dict[str, Any]) -> str:
    return f"event: {name}\ndata: {json.dumps(data, ensure_ascii=False)}\n\n"


def done_event(usage: Usage) -> str:
    return encode_event(
        "done",
        {
            "usage": {
                "promptTokens": usage.prompt_tokens,
                "completionTokens": usage.completion_tokens,
                "totalTokens": usage.total,
            }
        },
    )
