"""proactive recommendation proactive recommendations.

Bước 1: Kafka acknowledges stale inputs and dispatches recent inputs to the GoF Observer subscribers.
Bước 2: Resolve the place, lock it and refresh its AI profile through the shared review claims (NFR-10).
Bước 3: For a recently approved place, schedule bounded retries for missing identifiable PUBLIC analyses.
         The worker runs each due retry through the same locked refresh and evaluation.
Bước 4: Require two current PUBLIC analyses and the active learned-ranking model's strong tier. Exclude reviewed
         places, dismissals, opt-outs, duplicates, daily limits and Blocks.
Bước 5: Commit the inbox, retry schedule and outbox together. Delivery rechecks eligibility under a
         recipient lock and records sent_at after the broker ACK. BR-09 copy only contains aggregate praise.
Bước 6: notification-service deduplicates on the stable event id and creates an actorless PLACE notification.
Bước 7: For You exposes the caller's persisted preference.
"""

import logging
from collections.abc import Callable
from datetime import datetime
from typing import Annotated

from pydantic import AwareDatetime, StringConstraints, ValidationError

from app.ai.base import AttributeOption
from app.analysis.claims import Clock, utc_now
from app.client.post_service import TasteInputSource, _Dto
from app.client.recommendation_inputs import PlaceInputSource, RelationshipSource
from app.recommendations.place_profiles import PlaceProfiles, public_reviews
from app.recommendations.proactive_policy import (
    MIN_ANALYZED_REVIEWS,
    NEW_PLACE_WINDOW,
    PlaceRecommendation,
    is_new,
    match_reason,
    retry_delay,
)
from app.recommendations.proactive_store import ProactiveEvaluation, ProactiveStore
from app.recommendations.scoring import RankInput, extract_features, score
from app.taste.service import TasteProfileService, attributes_by_category
from app.training.domain import ActiveModel

log = logging.getLogger(__name__)

PLACE_MODERATION = "place-moderation-events"
POST_CREATED = "post-created-events"
EventId = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=255)]


class ModerationEvent(_Dto):
    event_id: EventId
    event_type: str
    decision: str | None = None
    target_type: str
    target_id: EventId
    recipient_id: EventId
    occurred_at: AwareDatetime


class PostCreated(_Dto):
    post_id: EventId
    author_id: EventId


class TopicDispatcher:
    def __init__(self) -> None:
        self._subscribers: dict[str, list[Callable[[object], None]]] = {}

    def subscribe(self, topic: str, observer: Callable[[object], None]) -> None:
        self._subscribers.setdefault(topic, []).append(observer)

    @property
    def topics(self) -> tuple[str, ...]:
        return tuple(self._subscribers)

    def dispatch(self, topic: str, payload: object) -> None:
        for observer in self._subscribers.get(topic, ()):
            observer(payload)


