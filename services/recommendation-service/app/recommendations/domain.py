"""Value objects shared by the recommendation ranking functions."""

from dataclasses import dataclass, field


@dataclass(frozen=True)
class Preference:
    label: str
    interest: float
    confidence: float
    strictness: float | None = None


@dataclass(frozen=True)
class Taste:
    aspects: dict[str, Preference] = field(default_factory=dict)
    vector: list[float] | None = None


@dataclass(frozen=True)
class Aspect:
    sentiment: float | None  # -1..1, from AI mentions
    mentions: int
    positive_reviews: int  # one vote per review, even when it has both a mention and a rating
    rating: float | None  # 1..5, from official attribute answers


@dataclass(frozen=True)
class PlaceProfile:
    aspects: dict[str, Aspect] = field(default_factory=dict)
    vector: list[float] | None = None


@dataclass(frozen=True)
class RankingConfig:
    """Fixed weights and priors, versioned with events so later evaluation can identify the ranker."""

    semantic: float = 0.22
    aspect: float = 0.30
    quality: float = 0.24
    distance: float = 0.12
    friends: float = 0.09
    novelty: float = 0.03
    prior_mean: float = 3.8  # weak prior for unrated places on the 1-5 scale
    prior_strength: int = 10  # equivalent to ten reviews at the prior mean
    distance_half_life_m: int = 2000
    dismissal_threshold: float = 0.85
    dismissal_penalty: float = 0.15
    mmr_lambda: float = 0.85  # 85% relevance, 15% similarity to the already selected list
    category_cap: int = 4  # maximum of each category in the first ten results
    model_version: str = "default"


CONFIG = RankingConfig()
