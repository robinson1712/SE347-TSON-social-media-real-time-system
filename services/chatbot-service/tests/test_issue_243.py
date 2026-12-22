"""Issue #243 regressions through the fake-model chat endpoint."""

import pytest

from app.llm.fake import FakeChat
from app.safety.language import is_vietnamese
from app.tools.search_places import _area_key
from tests.helpers import answer, final_text, tool, turn


@pytest.mark.parametrize(
    ("question", "label", "rating", "status"),
    [
        ("Find me a quiet cafe in District 3 to study", "Places:", "4.3 stars, 12 reviews", "Finding places"),
        ("Gợi ý quán cà phê", "Địa điểm:", "4,3 sao, 12 lượt đánh giá", "Đang tìm quán"),
        ("Goi y quan ca phe", "Địa điểm:", "4,3 sao, 12 lượt đánh giá", "Đang tìm quán"),
    ],
)
def test_server_text_follows_latest_question(app_client, question, label, rating, status):
    search = tool("search_places", {})
    model = FakeChat([search, answer("OK."), search, answer("99 sao.")])
    with app_client(model) as client:
        first = turn(client, question)
        second = turn(client, question)
    assert any(kind == "status" and payload["message"].startswith(status) for kind, payload in first)
    assert f"{label} [Mây](/places/cafe-a)" in final_text(first)
    assert rating in final_text(second)
    assert "language of the latest user message" in model.requests[0][0][0].text


@pytest.mark.parametrize(
    ("question", "expected"),
    [
        ("Which places are open late?", "I don't have enough place data to confirm."),
        ("Gợi ý quán cà phê", "Mình chưa có dữ liệu địa điểm"),
        ("Goi y quan ca phe", "Mình chưa có dữ liệu địa điểm"),
    ],
)
def test_no_data_default_follows_question(app_client, question, expected):
    with app_client(FakeChat([answer("99 sao.")])) as client:
        assert final_text(turn(client, question)).startswith(expected)


@pytest.mark.parametrize(
    ("question", "expected"),
    [
        ("Who wrote this review?", "This review was written by Nguyễn An."),
        ("Ai viết review này?", "Review này do Nguyễn An viết."),
        ("Ai viet review nay?", "Review này do Nguyễn An viết."),
    ],
)
def test_attribution_follows_question(app_client, question, expected):
    model = FakeChat([tool("place_details", {"placeId": "cafe-a"}), answer("OK.")])
    with app_client(model) as client:
        assert final_text(turn(client, question, caller="friend")) == expected


@pytest.mark.parametrize(
    ("question", "calculation"),
    [
        ("5x5 bằng mấy và gợi ý quán cà phê quận 3", "5 x 5 = 25."),
        ("chia 350k cho 4 người rồi gợi ý quán", "Mỗi người trả 87.500 đồng."),
    ],
)
def test_a_calculation_next_to_a_place_question_is_dropped(app_client, question, calculation):
    # The prompt already forbids it; the number filter is the second line when the model answers anyway.
    model = FakeChat([tool("search_places", {}), answer(f"{calculation}\n[Mây](/places/cafe-a) yên tĩnh.")])
    with app_client(model) as client:
        text = final_text(turn(client, question))
    assert calculation not in text
    assert "[Mây](/places/cafe-a)" in text


@pytest.mark.parametrize(
    "prose",
    [
        "Mình chưa có thông tin về quán cà phê dưới 10k một ly.",
        "I couldn't find any cafes under 10k per cup.",
    ],
)
def test_no_match_does_not_append_unrelated_places(app_client, prose):
    model = FakeChat([tool("search_places", {}), answer(prose)])
    with app_client(model) as client:
        assert final_text(turn(client, "quán cà phê nào dưới 10k một ly")) == prose


def test_numeric_fallback_does_not_turn_a_no_match_into_recommendations(app_client):
    model = FakeChat([tool("search_places", {}), answer("Mình chưa có thông tin về quán dưới 10.000 đồng.")])
    with app_client(model) as client:
        text = final_text(turn(client, "quán cà phê nào dưới 10k một ly"))
    assert text.startswith("Mình chưa có dữ liệu")
    assert "/places/" not in text


def test_prompt_documents_scope_and_verified_app_help(app_client):
    model = FakeChat([answer("Mình chỉ hỗ trợ về địa điểm và VibeSocial.")])
    with app_client(model) as client:
        turn(client, "thủ đô nước Pháp là gì")
    prompt = model.requests[0][0][0].text
    assert "thủ đô nước Pháp" in prompt
    assert "Quên mất rồi?" in prompt and "Forgot password?" in prompt
    assert "trang Cài đặt" in prompt


# Many users type Vietnamese without diacritics; those questions must not switch the answer to English.
VIETNAMESE_QUESTIONS = [
    "quan cafe gan day",
    "kiem quan chill",
    "co cho nao hoc bai ko",
    "an gi o quan 3",
    "ban be toi thich quan nao",
    "quan nao re",
    "tim cho hen ho",
    "so sanh goc sach voi may coffee",
    "len lich di choi chieu nay",
    "shop quan ao quan 1",
    "Highlands Nguyen Hue on khong",
    "quan co wifi manh k",
    "an trua o dau",
    "cafe Thu Duc",
    "wifi manh",
    "xin chao",
    "ok",
    "hi",
    "cam on",
    "tim quna ca fe yen tinhh o quan 3",
    "review quan nay the nao",
    "mo cua den may gio",
    "12h dem con mo khong",
    "☕️📚 quận 1 ???",
    "5 X 5 = ?",
]
ENGLISH_QUESTIONS = [
    "Compare O'Reilly & Trà QA and Cà phê Lặng 5 QA",
    "Find me a quiet cafe in District 3 to study",
    "cafes near me",
    "coffee near me",
    "which places do my friends like?",
    "quiet place to study",
    "compare Góc Sách and Mây Coffee",
    "best pho in Quận 1",
    "hello",
    "thanks",
    "is Quán 24/7 QA good?",
    "cheap food nearby",
    "any good coffee shops around here?",
    "what is 5 x 5?",
    "plan an evening in District 1",
]


@pytest.mark.parametrize("question", VIETNAMESE_QUESTIONS)
def test_unaccented_vietnamese_is_not_taken_for_english(question):
    assert is_vietnamese(question)


@pytest.mark.parametrize("question", ENGLISH_QUESTIONS)
def test_english_questions_with_vietnamese_names_stay_english(question):
    assert not is_vietnamese(question)


def test_english_turn_gets_an_english_instruction_last(app_client):
    for question, english in (("Find me a quiet cafe in District 1", True), ("quan cafe gan day", False)):
        model = FakeChat([answer("ok")])
        with app_client(model) as client:
            turn(client, question)
        system = model.requests[0][0][0].text
        assert system.endswith("Keep place names and addresses as they are.") is english


def test_english_district_names_resolve():
    assert _area_key("District 3") == _area_key("Quận 3") == "3"


@pytest.mark.parametrize(
    "prose",
    [
        "VibeSocial hiện chưa hỗ trợ tìm hồ bơi. Bạn có muốn tìm quán cà phê không?",
        "Hiện tại chưa có quán cơm bình dân giá rẻ cụ thể nào trong hệ thống.",
        "I can only help with cafes, restaurants and fashion stores.",
    ],
)
def test_no_match_answer_gets_no_place_list(app_client, prose):
    model = FakeChat([tool("search_places", {}), answer(prose)])
    with app_client(model) as client:
        assert "/places/" not in final_text(turn(client, "tìm quán"))
