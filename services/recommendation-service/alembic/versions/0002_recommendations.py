"""discovery derived place profiles, dismissals and interaction events."""

import sqlalchemy as sa
from sqlalchemy.dialects import postgresql

from alembic import op

revision = "0002"
down_revision = "0001"


def upgrade() -> None:
    op.create_table(
        "place_ai_profile",
        sa.Column("place_id", sa.String(255), primary_key=True),
        sa.Column("content_fingerprint", sa.String(64), nullable=False),
        sa.Column("aspects", postgresql.JSONB(), nullable=False),
        sa.Column("vector", postgresql.ARRAY(sa.Double())),
        sa.Column("complete", sa.Boolean(), nullable=False),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False),
    )
    op.create_table(
        "recommendation_dismissal",
        sa.Column("user_id", sa.String(255), primary_key=True),
        sa.Column("place_id", sa.String(255), primary_key=True),
        sa.Column("at", sa.DateTime(timezone=True), nullable=False),
    )
    op.create_table(
        "recommendation_event",
        sa.Column("id", sa.BigInteger(), primary_key=True),
        sa.Column("user_id", sa.String(255), nullable=False),
        sa.Column("place_id", sa.String(255), nullable=False),
        sa.Column("type", sa.String(12), nullable=False),
        sa.Column("position", sa.Integer()),
        sa.Column("at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("model_version", sa.String(50), nullable=False),
        sa.CheckConstraint("type in ('impression', 'click', 'dismiss')", name="ck_recommendation_event_type"),
        sa.CheckConstraint("position between 1 and 30", name="ck_recommendation_event_position"),
    )


def downgrade() -> None:
    op.drop_table("recommendation_event")
    op.drop_table("recommendation_dismissal")
    op.drop_table("place_ai_profile")
