"""Removed capabilities get one honest sentence; ordinary place requests still reach the model and its tools."""

import pytest

from app.llm.fake import FakeChat
from app.safety.unsupported import UNSUPPORTED_EN, UNSUPPORTED_VI
from tests.helpers import answer, final_text, tool, turn


@pytest.mark.parametrize(
    ("question", "expected"),
    [
        ("lên lịch trình chiều nay ở quận 1", UNSUPPORTED_VI),
        ("gợi ý quán hợp gu mình", UNSUPPORTED_VI),
        ("bạn bè mình chấm cao quán nào", UNSUPPORTED_VI),
        ("quán gần mình hợp gu", UNSUPPORTED_VI),
        ("len ke hoach di choi cuoi tuan", UNSUPPORTED_VI),
        ("Gu của mình là gì?", UNSUPPORTED_VI),
        ("Plan a day out in District 1", UNSUPPORTED_EN),
        ("Find cafés my friends rated highly", UNSUPPORTED_EN),
        ("Recommend a new café based on my reviews", UNSUPPORTED_EN),
    ],
)
def test_removed_capabilities_are_answered_without_the_model(app_client, services, question, expected):
    model = FakeChat([])
    with app_client(model) as client:
        events = turn(client, question)
    assert [name for name, _ in events] == ["delta", "done"]
    assert final_text(events) == expected
    assert not model.requests and not services.calls


@pytest.mark.parametrize(
    "question",
    [
        "gợi ý quán cà phê ở quận 3",
        "quán nào hợp để đi chơi với bạn bè",
        "quán yên tĩnh hợp cho mình ngồi học",
        "tìm quán để họp lịch học nhóm",
        "gửi mình địa chỉ quán Mây",
        "Find a cafe to hang out with friends",
    ],
)
def test_ordinary_requests_still_search(app_client, question):
    model = FakeChat([tool("search_places", {}), answer("Bạn thử [Mây](/places/cafe-a) nhé.")])
    with app_client(model) as client:
        events = turn(client, question)
    assert "places" in dict(events)


@pytest.mark.parametrize("question", ["5 x 5 bằng mấy", "What is the capital of France?"])
def test_arithmetic_and_general_knowledge_stay_out_of_scope(app_client, question):
    model = FakeChat([answer("Mình chỉ hỗ trợ tìm địa điểm.")])
    with app_client(model) as client:
        assert final_text(turn(client, question)) not in (UNSUPPORTED_VI, UNSUPPORTED_EN)


def test_details_and_comparison_need_no_other_service(app_client, services):
    model = FakeChat(
        [
            tool("place_details", {"placeId": "cafe-a"}),
            answer("[Mây](/places/cafe-a) là quán yên tĩnh."),
            tool("compare_places", {"placeIds": ["cafe-a", "cafe-b"]}),
            answer("[Mây](/places/cafe-a) và [Lá](/places/cafe-b) đều yên tĩnh."),
        ]
    )
    with app_client(model) as client:
        details = dict(turn(client, "Quán Mây thế nào?"))
        comparison = dict(turn(client, "So sánh Mây và Lá"))
    [place] = details["places"]["places"]
    assert place["rating"] == 4.3 and place["attributes"] and "aspects" not in place
    assert len(comparison["comparison"]["places"]) == 2
    assert {call.url.host for call in services.calls} <= {"post.invalid", "users.invalid"}


def test_prompt_limits_the_unsupported_notice_to_those_requests(app_client):
    model = FakeChat([answer("Bạn muốn tìm ở đâu?")])
    with app_client(model) as client:
        turn(client, "gợi ý quán cà phê ở quận 3")
    prompt = model.requests[0][0][0].text
    assert "CHỈ KHI người dùng hỏi đúng một trong ba việc này" in prompt
    assert "Mọi câu trả lời khác TUYỆT ĐỐI không nhắc tới ba việc này" in prompt
    assert 'xưng "mình", không xưng "Tôi"' in prompt
