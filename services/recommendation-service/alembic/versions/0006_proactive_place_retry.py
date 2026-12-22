"""Persist scheduled retries for incomplete proactive place analysis."""

import sqlalchemy as sa

from alembic import op

revision = "0006"
down_revision = "0005"


def upgrade() -> None:
    op.create_table(
        "proactive_place_retry",
        sa.Column("place_id", sa.String(255), primary_key=True),
        sa.Column("attempts", sa.Integer(), nullable=False),
        sa.Column("next_attempt_at", sa.DateTime(timezone=True), nullable=False),
    )
    op.create_index("ix_proactive_place_retry_due", "proactive_place_retry", ["next_attempt_at", "place_id"])


def downgrade() -> None:
    op.drop_table("proactive_place_retry")
