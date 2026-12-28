"""FullFlow's tables: networks, in their folders, and their revisions, each with a network as the web app sent it; and
each network's runs, as its run history, and its sweeps."""

from datetime import datetime
from typing import Any

from sqlalchemy import JSON, Float, ForeignKey, LargeBinary, String, Text, UniqueConstraint
from sqlalchemy.orm import Mapped, mapped_column, relationship

from ..db import Base, UTCDateTime, utcnow
from ..models import User


class NetworkFolder(Base):
    """A folder of networks, in another folder or at the top (parent_id None), as Piper's diagrams are in folders.
    Anyone who may use FullFlow makes, renames, and moves one, and deletes it once it's empty (folders.py)."""

    __tablename__ = "fullflow_folders"

    id: Mapped[int] = mapped_column(primary_key=True)
    parent_id: Mapped[int | None] = mapped_column(ForeignKey("fullflow_folders.id"), index=True)
    name: Mapped[str] = mapped_column(String(200))
    name_key: Mapped[str] = mapped_column(String(200))  # lowercased: two in a folder can't differ only in case
    created_at: Mapped[datetime] = mapped_column(UTCDateTime, default=utcnow)
    created_by: Mapped[int | None] = mapped_column(ForeignKey("users.id"))

    creator: Mapped[User | None] = relationship(foreign_keys=[created_by], lazy="selectin")
    parent: Mapped["NetworkFolder | None"] = relationship(remote_side=[id])

    @property
    def path(self) -> str:
        """Its folders' names from the top down to it, as a path: "Vespula/Feed system"."""
        names: list[str] = []
        at: NetworkFolder | None = self
        while at is not None and len(names) < 100:  # a folder can't be in itself, but a path never goes on forever
            names.insert(0, at.name)
            at = at.parent
        return "/".join(names)


class Network(Base):
    """A fluid network, with its name, folder, and description. Its networks as drawn are its revisions."""

    __tablename__ = "fullflow_networks"

    id: Mapped[int] = mapped_column(primary_key=True)
    name: Mapped[str] = mapped_column(String(200))
    folder_id: Mapped[int | None] = mapped_column(ForeignKey("fullflow_folders.id"), index=True)  # None: at the top
    description: Mapped[str] = mapped_column(Text, default="")
    # 1, and one more with every save: a save names the version it was changed from, and is taken only if the network
    # is still at it (networks.save).
    version: Mapped[int] = mapped_column(default=1)
    revision: Mapped[int] = mapped_column(default=1)  # its latest revision's number
    # The Yorg folder its runs' results go to, as tests (Export > Set Yorg path), by its id in Yorg; None: not set. A
    # duplicate has none, so its runs never land in the folder of the network it came from.
    yorg_folder_id: Mapped[int | None]
    # What the list shows, noted from the network as it's saved: {"nodes": n, "edges": n, "format": n, "piper": n}
    # (networks.summarize).
    summary: Mapped[dict[str, Any]] = mapped_column(JSON, default=dict)
    created_at: Mapped[datetime] = mapped_column(UTCDateTime, default=utcnow)
    created_by: Mapped[int | None] = mapped_column(ForeignKey("users.id"))
    updated_at: Mapped[datetime] = mapped_column(UTCDateTime, default=utcnow)
    updated_by: Mapped[int | None] = mapped_column(ForeignKey("users.id"))
    deleted_at: Mapped[datetime | None] = mapped_column(UTCDateTime)
    deleted_by: Mapped[int | None] = mapped_column(ForeignKey("users.id"))
    # Who's editing it, if anyone: only they change it until they're done, or until they haven't been heard from in a
    # while (networks.LOCK_LAPSES). locked_at: since when; lock_seen_at: when their editor last said so.
    locked_by: Mapped[int | None] = mapped_column(ForeignKey("users.id"))
    locked_at: Mapped[datetime | None] = mapped_column(UTCDateTime)
    lock_seen_at: Mapped[datetime | None] = mapped_column(UTCDateTime)

    creator: Mapped[User | None] = relationship(foreign_keys=[created_by], lazy="selectin")
    editor: Mapped[User | None] = relationship(foreign_keys=[updated_by], lazy="selectin")
    deleter: Mapped[User | None] = relationship(foreign_keys=[deleted_by], lazy="selectin")
    locker: Mapped[User | None] = relationship(foreign_keys=[locked_by], lazy="selectin")
    folder: Mapped[NetworkFolder | None] = relationship(lazy="selectin")

    @property
    def folder_path(self) -> str:
        """Its folder's path, or "" at the top."""
        return self.folder.path if self.folder else ""


