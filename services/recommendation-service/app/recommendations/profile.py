"""Aggregate taste profile review analysis and official attribute answers into a place profile."""

from collections import defaultdict
from collections.abc import Iterable
from dataclasses import dataclass, field
from statistics import fmean

from app.recommendations.domain import Aspect, PlaceProfile


@dataclass(frozen=True)
class ReviewSignals:
    sentiments: dict[str, float]
    ratings: dict[str, int]
    vector: list[float] | None


@dataclass
class _AspectStats:
    sentiments: list[float] = field(default_factory=list)
    ratings: list[int] = field(default_factory=list)
    positive_reviews: int = 0


def aggregate(reviews: Iterable[ReviewSignals]) -> PlaceProfile:
    stats: dict[str, _AspectStats] = defaultdict(_AspectStats)
    vectors: dict[int, list[list[float]]] = defaultdict(list)
    for review in reviews:
        if review.vector:
            vectors[len(review.vector)].append(review.vector)
        for key in review.sentiments.keys() | review.ratings.keys():
            sentiment = review.sentiments.get(key)
            rating = review.ratings.get(key)
            entry = stats[key]
            if sentiment is not None:
                entry.sentiments.append(sentiment)
            if rating is not None:
                entry.ratings.append(rating)
            # One positive vote per review: a +0.6 mention and a 5/5 answer still count as one.
            if (sentiment is not None and sentiment >= 0.3) or (rating is not None and rating >= 4):
                entry.positive_reviews += 1

    aspects = {
        key: Aspect(
            fmean(entry.sentiments) if entry.sentiments else None,
            len(entry.sentiments),
            entry.positive_reviews,
            fmean(entry.ratings) if entry.ratings else None,
        )
        for key, entry in stats.items()
    }
    # Coordinate-wise mean: [1, 0] and [0, 1] become [0.5, 0.5].
    # If embedding dimensions changed, select the largest compatible group.
    compatible = max(vectors.values(), key=lambda group: (len(group), len(group[0])), default=[])
    vector = [fmean(column) for column in zip(*compatible, strict=True)] if compatible else None
    return PlaceProfile(aspects, vector)
