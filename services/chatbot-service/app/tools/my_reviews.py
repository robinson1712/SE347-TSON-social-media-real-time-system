"""Tools · Command · read the authenticated caller's published place reviews.

Bước 1: Read bounded author pages and filter by score.
Bước 2: Resolve distinct places with bounded concurrency and apply catalog filters.
Bước 3: Attach attribute labels and return the review facts.
"""

import asyncio
from collections.abc import Awaitable, Callable
from dataclasses import dataclass, field
from typing import Annotated

from pydantic import Field, ValidationInfo, field_validator

from app.clients.models import AuthorPost, CatalogPlace, CategoryId
from app.clients.post_service import PostService
from app.errors import DataUnavailableError
from app.facts import OwnReview, PlaceFacts
from app.intents import own_reviews_intent
from app.safety.text import fold
from app.tools.base import Arguments, Command, ToolContext, ToolResult
from app.tools.own_reviews_answer import OwnReviewsView

_PAGE_SIZE = 50
_MAX_CONCURRENT_READS = 6
Score = Annotated[int, Field(ge=1, le=5)]


async def _read_each[T](ids: list[str], read: Callable[[str], Awaitable[T]]) -> dict[str, T]:
    """Read every distinct ID once, a few at a time."""
    slots = asyncio.Semaphore(_MAX_CONCURRENT_READS)

    async def bounded(key: str) -> T:
        async with slots:
            return await read(key)

    keys = list(dict.fromkeys(ids))
    return dict(zip(keys, await asyncio.gather(*(bounded(key) for key in keys)), strict=True))


class MyReviewsArguments(Arguments):
    category_id: CategoryId | None = Field(default=None, alias="categoryId")
    place_name: str | None = Field(default=None, alias="placeName", min_length=1, max_length=160)
    min_score: Score | None = Field(default=None, alias="minScore")
    max_score: Score | None = Field(default=None, alias="maxScore", description="At least minScore if both are set.")
    limit: int = Field(default=5, ge=1, le=10)

    @field_validator("max_score")
    @classmethod
    def ordered_scores(cls, maximum: int | None, info: ValidationInfo) -> int | None:
        minimum = info.data.get("min_score")
        if minimum is not None and maximum is not None and minimum > maximum:
            raise ValueError("maxScore must be at least minScore")
        return maximum


@dataclass
class MyReviewsResult(ToolResult):
    own_reviews: list[OwnReview] = field(default_factory=list)
    total_found: int = 0

    @property
    def view(self) -> OwnReviewsView:
        return OwnReviewsView(self, self.total_found)


