"""Pure, deterministic taste maths: same reviews and same "now" always give the same profile. No I/O, no AI.

Every review gets a time-decay weight (see ``weight``), so recent behaviour counts more. Then::

    Interest (0..1), per aspect, with W = decayed number of reviews it could have appeared in
      observed   official: union of  rated     = decayed share of the user's reviews in the category that scored it
                                 and mentioned = decayed share whose text the AI says talks about it
                         observed = rated + mentioned - rated*mentioned
                 free:     observed = mentioned (decayed share of ALL the user's reviews)
      shrunk     (K*prior + W*observed) / (K + W)          K = 3  ("3 imaginary reviews at the platform's habit")
      Example: 1 review rated "quiet-space", platform rate 0.20: (3*0.20 + 1*1.0)/(3+1) = 0.40, not 1.0.
      Example: 9 of 10 fresh café reviews rated it, platform 0.40: (3*0.40 + 10*0.9)/13 = 0.78.

    Confidence = W / (W + K).            Example: W = 10 -> 0.77; W = 1 -> 0.25.
    Strictness (official only) = decayed mean of (user score - place average score).
      Example: scores 2 and 3 on places averaging 4.0 and 3.0, equal weights -> (-2 + 0)/2 = -1.0 (demanding).
    Sentiment = decayed mean of the AI sentiment of the user's mentions.
    Category mix = decayed share of reviews per primary category.
    Semantic vector = decay-weighted mean of the review embeddings.

Only aspects the user actually showed (rated or mentioned) are returned, otherwise every official attribute would
appear with just its prior.
"""

from dataclasses import dataclass, field
from datetime import datetime

import numpy as np

HALF_LIFE_DAYS = 90.0
"""A review loses half its weight every 90 days: 90 days -> 0.5, 180 days -> 0.25."""

SHRINKAGE_K = 3.0
"""Shrinkage strength K (number of imaginary prior reviews). Larger K = slower to trust few reviews."""

FREE_ASPECT_PRIOR = 0.05
"""Prior for a free aspect: most reviews do not mention any given topic."""

MAX_EVIDENCE = 2


@dataclass(frozen=True)
class RatedAttribute:
    """An official attribute the author scored 1-5; ``place_average`` is None while the place has no average."""

    attribute_id: str
    score: int
    place_average: float | None


@dataclass(frozen=True)
class Mention:
    """An aspect the AI found in the text, with the author's own quote as evidence."""

    aspect_key: str
    sentiment: float
    evidence: str


@dataclass(frozen=True, eq=False)
class ReviewSignal:
    """Everything the profile maths needs to know about one review."""

    category_id: str
    category_name: str
    published_at: datetime
    rated_attributes: list[RatedAttribute] = field(default_factory=list)
    mentions: list[Mention] = field(default_factory=list)
    embedding: list[float] | None = None


@dataclass(frozen=True)
class OfficialAttribute:
    """An official attribute and the share of PUBLISHED reviews of its category that rated it platform-wide:
    the prior the user's own behaviour is compared with."""

    attribute_id: str
    category_id: str
    platform_selection_rate: float


@dataclass(frozen=True)
class AspectScore:
    """interest 0..1 (shrunk towards the platform prior); strictness only for official attributes (negative =
    demanding); sentiment -1..1 or None if never mentioned; confidence 0..1; supporting_reviews = how many of the
    user's reviews rated or mentioned it (1 = a single data point); evidence = up to two of the user's own quotes."""

    key: str
    official: bool
    interest: float
    strictness: float | None
    sentiment: float | None
    confidence: float
    supporting_reviews: int
    evidence: list[str]


@dataclass(frozen=True)
class CategoryShare:
    category_id: str
    category_name: str
    share: float


@dataclass(frozen=True)
class TasteProfile:
    category_mix: list[CategoryShare]
    aspects: list[AspectScore]
    semantic_vector: list[float] | None
    profile_confidence: float


@dataclass(frozen=True, eq=False)
class _Weighted:
    review: ReviewSignal
    weight: float


@dataclass(frozen=True)
class _WeightedMention:
    source: _Weighted
    mention: Mention


def weight(published_at: datetime, now: datetime) -> float:
    """Decay weight of a review: 0.5 ^ (ageDays / 90). Reviews dated in the future count as brand new."""
    age_days = max(0.0, (now - published_at).total_seconds() / 86_400.0)
    return 0.5 ** (age_days / HALF_LIFE_DAYS)


def shrink(prior: float, observed: float, n: float) -> float:
    """(K*prior + n*observed) / (K + n): with little evidence (small n) the result stays near the prior."""
    return (SHRINKAGE_K * prior + n * observed) / (SHRINKAGE_K + n)


def confidence(n: float) -> float:
    # W / (W + K), K = 3. Two fresh reviews have W = 2, giving 2 / (2 + 3) = 0.40.
    return n / (n + SHRINKAGE_K)


def compute(reviews: list[ReviewSignal], official_attributes: list[OfficialAttribute], now: datetime) -> TasteProfile:
    weighted = [_Weighted(review, weight(review.published_at, now)) for review in reviews]

    aspects: list[AspectScore] = []
    official_keys = {attribute.attribute_id for attribute in official_attributes}
    for attribute in official_attributes:
        score = _official_score(attribute, weighted)
        if score is not None:
            aspects.append(score)
    aspects.extend(_free_scores(weighted, official_keys))
    aspects.sort(key=lambda aspect: (-aspect.interest, aspect.key))

    return TasteProfile(
        _category_mix(weighted), aspects, _semantic_vector(weighted), confidence(sum(row.weight for row in weighted))
    )


