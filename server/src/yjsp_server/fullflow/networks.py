"""FullFlow's rules: making networks, saving them, their history, who's editing one, duplicating, and deleting.

As Piper's diagrams are, a network is the team's: anyone who may use FullFlow (everyone signed in) sees every network,
makes them, and changes them, and its history keeps every version, so nothing anyone does to one is lost. One person
edits a network at a time: whoever's editing it holds it, and no one else's save goes over theirs until they're done.
Only whoever made one, or an admin, deletes it, which keeps everything, so it can come back.
"""

import json
import zlib
from collections.abc import Sequence
from datetime import datetime, timedelta
from typing import Any

from sqlalchemy import select, update
from sqlalchemy.orm import Session

from ..api.schemas import UserRef
from ..db import utcnow
from ..errors import Conflict, Forbidden, NotFound, TooLarge
from ..models import User
from . import folders
from .models import Network, NetworkRevision
from .schemas import NETWORK_FORMAT, EditingOut, InvalidNetwork, check_network

MAX_NETWORK_BYTES = 2 * 1024 * 1024  # of JSON: a big feed system's is a few hundred KB
MAX_DEPTH = 50  # objects and lists in each other: far deeper than a network goes
# How long a revision takes its author's saves: an afternoon's editing is a few revisions, not thousands.
AMEND_WITHIN = timedelta(minutes=30)
# How long a network stays held by whoever's editing it without a word from their editor, which says they're still at
# it every minute while it's open: a laptop shut or a tab that crashed lets it go, so no network is held for good.
LOCK_LAPSES = timedelta(minutes=10)


def empty_network() -> dict[str, Any]:
    return {"format": NETWORK_FORMAT, "nodes": [], "edges": []}


class Changed(Conflict):
    """Someone saved the network after the version a save was changed from."""

    code = "changed"


class Locked(Conflict):
    """Someone else is editing the network: until they're done, only they change it."""

    code = "locked"


def can_delete(user: User, found: Network) -> bool:
    return user.is_admin or user.id == found.created_by


def _check_can_delete(user: User, found: Network) -> None:
    if not can_delete(user, found):
        raise Forbidden(f"Only whoever made {found.name}, or an admin, can delete or restore it", code="not_yours")


def check_not_deleted(found: Network) -> None:
    if found.deleted_at is not None:
        raise Conflict(f"{found.name} is deleted: restore it first", code="deleted")


# --- what's kept --------------------------------------------------------------------------------------------------


def _pack(network: dict[str, Any]) -> tuple[bytes, int]:
    """A network as it's kept: its JSON, compressed, and the JSON's size. Checked first, so what's kept can always be
    sent back as it came."""
    check_network(network)
    if not _nested_within(network, MAX_DEPTH):
        raise InvalidNetwork(f"The network has objects and lists in each other more than {MAX_DEPTH} deep")
    try:
        text = json.dumps(network, separators=(",", ":"), ensure_ascii=False, allow_nan=False).encode()
    except UnicodeEncodeError:  # half of a character that takes two (a lone surrogate)
        raise InvalidNetwork("The network has text that isn't valid Unicode") from None
    except ValueError:  # NaN or infinity, which JSON doesn't have
        raise InvalidNetwork("The network has a number that isn't finite") from None
    if len(text) > MAX_NETWORK_BYTES:
        raise TooLarge(f"A network can be up to {MAX_NETWORK_BYTES >> 20} MB")
    return zlib.compress(text), len(text)


def _nested_within(value: dict[str, Any], most: int) -> bool:
    """Whether a value's objects and lists are in each other at most `most` deep (the value itself is 1)."""
    level: list[Any] = [value]
    for _ in range(most):
        level = [
            child
            for item in level
            for child in (item.values() if type(item) is dict else item)
            if type(child) in (dict, list)
        ]
        if not level:
            return True
    return False


def unpack(data: bytes) -> dict[str, Any]:
    """A network as it was saved, from a revision's."""
    return json.loads(zlib.decompress(data))


