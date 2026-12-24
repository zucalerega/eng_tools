"""A network's run history: each run, as the web app records it once it's done (and, for a transient run, once it has
written its results to Yorg as a test, through Yorg's API). FullFlow reads none of Yorg's tables: a run names its test
by its id and name, as the web app had them.

"Run in new Yorg file" (steady: "New file") records a new run; "Overwrite last run file" runs again over the latest
run of its mode, which keeps its number and is counted as run again."""

from collections.abc import Sequence

from sqlalchemy import func, select
from sqlalchemy.orm import Session

from ..db import utcnow
from ..errors import ApiError, NotFound
from ..models import User
from . import networks
from .models import NetworkRun
from .schemas import RunRecordIn

MOST_SHOWN = 500  # a history's runs, newest first


class NoLastRun(ApiError):
    status = 409
    code = "no_last_run"


def history(db: Session, network_id: int) -> Sequence[NetworkRun]:
    """A network's runs, newest first."""
    networks.network(db, network_id)
    return db.scalars(
        select(NetworkRun)
        .where(NetworkRun.network_id == network_id)
        .order_by(NetworkRun.ran_at.desc(), NetworkRun.number.desc())
        .limit(MOST_SHOWN)
    ).all()


def last_of(db: Session, network_id: int, mode: str) -> NetworkRun | None:
    """A network's latest run of a mode (the one "Overwrite last run file" runs over), by when it ran."""
    return db.scalars(
        select(NetworkRun)
        .where(NetworkRun.network_id == network_id, NetworkRun.mode == mode)
        .order_by(NetworkRun.ran_at.desc(), NetworkRun.number.desc())
        .limit(1)
    ).first()


def record(db: Session, user: User, network_id: int, body: RunRecordIn) -> NetworkRun:
    """A run, done, in the network's history: a new one, or (overwrite) over its latest run of the same mode."""
    found = networks.network(db, network_id)
    networks.check_not_deleted(found)
    steady = body.mode == "steady"
    if body.overwrite:
        run = last_of(db, network_id, body.mode)
        if run is None:
            raise NoLastRun(f"This network has no {body.mode} run to overwrite yet: run it in a new file")
        run.overwrites += 1
    else:
        number = db.scalar(select(func.max(NetworkRun.number)).where(NetworkRun.network_id == network_id)) or 0
        run = NetworkRun(network_id=network_id, number=number + 1, created_at=utcnow())
        db.add(run)
    run.mode = body.mode
    run.length = body.length
    run.dt = body.dt
    run.rtol = body.rtol
    run.revision = body.revision
    run.yorg_dataset_id = None if steady else body.yorg_dataset_id
    run.yorg_name = "" if steady else body.yorg_name
    run.values = dict(body.values) if steady else {}
    run.notes = list(body.notes)
    run.steps = body.steps
    run.elapsed = body.elapsed
    run.method = body.method
    run.test_name = body.test_name
    run.details = body.details.model_dump()
    if body.details.assumptions is None:  # kept by a web app from before runs said them
        del run.details["assumptions"]
    run.ran_at = utcnow()
    run.runner = user
    db.commit()
    return run


def remove(db: Session, network_id: int, number: int) -> None:
    """A run out of the history, for good (its Yorg test, if it has one, stays in Yorg)."""
    run = db.scalars(select(NetworkRun).where(NetworkRun.network_id == network_id, NetworkRun.number == number)).first()
    if run is None:
        raise NotFound(f"This network has no run {number}")
    db.delete(run)
    db.commit()
