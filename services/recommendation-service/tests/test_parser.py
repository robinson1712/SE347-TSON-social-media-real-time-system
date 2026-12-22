"""AC3 (validation half): the server never trusts the model's JSON."""

import json

import pytest

from app.ai.base import AiProviderError, AttributeOption
from app.analysis import parser

REVIEW = "Nhạc to quá, không học được, nhưng cà phê ngon"
CATALOG = [
    AttributeOption("quiet-space", "Không gian yên tĩnh"),
    AttributeOption("drink-quality", "Chất lượng đồ uống"),
]


def reply(*items: dict) -> str:
    return json.dumps({"aspects": list(items)}, ensure_ascii=False)


def test_accepts_official_and_free_aspects_with_real_evidence() -> None:
    raw = reply(
        {
            "aspect": "yên tĩnh",
            "attributeId": "quiet-space",
            "sentiment": -0.8,
            "evidence": "Nhạc to quá, không học được",
        },
        {"aspect": "cà phê", "attributeId": "drink-quality", "sentiment": 0.8, "evidence": "cà phê ngon"},
        {"aspect": "nhạc", "attributeId": None, "sentiment": -0.7, "evidence": "Nhạc to quá"},
    )

    result = parser.parse(raw, REVIEW, CATALOG)

    assert [a.attribute_id for a in result] == ["quiet-space", "drink-quality", None]
    assert [a.label for a in result] == ["Không gian yên tĩnh", "Chất lượng đồ uống", "nhạc"]  # official = catalog name
    assert all(a.evidence in REVIEW for a in result)


@pytest.mark.parametrize("raw", ["not json at all", "", '{"result": []}', '{"aspects": "none"}', "[]"])
def test_rejects_a_reply_that_is_not_the_expected_json(raw: str) -> None:
    with pytest.raises(AiProviderError):
        parser.parse(raw, REVIEW, CATALOG)


def test_drops_items_whose_evidence_is_not_in_the_review() -> None:
    raw = reply(
        {"aspect": "wifi", "sentiment": 0.5, "evidence": "wifi mạnh"},
        {"aspect": "nhạc", "sentiment": -0.5, "evidence": "Nhạc to quá"},
    )

    assert [a.label for a in parser.parse(raw, REVIEW, CATALOG)] == ["nhạc"]


def test_clamps_out_of_range_sentiment() -> None:
    raw = reply(
        {"aspect": "nhạc", "sentiment": 5, "evidence": "Nhạc to quá"},
        {"aspect": "cà phê", "sentiment": -3.2, "evidence": "cà phê ngon"},
    )

    assert [a.sentiment for a in parser.parse(raw, REVIEW, CATALOG)] == [1.0, -1.0]


@pytest.mark.parametrize("sentiment", ["very bad", True, None])
def test_drops_items_with_non_numeric_sentiment(sentiment: object) -> None:
    raw = reply({"aspect": "nhạc", "sentiment": sentiment, "evidence": "Nhạc to quá"})

    assert parser.parse(raw, REVIEW, CATALOG) == []


def test_unknown_attribute_id_becomes_a_free_aspect_named_by_its_label() -> None:
    raw = reply({"aspect": "nhạc", "attributeId": "made-up", "sentiment": -0.5, "evidence": "Nhạc to quá"})

    (aspect,) = parser.parse(raw, REVIEW, CATALOG)

    assert aspect.attribute_id is None
    assert aspect.label == "nhạc"


def test_drops_a_free_aspect_without_a_usable_label() -> None:
    raw = reply(
        {"aspect": "  ", "sentiment": 0.1, "evidence": "cà phê ngon"},
        {"aspect": "x" * 61, "sentiment": 0.1, "evidence": "cà phê ngon"},
        "not an object",
    )

    assert parser.parse(raw, REVIEW, CATALOG) == []


def test_keeps_at_most_ten_aspects() -> None:
    raw = reply(*({"aspect": f"a{i}", "sentiment": 0.1, "evidence": "cà phê ngon"} for i in range(15)))

    assert len(parser.parse(raw, REVIEW, CATALOG)) == parser.MAX_ASPECTS
