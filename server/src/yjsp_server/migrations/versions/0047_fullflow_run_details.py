"""fullflow: what each run ran against and found

A run's method (a run, or a fit's best run), the test config it ran with, and what it found (anchored and fitted knobs'
values, to apply) and how far it was from what it's measured by. New columns with defaults, so the runs already kept
read as runs with nothing found.

Revision ID: 0047
Revises: 0046
Create Date: 2026-12-18 03:00:00.000000
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = "0047"
down_revision: str | None = "0046"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    with op.batch_alter_table("fullflow_runs", schema=None) as batch_op:
        batch_op.add_column(sa.Column("method", sa.String(length=20), server_default="run", nullable=False))
        batch_op.add_column(sa.Column("test_name", sa.String(length=200), server_default="", nullable=False))
        batch_op.add_column(sa.Column("details", sa.JSON(), nullable=True))
    op.execute("UPDATE fullflow_runs SET details = '{}'")
    with op.batch_alter_table("fullflow_runs", schema=None) as batch_op:
        batch_op.alter_column("details", existing_type=sa.JSON(), nullable=False)


def downgrade() -> None:
    with op.batch_alter_table("fullflow_runs", schema=None) as batch_op:
        batch_op.drop_column("details")
        batch_op.drop_column("test_name")
        batch_op.drop_column("method")
