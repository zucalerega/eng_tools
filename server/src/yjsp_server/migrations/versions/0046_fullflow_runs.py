"""fullflow: each network's run history

A network's runs: how each ran, the revision it ran, and where its results are (a Yorg test, or a steady run's values).
A new table, so nothing that's there changes.

Revision ID: 0046
Revises: 0045
Create Date: 2026-12-17 22:00:00.000000
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = "0046"
down_revision: str | None = "0045"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.create_table(
        "fullflow_runs",
        sa.Column("id", sa.Integer(), nullable=False),
        sa.Column("network_id", sa.Integer(), nullable=False),
        sa.Column("number", sa.Integer(), nullable=False),
        sa.Column("mode", sa.String(length=20), nullable=False),
        sa.Column("length", sa.Float(), nullable=False),
        sa.Column("dt", sa.Float(), nullable=False),
        sa.Column("rtol", sa.Float(), nullable=False),
        sa.Column("revision", sa.Integer(), nullable=False),
        sa.Column("yorg_dataset_id", sa.Integer(), nullable=True),
        sa.Column("yorg_name", sa.String(length=200), nullable=False),
        sa.Column("values", sa.JSON(), nullable=False),
        sa.Column("notes", sa.JSON(), nullable=False),
        sa.Column("steps", sa.Integer(), nullable=False),
        sa.Column("elapsed", sa.Float(), nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("ran_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("ran_by", sa.Integer(), nullable=True),
        sa.Column("overwrites", sa.Integer(), nullable=False),
        sa.ForeignKeyConstraint(["network_id"], ["fullflow_networks.id"]),
        sa.ForeignKeyConstraint(["ran_by"], ["users.id"]),
        sa.PrimaryKeyConstraint("id"),
        sa.UniqueConstraint("network_id", "number", name="uq_fullflow_runs_network_number"),
    )
    with op.batch_alter_table("fullflow_runs", schema=None) as batch_op:
        batch_op.create_index(batch_op.f("ix_fullflow_runs_network_id"), ["network_id"], unique=False)


def downgrade() -> None:
    with op.batch_alter_table("fullflow_runs", schema=None) as batch_op:
        batch_op.drop_index(batch_op.f("ix_fullflow_runs_network_id"))
    op.drop_table("fullflow_runs")
