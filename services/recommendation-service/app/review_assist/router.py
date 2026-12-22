"""Authenticated review draft score suggestions and privacy warnings."""

from typing import Annotated, Any

from fastapi import APIRouter, Depends, Request, Response
from pydantic import BaseModel, ConfigDict, Field, StringConstraints

from app.errors import success
from app.identity import current_user_id
from app.review_assist.privacy import ReviewPrivacyService, Visibility
from app.review_assist.service import ReviewAssistService

router = APIRouter(prefix="/api/recommendations/review-assist")
UserId = Annotated[str, Depends(current_user_id)]
MAX_REVIEW_CONTENT_LENGTH = 4000


class ReviewDraft(BaseModel):
    model_config = ConfigDict(extra="forbid")

    place_id: Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=255)] = Field(
        alias="placeId"
    )
    content: Annotated[str, StringConstraints(max_length=MAX_REVIEW_CONTENT_LENGTH, pattern=r"\S")]


class PrivacyDraft(BaseModel):
    model_config = ConfigDict(extra="forbid")

    content: Annotated[str, StringConstraints(max_length=MAX_REVIEW_CONTENT_LENGTH)]
    visibility: Visibility


def _service(request: Request) -> ReviewAssistService:
    return request.app.state.review_assist_service


@router.post("/scores")
def scores(
    body: ReviewDraft,
    user_id: UserId,
    service: Annotated[ReviewAssistService, Depends(_service)],
    response: Response,
) -> dict[str, Any]:
    response.headers["Cache-Control"] = "private, no-store"
    suggestions = service.suggest(user_id, body.place_id, body.content)
    return success([suggestion.model_dump(by_alias=True) for suggestion in suggestions])


def _privacy_service(request: Request) -> ReviewPrivacyService:
    return request.app.state.review_privacy_service


@router.post("/privacy", dependencies=[Depends(current_user_id)])
def privacy(
    body: PrivacyDraft,
    service: Annotated[ReviewPrivacyService, Depends(_privacy_service)],
    response: Response,
) -> dict[str, Any]:
    # Luồng: 1. Xác thực tại router. 2. Phân tích bản nháp. 3. Trả cảnh báo với trích dẫn riêng tư.
    hints = service.warn(body.content, body.visibility)
    response.headers["Cache-Control"] = "private, no-store"
    return success([hint.model_dump(mode="json") for hint in hints])
