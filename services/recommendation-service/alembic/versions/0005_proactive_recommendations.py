"""Track approval events, notification preferences and durable delivery."""

import sqlalchemy as sa

from alembic import op

revision = "0005"
down_revision = "0004"


def upgrade() -> None:
    op.create_table(
        "proactive_preference",
        sa.Column("user_id", sa.String(255), primary_key=True),
        sa.Column("enabled", sa.Boolean(), nullable=False),
    )
    op.create_table(
        "proactive_input_event",
        sa.Column("topic", sa.String(64), primary_key=True),
        sa.Column("event_id", sa.String(255), primary_key=True),
    )
    op.create_table(
        "proactive_place_approval",
        sa.Column("place_id", sa.String(255), primary_key=True),
        sa.Column("approved_at", sa.DateTime(timezone=True), nullable=False),
    )
    op.create_table(
        "proactive_notification",
        sa.Column("user_id", sa.String(255), primary_key=True),
        sa.Column("place_id", sa.String(255), primary_key=True),
        sa.Column("event_id", sa.Uuid(), nullable=False, unique=True),
        sa.Column("place_name", sa.String(), nullable=False),
        sa.Column("reason", sa.String(), nullable=False),
        sa.Column("evidence_author_ids", sa.ARRAY(sa.String(255))),
        sa.Column("queued_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("sent_at", sa.DateTime(timezone=True)),
    )
    op.create_index("ix_proactive_notification_user_sent", "proactive_notification", ["user_id", "sent_at"])
    op.create_index(
        "ix_proactive_notification_pending",
        "proactive_notification",
        ["queued_at"],
        postgresql_where=sa.text("sent_at is null"),
    )


def downgrade() -> None:
    op.drop_table("proactive_notification")
    op.drop_table("proactive_place_approval")
    op.drop_table("proactive_input_event")
    op.drop_table("proactive_preference")
