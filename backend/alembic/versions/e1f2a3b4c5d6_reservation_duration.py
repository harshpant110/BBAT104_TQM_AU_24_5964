import sqlalchemy as sa
from alembic import op

revision = "e1f2a3b4c5d6"
down_revision = "d9e0f1a2b3c4"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column(
        "reservations",
        sa.Column(
            "duration_minutes", sa.Integer(), nullable=False, server_default="90"
        ),
    )
    op.create_check_constraint(
        "ck_reservation_duration",
        "reservations",
        "duration_minutes BETWEEN 30 AND 240",
    )
    op.create_index(
        "ix_reservations_table_start", "reservations", ["table_id", "start_time"]
    )


def downgrade() -> None:
    op.drop_index("ix_reservations_table_start", table_name="reservations")
    op.drop_constraint("ck_reservation_duration", "reservations", type_="check")
    op.drop_column("reservations", "duration_minutes")
