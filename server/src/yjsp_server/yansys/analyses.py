"""Yansys's rules: making analyses, saving them, their history, what their load cases came to, and deleting them.

Who sees one, and who changes it, is access.py's to say. Its history keeps each version, and saves say which version
they changed, so no one's goes over anyone else's. Only whoever made one, or an admin, deletes it, which hides it, with
everything kept, until it's restored.
"""

import json
import zlib
from collections.abc import Sequence
from datetime import timedelta
from typing import Any

from sqlalchemy import delete, select, update
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from ..db import utcnow
from ..errors import ApiError, Conflict, NotFound, TooLarge
from ..models import User, UserStatus
from .access import Access, part_of
from .models import Analysis, AnalysisEditor, AnalysisRevision, CaseResult
from .schemas import MODEL_FORMAT, InvalidModel, ModelShape, ResultIn, check_model

MAX_MODEL_BYTES = 4 * 1024 * 1024  # of JSON: a big analysis, its sheets included, is a few hundred KB
MAX_DEPTH = 50  # objects and lists in each other
# How long a revision takes its author's saves: an afternoon's work is a few revisions, not thousands.
AMEND_WITHIN = timedelta(minutes=30)


class NotAMember(ApiError):
    """Someone added to an analysis who isn't an active member of the site."""

    code = "not_a_member"


def empty_model() -> dict[str, Any]:
    return {
        "format": MODEL_FORMAT,
        "part": None,
        "supports": [],
        "loads": [],
        "cases": [],
        "requirements": [],
        "sheets": [],
    }


def _check_not_deleted(found: Analysis) -> None:
    if found.deleted_at is not None:
        raise Conflict(f"{found.name} is deleted: restore it first", code="deleted")


# --- what's kept --------------------------------------------------------------------------------------------------


def _pack(model: dict[str, Any]) -> tuple[bytes, int, dict[str, Any]]:
    """A model as it's kept: its JSON, compressed; the JSON's size; and its summary, for the list. Checked first, so
    what's kept can always be sent back as it came."""
    checked = check_model(model)
    if not _nested_within(model, MAX_DEPTH):
        raise InvalidModel(f"The model has objects and lists in each other more than {MAX_DEPTH} deep")
    try:
        text = json.dumps(model, separators=(",", ":"), ensure_ascii=False, allow_nan=False).encode()
    except UnicodeEncodeError:  # half of a character that takes two (a lone surrogate)
        raise InvalidModel("The model has text that isn't valid Unicode") from None
    except ValueError:  # NaN or infinity, which JSON doesn't have
        raise InvalidModel("The model has a number that isn't finite") from None
    if len(text) > MAX_MODEL_BYTES:
        raise TooLarge(f"An analysis can be up to {MAX_MODEL_BYTES >> 20} MB")
    return zlib.compress(text), len(text), _summarize(checked)


def _nested_within(value: dict[str, Any], most: int) -> bool:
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
    return json.loads(zlib.decompress(data))


def _summarize(checked: ModelShape) -> dict[str, Any]:
    return {
        "part": checked.part.model_dump() if checked.part else None,
        "cases": len(checked.cases),
        "requirements": len(checked.requirements),
    }


# --- analyses -----------------------------------------------------------------------------------------------------


def analyses(access: Access, *, deleted: bool = False) -> Sequence[Analysis]:
    """Those they can see, the most recently changed first. deleted=True: the deleted ones instead."""
    gone = Analysis.deleted_at.is_not(None) if deleted else Analysis.deleted_at.is_(None)
    found = access.db.scalars(
        select(Analysis).where(gone).order_by(Analysis.updated_at.desc(), Analysis.id.desc())
    ).all()
    access.learn(part["file"] for one in found if (part := part_of(one.summary)))
    return [one for one in found if access.sees(one)]


def _latest(db: Session, analysis_id: int) -> AnalysisRevision:
    return db.scalars(
        select(AnalysisRevision)
        .where(AnalysisRevision.analysis_id == analysis_id)
        .order_by(AnalysisRevision.number.desc())
        .limit(1)
    ).one()


def model_of(db: Session, found: Analysis) -> dict[str, Any]:
    return unpack(_latest(db, found.id).model)


def add(access: Access, *, name: str, description: str = "", model: dict[str, Any] | None = None) -> Analysis:
    """A new analysis, at version 1, with its model (an empty one if None) as revision 1."""
    db, user = access.db, access.user
    data, size, summary = _pack(empty_model() if model is None else model)
    access.check_part(part_of(summary))
    now = utcnow()
    new = Analysis(
        name=name,
        description=description,
        version=1,
        revision=1,
        summary=summary,
        creator=user,
        editor=user,
        created_at=now,
        updated_at=now,
    )
    db.add(new)
    db.flush()
    db.add(
        AnalysisRevision(analysis_id=new.id, number=1, model=data, size=size, author=user, created_at=now, saved_at=now)
    )
    db.commit()
    return new


