"""accounts: FullFlow's analysts

Whether an account may run FullFlow networks (and fit them), which take the server's time: FullFlow is everyone's, but
only its analysts run. Admins give it (Admin > Vault Access); nobody has it at first, admins neither. A non-null column
with a server default, which SQLite adds in place, without copying users, which most tables point at.

Revision ID: 0049
Revises: 0048
Create Date: 2026-12-20 19:00:00.000000
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = "0049"
down_revision: str | None = "0048"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    with op.batch_alter_table("users", schema=None) as batch_op:
        batch_op.add_column(sa.Column("is_analyst", sa.Boolean(), server_default=sa.false(), nullable=False))


def downgrade() -> None:
    with op.batch_alter_table("users", schema=None) as batch_op:
        batch_op.drop_column("is_analyst")
