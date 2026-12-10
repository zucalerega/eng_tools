"""vault: materials picked for Caliper's mass estimates

Where SolidWorks gave a model no mass properties, Caliper estimates them from the 3D view and the materials the file
names. A STEP, IGES, or STL file names none, nor can the server always tell which material is a SolidWorks part's
body's: someone who edits the folder picks one, for everyone, per version and configuration. A new table, so nothing
that's there changes.

Revision ID: 0044
Revises: 0043
Create Date: 2026-12-09 21:00:00.000000
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = "0044"
down_revision: str | None = "0043"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.create_table(
        "caliper_material_picks",
        sa.Column("id", sa.Integer(), nullable=False),
        sa.Column("version_id", sa.Integer(), nullable=False),
        sa.Column("configuration", sa.String(length=255), nullable=False),
        sa.Column("material", sa.String(length=255), nullable=False),
        sa.Column("density", sa.Float(), nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("created_by", sa.Integer(), nullable=False),
        sa.ForeignKeyConstraint(["created_by"], ["users.id"]),
        sa.ForeignKeyConstraint(["version_id"], ["versions.id"]),
        sa.PrimaryKeyConstraint("id"),
        sa.UniqueConstraint("version_id", "configuration", name="uq_caliper_material_picks_version"),
    )


def downgrade() -> None:
    op.drop_table("caliper_material_picks")
