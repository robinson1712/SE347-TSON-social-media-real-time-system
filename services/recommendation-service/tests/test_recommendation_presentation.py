from datetime import UTC, datetime

import pytest

from app.recommendations.domain import Aspect, PlaceProfile, Preference, Taste
from app.recommendations.intents import intent_weights
from app.recommendations.presentation import QuoteEvidence, choose_quote, evidence_sentence, tier
from app.recommendations.reasons import reason_copy
from app.recommendations.scoring import RankInput, extract_features, score
from app.taste.calculator import confidence


def test_study_adds_aspect_weights_even_without_a_taste_profile():
    taste = Taste({"food-quality": Preference("Món ăn", 1.0, 1.0)})
    quiet = RankInput("quiet", "cafe", None, 4, PlaceProfile({"quiet-space": Aspect(None, 0, 3, 5)}))
    food = RankInput("food", "cafe", None, 4, PlaceProfile({"food-quality": Aspect(None, 0, 3, 5)}))
    boosts = intent_weights("study", {})

    assert extract_features(quiet, taste).aspect == 0
    assert extract_features(food, taste).aspect == 1
    assert extract_features(quiet, taste, boosts=boosts).aspect == pytest.approx(1.125 / 2.5)
    assert extract_features(food, taste, boosts=boosts).aspect == pytest.approx(1 / 2.5)
    assert extract_features(quiet, Taste(), boosts=boosts).aspect == pytest.approx(0.75)
    assert "socket-id" in intent_weights("study", {"ổ cắm": "socket-id"})


def test_tier_compares_absolute_taste_signals_and_handles_empty_profiles():
    assert tier(0.70, 0.60, cold_start=False) == "strong"
    assert tier(0.64, 0.60, cold_start=False) == "match"
    assert tier(0.70, 0.49, cold_start=False) == "match"
    assert tier(0.70, 0.60, cold_start=True) is None
    assert tier(0, 0, cold_start=False) is None


def test_quote_prefers_intent_then_weighted_interest_and_is_deterministic():
    now = datetime(2026, 12, 7, tzinfo=UTC)
    taste = Taste({"food-quality": Preference("Món ăn", 0.8, 0.5)})
    quotes = [
        QuoteEvidence("1", "food-quality", "Món ăn ngon", 0.9, now),
        QuoteEvidence("2", "quiet-space", "Ngồi học rất yên tĩnh", 0.7, now),
        QuoteEvidence("3", "quiet-space", "Quá ồn để học", -0.8, now),
    ]
    assert choose_quote(quotes, taste, {}) == "Món ăn ngon"
    assert choose_quote(quotes, taste, intent_weights("study", {})) == "Ngồi học rất yên tĩnh"
    assert choose_quote(list(reversed(quotes)), taste, {}) == "Món ăn ngon"
    assert choose_quote([], taste, {}) is None


@pytest.mark.parametrize("separator", [". ", "! ", "? ", "… ", "\n", "\r\n"])
def test_evidence_sentence_returns_the_whole_vietnamese_sentence(separator):
    body = f"Phở ngon{separator}Không gian yên tĩnh, ngồi học rất dễ chịu! Wifi mạnh."
    assert evidence_sentence(body, "yên tĩnh") == "Không gian yên tĩnh, ngồi học rất dễ chịu!"
    assert evidence_sentence(body, "ổ cắm") is None
    assert evidence_sentence(body, "") is None


def test_evidence_sentence_trims_at_word_boundaries_and_keeps_late_evidence():
    assert (
        evidence_sentence("Quán có nhiều ổ cắm và bàn rộng để học.", "nhiều ổ cắm", limit=21) == "Quán có nhiều ổ cắm…"
    )
    assert evidence_sentence("Quán có nhiều ổ cắm và bàn rộng để học.", "bàn rộng", limit=21) == "…bàn rộng để học."
    assert evidence_sentence("Giá 4.5 điểm, ngồi rất yên tĩnh.", "yên tĩnh") == "Giá 4.5 điểm, ngồi rất yên tĩnh."


def test_short_reason_tracks_the_strongest_explainable_contribution():
    row = score(extract_features(RankInput("cafe", "cafe", 4.6, 40), Taste()))
    assert reason_copy(row, "vi")[1] == "40 lượt đánh giá"
    assert reason_copy(row, "en")[1] == "40 reviews"


def test_profile_confidence_is_based_on_decayed_review_count():
    assert confidence(0) == 0
    assert confidence(2) == pytest.approx(0.4)
    assert confidence(1.5) == pytest.approx(1 / 3)
