"""Persistence of review analyses."""

from collections import defaultdict

from sqlalchemy import delete, select

from app.db import SessionFactory
from app.models import ReviewAnalysis, ReviewAspect


class AnalysisStore:
    def __init__(self, sessions: SessionFactory) -> None:
        self._sessions = sessions

    def analysis(self, review_id: str) -> ReviewAnalysis | None:
        with self._sessions() as session:
            return session.get(ReviewAnalysis, review_id)

    def analyses(self, review_ids: list[str]) -> dict[str, ReviewAnalysis]:
        if not review_ids:
            return {}
        with self._sessions() as session:
            rows = session.scalars(select(ReviewAnalysis).where(ReviewAnalysis.review_id.in_(review_ids)))
            return {row.review_id: row for row in rows}

    def aspects(self, review_ids: list[str]) -> dict[str, list[ReviewAspect]]:
        if not review_ids:
            return {}
        grouped: dict[str, list[ReviewAspect]] = defaultdict(list)
        with self._sessions() as session:
            for aspect in session.scalars(select(ReviewAspect).where(ReviewAspect.review_id.in_(review_ids))):
                grouped[aspect.review_id].append(aspect)
        return grouped

    def replace(self, analysis: ReviewAnalysis, aspects: list[ReviewAspect]) -> None:
        """Persists one review's analysis atomically, replacing any older analysis of the same review."""
        with self._sessions() as session, session.begin():
            session.execute(delete(ReviewAspect).where(ReviewAspect.review_id == analysis.review_id))
            session.merge(analysis)
            session.flush()
            session.add_all(aspects)
