"""The examples a new network can start as (New network > Start with), each a network with its description, and with a run
of it done already, so there's something to look at before anyone runs anything: and, where it has them, a sweep, and a
made-up test to fit it to. They're kept in examples/, as web/scripts/examples/make.mjs writes them from the drawings
beside it: that's where to change one.

A run's results over time are a test in Yorg, and FullFlow reads and writes none of Yorg's tables: the web app adds an
example's files to Yorg through Yorg's API, the first time anyone wants it, and says which test each is."""

import gzip
import json
import math
import sys
import zlib
from array import array
from functools import cache
from pathlib import Path
from typing import Any

from sqlalchemy.orm import Session

from ..db import utcnow
from ..errors import NotFound
from ..models import User
from . import library, networks
from .models import LibraryEntry, Network, NetworkRun, NetworkSweep

FOLDER = Path(__file__).parent / "examples"
# As they're listed: from the simplest up.
KEYS = ("simple-blowdown", "copv-blowdown", "nitrous", "water-hammer", "lox-chilldown", "turbopump")
# What stands in an example's network for what's only known as one is made: its material's reference, and a Yorg test's
# id, by its file ("example:simple-blowdown.test.csv").
STANDS_IN = "example:"
# What a sweep of an example's is kept with, besides what its runs came to.
SWEEP_KEPT = ("name", "kind", "mode", "length", "setup", "points", "samples", "assumptions", "warnings", "elapsed")


@cache
def _kept(key: str) -> dict[str, Any]:
    if key not in KEYS:
        raise NotFound("There's no such example")
    return json.loads(gzip.decompress((FOLDER / f"{key}.json.gz").read_bytes()))


def listed() -> list[dict[str, Any]]:
    """Every example, without what's drawn: its key, its label, what it's called, and the tests it needs in Yorg."""
    return [
        {**{one: _kept(key)[one] for one in ("label", "name")}, "key": key, "files": _files(_kept(key))} for key in KEYS
    ]


def _files(kept: dict[str, Any]) -> list[dict[str, str]]:
    return [{"file": one["file"], "name": one["name"]} for one in kept["files"]]


def file(key: str, name: str) -> str:
    """One of an example's files for Yorg: a CSV file."""
    for one in _kept(key)["files"]:
        if one["file"] == name:
            return one["csv"]
    raise NotFound("That example has no such file")


def _material(db: Session, user: User, wanted: dict[str, Any]) -> str:
    """The reference of the material an example needs, which goes in the team's own (User-defined) if it isn't there."""
    for entry in library.entries(db):
        if entry.kind == "material" and entry.name_key == wanted["name"].casefold():
            return f"user:{entry.id}"
    made: LibraryEntry = library.add(db, user, "material", wanted["name"], wanted["properties"])
    return f"user:{made.id}"


def _filled(value: Any, stands: dict[str, Any]) -> Any:
    """A copy of an example's network with what stands in it filled in (null: a test that isn't in Yorg)."""
    if isinstance(value, dict):
        return {key: _filled(one, stands) for key, one in value.items()}
    if isinstance(value, list):
        return [_filled(one, stands) for one in value]
    if isinstance(value, str) and value.startswith(STANDS_IN):
        return stands.get(value.removeprefix(STANDS_IN))
    return value


def make(
    db: Session,
    user: User,
    key: str,
    *,
    name: str,
    folder_id: int | None,
    yorg_folder_id: int | None,
    tests: dict[str, int],
) -> Network:
    """A new network, theirs, as an example is: with its description, its run in the history, and its sweep. tests: which
    test in Yorg each of its files is; a run whose isn't there is left out, as there'd be nothing to show of it."""
    kept = _kept(key)
    stands: dict[str, Any] = dict(tests)
    if kept["material"]:
        stands["material"] = _material(db, user, kept["material"])
    drawn = _filled(kept["network"], stands)
    found = networks.add(db, user, name=name, folder_id=folder_id, description=kept["description"], network=drawn)
    found.yorg_folder_id = yorg_folder_id
    now = utcnow()
    for number, run in enumerate(kept["runs"], 1):
        test = tests.get(run["file"]) if run["file"] else None
        if run["file"] and test is None:
            continue
        given = {one: value for one, value in run.items() if one not in ("file", "details")}
        db.add(
            NetworkRun(
                network_id=found.id,
                number=number,
                revision=1,
                yorg_dataset_id=test,
                # Its test is every copy's, so taking the run out of one's history leaves it in Yorg.
                details={**run["details"], "example": True},
                created_at=now,
                ran_at=now,
                **given,
            )
        )
    if kept["sweep"]:
        db.add(_sweep(found.id, kept["sweep"]))
    db.commit()
    return found


def _sweep(network_id: int, kept: dict[str, Any]) -> NetworkSweep:
    """An example's sweep, as sweeps.settled would have kept it: its traces run after run, each output's in turn."""
    names, traces = kept["names"], kept["traces"]
    raw = array("f")
    for record in kept["records"]:
        for name in names:
            raw.extend(math.nan if one is None else one for one in traces[name][str(record["point"])])
    if sys.byteorder == "big":
        raw.byteswap()  # they're kept little-endian
    records = [{**record, "traced": len(names)} for record in kept["records"]]
    return NetworkSweep(
        network_id=network_id,
        number=1,
        revision=1,
        state="done",
        run_id="",
        results=zlib.compress(json.dumps({"names": names, "records": records}).encode()),
        traces=zlib.compress(raw.tobytes()),
        **{one: kept[one] for one in SWEEP_KEPT},
        created_at=utcnow(),
    )
