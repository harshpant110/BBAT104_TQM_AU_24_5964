"""enforce case-insensitive ingredient names

Revision ID: 1b2c3d4e5f60
Revises: 03a954a84833
Create Date: 2026-12-05
"""

from typing import Sequence, Union

import sqlalchemy as sa
from alembic import op

revision: str = "1b2c3d4e5f60"
down_revision: Union[str, None] = "03a954a84833"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    connection = op.get_bind()
    duplicates = connection.execute(
        sa.text(
            "SELECT lower(name), count(*) "
            "FROM ingredients "
            "GROUP BY lower(name) "
            "HAVING count(*) > 1 "
            "LIMIT 10"
        )
    ).all()
    if duplicates:
        formatted = ", ".join(
            f"{name!r} ({count} records)" for name, count in duplicates
        )
        raise RuntimeError(
            "Cannot enforce case-insensitive ingredient names; "
            f"resolve these existing duplicates first: {formatted}"
        )

    op.create_index(
        "uq_ingredients_name_lower",
        "ingredients",
        [sa.text("lower(name)")],
        unique=True,
    )


def downgrade() -> None:
    op.drop_index("uq_ingredients_name_lower", table_name="ingredients")
