"""Add item-level kitchen status to order items."""

from alembic import op
import sqlalchemy as sa

revision = "a3b4c5d6e7f8"
down_revision = "f2a3b4c5d6e7"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column(
        "order_items",
        sa.Column(
            "kitchen_status",
            sa.String(length=20),
            nullable=False,
            server_default="QUEUED",
        ),
    )
    op.create_check_constraint(
        "ck_order_items_kitchen_status",
        "order_items",
        "kitchen_status IN ('QUEUED', 'ACCEPTED', 'PREPARING', 'READY', 'SERVED', 'CANCELLED')",
    )


def downgrade() -> None:
    op.drop_constraint(
        "ck_order_items_kitchen_status", "order_items", type_="check"
    )
    op.drop_column("order_items", "kitchen_status")
