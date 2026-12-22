"""Tables owned by this service. Only derived data lives here (Invariant 8.3-7, D-06): nothing is an official
rating or attribute and nothing is ever written back to post-service.

The group outing tables of migrations 0007 and 0008 are kept on purpose without a model: the outing feature was
removed, its data stays."""

from datetime import datetime
from typing import Any
from uuid import UUID

from sqlalchemy import (
    ARRAY,
    BigInteger,
    Boolean,
    CheckConstraint,
    DateTime,
    Double,
    ForeignKey,
    ForeignKeyConstraint,
    Index,
    Integer,
    String,
    text,
)
from sqlalchemy.dialects.postgresql import JSONB
from sqlalchemy.orm import DeclarativeBase, Mapped, mapped_column


class Base(DeclarativeBase):
    pass


class CanonicalAspect(Base):
    """A merged aspect: an official attribute (key = attribute id) or a free aspect such as "ổ cắm".

    ``normalized_label`` is unique for free aspects (NULL for official ones), see ``analysis.labels.normalize``.
    """

    __tablename__ = "canonical_aspect"

    aspect_key: Mapped[str] = mapped_column(String(64), primary_key=True)
    label: Mapped[str] = mapped_column(String(255))
    label_embedding: Mapped[list[float] | None] = mapped_column(ARRAY(Double), nullable=True)
    official_attribute_id: Mapped[str | None] = mapped_column(String(255), nullable=True)
    normalized_label: Mapped[str | None] = mapped_column(String(255), nullable=True)

    __table_args__ = (Index("uq_canonical_aspect_normalized_label", "normalized_label", unique=True),)


class ReviewAnalysis(Base):
    """The AI result for one review text; ``content_hash`` (sha256) says which text it was computed from."""

    __tablename__ = "review_analysis"

    review_id: Mapped[str] = mapped_column(String(255), primary_key=True)
    content_hash: Mapped[str] = mapped_column(String(64))
    analyzed_at: Mapped[datetime] = mapped_column(DateTime(timezone=True))
    provider: Mapped[str] = mapped_column(String(32))
    model: Mapped[str] = mapped_column(String(128))
    embedding: Mapped[list[float] | None] = mapped_column(ARRAY(Double), nullable=True)


class ReviewAspect(Base):
    """One opinion of a review about a canonical aspect, with the quote that proves it."""

    __tablename__ = "review_aspect"

    id: Mapped[str] = mapped_column(String(36), primary_key=True)
    review_id: Mapped[str] = mapped_column(ForeignKey("review_analysis.review_id", ondelete="CASCADE"), index=True)
    aspect_key: Mapped[str] = mapped_column(ForeignKey("canonical_aspect.aspect_key"))
    sentiment: Mapped[float] = mapped_column(Double)
    evidence: Mapped[str] = mapped_column(String(1000))


class UserAspectOverride(Base):
    """The user's "Không đúng" correction for one aspect of their own profile."""

    __tablename__ = "user_aspect_override"

    user_id: Mapped[str] = mapped_column(String(255), primary_key=True)
    aspect_key: Mapped[str] = mapped_column(ForeignKey("canonical_aspect.aspect_key"), primary_key=True)
    hidden: Mapped[bool] = mapped_column(Boolean)


class UserTasteVector(Base):
    """Decay-weighted mean of a user's review embeddings; kept for later recommendation stories."""

    __tablename__ = "user_taste_vector"

    user_id: Mapped[str] = mapped_column(String(255), primary_key=True)
    vector: Mapped[list[float]] = mapped_column(ARRAY(Double))
    review_count: Mapped[int] = mapped_column(Integer)
    computed_at: Mapped[datetime] = mapped_column(DateTime(timezone=True))


class AnalysisClaim(Base):
    """One row = "this review is being analysed right now". The primary key makes the claim atomic."""

    __tablename__ = "analysis_claim"

    review_id: Mapped[str] = mapped_column(String(255), primary_key=True)
    claimed_at: Mapped[datetime] = mapped_column(DateTime(timezone=True))


class PlaceAiProfile(Base):
    """Shared aggregate of published reviews, without coordinates, author IDs or evidence quotes."""

    __tablename__ = "place_ai_profile"

    place_id: Mapped[str] = mapped_column(String(255), primary_key=True)
    content_fingerprint: Mapped[str] = mapped_column(String(64))
    aspects: Mapped[dict[str, Any]] = mapped_column(JSONB)
    vector: Mapped[list[float] | None] = mapped_column(ARRAY(Double), nullable=True)
    complete: Mapped[bool] = mapped_column(Boolean)
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True))


class RecommendationDismissal(Base):
    __tablename__ = "recommendation_dismissal"

    user_id: Mapped[str] = mapped_column(String(255), primary_key=True)
    place_id: Mapped[str] = mapped_column(String(255), primary_key=True)
    at: Mapped[datetime] = mapped_column(DateTime(timezone=True))


class RecommendationSavedPlace(Base):
    __tablename__ = "recommendation_saved_place"

    user_id: Mapped[str] = mapped_column(String(255), primary_key=True)
    place_id: Mapped[str] = mapped_column(String(255), primary_key=True)
    saved_at: Mapped[datetime] = mapped_column(DateTime(timezone=True))


