""" "Gu của bạn": the caller's own taste profile. The user id is the gateway-authenticated identity only (BR-09)."""

from typing import Annotated, Any

from fastapi import APIRouter, Depends, Request

from app.errors import success
from app.identity import current_user_id
from app.taste.schemas import HideAspectRequest
from app.taste.service import TasteProfileService

router = APIRouter(prefix="/api/recommendations/me/taste")

UserId = Annotated[str, Depends(current_user_id)]


def _service(request: Request) -> TasteProfileService:
    return request.app.state.taste_service


Service = Annotated[TasteProfileService, Depends(_service)]


@router.get("")
def my_taste(user_id: UserId, service: Service) -> dict[str, Any]:
    return success(service.my_taste(user_id).model_dump(by_alias=True))


@router.put("/aspects/{key}")
def hide_aspect(key: str, body: HideAspectRequest, user_id: UserId, service: Service) -> dict[str, Any]:
    """ "Không đúng" (hidden = true) removes an aspect from the profile; hidden = false brings it back."""
    service.set_hidden(user_id, key, body.hidden)
    return success()