class NetworkRevision(Base):
    """One of a network's versions as drawn, numbered from 1. The latest takes its author's saves for a while, unless
    it's named or restored; the others never change (networks.save)."""

    __tablename__ = "fullflow_revisions"
    __table_args__ = (UniqueConstraint("network_id", "number", name="uq_fullflow_revisions_network_number"),)

    id: Mapped[int] = mapped_column(primary_key=True)
    network_id: Mapped[int] = mapped_column(ForeignKey("fullflow_networks.id"), index=True)
    number: Mapped[int]
    # The network's JSON (UTF-8), zlib-compressed, loaded only when it's asked for.
    network: Mapped[bytes] = mapped_column(LargeBinary, deferred=True)
    size: Mapped[int]  # the JSON's bytes
    created_at: Mapped[datetime] = mapped_column(UTCDateTime, default=utcnow)  # when it began
    saved_at: Mapped[datetime] = mapped_column(UTCDateTime, default=utcnow)  # its last save
    author_id: Mapped[int | None] = mapped_column(ForeignKey("users.id"))
    note: Mapped[str] = mapped_column(String(200), default="", server_default="")  # its name ("Before the new MOV")
    restored_from: Mapped[int | None]  # the revision it was restored from, by number

    author: Mapped[User | None] = relationship(foreign_keys=[author_id], lazy="selectin")


class NetworkRun(Base):
    """One of a network's runs, numbered from 1, as its history lists them: how it ran, the revision it ran, and where its
    results are. A transient run's are a Yorg test (by its id in Yorg, which the web app wrote through Yorg's API, and
    its name then); a steady run's are its values here (its last value of each output, by part.output, in SI), as
    they're never written to Yorg. "Overwrite last run file" runs again over the latest run of its mode, which keeps
    its number (history.record)."""

    __tablename__ = "fullflow_runs"
    __table_args__ = (UniqueConstraint("network_id", "number", name="uq_fullflow_runs_network_number"),)

    id: Mapped[int] = mapped_column(primary_key=True)
    network_id: Mapped[int] = mapped_column(ForeignKey("fullflow_networks.id"), index=True)
    number: Mapped[int]
    mode: Mapped[str] = mapped_column(String(20))  # "steady" or "transient"
    length: Mapped[float] = mapped_column(Float)  # s; a steady run's is its one step
    dt: Mapped[float] = mapped_column(Float)
    rtol: Mapped[float] = mapped_column(Float)
    revision: Mapped[int]  # the network's revision it ran
    yorg_dataset_id: Mapped[int | None]
    yorg_name: Mapped[str] = mapped_column(String(200), default="")
    values: Mapped[dict[str, Any]] = mapped_column(JSON, default=dict)
    notes: Mapped[list[str]] = mapped_column(JSON, default=list)  # what FullFlow said of it
    steps: Mapped[int] = mapped_column(default=0)
    elapsed: Mapped[float] = mapped_column(Float, default=0.0)  # s it took
    created_at: Mapped[datetime] = mapped_column(UTCDateTime, default=utcnow)  # when it first ran
    ran_at: Mapped[datetime] = mapped_column(UTCDateTime, default=utcnow)  # its last run (an overwrite's)
    ran_by: Mapped[int | None] = mapped_column(ForeignKey("users.id"))
    overwrites: Mapped[int] = mapped_column(default=0)  # how many times it was run again over itself
    method: Mapped[str] = mapped_column(String(20), default="run", server_default="run")  # "run", or a fit's best run
    test_name: Mapped[str] = mapped_column(String(200), default="", server_default="")  # the test config it ran with
    # What it found (an anchored knob's settled value, a fit's), to apply, and how far the model was from each channel
    # it's measured by: {"found": [{part, key, value, start}], "errors": [{name, rms}]}.
    details: Mapped[dict[str, Any]] = mapped_column(JSON, default=dict)

    runner: Mapped[User | None] = relationship(foreign_keys=[ran_by], lazy="selectin")


