"""The shape of a network, as far as the server checks it, and the request and response bodies of FullFlow's API."""

from datetime import datetime
from typing import Annotated, Any, Literal

from pydantic import BaseModel, ConfigDict, Field, StringConstraints, ValidationError
from pydantic_core import ErrorDetails

from ..api.schemas import UserRef
from ..errors import ApiError
from ..models import User
from .models import LibraryEntry, Network, NetworkFolder, NetworkRevision, NetworkRun, NetworkSweep

Name = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=200)]
# A folder's name: no slashes, as its path is its folders' names with slashes between.
FolderName = Annotated[
    str, StringConstraints(strip_whitespace=True, min_length=1, max_length=200, pattern=r"^[^/\\]+$")
]
MAX_CHOSEN = 1000  # networks moved, deleted, or restored together
MAX_NODES = 2000  # far more than a feed system has: Vespula's is a few dozen
MAX_EDGES = 5000
MAX_SEQUENCES = 300
MAX_ROWS = 5000  # in a boundary value's table or CSV file, which the network keeps
NETWORK_FORMAT = 1


class InvalidNetwork(ApiError):
    status = 422
    code = "invalid_network"


# --- a network ----------------------------------------------------------------------------------------------------
# What a part is (a tank, its fluid, its volume) is the web app's (web/src/fullflow). The server checks only what makes
# a network a network: its nodes (tanks, junctions, sources, outlets: where fluid is) and its edges (lines, valves,
# orifices: what fluid goes through, from one node to another, once it's connected), each with an id, and a name
# FullFlow knows it by, which no two share, since FullFlow refuses a network where two components do. The rest is kept
# as it was sent.

Id = Annotated[str, Field(strict=True, min_length=1, max_length=64)]
Kind = Annotated[str, Field(strict=True, max_length=64)]  # "" while it isn't chosen yet
PartName = Annotated[str, Field(strict=True, min_length=1, max_length=100)]
Coordinate = Annotated[float, Field(strict=True, allow_inf_nan=False)]


class _Checked(BaseModel):
    # Other fields are the web app's, and welcome: the network kept is the one sent, with them in it.
    model_config = ConfigDict(extra="ignore")


class InputShape(_Checked):
    """A boundary value over time (the web app's: a table typed in, a CSV file's, or a link to a Yorg test's channel):
    its rows, times and SI values, where it keeps them."""

    rows: list[tuple[Coordinate, Coordinate]] = Field(default_factory=list)


Inputs = Annotated[dict[str, InputShape], Field(default_factory=dict, max_length=8)]


class NodeShape(_Checked):
    id: Id
    type: Kind
    name: PartName
    x: Coordinate
    y: Coordinate
    inputs: Inputs


class EndShape(_Checked):
    """Where an edge's end is connected: to a node, by its id (and, the web app's, at which of their points)."""

    node: Id


class EdgeShape(_Checked):
    id: Id
    type: Kind
    name: PartName
    # Where fluid comes in from, and goes out to; None while it isn't connected yet: a network with such an edge is
    # kept, as it's drawn, but isn't one FullFlow can run until it is.
    source: EndShape | None = None
    target: EndShape | None = None
    x: Coordinate
    y: Coordinate
    inputs: Inputs


class SequenceShape(_Checked):
    """What moves a valve while a run goes, or ends it (sequences.py checks the rest of it, when it's run: it's kept
    unfinished)."""

    id: Id
    kind: Literal["timer", "link", "stop"]
    name: PartName
    input: InputShape | None = None  # a timer's rows, or a controller's target over time


class NetworkShape(_Checked):
    format: int = Field(strict=True, ge=1, le=NETWORK_FORMAT)
    nodes: list[NodeShape] = Field(max_length=MAX_NODES)
    edges: list[EdgeShape] = Field(max_length=MAX_EDGES)
    sequences: list[SequenceShape] = Field(default_factory=list, max_length=MAX_SEQUENCES)


