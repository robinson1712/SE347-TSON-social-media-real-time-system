"""Facts · what the tools found in this turn, or why they could not.

The filters only verify an answer against these facts, so they depend on this module and never on the tools.
"""

from dataclasses import dataclass, field
from datetime import datetime
from typing import Any, Literal

from pydantic import Field

from app.clients.models import Attribute, Place, Review


class PlaceFacts(Place):
    attributes: list[Attribute] = Field(default_factory=list)
    distance_meters: int | None = None

    def payload(self) -> dict[str, Any]:
        exclude = {"distance_meters"} if self.distance_meters is None else set()
        return {**self.model_dump(by_alias=True, exclude=exclude), "link": self.link}


@dataclass(frozen=True)
class OwnReview:
    place_id: str
    place_name: str | None
    score: int | None
    created_at: datetime
    text: str
    attribute_labels: list[str]


@dataclass
class TurnFacts:
    kind: Literal["places", "comparison"] = "places"
    places: list[PlaceFacts] = field(default_factory=list)
    reviews: list[Review] = field(default_factory=list)
    empty_reason: Literal["NO_PLACES_NEARBY", "NO_OWN_REVIEWS"] | None = None
    # None when the result is not a read of the caller's own reviews. An empty list means they have none.
    own_reviews: list[OwnReview] | None = None
    error: str | None = None
    # Which argument the model got wrong, so it can repair the call once.
    argument_issue: dict[str, Any] | None = None
    outside_radius: bool = False
