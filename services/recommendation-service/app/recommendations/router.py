"""Authenticated recommendation reads and feedback, using the existing gateway identity (BR-09)."""

from typing import Annotated, Any

from fastapi import APIRouter, Depends, Header, Path, Query, Request, Response
from pydantic import BaseModel, ConfigDict, StrictBool

from app.errors import ApiError, success
from app.identity import current_user_id
from app.recommendations.proactive import ProactiveRecommendations
from app.recommendations.schemas import EventBatch, FeedbackContext, RecommendQuery
from app.recommendations.service import RecommendationService
from app.recommendations.store import Interaction

router = APIRouter(prefix="/api/recommendations")
UserId = Annotated[str, Depends(current_user_id)]
PlaceId = Annotated[str, Path(min_length=1, max_length=255)]


def _service(request: Request) -> RecommendationService:
    return request.app.state.recommendation_service


Service = Annotated[RecommendationService, Depends(_service)]


class ProactivePreferenceBody(BaseModel):
    model_config = ConfigDict(extra="forbid")

    enabled: StrictBool


def _proactive_preferences(request: Request) -> ProactiveRecommendations:
    return request.app.state.proactive_service


Preferences = Annotated[ProactiveRecommendations, Depends(_proactive_preferences)]


def _origin(query: RecommendQuery, header: str | None) -> tuple[float, float] | None:
    if query.lat is not None and query.lng is not None:
        return query.lat, query.lng
    if header is None:
        return None
    try:
        lat, lng = map(float, header.split(","))
        RecommendQuery(lat=lat, lng=lng)
    except ValueError as failure:
        raise ApiError(400, "lat and lng must be valid coordinates") from failure
    return lat, lng


@router.get("")
def recommendations(
    user_id: UserId,
    service: Service,
    response: Response,
    query: Annotated[RecommendQuery, Query()],
    location: Annotated[str | None, Header(alias="X-Recommendation-Origin")] = None,
) -> dict[str, Any]:
    # NFR-15: request coordinates are used for ranking only; exclude personalised results from caches.
    response.headers["Cache-Control"] = "private, no-store"
    origin = _origin(query, location)
    return success(
        service.recommend(
            user_id,
            origin,
            query.limit,
            query.intent,
            query.locale,
            category_id=query.category_id,
            place_ids=set(query.place_ids.split(",")) if query.place_ids is not None else None,
        ).model_dump(by_alias=True, mode="json")
    )


@router.get("/saved")
def saved(user_id: UserId, service: Service, response: Response) -> dict[str, Any]:
    response.headers["Cache-Control"] = "private, no-store"
    return success([row.model_dump(by_alias=True, mode="json") for row in service.saved(user_id)])


@router.get("/me/proactive")
def get_proactive(user_id: UserId, preferences: Preferences, response: Response) -> dict[str, Any]:
    response.headers["Cache-Control"] = "private, no-store"
    return success({"enabled": preferences.enabled(user_id)})


@router.put("/me/proactive")
def put_proactive(body: ProactivePreferenceBody, user_id: UserId, preferences: Preferences) -> dict[str, Any]:
    preferences.set_enabled(user_id, body.enabled)
    return success({"enabled": body.enabled})


@router.put("/saved/{place_id}")
def save(place_id: PlaceId, user_id: UserId, service: Service, body: FeedbackContext | None = None) -> dict[str, Any]:
    context = body or FeedbackContext()
    service.save(user_id, place_id, context.position, context.model_version, context.request_id)
    return success()


@router.delete("/saved/{place_id}")
def unsave(place_id: PlaceId, user_id: UserId, service: Service) -> dict[str, Any]:
    service.unsave(user_id, place_id)
    return success()


@router.post("/events")
def log_events(body: EventBatch, user_id: UserId, service: Service) -> dict[str, Any]:
    service.record(
        user_id,
        [Interaction(event.place_id, event.type, event.position) for event in body.events],
        body.model_version,
        body.request_id,
    )
    return success()


@router.post("/{place_id}/dismiss")
def dismiss(
    place_id: PlaceId, user_id: UserId, service: Service, body: FeedbackContext | None = None
) -> dict[str, Any]:
    context = body or FeedbackContext()
    service.dismiss(user_id, place_id, context.position, context.model_version, context.request_id)
    return success()


@router.delete("/{place_id}/dismiss")
def undo_dismiss(place_id: PlaceId, user_id: UserId, service: Service) -> dict[str, Any]:
    service.undo_dismissal(user_id, place_id)
    return success()
