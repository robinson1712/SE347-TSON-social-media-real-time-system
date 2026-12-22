"""Orchestrate `GET /api/recommendations` for the gateway-authenticated caller.

1. Load the caller's taste profile taste profile, including the cold-start case.
2. Read active places and published review inputs, then refresh profiles via the shared analysis cache.
3. Combine the TasteMatch, Quality, Nearby, Friends and NewPlaces candidate sources with a Composite.
4. Score candidates from semantic, intent-weighted aspect, quality, distance, friends and novelty features.
5. Exclude closed/merged, already-reviewed and dismissed places; penalize close matches to dismissals.
   Enforce blocks and BR-09.
6. Apply MMR and the category cap in the first ten positions.
7. Read caller-visible, stored evidence and build the card details and distinct NewPlaces pick.
   Keep precise location in request memory only (NFR-15).
"""

from collections.abc import Callable, Iterator
from dataclasses import replace
from uuid import UUID, uuid4

from app.ai.deadline import ai_deadline
from app.analysis.claims import Clock, utc_now
from app.client.recommendation_inputs import (
    PlaceInput,
    PlaceInputSource,
    RecommendationInputUnavailableError,
    RelationshipSource,
)
from app.errors import NotFoundError, ServiceUnavailableError
from app.recommendations.candidates import CandidateSource, NewPlaces
from app.recommendations.domain import PlaceProfile, Preference, Taste
from app.recommendations.intents import Intent, intent_labels, intent_weights
from app.recommendations.place_profiles import PlaceProfiles, visible_reviews
from app.recommendations.presentation import (
    CardReview,
    QuoteEvidence,
    aspect_chips,
    choose_quote,
    evidence_sentence,
    review_highlights,
    tier,
)
from app.recommendations.reasons import Locale, reason_copy
from app.recommendations.schemas import (
    FriendPraise,
    LearnedModel,
    PlaceSummary,
    Recommendation,
    RecommendationResponse,
    ReviewPreview,
    SavedPlace,
    SuggestedPlace,
)
from app.recommendations.scoring import RankInput, aspect_matches, distance_meters, extract_features, rerank, score
from app.recommendations.store import Interaction, RecommendationStore
from app.taste.service import TasteProfileService
from app.training.domain import ActiveModel, snapshots


def _summary(place: PlaceInput) -> PlaceSummary:
    return PlaceSummary(
        place_id=place.place_id,
        name=place.name,
        category_id=place.category_id,
        category_name=place.category_name,
        rating=place.rating,
    )


def _praising_friends(reviews: list[CardReview], friend_ids: set[str], names: dict[str, str]) -> FriendPraise | None:
    # BR-09: only unblocked PUBLIC friends qualify, once per person and independently of reason ranking.
    authors = {row.public_author_id for row in reviews if row.rating >= 4 and row.public_author_id in friend_ids}
    if not authors:
        return None
    return FriendPraise(
        names=sorted((names[author] for author in authors if author in names), key=str.casefold), count=len(authors)
    )


def _review_previews(reviews: list[CardReview], names: dict[str, str]) -> list[ReviewPreview]:
    # Show where the friend chip came from first, then fill the remaining slots with recent reviews.
    ordered = sorted(
        reviews,
        key=lambda review: (
            review.public_author_id in names and review.rating >= 4,
            review.published_at,
            review.review_id,
        ),
        reverse=True,
    )
    return [
        ReviewPreview(
            author_name=names.get(review.public_author_id) if review.public_author_id else None,
            rating=review.rating,
            text=review.text,
            highlights=review_highlights(review),
        )
        for review in ordered[:3]
    ]


def _quote(reviews: list[CardReview], taste: Taste, boosts: dict[str, Preference]) -> str | None:
    # The collapsed quote keeps the existing PUBLIC-only policy. FRIENDS text is available in previews.
    quotes = [
        QuoteEvidence(review.review_id, opinion.key, sentence, opinion.sentiment, review.published_at)
        for review in reviews
        if review.public_author_id is not None
        for opinion in review.opinions
        if opinion.sentiment > 0 and (sentence := evidence_sentence(review.text, opinion.evidence))
    ]
    return choose_quote(quotes, taste, boosts)


def _ranking_input(
    place: PlaceInput,
    profile: PlaceProfile,
    friend_ids: set[str],
    blocked_ids: set[str],
    origin: tuple[float, float] | None,
) -> RankInput:
    # BR-09: only identifiable PUBLIC authors count, using their latest identifiable review at the place.
    public = [review for review in place.reviews if review.visibility == "PUBLIC" and review.author_id in friend_ids]
    latest = {review.author_id: review for review in sorted(public, key=lambda row: (row.published_at, row.review_id))}
    meters = None
    # NFR-15: coordinates never reach adapters or event payloads.
    if origin is not None and place.latitude is not None and place.longitude is not None:
        meters = distance_meters(origin, (place.latitude, place.longitude))
    visible_count = len(visible_reviews(place, blocked_ids)) if blocked_ids else None
    return RankInput(
        place.place_id,
        place.category_id,
        place.rating,
        place.review_count,
        profile,
        meters,
        sum(review.author_score >= 4 for review in latest.values()),
        visible_count,
    )


