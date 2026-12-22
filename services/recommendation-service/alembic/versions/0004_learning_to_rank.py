"""Store serving-time feature snapshots, attributable feedback and ranking model history."""

import sqlalchemy as sa
from sqlalchemy.dialects.postgresql import JSONB

from alembic import op

revision = "0004"
down_revision = "0003"


def upgrade() -> None:
    op.create_table(
        "recommendation_impression",
        sa.Column("request_id", sa.Uuid(), primary_key=True),
        sa.Column("user_id", sa.String(255), primary_key=True),
        sa.Column("place_id", sa.String(255), primary_key=True),
        sa.Column("category_id", sa.String(255), nullable=False),
        sa.Column("position", sa.Integer(), nullable=True),
        sa.Column("served_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("model_version", sa.String(50), nullable=False),
        sa.Column("features", JSONB(), nullable=False),
        sa.Column("penalty", sa.Double(), nullable=False),
        sa.Column("similarities", JSONB(), nullable=False),
        sa.CheckConstraint("position between 1 and 30", name="ck_recommendation_impression_position"),
    )
    op.create_index("ix_recommendation_impression_served_at", "recommendation_impression", ["served_at"])
    op.add_column("recommendation_event", sa.Column("request_id", sa.Uuid(), nullable=True))
    op.create_foreign_key(
        "fk_recommendation_event_impression",
        "recommendation_event",
        "recommendation_impression",
        ["request_id", "user_id", "place_id"],
        ["request_id", "user_id", "place_id"],
    )
    # Historical events have no snapshot and stay valid. Linked events use the index for attribution and replay.
    op.create_index(
        "ix_recommendation_event_impression",
        "recommendation_event",
        ["request_id", "user_id", "place_id", "at"],
        postgresql_where=sa.text("request_id is not null"),
    )
    op.create_table(
        "ranking_model",
        sa.Column("version", sa.String(50), primary_key=True),
        sa.Column("baseline_version", sa.String(50), nullable=False),
        sa.Column("trained_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("weights", JSONB(none_as_null=True), nullable=True),
        sa.Column("n_samples", sa.Integer(), nullable=False),
        sa.Column("n_positives", sa.Integer(), nullable=False),
        sa.Column("n_train", sa.Integer(), nullable=False),
        sa.Column("n_test", sa.Integer(), nullable=False),
        sa.Column("training_interactions", sa.Integer(), nullable=False),
        sa.Column("ndcg_before", sa.Double(), nullable=True),
        sa.Column("ndcg_after", sa.Double(), nullable=True),
        sa.Column("active", sa.Boolean(), nullable=False),
        sa.Column("reason", sa.String(50), nullable=True),
        sa.CheckConstraint("not active or weights is not null", name="ck_ranking_model_active_weights"),
    )
    op.create_index(
        "uq_ranking_model_active", "ranking_model", ["active"], unique=True, postgresql_where=sa.text("active")
    )


def downgrade() -> None:
    op.drop_table("ranking_model")
    op.drop_index("ix_recommendation_event_impression", table_name="recommendation_event")
    op.drop_constraint("fk_recommendation_event_impression", "recommendation_event", type_="foreignkey")
    op.drop_column("recommendation_event", "request_id")
    op.drop_table("recommendation_impression")
