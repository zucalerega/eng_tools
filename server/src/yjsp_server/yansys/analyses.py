"""Yansys's rules: making analyses, saving them, their history, what their load cases came to, and deleting them.

An analysis is the team's: anyone who may use Yansys (may_use) sees and changes every one, and its history keeps each
version. Saves say which version they changed, so no one's goes over anyone else's. Only whoever made one, or an
admin, deletes it, which hides it, with everything kept, until it's restored.
"""

import json
import zlib
from collections.abc import Sequence
from datetime import timedelta
from typing import Any

from sqlalchemy import select, update
from sqlalchemy.orm import Session

from ..db import utcnow
from ..errors import Conflict, Forbidden, NotFound, TooLarge
from ..models import User
from .models import Analysis, AnalysisRevision, CaseResult
from .schemas import MODEL_FORMAT, InvalidModel, ModelShape, ResultIn, check_model

MAX_MODEL_BYTES = 4 * 1024 * 1024  # of JSON: a big analysis, its sheets included, is a few hundred KB
MAX_DEPTH = 50  # objects and lists in each other
# How long a revision takes its author's saves: an afternoon's work is a few revisions, not thousands.
AMEND_WITHIN = timedelta(minutes=30)


def may_use(user: User) -> bool:
    """Who may use Yansys: admins, while it's being built. Making it everyone's is this and the web app's own check
    (web/src/yansys/access.ts)."""
    return user.is_admin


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


def can_delete(user: User, found: Analysis) -> bool:
    return user.is_admin or user.id == found.created_by


def _check_can_delete(user: User, found: Analysis) -> None:
    if not can_delete(user, found):
        raise Forbidden(f"Only whoever made {found.name}, or an admin, can delete or restore it", code="not_yours")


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


def analyses(db: Session, *, deleted: bool = False) -> Sequence[Analysis]:
    """The most recently changed first. deleted=True: the deleted ones instead."""
    gone = Analysis.deleted_at.is_not(None) if deleted else Analysis.deleted_at.is_(None)
    return db.scalars(select(Analysis).where(gone).order_by(Analysis.updated_at.desc(), Analysis.id.desc())).all()


def analysis(db: Session, analysis_id: int) -> Analysis:
    found = db.get(Analysis, analysis_id, populate_existing=True)
    if found is None:
        raise NotFound(f"There's no analysis {analysis_id}")
    return found


def _latest(db: Session, analysis_id: int) -> AnalysisRevision:
    return db.scalars(
        select(AnalysisRevision)
        .where(AnalysisRevision.analysis_id == analysis_id)
        .order_by(AnalysisRevision.number.desc())
        .limit(1)
    ).one()


def model_of(db: Session, found: Analysis) -> dict[str, Any]:
    return unpack(_latest(db, found.id).model)


def add(db: Session, user: User, *, name: str, description: str = "", model: dict[str, Any] | None = None) -> Analysis:
    """A new analysis, at version 1, with its model (an empty one if None) as revision 1."""
    data, size, summary = _pack(empty_model() if model is None else model)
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


def change(db: Session, user: User, analysis_id: int, *, name: str | None, description: str | None) -> Analysis:
    """Rename or describe an analysis (None: as it is). Its model, and so its version, doesn't change."""
    found = analysis(db, analysis_id)
    _check_not_deleted(found)
    wanted = {"name": name, "description": description}
    changing = {key: value for key, value in wanted.items() if value is not None and value != getattr(found, key)}
    if changing:  # only a change moves it up the list
        for key, value in changing.items():
            setattr(found, key, value)
        found.updated_at = utcnow()
        found.editor = user
        db.commit()
    return found


def save(db: Session, user: User, analysis_id: int, model: dict[str, Any], version: int) -> Analysis:
    """Save a model changed from `version`: taken only if the analysis is still at it, as the next version.

    The latest revision takes the save if it's the same person's, begun less than AMEND_WITHIN before, and neither named
    nor restored; otherwise the save begins the next one. So one person's work never writes over another's in the
    history, and a named or restored revision stays as it is."""
    data, size, summary = _pack(model)
    _next_version(db, user, analysis_id, version)
    found = analysis(db, analysis_id)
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


