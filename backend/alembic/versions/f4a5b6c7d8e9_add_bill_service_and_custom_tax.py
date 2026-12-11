"""Add service charge and custom tax snapshots to bills."""

import sqlalchemy as sa
from alembic import op

revision = "f4a5b6c7d8e9"
down_revision = "e3f4a5b6c7d8"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column(
        "bills",
        sa.Column(
            "service_charge_type",
            sa.String(length=10),
            nullable=False,
            server_default=sa.text("'NONE'"),
        ),
    )
    op.add_column(
        "bills",
        sa.Column(
            "service_charge_value",
            sa.Numeric(8, 2),
            nullable=False,
            server_default=sa.text("0"),
        ),
    )
    op.add_column(
        "bills",
        sa.Column(
            "service_charge_amount",
            sa.Numeric(12, 2),
            nullable=False,
            server_default=sa.text("0"),
        ),
    )
    op.add_column(
        "bills",
        sa.Column("custom_tax_name", sa.String(length=60), nullable=True),
    )
    op.add_column(
        "bills",
        sa.Column(
            "custom_tax_rate_percent",
            sa.Numeric(5, 2),
            nullable=False,
            server_default=sa.text("0"),
        ),
    )
    op.add_column(
        "bills",
        sa.Column(
            "custom_tax_amount",
            sa.Numeric(12, 2),
            nullable=False,
            server_default=sa.text("0"),
        ),
    )


def downgrade() -> None:
    op.drop_column("bills", "custom_tax_amount")
    op.drop_column("bills", "custom_tax_rate_percent")
    op.drop_column("bills", "custom_tax_name")
    op.drop_column("bills", "service_charge_amount")
    op.drop_column("bills", "service_charge_value")
    op.drop_column("bills", "service_charge_type")
