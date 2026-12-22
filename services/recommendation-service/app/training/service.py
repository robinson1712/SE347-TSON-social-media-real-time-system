"""Huấn luyện xếp hạng từ phản hồi trên các gợi ý đã phục vụ.

Bước 1: Đọc snapshot tín hiệu lúc phục vụ và phản hồi có cùng yêu cầu, người dùng, địa điểm.
Bước 2: Gán nhãn click/save dương, dismiss âm, impression không tương tác âm yếu sau cửa sổ 7 ngày.
Bước 3: Chuẩn hóa tín hiệu tập cũ, huấn luyện logistic regression có L2 và đổi hệ số sang trọng số.
Bước 4: Đánh giá NDCG@10 theo người dùng trên tập mới bằng cùng hàm tính điểm và MMR.
Bước 5: Lưu kết quả và chỉ kích hoạt khi đủ mẫu, đủ nhãn dương, tăng ít nhất 0,005 và cận bootstrap dương.
Bước 6: Xóa cache trong tiến trình sau khi kích hoạt. Luồng phục vụ đọc mô hình active hoặc trọng số mặc định.
Bước 7: CLI và API nội bộ cùng gọi TrainingService.run.
"""

from collections.abc import Callable, Iterable, Sequence
from dataclasses import dataclass
from datetime import UTC, datetime
from statistics import fmean
from typing import Protocol
from uuid import uuid4

from app.recommendations.scoring import FEATURE_NAMES
from app.training.domain import (
    LABEL_WINDOW,
    ActiveModel,
    Impression,
    Sample,
    TrainingRun,
    build_dataset,
    ndcg_by_user,
    ndcg_gain_lower_bound,
    promotion_reason,
    ranking_config,
    split_dataset,
)


class TrainingStore(Protocol):
    def load_active(self) -> ActiveModel: ...
    def impressions(self, served_until: datetime) -> Iterable[Impression]: ...
    def persist(self, run: TrainingRun) -> TrainingRun: ...


@dataclass(frozen=True)
class TrainingResult:
    run: TrainingRun
    baseline_weights: dict[str, float]
    ndcg_gain_lower_bound: float | None


class TrainingService:
    def __init__(
        self,
        store: TrainingStore,
        fit: Callable[[Sequence[Sample]], dict[str, float] | None],
        invalidate_active: Callable[[], None],
        clock: Callable[[], datetime] = lambda: datetime.now(UTC),
    ) -> None:
        self._store = store
        self._fit = fit
        self._invalidate_active = invalidate_active
        self._clock = clock

    def run(self) -> TrainingResult:
        # Bước 1: freeze the time horizon and read the baseline directly, bypassing the serving cache.
        as_of = self._clock()
        baseline = self._store.load_active()
        impressions = self._store.impressions(as_of - LABEL_WINDOW)

        # Bước 2: label each mature impression once and retain whole requests on one side of the split.
        samples = build_dataset(impressions, as_of)
        positives = sum(sample.label for sample in samples)
        train, test = split_dataset(samples)

        # Bước 3: a fit requires both classes. Keep its weights for audit even when a promotion gate fails.
        can_fit = {row.label for row in train} == {0, 1}
        weights = self._fit(train) if can_fit else None
        version = f"ltr-{uuid4().hex}"

        # Bước 4: compare the candidate and the current active model on identical observed ranked results.
        before = after = gain_lower_bound = None
        if any(row.label for row in test):
            baseline_scores = ndcg_by_user(test, baseline.config)
            before = fmean(baseline_scores.values())
            if weights is not None:
                candidate_scores = ndcg_by_user(test, ranking_config(version, weights))
                after = fmean(candidate_scores.values())
                gain_lower_bound = ndcg_gain_lower_bound(baseline_scores, candidate_scores)

        # Bước 5: record skipped/rejected attempts and compare the baseline again under the DB promotion lock.
        reason = promotion_reason(len(samples), positives, before, after, gain_lower_bound)
        if reason == "validation_unavailable":
            if not can_fit:
                reason = "training_needs_both_classes"
            elif weights is None:
                reason = "no_positive_coefficients"
            else:
                reason = "holdout_needs_positives"
        fitted_rows = train if can_fit else []
        run = self._store.persist(
            TrainingRun(
                version=version,
                baseline_version=baseline.config.model_version,
                trained_at=self._clock(),
                weights=weights,
                n_samples=len(samples),
                n_positives=positives,
                n_train=len(fitted_rows),
                n_test=len(test),
                training_interactions=sum(row.weight == 1.0 for row in fitted_rows),
                ndcg_before=before,
                ndcg_after=after,
                active=reason is None,
                reason=reason,
            )
        )
        # Bước 6: invalidate only after committing the activation. Other workers refresh within the TTL.
        if run.active:
            self._invalidate_active()

        # Bước 7: both entry points return the same summary.
        baseline_weights = {name: getattr(baseline.config, name) for name in FEATURE_NAMES}
        return TrainingResult(run, baseline_weights, gain_lower_bound)