def _next_version(db: Session, user: User, analysis_id: int, version: int) -> None:
    """Move an analysis on from `version` to the next, if it's still at it, or say why it isn't (and change nothing).

    The UPDATE is the transaction's first statement, so it takes SQLite's write lock (Postgres' lock on the row), and
    what's read after it is the latest: saves go one at a time, and only one from each version is taken."""
    moved = db.execute(
        update(Analysis)
        .where(Analysis.id == analysis_id, Analysis.version == version, Analysis.deleted_at.is_(None))
        .values(version=Analysis.version + 1)
        .execution_options(synchronize_session=False)
    ).rowcount
    if moved:
        return
    try:
        found = analysis(db, analysis_id)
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


def duplicate(db: Session, user: User, analysis_id: int, name: str | None = None) -> Analysis:
    """A copy of an analysis as it is now, yours, without what its load cases came to."""
    found = analysis(db, analysis_id)
    return add(
        db,
        user,
        name=name or f"{found.name} copy"[:200],
        description=found.description,
        model=model_of(db, found),
    )


def remove(db: Session, user: User, analysis_id: int) -> Analysis:
    found = analysis(db, analysis_id)
    _check_can_delete(user, found)
    if found.deleted_at is None:
        found.deleted_at = utcnow()
        found.deleted_by = user.id
        db.commit()
    return found


def restore(db: Session, user: User, analysis_id: int) -> Analysis:
    found = analysis(db, analysis_id)
    _check_can_delete(user, found)
    found.deleted_at = None
    found.deleted_by = None
    db.commit()
    return found


# --- revisions ----------------------------------------------------------------------------------------------------


def revisions(db: Session, analysis_id: int) -> Sequence[AnalysisRevision]:
    analysis(db, analysis_id)
    return db.scalars(
        select(AnalysisRevision)
        .where(AnalysisRevision.analysis_id == analysis_id)
        .order_by(AnalysisRevision.number.desc())
    ).all()


def revision(db: Session, analysis_id: int, number: int) -> AnalysisRevision:
    found = analysis(db, analysis_id)
    kept = db.scalar(
        select(AnalysisRevision).where(AnalysisRevision.analysis_id == analysis_id, AnalysisRevision.number == number)
    )
    if kept is None:
        raise NotFound(f"{found.name} has no revision {number}")
    return kept


def name_revision(db: Session, analysis_id: int, number: int, note: str) -> AnalysisRevision:
    """Name a revision ("As reviewed"), which keeps it as it is: the next save begins another. "" takes the name off."""
    # Postgres: hold saves until this is done, so none changes a revision once it's named (SQLite has one writer).
    db.execute(select(Analysis.id).where(Analysis.id == analysis_id).with_for_update())
    _check_not_deleted(analysis(db, analysis_id))
    named = revision(db, analysis_id, number)
    named.note = note
    db.commit()
    return named


def restore_revision(db: Session, user: User, analysis_id: int, number: int, version: int) -> Analysis:
    """Make a revision the analysis again: a new revision that says where it came from. Those after it stay."""
    _next_version(db, user, analysis_id, version)
    try:
        source = revision(db, analysis_id, number)
    except NotFound:
        db.rollback()  # the analysis stays at its version
        raise
    found = analysis(db, analysis_id)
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


def keep_result(db: Session, user: User, analysis_id: int, case_id: str, sent: ResultIn) -> CaseResult:
    """What a load case came to, over what it came to before. The analysis itself doesn't change, so neither does its
    version: whoever has it open can still save."""
    # First, so two solves of a case at once go one after the other (Postgres; SQLite has one writer).
    db.execute(select(Analysis.id).where(Analysis.id == analysis_id).with_for_update())
    found = analysis(db, analysis_id)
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
    kept.solver_user = user
    db.commit()
    return kept
