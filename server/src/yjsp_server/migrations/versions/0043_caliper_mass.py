"""vault: each 3D model's mass properties

Caliper shows a part's or assembly's mass, and the rest of its mass properties (volume, surface area, center of mass,
moments of inertia, material), as SolidWorks works them out: Vault for SolidWorks sends them with each model it makes. A
new column that may be empty: the models already there have none, nor do the ones the server reads from files.

Revision ID: 0043
Revises: 0042
Create Date: 2026-12-09 18:00:00.000000
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = "0043"
down_revision: str | None = "0042"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    # Nullable, so SQLite adds it in place, without copying the models.
    with op.batch_alter_table("caliper_models", schema=None) as batch_op:
        batch_op.add_column(sa.Column("mass", sa.JSON(), nullable=True))


def downgrade() -> None:
    with op.batch_alter_table("caliper_models", schema=None) as batch_op:
        batch_op.drop_column("mass")
