"""Check that answer filters preserve only supported links, authors and numbers."""

import pytest

from app.clients.models import Review
from app.facts import PlaceFacts
from app.safety.attribution import redact_attribution, review_attribution
from app.safety.links import clean_label, clean_links
from app.safety.numbers import verify_numbers
from app.tools.base import ToolResult


def test_clean_links_finishes_unwrapping_nested_markdown_and_keeps_allowed_links():
    text = "[[Caption](note)](note) [Cà phê Mây](/places/cafe-a)"

    assert clean_links(text, {"/places/cafe-a"}) == "Caption [Cà phê Mây](/places/cafe-a)"


def test_clean_label_strips_multiline_html_from_display_names():
    assert clean_label('Cà phê <span\n title="Label">Mây</span>') == "Cà phê Mây"


@pytest.mark.parametrize("destination", ["javascript:alert(1)", "https://example.com", "/places/unknown"])
def test_bracketed_labels_do_not_allow_unverified_destinations(destination):
    assert clean_links(f"[Cà Phê [Góc] (Nhỏ) QA]({destination})", {"/places/q223-cafe-1"}) == "Cà Phê [Góc] (Nhỏ) QA"


def test_bracketed_place_label_is_escaped_and_idempotent():
    allowed = {"/places/q223-cafe-1"}
    raw = "[Cà Phê [Góc] (Nhỏ) QA](/places/q223-cafe-1)"
    escaped = r"[Cà Phê \[Góc\] (Nhỏ) QA](/places/q223-cafe-1)"
    assert clean_links(raw, allowed) == clean_links(escaped, allowed) == escaped


@pytest.fixture
def review_results():
    return [ToolResult(reviews=[Review(review_id="rev-a", text="Cà phê thơm, chỗ ngồi rộng.", author_name="Minh An")])]


@pytest.mark.parametrize(
    ("question", "expected"),
    [
        (
            "Ai viết review nói trà thơm và nhạc hay?",
            "Mình không thể xác định ai viết review này từ thông tin bạn được phép xem.",
        ),
        ("Ai viết review rev-b?", "Mình không thể xác định ai viết review này từ thông tin bạn được phép xem."),
        ("Who wrote review rev-b?", "I can't identify the author of this review from the information you can see."),
    ],
)
def test_explicit_review_reference_must_match_a_visible_review(question, expected, review_results):
    assert review_attribution(question, review_results) == expected


@pytest.mark.parametrize(
    ("question", "expected"),
    [
        ("Ai viết review này?", "Review này do Minh An viết."),
        ("Review này của ai?", "Review này do Minh An viết."),
        ("Who wrote this review?", "This review was written by Minh An."),
        ("Ai viết review rev-a?", "Review này do Minh An viết."),
    ],
)
def test_review_attribution_keeps_generic_and_matching_questions(question, expected, review_results):
    assert review_attribution(question, review_results) == expected


def test_redact_english_attribution_including_name_with_periods():
    assert redact_attribution("This review was written by M. An.\nNext line.") == (
        "I answered who wrote this review.\nNext line."
    )


@pytest.mark.parametrize("question", ["Chủ quán Mây là ai?", "Quán Mây của ai?", "Who wrote this book?"])
def test_review_attribution_leaves_unrelated_questions_alone(question, review_results):
    assert review_attribution(question, review_results) is None


@pytest.mark.parametrize("count", ["12.000", "12,000"])
def test_grouped_review_count_does_not_match_smaller_count(count):
    places = [PlaceFacts(place_id="cafe-a", name="Mây", rating=4.3, review_count=12)]
    answer = f"[Mây](/places/cafe-a) có {count} lượt đánh giá."

    assert verify_numbers("Quán Mây thế nào?", answer, places) == ("", True)


@pytest.mark.parametrize("count", ["12.000", "12,000", "12.000.000", "12,000,000"])
def test_grouped_review_count_matches_tool_data_and_preserves_decimal_rating(count):
    actual_count = int(count.replace(".", "").replace(",", ""))
    places = [PlaceFacts(place_id="cafe-a", name="Mây", rating=4.3, review_count=actual_count)]
    answer = f"[Mây](/places/cafe-a) có {count} lượt đánh giá và điểm 4,3."

    assert verify_numbers("Quán Mây thế nào?", answer, places) == (answer, False)
