"""Pure impression snapshots, feedback labels, temporal validation and promotion rules."""

from collections import defaultdict
from collections.abc import Iterable, Sequence
from dataclasses import dataclass, replace
from datetime import datetime, timedelta
from math import ceil, log2
from statistics import fmean

import numpy as np

from app.recommendations.domain import CONFIG, RankingConfig
from app.recommendations.scoring import FEATURE_NAMES, Features, RankInput, Scored, place_similarity, rerank, score

LABEL_WINDOW = timedelta(days=7)
WEAK_NEGATIVE_WEIGHT = 0.3
MIN_SAMPLES = 200
MIN_POSITIVES = 25
MIN_NDCG_GAIN = 0.005
BOOTSTRAP_ITERATIONS = 2_000
BOOTSTRAP_SEED = 21486
BOOTSTRAP_LOWER_QUANTILE = 0.025  # Lower endpoint of the two-sided 95% percentile interval.
WEIGHT_PRIOR_SAMPLES = 500
MIN_DEFAULT_SHARE = 0.20


@dataclass(frozen=True)
class Feedback:
    kind: str
    at: datetime
    position: int | None


@dataclass(frozen=True)
class Impression:
    request_id: str
    user_id: str
    place_id: str
    category_id: str
    position: int | None  # None for an exploration-only result
    served_at: datetime
    features: dict[str, float]
    penalty: float
    similarities: dict[str, float]  # one entry per preceding ranked place
    feedback: tuple[Feedback, ...] = ()


@dataclass(frozen=True)
class Sample:
    impression: Impression
    label: int
    weight: float
    ranked: bool


@dataclass(frozen=True)
class ActiveModel:
    config: RankingConfig = CONFIG
    training_interactions: int = 0
    trained_at: datetime | None = None


@dataclass(frozen=True)
class TrainingRun:
    version: str
    baseline_version: str
    trained_at: datetime
    weights: dict[str, float] | None
    n_samples: int
    n_positives: int
    n_train: int
    n_test: int
    training_interactions: int
    ndcg_before: float | None
    ndcg_after: float | None
    active: bool
    reason: str | None


def snapshots(
    request_id: str, user_id: str, at: datetime, ranked: Sequence[Scored], surprise: Scored | None
) -> list[Impression]:
    rows: list[Impression] = []
    for index, row in enumerate(ranked):
        place = row.features.place
        # Replay MMR with the original category and pairwise scores, without keeping the embedding or location.
        similarities = {
            previous.features.place.place_id: place_similarity(place, previous.features.place)
            for previous in ranked[:index]
        }
        rows.append(
            Impression(
                request_id,
                user_id,
                place.place_id,
                place.category_id,
                index + 1,
                at,
                row.features.values(),
                row.penalty,
                similarities,
            )
        )
    if surprise and all(row.place_id != surprise.features.place.place_id for row in rows):
        place = surprise.features.place
        rows.append(
            Impression(
                request_id,
                user_id,
                place.place_id,
                place.category_id,
                None,
                at,
                surprise.features.values(),
                surprise.penalty,
                {},
            )
        )
    return rows


def assign_label(served_at: datetime, feedback: Sequence[Feedback], as_of: datetime) -> tuple[int, float] | None:
    deadline = served_at + LABEL_WINDOW
    if deadline > as_of:
        return None
    observed = {event.kind for event in feedback if served_at <= event.at <= deadline}
    # A click or save can arrive before the impression beacon. Positive feedback takes precedence over dismiss.
    if observed & {"click", "save"}:
        return 1, 1.0
    if "dismiss" in observed:
        return 0, 1.0
    if "impression" in observed:
        return 0, WEAK_NEGATIVE_WEIGHT
    return None


def build_dataset(impressions: Iterable[Impression], as_of: datetime) -> list[Sample]:
    samples = []
    for row in impressions:
        label = assign_label(row.served_at, row.feedback, as_of)
        if label is None:
            continue
        # The web client reports the reveal of a surprise card in its own slot, even when that place was ranked.
        ranked = row.position is not None and any(
            event.position == row.position and row.served_at <= event.at <= row.served_at + LABEL_WINDOW
            for event in row.feedback
        )
        samples.append(Sample(row, *label, ranked))
    return samples


def split_dataset(samples: Sequence[Sample]) -> tuple[list[Sample], list[Sample]]:
    requests = {(row.impression.user_id, row.impression.request_id): row.impression.served_at for row in samples}
    ordered = sorted(requests.values())
    if len(ordered) < 2:
        return [], []
    # Newest 20% of requests, keeping identical serving timestamps on the same side of the cutoff.
    cutoff = ordered[-ceil(len(ordered) * 0.2)]
    # Training outcomes must have been knowable before the first test request.
    train = [row for row in samples if row.impression.served_at + LABEL_WINDOW < cutoff]
    test = [row for row in samples if row.impression.served_at >= cutoff and row.ranked]
    return train, test