class ProactiveRecommendations:
    def __init__(
        self,
        store: ProactiveStore,
        reviews: TasteInputSource,
        catalog: PlaceInputSource,
        published_place: Callable[[str, str], str | None],
        profiles: PlaceProfiles,
        taste: TasteProfileService,
        relationships: RelationshipSource,
        active_model: Callable[[], ActiveModel],
        clock: Clock = utc_now,
    ) -> None:
        self._store = store
        self._reviews = reviews
        self._catalog = catalog
        self._published_place = published_place
        self._profiles = profiles
        self._taste = taste
        self._relationships = relationships
        self._active_model = active_model
        self._clock = clock

    def enabled(self, user_id: str) -> bool:
        return self._store.enabled(user_id)

    def set_enabled(self, user_id: str, enabled: bool) -> None:
        self._store.set_enabled(user_id, enabled)

    def deliver_next(self, publish: Callable[[PlaceRecommendation], None]) -> bool:
        return self._store.deliver_next(publish, self._clock, self._can_deliver)

    def retry_next(self) -> None:
        with self._store.retry_evaluation(self._clock()) as due:
            if due is not None:
                evaluation, place_id = due
                self._refresh(evaluation, place_id)

    def _can_deliver(self, user_id: str, place_id: str, evidence_authors: set[str]) -> bool:
        # A durable outbox row may have waited during a broker outage. Recheck mutable upstream exclusions.
        if self._relationships.relationships(user_id).blocked_ids & evidence_authors:
            return False
        return all(review.place_id != place_id for review in self._reviews.taste_input(user_id).reviews)

    def moderation(self, payload: object) -> None:
        # Bước 1: only committed approvals and pending-post publications are relevant.
        try:
            event = ModerationEvent.model_validate(payload)
        except ValidationError:
            log.debug("Ignoring malformed PLACE_MODERATION event")
            return
        approved = event.event_type == "PROPOSAL_DECIDED" and event.target_type == "PLACE"
        published = event.event_type == "PENDING_POST_PUBLISHED" and event.target_type == "POST"
        if event.decision != "APPROVED" or not (approved or published):
            return
        with self._store.evaluation(PLACE_MODERATION, event.event_id) as evaluation:
            if evaluation is None:
                return
            if approved:
                self._refresh(evaluation, event.target_id, event.recipient_id, approved_at=event.occurred_at)
            else:
                self._published_post(evaluation, event.target_id, event.recipient_id, pending=True)

    def post_created(self, payload: object) -> None:
        try:
            event = PostCreated.model_validate(payload)
        except ValidationError:
            log.debug("Ignoring malformed POST_CREATED event")
            return
        # PostCreatedEvent has no eventId. A post's unique ID identifies its publication event.
        with self._store.evaluation(POST_CREATED, event.post_id) as evaluation:
            if evaluation is not None:
                self._published_post(evaluation, event.post_id, event.author_id)

    def _published_post(
        self, evaluation: ProactiveEvaluation, post_id: str, author_id: str, *, pending: bool = False
    ) -> None:
        # This internal read only returns PUBLISHED REVIEW rows, including ones absent from the public catalog.
        inputs = self._reviews.taste_input(author_id)
        place_id = next((review.place_id for review in inputs.reviews if review.review_id == post_id), None)
        if place_id is None and pending:
            place_id = self._published_place(post_id, author_id)
        if place_id is not None:
            self._refresh(evaluation, place_id, author_id, attributes_by_category(inputs))

    def _refresh(
        self,
        evaluation: ProactiveEvaluation,
        place_id: str,
        author_id: str | None = None,
        attributes: dict[str, list[AttributeOption]] | None = None,
        *,
        approved_at: datetime | None = None,
    ) -> None:
        # Bước 2: catalog membership ensures the place is ACTIVE (BR-37/40). Profile writes are fingerprinted.
        evaluation.lock_place(place_id)
        if approved_at is not None:
            evaluation.record_approval(place_id, approved_at)
        started_at = self._clock()
        approval = evaluation.approval(place_id)
        attempts = 0
        if author_id is None:
            completed = evaluation.due_retry_attempts(place_id, started_at)
            if completed is None:
                return
            if not is_new(approval, started_at):
                evaluation.clear_retry(place_id)
                return
            attempts = completed + 1

        place = next((place for place in self._catalog.places() if place.place_id == place_id), None)
        if place is None or not place.is_active():
            evaluation.clear_retry(place_id)
            log.debug("Proactive recommendation skipped: place unavailable")
            return
        if author_id is None:
            # Selection rates are platform-wide. Reuse a current PUBLIC reviewer as the lookup input
            # so the retry table only needs the place ID and timing, with no persisted author or review data.
            author_id = next(
                (review.author_id for review in public_reviews(place, set()) if (review.content or "").strip()), None
            )
            if author_id is None:
                evaluation.clear_retry(place_id)
                return
        if attributes is None:
            attributes = attributes_by_category(self._reviews.taste_input(author_id))
        self._profiles.refresh([place], attributes, set(), set(), started_at)

        # Bước 3: clean up completed, exhausted or expired retries. The approval cutoff can make cleanup due sooner.
        now = self._clock()
        if approval is None or not is_new(approval, now):
            evaluation.clear_retry(place_id)
            log.debug("Proactive recommendation skipped: approval outside new-place window or unknown")
            return
        evidence = self._profiles.public_evidence(place)
        delay = retry_delay(attempts) if evidence.has_pending_analysis else None
        if delay is None:
            evaluation.clear_retry(place_id)
        else:
            evaluation.schedule_retry(place_id, attempts, min(now + delay, approval + NEW_PLACE_WINDOW))

        # Bước 4: same pure features, model weights and tier as For You, with no origin, intent or friend boost.
        if evidence.analyzed_count < MIN_ANALYZED_REVIEWS:
            log.debug("Proactive recommendation skipped: insufficient analyzed public reviews")
            return

        model = self._active_model()
        ranking = RankInput(place_id, place.category_id, place.rating, place.review_count, evidence.profile)
        for user_id in evaluation.candidates(place_id, now):
            if user_id in evidence.author_ids:
                continue
            snapshot = self._taste.snapshot(user_id)
            if place_id in snapshot.reviewed_place_ids:
                continue
            features = extract_features(ranking, snapshot.ranking_taste(), model.config)
            scored = score(features, config=model.config)
            reason = match_reason(scored, cold_start=snapshot.response.total_reviews == 0)
            if reason is None or self._relationships.relationships(user_id).blocked_ids & evidence.author_ids:
                continue
            # Bước 5: commit alongside event consumption. The outbox will recheck delivery gates.
            evaluation.queue(user_id, place_id, place.name, reason, now, evidence.author_ids)
