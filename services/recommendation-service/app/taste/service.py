"""Builds the "Gu của bạn" profile of the CALLING user (BR-09: a user only ever sees and edits their own profile;
the user id comes from the gateway-set identity, never from a request parameter).

Flow of ``TasteProfileService.my_taste``:

1. Read the user's PUBLISHED reviews, their attribute answers and platform selection rates from post-service
   (read-only; if post-service is down the request fails fast with 503).
2. Make sure each review has an up-to-date AI analysis (aspects + embedding): reused when the text is unchanged,
   recomputed when edited, skipped when no AI key is configured.
3. Turn reviews + analyses into ``ReviewSignal`` values and run the pure ``calculator.compute``.
4. Remove aspects the user marked "Không đúng", store the semantic vector, and map to the response.

AI-derived aspects stay internal to this service; official ratings and attributes are never changed
(Invariant 8.3-7, BR-32, BR-41, BR-42).
"""

import logging
from collections import defaultdict
from dataclasses import dataclass
from datetime import datetime

from sqlalchemy import select
from sqlalchemy.dialects.postgresql import insert

from app.ai.base import AttributeOption
from app.ai.deadline import ai_deadline
from app.analysis.canonicalizer import AspectCanonicalizer
from app.analysis.claims import Clock, utc_now
from app.analysis.service import AnalyzedReview, ReviewAnalysisService
from app.client.post_service import (
    PostServiceUnavailableError,
    ReviewTasteInput,
    SelectionRate,
    TasteInputSource,
    TasteReview,
)
from app.db import SessionFactory
from app.errors import NotFoundError, ServiceUnavailableError
from app.models import CanonicalAspect, UserAspectOverride, UserTasteVector
from app.recommendations.domain import Preference, Taste
from app.taste import calculator
from app.taste.calculator import AspectScore, Mention, OfficialAttribute, RatedAttribute, ReviewSignal, TasteProfile
from app.taste.schemas import AspectView, CategoryShareView, TasteResponse

log = logging.getLogger(__name__)

NEUTRAL_PLATFORM_RATE = 0.25
"""Platform prior while a category has no review at all."""


@dataclass(frozen=True)
class TasteSnapshot:
    """The rendered taste profile and the internal signals needed by discovery."""

    response: TasteResponse
    vector: list[float] | None
    attributes_by_category: dict[str, list[AttributeOption]]
    reviewed_place_ids: frozenset[str]
    """Places the user already reviewed (any visibility): discovery never recommends them again."""
    profile_confidence: float

    def ranking_taste(self) -> Taste:
        return Taste(
            {
                row.key: Preference(row.label, row.interest, row.confidence, row.strictness)
                for row in self.response.aspects
            },
            self.vector,
        )


