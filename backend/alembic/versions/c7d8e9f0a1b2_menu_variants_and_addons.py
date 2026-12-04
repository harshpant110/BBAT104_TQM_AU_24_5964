"""Add menu item variants and add-on configuration.

Revision ID: c7d8e9f0a1b2
Revises: fa534494de69
"""

from typing import Sequence, Union

import sqlalchemy as sa
from alembic import op

revision: str = "c7d8e9f0a1b2"
down_revision: Union[str, None] = "fa534494de69"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.create_table(
        "menu_item_variants",
        sa.Column("id", sa.Uuid(as_uuid=True), primary_key=True, nullable=False),
        sa.Column("menu_item_id", sa.Uuid(as_uuid=True), nullable=False),
        sa.Column("name", sa.String(length=100), nullable=False),
        sa.Column("price", sa.Numeric(12, 2), nullable=False),
        sa.Column("is_available", sa.Boolean(), nullable=False),
        sa.Column("display_order", sa.Integer(), nullable=False),
        sa.Column(
            "created_at",
            sa.DateTime(timezone=True),
            server_default=sa.func.now(),
            nullable=False,
        ),
        sa.Column(
            "updated_at",
            sa.DateTime(timezone=True),
            server_default=sa.func.now(),
            nullable=False,
        ),
        sa.ForeignKeyConstraint(
            ["menu_item_id"],
            ["menu_items.id"],
            name="fk_menu_item_variants_menu_item_id",
            ondelete="CASCADE",
        ),
        sa.UniqueConstraint(
            "menu_item_id",
            "name",
            name="uq_menu_item_variants_item_name",
        ),
        sa.CheckConstraint(
            "price >= 0",
            name="ck_menu_item_variant_price",
        ),
    )
    op.create_index(
        "ix_menu_item_variants_menu_item",
        "menu_item_variants",
        ["menu_item_id"],
    )

    op.create_table(
        "menu_item_addon_groups",
        sa.Column("id", sa.Uuid(as_uuid=True), primary_key=True, nullable=False),
        sa.Column("menu_item_id", sa.Uuid(as_uuid=True), nullable=False),
        sa.Column("name", sa.String(length=100), nullable=False),
        sa.Column("min_selections", sa.Integer(), nullable=False),
        sa.Column("max_selections", sa.Integer(), nullable=False),
        sa.Column("display_order", sa.Integer(), nullable=False),
        sa.Column("is_active", sa.Boolean(), nullable=False),
        sa.Column(
            "created_at",
            sa.DateTime(timezone=True),
            server_default=sa.func.now(),
            nullable=False,
        ),
        sa.Column(
            "updated_at",
            sa.DateTime(timezone=True),
            server_default=sa.func.now(),
            nullable=False,
        ),
        sa.ForeignKeyConstraint(
            ["menu_item_id"],
            ["menu_items.id"],
            name="fk_menu_item_addon_groups_menu_item_id",
            ondelete="CASCADE",
        ),
        sa.UniqueConstraint(
            "menu_item_id",
            "name",
            name="uq_menu_item_addon_groups_item_name",
        ),
        sa.CheckConstraint(
            "min_selections >= 0",
            name="ck_menu_item_addon_group_min",
        ),
        sa.CheckConstraint(
            "max_selections >= 0",
            name="ck_menu_item_addon_group_max",
        ),
        sa.CheckConstraint(
            "max_selections >= min_selections",
            name="ck_menu_item_addon_group_selection_range",
        ),
    )
    op.create_index(
        "ix_menu_item_addon_groups_menu_item",
        "menu_item_addon_groups",
        ["menu_item_id"],
    )

    op.create_table(
        "menu_item_addons",
        sa.Column("id", sa.Uuid(as_uuid=True), primary_key=True, nullable=False),
        sa.Column("group_id", sa.Uuid(as_uuid=True), nullable=False),
        sa.Column("name", sa.String(length=100), nullable=False),
        sa.Column("price", sa.Numeric(12, 2), nullable=False),
        sa.Column("is_available", sa.Boolean(), nullable=False),
        sa.Column("display_order", sa.Integer(), nullable=False),
        sa.Column(
            "created_at",
            sa.DateTime(timezone=True),
            server_default=sa.func.now(),
            nullable=False,
        ),
        sa.Column(
            "updated_at",
            sa.DateTime(timezone=True),
            server_default=sa.func.now(),
            nullable=False,
        ),
        sa.ForeignKeyConstraint(
            ["group_id"],
            ["menu_item_addon_groups.id"],
            name="fk_menu_item_addons_group_id",
            ondelete="CASCADE",
        ),
        sa.UniqueConstraint(
            "group_id",
            "name",
            name="uq_menu_item_addons_group_name",
        ),
        sa.CheckConstraint(
            "price >= 0",
            name="ck_menu_item_addon_price",
        ),
    )
    op.create_index(
        "ix_menu_item_addons_group",
        "menu_item_addons",
        ["group_id"],
    )


def downgrade() -> None:
    op.drop_index(
        "ix_menu_item_addons_group",
        table_name="menu_item_addons",
    )
    op.drop_table("menu_item_addons")

    op.drop_index(
        "ix_menu_item_addon_groups_menu_item",
        table_name="menu_item_addon_groups",
    )
    op.drop_table("menu_item_addon_groups")

    op.drop_index(
        "ix_menu_item_variants_menu_item",
        table_name="menu_item_variants",
    )
    op.drop_table("menu_item_variants")
