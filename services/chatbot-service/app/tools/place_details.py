"""Tools · details Command · collect visible facts and reviews for one place."""

import asyncio

from pydantic import Field

from app.clients.models import Identifier
from app.clients.post_service import PostService
from app.facts import PlaceFacts
from app.tools.base import Arguments, Command, ToolContext, ToolResult


class DetailArguments(Arguments):
    place_id: Identifier = Field(alias="placeId")


class PlaceDetails(Command[DetailArguments]):
    name = "place_details"
    description = "Read a place by ID, its official rating and attributes and recent visible reviews."
    status = ("Đang xem thông tin quán...", "Checking place details...")
    guidance = (
        "Dùng cho thông tin hoặc đánh giá của một quán cụ thể. Không đoán danh tính người viết. "
        "Ví dụ: Quán Mây ở đâu? What do people say about Lá?"
    )
    arguments = DetailArguments

    def __init__(self, post: PostService) -> None:
        self._post = post

    async def facts(self, caller: str, place_id: str) -> PlaceFacts | None:
        place = await self._post.place(caller, place_id)
        if place is None:
            return None
        rating, attributes = await asyncio.gather(
            self._post.rating(caller, place_id), self._post.attributes(caller, place_id)
        )
        data = place.model_dump() | {"rating": rating.rating, "review_count": rating.n_review}
        return PlaceFacts(**data, attributes=attributes)

    async def run(self, context: ToolContext, arguments: DetailArguments) -> ToolResult:
        place_id = arguments.place_id
        place = await self.facts(context.caller, place_id)
        if place is None:
            return ToolResult(error="PLACE_NOT_AVAILABLE")
        return ToolResult(places=[place], reviews=await self._post.reviews(context.caller, place_id))
