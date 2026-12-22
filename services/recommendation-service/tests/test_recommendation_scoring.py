"""Numerical acceptance tests for the ranking domain."""

from app.recommendations.domain import Aspect, PlaceProfile, Preference, Taste
from app.recommendations.scoring import RankInput, bayesian_quality, extract_features, rerank, score


def test_bayesian_quality_prefers_forty_good_reviews_to_one_perfect_review():
    assert round(bayesian_quality(4.6, 40), 3) == 4.44
    assert round(bayesian_quality(5.0, 1), 3) == 3.909


def test_mmr_caps_each_category_in_the_first_ten():
    candidates = [
        score(extract_features(RankInput(f"{category}-{i}", category, rating, 40), Taste()))
        for category, rating in [("cafe", 5), ("food", 4), ("fashion", 3)]
        for i in range(10)
    ]
    result = rerank(candidates, 10)
    assert len(result) == 10
    assert sum(row.features.place.category_id == "cafe" for row in result) == 4
    assert all(sum(row.features.place.category_id == key for row in result) <= 4 for key in ("cafe", "food", "fashion"))


def test_strictness_and_dismissal_similarity_change_score():
    profile = PlaceProfile({"quiet": Aspect(0.4, 8, 7, 4.2)}, [1, 0])
    place = RankInput("a", "cafe", 4.5, 8, profile)
    relaxed = Taste({"quiet": Preference("yên tĩnh", 1, 1)})
    demanding = Taste({"quiet": Preference("yên tĩnh", 1, 1, -1)})
    assert extract_features(place, relaxed).aspect > extract_features(place, demanding).aspect
    assert score(extract_features(place, relaxed), [[1, 0]]).total < score(extract_features(place, relaxed)).total
