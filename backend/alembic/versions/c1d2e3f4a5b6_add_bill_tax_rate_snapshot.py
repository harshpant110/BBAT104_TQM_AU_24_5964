"""Add GST rate snapshot to bills.

Revision ID: c1d2e3f4a5b6
Revises: b7c8d9e0f1a2
"""

import sqlalchemy as sa
from alembic import op

revision = "c1d2e3f4a5b6"
down_revision = "b7c8d9e0f1a2"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column(
        "bills",
        sa.Column(
            "tax_rate_percent",
            sa.Numeric(5, 2),
            nullable=False,
            server_default=sa.text("0.00"),
        ),
    )
    op.create_check_constraint(
        "ck_bill_tax_rate",
        "bills",
        "tax_rate_percent >= 0 AND tax_rate_percent <= 100",
    )


def downgrade() -> None:
    op.drop_constraint("ck_bill_tax_rate", "bills", type_="check")
    op.drop_column("bills", "tax_rate_percent")