class RecommendationEvent(Base):
    """An interaction with a ranked result. Precise caller location never enters storage (NFR-15)."""

    __tablename__ = "recommendation_event"
    __table_args__ = (
        CheckConstraint("type in ('impression', 'click', 'dismiss', 'save')", name="ck_recommendation_event_type"),
        CheckConstraint("position between 1 and 30", name="ck_recommendation_event_position"),
        ForeignKeyConstraint(
            ("request_id", "user_id", "place_id"),
            (
                "recommendation_impression.request_id",
                "recommendation_impression.user_id",
                "recommendation_impression.place_id",
            ),
            name="fk_recommendation_event_impression",
        ),
        Index(
            "ix_recommendation_event_impression",
            "request_id",
            "user_id",
            "place_id",
            "at",
            postgresql_where=text("request_id is not null"),
        ),
    )

    id: Mapped[int] = mapped_column(BigInteger, primary_key=True)
    user_id: Mapped[str] = mapped_column(String(255))
    place_id: Mapped[str] = mapped_column(String(255))
    type: Mapped[str] = mapped_column(String(12))
    position: Mapped[int | None] = mapped_column(Integer)
    at: Mapped[datetime] = mapped_column(DateTime(timezone=True))
    model_version: Mapped[str] = mapped_column(String(50))
    request_id: Mapped[UUID | None]


class RecommendationImpression(Base):
    """Coordinate-free serving snapshot. Linked events establish which cards were shown."""

    __tablename__ = "recommendation_impression"
    __table_args__ = (CheckConstraint("position between 1 and 30", name="ck_recommendation_impression_position"),)

    request_id: Mapped[UUID] = mapped_column(primary_key=True)
    user_id: Mapped[str] = mapped_column(String(255), primary_key=True)
    place_id: Mapped[str] = mapped_column(String(255), primary_key=True)
    category_id: Mapped[str] = mapped_column(String(255))
    position: Mapped[int | None]
    served_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), index=True)
    model_version: Mapped[str] = mapped_column(String(50))
    features: Mapped[dict[str, float]] = mapped_column(JSONB)
    penalty: Mapped[float] = mapped_column(Double)
    similarities: Mapped[dict[str, float]] = mapped_column(JSONB)


class RankingModel(Base):
    __tablename__ = "ranking_model"
    __table_args__ = (
        CheckConstraint("not active or weights is not null", name="ck_ranking_model_active_weights"),
        Index("uq_ranking_model_active", "active", unique=True, postgresql_where=text("active")),
    )

    version: Mapped[str] = mapped_column(String(50), primary_key=True)
    baseline_version: Mapped[str] = mapped_column(String(50))
    trained_at: Mapped[datetime] = mapped_column(DateTime(timezone=True))
    weights: Mapped[dict[str, float] | None] = mapped_column(JSONB(none_as_null=True))
    n_samples: Mapped[int]
    n_positives: Mapped[int]
    n_train: Mapped[int]
    n_test: Mapped[int]
    training_interactions: Mapped[int]
    ndcg_before: Mapped[float | None] = mapped_column(Double)
    ndcg_after: Mapped[float | None] = mapped_column(Double)
    active: Mapped[bool]
    reason: Mapped[str | None] = mapped_column(String(50))


class ProactivePreference(Base):
    __tablename__ = "proactive_preference"

    user_id: Mapped[str] = mapped_column(String(255), primary_key=True)
    enabled: Mapped[bool]


class ProactiveInputEvent(Base):
    __tablename__ = "proactive_input_event"

    topic: Mapped[str] = mapped_column(String(64), primary_key=True)
    event_id: Mapped[str] = mapped_column(String(255), primary_key=True)


class ProactivePlaceApproval(Base):
    __tablename__ = "proactive_place_approval"

    place_id: Mapped[str] = mapped_column(String(255), primary_key=True)
    approved_at: Mapped[datetime] = mapped_column(DateTime(timezone=True))


class ProactivePlaceRetry(Base):
    __tablename__ = "proactive_place_retry"
    __table_args__ = (Index("ix_proactive_place_retry_due", "next_attempt_at", "place_id"),)

    place_id: Mapped[str] = mapped_column(String(255), primary_key=True)
    attempts: Mapped[int]
    next_attempt_at: Mapped[datetime] = mapped_column(DateTime(timezone=True))


class ProactiveNotification(Base):
    """Durable Kafka outbox and notification history; one row per recipient and place."""

    __tablename__ = "proactive_notification"
    __table_args__ = (
        Index("ix_proactive_notification_user_sent", "user_id", "sent_at"),
        Index("ix_proactive_notification_pending", "queued_at", postgresql_where=text("sent_at is null")),
    )

    user_id: Mapped[str] = mapped_column(String(255), primary_key=True)
    place_id: Mapped[str] = mapped_column(String(255), primary_key=True)
    event_id: Mapped[UUID] = mapped_column(unique=True)
    place_name: Mapped[str]
    reason: Mapped[str]
    # Needed only while delivery is pending, to recheck blocks before publishing.
    evidence_author_ids: Mapped[list[str] | None] = mapped_column(ARRAY(String(255)))
    queued_at: Mapped[datetime] = mapped_column(DateTime(timezone=True))
    sent_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