class NetworkSweep(Base):
    """One of a network's sweeps, numbered from 1: what was swept (setup, as the web app sent it), how it went, and what
    each of its runs came to (sweeps.py). While it's running, its results are its run's (run_id); once it's done, or
    stopped, they're here."""

    __tablename__ = "fullflow_sweeps"
    __table_args__ = (UniqueConstraint("network_id", "number", name="uq_fullflow_sweeps_network_number"),)

    id: Mapped[int] = mapped_column(primary_key=True)
    network_id: Mapped[int] = mapped_column(ForeignKey("fullflow_networks.id"), index=True)
    number: Mapped[int]
    name: Mapped[str] = mapped_column(String(200))
    kind: Mapped[str] = mapped_column(String(20))  # "sweep" or "sensitivity"
    mode: Mapped[str] = mapped_column(String(20))  # "steady" or "transient"
    length: Mapped[float] = mapped_column(Float)  # s each run covers
    revision: Mapped[int]  # the network's revision it ran
    setup: Mapped[dict[str, Any]] = mapped_column(JSON, default=dict)
    points: Mapped[int]  # how many runs it was to make
    samples: Mapped[int]  # times kept of each output over time; 0: steady
    assumptions: Mapped[dict[str, Any]] = mapped_column(JSON, default=dict)
    warnings: Mapped[list[str]] = mapped_column(JSON, default=list)
    state: Mapped[str] = mapped_column(String(20))  # "running", "done", "stopped", or "failed"
    message: Mapped[str] = mapped_column(Text, default="")  # why it stopped or failed
    run_id: Mapped[str] = mapped_column(String(32))  # its run's on the server, while it's running
    elapsed: Mapped[float] = mapped_column(Float, default=0.0)  # s it took
    # What its runs came to: {"names", "records"} (simulation/sweeps.py Points) as JSON, and their outputs over time as
    # float32s, both zlib-compressed and loaded only when they're asked for.
    results: Mapped[bytes | None] = mapped_column(LargeBinary, deferred=True)
    traces: Mapped[bytes | None] = mapped_column(LargeBinary, deferred=True)
    created_at: Mapped[datetime] = mapped_column(UTCDateTime, default=utcnow)
    created_by: Mapped[int | None] = mapped_column(ForeignKey("users.id"))

    creator: Mapped[User | None] = relationship(foreign_keys=[created_by], lazy="selectin")


class LibraryEntry(Base):
    """A gas, liquid, or material the team defined (Properties > User-defined), beside FullFlow's own: its name and its
    properties, in SI (library.py says which each kind has). Anyone who may use FullFlow adds and changes one; admins
    delete one. Networks name it by its id, so renaming one renames it in every network."""

    __tablename__ = "fullflow_library"
    __table_args__ = (UniqueConstraint("kind", "name_key", name="uq_fullflow_library_kind_name"),)

    id: Mapped[int] = mapped_column(primary_key=True)
    kind: Mapped[str] = mapped_column(String(20))  # "gas", "liquid", or "material"
    name: Mapped[str] = mapped_column(String(100))
    name_key: Mapped[str] = mapped_column(String(100))  # lowercased: two of a kind can't differ only in case
    properties: Mapped[dict[str, Any]] = mapped_column(JSON, default=dict)
    created_at: Mapped[datetime] = mapped_column(UTCDateTime, default=utcnow)
    created_by: Mapped[int | None] = mapped_column(ForeignKey("users.id"))
    updated_at: Mapped[datetime] = mapped_column(UTCDateTime, default=utcnow)
    updated_by: Mapped[int | None] = mapped_column(ForeignKey("users.id"))

    creator: Mapped[User | None] = relationship(foreign_keys=[created_by], lazy="selectin")
    editor: Mapped[User | None] = relationship(foreign_keys=[updated_by], lazy="selectin")