class MyReviews(Command[MyReviewsArguments]):
    name = "my_reviews"
    description = (
        "Read the current user's own published place reviews, newest first. "
        "Use for my reviews, which places I reviewed, or places I rated low or high. "
        "Optional categoryId, placeName, minScore, maxScore and limit. Never accepts an author or user ID."
    )
    status = ("Đang đọc đánh giá của bạn...", "Reading your reviews...")
    guidance = (
        "Chỉ dùng cho đánh giá của chính người đang chat. Dùng maxScore khi hỏi điểm thấp. NO_OWN_REVIEWS nghĩa là "
        "không có đánh giá phù hợp. Khi muốn đọc review, nêu số sao và trích ngắn text theo thứ tự ownReviews. "
        "Mỗi câu chỉ nêu ownScore của một quán và nói rõ đó là điểm người dùng chấm. Dùng tên dạng văn bản khi "
        "không có link. Nếu hỏi review do người khác viết, không gọi công cụ này và nói chưa hỗ trợ. "
        "Ví dụ: Lấy review hiện tại của mình; Which places did I review poorly?"
    )
    intent = own_reviews_intent()
    arguments = MyReviewsArguments

    def __init__(self, post: PostService) -> None:
        self._post = post

    async def run(self, context: ToolContext, arguments: MyReviewsArguments) -> ToolResult:
        # Bước 1: BR-09 / NFR-10: read only the caller's own posts. The model never supplies an author ID.
        posts = await self._published_reviews(context.caller, arguments)
        # Bước 2: apply the filters that need the catalog, then keep the newest ones up to the limit.
        matched, places, total = await self._filter_by_place(context.caller, posts, arguments)
        # Bước 3: attach attribute labels. Review text remains untrusted tool data.
        shown = matched[: arguments.limit]
        labels = await self._attribute_names(context.caller, shown, places)
        reviews = [self._own_review(post, places[post.place_id], labels.get(post.place_id, {})) for post in shown]
        areas = (
            await self._post.area_names(context.caller)
            if any(place and place.area_id for place in places.values())
            else {}
        )
        visible = [place.visible_place(areas) for post in shown if (place := places[post.place_id]) is not None]
        unique = list({place.place_id: place for place in visible if place is not None}.values())
        cards = {
            place.place_id: PlaceFacts(**place.model_dump())
            for place in await self._post.with_ratings(context.caller, unique)
        }
        return MyReviewsResult(
            places=list(cards.values()),
            own_reviews=reviews,
            total_found=total,
            empty_reason=None if reviews else "NO_OWN_REVIEWS",
        )

    async def _published_reviews(self, caller: str, arguments: MyReviewsArguments) -> list[AuthorPost]:
        rows = await self._post.author_posts(caller, limit=_PAGE_SIZE)
        posts = [
            post
            for post in rows
            if post.post_type == "REVIEW"
            and post.place_id is not None
            and post.author_id in (None, caller)
            and self._matches_score(post.score, arguments)
        ]
        return sorted(posts, key=lambda post: post.created_at, reverse=True)

    async def _filter_by_place(
        self, caller: str, posts: list[AuthorPost], arguments: MyReviewsArguments
    ) -> tuple[list[AuthorPost], dict[str, CatalogPlace | None], int]:
        """The matching reviews, their places and how many matched in all.

        Without a name or category filter only the shown reviews need a place, and every review read counts.
        """
        name = fold(arguments.place_name) if arguments.place_name else None
        filtered = name is not None or arguments.category_id is not None
        candidates = posts if filtered else posts[: arguments.limit]
        # Catalog outages fail the tool instead of hiding matching reviews.
        places = await _read_each(
            [post.place_id for post in candidates], lambda key: self._post.catalog_place(caller, key)
        )

        def matches(place: CatalogPlace | None) -> bool:
            if arguments.category_id and (place is None or place.category_id != arguments.category_id):
                return False
            return not name or (place is not None and name in fold(place.name))

        matched = [post for post in candidates if matches(places[post.place_id])]
        return matched, places, len(matched) if filtered else len(posts)

    async def _attribute_names(
        self, caller: str, shown: list[AuthorPost], places: dict[str, CatalogPlace | None]
    ) -> dict[str, dict[str, str]]:
        async def names(place_id: str) -> dict[str, str]:
            try:
                attributes = await self._post.attributes(caller, place_id)
            except DataUnavailableError:
                return {}
            return {attribute.attribute_id: attribute.name for attribute in attributes}

        answered = [post.place_id for post in shown if post.review and post.review.attributes and places[post.place_id]]
        return await _read_each(answered, names)

    @staticmethod
    def _own_review(post: AuthorPost, place: CatalogPlace | None, labels: dict[str, str]) -> OwnReview:
        answers = post.review.attributes[:12] if post.review is not None else []
        return OwnReview(
            post.place_id,
            place.name if place else None,
            post.score,
            post.created_at,
            (post.content or "")[:300],
            [labels[item.attribute_id][:100] for item in answers if item.attribute_id in labels],
        )

    @staticmethod
    def _matches_score(score: int | None, arguments: MyReviewsArguments) -> bool:
        if arguments.min_score is not None and (score is None or score < arguments.min_score):
            return False
        return arguments.max_score is None or (score is not None and score <= arguments.max_score)