def change(access: Access, analysis_id: int, *, name: str | None, description: str | None) -> Analysis:
    """Rename or describe an analysis (None: as it is). Its model, and so its version, doesn't change."""
    found = access.to_edit(analysis_id)
    _check_not_deleted(found)
    wanted = {"name": name, "description": description}
    changing = {key: value for key, value in wanted.items() if value is not None and value != getattr(found, key)}
    if changing:  # only a change moves it up the list
        for key, value in changing.items():
            setattr(found, key, value)
        found.updated_at = utcnow()
        found.editor = access.user
        access.db.commit()
    return found


def save(access: Access, analysis_id: int, model: dict[str, Any], version: int) -> Analysis:
    """Save a model changed from `version`: taken only if the analysis is still at it, as the next version.

    The latest revision takes the save if it's the same person's, begun less than AMEND_WITHIN before, and neither named
    nor restored; otherwise the save begins the next one. So one person's work never writes over another's in the
    history, and a named or restored revision stays as it is."""
    db, user = access.db, access.user
    data, size, summary = _pack(model)
    access.to_edit(analysis_id)
    access.check_part(part_of(summary))
    _next_version(access, analysis_id, version)
    found = access.analysis(analysis_id)
    now = utcnow()
    latest = _latest(db, analysis_id)
    if (
        latest.author_id == user.id
        and not latest.note
        and latest.restored_from is None
        and now - latest.created_at < AMEND_WITHIN
    ):
        latest.model, latest.size, latest.saved_at = data, size, now
    else:
        found.revision = latest.number + 1
        db.add(
            AnalysisRevision(
                analysis_id=found.id,
                number=found.revision,
                model=data,
                size=size,
                author=user,
                created_at=now,
                saved_at=now,
            )
        )
    found.summary = summary
    found.updated_at = now
    found.editor = user
    db.commit()
    return found


def _next_version(access: Access, analysis_id: int, version: int) -> None:
    """Move an analysis on from `version` to the next, if it's still at it, or say why it isn't (and change nothing).

    The UPDATE is the transaction's first write, so it takes SQLite's write lock (Postgres' lock on the row), and
    what's read after it is the latest: saves go one at a time, and only one from each version is taken."""
    db, user = access.db, access.user
    moved = db.execute(
        update(Analysis)
        .where(Analysis.id == analysis_id, Analysis.version == version, Analysis.deleted_at.is_(None))
        .values(version=Analysis.version + 1)
        .execution_options(synchronize_session=False)
    ).rowcount
    if moved:
        return
    try:
        found = access.analysis(analysis_id)
        _check_not_deleted(found)
        latest = _latest(db, analysis_id)
        if latest.author_id == user.id:
            said = f"You saved {found.name} in another window after you opened it here"
        else:
            said = (
                f"{latest.author.display_name if latest.author else 'Someone'} saved {found.name} after you opened it"
            )
        raise Conflict(f"{said}: copy yours to a new analysis, or load theirs", code="changed", version=found.version)
    finally:
        db.rollback()  # let the next writer in


def duplicate(access: Access, analysis_id: int, name: str | None = None) -> Analysis:
    """A copy of an analysis as it is now, yours, without what its load cases came to or the people added to it."""
    found = access.analysis(analysis_id)
    return add(
        access,
        name=name or f"{found.name} copy"[:200],
        description=found.description,
        model=model_of(access.db, found),
    )


def remove(access: Access, analysis_id: int) -> Analysis:
    found = access.to_delete(analysis_id)
    if found.deleted_at is None:
        found.deleted_at = utcnow()
        found.deleted_by = access.user.id
        access.db.commit()
    return found


def restore(access: Access, analysis_id: int) -> Analysis:
    found = access.to_delete(analysis_id)
    found.deleted_at = None
    found.deleted_by = None
    access.db.commit()
    return found


# --- who else changes one -----------------------------------------------------------------------------------------


def add_editor(access: Access, analysis_id: int, user_id: int) -> Analysis:
    """Let someone change an analysis, as whoever made it does. They have to be able to see its part in Vault already:
    being added doesn't show them a folder they can't open."""
    db = access.db
    found = access.to_share(analysis_id)
    _check_not_deleted(found)
    user = db.get(User, user_id)
    if user is None or user.status != UserStatus.ACTIVE:
        raise NotAMember(f"There's no active member #{user_id}: only people who've joined the site can be added")
    if not access.others_see_part(user, found):
        raise Conflict(
            f"{user.display_name} can't see {found.name}'s part in Vault: a lead of its folder can give them access "
            "first",
            code="cant_see_part",
        )
    if user.id == found.created_by or any(editor.user_id == user.id for editor in found.editors):
        return found
    db.add(AnalysisEditor(analysis_id=found.id, user_id=user.id, added_by=access.user.id))
    try:
        db.commit()
    except IntegrityError:  # someone else just added them
        db.rollback()
    return access.analysis(analysis_id)


