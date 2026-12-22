"""Atomic "I am analysing this review" marker, so concurrent requests never both pay for the same AI call.

``try_claim``: insert a row keyed by review id. The primary key lets exactly one inserter win. A loser may still take
the claim over, but only if the holder is older than the timeout (it crashed): the conditional UPDATE is atomic, so
two takers cannot both succeed.
"""

from collections.abc import Callable
from datetime import UTC, datetime, timedelta

from sqlalchemy import delete, update
from sqlalchemy.dialects.postgresql import insert

from app.db import SessionFactory
from app.models import AnalysisClaim

Clock = Callable[[], datetime]


def utc_now() -> datetime:
    return datetime.now(UTC)


class AnalysisClaims:
    def __init__(self, sessions: SessionFactory, timeout: timedelta, clock: Clock = utc_now) -> None:
        self._sessions = sessions
        self._timeout = timeout
        self._clock = clock

    def try_claim(self, review_id: str) -> bool:
        now = self._clock()
        with self._sessions() as session, session.begin():
            inserted = session.scalar(
                insert(AnalysisClaim)
                .values(review_id=review_id, claimed_at=now)
                .on_conflict_do_nothing(index_elements=["review_id"])
                .returning(AnalysisClaim.review_id)
            )
            if inserted is not None:
                return True
            taken_over = session.scalar(
                update(AnalysisClaim)
                .where(AnalysisClaim.review_id == review_id, AnalysisClaim.claimed_at < now - self._timeout)
                .values(claimed_at=now)
                .returning(AnalysisClaim.review_id)
            )
            return taken_over is not None

    def release(self, review_id: str) -> None:
        with self._sessions() as session, session.begin():
            session.execute(delete(AnalysisClaim).where(AnalysisClaim.review_id == review_id))