def _rating(weighted: _Weighted, attribute: OfficialAttribute) -> RatedAttribute | None:
    return next((r for r in weighted.review.rated_attributes if r.attribute_id == attribute.attribute_id), None)


def _official_score(attribute: OfficialAttribute, all_reviews: list[_Weighted]) -> AspectScore | None:
    in_category = [w for w in all_reviews if w.review.category_id == attribute.category_id]
    category_weight = _sum_weights(in_category)
    rated_weight = _sum_weights([w for w in in_category if _rating(w, attribute) is not None])
    mentions = _mentions_of(in_category, attribute.attribute_id)
    mentioned_weight = sum(m.source.weight for m in mentions)
    if rated_weight == 0 and mentioned_weight == 0:
        return None
    rated = rated_weight / category_weight
    mentioned = mentioned_weight / category_weight
    observed = rated + mentioned - rated * mentioned
    mentioning_reviews = {id(m.source) for m in mentions}
    supporting = sum(1 for w in in_category if _rating(w, attribute) is not None or id(w) in mentioning_reviews)
    return AspectScore(
        key=attribute.attribute_id,
        official=True,
        interest=shrink(attribute.platform_selection_rate, observed, category_weight),
        strictness=_strictness(in_category, attribute),
        sentiment=_mean_sentiment(mentions),
        confidence=confidence(category_weight),
        supporting_reviews=supporting,
        evidence=_evidence(mentions),
    )


def _free_scores(all_reviews: list[_Weighted], official_keys: set[str]) -> list[AspectScore]:
    total_weight = _sum_weights(all_reviews)
    by_key: dict[str, list[_WeightedMention]] = {}
    for weighted in all_reviews:
        for mention in weighted.review.mentions:
            if mention.aspect_key not in official_keys:
                by_key.setdefault(mention.aspect_key, []).append(_WeightedMention(weighted, mention))
    scores = []
    for key, mentions in by_key.items():
        mentioned_weight = sum(m.source.weight for m in mentions)
        scores.append(
            AspectScore(
                key=key,
                official=False,
                interest=shrink(FREE_ASPECT_PRIOR, mentioned_weight / total_weight, total_weight),
                strictness=None,
                sentiment=_mean_sentiment(mentions),
                confidence=confidence(total_weight),
                supporting_reviews=len({id(m.source) for m in mentions}),
                evidence=_evidence(mentions),
            )
        )
    return scores


def _strictness(in_category: list[_Weighted], attribute: OfficialAttribute) -> float | None:
    """Decayed mean of (score - place average) over ratings whose place already has an average; else None."""
    weighted_gap = 0.0
    weight_sum = 0.0
    for weighted in in_category:
        rated = _rating(weighted, attribute)
        if rated is not None and rated.place_average is not None:
            weighted_gap += weighted.weight * (rated.score - rated.place_average)
            weight_sum += weighted.weight
    return None if weight_sum == 0 else weighted_gap / weight_sum


def _mentions_of(reviews: list[_Weighted], aspect_key: str) -> list[_WeightedMention]:
    return [
        _WeightedMention(weighted, mention)
        for weighted in reviews
        for mention in weighted.review.mentions
        if mention.aspect_key == aspect_key
    ]


def _mean_sentiment(mentions: list[_WeightedMention]) -> float | None:
    weight_sum = sum(m.source.weight for m in mentions)
    if weight_sum == 0:
        return None
    return sum(m.source.weight * m.mention.sentiment for m in mentions) / weight_sum


def _evidence(mentions: list[_WeightedMention]) -> list[str]:
    """Up to two distinct quotes: the strongest opinions first, newest first among equals."""
    newest_first = sorted(mentions, key=lambda m: m.source.review.published_at, reverse=True)
    strongest_first = sorted(newest_first, key=lambda m: abs(m.mention.sentiment), reverse=True)  # stable sort
    quotes: list[str] = []
    for item in strongest_first:
        if item.mention.evidence not in quotes:
            quotes.append(item.mention.evidence)
    return quotes[:MAX_EVIDENCE]


def _category_mix(all_reviews: list[_Weighted]) -> list[CategoryShare]:
    total = _sum_weights(all_reviews)
    weight_by_category: dict[str, float] = {}
    names: dict[str, str] = {}
    for weighted in all_reviews:
        category = weighted.review.category_id
        weight_by_category[category] = weight_by_category.get(category, 0.0) + weighted.weight
        names.setdefault(category, weighted.review.category_name)
    mix = [CategoryShare(category, names[category], w / total) for category, w in weight_by_category.items()]
    return sorted(mix, key=lambda share: -share.share)


def _semantic_vector(all_reviews: list[_Weighted]) -> list[float] | None:
    """Decay-weighted mean of the embeddings; vectors of a different size than the newest one are ignored."""
    embedded = sorted(
        (w for w in all_reviews if w.review.embedding is not None),
        key=lambda w: w.review.published_at,
        reverse=True,
    )
    if not embedded:
        return None
    dimensions = len(embedded[0].review.embedding or [])
    same_size = [w for w in embedded if len(w.review.embedding or []) == dimensions]
    vectors = np.array([w.review.embedding for w in same_size], dtype=float)
    weights = np.array([w.weight for w in same_size], dtype=float)
    return (weights @ vectors / weights.sum()).tolist()


def _sum_weights(reviews: list[_Weighted]) -> float:
    return sum(w.weight for w in reviews)