def check_network(network: dict[str, Any]) -> None:
    """A network has the shape the server needs, or InvalidNetwork says what's wrong with it."""
    try:
        checked = NetworkShape.model_validate(network)
    except ValidationError as error:
        raise InvalidNetwork(_in_words(error.errors()[0])) from None
    ids: set[str] = set()
    names: dict[str, str] = {}
    for item in [*checked.nodes, *checked.edges]:
        if item.id in ids:
            raise InvalidNetwork(f"Two parts share the id {item.id}")
        ids.add(item.id)
        if item.name in names:
            raise InvalidNetwork(f"Two parts are called {item.name}: FullFlow needs each part's name to be its own")
        names[item.name] = item.id
        for key, value in item.inputs.items():
            if len(value.rows) > MAX_ROWS:
                raise InvalidNetwork(f"{item.name}'s {key} has more than {MAX_ROWS} rows: shorten the file")
    for one in checked.sequences:
        if one.id in ids:
            raise InvalidNetwork(f"Two parts share the id {one.id}")
        ids.add(one.id)
        if one.input is not None and len(one.input.rows) > MAX_ROWS:
            raise InvalidNetwork(f"{one.name} has more than {MAX_ROWS} rows: shorten the file")
    nodes = {node.id for node in checked.nodes}
    for edge in checked.edges:
        for end, said in ((edge.source, "from"), (edge.target, "to")):
            if end is not None and end.node not in nodes:
                raise InvalidNetwork(f"{edge.name} goes {said} {end.node}, which isn't one of the network's nodes")
        if edge.source is not None and edge.target is not None and edge.source.node == edge.target.node:
            raise InvalidNetwork(f"{edge.name} goes from a node back to the same one")


_ITEMS = {"nodes": "Node", "edges": "Edge", "sequences": "Sequence"}
_SAID = {
    "missing": "{whose} has no {field}",
    "string_too_short": "{whose} has no {field}",
    "string_type": "{its} isn't text",
    "string_too_long": "{its} is longer than {max_length} characters",
    "int_type": "{its} isn't a whole number",
    "float_type": "{its} isn't a number",
    "finite_number": "{its} isn't a finite number",
    "greater_than_equal": "{its} has to be at least {ge}",
    "less_than_equal": "{its} is newer than this server knows of: reload the page",
    "list_type": "{its} isn't a list",
    "too_long": "{its} has more than {max_length}",
    "model_type": "{its} isn't an object",
}


def _in_words(error: ErrorDetails) -> str:
    """What pydantic found wrong, in words: "Node 3 has no name", "Edge 2's source isn't text"."""
    loc = error["loc"]
    if len(loc) >= 2 and loc[0] in _ITEMS and isinstance(loc[1], int):
        whose, field = f"{_ITEMS[str(loc[0])]} {loc[1] + 1}", str(loc[2]) if len(loc) > 2 else ""
    else:
        whose, field = "The network", str(loc[0]) if loc else ""
    its = f"{whose}'s {field}" if field else whose
    said = _SAID.get(error["type"], "{its}: {msg}")
    return said.format(whose=whose, its=its, field=field, msg=error["msg"], **error.get("ctx", {}))


# --- bodies -------------------------------------------------------------------------------------------------------


def _ref(user: User | None) -> UserRef | None:
    return UserRef.of(user) if user else None


class NetworkIn(BaseModel):
    """A new network, in a folder (folder_id) or at the top."""

    name: Name
    folder_id: int | None = None
    description: str = Field("", max_length=5000)
    network: dict[str, Any] | None = None  # None: an empty one


class ExampleFileOut(BaseModel):
    """One of an example's files for Yorg: a CSV file (its name in the example), and what its test is called there."""

    file: str
    name: str


class ExampleOut(BaseModel):
    """An example a new network can start as: what the web app lists it as, what its network is called until it's named,
    and the tests in Yorg it needs, for whoever makes one to add if they aren't there."""

    key: str
    label: str
    name: str
    files: list[ExampleFileOut]


class ExampleIn(BaseModel):
    """A new network as an example is, in a folder (folder_id) or at the top; the Yorg folder its runs go to, and which
    test in Yorg each of its files is (by the file's name)."""

    name: Name
    folder_id: int | None = None
    yorg_folder_id: int | None = None
    tests: dict[Annotated[str, StringConstraints(max_length=200)], int] = Field(default_factory=dict, max_length=20)


class NetworkChangeIn(BaseModel):
    """A new name, folder (null: the top), description, or Yorg folder for its runs' results (null: none). Leave out
    what doesn't change."""

    name: Name | None = None
    folder_id: int | None = None
    description: str | None = Field(None, max_length=5000)
    yorg_folder_id: int | None = None


class DuplicateIn(BaseModel):
    """A copy's name ("" or left out: the network's, with " copy"), and folder (left out: the network's)."""

    name: Annotated[str, StringConstraints(strip_whitespace=True, max_length=200)] = ""
    folder_id: int | None = None