def summarize(network: dict[str, Any]) -> dict[str, Any]:
    """What the list shows: how many nodes and edges, how many Piper diagrams it's connected to, and its format; and
    those diagrams, with the Piper parts its parts were taken from (piper_uses), so Piper can list it and mark them, and
    the Vault files its solids are linked to (vault_uses), so a file's page can list it."""
    piper = network.get("piper")
    return {
        "nodes": len(network["nodes"]),
        "edges": len(network["edges"]),
        "piper": len(piper) if isinstance(piper, list) else 0,
        "format": network["format"],
        "piper_uses": piper_uses_of(network),
        "vault_uses": vault_uses_of(network),
    }


MAX_PIPER_IDS = 64  # a part's Piper parts and lines: a point between parts is made of its lines


def piper_uses_of(network: dict[str, Any]) -> dict[str, list[str]]:
    """The Piper diagrams a network's connected to, by id (as text, as JSON keys are), each with the Piper parts and
    lines its parts were taken from (none yet, maybe): its `piper` list and each part's `piper` link, the web app's
    (web/src/fullflow/network.ts)."""
    uses: dict[str, set[str]] = {}
    connected = network.get("piper")
    for one in connected if isinstance(connected, list) else []:
        diagram = one.get("diagram") if isinstance(one, dict) else None
        if isinstance(diagram, int) and not isinstance(diagram, bool):
            uses.setdefault(str(diagram), set())
    for part in [*network.get("nodes", []), *network.get("edges", [])]:
        link = part.get("piper") if isinstance(part, dict) else None
        if not isinstance(link, dict):
            continue
        diagram, came = link.get("diagram"), link.get("from")
        if isinstance(diagram, int) and not isinstance(diagram, bool) and isinstance(came, list):
            ids = [one for one in came[:MAX_PIPER_IDS] if isinstance(one, str) and 0 < len(one) <= 64]
            uses.setdefault(str(diagram), set()).update(ids)
    return {diagram: sorted(ids) for diagram, ids in uses.items()}


def piper_uses(db: Session, diagram_id: int) -> list[tuple[Network, list[str]]]:
    """The networks (not deleted) connected to a Piper diagram, and the Piper parts and lines their parts were taken
    from, the most recently changed first."""
    found = []
    for one in networks(db):
        summary = one.summary or {}
        uses = summary.get("piper_uses", {})
        if summary.get("piper", 0) > len(uses):
            # Saved before a diagram with no parts taken from it was noted: read from the network itself.
            uses = piper_uses_of(latest_network(db, one))
        ids = uses.get(str(diagram_id))
        if ids is not None:
            found.append((one, list(ids)))
    return found


def vault_uses_of(network: dict[str, Any]) -> dict[str, list[str]]:
    """The names of a network's solids linked to Vault files (each one's `vault` link, the web app's:
    web/src/fullflow/network.ts), by their file's id (as text, as JSON keys are)."""
    uses: dict[str, list[str]] = {}
    for part in network.get("nodes", []):
        link = part.get("vault") if isinstance(part, dict) else None
        file = link.get("file") if isinstance(link, dict) else None
        if isinstance(file, int) and not isinstance(file, bool):
            uses.setdefault(str(file), []).append(str(part["name"]))
    return uses


def vault_uses(db: Session, file_id: int) -> list[tuple[Network, list[str]]]:
    """The networks (not deleted) with solids linked to a Vault file, and those solids' names, the most recently
    changed first."""
    found = []
    for one in networks(db):
        names = (one.summary or {}).get("vault_uses", {}).get(str(file_id))
        if names:
            found.append((one, list(names)))
    return found


# --- networks -----------------------------------------------------------------------------------------------------


def networks(db: Session, *, deleted: bool = False) -> Sequence[Network]:
    """The most recently changed first. deleted=True: the deleted ones instead."""
    gone = Network.deleted_at.is_not(None) if deleted else Network.deleted_at.is_(None)
    return db.scalars(select(Network).where(gone).order_by(Network.updated_at.desc(), Network.id.desc())).all()


def network(db: Session, network_id: int) -> Network:
    found = db.get(Network, network_id, populate_existing=True)
    if found is None:
        raise NotFound(f"There's no network {network_id}")
    return found


def latest_network(db: Session, found: Network) -> dict[str, Any]:
    """A network as drawn: its latest revision's."""
    return unpack(_latest(db, found.id).network)


