import sqlalchemy as sa
from alembic import op

revision = "f2a3b4c5d6e7"
down_revision = "e1f2a3b4c5d6"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column("order_items", sa.Column("configuration", sa.JSON(), nullable=True))


def downgrade() -> None:
    op.drop_column("order_items", "configuration")