class NetworksIn(BaseModel):
    """Networks, by their ids, to delete or restore together."""

    networks: list[int] = Field(min_length=1, max_length=MAX_CHOSEN)


class MoveIn(NetworksIn):
    folder_id: int | None = None  # None: the top


class FolderIn(BaseModel):
    name: FolderName
    parent_id: int | None = None  # None: at the top


class FolderChangeIn(BaseModel):
    """A new name, or a new place (parent_id; null: the top). Leave out what doesn't change."""

    name: FolderName | None = None
    parent_id: int | None = None


class FolderOut(BaseModel):
    id: int
    parent_id: int | None  # the folder it's in; None: the top
    name: str
    path: str  # its folders' names, from the top down to it: "Vespula/Feed system"
    created_at: datetime
    created_by: UserRef | None

    @classmethod
    def of(cls, folder: NetworkFolder) -> "FolderOut":
        return cls(
            id=folder.id,
            parent_id=folder.parent_id,
            name=folder.name,
            path=folder.path,
            created_at=folder.created_at,
            created_by=_ref(folder.creator),
        )


class NetworkSaveIn(BaseModel):
    network: dict[str, Any]
    version: int = Field(ge=1)  # the network's version it was changed from
    fresh: bool = False  # start a new revision, even if the latest is yours and would take this save


class LockIn(BaseModel):
    force: bool = False  # an admin taking over from whoever's editing it


class RevisionNoteIn(BaseModel):
    note: Annotated[str, StringConstraints(strip_whitespace=True, max_length=200)]  # its name; "": none


class RevisionRestoreIn(BaseModel):
    version: int = Field(ge=1)  # the network's version, as a save names it


class EditingOut(BaseModel):
    """Who's editing a network: only they change it until they're done (networks.take_lock)."""

    by: UserRef
    since: datetime


class NetworkOut(BaseModel):
    id: int
    name: str
    folder: str  # its folder's path ("Vespula/Feed system"), "" at the top
    folder_id: int | None  # its folder; None: the top
    description: str
    version: int  # what a save names as the version it was changed from
    revision: int  # its latest revision's number
    nodes: int  # how many its network has
    edges: int
    piper: int  # how many Piper diagrams it's connected to
    yorg_folder_id: int | None  # the Yorg folder its runs' results go to; None: not set
    created_at: datetime
    created_by: UserRef | None
    updated_at: datetime
    updated_by: UserRef | None
    deleted_at: datetime | None
    deleted_by: UserRef | None
    can_delete: bool  # you made it (or you're an admin): you can delete it, and restore it
    editing: EditingOut | None = None  # who's editing it, if anyone

    @classmethod
    def fields(cls, network: Network, can_delete: bool, editing: User | None = None) -> dict[str, Any]:
        return {
            "id": network.id,
            "name": network.name,
            "folder": network.folder_path,
            "folder_id": network.folder_id,
            "description": network.description,
            "version": network.version,
            "revision": network.revision,
            "nodes": network.summary.get("nodes", 0),
            "edges": network.summary.get("edges", 0),
            "piper": network.summary.get("piper", 0),
            "yorg_folder_id": network.yorg_folder_id,
            "created_at": network.created_at,
            "created_by": _ref(network.creator),
            "updated_at": network.updated_at,
            "updated_by": _ref(network.editor),
            "deleted_at": network.deleted_at,
            "deleted_by": _ref(network.deleter),
            "can_delete": can_delete,
            "editing": (
                EditingOut(by=UserRef.of(editing), since=network.locked_at or network.updated_at) if editing else None
            ),
        }

    @classmethod
    def of(cls, network: Network, *, can_delete: bool, editing: User | None = None) -> "NetworkOut":
        return cls(**cls.fields(network, can_delete, editing))


class PiperUseOut(BaseModel):
    """A network connected to a Piper diagram: which Piper parts and lines (by their ids in the drawing) its parts were
    taken from, if any yet."""

    id: int
    name: str
    folder: str
    parts: list[str]

    @classmethod
    def of(cls, network: Network, parts: list[str]) -> "PiperUseOut":
        return cls(id=network.id, name=network.name, folder=network.folder_path, parts=parts)


class VaultUseOut(BaseModel):
    """A network with solids linked to a Vault file: which solids, by name."""

    id: int
    name: str
    folder: str
    solids: list[str]

    @classmethod
    def of(cls, network: Network, solids: list[str]) -> "VaultUseOut":
        return cls(id=network.id, name=network.name, folder=network.folder_path, solids=solids)


