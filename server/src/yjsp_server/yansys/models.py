"""Yansys's tables: analyses and their revisions, each with its model as the web app sent it; what each load case's last
solve came to; and the team's material cards, with every version of each."""

from datetime import datetime
from typing import Any

from sqlalchemy import JSON, Float, ForeignKey, LargeBinary, String, Text, UniqueConstraint
from sqlalchemy.orm import Mapped, mapped_column, relationship

from ..db import Base, UTCDateTime, utcnow
from ..models import User


class Analysis(Base):
    """An analysis of one Vault part: its loads and supports, load cases, requirements, and sheets (model.py says what's
    checked of them), at a version, which every save moves on by one."""

    __tablename__ = "yansys_analyses"

    id: Mapped[int] = mapped_column(primary_key=True)
    name: Mapped[str] = mapped_column(String(200))
    description: Mapped[str] = mapped_column(Text, default="")
    version: Mapped[int] = mapped_column(default=1)
    revision: Mapped[int] = mapped_column(default=1)  # its latest revision's number
    # What the list shows of it, worked out as it's saved: its part, and how many load cases and requirements.
    summary: Mapped[dict[str, Any]] = mapped_column(JSON, default=dict)
    created_at: Mapped[datetime] = mapped_column(UTCDateTime, default=utcnow)
    created_by: Mapped[int | None] = mapped_column(ForeignKey("users.id"))
    updated_at: Mapped[datetime] = mapped_column(UTCDateTime, default=utcnow)
    updated_by: Mapped[int | None] = mapped_column(ForeignKey("users.id"))
    deleted_at: Mapped[datetime | None] = mapped_column(UTCDateTime)
    deleted_by: Mapped[int | None] = mapped_column(ForeignKey("users.id"))

    creator: Mapped[User | None] = relationship(foreign_keys=[created_by], lazy="selectin")
    editor: Mapped[User | None] = relationship(foreign_keys=[updated_by], lazy="selectin")
    editors: Mapped[list["AnalysisEditor"]] = relationship(lazy="selectin", order_by="AnalysisEditor.id")


class AnalysisEditor(Base):
    """Someone added to an analysis, who changes it as whoever made it does (access.py)."""

    __tablename__ = "yansys_editors"
    __table_args__ = (UniqueConstraint("analysis_id", "user_id", name="uq_yansys_editors_analysis_user"),)

    id: Mapped[int] = mapped_column(primary_key=True)
    analysis_id: Mapped[int] = mapped_column(ForeignKey("yansys_analyses.id"), index=True)
    user_id: Mapped[int] = mapped_column(ForeignKey("users.id"))
    added_at: Mapped[datetime] = mapped_column(UTCDateTime, default=utcnow)
    added_by: Mapped[int | None] = mapped_column(ForeignKey("users.id"))

    user: Mapped[User] = relationship(foreign_keys=[user_id], lazy="selectin")


class AnalysisRevision(Base):
    """One of an analysis's versions, numbered from 1. The latest takes its author's saves for a while, unless it's
    named or restored; the others never change (analyses.save)."""

    __tablename__ = "yansys_revisions"
    __table_args__ = (UniqueConstraint("analysis_id", "number", name="uq_yansys_revisions_analysis_number"),)

    id: Mapped[int] = mapped_column(primary_key=True)
    analysis_id: Mapped[int] = mapped_column(ForeignKey("yansys_analyses.id"), index=True)
    number: Mapped[int]
    # The model's JSON (UTF-8), zlib-compressed, loaded only when it's asked for.
    model: Mapped[bytes] = mapped_column(LargeBinary, deferred=True)
    size: Mapped[int]  # the JSON's bytes
    created_at: Mapped[datetime] = mapped_column(UTCDateTime, default=utcnow)  # when it began
    saved_at: Mapped[datetime] = mapped_column(UTCDateTime, default=utcnow)  # its last save
    author_id: Mapped[int | None] = mapped_column(ForeignKey("users.id"))
    note: Mapped[str] = mapped_column(String(200), default="", server_default="")  # its name ("As reviewed")
    restored_from: Mapped[int | None]  # the revision it was restored from, by number

    author: Mapped[User | None] = relationship(foreign_keys=[author_id], lazy="selectin")


