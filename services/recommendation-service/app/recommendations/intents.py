"""Temporary, data-backed aspect weights for a user's stated intent."""

from typing import Literal

from app.recommendations.domain import Preference

Intent = Literal["study", "date", "quick", "chill"]

# Official keys come from the place attribute catalog. Free labels resolve to existing canonical aspects.
_OFFICIAL: dict[Intent, dict[str, tuple[str, float]]] = {
    "study": {"quiet-space": ("Không gian yên tĩnh", 3), "study-work-friendly": ("Học tập/làm việc", 1)},
    "date": {"comfortable-space": ("Không gian thoải mái", 2), "drink-quality": ("Chất lượng đồ uống", 1)},
    "quick": {"food-quality": ("Chất lượng món ăn", 2), "value-for-money": ("Xứng giá", 1)},
    "chill": {"comfortable-space": ("Không gian thoải mái", 2), "drink-quality": ("Chất lượng đồ uống", 2)},
}
_FREE: dict[Intent, tuple[tuple[str, ...], ...]] = {
    "study": (("ổ cắm", "ổ điện"),),
    "date": (("không gian riêng tư", "riêng tư"),),
    "quick": (("phục vụ nhanh", "thời gian chờ"),),
    "chill": (("nhạc", "âm nhạc"),),
}


def intent_labels(intent: Intent) -> set[str]:
    return {label for aliases in _FREE[intent] for label in aliases}


def intent_weights(intent: Intent, canonical_keys: dict[str, str]) -> dict[str, Preference]:
    aspects = dict(_OFFICIAL[intent])
    for aliases in _FREE[intent]:
        for label in aliases:
            if key := canonical_keys.get(label):
                aspects[key] = (aliases[0], 2)
                break
    total = sum(weight for _, weight in aspects.values())
    # Fixed intent mass of 1.5. With no outlet aspect, study gives quiet 1.125 and work-friendly 0.375.
    # Against a taste aspect of weight 1.0, perfect quiet contributes 1.125 / 2.5 = 0.45.
    return {key: Preference(label, 1.5 * weight / total, 1.0) for key, (label, weight) in aspects.items()}