class NetworkDetailOut(NetworkOut):
    network: dict[str, Any]  # its latest revision's, as the web app saved it

    @classmethod
    def of_detail(
        cls, found: Network, network: dict[str, Any], *, can_delete: bool, editing: User | None = None
    ) -> "NetworkDetailOut":
        return cls(**NetworkOut.fields(found, can_delete, editing), network=network)


class RevisionOut(BaseModel):
    number: int
    note: str  # its name, if it has one: a named revision stays as it is
    size: int  # its network's JSON, in bytes
    created_at: datetime  # when it began
    saved_at: datetime  # its last save
    author: UserRef | None
    restored_from: int | None  # the revision it's a copy of, if it was restored from one

    @classmethod
    def fields(cls, revision: NetworkRevision) -> dict[str, Any]:
        return {
            "number": revision.number,
            "note": revision.note,
            "size": revision.size,
            "created_at": revision.created_at,
            "saved_at": revision.saved_at,
            "author": _ref(revision.author),
            "restored_from": revision.restored_from,
        }

    @classmethod
    def of(cls, revision: NetworkRevision) -> "RevisionOut":
        return cls(**cls.fields(revision))


class RevisionDetailOut(RevisionOut):
    network: dict[str, Any]

    @classmethod
    def of_detail(cls, revision: NetworkRevision, network: dict[str, Any]) -> "RevisionDetailOut":
        return cls(**RevisionOut.fields(revision), network=network)


MAX_VALUES = 100_000  # a steady run's outputs and details: every part's, of the most parts a network has


class FoundIn(BaseModel):
    """A knob's value a run found (an anchor's, where it held its sensor; a fit's), and where it started, in SI."""

    part: str = Field(max_length=64)
    key: str = Field(max_length=40)
    value: float | None
    start: float | None = None
    how: Literal["anchor", "fit"] = "anchor"


class ErrorIn(BaseModel):
    """How far a run was from a channel it's measured by (name: as its Yorg test has it; key: the part.link measured):
    the root mean square of the difference, in SI; a fit's, where it started too."""

    name: str = Field(max_length=300)
    key: str = Field(default="", max_length=120)
    rms: float | None
    rms_start: float | None = None


class DefaultIn(BaseModel):
    """A setting a run read that nobody set: the part's, and the default it ran at (in SI)."""

    part: str = Field(max_length=64)
    name: str = Field(max_length=300)
    key: str = Field(max_length=40)
    value: float | Annotated[str, StringConstraints(max_length=100)]


class AssumedIn(BaseModel):
    about: str = Field(max_length=100)
    text: str = Field(max_length=2000)


class AssumptionsIn(BaseModel):
    """What a run took for granted, as POST /runs said it (assumptions.py)."""

    defaults: list[DefaultIn] = Field(default_factory=list, max_length=5000)
    model: list[AssumedIn] = Field(default_factory=list, max_length=200)


class PeakIn(BaseModel):
    """The highest and lowest pressure (Pa) a node of compressed liquid reached, at any step of the run, and when (s)."""

    part: str = Field(max_length=64)
    name: str = Field(max_length=200)
    high: float
    high_at: float
    low: float
    low_at: float


class StoppedIn(BaseModel):
    """The node whose liquid fell to its boiling pressure, or whose fluid got as cold as it freezes, or that ran out of
    liquid or gas (why: a non-mixed tank's, emptied), or the part a sequence that ends the run reads, which stopped the
    run, and when (s)."""

    part: str = Field(max_length=64)
    name: str = Field(max_length=200)
    at: float
    why: Literal["freezing", "emptied", "sequence"] | None = None


class RunDetailsIn(BaseModel):
    found: list[FoundIn] = Field(default_factory=list, max_length=400)
    errors: list[ErrorIn] = Field(default_factory=list, max_length=400)
    assumptions: AssumptionsIn | None = None
    peaks: list[PeakIn] = Field(default_factory=list, max_length=2000)
    stopped: StoppedIn | None = None


