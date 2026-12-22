"""Find caller-visible catalog places near an in-memory origin.

Bước 1: Read a bounded set of catalog pages with the requested filters.
Bước 2: Sort by distance and select within the requested radius or the fallback.
"""

from dataclasses import dataclass, replace
from math import asin, cos, radians, sin, sqrt
from typing import Any

from app.clients.models import Place
from app.clients.post_service import PostService

type Coordinates = tuple[float, float]

_EARTH_RADIUS_KM = 6371
_PAGES = 3
_PAGE_SIZE = 100
_DISTANCE_STEP_METERS = 50
_FALLBACK_METERS = 30_000


def haversine_km(start: Coordinates, end: Coordinates) -> float:
    latitude, longitude = map(radians, start)
    other_latitude, other_longitude = map(radians, end)
    root = sin((other_latitude - latitude) / 2) ** 2
    root += cos(latitude) * cos(other_latitude) * sin((other_longitude - longitude) / 2) ** 2
    return 2 * _EARTH_RADIUS_KM * asin(sqrt(root))


@dataclass(frozen=True)
class NearbyPlace:
    place: Place
    meters: float
    area_id: str | None = None

    @property
    def rounded_meters(self) -> int:
        # NFR-15: project only rounded distances, e.g. 1,223 m becomes 1,200 m.
        return round(self.meters / _DISTANCE_STEP_METERS) * _DISTANCE_STEP_METERS


async def nearby_places(
    post: PostService, caller: str, params: dict[str, Any], origin: Coordinates, *, radius_meters: int, limit: int
) -> tuple[list[NearbyPlace], bool]:
    candidates: dict[str, NearbyPlace] = {}
    # Bước 1: NFR-15: only catalog filters and paging are sent downstream.
    for page in range(_PAGES):
        rows = await post.catalog_search(caller, {**params, "page": page}, size=_PAGE_SIZE)
        for row in rows:
            point = row.location
            if point is None or point.latitude is None or point.longitude is None:
                continue
            if (place := row.visible_place()) is not None:
                meters = haversine_km(origin, (point.latitude, point.longitude)) * 1000
                candidates[place.place_id] = NearbyPlace(place, meters, row.area_id)
        if len(rows) < _PAGE_SIZE:
            break

    # Bước 2: Apply the radius before rounding so 5,010 m stays outside a 5 km search.
    ordered = sorted(candidates.values(), key=lambda row: row.meters)
    inside = [row for row in ordered if row.meters <= radius_meters]
    selected = inside or [row for row in ordered if row.meters <= _FALLBACK_METERS]
    shown = selected[:limit]
    rated = await post.with_ratings(caller, [row.place for row in shown])
    areas = await post.area_names(caller) if any(row.area_id for row in shown) else {}
    result = [
        replace(row, place=place.model_copy(update={"area": areas.get(row.area_id or "")}))
        for row, place in zip(shown, rated, strict=True)
    ]
    return result, bool(selected and not inside)
