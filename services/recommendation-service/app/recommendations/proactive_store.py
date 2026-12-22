"""PostgreSQL inbox, retries, preferences and outbox for proactive recommendation."""

import json
from collections.abc import Callable, Iterator
from contextlib import contextmanager
from datetime import UTC, datetime
from uuid import NAMESPACE_URL, uuid5

from sqlalchemy import delete, func, select, update
from sqlalchemy.dialects.postgresql import insert
from sqlalchemy.orm import Session

from app.analysis.claims import Clock
from app.db import SessionFactory
from app.models import (
    ProactiveInputEvent,
    ProactiveNotification,
    ProactivePlaceApproval,
    ProactivePlaceRetry,
    ProactivePreference,
    RecommendationDismissal,
    UserTasteVector,
)
from app.recommendations.proactive_policy import MAX_PER_DAY, PlaceRecommendation, is_new

DeliveryGuard = Callable[[str, str, set[str]], bool]


def _day_start(now: datetime) -> datetime:
    return now.astimezone(UTC).replace(hour=0, minute=0, second=0, microsecond=0)


def _lock(session: Session, kind: str, identifier: str) -> None:
    session.execute(select(func.pg_advisory_xact_lock(func.hashtextextended(f"proactive:{kind}:{identifier}", 0))))


def _enabled(session: Session, user_id: str) -> bool:
    return session.scalar(select(ProactivePreference.enabled).filter_by(user_id=user_id)) is not False


def _dismissed(session: Session, user_id: str, place_id: str) -> bool:
    return session.get(RecommendationDismissal, (user_id, place_id)) is not None


def _at_daily_limit(session: Session, user_id: str, now: datetime) -> bool:
    count = session.scalar(
        select(func.count())
        .select_from(ProactiveNotification)
        .where(ProactiveNotification.user_id == user_id, ProactiveNotification.sent_at >= _day_start(now))
    )
    return count >= MAX_PER_DAY


class ProactiveEvaluation:
    """Inbox, retry and outbox changes for one evaluation commit together."""

    def __init__(self, session: Session) -> None:
        self._session = session

    def lock_place(self, place_id: str) -> None:
        # Approval and publication can arrive on different partitions/instances. Read the catalog after locking
        # so the later evaluation sees both the preceding approval and the already-committed review.
        _lock(self._session, "place", place_id)

    def record_approval(self, place_id: str, at: datetime) -> None:
        statement = insert(ProactivePlaceApproval).values(place_id=place_id, approved_at=at)
        self._session.execute(
            statement.on_conflict_do_update(
                index_elements=["place_id"],
                set_={"approved_at": func.least(ProactivePlaceApproval.approved_at, statement.excluded.approved_at)},
            )
        )

    def approval(self, place_id: str) -> datetime | None:
        return self._session.scalar(select(ProactivePlaceApproval.approved_at).filter_by(place_id=place_id))

    def due_retry_attempts(self, place_id: str, now: datetime) -> int | None:
        # Recheck under the place lock after a concurrent worker or new event may have changed the schedule.
        return self._session.scalar(
            select(ProactivePlaceRetry.attempts)
            .filter_by(place_id=place_id)
            .where(ProactivePlaceRetry.next_attempt_at <= now)
        )

    def schedule_retry(self, place_id: str, attempts: int, next_attempt_at: datetime) -> None:
        if attempts == 0:
            # New Kafka events can refresh the place while the original backoff is still pending.
            self._session.execute(
                insert(ProactivePlaceRetry)
                .values(place_id=place_id, attempts=attempts, next_attempt_at=next_attempt_at)
                .on_conflict_do_nothing()
            )
        else:
            self._session.execute(
                update(ProactivePlaceRetry)
                .where(ProactivePlaceRetry.place_id == place_id)
                .values(attempts=attempts, next_attempt_at=next_attempt_at)
            )

    def clear_retry(self, place_id: str) -> None:
        self._session.execute(delete(ProactivePlaceRetry).where(ProactivePlaceRetry.place_id == place_id))

    def candidates(self, place_id: str, now: datetime) -> list[str]:
        user_id = UserTasteVector.user_id
        opted_out = select(ProactivePreference.user_id).where(
            ProactivePreference.user_id == user_id, ProactivePreference.enabled.is_(False)
        )
        dismissed = select(RecommendationDismissal.user_id).where(
            RecommendationDismissal.user_id == user_id, RecommendationDismissal.place_id == place_id
        )
        already_queued = select(ProactiveNotification.user_id).where(
            ProactiveNotification.user_id == user_id, ProactiveNotification.place_id == place_id
        )
        sent_today = (
            select(func.count())
            .select_from(ProactiveNotification)
            .where(ProactiveNotification.user_id == user_id, ProactiveNotification.sent_at >= _day_start(now))
            .scalar_subquery()
        )
        return list(
            self._session.scalars(
                select(user_id)
                .where(~opted_out.exists(), ~dismissed.exists(), ~already_queued.exists(), sent_today < MAX_PER_DAY)
                .order_by(user_id)
            )
        )

    def queue(
        self, user_id: str, place_id: str, name: str, reason: str, now: datetime, evidence_authors: set[str]
    ) -> None:
        # A cancellation after an ambiguous broker ACK must still dedupe if a future trigger queues the same pair.
        event_id = uuid5(NAMESPACE_URL, "socialapp:place-recommendation:" + json.dumps([user_id, place_id]))
        self._session.execute(
            insert(ProactiveNotification)
            .values(
                user_id=user_id,
                place_id=place_id,
                event_id=event_id,
                place_name=name,
                reason=reason,
                queued_at=now,
                evidence_author_ids=sorted(evidence_authors),
            )
            .on_conflict_do_nothing(index_elements=["user_id", "place_id"])
        )


