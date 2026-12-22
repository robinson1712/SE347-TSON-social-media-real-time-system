"""Tools · comparison Command · gather details for a bounded set of places."""

import asyncio

from pydantic import Field, field_validator

from app.clients.models import Identifier
from app.tools.base import Arguments, Command, ToolContext, ToolResult
from app.tools.place_details import PlaceDetails


class CompareArguments(Arguments):
    place_ids: list[Identifier] = Field(alias="placeIds", min_length=2, max_length=4)

    @field_validator("place_ids")
    @classmethod
    def distinct_ids(cls, ids: list[str]) -> list[str]:
        if len(set(ids)) != len(ids):
            raise ValueError("places must be distinct")
        return ids


class ComparePlaces(Command[CompareArguments]):
    name = "compare_places"
    description = "Compare two to four distinct place IDs using official rating, review counts and attribute scores."
    status = ("Đang so sánh các quán...", "Comparing places...")
    guidance = "Dùng khi cần so sánh các quán cụ thể. Ví dụ: So sánh Mây với Lá; Which is quieter, Mây or Lá?"
    arguments = CompareArguments

    def __init__(self, details: PlaceDetails) -> None:
        self._details = details

    async def run(self, context: ToolContext, arguments: CompareArguments) -> ToolResult:
        facts = await asyncio.gather(
            *(self._details.facts(context.caller, place_id) for place_id in arguments.place_ids)
        )
        if any(place is None for place in facts):
            return ToolResult(error="PLACE_NOT_AVAILABLE")
        return ToolResult(kind="comparison", places=[place for place in facts if place is not None])
