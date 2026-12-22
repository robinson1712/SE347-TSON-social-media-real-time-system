"""AC5: numeric behaviour of the taste maths. Reviews are dated relative to a fixed "now"."""

from datetime import UTC, datetime, timedelta

import pytest

from app.taste import calculator
from app.taste.calculator import (
    FREE_ASPECT_PRIOR,
    AspectScore,
    Mention,
    OfficialAttribute,
    RatedAttribute,
    ReviewSignal,
    TasteProfile,
)

NOW = datetime(2026, 12, 1, tzinfo=UTC)
QUIET = OfficialAttribute("quiet-space", "cafe", 0.40)


def cafe_review(
    days_ago: float,
    rated: list[RatedAttribute] | None = None,
    mentions: list[Mention] | None = None,
    embedding: list[float] | None = None,
    category: tuple[str, str] = ("cafe", "Cà phê"),
) -> ReviewSignal:
    return ReviewSignal(
        category[0], category[1], NOW - timedelta(days=days_ago), rated or [], mentions or [], embedding
    )


def aspect(profile: TasteProfile, key: str) -> AspectScore:
    return next(a for a in profile.aspects if a.key == key)


def test_a_review_from_180_days_ago_weighs_a_quarter_of_today() -> None:
    assert calculator.weight(NOW, NOW) == 1.0
    assert calculator.weight(NOW - timedelta(days=90), NOW) == pytest.approx(0.5)
    assert calculator.weight(NOW - timedelta(days=180), NOW) == pytest.approx(0.25)


def test_rating_an_attribute_in_nine_of_ten_cafe_reviews_gives_high_interest() -> None:
    reviews = [cafe_review(0, [RatedAttribute("quiet-space", 4, None)] if i < 9 else []) for i in range(10)]

    quiet = aspect(calculator.compute(reviews, [QUIET], NOW), "quiet-space")

    assert quiet.interest == pytest.approx(10.2 / 13)  # (3*0.40 + 10*0.9) / 13 = 0.78
    assert quiet.interest > 0.75
    assert quiet.confidence == pytest.approx(10 / 13)


def test_a_single_data_point_is_shrunk_towards_the_prior() -> None:
    review = cafe_review(0, [RatedAttribute("quiet-space", 5, None)])

    quiet = aspect(calculator.compute([review], [OfficialAttribute("quiet-space", "cafe", 0.20)], NOW), "quiet-space")

    assert quiet.interest == pytest.approx(0.40)  # (3*0.20 + 1*1.0) / 4, not 1.0
    assert quiet.confidence == pytest.approx(0.25)
    assert quiet.supporting_reviews == 1


def test_scores_below_the_place_average_give_negative_strictness() -> None:
    reviews = [
        cafe_review(0, [RatedAttribute("quiet-space", 2, 4.0)]),
        cafe_review(0, [RatedAttribute("quiet-space", 3, 3.0)]),
    ]

    assert aspect(calculator.compute(reviews, [QUIET], NOW), "quiet-space").strictness == pytest.approx(-1.0)


def test_strictness_is_unknown_while_no_place_has_an_average() -> None:
    review = cafe_review(0, [RatedAttribute("quiet-space", 3, None)])

    assert aspect(calculator.compute([review], [QUIET], NOW), "quiet-space").strictness is None


def test_older_reviews_count_less_in_strictness() -> None:
    reviews = [
        cafe_review(0, [RatedAttribute("quiet-space", 1, 4.0)]),  # gap -3, weight 1
        cafe_review(180, [RatedAttribute("quiet-space", 5, 4.0)]),  # gap +1, weight 0.25
    ]

    assert aspect(calculator.compute(reviews, [QUIET], NOW), "quiet-space").strictness == pytest.approx(
        (-3.0 + 0.25) / 1.25
    )


def test_free_aspects_come_from_mentions_with_evidence_and_sentiment() -> None:
    reviews = [
        cafe_review(0, mentions=[Mention("free-nhac", -0.7, "Nhạc to quá")]),
        cafe_review(1, mentions=[Mention("free-nhac", -0.9, "nhạc ồn")]),
        cafe_review(2),
    ]

    music = aspect(calculator.compute(reviews, [QUIET], NOW), "free-nhac")

    assert not music.official
    assert music.strictness is None
    assert music.sentiment is not None and music.sentiment < 0
    assert music.evidence == ["nhạc ồn", "Nhạc to quá"]  # strongest opinion first
    assert music.supporting_reviews == 2
    assert FREE_ASPECT_PRIOR <= music.interest <= 1.0


def test_evidence_is_limited_to_two_quotes() -> None:
    reviews = [
        cafe_review(0, mentions=[Mention("free-view", 0.5, "view đẹp")]),
        cafe_review(1, mentions=[Mention("free-view", 0.6, "view xịn")]),
        cafe_review(2, mentions=[Mention("free-view", 0.7, "view tuyệt")]),
    ]

    assert len(aspect(calculator.compute(reviews, [], NOW), "free-view").evidence) == 2


def test_aspects_are_sorted_by_interest_and_unshown_official_attributes_are_omitted() -> None:
    review = cafe_review(0, [RatedAttribute("quiet-space", 4, None)], [Mention("free-view", 0.5, "view đẹp")])

    profile = calculator.compute([review], [QUIET, OfficialAttribute("drink-quality", "cafe", 0.9)], NOW)

    assert [a.key for a in profile.aspects] == ["quiet-space", "free-view"]
    assert profile.aspects[0].interest > profile.aspects[1].interest


def test_official_interest_unites_rating_and_text_mentions() -> None:
    review = cafe_review(0, [RatedAttribute("quiet-space", 4, None)], [Mention("quiet-space", -0.8, "ồn quá")])

    quiet = aspect(calculator.compute([review], [QUIET], NOW), "quiet-space")

    assert quiet.interest == pytest.approx((3 * 0.40 + 1 * 1.0) / 4)  # rated 1 + mentioned 1 - 1*1 = 1
    assert quiet.supporting_reviews == 1  # one review, even though it both rated and mentioned


def test_category_mix_is_the_decayed_share_of_reviews_per_category() -> None:
    reviews = [cafe_review(0), cafe_review(90, category=("restaurant-food", "Ăn uống"))]

    mix = calculator.compute(reviews, [], NOW).category_mix

    assert [c.category_id for c in mix] == ["cafe", "restaurant-food"]
    assert mix[0].share == pytest.approx(1 / 1.5)


def test_semantic_vector_is_the_decay_weighted_mean_of_embeddings() -> None:
    reviews = [cafe_review(0, embedding=[1.0, 0.0]), cafe_review(90, embedding=[0.0, 1.0])]

    vector = calculator.compute(reviews, [], NOW).semantic_vector

    assert vector == pytest.approx([1 / 1.5, 0.5 / 1.5])


def test_no_reviews_gives_an_empty_profile() -> None:
    profile = calculator.compute([], [QUIET], NOW)

    assert profile.aspects == []
    assert profile.category_mix == []
    assert profile.semantic_vector is None