class CaseResult(Base):
    """What a load case's last solve came to: the numbers requirements and sheets read, not the stress at every node,
    which the browser works out again. `inputs` is a hash of everything the solve took (the web app's: deck.ts), so a
    result from before a change is told from one that still holds."""

    __tablename__ = "yansys_results"
    __table_args__ = (UniqueConstraint("analysis_id", "case_id", name="uq_yansys_results_analysis_case"),)

    id: Mapped[int] = mapped_column(primary_key=True)
    analysis_id: Mapped[int] = mapped_column(ForeignKey("yansys_analyses.id"), index=True)
    case_id: Mapped[str] = mapped_column(String(64))
    inputs: Mapped[str] = mapped_column(String(64))
    values: Mapped[dict[str, Any]] = mapped_column(JSON, default=dict)  # by name (max_von_mises...), in SI
    mesh: Mapped[dict[str, Any]] = mapped_column(JSON, default=dict)  # nodes, elements, size
    solver: Mapped[str] = mapped_column(String(100), default="")
    elapsed: Mapped[float] = mapped_column(Float, default=0.0)  # s it took
    solved_at: Mapped[datetime] = mapped_column(UTCDateTime, default=utcnow)
    solved_by: Mapped[int | None] = mapped_column(ForeignKey("users.id"))

    solver_user: Mapped[User | None] = relationship(foreign_keys=[solved_by], lazy="selectin")


class MaterialCard(Base):
    """A material the team made a card for, as it is now: its properties in SI (materials.py says which). Analyses name
    it by its id."""

    __tablename__ = "yansys_materials"
    __table_args__ = (UniqueConstraint("name_key", name="uq_yansys_materials_name"),)

    id: Mapped[int] = mapped_column(primary_key=True)
    name: Mapped[str] = mapped_column(String(100))
    # Lowercased, so no two cards differ only in case; null once it's deleted, which frees its name.
    name_key: Mapped[str | None] = mapped_column(String(100))
    revision: Mapped[int] = mapped_column(default=1)
    properties: Mapped[dict[str, Any]] = mapped_column(JSON, default=dict)
    source: Mapped[str] = mapped_column(Text, default="")  # where its numbers are from
    created_at: Mapped[datetime] = mapped_column(UTCDateTime, default=utcnow)
    created_by: Mapped[int | None] = mapped_column(ForeignKey("users.id"))
    updated_at: Mapped[datetime] = mapped_column(UTCDateTime, default=utcnow)
    updated_by: Mapped[int | None] = mapped_column(ForeignKey("users.id"))
    deleted_at: Mapped[datetime | None] = mapped_column(UTCDateTime)

    creator: Mapped[User | None] = relationship(foreign_keys=[created_by], lazy="selectin")
    editor: Mapped[User | None] = relationship(foreign_keys=[updated_by], lazy="selectin")


class MaterialRevision(Base):
    """A material card as it was after each change, so what an analysis was solved with can be looked up."""

    __tablename__ = "yansys_material_revisions"
    __table_args__ = (UniqueConstraint("material_id", "number", name="uq_yansys_material_revisions_number"),)

    id: Mapped[int] = mapped_column(primary_key=True)
    material_id: Mapped[int] = mapped_column(ForeignKey("yansys_materials.id"), index=True)
    number: Mapped[int]
    name: Mapped[str] = mapped_column(String(100))
    properties: Mapped[dict[str, Any]] = mapped_column(JSON, default=dict)
    source: Mapped[str] = mapped_column(Text, default="")
    note: Mapped[str] = mapped_column(String(500), default="")  # why it changed
    author_id: Mapped[int | None] = mapped_column(ForeignKey("users.id"))
    saved_at: Mapped[datetime] = mapped_column(UTCDateTime, default=utcnow)

    author: Mapped[User | None] = relationship(foreign_keys=[author_id], lazy="selectin")


class SlideTemplate(Base):
    """The team's slide template, a .pptx without slides (templates.py), which analysis reviews are made on. There's one,
    or none; the next replaces it."""

    __tablename__ = "yansys_slide_templates"

    id: Mapped[int] = mapped_column(primary_key=True)
    name: Mapped[str] = mapped_column(String(200))  # the file's it was made of
    data: Mapped[bytes] = mapped_column(LargeBinary, deferred=True)  # loaded only when it's sent
    size: Mapped[int]
    updated_at: Mapped[datetime] = mapped_column(UTCDateTime, default=utcnow)
    updated_by: Mapped[int | None] = mapped_column(ForeignKey("users.id"))

    editor: Mapped[User | None] = relationship(foreign_keys=[updated_by], lazy="selectin")
