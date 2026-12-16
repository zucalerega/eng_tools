"""FullFlow's folders: where networks are kept (the vehicle's, a test stand's), each in another folder or at the top,
as Piper's diagrams are.

A network is the team's, and anyone who may use FullFlow moves one, so they make, rename, and move a folder too, and
delete one once it's empty: nothing is lost by it (the deleted networks that were in it go to the folder it was in, to
be restored there). Two folders in one can't have names that differ only in case, and a folder can't go inside itself.
"""

from collections.abc import Sequence

from sqlalchemy import select
from sqlalchemy.orm import Session

from ..errors import Conflict, NotFound
from ..models import User
from .models import Network, NetworkFolder


def folders(db: Session) -> Sequence[NetworkFolder]:
    """Every folder, by name."""
    return db.scalars(select(NetworkFolder).order_by(NetworkFolder.name_key, NetworkFolder.id)).all()


def folder(db: Session, folder_id: int) -> NetworkFolder:
    found = db.get(NetworkFolder, folder_id, populate_existing=True)
    if found is None:
        raise NotFound(f"There's no folder {folder_id}: it may have been deleted")
    return found


def _check_name(db: Session, name: str, parent_id: int | None, folder_id: int | None = None) -> None:
    """Refuse a name that a folder in the same one (or at the top) has, whatever its case."""
    taken = db.scalar(
        select(NetworkFolder).where(
            NetworkFolder.parent_id.is_(None) if parent_id is None else NetworkFolder.parent_id == parent_id,
            NetworkFolder.name_key == name.lower(),
        )
    )
    if taken is not None and taken.id != folder_id:
        raise Conflict(f"There's already a folder called {taken.name} there", code="name_taken")


def add_folder(db: Session, user: User, *, name: str, parent_id: int | None) -> NetworkFolder:
    if parent_id is not None:
        folder(db, parent_id)
    _check_name(db, name, parent_id)
    new = NetworkFolder(name=name, name_key=name.lower(), parent_id=parent_id, creator=user)
    db.add(new)
    db.commit()
    return new


def change_folder(
    db: Session, user: User, folder_id: int, *, name: str | None = None, parent_id: int | None = None, move: bool
) -> NetworkFolder:
    """Rename a folder, or (move) put it in another folder, or at the top (parent_id None)."""
    found = folder(db, folder_id)
    parent = parent_id if move else found.parent_id
    above = parent
    while above is not None:  # up from where it's going: it mustn't be on the way
        if above == found.id:
            raise Conflict(f"{found.name} can't go inside itself", code="cycle")
        above = folder(db, above).parent_id
    new_name = name if name is not None else found.name
    _check_name(db, new_name, parent, found.id)
    found.name, found.name_key, found.parent_id = new_name, new_name.lower(), parent
    db.commit()
    return found


def remove_folder(db: Session, user: User, folder_id: int) -> None:
    """Delete an empty folder: no folders in it, and no networks but deleted ones, which go to the folder it was in."""
    found = folder(db, folder_id)
    inside = db.scalar(select(NetworkFolder.id).where(NetworkFolder.parent_id == found.id).limit(1)) is not None
    inside = (
        inside
        or db.scalar(select(Network.id).where(Network.folder_id == found.id, Network.deleted_at.is_(None)).limit(1))
        is not None
    )
    if inside:
        raise Conflict(f"{found.name} isn't empty: move what's in it out first", code="not_empty")
    for gone in db.scalars(select(Network).where(Network.folder_id == found.id)):
        gone.folder = found.parent
    db.delete(found)
    db.commit()