class TasteProfileService:
    def __init__(
        self,
        post_service: TasteInputSource,
        analysis: ReviewAnalysisService,
        canonicalizer: AspectCanonicalizer,
        sessions: SessionFactory,
        clock: Clock = utc_now,
        ai_budget_seconds: float = 15.0,
    ) -> None:
        self._ai_budget_seconds = ai_budget_seconds
        self._post_service = post_service
        self._analysis = analysis
        self._canonicalizer = canonicalizer
        self._sessions = sessions
        self._clock = clock

    def my_taste(self, user_id: str) -> TasteResponse:
        # Own scope: the profile page must answer within the frontend's 20 s even on a first visit.
        with ai_deadline(self._ai_budget_seconds):
            return self.snapshot(user_id).response

    def snapshot(self, user_id: str) -> TasteSnapshot:
        # Bước 1: reviews and platform statistics from post-service.
        taste_input = self._fetch_taste_input(user_id)

        # Bước 2: AI analysis per review (reuse / re-analyse edited / skip when AI is not configured).
        attributes = attributes_by_category(taste_input)
        analyzed = self._analysis.ensure_analyzed(taste_input.reviews, attributes)

        # Bước 3: compute the profile from ratings, AI mentions and embeddings.
        signals = [_to_signal(review, analyzed.get(review.review_id)) for review in taste_input.reviews]
        profile = calculator.compute(signals, _official_attributes(taste_input), self._clock())

        # Bước 4: apply the user's corrections, keep the semantic vector for later stories, build the response.
        hidden = self._hidden_keys(user_id)
        visible = [aspect for aspect in profile.aspects if aspect.key not in hidden]
        self._store_semantic_vector(user_id, profile.semantic_vector, len(taste_input.reviews))
        response = self._to_response(taste_input, len(analyzed), profile, visible)
        reviewed = frozenset(review.place_id for review in taste_input.reviews)
        return TasteSnapshot(response, profile.semantic_vector, attributes, reviewed, profile.profile_confidence)

    def set_hidden(self, user_id: str, aspect_key: str, hidden: bool) -> None:
        """Persists the user's "Không đúng" correction for one aspect of their own profile."""
        with self._sessions() as session, session.begin():
            if session.get(CanonicalAspect, aspect_key) is None:
                raise NotFoundError("Unknown aspect")
            session.execute(
                insert(UserAspectOverride)
                .values(user_id=user_id, aspect_key=aspect_key, hidden=hidden)
                .on_conflict_do_update(index_elements=["user_id", "aspect_key"], set_={"hidden": hidden})
            )

    def _fetch_taste_input(self, user_id: str) -> ReviewTasteInput:
        try:
            return self._post_service.taste_input(user_id)
        except PostServiceUnavailableError as failure:
            # Error class only: the message of a transport error must not be echoed into logs (NFR-06).
            log.warning("post-service unavailable for taste input: %s", failure)
            raise ServiceUnavailableError("Chưa lấy được các bài review của bạn, vui lòng thử lại sau.") from failure

    def _hidden_keys(self, user_id: str) -> set[str]:
        with self._sessions() as session:
            rows = session.scalars(
                select(UserAspectOverride.aspect_key).where(
                    UserAspectOverride.user_id == user_id, UserAspectOverride.hidden.is_(True)
                )
            )
            return set(rows)

    def _store_semantic_vector(self, user_id: str, vector: list[float] | None, review_count: int) -> None:
        if vector is None:
            return
        now: datetime = self._clock()
        with self._sessions() as session, session.begin():
            # Upsert: a simultaneous request of the same user writes an equivalent vector, so the race is harmless.
            session.execute(
                insert(UserTasteVector)
                .values(user_id=user_id, vector=vector, review_count=review_count, computed_at=now)
                .on_conflict_do_update(
                    index_elements=["user_id"],
                    set_={"vector": vector, "review_count": review_count, "computed_at": now},
                )
            )

    def _to_response(
        self, taste_input: ReviewTasteInput, analyzed_reviews: int, profile: TasteProfile, visible: list[AspectScore]
    ) -> TasteResponse:
        # Official aspects get their canonical row now, so the user can hide them even if no AI ever ran.
        attribute_names = {rate.attribute_id: rate.attribute_name for rate in taste_input.selection_rates}
        for aspect in visible:
            if aspect.official:
                self._canonicalizer.official_key(aspect.key, attribute_names[aspect.key])
        with self._sessions() as session:
            rows = session.scalars(
                select(CanonicalAspect).where(CanonicalAspect.aspect_key.in_([a.key for a in visible]))
            )
            canonical = {row.aspect_key: row for row in rows}

        aspects = [
            AspectView(
                key=aspect.key,
                label=canonical[aspect.key].label,
                official=aspect.official,
                attribute_id=canonical[aspect.key].official_attribute_id,
                interest=aspect.interest,
                strictness=aspect.strictness,
                sentiment=aspect.sentiment,
                confidence=aspect.confidence,
                supporting_reviews=aspect.supporting_reviews,
                evidence=aspect.evidence,
            )
            for aspect in visible
        ]
        mix = [
            CategoryShareView(category_id=c.category_id, label=c.category_name, share=c.share)
            for c in profile.category_mix
        ]
        return TasteResponse(
            ai_configured=self._analysis.ai_configured,
            analyzed_reviews=analyzed_reviews,
            total_reviews=len(taste_input.reviews),
            category_mix=mix,
            aspects=aspects,
        )


def attributes_by_category(taste_input: ReviewTasteInput) -> dict[str, list[AttributeOption]]:
    grouped: dict[str, list[AttributeOption]] = defaultdict(list)
    for rate in taste_input.selection_rates:
        grouped[rate.category_id].append(AttributeOption(rate.attribute_id, rate.attribute_name))
    return grouped


def _official_attributes(taste_input: ReviewTasteInput) -> list[OfficialAttribute]:
    return [
        OfficialAttribute(rate.attribute_id, rate.category_id, _platform_rate(rate))
        for rate in taste_input.selection_rates
    ]


def _platform_rate(rate: SelectionRate) -> float:
    """Share of the category's reviews that rated the attribute; neutral while the category has no review."""
    return NEUTRAL_PLATFORM_RATE if rate.total_reviews == 0 else rate.answered_reviews / rate.total_reviews


def _to_signal(review: TasteReview, analysis: AnalyzedReview | None) -> ReviewSignal:
    rated = [
        RatedAttribute(a.attribute_id, a.score, None if a.place_average_score is None else float(a.place_average_score))
        for a in review.attribute_answers
    ]
    mentions = [] if analysis is None else [Mention(a.aspect_key, a.sentiment, a.evidence) for a in analysis.aspects]
    embedding = None if analysis is None else analysis.analysis.embedding
    return ReviewSignal(
        review.primary_category_id, review.primary_category_name, review.published_at, rated, mentions, embedding
    )