class ProactiveStore:
    def __init__(self, sessions: SessionFactory) -> None:
        self._sessions = sessions

    @contextmanager
    def evaluation(self, topic: str, event_id: str) -> Iterator[ProactiveEvaluation | None]:
        with self._sessions() as session, session.begin():
            claimed = session.scalar(
                insert(ProactiveInputEvent)
                .values(topic=topic, event_id=event_id)
                .on_conflict_do_nothing()
                .returning(ProactiveInputEvent.event_id)
            )
            yield ProactiveEvaluation(session) if claimed is not None else None

    @contextmanager
    def retry_evaluation(self, now: datetime) -> Iterator[tuple[ProactiveEvaluation, str] | None]:
        with self._sessions() as session, session.begin():
            place_id = session.scalar(
                select(ProactivePlaceRetry.place_id)
                .where(ProactivePlaceRetry.next_attempt_at <= now)
                .order_by(ProactivePlaceRetry.next_attempt_at, ProactivePlaceRetry.place_id)
                .limit(1)
            )
            yield (ProactiveEvaluation(session), place_id) if place_id is not None else None

    def enabled(self, user_id: str) -> bool:
        with self._sessions() as session:
            return _enabled(session, user_id)

    def set_enabled(self, user_id: str, enabled: bool) -> None:
        with self._sessions() as session, session.begin():
            # Also locks default-on users who do not yet have a preferences row.
            _lock(session, "user", user_id)
            session.execute(
                insert(ProactivePreference)
                .values(user_id=user_id, enabled=enabled)
                .on_conflict_do_update(index_elements=["user_id"], set_={"enabled": enabled})
            )

    def deliver_next(
        self, publish: Callable[[PlaceRecommendation], None], clock: Clock, allowed: DeliveryGuard
    ) -> bool:
        with self._sessions() as session, session.begin():
            pending = session.execute(
                select(ProactiveNotification.user_id, ProactiveNotification.place_id)
                .where(ProactiveNotification.sent_at.is_(None))
                .order_by(ProactiveNotification.queued_at, ProactiveNotification.event_id)
                .limit(1)
            ).first()
            if pending is None:
                return False

            user_id, place_id = pending
            _lock(session, "user", user_id)
            row = session.get(ProactiveNotification, (user_id, place_id))
            if row is None or row.sent_at is not None:
                return True
            now = clock()
            approved_at = session.scalar(select(ProactivePlaceApproval.approved_at).filter_by(place_id=place_id))
            if (
                not is_new(approved_at, now)
                or not _enabled(session, user_id)
                or _dismissed(session, user_id, place_id)
                or _at_daily_limit(session, user_id, now)
                or not allowed(user_id, place_id, set(row.evidence_author_ids or ()))
            ):
                session.delete(row)
                return True

            # Only mark sent after the broker ACK. A crash or ambiguous ACK reuses the same event id on retry.
            publish(PlaceRecommendation(row.event_id, user_id, place_id, row.place_name, row.reason, row.queued_at))
            row.sent_at = now
            row.evidence_author_ids = None
            return True
