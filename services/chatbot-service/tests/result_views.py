"""How a tool result is presented, under one name each.

`test_tool_presentation.py` holds the expected bytes. A refactor that moves this behaviour edits this file and leaves
the expectations untouched.
"""

from app.tools.base import ToolResult
from app.tools.my_location import MyLocationResult
from app.tools.my_reviews import MyReviewsResult

__all__ = ["MyLocationResult", "MyReviewsResult", "ToolResult"]


def model_text(result: ToolResult) -> str:
    return result.view.model_text()


def event_payload(result: ToolResult) -> dict:
    return result.view.event_payload()


def server_answer(result: ToolResult, vietnamese: bool, question: str) -> str | None:
    return result.view.server_answer(vietnamese, question)


def shows_event(result: ToolResult, *, standalone: bool) -> bool:
    return result.view.shows_event(standalone=standalone)
