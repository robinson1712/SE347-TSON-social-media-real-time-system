"""Taste profile schema (taste profile).

recommendation-service owns ONLY derived data (Invariant 8.3-7, D-06): nothing here is an official rating or
attribute and nothing is ever written back to post-service.
"""

import sqlalchemy as sa
from sqlalchemy.dialects import postgresql

from alembic import op

revision = "0001"
down_revision = None


def upgrade() -> None:
    # Canonical aspects: the 12 official attributes (key = attribute id) plus free aspects learned from reviews.
    # normalized_label is UNIQUE for free aspects, so concurrent requests can never create "nhạc" twice.
    op.create_table(
        "canonical_aspect",
        sa.Column("aspect_key", sa.String(64), primary_key=True),
        sa.Column("label", sa.String(255), nullable=False),
        sa.Column("label_embedding", postgresql.ARRAY(sa.Double())),
        sa.Column("official_attribute_id", sa.String(255)),
        sa.Column("normalized_label", sa.String(255)),
    )
    op.create_index("uq_canonical_aspect_normalized_label", "canonical_aspect", ["normalized_label"], unique=True)

    # One analysis per review; content_hash (sha256 of the text) tells whether it is still current after an edit.
    op.create_table(
        "review_analysis",
        sa.Column("review_id", sa.String(255), primary_key=True),
        sa.Column("content_hash", sa.String(64), nullable=False),
        sa.Column("analyzed_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("provider", sa.String(32), nullable=False),
        sa.Column("model", sa.String(128), nullable=False),
        sa.Column("embedding", postgresql.ARRAY(sa.Double())),
    )

    op.create_table(
        "review_aspect",
        sa.Column("id", sa.String(36), primary_key=True),
        sa.Column(
            "review_id", sa.String(255), sa.ForeignKey("review_analysis.review_id", ondelete="CASCADE"), nullable=False
        ),
        sa.Column("aspect_key", sa.String(64), sa.ForeignKey("canonical_aspect.aspect_key"), nullable=False),
        sa.Column("sentiment", sa.Double(), nullable=False),
        sa.Column("evidence", sa.String(1000), nullable=False),
    )
    op.create_index("ix_review_aspect_review_id", "review_aspect", ["review_id"])

    # "Không đúng" corrections made by the user on their own profile.
    op.create_table(
        "user_aspect_override",
        sa.Column("user_id", sa.String(255), primary_key=True),
        sa.Column("aspect_key", sa.String(64), sa.ForeignKey("canonical_aspect.aspect_key"), primary_key=True),
        sa.Column("hidden", sa.Boolean(), nullable=False),
    )

    # Semantic taste vector (decay-weighted mean of review embeddings); kept for later recommendation stories.
    op.create_table(
        "user_taste_vector",
        sa.Column("user_id", sa.String(255), primary_key=True),
        sa.Column("vector", postgresql.ARRAY(sa.Double()), nullable=False),
        sa.Column("review_count", sa.Integer(), nullable=False),
        sa.Column("computed_at", sa.DateTime(timezone=True), nullable=False),
    )

    # One row = "this review is being analysed right now". The primary key makes the claim atomic, so two
    # concurrent requests never both call the AI for the same review; claimed_at lets a crashed holder be replaced.
    op.create_table(
        "analysis_claim",
        sa.Column("review_id", sa.String(255), primary_key=True),
        sa.Column("claimed_at", sa.DateTime(timezone=True), nullable=False),
    )


def downgrade() -> None:
    for table in (
        "analysis_claim",
        "user_taste_vector",
        "user_aspect_override",
        "review_aspect",
        "review_analysis",
        "canonical_aspect",
    ):
        op.drop_table(table)