def add(
    db: Session,
    user: User,
    *,
    name: str,
    folder_id: int | None = None,
    description: str = "",
    network: dict[str, Any] | None = None,
) -> Network:
    """A new network, at version 1, in a folder (None: at the top), with what's drawn of it (nothing if None) as
    revision 1."""
    drawn = empty_network() if network is None else network
    data, size = _pack(drawn)
    if folder_id is not None:
        folders.folder(db, folder_id)
    now = utcnow()
    new = Network(
        name=name,
        folder_id=folder_id,
        description=description,
        version=1,
        revision=1,
        summary=summarize(drawn),
        creator=user,
        editor=user,
        created_at=now,
        updated_at=now,
    )
    db.add(new)
    db.flush()
    db.add(
        NetworkRevision(network_id=new.id, number=1, network=data, size=size, author=user, created_at=now, saved_at=now)
    )
    db.commit()
    return new


def change(
    db: Session,
    user: User,
    network_id: int,
    *,
    name: str | None = None,
    description: str | None = None,
    folder_id: int | None = None,
    move: bool = False,
    yorg_folder_id: int | None = None,
    set_yorg: bool = False,
) -> Network:
    """Rename or describe a network (None: as it is), put it in a folder (move; folder_id None: at the top), or set the
    Yorg folder its runs' results go to (set_yorg; yorg_folder_id None: none). What's drawn, and so its version, doesn't
    change.

    The Yorg folder is kept by its id, which the web app finds through Yorg's API: FullFlow doesn't read Yorg's tables,
    as no app reads another's, so a run checks the folder's still there when it writes to it."""
    found = network(db, network_id)
    check_not_deleted(found)
    target = folders.folder(db, folder_id) if move and folder_id is not None else None
    wanted: dict[str, Any] = {"name": name, "description": description}
    changing = {key: value for key, value in wanted.items() if value is not None and value != getattr(found, key)}
    if move and folder_id != found.folder_id:
        changing["folder"] = target  # the folder itself, so what's loaded of it is too
    if set_yorg and yorg_folder_id != found.yorg_folder_id:
        changing["yorg_folder_id"] = yorg_folder_id
    if changing:  # only a change moves it up the list
        for key, value in changing.items():
            setattr(found, key, value)
        found.updated_at = utcnow()
        found.editor = user
        db.commit()
    return found


def save(
    db: Session, user: User, network_id: int, drawn: dict[str, Any], version: int, *, fresh: bool = False
) -> Network:
    """Save a network as drawn, changed from `version`: taken only if the network is still at it, as the next version.

    The latest revision takes the save if it's the same person's, begun less than AMEND_WITHIN before, not named, not
    restored, and the save isn't `fresh`; otherwise the save begins the next revision. So one person's work never
    writes over another's in the history, and a named or restored revision stays as it is. If someone else is editing
    it, the save is refused (`locked`); a save by whoever is says they're still at it.
    """
    data, size = _pack(drawn)
    _next_version(db, user, network_id, version)
    found = network(db, network_id)
    now = utcnow()
    _check_editing(db, user, found, now, "your change isn't saved: duplicate it to keep yours, or load theirs")
    if found.locked_by == user.id:  # you're still at it (and, if it had lapsed, hold it again)
        _hold_for(found, user, now)
    latest = _latest(db, network_id)
    if (
        not fresh
        and latest.author_id == user.id
        and not latest.note
        and latest.restored_from is None
        and now - latest.created_at < AMEND_WITHIN
    ):
        latest.network, latest.size, latest.saved_at = data, size, now
    else:
        found.revision = latest.number + 1
        db.add(
            NetworkRevision(
                network_id=found.id,
                number=found.revision,
                network=data,
                size=size,
                author=user,
                created_at=now,
                saved_at=now,
            )
        )
    found.summary = summarize(drawn)
    found.updated_at = now
    found.editor = user
    db.commit()
    return found


