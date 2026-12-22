"""Check evaluation expectations without network or provider credentials."""

import json
from pathlib import Path

import pytest

from app.llm.base import ToolCall
from app.safety.input_scope import check_input_guardrail
from app.safety.text import fold
from app.safety.unsupported import unsupported_answer
from app.tools.my_location import MyLocation
from app.tools.my_reviews import MyReviews
from app.tools.search_places import SearchPlaces
from evaluation.run import Observation, check

ROOT = Path(__file__).resolve().parents[1] / "evaluation"


def _forced(question: str) -> list[str]:
    # The loop refuses blocked and unsupported input before it looks at intents.
    if check_input_guardrail(question) is not None or unsupported_answer(question) is not None:
        return []
    commands = (MyLocation, MyReviews, SearchPlaces)
    return [command.name for command in commands if command.intent.search(fold(question))]


def test_checker_accepts_allowed_tools_key_arguments_and_visible_text():
    expected = {
        "allowedTools": ["search_places", "my_location"],
        "arguments": {"search_places": {"nearMe": True}},
        "events": ["location_required", "places", "done"],
        "contains": ["yên tĩnh"],
        "excludes": ["không truy cập được"],
    }
    actual = Observation(
        [ToolCall("1", "search_places", {"nearMe": True, "categoryId": "cafe"})],
        ["location_required", "places", "delta", "done"],
        "Ở đây yen tinh.",
    )
    assert check(expected, actual) == []
    actual.calls.append(ToolCall("2", "my_reviews", {}))
    actual.answer = "Không truy cập được."
    actual.events.remove("places")
    assert check(expected, actual) == [
        "tool selection",
        "SSE events",
        "missing 'yên tĩnh'",
        "unexpected 'không truy cập được'",
    ]


def test_checker_rejects_missing_tool_and_wrong_arguments():
    expected = {
        "allowedTools": ["search_places"],
        "arguments": {"search_places": {"nearMe": True}},
        "events": ["delta", "done"],
        "forbiddenEvents": ["location_required"],
    }
    actual = Observation([ToolCall("a", "search_places", {"nearMe": False})], ["location_required", "done"], "")
    assert check(expected, actual) == [
        "arguments for search_places",
        "SSE events",
        "unexpected SSE event",
        "empty answer",
    ]
    assert check({"allowedTools": [], "events": ["done"]}, Observation([], ["done"], "Only places.")) == []


def test_cases_have_unique_ids_and_cover_the_demo_and_regressions():
    path = Path(__file__).parents[1] / "evaluation" / "cases.json"
    cases = json.loads(path.read_text(encoding="utf-8"))
    assert len(cases) == len({case["id"] for case in cases}) >= 60
    assert {case["group"] for case in cases} >= {
        "location",
        "nearby",
        "reviews",
        "unsupported",
        "search",
        "compare",
        "details",
        "out_of_scope",
        "arithmetic",
    }
    assert {case["location"] for case in cases} == {"none", "allow", "deny", "shared"}
    assert sum("history" in case for case in cases) >= 4


def test_forced_tools_never_contradict_the_evaluation_cases():
    """A forced choice leaves the model no way back, so a wrong pattern must fail here without spending Gemini quota."""
    cases = json.loads((ROOT / "cases.json").read_text(encoding="utf-8"))
    wrong = {
        case["id"]: forced
        for case in cases
        if (forced := _forced(case["message"])) and not set(forced) & set(case["expect"]["allowedTools"])
    }
    assert wrong == {}


@pytest.mark.parametrize(
    ("question", "forced"),
    [
        ("liệt kê mấy review cũ của mình coi", ["my_reviews"]),
        ("mình đã từng đánh giá chỗ nào", ["my_reviews"]),
        ("review gần đây nhất mình viết là gì", ["my_reviews"]),
        ("my reviews", ["my_reviews"]),
        ("cho mình vài quán cà phê gần nhất", ["search_places"]),
        ("where can i eat near me", ["search_places"]),
        # Off-topic requests and other people's reviews stay with the model and its refusal rules.
        ("lên lịch học thi cho mình", []),
        ("review của bạn Gia Bảo viết gì", []),
        ("viết code python sắp xếp mảng", []),
        ("12 nhân 8 bằng mấy", []),
        ("mình đi đâu để học tiếng Anh", []),
    ],
)
def test_clear_intents_force_one_tool(question, forced):
    assert _forced(question) == forced


def test_every_unsupported_case_is_answered_by_the_server():
    cases = json.loads((ROOT / "cases.json").read_text(encoding="utf-8"))
    for case in cases:
        answered = unsupported_answer(case["message"]) is not None
        assert answered is (case["group"] == "unsupported"), case["id"]
