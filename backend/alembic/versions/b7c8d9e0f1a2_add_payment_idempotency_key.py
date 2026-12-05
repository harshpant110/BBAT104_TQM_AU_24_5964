"""Add payment idempotency key.

Revision ID: b7c8d9e0f1a2
Revises: 1b2c3d4e5f60
"""

import sqlalchemy as sa
from alembic import op

revision = "b7c8d9e0f1a2"
down_revision = "1b2c3d4e5f60"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column(
        "payments",
        sa.Column("idempotency_key", sa.String(length=64), nullable=True),
    )
    op.create_unique_constraint(
        "uq_payments_idempotency_key",
        "payments",
        ["idempotency_key"],
    )


def downgrade() -> None:
    op.drop_constraint(
        "uq_payments_idempotency_key",
        "payments",
        type_="unique",
    )
    op.drop_column("payments", "idempotency_key")