def _next_version(db: Session, user: User, network_id: int, version: int) -> None:
    """Move a network on from `version` to the next, if it's still at it, or say why it isn't (and change nothing).

    The UPDATE is the transaction's first statement, so it takes SQLite's write lock (Postgres' lock on the row), and
    what's read after it is the latest: saves of a network go one at a time, and only one from each version is taken.
    """
    moved = db.execute(
        update(Network)
        .where(Network.id == network_id, Network.version == version, Network.deleted_at.is_(None))
        .values(version=Network.version + 1)
        .execution_options(synchronize_session=False)
    ).rowcount
    if moved:
        return
    try:
        found = network(db, network_id)
        check_not_deleted(found)
        latest = _latest(db, network_id)  # the save since: whose it was, and when
        if latest.restored_from is None:
            done = f"saved {found.name}"
        else:
            done = f"restored {found.name} to revision {latest.restored_from}"
        if latest.author_id == user.id:
            said = f"You {done} in another window after you opened it here"
        else:
            said = f"{latest.author.display_name if latest.author else 'Someone'} {done} after you opened it"
        raise Changed(
            said,
            version=found.version,
            updated_by=UserRef.of(latest.author).model_dump() if latest.author else None,
            updated_at=latest.saved_at.isoformat(),
        )
    finally:
        db.rollback()  # let the next writer in


def _latest(db: Session, network_id: int) -> NetworkRevision:
    return db.scalars(
        select(NetworkRevision)
        .where(NetworkRevision.network_id == network_id)
        .order_by(NetworkRevision.number.desc())
        .limit(1)
    ).one()


def duplicate(
    db: Session, user: User, network_id: int, *, name: str = "", folder_id: int | None, move: bool
) -> Network:
    """A copy of a network as it's drawn now, new at version 1, yours: named `name` (or its name, with " copy"), in
    `folder_id` if `move` (else in its folder). The copy keeps its parts' links to Piper's diagrams, which say what
    they came from, but not the Yorg folder its runs' results go to, so its runs never land among the original's."""
    found = network(db, network_id)
    check_not_deleted(found)
    drawn = latest_network(db, found)
    return add(
        db,
        user,
        name=name or f"{found.name} copy"[:200],
        folder_id=folder_id if move else found.folder_id,
        description=found.description,
        network=drawn,
    )


def move_all(db: Session, user: User, network_ids: Sequence[int], folder_id: int | None) -> list[Network]:
    """Put networks in a folder (None: at the top): all of them, or none if one isn't there or is deleted. What's drawn
    doesn't change; each that moves is changed, by you."""
    target = folders.folder(db, folder_id) if folder_id is not None else None
    moving = [network(db, network_id) for network_id in dict.fromkeys(network_ids)]
    for found in moving:
        check_not_deleted(found)
    now = utcnow()
    for found in moving:
        if found.folder_id != folder_id:
            found.folder, found.updated_at, found.editor = target, now, user
    db.commit()
    return moving


def remove_all(db: Session, user: User, network_ids: Sequence[int]) -> list[Network]:
    """Delete networks: each is hidden, with its history kept, until whoever made it, or an admin, restores it. All of
    them, or none if any isn't yours to delete."""
    removing = [network(db, network_id) for network_id in dict.fromkeys(network_ids)]
    for found in removing:
        _check_can_delete(user, found)
    now = utcnow()
    for found in removing:
        if found.deleted_at is None:
            found.deleted_at = now
            found.deleter = user
    db.commit()
    return removing


def restore_all(db: Session, user: User, network_ids: Sequence[int]) -> list[Network]:
    """Bring deleted networks back, each in its folder: all of them, or none if any isn't yours to restore."""
    restoring = [network(db, network_id) for network_id in dict.fromkeys(network_ids)]
    for found in restoring:
        _check_can_delete(user, found)
    for found in restoring:
        found.deleted_at = None
        found.deleter = None
    db.commit()
    return restoring


# --- revisions ----------------------------------------------------------------------------------------------------


def revisions(db: Session, network_id: int) -> Sequence[NetworkRevision]:
    """A network's history, the latest first (what's drawn in each is loaded only if it's asked for)."""
    network(db, network_id)
    return db.scalars(
        select(NetworkRevision).where(NetworkRevision.network_id == network_id).order_by(NetworkRevision.number.desc())
    ).all()


def revision(db: Session, network_id: int, number: int) -> NetworkRevision:
    found = network(db, network_id)
    kept = db.scalar(
        select(NetworkRevision).where(NetworkRevision.network_id == network_id, NetworkRevision.number == number)
    )
    if kept is None:
        raise NotFound(f"{found.name} has no revision {number}")
    return kept


