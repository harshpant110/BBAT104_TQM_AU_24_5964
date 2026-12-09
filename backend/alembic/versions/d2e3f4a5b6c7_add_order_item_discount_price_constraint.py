"""Ensure order-item discounts do not exceed unit prices.

Revision ID: d2e3f4a5b6c7
Revises: c1d2e3f4a5b6
"""

from alembic import op

revision = "d2e3f4a5b6c7"
down_revision = "c1d2e3f4a5b6"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.create_check_constraint(
        "ck_order_item_discount_lte_price",
        "order_items",
        "discount <= unit_price",
    )


def downgrade() -> None:
    op.drop_constraint(
        "ck_order_item_discount_lte_price",
        "order_items",
        type_="check",
    )
