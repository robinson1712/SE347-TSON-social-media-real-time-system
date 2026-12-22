"""Transport schemas for the `/api/recommendations` response and event body."""

from datetime import datetime
from typing import Literal
from uuid import UUID

from pydantic import BaseModel, ConfigDict, Field, field_validator, model_validator
from pydantic.alias_generators import to_camel

from app.recommendations.intents import Intent
from app.recommendations.presentation import AspectChip, Highlight, Tier
from app.recommendations.reasons import Locale


class _Dto(BaseModel):
    model_config = ConfigDict(alias_generator=to_camel, populate_by_name=True)


class RecommendQuery(_Dto):
    lat: float | None = Field(default=None, ge=-90, le=90)
    lng: float | None = Field(default=None, ge=-180, le=180)
    limit: int = Field(default=10, ge=1, le=30)
    intent: Intent | None = None
    locale: Locale = "vi"
    category_id: str | None = Field(default=None, min_length=1, max_length=255)
    place_ids: str | None = Field(default=None, min_length=1, max_length=50 * 256 - 1)

    @field_validator("place_ids")
    @classmethod
    def _candidate_ids(cls, value: str | None) -> str | None:
        if value is None:
            return None
        ids = [item.strip() for item in value.split(",")]
        if len(ids) > 50 or any(not item or len(item) > 255 for item in ids):
            raise ValueError("placeIds must contain 1 to 50 comma-separated IDs")
        return ",".join(ids)

    @model_validator(mode="after")
    def _paired_coordinates(self) -> "RecommendQuery":
        if (self.lat is None) != (self.lng is None):
            raise ValueError("lat and lng must be provided together")
        return self


class PlaceSummary(_Dto):
    place_id: str
    name: str
    category_id: str
    category_name: str
    rating: float | None


class SavedPlace(PlaceSummary):
    saved_at: datetime


class FriendPraise(_Dto):
    names: list[str]
    count: int


class ReviewPreview(_Dto):
    author_name: str | None
    rating: int
    text: str
    highlights: list[Highlight]


class SuggestedPlace(PlaceSummary):
    review_count: int
    friend_praise: FriendPraise | None
    aspect_chips: list[AspectChip]


class Recommendation(SuggestedPlace):
    score: float
    reasons: list[str]
    short_reason: str
    evidence_quote: str | None
    quote: str | None
    tier: Tier | None
    distance_meters: int | None
    review_preview: list[ReviewPreview]


class LearnedModel(_Dto):
    samples: int
    trained_at: datetime


class RecommendationResponse(_Dto):
    items: list[Recommendation]
    surprise: SuggestedPlace | None
    cold_start: bool
    profile_confidence: float
    model_version: str
    request_id: UUID
    learned_model: LearnedModel | None


class Event(_Dto):
    model_config = ConfigDict(extra="forbid")

    place_id: str = Field(min_length=1, max_length=255)
    type: Literal["impression", "click"]
    position: int = Field(ge=1, le=30)


class EventBatch(_Dto):
    model_config = ConfigDict(extra="forbid")

    events: list[Event] = Field(min_length=1, max_length=30)
    model_version: str = Field(min_length=1, max_length=50)
    request_id: UUID | None = None


class FeedbackContext(_Dto):
    model_config = ConfigDict(extra="forbid")

    position: int | None = Field(default=None, ge=1, le=30)
    model_version: str | None = Field(default=None, min_length=1, max_length=50)
    request_id: UUID | None = None
