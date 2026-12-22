"""Keeps one AI analysis per review text.

Flow of ``ReviewAnalysisService.ensure_analyzed``:

1. Load stored analyses; one is current only if its content hash equals sha256 of the review's text now, so an
   edited review is re-analysed and an unchanged one never costs a second AI call.
2. If AI is configured, analyse reviews that have no current analysis (at most ``max_new_per_request`` per call).
   First CLAIM the review (see below); then extract aspects (LLM) -> validate (server) -> embed the text ->
   canonicalize aspects -> store. A failing review is logged and skipped; it is retried on the next request.
3. Return current analyses with their aspects. Without AI configuration this is simply what is already stored;
   nothing is ever fabricated.

Claim: the UI can fire several requests at once (two tabs, dev double-mount). Without a guard each would call the AI
for the same review: double cost, and the later answer would overwrite the earlier one, so the result would depend
on timing. ``AnalysisClaims`` makes "analyse this review" atomic: the request that wins the claim does the work; a
request that loses does NOT call the AI and simply uses what is stored (maybe nothing yet, the next read has it).
After winning, the analysis is looked up again because the previous holder may have just finished. A claim left by a
crashed request expires after a few minutes, so it can never block a review forever.

Only review text and attribute names reach the AI provider, never user identity (NFR-10). Logs omit review data
and report only the error class on failure (NFR-06).
"""

import hashlib
import logging
import uuid
from dataclasses import dataclass

from app.ai import deadline
from app.ai.base import AiProviderError, AspectExtractor, AttributeOption, EmbeddingProvider
from app.analysis import parser
from app.analysis.canonicalizer import AspectCanonicalizer
from app.analysis.claims import AnalysisClaims, Clock, utc_now
from app.analysis.parser import ExtractedAspect
from app.analysis.store import AnalysisStore
from app.client.post_service import TasteReview
from app.models import ReviewAnalysis, ReviewAspect

log = logging.getLogger(__name__)

MIN_SECONDS_PER_ANALYSIS = 2.0
"""A review needs an extract plus an embed call; with less request budget left than this it would only time out."""


@dataclass(frozen=True)
class AnalyzedReview:
    """A review's up-to-date analysis together with its aspects."""

    analysis: ReviewAnalysis
    aspects: list[ReviewAspect]


def sha256(text: str) -> str:
    return hashlib.sha256(text.encode("utf-8")).hexdigest()


class ReviewAnalysisService:
    def __init__(
        self,
        extractor: AspectExtractor,
        embeddings: EmbeddingProvider,
        canonicalizer: AspectCanonicalizer,
        store: AnalysisStore,
        claims: AnalysisClaims,
        max_new_per_request: int,
        clock: Clock = utc_now,
    ) -> None:
        self._extractor = extractor
        self._embeddings = embeddings
        self._canonicalizer = canonicalizer
        self._store = store
        self._claims = claims
        self._max_new = max_new_per_request
        self._clock = clock

    @property
    def ai_configured(self) -> bool:
        return self._extractor.configured and self._embeddings.configured

    def ensure_analyzed(
        self, reviews: list[TasteReview], attributes_by_category: dict[str, list[AttributeOption]]
    ) -> dict[str, AnalyzedReview]:
        """Returns the current analyses keyed by review id."""
        return self._read_analyses(reviews, attributes_by_category)

    def stored_analyses(self, reviews: list[TasteReview]) -> dict[str, AnalyzedReview]:
        """Read still-current evidence. This path never calls the extractor or embedding provider."""
        return self._read_analyses(reviews, None)

    def _read_analyses(
        self, reviews: list[TasteReview], attributes_by_category: dict[str, list[AttributeOption]] | None
    ) -> dict[str, AnalyzedReview]:
        # Bước 1: which reviews already have an analysis of their current text?
        stored = self._store.analyses([review.review_id for review in reviews])
        current: dict[str, ReviewAnalysis] = {}
        pending: list[TasteReview] = []
        for review in reviews:
            if not review.content or not review.content.strip():
                continue  # nothing to analyse
            existing = stored.get(review.review_id)
            if existing is not None and existing.content_hash == sha256(review.content):
                current[review.review_id] = existing
            else:
                pending.append(review)

        # Bước 2: analyse the missing ones (bounded per request, only when AI is configured).
        if attributes_by_category is not None and self.ai_configured:
            for review in pending[: self._max_new]:
                # Stop when the request's AI budget (app.ai.deadline) is nearly spent: the rest stays pending for
                # a later visit. No scope (background jobs) means no limit besides ``max_new_per_request``.
                left = deadline.remaining_seconds()
                if left is not None and left < MIN_SECONDS_PER_ANALYSIS:
                    break
                analysis = self._analyze_one(review, attributes_by_category.get(review.primary_category_id, []))
                if analysis is not None:
                    current[review.review_id] = analysis

        # Bước 3: attach aspects to the current analyses.
        aspects = self._store.aspects(list(current))
        return {
            review_id: AnalyzedReview(analysis, aspects.get(review_id, [])) for review_id, analysis in current.items()
        }

    def _analyze_one(self, review: TasteReview, category_attributes: list[AttributeOption]) -> ReviewAnalysis | None:
        if not self._claims.try_claim(review.review_id):
            log.info("Review is being analysed by another request, skipping")
            return None
        try:
            already_done = self._store.analysis(review.review_id)
            if already_done is not None and already_done.content_hash == sha256(review.content):
                return already_done
            raw = self._extractor.extract(review.content, category_attributes)
            extracted = parser.parse(raw, review.content, category_attributes)
            embedding = self._embeddings.embed(review.content)

            analysis = ReviewAnalysis(
                review_id=review.review_id,
                content_hash=sha256(review.content),
                analyzed_at=self._clock(),
                provider=self._extractor.provider,
                model=self._extractor.model,
                embedding=embedding,
            )
            self._store.replace(analysis, self._to_review_aspects(review.review_id, extracted))
            return analysis
        except AiProviderError as failure:
            log.warning("Review not analysed (%s)", type(failure).__name__)
            return None
        finally:
            self._claims.release(review.review_id)

    def _to_review_aspects(self, review_id: str, extracted: list[ExtractedAspect]) -> list[ReviewAspect]:
        """Resolves each opinion to a canonical aspect; opinions on the same aspect in one review are merged."""
        by_key: dict[str, ReviewAspect] = {}
        counts: dict[str, int] = {}
        for item in extracted:
            key = (
                self._canonicalizer.official_key(item.attribute_id, item.label)
                if item.attribute_id is not None
                else self._canonicalizer.free_key(item.label)
            )
            previous = by_key.get(key)
            if previous is None:
                by_key[key] = ReviewAspect(
                    id=str(uuid.uuid4()),
                    review_id=review_id,
                    aspect_key=key,
                    sentiment=item.sentiment,
                    evidence=item.evidence,
                )
                counts[key] = 1
            else:
                # Same aspect twice in one review: average the sentiment, keep the first quote.
                counts[key] += 1
                previous.sentiment += (item.sentiment - previous.sentiment) / counts[key]
        return list(by_key.values())
