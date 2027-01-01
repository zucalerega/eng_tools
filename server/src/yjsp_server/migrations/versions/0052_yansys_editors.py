"""yansys editors

The people added to an analysis, who change it as whoever made it does. A new table, so nothing that's there changes.

Revision ID: 0052
Revises: 0051
Create Date: 2027-01-01 17:10:00
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = "0052"
down_revision: str | None = "0051"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.create_table(
        "yansys_editors",
        sa.Column("id", sa.Integer(), nullable=False),
        sa.Column("analysis_id", sa.Integer(), nullable=False),
        sa.Column("user_id", sa.Integer(), nullable=False),
        sa.Column("added_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("added_by", sa.Integer(), nullable=True),
        sa.ForeignKeyConstraint(
            ["added_by"],
            ["users.id"],
        ),
        sa.ForeignKeyConstraint(
            ["analysis_id"],
            ["yansys_analyses.id"],
        ),
        sa.ForeignKeyConstraint(
            ["user_id"],
            ["users.id"],
        ),
        sa.PrimaryKeyConstraint("id"),
        sa.UniqueConstraint("analysis_id", "user_id", name="uq_yansys_editors_analysis_user"),
    )
    with op.batch_alter_table("yansys_editors", schema=None) as batch_op:
        batch_op.create_index(batch_op.f("ix_yansys_editors_analysis_id"), ["analysis_id"], unique=False)


def downgrade() -> None:
    with op.batch_alter_table("yansys_editors", schema=None) as batch_op:
        batch_op.drop_index(batch_op.f("ix_yansys_editors_analysis_id"))

    op.drop_table("yansys_editors")
