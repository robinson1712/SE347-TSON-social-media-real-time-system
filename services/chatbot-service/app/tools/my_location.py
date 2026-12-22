"""Tools · Command · tell the user roughly where they are, using the app's own catalog.

Bước 1: Ask for the location when this turn has none.
Bước 2: Find the nearest catalog places and take the area of the closest one.
"""

from dataclasses import dataclass

from app.clients.post_service import PostService
from app.facts import PlaceFacts
from app.intents import current_location_intent
from app.tools.base import Arguments, Command, ToolContext, ToolResult
from app.tools.location_answer import LocationView
from app.tools.nearby import nearby_places

# Beyond this distance the nearest place says little about the user's own area, so no area is named.
_AREA_RADIUS_METERS = 3000
_SHOWN_PLACES = 4


class MyLocationArguments(Arguments):
    pass


@dataclass
class MyLocationResult(ToolResult):
    # Set only when the nearest place is within 3 km: 150 m from a café in Quận 1 gives "Quận 1", 9 km gives None.
    area_name: str | None = None

    @property
    def view(self) -> LocationView:
        return LocationView(self, self.area_name)


class MyLocation(Command[MyLocationArguments]):
    name = "my_location"
    description = (
        "Get the user's current location and tell them which area they are in and what is nearby. "
        "Use when they ask where they are, which district they are in, or ask you to get or check their location "
        "without asking for a kind of place. The app asks for permission by itself."
    )
    status = ("Đang xem vị trí của bạn...", "Checking your location...")
    guidance = (
        "Dùng khi hỏi đang ở đâu, quận nào hoặc yêu cầu xem vị trí mà không tìm quán. Ứng dụng tự xin quyền, "
        "nên luôn gọi trước khi kết luận về quyền truy cập. Ví dụ: ktra giùm mình đang ở đâu; Get my location."
    )
    intent = current_location_intent()
    arguments = MyLocationArguments

    def __init__(self, post: PostService) -> None:
        self._post = post

    async def run(self, context: ToolContext, arguments: MyLocationArguments) -> ToolResult:
        # Bước 1: the browser is asked only after the user asked about their location.
        if context.location is None:
            return ToolResult(error=context.missing_location_error)

        # Bước 2: NFR-15: the result holds catalog places with rounded distances, never the user's coordinates.
        rows, _ = await nearby_places(
            self._post, context.caller, {}, context.location, radius_meters=_AREA_RADIUS_METERS, limit=_SHOWN_PLACES
        )
        nearest = rows[0] if rows else None
        area = nearest.place.area if nearest and nearest.meters <= _AREA_RADIUS_METERS else None
        return MyLocationResult(
            places=[PlaceFacts(**row.place.model_dump(), distance_meters=row.rounded_meters) for row in rows],
            area_name=area.name if area else None,
        )
