"""Pure feedback labelling, time split and training decisions."""

from datetime import UTC, datetime, timedelta

import pytest

from app.recommendations.domain import CONFIG
from app.recommendations.scoring import FEATURE_NAMES
from app.training.domain import (
    LABEL_WINDOW,
    MIN_DEFAULT_SHARE,
    ActiveModel,
    Feedback,
    Impression,
    assign_label,
    build_dataset,
    coefficient_weights,
    ndcg_gain_lower_bound,
    promotion_reason,
    ranking_config,
    split_dataset,
)
from app.training.logistic import fit_weights
from app.training.service import TrainingService
from evaluation.learning_to_rank import TODAY, SimulatedLog, generate_log

NOW = datetime(2026, 11, 20, tzinfo=UTC)


def impression(index, days, *, taste=0.5, events=(), request=None, user="user"):
    at = NOW - timedelta(days=days)
    values = dict.fromkeys(FEATURE_NAMES, 0.5)
    values.update(semantic=taste, aspect=taste)
    return Impression(
        request or str(index),
        user,
        str(index),
        "cafe",
        1,
        at,
        values,
        0,
        {},
        tuple(Feedback(kind, at + delay, 1) for kind, delay in events),
    )


def test_label_window_uses_positive_precedence_and_weak_negatives():
    at = NOW - LABEL_WINDOW
    shown = Feedback("impression", at, 1)
    dismiss = Feedback("dismiss", at, 1)
    save = Feedback("save", NOW, 1)
    assert assign_label(at, (), NOW) is None
    assert assign_label(at, (shown,), NOW - timedelta(seconds=1)) is None
    assert assign_label(at, (shown,), NOW) == (0, 0.3)
    assert assign_label(at, (dismiss,), NOW) == (0, 1.0)
    assert assign_label(at, (dismiss, save), NOW) == (1, 1.0)
    assert assign_label(at, (shown, Feedback("click", NOW + timedelta(seconds=1), 1)), NOW) == (0, 0.3)


def test_time_split_keeps_requests_together_and_embargoes_overlapping_label_windows():
    events = (("impression", timedelta()),)
    rows = [
        impression(i, days, events=events, request=f"req-{days}") for i, days in enumerate([40, 30, 22, 16, 14, 14])
    ]
    train, test = split_dataset(build_dataset(rows, NOW))
    assert {sample.impression.request_id for sample in train} == {"req-40", "req-30", "req-22"}
    assert {sample.impression.request_id for sample in test} == {"req-14"}
    assert len(test) == 2


def test_logistic_learning_increases_taste_weights_on_taste_driven_feedback():
    rows = [
        impression(i, 30, taste=0.9 if i % 2 else 0.1, events=(("click" if i % 2 else "dismiss", timedelta()),))
        for i in range(100)
    ]
    weights = fit_weights(build_dataset(rows, NOW))
    assert weights is not None
    assert weights["semantic"] > CONFIG.semantic
    assert weights["aspect"] > CONFIG.aspect
    assert all(weights[name] >= MIN_DEFAULT_SHARE * getattr(CONFIG, name) for name in FEATURE_NAMES)
    assert sum(weights.values()) == pytest.approx(1.0)


def test_coefficient_mapping_blends_normalized_slopes_with_default_weights():
    coefficients = [0.8, 0.6, -1, 0, 0, 0]
    scales = [0.2, 0.3, 1, 1, 1, 1]
    weights = coefficient_weights(coefficients, scales, 500)
    assert weights is not None
    assert weights["semantic"] == pytest.approx(0.6 * CONFIG.semantic + 0.4 * (2 / 3))
    assert weights["aspect"] == pytest.approx(0.6 * CONFIG.aspect + 0.4 * (1 / 3))
    assert weights["quality"] == pytest.approx(0.144)
    assert coefficient_weights([0] * 6, [1] * 6, 500) is None

    large_fit = coefficient_weights(coefficients, scales, 1_000_000)
    assert large_fit is not None
    assert large_fit["semantic"] > weights["semantic"]
    assert large_fit["quality"] == pytest.approx(MIN_DEFAULT_SHARE * CONFIG.quality, abs=0.0001)
    assert all(large_fit[name] >= MIN_DEFAULT_SHARE * getattr(CONFIG, name) for name in FEATURE_NAMES)