def remove_editor(access: Access, analysis_id: int, user_id: int) -> Analysis:
    """Take someone off an analysis: whoever may add people, or they themselves."""
    found = access.analysis(analysis_id) if user_id == access.user.id else access.to_share(analysis_id)
    _check_not_deleted(found)
    access.db.execute(
        delete(AnalysisEditor).where(AnalysisEditor.analysis_id == found.id, AnalysisEditor.user_id == user_id)
    )
    access.db.commit()
    return access.analysis(analysis_id)


# --- revisions ----------------------------------------------------------------------------------------------------


def revisions(access: Access, analysis_id: int) -> Sequence[AnalysisRevision]:
    access.analysis(analysis_id)
    return access.db.scalars(
        select(AnalysisRevision)
        .where(AnalysisRevision.analysis_id == analysis_id)
        .order_by(AnalysisRevision.number.desc())
    ).all()


def revision(access: Access, analysis_id: int, number: int) -> AnalysisRevision:
    """One of an analysis's revisions. It may be of another part than the analysis is now, which takes seeing that one
    too."""
    found = access.analysis(analysis_id)
    kept = access.db.scalar(
        select(AnalysisRevision).where(AnalysisRevision.analysis_id == analysis_id, AnalysisRevision.number == number)
    )
    if kept is None or not access.sees_part(unpack(kept.model).get("part")):
        raise NotFound(f"{found.name} has no revision {number}")
    return kept


def name_revision(access: Access, analysis_id: int, number: int, note: str) -> AnalysisRevision:
    """Name a revision ("As reviewed"), which keeps it as it is: the next save begins another. "" takes the name off."""
    db = access.db
    access.to_edit(analysis_id)
    # Postgres: hold saves until this is done, so none changes a revision once it's named (SQLite has one writer).
    db.execute(select(Analysis.id).where(Analysis.id == analysis_id).with_for_update())
    _check_not_deleted(access.analysis(analysis_id))
    named = revision(access, analysis_id, number)
    named.note = note
    db.commit()
    return named


def restore_revision(access: Access, analysis_id: int, number: int, version: int) -> Analysis:
    """Make a revision the analysis again: a new revision that says where it came from. Those after it stay."""
    db, user = access.db, access.user
    access.to_edit(analysis_id)
    _next_version(access, analysis_id, version)
    try:
        source = revision(access, analysis_id, number)
    except NotFound:
        db.rollback()  # the analysis stays at its version
        raise
    found = access.analysis(analysis_id)
    now = utcnow()
    found.revision = _latest(db, analysis_id).number + 1
    db.add(
        AnalysisRevision(
            analysis_id=found.id,
            number=found.revision,
            model=source.model,
            size=source.size,
            restored_from=source.number,
            author=user,
            created_at=now,
            saved_at=now,
        )
    )
    found.summary = _summarize(check_model(unpack(source.model)))
    found.updated_at = now
    found.editor = user
    db.commit()
    return found


# --- results ------------------------------------------------------------------------------------------------------


def results(db: Session, analysis_id: int) -> Sequence[CaseResult]:
    return db.scalars(select(CaseResult).where(CaseResult.analysis_id == analysis_id).order_by(CaseResult.id)).all()


def keep_result(access: Access, analysis_id: int, case_id: str, sent: ResultIn) -> CaseResult:
    """What a load case came to, over what it came to before. The analysis itself doesn't change, so neither does its
    version: whoever has it open can still save."""
    db = access.db
    access.to_edit(analysis_id)
    # First, so two solves of a case at once go one after the other (Postgres; SQLite has one writer).
    db.execute(select(Analysis.id).where(Analysis.id == analysis_id).with_for_update())
    found = access.analysis(analysis_id)
    _check_not_deleted(found)
    if all(case["id"] != case_id for case in model_of(db, found)["cases"]):
        raise NotFound(f"{found.name} has no load case {case_id}: save it first")
    kept = db.scalar(select(CaseResult).where(CaseResult.analysis_id == analysis_id, CaseResult.case_id == case_id))
    if kept is None:
        kept = CaseResult(analysis_id=analysis_id, case_id=case_id)
        db.add(kept)
    kept.inputs = sent.inputs
    kept.values = sent.values
    kept.mesh = sent.mesh
    kept.solver = sent.solver
    kept.elapsed = sent.elapsed
    kept.solved_at = utcnow()
    kept.solver_user = access.user
    db.commit()
    return kept
