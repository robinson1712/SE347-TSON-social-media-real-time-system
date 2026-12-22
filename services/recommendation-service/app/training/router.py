"""Direct-service operator endpoint. The gateway routes only /api/recommendations/**."""

from secrets import compare_digest
from typing import Annotated, Any

from fastapi import APIRouter, Header, Request

from app.errors import ApiError, success
from app.training.service import TrainingService

router = APIRouter()


@router.post("/internal/recommendations/retrain", include_in_schema=False)
def retrain(
    request: Request, token: Annotated[str | None, Header(alias="X-Recommendation-Retrain-Token")] = None
) -> dict[str, Any]:
    secret: str = request.app.state.retrain_token
    if not secret:
        raise ApiError(404, "Not found")
    if token is None or not compare_digest(token.encode(), secret.encode()):
        raise ApiError(403, "Invalid retrain credentials")
    training: TrainingService = request.app.state.training_service
    return success(training.run())
