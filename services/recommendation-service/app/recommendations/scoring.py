"""Pure feature extraction, weighted scoring and MMR re-ranking."""

from collections import Counter
from collections.abc import Callable, Sequence
from dataclasses import dataclass, field
from math import asin, cos, radians, sin, sqrt

from app.recommendations.domain import CONFIG, PlaceProfile, Preference, RankingConfig, Taste
from app.vectors import cosine

FEATURE_NAMES = ("semantic", "aspect", "quality", "distance", "friends", "novelty")


@dataclass(frozen=True)
class RankInput:
    place_id: str
    category_id: str
    rating: float | None
    review_count: int
    profile: PlaceProfile = field(default_factory=PlaceProfile)
    distance_meters: int | None = None
    friend_count: int = 0
    visible_review_count: int | None = None  # supplied when anonymous reviews cannot be used for reasons


@dataclass(frozen=True)
class AspectEvidence:
    label: str
    positive_reviews: int
    contribution: float
    key: str


@dataclass(frozen=True)
class Features:
    place: RankInput
    semantic: float
    aspect: float
    quality: float
    distance: float
    friends: float
    novelty: float
    evidence: tuple[AspectEvidence, ...]

    def values(self) -> dict[str, float]:
        return {name: getattr(self, name) for name in FEATURE_NAMES}


@dataclass(frozen=True)
class Scored:
    features: Features
    contributions: dict[str, float]
    total: float
    penalty: float = 0.0


def bayesian_quality(rating: float | None, count: int, config: RankingConfig = CONFIG) -> float:
    # With ten prior reviews at 3.8, (40 * 4.6 + 10 * 3.8) / 50 = 4.44. One 5.0 yields 3.91.
    if rating is None:
        return config.prior_mean
    return (rating * count + config.prior_mean * config.prior_strength) / (count + config.prior_strength)


def distance_meters(origin: tuple[float, float], destination: tuple[float, float]) -> int:
    # Haversine on a 6,371 km earth: (0°, 0°) → (0°, 1°) is about 111,195 m.
    lat1, lng1 = map(radians, origin)
    lat2, lng2 = map(radians, destination)
    arc = sin((lat2 - lat1) / 2) ** 2 + cos(lat1) * cos(lat2) * sin((lng2 - lng1) / 2) ** 2
    return round(2 * 6_371_000 * asin(sqrt(min(1.0, arc))))


def aspect_matches(
    taste: Taste, profile: PlaceProfile, boosts: dict[str, Preference] | None = None
) -> tuple[float, tuple[AspectEvidence, ...]]:
    boosts = boosts or {}
    preferences = boosts | taste.aspects
    weights = {key: value.interest * value.confidence for key, value in taste.aspects.items()}
    for key, boost in boosts.items():
        weights[key] = weights.get(key, 0.0) + boost.interest * boost.confidence
    evidence: list[AspectEvidence] = []
    total = 0.0
    weight = sum(weights.values())
    if not weight:
        return 0.0, ()
    for key, preference in preferences.items():
        aspect = profile.aspects.get(key)
        if aspect is None:
            continue
        # Sentiment +0.5 maps to 4/5; if both sources rate the aspect, use their mean.
        ratings = [aspect.rating, None if aspect.sentiment is None else 3 + 2 * aspect.sentiment]
        values = [value for value in ratings if value is not None]
        if not values:
            continue
        rating = sum(values) / len(values)
        # A strictness gap of -1 raises the minimum from 3 to 4. A 4.2 then earns 0.2 instead of 0.6.
        minimum = 3 + min(1.5, max(0.0, -(preference.strictness or 0.0)))
        match = max(0.0, (rating - minimum) / (5 - minimum))
        contribution = match * weights[key] / weight
        total += contribution
        if contribution > 0 and aspect.positive_reviews:
            evidence.append(AspectEvidence(preference.label, aspect.positive_reviews, contribution, key))
    return total, tuple(sorted(evidence, key=lambda item: (-item.contribution, item.label)))


def extract_features(
    place: RankInput, taste: Taste, config: RankingConfig = CONFIG, *, boosts: dict[str, Preference] | None = None
) -> Features:
    aspect, evidence = aspect_matches(taste, place.profile, boosts)
    # Cosine is dot/(|u| * |v|): [1, 0] vs [1, 1] = 1/√2 ≈ 0.707. Negative values give no boost.
    semantic = max(0.0, cosine(taste.vector, place.profile.vector))
    # Exponential decay: 2 km gives 2^(-2000/2000) = 0.5, 4 km gives 0.25.
    distance = 0.0 if place.distance_meters is None else 2 ** (-place.distance_meters / config.distance_half_life_m)
    # Two of three friends give 0.67; three reviews give an exploration score of 1/(1+3/3) = 0.5.
    return Features(
        place,
        semantic,
        aspect,
        bayesian_quality(place.rating, place.review_count, config) / 5,
        distance,
        min(place.friend_count / 3, 1.0),
        1 / (1 + place.review_count / 3),
        evidence,
    )


def score(
    features: Features,
    dismissed_vectors: Sequence[list[float]] = (),
    config: RankingConfig = CONFIG,
    *,
    logged_penalty: float | None = None,
) -> Scored:
    # Weighted sum: similarity 0.8 and quality 0.9 contribute 0.22 * 0.8 + 0.24 * 0.9 = 0.392.
    contributions = {name: value * getattr(config, name) for name, value in features.values().items()}
    # At similarity 0.9, a 0.15 * 0.9 deduction lowers 0.392 to 0.257.
    penalty = logged_penalty
    if penalty is None:
        similarity = max((cosine(features.place.profile.vector, vector) for vector in dismissed_vectors), default=0.0)
        penalty = config.dismissal_penalty * min(1.0, similarity) if similarity >= config.dismissal_threshold else 0.0
    return Scored(features, contributions, max(0.0, sum(contributions.values()) - penalty), penalty)


def place_similarity(left: RankInput, right: RankInput) -> float:
    similarity = cosine(left.profile.vector, right.profile.vector)
    # Same-category fallback when vectors are absent.
    return max(0.2, similarity) if left.category_id == right.category_id else similarity


def rerank(
    candidates: Sequence[Scored],
    limit: int,
    config: RankingConfig = CONFIG,
    *,
    similarity: Callable[[RankInput, RankInput], float] = place_similarity,
) -> list[Scored]:
    """Select each next item by MMR while enforcing the category cap for positions 1-10."""
    pool = list(candidates)
    picked: list[Scored] = []
    counts: Counter[str] = Counter()
    redundancy: dict[str, float] = dict.fromkeys((row.features.place.place_id for row in pool), 0.0)
    while pool and len(picked) < limit:
        eligible = [
            row for row in pool if len(picked) >= 10 or counts[row.features.place.category_id] < config.category_cap
        ]
        if not eligible:
            break
        # MMR = λ * relevance - (1 - λ) * max similarity, e.g. 0.85 * 0.6 - 0.15 * 0.8 = 0.39.
        winner = min(
            eligible,
            key=lambda row: (
                -(config.mmr_lambda * row.total - (1 - config.mmr_lambda) * redundancy[row.features.place.place_id]),
                row.features.place.place_id,
            ),
        )
        pool.remove(winner)
        picked.append(winner)
        selected = winner.features.place
        counts[selected.category_id] += 1
        for row in pool:
            place = row.features.place
            redundancy[place.place_id] = max(redundancy[place.place_id], similarity(place, selected))
    return picked
