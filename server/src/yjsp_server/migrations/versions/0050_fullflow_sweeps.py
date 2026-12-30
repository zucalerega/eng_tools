"""fullflow: sweeps

A network's sweeps: what was swept, how it went, and what each of its runs came to. A new table, so nothing that's
there changes.

Revision ID: 0050
Revises: 0049
Create Date: 2026-12-28 05:12:52.673921
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = "0050"
down_revision: str | None = "0049"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.create_table(
        "fullflow_sweeps",
        sa.Column("id", sa.Integer(), nullable=False),
        sa.Column("network_id", sa.Integer(), nullable=False),
        sa.Column("number", sa.Integer(), nullable=False),
        sa.Column("name", sa.String(length=200), nullable=False),
        sa.Column("kind", sa.String(length=20), nullable=False),
        sa.Column("mode", sa.String(length=20), nullable=False),
        sa.Column("length", sa.Float(), nullable=False),
        sa.Column("revision", sa.Integer(), nullable=False),
        sa.Column("setup", sa.JSON(), nullable=False),
        sa.Column("points", sa.Integer(), nullable=False),
        sa.Column("samples", sa.Integer(), nullable=False),
        sa.Column("assumptions", sa.JSON(), nullable=False),
        sa.Column("warnings", sa.JSON(), nullable=False),
        sa.Column("state", sa.String(length=20), nullable=False),
        sa.Column("message", sa.Text(), nullable=False),
        sa.Column("run_id", sa.String(length=32), nullable=False),
        sa.Column("elapsed", sa.Float(), nullable=False),
        sa.Column("results", sa.LargeBinary(), nullable=True),
        sa.Column("traces", sa.LargeBinary(), nullable=True),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("created_by", sa.Integer(), nullable=True),
        sa.ForeignKeyConstraint(["created_by"], ["users.id"]),
        sa.ForeignKeyConstraint(["network_id"], ["fullflow_networks.id"]),
        sa.PrimaryKeyConstraint("id"),
        sa.UniqueConstraint("network_id", "number", name="uq_fullflow_sweeps_network_number"),
    )
    with op.batch_alter_table("fullflow_sweeps", schema=None) as batch_op:
        batch_op.create_index(batch_op.f("ix_fullflow_sweeps_network_id"), ["network_id"], unique=False)


def downgrade() -> None:
    with op.batch_alter_table("fullflow_sweeps", schema=None) as batch_op:
        batch_op.drop_index(batch_op.f("ix_fullflow_sweeps_network_id"))

    op.drop_table("fullflow_sweeps")
