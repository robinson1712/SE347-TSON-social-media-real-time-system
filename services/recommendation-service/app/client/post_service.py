"""Read-only link to post-service, which owns Place/Review/Attribute data (D-06). Never used to write."""

from collections.abc import Callable
from datetime import datetime
from decimal import Decimal
from typing import Protocol

import httpx
from pydantic import BaseModel, ConfigDict
from pydantic.alias_generators import to_camel


class _Dto(BaseModel):
    """Mirror of post-service's ``/internal/reviews/taste-input`` reply (there is no shared module for it)."""

    model_config = ConfigDict(alias_generator=to_camel, populate_by_name=True)


class AttributeAnswer(_Dto):
    attribute_id: str
    attribute_name: str
    score: int
    place_average_score: Decimal | None = None


class TasteReview(_Dto):
    review_id: str
    place_id: str
    primary_category_id: str
    primary_category_name: str
    content: str | None = None
    published_at: datetime
    content_version: int
    attribute_answers: list[AttributeAnswer] = []


class SelectionRate(_Dto):
    attribute_id: str
    attribute_name: str
    category_id: str
    answered_reviews: int
    total_reviews: int


class ReviewTasteInput(_Dto):
    reviews: list[TasteReview]
    selection_rates: list[SelectionRate]


class PostServiceUnavailableError(Exception):
    """post-service could not be reached or answered with an error."""


class TasteInputSource(Protocol):
    """What the taste service needs from post-service: one read-only call."""

    def taste_input(self, author_id: str) -> ReviewTasteInput: ...


class PostTasteClient:
    """``base_url`` is resolved on every call (Eureka discovery or a fixed address) so a restarted post-service
    is found again without restarting this service."""

    def __init__(self, http: httpx.Client, base_url: Callable[[], str]) -> None:
        self._http = http
        self._base_url = base_url

    def taste_input(self, author_id: str) -> ReviewTasteInput:
        try:
            response = self._http.get(
                f"{self._base_url()}/internal/reviews/taste-input", params={"authorId": author_id}
            )
            response.raise_for_status()
            return ReviewTasteInput.model_validate(response.json())
        except Exception as failure:  # transport, HTTP status, discovery or a body that does not match
            raise PostServiceUnavailableError(type(failure).__name__) from failure
