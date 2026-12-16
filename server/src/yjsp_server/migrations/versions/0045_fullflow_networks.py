"""fullflow: networks, their folders, and their revisions

FullFlow, a fifth app, for admins while it's built, keeps fluid networks as Piper keeps diagrams: in folders, each
saved as revisions of its JSON, compressed, with who's editing it. New tables, so nothing that's there changes.

Revision ID: 0045
Revises: 0044
Create Date: 2026-12-16 22:00:00.000000
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = "0045"
down_revision: str | None = "0044"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.create_table(
        "fullflow_folders",
        sa.Column("id", sa.Integer(), nullable=False),
        sa.Column("parent_id", sa.Integer(), nullable=True),
        sa.Column("name", sa.String(length=200), nullable=False),
        sa.Column("name_key", sa.String(length=200), nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("created_by", sa.Integer(), nullable=True),
        sa.ForeignKeyConstraint(
            ["created_by"],
            ["users.id"],
        ),
        sa.ForeignKeyConstraint(
            ["parent_id"],
            ["fullflow_folders.id"],
        ),
        sa.PrimaryKeyConstraint("id"),
    )
    with op.batch_alter_table("fullflow_folders", schema=None) as batch_op:
        batch_op.create_index(batch_op.f("ix_fullflow_folders_parent_id"), ["parent_id"], unique=False)

    op.create_table(
        "fullflow_networks",
        sa.Column("id", sa.Integer(), nullable=False),
        sa.Column("name", sa.String(length=200), nullable=False),
        sa.Column("folder_id", sa.Integer(), nullable=True),
        sa.Column("description", sa.Text(), nullable=False),
        sa.Column("version", sa.Integer(), nullable=False),
        sa.Column("revision", sa.Integer(), nullable=False),
        sa.Column("yorg_folder_id", sa.Integer(), nullable=True),
        sa.Column("summary", sa.JSON(), nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("created_by", sa.Integer(), nullable=True),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("updated_by", sa.Integer(), nullable=True),
        sa.Column("deleted_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("deleted_by", sa.Integer(), nullable=True),
        sa.Column("locked_by", sa.Integer(), nullable=True),
        sa.Column("locked_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("lock_seen_at", sa.DateTime(timezone=True), nullable=True),
        sa.ForeignKeyConstraint(
            ["created_by"],
            ["users.id"],
        ),
        sa.ForeignKeyConstraint(
            ["deleted_by"],
            ["users.id"],
        ),
        sa.ForeignKeyConstraint(
            ["folder_id"],
            ["fullflow_folders.id"],
        ),
        sa.ForeignKeyConstraint(
            ["locked_by"],
            ["users.id"],
        ),
        sa.ForeignKeyConstraint(
            ["updated_by"],
            ["users.id"],
        ),
        sa.PrimaryKeyConstraint("id"),
    )
    with op.batch_alter_table("fullflow_networks", schema=None) as batch_op:
        batch_op.create_index(batch_op.f("ix_fullflow_networks_folder_id"), ["folder_id"], unique=False)

    op.create_table(
        "fullflow_revisions",
        sa.Column("id", sa.Integer(), nullable=False),
        sa.Column("network_id", sa.Integer(), nullable=False),
        sa.Column("number", sa.Integer(), nullable=False),
        sa.Column("network", sa.LargeBinary(), nullable=False),
        sa.Column("size", sa.Integer(), nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("saved_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("author_id", sa.Integer(), nullable=True),
        sa.Column("note", sa.String(length=200), server_default="", nullable=False),
        sa.Column("restored_from", sa.Integer(), nullable=True),
        sa.ForeignKeyConstraint(
            ["author_id"],
            ["users.id"],
        ),
        sa.ForeignKeyConstraint(
            ["network_id"],
            ["fullflow_networks.id"],
        ),
        sa.PrimaryKeyConstraint("id"),
        sa.UniqueConstraint("network_id", "number", name="uq_fullflow_revisions_network_number"),
    )
    with op.batch_alter_table("fullflow_revisions", schema=None) as batch_op:
        batch_op.create_index(batch_op.f("ix_fullflow_revisions_network_id"), ["network_id"], unique=False)


def downgrade() -> None:
    with op.batch_alter_table("fullflow_revisions", schema=None) as batch_op:
        batch_op.drop_index(batch_op.f("ix_fullflow_revisions_network_id"))

    op.drop_table("fullflow_revisions")
    with op.batch_alter_table("fullflow_networks", schema=None) as batch_op:
        batch_op.drop_index(batch_op.f("ix_fullflow_networks_folder_id"))

    op.drop_table("fullflow_networks")
    with op.batch_alter_table("fullflow_folders", schema=None) as batch_op:
        batch_op.drop_index(batch_op.f("ix_fullflow_folders_parent_id"))

    op.drop_table("fullflow_folders")