@pytest.mark.parametrize(("taste_driven", "promoted"), [(True, True), (False, False)])
def test_simulated_feedback_promotion(taste_driven, promoted):
    log = SimulatedLog(generate_log(taste_driven))
    result = TrainingService(log, fit_weights, lambda: None, lambda: TODAY).run()
    run = result.run

    assert run.active is promoted
    assert run.weights is not None
    assert all(run.weights[name] >= MIN_DEFAULT_SHARE * getattr(CONFIG, name) for name in FEATURE_NAMES)
    assert result.ndcg_gain_lower_bound is not None
    if taste_driven:
        assert run.weights["aspect"] > CONFIG.aspect
        assert result.ndcg_gain_lower_bound > 0
    else:
        assert run.reason == "uncertain_ndcg_improvement"
        assert result.ndcg_gain_lower_bound <= 0


def test_bootstrap_pairs_scores_by_user_and_requires_multiple_users():
    before = {"first": 0.7, "second": 0.3}
    after = {"second": 0.28, "first": 0.8}
    assert ndcg_gain_lower_bound(before, after) == pytest.approx(-0.02)
    assert ndcg_gain_lower_bound({"first": 0.7}, {"first": 0.8}) is None


@pytest.mark.parametrize(
    ("samples", "positives", "before", "after", "lower_bound", "reason"),
    [
        (199, 30, 0.3, 0.9, 0.5, "insufficient_samples"),
        (200, 24, 0.3, 0.9, 0.5, "insufficient_positives"),
        (200, 25, 0.3, None, None, "validation_unavailable"),
        (200, 25, 0.3, 0.3, 0.0, "no_ndcg_improvement"),
        (200, 25, 0.3, 0.304, 0.001, "no_ndcg_improvement"),
        (200, 25, 0.3, 0.31, None, "insufficient_holdout_users"),
        (200, 25, 0.3, 0.31, -0.02, "uncertain_ndcg_improvement"),
        (200, 25, 0.3, 0.31, 0.0, "uncertain_ndcg_improvement"),
        (200, 25, 0.3, 0.305, 0.001, None),
    ],
)
def test_promotion_requires_adequate_labels_and_a_reliable_gain(samples, positives, before, after, lower_bound, reason):
    assert promotion_reason(samples, positives, before, after, lower_bound) == reason


def test_training_records_rejection_and_only_invalidates_cache_on_a_gain():
    class Log:
        current = ActiveModel()

        def __init__(self):
            self.rows = []
            self.runs = []

        def impressions(self, served_until):
            return [row for row in self.rows if row.served_at <= served_until]

        def load_active(self):
            return self.current

        def persist(self, run):
            self.runs.append(run)
            if run.active:
                self.current = ActiveModel(ranking_config(run.version, run.weights))
            return run

    log = Log()
    invalidations = []
    weights = dict.fromkeys(FEATURE_NAMES, 0.0) | {"aspect": 1.0}
    service = TrainingService(log, lambda _: weights, lambda: invalidations.append(True), lambda: NOW)
    for day in (35, 32, 20):
        for index in range(40):
            key = f"req-{day}-{index}"
            positive = impression(
                f"p-{index}",
                day,
                taste=0.6,
                request=key,
                user=f"user-{index}",
                events=(("click", timedelta()),),
            )
            negative = impression(
                f"n-{index}",
                day,
                taste=0.4,
                request=key,
                user=f"user-{index}",
                events=(("impression", timedelta()),),
            )
            positive.features.update(quality=0.7, distance=0.0, friends=0.0)
            negative.features.update(quality=1.0, distance=1.0, friends=1.0)
            log.rows.extend([positive, negative])

    result = service.run()
    activated = result.run
    assert activated.active
    assert activated.n_samples == 240
    assert activated.training_interactions == 80
    assert activated.ndcg_before == pytest.approx(0.63093)
    assert activated.ndcg_after == 1.0
    assert result.ndcg_gain_lower_bound == pytest.approx(0.36907)

    rejected = service.run().run
    assert not rejected.active
    assert rejected.reason == "no_ndcg_improvement"
    assert rejected.weights == weights
    assert rejected.ndcg_before == rejected.ndcg_after == 1.0
    assert log.current.config.model_version == activated.version

    log.rows.clear()
    assert service.run().run.reason == "insufficient_samples"
    assert log.current.config.model_version == activated.version
    assert len({run.version for run in log.runs}) == 3
    assert invalidations == [True]
