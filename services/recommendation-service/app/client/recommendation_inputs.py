"""Read-only recommendation inputs from Eureka-discovered post-service and user-service."""

from collections.abc import Callable, Iterator
from datetime import datetime
from itertools import batched
from typing import Protocol
from urllib.parse import quote

import httpx
from pydantic import Field

from app.client.post_service import AttributeAnswer, TasteReview, _Dto
from app.errors import ApiError
from app.gateway_trust import GatewayTrust, identity_headers


class PlaceReview(_Dto):
    review_id: str
    visibility: str
    author_id: str | None = None
    author_score: int
    content: str | None = None
    published_at: datetime
    content_version: int
    attribute_answers: list[AttributeAnswer]


class PlaceInput(_Dto):
    place_id: str
    name: str
    category_id: str
    category_name: str
    record_status: str
    business_status: str
    merged_into_place_id: str | None = None
    rating: float | None = None
    review_count: int
    latitude: float | None = None
    longitude: float | None = None
    reviews: list[PlaceReview]

    def is_active(self) -> bool:
        # BR-37 / BR-40 mirror the catalog filter at the service boundary.
        return self.record_status == "ACTIVE" and self.business_status == "ACTIVE" and self.merged_into_place_id is None

    def taste_review(self, review: PlaceReview) -> TasteReview:
        """The shared taste profile analysis input carries no author or visibility."""
        return TasteReview(
            review_id=review.review_id,
            place_id=self.place_id,
            primary_category_id=self.category_id,
            primary_category_name=self.category_name,
            content=review.content,
            published_at=review.published_at,
            content_version=review.content_version,
            attribute_answers=review.attribute_answers,
        )


class PlacePage(_Dto):
    places: list[PlaceInput]
    next_cursor: str | None = None


class Relationships(_Dto):
    friend_ids: set[str]
    blocked_ids: set[str]
    friend_names: dict[str, str] = Field(default_factory=dict)


class VisiblePost(_Dto):
    id: str
    author_id: str
    privacy: str


class VisiblePostBatch(_Dto):
    data: list[VisiblePost]


class PublishedPost(_Dto):
    place_id: str | None = None
    publish_status: str | None = None


class PublishedPostReply(_Dto):
    data: PublishedPost


class PlaceCategory(_Dto):
    primary_category_id: str = Field(min_length=1)


class PlaceCategoryReply(_Dto):
    data: PlaceCategory


class RecommendationInputUnavailableError(Exception):
    """A dependency could not provide a valid snapshot."""


class PlaceInputSource(Protocol):
    def places(self) -> Iterator[PlaceInput]: ...

    def visible_friend_review_authors(self, viewer_id: str, review_ids: list[str]) -> dict[str, str]: ...


class RelationshipSource(Protocol):
    def relationships(self, user_id: str) -> Relationships: ...


class PostRecommendationClient:
    def __init__(self, http: httpx.Client, base_url: Callable[[], str], trust: GatewayTrust | None = None) -> None:
        self._http = http
        self._base_url = base_url
        self._trust = trust

    def place_category(self, place_id: str, viewer_id: str) -> str:
        # Place detail enforces the same visibility check as /attributes and includes the primary category id.
        try:
            response = self._http.get(
                f"{self._base_url()}/api/places/{quote(place_id, safe='')}",
                headers=identity_headers(self._trust, viewer_id),
            )
            response.raise_for_status()
            return PlaceCategoryReply.model_validate(response.json()).data.primary_category_id
        except httpx.HTTPStatusError as failure:
            status = failure.response.status_code
            if status in {401, 403, 404}:
                raise ApiError(status, "Không thể truy cập địa điểm") from failure
            raise RecommendationInputUnavailableError(type(failure).__name__) from failure
        except Exception as failure:
            raise RecommendationInputUnavailableError(type(failure).__name__) from failure

    def places(self) -> Iterator[PlaceInput]:
        try:
            base_url = self._base_url()
            cursor = ""
            while True:
                response = self._http.get(
                    f"{base_url}/internal/places/recommendation-input", params={"after": cursor, "limit": 100}
                )
                response.raise_for_status()
                page = PlacePage.model_validate(response.json())
                yield from page.places
                if page.next_cursor is None:
                    return
                if page.next_cursor == cursor:
                    raise ValueError("Pagination did not advance")
                cursor = page.next_cursor
        except Exception as failure:
            raise RecommendationInputUnavailableError(type(failure).__name__) from failure

    def published_place(self, post_id: str, owner_id: str) -> str | None:
        # Moderation also publishes pending SHAREs, which the internal taste-input read does not return.
        # Use the existing typed reader in the owner context carried by the moderation event.
        try:
            response = self._http.get(
                f"{self._base_url()}/api/posts/{quote(post_id, safe='')}",
                headers=identity_headers(self._trust, owner_id),
            )
            if response.status_code == 404:
                return None
            response.raise_for_status()
            post = PublishedPostReply.model_validate(response.json()).data
            return post.place_id if post.publish_status == "PUBLISHED" else None
        except Exception as failure:
            raise RecommendationInputUnavailableError(type(failure).__name__) from failure

    def visible_friend_review_authors(self, viewer_id: str, review_ids: list[str]) -> dict[str, str]:
        # BR-09: the catalog strips FRIENDS authors. Reuse post-service's viewer-aware read to establish access.
        if not review_ids:
            return {}
        try:
            url = f"{self._base_url()}/internal/posts/batch"
            authors = {}
            for ids in batched(review_ids, 40):
                response = self._http.get(url, params={"ids": ",".join(ids), "viewerId": viewer_id})
                response.raise_for_status()
                posts = VisiblePostBatch.model_validate(response.json()).data
                authors.update(
                    {post.id: post.author_id for post in posts if post.privacy == "FRIENDS" and post.id in ids}
                )
            return authors
        except Exception as failure:
            raise RecommendationInputUnavailableError(type(failure).__name__) from failure


class UserRecommendationClient:
    def __init__(self, http: httpx.Client, base_url: Callable[[], str]) -> None:
        self._http = http
        self._base_url = base_url

    def relationships(self, user_id: str) -> Relationships:
        try:
            response = self._http.get(
                f"{self._base_url()}/internal/users/recommendation-relationships", params={"viewerId": user_id}
            )
            response.raise_for_status()
            return Relationships.model_validate(response.json())
        except Exception as failure:
            raise RecommendationInputUnavailableError(type(failure).__name__) from failure
