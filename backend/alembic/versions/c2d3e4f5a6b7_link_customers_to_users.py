"""Link customer profiles to registered user accounts."""

import sqlalchemy as sa
from alembic import op

revision = "c2d3e4f5a6b7"
down_revision = "b6c7d8e9f0a1"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column(
        "customers",
        sa.Column("user_id", sa.Uuid(), nullable=True),
    )
    op.create_foreign_key(
        "fk_customers_user_id_users",
        "customers",
        "users",
        ["user_id"],
        ["id"],
        ondelete="SET NULL",
    )
    op.create_unique_constraint(
        "uq_customers_user_id",
        "customers",
        ["user_id"],
    )


def downgrade() -> None:
    op.drop_constraint("uq_customers_user_id", "customers", type_="unique")
    op.drop_constraint("fk_customers_user_id_users", "customers", type_="foreignkey")
    op.drop_column("customers", "user_id")
