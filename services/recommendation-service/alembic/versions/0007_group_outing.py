"""Persist group outings, round snapshots, approval ballots and notification outbox entries."""

import sqlalchemy as sa
from sqlalchemy.dialects import postgresql

from alembic import op

revision = "0007"
down_revision = "0006"


def upgrade() -> None:
    op.create_table(
        "group_outing",
        sa.Column("id", sa.Uuid(), primary_key=True),
        sa.Column("creator_id", sa.String(255), nullable=False),
        sa.Column("criteria", postgresql.JSONB(), nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("revision", sa.Integer(), nullable=False),
        sa.Column("round_number", sa.Integer(), nullable=False),
        sa.Column("shortage", sa.String(600)),
    )
    op.create_table(
        "outing_member",
        sa.Column("outing_id", sa.Uuid(), sa.ForeignKey("group_outing.id", ondelete="CASCADE"), primary_key=True),
        sa.Column("user_id", sa.String(255), primary_key=True),
        sa.Column("status", sa.String(16), nullable=False),
        sa.Column("use_taste_profile", sa.Boolean(), nullable=False),
        sa.Column("preferences", postgresql.JSONB(), nullable=False),
        sa.CheckConstraint("status in ('invited', 'joined', 'declined', 'withdrawn')", name="outing_member_status"),
    )
    op.create_index("ix_outing_member_user", "outing_member", ["user_id", "outing_id"])
    op.create_table(
        "outing_round",
        sa.Column("outing_id", sa.Uuid(), sa.ForeignKey("group_outing.id", ondelete="CASCADE"), primary_key=True),
        sa.Column("number", sa.Integer(), primary_key=True),
        sa.Column("status", sa.String(24), nullable=False),
        sa.Column("criteria", postgresql.JSONB(), nullable=False),
        sa.Column("participant_ids", postgresql.JSONB(), nullable=False),
        sa.Column("options", postgresql.JSONB(), nullable=False),
        sa.Column("rule", sa.String(16), nullable=False),
        sa.Column("min_responses", sa.Integer()),
        sa.Column("deadline", sa.DateTime(timezone=True)),
        sa.Column("result_place_id", sa.String(255)),
        sa.CheckConstraint("rule in ('consensus', 'majority')", name="outing_round_rule"),
        sa.CheckConstraint("status in ('open', 'needs_new_round', 'finalized')", name="outing_round_status"),
        sa.CheckConstraint("(status = 'finalized') = (result_place_id is not null)", name="outing_round_result"),
    )
    op.create_table(
        "outing_ballot",
        sa.Column("outing_id", sa.Uuid(), primary_key=True),
        sa.Column("round_number", sa.Integer(), primary_key=True),
        sa.Column("user_id", sa.String(255), primary_key=True),
        sa.Column("option_ids", postgresql.JSONB(), nullable=False),
        sa.Column("any_option", sa.Boolean(), nullable=False),
        sa.ForeignKeyConstraint(
            ["outing_id", "round_number"], ["outing_round.outing_id", "outing_round.number"], ondelete="CASCADE"
        ),
        sa.ForeignKeyConstraint(
            ["outing_id", "user_id"], ["outing_member.outing_id", "outing_member.user_id"], ondelete="CASCADE"
        ),
    )
    op.create_table(
        "outing_notification",
        sa.Column("id", sa.Uuid(), primary_key=True),
        sa.Column("outing_id", sa.Uuid(), nullable=False),
        sa.Column("round_number", sa.Integer(), nullable=False),
        sa.Column("recipient_id", sa.String(255), nullable=False),
        sa.Column("kind", sa.String(16), nullable=False),
        sa.Column("payload", postgresql.JSONB(), nullable=False),
        sa.Column("occurred_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("sent_at", sa.DateTime(timezone=True)),
        sa.ForeignKeyConstraint(
            ["outing_id", "recipient_id"], ["outing_member.outing_id", "outing_member.user_id"], ondelete="CASCADE"
        ),
        sa.UniqueConstraint("outing_id", "round_number", "recipient_id", "kind", name="uq_outing_notification_event"),
    )
    op.create_index(
        "ix_outing_notification_pending",
        "outing_notification",
        ["occurred_at"],
        postgresql_where=sa.text("sent_at is null"),
    )


def downgrade() -> None:
    op.drop_table("outing_notification")
    op.drop_table("outing_ballot")
    op.drop_table("outing_round")
    op.drop_table("outing_member")
    op.drop_table("group_outing")
