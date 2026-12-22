"""JSON contract of the taste endpoints (same as frontend-web/src/lib/taste-contract.ts)."""

from pydantic import BaseModel, ConfigDict
from pydantic.alias_generators import to_camel


class _Dto(BaseModel):
    model_config = ConfigDict(alias_generator=to_camel, populate_by_name=True)


class CategoryShareView(_Dto):
    category_id: str
    label: str
    share: float


class AspectView(_Dto):
    """``attribute_id`` is set for official attributes only. ``strictness`` / ``sentiment`` are explained in
    ``taste.calculator.AspectScore``."""

    key: str
    label: str
    official: bool
    attribute_id: str | None
    interest: float
    strictness: float | None
    sentiment: float | None
    confidence: float
    supporting_reviews: int
    evidence: list[str]


class TasteResponse(_Dto):
    """The user's taste profile as the UI shows it.

    ``ai_configured`` is false when no AI key is set: nothing new is analysed, only stored analyses are used.
    ``analyzed_reviews`` counts reviews whose text has an up-to-date AI analysis (it can lag behind
    ``total_reviews``).
    """

    ai_configured: bool
    analyzed_reviews: int
    total_reviews: int
    category_mix: list[CategoryShareView]
    aspects: list[AspectView]


class HideAspectRequest(_Dto):
    hidden: bool