def name_revision(db: Session, network_id: int, number: int, note: str) -> NetworkRevision:
    """Name a revision ("Before the new MOV"), which keeps it as it is: the next save begins another. "" takes the name
    off."""
    # Wait for a save of the network that's under way, and hold the next one until this is done, so a save doesn't
    # change a revision once it's named. Postgres needs this; SQLite has one writer at a time anyway.
    db.execute(select(Network.id).where(Network.id == network_id).with_for_update())
    check_not_deleted(network(db, network_id))
    named = revision(db, network_id, number)
    named.note = note
    db.commit()
    return named


def restore_revision(db: Session, user: User, network_id: int, number: int, version: int) -> Network:
    """Make a revision the network again: the next version, taken only if the network is still at `version` (as a save
    is), and a new revision that says where it came from. The revisions after it stay in the history."""
    _next_version(db, user, network_id, version)
    try:
        source = revision(db, network_id, number)
    except NotFound:
        db.rollback()  # the network stays at its version
        raise
    found = network(db, network_id)
    now = utcnow()
    _check_editing(db, user, found, now, "restore a revision once they're done")
    latest = _latest(db, network_id)
    found.revision = latest.number + 1
    db.add(
        NetworkRevision(
            network_id=found.id,
            number=found.revision,
            network=source.network,
            size=source.size,
            restored_from=source.number,
            author=user,
            created_at=now,
            saved_at=now,
        )
    )
    found.summary = summarize(unpack(source.network))
    found.updated_at = now
    found.editor = user
    db.commit()
    return found


# --- editing ------------------------------------------------------------------------------------------------------


def editing(found: Network, now: datetime | None = None) -> User | None:
    """Who's editing a network, if anyone still is: not once it's deleted, or once their editor hasn't said they're at
    it in LOCK_LAPSES."""
    if found.locked_by is None or found.lock_seen_at is None or found.deleted_at is not None:
        return None
    if (now or utcnow()) - found.lock_seen_at >= LOCK_LAPSES:
        return None
    return found.locker


def take_lock(db: Session, user: User, network_id: int, *, force: bool = False) -> Network:
    """Start editing a network, or say you're still at it: only you change it until you're done (release_lock), or
    until LOCK_LAPSES without a word. If someone else is editing it, 409 `locked`; an admin can take it over (force),
    and whoever had it is told when they next save."""
    if force and not user.is_admin:
        raise Forbidden("Only an admin can take over editing from someone else", code="admin_only")
    found = _held(db, network_id)
    now = utcnow()
    try:
        check_not_deleted(found)
    except Conflict:
        db.rollback()  # let the next writer in
        raise
    if not force:
        _check_editing(db, user, found, now, "you can look at it, and edit it once they're done")
    _hold_for(found, user, now)
    db.commit()
    return found


def release_lock(db: Session, user: User, network_id: int) -> Network:
    """Done editing a network: anyone can edit it now. If it isn't yours (someone took it over), it stays as it is."""
    found = _held(db, network_id)
    if found.locked_by == user.id:
        found.locker = found.locked_at = found.lock_seen_at = None
    db.commit()
    return found


def _held(db: Session, network_id: int) -> Network:
    """A network as it is now, held until the transaction ends. The UPDATE is the transaction's first statement, so it
    takes SQLite's write lock (Postgres' lock on the row), and what's read after it is the latest: who's editing it
    changes one at a time."""
    db.execute(
        update(Network)
        .where(Network.id == network_id)
        .values(locked_by=Network.locked_by)
        .execution_options(synchronize_session=False)
    )
    try:
        return network(db, network_id)
    except NotFound:
        db.rollback()
        raise


def _check_editing(db: Session, user: User, found: Network, now: datetime, then: str) -> None:
    """Refuse, and change nothing, if someone else is editing the network: who is, then what to do."""
    holder = editing(found, now)
    if holder is None or holder.id == user.id:
        return
    said = f"{holder.display_name} is editing {found.name}: {then}"
    who = EditingOut(by=UserRef.of(holder), since=found.locked_at or now).model_dump(mode="json")  # as it's sent
    db.rollback()  # it stays as it was
    raise Locked(said, editing=who)


def _hold_for(found: Network, user: User, now: datetime) -> None:
    """Hold a network for you (whoever else was editing it checked first): since now, unless you're editing it
    already."""
    holder = editing(found, now)
    if holder is None or holder.id != user.id:
        found.locker, found.locked_at = user, now  # the person, so what's loaded of them is too
    found.lock_seen_at = now
