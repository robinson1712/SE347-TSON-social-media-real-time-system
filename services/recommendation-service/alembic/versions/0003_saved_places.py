"""discovery follow-up: private saved places and save events."""

import sqlalchemy as sa

from alembic import op

revision = "0003"
down_revision = "0002"

EVENT_TYPE = "ck_recommendation_event_type"


def upgrade() -> None:
    op.create_table(
        "recommendation_saved_place",
        sa.Column("user_id", sa.String(255), primary_key=True),
        sa.Column("place_id", sa.String(255), primary_key=True),
        sa.Column("saved_at", sa.DateTime(timezone=True), nullable=False),
    )
    op.drop_constraint(EVENT_TYPE, "recommendation_event", type_="check")
    op.create_check_constraint(EVENT_TYPE, "recommendation_event", "type in ('impression', 'click', 'dismiss', 'save')")


def downgrade() -> None:
    op.execute("delete from recommendation_event where type = 'save'")
    op.drop_constraint(EVENT_TYPE, "recommendation_event", type_="check")
    op.create_check_constraint(EVENT_TYPE, "recommendation_event", "type in ('impression', 'click', 'dismiss')")
    op.drop_table("recommendation_saved_place")