class RunRecordIn(BaseModel):
    """A run, done, for the network's history: how it ran, the revision it ran, and its results (a transient run's Yorg
    test, by its id and name; a steady run's last values, by part.output, in SI). overwrite: over the latest run of its
    mode, else a new one."""

    mode: Literal["steady", "transient"]
    length: float = Field(gt=0, le=600)
    dt: float = Field(gt=0, le=1)
    rtol: float = Field(ge=1e-10, le=0.1)
    revision: int = Field(ge=1)
    yorg_dataset_id: int | None = None
    yorg_name: str = Field(default="", max_length=200)
    values: dict[Annotated[str, StringConstraints(max_length=200)], float | None] = Field(
        default_factory=dict, max_length=MAX_VALUES
    )
    notes: list[Annotated[str, StringConstraints(max_length=2000)]] = Field(default_factory=list, max_length=50)
    steps: int = Field(default=0, ge=0)
    elapsed: float = Field(default=0.0, ge=0)
    overwrite: bool = False
    method: Literal["run", "fit"] = "run"
    test_name: str = Field(default="", max_length=200)
    details: RunDetailsIn = Field(default_factory=lambda: RunDetailsIn())


class RunRecordOut(BaseModel):
    number: int
    mode: str
    length: float
    dt: float
    rtol: float
    revision: int
    yorg_dataset_id: int | None
    yorg_name: str
    values: dict[str, float | None]
    notes: list[str]
    steps: int
    elapsed: float
    created_at: datetime
    ran_at: datetime
    ran_by: UserRef | None
    overwrites: int
    method: str
    test_name: str
    details: dict[str, Any]

    @classmethod
    def of(cls, run: NetworkRun) -> "RunRecordOut":
        return cls(
            number=run.number,
            mode=run.mode,
            length=run.length,
            dt=run.dt,
            rtol=run.rtol,
            revision=run.revision,
            yorg_dataset_id=run.yorg_dataset_id,
            yorg_name=run.yorg_name,
            values=run.values,
            notes=run.notes,
            steps=run.steps,
            elapsed=run.elapsed,
            created_at=run.created_at,
            ran_at=run.ran_at,
            ran_by=_ref(run.runner),
            overwrites=run.overwrites,
            method=run.method,
            test_name=run.test_name,
            details=run.details or {},
        )


# --- user-defined gases, liquids, and materials (library.py) -------------------------------------------------------

EntryName = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=100)]


class LibraryEntryIn(BaseModel):
    """A user-defined gas, liquid, or material: its name, and its properties in SI (library.py says which)."""

    kind: Literal["gas", "liquid", "material"]
    name: EntryName
    properties: dict[str, Any]


class LibraryEntryChangeIn(BaseModel):
    """A new name, or new properties (all of them, in SI). Leave out what doesn't change."""

    name: EntryName | None = None
    properties: dict[str, Any] | None = None


class LibraryEntryOut(BaseModel):
    id: int
    kind: str
    name: str
    properties: dict[str, Any]
    created_at: datetime
    created_by: UserRef | None
    updated_at: datetime
    updated_by: UserRef | None

    @classmethod
    def of(cls, entry: LibraryEntry) -> "LibraryEntryOut":
        return cls(
            id=entry.id,
            kind=entry.kind,
            name=entry.name,
            properties=entry.properties,
            created_at=entry.created_at,
            created_by=_ref(entry.creator),
            updated_at=entry.updated_at,
            updated_by=_ref(entry.editor),
        )


class LibraryOut(BaseModel):
    """FullFlow's own gases, liquids, and materials (its database: a material's properties at room temperature), and
    the team's, and whether you may delete the team's (admins)."""

    database: dict[str, list[dict[str, Any]]]
    entries: list[LibraryEntryOut]
    can_delete: bool


class SweepOut(BaseModel):
    """A sweep, as the network's list has it: without what its runs came to."""

    number: int
    name: str
    kind: str
    mode: str
    length: float
    revision: int
    points: int
    state: str
    message: str
    elapsed: float
    created_at: datetime
    created_by: UserRef | None

    @classmethod
    def fields_of(cls, one: NetworkSweep) -> dict[str, Any]:
        same = ("number", "name", "kind", "mode", "length", "revision", "points", "state", "message", "elapsed")
        return {
            **{name: getattr(one, name) for name in same},
            "created_at": one.created_at,
            "created_by": _ref(one.creator),
        }

    @classmethod
    def of(cls, one: NetworkSweep) -> "SweepOut":
        return cls(**cls.fields_of(one))


class SweepDetailOut(SweepOut):
    """And what each of its runs came to, in the order they were made, from the one asked for on: the point it is, and
    its values (last, high, low, and mean, each by names) or why it failed (failed), what was said of it (notes), and
    where it ended early (stopped). count: how many runs are made."""

    setup: dict[str, Any]
    samples: int
    assumptions: dict[str, Any]
    warnings: list[str]
    names: list[str]
    records: list[dict[str, Any]]
    count: int
