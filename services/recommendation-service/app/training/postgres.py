"""PostgreSQL training data, atomic promotion and the serving model cache."""

from collections.abc import Iterator
from dataclasses import asdict, replace
from datetime import datetime
from itertools import groupby
from threading import Lock
from time import monotonic

from sqlalchemy import and_, func, select, update

from app.db import SessionFactory
from app.models import RankingModel, RecommendationEvent, RecommendationImpression
from app.recommendations.domain import CONFIG
from app.training.domain import LABEL_WINDOW, ActiveModel, Feedback, Impression, TrainingRun, ranking_config

PROMOTION_LOCK = 214_810_004
ACTIVE_MODEL_TTL_SECONDS = 30


class PostgresTrainingStore:
    def __init__(self, sessions: SessionFactory) -> None:
        self._sessions = sessions

    def load_active(self) -> ActiveModel:
        with self._sessions() as session:
            row = session.scalar(select(RankingModel).where(RankingModel.active))
            if row is None:
                return ActiveModel()
            return ActiveModel(ranking_config(row.version, row.weights), row.training_interactions, row.trained_at)

    def impressions(self, served_until: datetime) -> Iterator[Impression]:
        impression = RecommendationImpression
        event = RecommendationEvent
        query = (
            select(impression, event.type, event.at, event.position)
            .join(
                event,
                and_(
                    event.request_id == impression.request_id,
                    event.user_id == impression.user_id,
                    event.place_id == impression.place_id,
                    event.at.between(impression.served_at, impression.served_at + LABEL_WINDOW),
                ),
            )
            .where(impression.served_at <= served_until)
            .order_by(impression.request_id, impression.user_id, impression.place_id)
            .execution_options(yield_per=1000)
        )
        with self._sessions() as session:
            # Group in one query so each model run reads a consistent set of snapshot/event pairs.
            rows = session.execute(query)
            for row, events in groupby(rows, key=lambda result: result[0]):
                yield Impression(
                    str(row.request_id),
                    row.user_id,
                    row.place_id,
                    row.category_id,
                    row.position,
                    row.served_at,
                    row.features,
                    row.penalty,
                    row.similarities,
                    tuple(Feedback(kind, at, position) for _, kind, at, position in events),
                )

    def persist(self, run: TrainingRun) -> TrainingRun:
        with self._sessions() as session, session.begin():
            if run.active:
                # Serialize promotion even when no model is active. Recheck the baseline after acquiring the lock.
                session.execute(select(func.pg_advisory_xact_lock(PROMOTION_LOCK)))
                current = session.scalar(select(RankingModel.version).where(RankingModel.active))
                if (current or CONFIG.model_version) == run.baseline_version:
                    session.execute(update(RankingModel).where(RankingModel.active).values(active=False))
                else:
                    run = replace(run, active=False, reason="baseline_changed")
            session.add(RankingModel(**asdict(run)))
        return run


class ActiveModelCache:
    def __init__(self, store: PostgresTrainingStore) -> None:
        self._store = store
        self._lock = Lock()
        self._model = ActiveModel()
        self._expires = 0.0

    def get(self) -> ActiveModel:
        with self._lock:
            if monotonic() >= self._expires:
                self._model = self._store.load_active()
                self._expires = monotonic() + ACTIVE_MODEL_TTL_SECONDS
            return self._model

    def invalidate(self) -> None:
        with self._lock:
            self._expires = 0.0