def coefficient_weights(
    coefficients: Sequence[float], scales: Sequence[float], n_train: int
) -> dict[str, float] | None:
    # z=(x-mean)/scale, so a coefficient 0.8 with scale 0.2 contributes 4*x to the logit.
    # The intercept and centering are constant for ranking. Clip negative weights to retain the scorer's
    # nonnegative evidence and normalize to the original MMR score scale. Raw slopes [4, 2, -1] become [2/3, 1/3, 0].
    slopes = [max(0.0, coefficient / scale) for coefficient, scale in zip(coefficients, scales, strict=True)]
    total = sum(slopes)
    if not total:
        return None

    # Blend with defaults using alpha = 0.8 * n_train / (n_train + 500) for the learned share.
    # With 500 training rows, alpha = 0.4 and zero learned quality keeps 0.6 * 0.24 = 0.144.
    prior_share = WEIGHT_PRIOR_SAMPLES / (n_train + WEIGHT_PRIOR_SAMPLES)
    default_share = MIN_DEFAULT_SHARE + (1 - MIN_DEFAULT_SHARE) * prior_share
    return {
        name: default_share * getattr(CONFIG, name) + (1 - default_share) * (slope / total)
        for name, slope in zip(FEATURE_NAMES, slopes, strict=True)
    }


def ndcg_by_user(samples: Sequence[Sample], config: RankingConfig) -> dict[str, float]:
    requests: dict[tuple[str, str], list[Sample]] = defaultdict(list)
    for sample in samples:
        requests[sample.impression.user_id, sample.impression.request_id].append(sample)

    scores_by_user: dict[str, list[float]] = defaultdict(list)
    for (user_id, _), rows in requests.items():
        scores_by_user[user_id].append(_request_ndcg(rows, config))
    return {user_id: fmean(scores) for user_id, scores in scores_by_user.items()}


def _request_ndcg(samples: Sequence[Sample], config: RankingConfig) -> float:
    logged = {row.impression.place_id: row.impression for row in samples}
    labels = {row.impression.place_id: row.label for row in samples}
    scored = [
        score(
            Features(RankInput(row.place_id, row.category_id, None, 0), **row.features, evidence=()),
            config=config,
            logged_penalty=row.penalty,
        )
        for row in logged.values()
    ]

    def similarity(left: RankInput, right: RankInput) -> float:
        a, b = logged[left.place_id], logged[right.place_id]
        return a.similarities.get(b.place_id, b.similarities.get(a.place_id, 0.0))

    ranked = rerank(scored, 10, config, similarity=similarity)
    # A single relevant place at position 2 scores 1/log2(3) ≈ 0.631 against the ideal of 1.
    actual = sum(labels[row.features.place.place_id] / log2(i + 2) for i, row in enumerate(ranked))
    ideal = sum(1 / log2(i + 2) for i in range(min(10, sum(labels.values()))))
    return actual / ideal if ideal else 0.0


def ndcg_gain_lower_bound(before: dict[str, float], after: dict[str, float]) -> float | None:
    if len(before) < 2:
        return None
    # Pair each user with their own baseline. Gains of +0.10 and -0.02 yield bootstrap means
    # of +0.10, +0.04 or -0.02, so the lower endpoint can reject a positive observed mean.
    gains = np.array([after[user_id] - before[user_id] for user_id in sorted(before)])
    rng = np.random.default_rng(BOOTSTRAP_SEED)
    means = [rng.choice(gains, size=gains.size, replace=True).mean() for _ in range(BOOTSTRAP_ITERATIONS)]
    return float(np.quantile(means, BOOTSTRAP_LOWER_QUANTILE))


def promotion_reason(
    samples: int, positives: int, before: float | None, after: float | None, gain_lower_bound: float | None
) -> str | None:
    if samples < MIN_SAMPLES:
        return "insufficient_samples"
    if positives < MIN_POSITIVES:
        return "insufficient_positives"
    if before is None or after is None:
        return "validation_unavailable"
    if after < before + MIN_NDCG_GAIN:
        return "no_ndcg_improvement"
    if gain_lower_bound is None:
        return "insufficient_holdout_users"
    if gain_lower_bound <= 0:
        return "uncertain_ndcg_improvement"
    return None


def ranking_config(version: str, weights: dict[str, float]) -> RankingConfig:
    return replace(CONFIG, model_version=version, **weights)