class RecommendationService:
    """Read-only external inputs, pure ranking and local feedback writes."""

    def __init__(
        self,
        taste: TasteProfileService,
        places: PlaceInputSource,
        relationships: RelationshipSource,
        profiles: PlaceProfiles,
        candidates: CandidateSource,
        store: RecommendationStore,
        active_model: Callable[[], ActiveModel],
        clock: Clock = utc_now,
        ai_budget_seconds: float = 15.0,
    ) -> None:
        self._ai_budget_seconds = ai_budget_seconds
        self._taste = taste
        self._places = places
        self._relationships = relationships
        self._profiles = profiles
        self._candidates = candidates
        self._store = store
        self._active_model = active_model
        self._clock = clock

    def recommend(
        self,
        user_id: str,
        origin: tuple[float, float] | None,
        limit: int,
        intent: Intent | None,
        locale: Locale,
        *,
        category_id: str | None = None,
        place_ids: set[str] | None = None,
    ) -> RecommendationResponse:
        # One AI time budget for the whole request: the taste snapshot and the place-profile refresh both analyse
        # reviews, and together they must still answer within the frontend's 20 s.
        with ai_deadline(self._ai_budget_seconds):
            return self._recommend(user_id, origin, limit, intent, locale, category_id=category_id, place_ids=place_ids)

    def _recommend(
        self,
        user_id: str,
        origin: tuple[float, float] | None,
        limit: int,
        intent: Intent | None,
        locale: Locale,
        *,
        category_id: str | None,
        place_ids: set[str] | None,
    ) -> RecommendationResponse:
        # Bước 1: reuse the taste calculator and the user's corrections. No reviews yields empty signals.
        snapshot = self._taste.snapshot(user_id)
        taste = snapshot.ranking_taste()
        cold_start = snapshot.response.total_reviews == 0

        # Bước 2: filter unsupported places before AI work and obtain BR-09 relationships.
        started_at = self._clock()
        try:
            relationships = self._relationships.relationships(user_id)
            places = [
                place
                for place in self._active_places()
                if (category_id is None or place.category_id == category_id)
                and (place_ids is None or place.place_id in place_ids)
            ]
        except RecommendationInputUnavailableError as failure:
            raise ServiceUnavailableError("Chưa lấy được dữ liệu gợi ý, vui lòng thử lại sau.") from failure
        # Places the user already reviewed were visited: recommending them adds nothing and their profile would
        # look artificially similar to the user's taste, because it was built from the user's own review.
        places = [place for place in places if place.place_id not in snapshot.reviewed_place_ids]
        dismissed_ids = self._store.dismissed(user_id)
        profiles, dismissed_vectors = self._profiles.refresh(
            places, snapshot.attributes_by_category, relationships.blocked_ids, dismissed_ids, started_at
        )

        # Bước 3: sources use individual feature values to retrieve candidates, with headroom for diversity.
        friend_ids = relationships.friend_ids - relationships.blocked_ids - {user_id}
        boosts = intent_weights(intent, self._store.canonical_keys(intent_labels(intent))) if intent else {}
        pool = [
            extract_features(
                _ranking_input(place, profiles[place.place_id], friend_ids, relationships.blocked_ids, origin),
                taste,
                boosts=boosts,
            )
            for place in places
        ]
        candidates = self._candidates.candidates(
            [row for row in pool if row.place.place_id not in dismissed_ids], 2 * limit
        )

        # Bước 4: keep one model snapshot for scoring, presentation and impression attribution.
        model = self._active_model()
        config = model.config
        scored = [score(row, dismissed_vectors, config) for row in candidates]

        # Bước 5: re-read dismissals after AI work so a concurrently completed dismissal is also excluded.
        dismissed_ids |= self._store.dismissed(user_id)
        filtered = [row for row in scored if row.features.place.place_id not in dismissed_ids]

        # Bước 6: MMR chooses the order, leaving the weighted score intact for display and evaluation.
        # A single-category request needs up to its full limit from that category.
        rank_config = replace(config, category_cap=limit) if category_id is not None else config
        ranked = rerank(filtered, limit, rank_config)

        # Bước 7: keep the official rating (Invariant 8.3-7) and read stored evidence for the displayed places.
        by_id = {place.place_id: place for place in places}
        ranked_ids = [row.features.place.place_id for row in ranked]
        excluded_from_exploration = dismissed_ids | set(ranked_ids[:1])
        exploration_pool = [row for row in pool if row.place.place_id not in excluded_from_exploration]
        explore = next(iter(NewPlaces().candidates(exploration_pool, 1)), None)
        explore_id = explore.place.place_id if explore else None
        displayed = [by_id[key] for key in dict.fromkeys(ranked_ids + ([explore_id] if explore_id else []))]
        card_reviews = self._card_reviews(user_id, displayed, friend_ids, relationships.blocked_ids)
        names = {
            key: name.strip() for key, name in relationships.friend_names.items() if key in friend_ids and name.strip()
        }
        labels = self._store.canonical_labels(
            {opinion.key for reviews in card_reviews.values() for review in reviews for opinion in review.opinions}
        )
        suggestions = {
            place.place_id: SuggestedPlace(
                **_summary(place).model_dump(),
                review_count=place.review_count,
                friend_praise=_praising_friends(card_reviews[place.place_id], friend_ids, names),
                aspect_chips=aspect_chips(card_reviews[place.place_id], labels, taste, boosts, locale),
            )
            for place in displayed
        }
        items = []
        for row in ranked:
            features = row.features
            place_id = features.place.place_id
            explanation, label = reason_copy(row, locale)
            baseline_aspect = aspect_matches(taste, features.place.profile)[0] if boosts else features.aspect
            reviews = card_reviews[place_id]
            quote = _quote(reviews, taste, boosts)
            items.append(
                Recommendation(
                    **suggestions[place_id].model_dump(),
                    score=round(row.total, 6),
                    reasons=explanation,
                    short_reason=label,
                    evidence_quote=quote,
                    quote=quote,
                    tier=tier(features.semantic, baseline_aspect, cold_start=cold_start),
                    distance_meters=features.place.distance_meters,
                    review_preview=_review_previews(reviews, names),
                )
            )
        # NFR-15: persist only the scoring features and derived replay values, excluding request coordinates.
        request_id = uuid4()
        surprise_score = score(explore, dismissed_vectors, config) if explore else None
        self._store.save_impressions(
            snapshots(str(request_id), user_id, self._clock(), ranked, surprise_score), config.model_version
        )
        return RecommendationResponse(
            items=items,
            surprise=suggestions[explore_id] if explore_id else None,
            cold_start=cold_start,
            profile_confidence=snapshot.profile_confidence,
            model_version=config.model_version,
            request_id=request_id,
            learned_model=LearnedModel(samples=model.training_interactions, trained_at=model.trained_at)
            if model.trained_at is not None
            else None,
        )

    def _card_reviews(
        self, user_id: str, places: list[PlaceInput], friend_ids: set[str], blocked_ids: set[str]
    ) -> dict[str, list[CardReview]]:
        allowed = set()
        if friend_ids:
            private_ids = [
                review.review_id for place in places for review in place.reviews if review.visibility == "FRIENDS"
            ]
            if private_ids:
                try:
                    authors = self._places.visible_friend_review_authors(user_id, private_ids)
                except RecommendationInputUnavailableError as failure:
                    raise ServiceUnavailableError("Chưa lấy được dữ liệu gợi ý, vui lòng thử lại sau.") from failure
                allowed = {review_id for review_id, author_id in authors.items() if author_id in friend_ids}
        return self._profiles.card_reviews(places, blocked_ids, allowed)

    def _active_places(self) -> Iterator[PlaceInput]:
        try:
            yield from (place for place in self._places.places() if place.is_active())
        except RecommendationInputUnavailableError as failure:
            raise ServiceUnavailableError("Chưa lấy được dữ liệu gợi ý, vui lòng thử lại sau.") from failure

    def saved(self, user_id: str) -> list[SavedPlace]:
        rows = self._store.saved(user_id)
        if not rows:
            return []
        by_id = {place.place_id: _summary(place) for place in self._active_places() if place.place_id in rows}
        return [
            SavedPlace(**by_id[place_id].model_dump(), saved_at=saved_at)
            for place_id, saved_at in rows.items()
            if place_id in by_id
        ]

    def save(
        self, user_id: str, place_id: str, position: int | None, model_version: str | None, request_id: UUID | None
    ) -> None:
        if not any(place.place_id == place_id for place in self._active_places()):
            raise NotFoundError("Unknown place")
        self._store.save(
            user_id,
            Interaction(place_id, "save", position),
            self._clock(),
            model_version or self._active_model().config.model_version,
            request_id,
        )

    def unsave(self, user_id: str, place_id: str) -> None:
        self._store.unsave(user_id, place_id)

    def dismiss(
        self, user_id: str, place_id: str, position: int | None, model_version: str | None, request_id: UUID | None
    ) -> None:
        self._store.dismiss(
            user_id,
            Interaction(place_id, "dismiss", position),
            self._clock(),
            model_version or self._active_model().config.model_version,
            request_id,
        )

    def record(self, user_id: str, events: list[Interaction], model_version: str, request_id: UUID | None) -> None:
        self._store.record(user_id, events, self._clock(), model_version, request_id)

    def undo_dismissal(self, user_id: str, place_id: str) -> None:
        self._store.undo_dismissal(user_id, place_id)
