"""scikit-learn adapter for the pointwise logistic ranking fit."""

from collections.abc import Sequence

from app.recommendations.scoring import FEATURE_NAMES
from app.training.domain import Sample, coefficient_weights


def fit_weights(samples: Sequence[Sample]) -> dict[str, float] | None:
    # Import only on retrain. Serving uses the stored floats and does not load the training runtime.
    from sklearn.linear_model import LogisticRegression
    from sklearn.preprocessing import StandardScaler

    values = [[row.impression.features[name] for name in FEATURE_NAMES] for row in samples]
    weights = [row.weight for row in samples]
    scaler = StandardScaler()
    standardized = scaler.fit_transform(values, sample_weight=weights)
    # lbfgs defaults to L2 (l1_ratio=0). Class balancing retains both outcomes in an imbalanced click log.
    # Logistic slopes are interpretable and feed the same weighted scorer used by the recommendation API.
    model = LogisticRegression(class_weight="balanced", solver="lbfgs", max_iter=500)
    model.fit(standardized, [row.label for row in samples], sample_weight=weights)
    return coefficient_weights(model.coef_[0], scaler.scale_, len(samples))
