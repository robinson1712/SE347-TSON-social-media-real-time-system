"""Refresh shared place profiles and reconstruct caller-visible profiles when blocks apply."""

import json
from collections.abc import Iterable
from dataclasses import dataclass
from datetime import datetime

from app.ai.base import AttributeOption
from app.analysis.service import AnalyzedReview, ReviewAnalysisService, sha256
from app.client.recommendation_inputs import PlaceInput, PlaceReview
from app.recommendations.domain import PlaceProfile
from app.recommendations.presentation import CardReview, Opinion
from app.recommendations.profile import ReviewSignals, aggregate
from app.recommendations.store import CachedProfile, RecommendationStore


def _fingerprint(place: PlaceInput) -> str:
    # Include ratings and publication membership: attribute replacement/deletion can change another review's answers.
    rows = [
        (
            review.review_id,
            review.content_version,
            sha256(review.content or ""),
            sorted((answer.attribute_id, answer.score) for answer in review.attribute_answers),
        )
        for review in sorted(place.reviews, key=lambda row: row.review_id)
    ]
    return sha256(json.dumps([place.category_id, rows], separators=(",", ":")))


def _aggregate(reviews: Iterable[PlaceReview], analyses: dict[str, AnalyzedReview]) -> PlaceProfile:
    signals = []
    for review in reviews:
        analyzed = analyses.get(review.review_id)
        signals.append(
            ReviewSignals(
                {} if analyzed is None else {aspect.aspect_key: aspect.sentiment for aspect in analyzed.aspects},
                {answer.attribute_id: answer.score for answer in review.attribute_answers},
                None if analyzed is None else analyzed.analysis.embedding,
            )
        )
    return aggregate(signals)


def public_reviews(place: PlaceInput, blocked_ids: set[str]) -> list[PlaceReview]:
    # BR-09: only identified, unblocked PUBLIC reviews can supply an attributable quote.
    return [
        review
        for review in place.reviews
        if review.visibility == "PUBLIC" and review.author_id is not None and review.author_id not in blocked_ids
    ]


def visible_reviews(place: PlaceInput, blocked_ids: set[str]) -> list[PlaceReview]:
    # FRIENDS authors are anonymous. When blocks apply, discard anonymous inputs from personalized features.
    return public_reviews(place, blocked_ids) if blocked_ids else place.reviews


@dataclass(frozen=True)
class PublicPlaceEvidence:
    profile: PlaceProfile
    analyzed_count: int
    author_ids: set[str]
    has_pending_analysis: bool


class PlaceProfiles:
    def __init__(self, analysis: ReviewAnalysisService, store: RecommendationStore) -> None:
        self._analysis = analysis
        self._store = store

    def _public_analyses(self, place: PlaceInput) -> tuple[list[PlaceReview], dict[str, AnalyzedReview]]:
        # BR-09: unsolicited notifications only use identifiable PUBLIC evidence with a current analysis.
        reviews = public_reviews(place, set())
        return reviews, self._analysis.stored_analyses([place.taste_review(review) for review in reviews])

    def public_evidence(self, place: PlaceInput) -> PublicPlaceEvidence:
        reviews, analyses = self._public_analyses(place)
        analyzed = [review for review in reviews if review.review_id in analyses]
        return PublicPlaceEvidence(
            _aggregate(analyzed, analyses),
            len(analyzed),
            {review.author_id for review in analyzed if review.author_id is not None},
            any((review.content or "").strip() and review.review_id not in analyses for review in reviews),
        )

    def card_reviews(
        self, places: list[PlaceInput], blocked_ids: set[str], allowed_friends_reviews: set[str]
    ) -> dict[str, list[CardReview]]:
        # BR-09: the caller-visible batch lookup must authorize each FRIENDS row before it can supply text.
        visible = [
            (
                place,
                public_reviews(place, blocked_ids)
                + [
                    review
                    for review in place.reviews
                    if review.visibility == "FRIENDS" and review.review_id in allowed_friends_reviews
                ],
            )
            for place in places
        ]
        # Card evidence only reads matching content hashes. Ranking's analysis refresh is a separate step.
        analyses = self._analysis.stored_analyses(
            [place.taste_review(review) for place, reviews in visible for review in reviews]
        )

        def present(review: PlaceReview) -> CardReview:
            analysis = analyses.get(review.review_id)
            content = review.content or ""
            return CardReview(
                review.review_id,
                review.author_id if review.visibility == "PUBLIC" else None,
                review.author_score,
                content,
                review.published_at,
                tuple(
                    Opinion(row.aspect_key, row.evidence, row.sentiment)
                    for row in analysis.aspects
                    if row.evidence.strip() and row.evidence in content
                )
                if analysis
                else (),
            )

        return {place.place_id: [present(review) for review in reviews] for place, reviews in visible}

    def refresh(
        self,
        places: list[PlaceInput],
        attributes: dict[str, list[AttributeOption]],
        blocked_ids: set[str],
        dismissed_ids: set[str],
        started_at: datetime,
    ) -> tuple[dict[str, PlaceProfile], list[list[float]]]:
        # Bước 1: reuse a complete cache only when its content fingerprint still matches.
        cached = self._store.profiles({place.place_id for place in places} | dismissed_ids)
        fingerprints = {place.place_id: _fingerprint(place) for place in places}
        stale = {
            place_id
            for place_id, fingerprint in fingerprints.items()
            if place_id not in cached or not cached[place_id].complete or cached[place_id].fingerprint != fingerprint
        }
        visible = {place.place_id: visible_reviews(place, blocked_ids) for place in places}

        # Bước 2: reuse the same claims and per-review analysis cache. One bounded analysis batch for the catalog.
        reviews = [
            place.taste_review(review)
            for place in places
            for review in (place.reviews if place.place_id in stale else visible[place.place_id] if blocked_ids else [])
        ]
        analyses = self._analysis.ensure_analyzed(reviews, attributes) if reviews else {}

        # Bước 3: refresh public/shared cache and derive any caller-specific view in memory.
        updates = {
            place.place_id: CachedProfile(
                fingerprints[place.place_id],
                _aggregate(place.reviews, analyses),
                all(not (review.content or "").strip() or review.review_id in analyses for review in place.reviews),
            )
            for place in places
            if place.place_id in stale
        }
        self._store.save_profiles(updates, started_at)
        cached.update(updates)
        profiles = {
            place.place_id: _aggregate(visible[place.place_id], analyses)
            if blocked_ids
            else cached[place.place_id].profile
            for place in places
        }
        # A blocked caller never uses an old, unfiltered embedding for a dismissed location missing from the catalog.
        dismissed = [profiles[key] for key in dismissed_ids if key in profiles]
        if not blocked_ids:
            dismissed.extend(cached[key].profile for key in dismissed_ids - profiles.keys() if key in cached)
        return profiles, [profile.vector for profile in dismissed if profile.vector is not None]
