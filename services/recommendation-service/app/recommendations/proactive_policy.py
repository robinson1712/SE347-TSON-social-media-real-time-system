"""Pure proactive recommendation eligibility and BR-09 notification copy."""

from dataclasses import dataclass
from datetime import datetime, timedelta
from uuid import UUID

from app.recommendations.presentation import known_aspect_copy, tier
from app.recommendations.scoring import Scored

MIN_ANALYZED_REVIEWS = 2
NEW_PLACE_WINDOW = timedelta(days=14)
MAX_PER_DAY = 1  # UTC calendar day, across all places
RETRY_DELAYS_MINUTES = (1, 5, 30, 120)


def is_new(approved_at: datetime | None, now: datetime) -> bool:
    return approved_at is not None and timedelta(0) <= now - approved_at < NEW_PLACE_WINDOW


def retry_delay(attempts: int) -> timedelta | None:
    # The number of completed retries indexes the next delay; the initial refresh leaves it at zero.
    if 0 <= attempts < len(RETRY_DELAYS_MINUTES):
        return timedelta(minutes=RETRY_DELAYS_MINUTES[attempts])
    return None


def match_reason(row: Scored, *, cold_start: bool) -> str | None:
    features = row.features
    if tier(features.semantic, features.aspect, cold_start=cold_start) != "strong":
        return None
    if not features.evidence or row.contributions["aspect"] <= 0:
        return None
    # BR-09: never use free-form labels, quotes or author info in a notification.
    # Shared aspect scoring already orders evidence by contribution to the user's match.
    strongest = features.evidence[0]
    label = known_aspect_copy(strongest.key, strongest.label)
    return f"được khen {label.lower()}" if label else "được khen về một điểm hợp gu bạn"


@dataclass(frozen=True)
class PlaceRecommendation:
    event_id: UUID
    recipient_id: str
    place_id: str
    place_name: str
    reason: str
    occurred_at: datetime
