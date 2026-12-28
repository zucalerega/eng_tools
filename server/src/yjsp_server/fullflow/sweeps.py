"""A network's sweeps: the network run again and again, on the site's runner (simulation/sweeps.py), with a setting or
two stepped through values, or each of many moved a little to see what it does (a sensitivity); and what each run came
to, kept with the network.

The web app says what's different at each point, as changes to the network it sends (ChangeIn): how a setting, a tank's
fill, or a segmentized node's lines are kept in a network is its to know. Each point is then checked and made a job as
a run's is, so a point runs as the network would with that typed in. One that can't run (a valve's CdA of 0) is a
point that says why.

A sweep is in the network's list from its start. Its results are the runner's until it's done, and are taken into the
database the next time anyone looks (settled): a sweep left going overnight is there in the morning, unless the server
restarted meanwhile.
"""

import copy
import json
import threading
import zlib
from collections.abc import Sequence
from typing import Annotated, Any, Literal

from pydantic import BaseModel, Field, StringConstraints
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from ..db import utcnow
from ..errors import ApiError, Conflict, NotFound
from ..models import User
from ..simulation.runs import FIT_LIMIT, Runs
from ..simulation.sweeps import TRACES_FILE, Points, difference, points_of, traces_of
from . import networks, runs
from .assumptions import assumptions_of, phase_warnings, warnings_of
from .models import NetworkSweep

KIND = "fullflow-sweep"
MOST_POINTS = 400
# A sweep's points times the network's parts: what its results take, to keep and to send.
MOST_RESULTS = 20_000
MOST_SETUP = 500_000  # bytes of JSON
MOST_SHOWN = 200  # sweeps in a network's list, the newest first
# Times of a run over time to keep of each output, and how many values there may be of all of them (4 bytes each).
SAMPLES, FEWEST_SAMPLES, MOST_SAMPLES = 200, 40, 4_000_000
_settling = threading.Lock()  # one look at a time takes a sweep's results


class ChangeIn(BaseModel):
    """One thing different about a network: a value in one of its parts or sequences (by its id), or in how it runs
    (run: its tolerance), at a path in its JSON; gone: it isn't there."""

    where: Literal["nodes", "edges", "sequences", "run"]
    id: str = Field(default="", max_length=64)
    path: list[Annotated[str, StringConstraints(max_length=64)] | int] = Field(min_length=1, max_length=8)
    value: Any = None
    gone: bool = False


class PointIn(BaseModel):
    changes: list[ChangeIn] = Field(default_factory=list, max_length=2000)


class NetworkSweepIn(runs.NetworkRunIn):
    """A sweep: the network as it is (its Properties say whether it's steady or over time), and each point's changes to
    it, in the order to run them. setup: what's swept, the web app's, kept with it to plot it by."""

    name: str = Field(min_length=1, max_length=200)
    kind: Literal["sweep", "sensitivity"]
    revision: int = Field(ge=1)
    setup: dict[str, Any] = Field(default_factory=dict)
    points: list[PointIn] = Field(min_length=1, max_length=MOST_POINTS)


def _part(network: dict[str, Any], change: ChangeIn) -> dict[str, Any]:
    if change.where == "run":
        if change.path != ["rtol"]:  # its length or its time step would make each point's times its own
            raise runs.Unrunnable("Of how a network runs, a sweep's point changes only its solver residual")
        return network.setdefault("run", {})
    for one in network.get(change.where, []):
        if one["id"] == change.id:
            return one
    raise runs.Unrunnable(f"The sweep changes {change.id}, which isn't in the network")


def with_changes(network: dict[str, Any], changes: Sequence[ChangeIn]) -> dict[str, Any]:
    """The network with a point's changes made: a copy of the parts they change, and the rest as it is."""
    made = dict(network)
    for where in {change.where for change in changes}:
        if where == "run":
            made["run"] = copy.deepcopy(network.get("run") or {})
        else:
            ids = {change.id for change in changes if change.where == where}
            made[where] = [copy.deepcopy(one) if one["id"] in ids else one for one in network.get(where, [])]
    for change in changes:
        at: Any = _part(made, change)
        *way, last = change.path
        try:
            for step in way:
                at = at.setdefault(step, {}) if isinstance(at, dict) else at[step]
            if change.gone:
                del at[last]
            else:
                at[last] = change.value
        except (KeyError, IndexError, TypeError, AttributeError):
            path = ".".join(str(step) for step in change.path)
            raise runs.Unrunnable(f"The sweep changes {path} of {change.id or 'the run'}, which isn't there") from None
    return made


def _job(
    body: runs.NetworkRunIn, team: dict[str, dict[str, Any]]
) -> tuple[dict[str, Any], dict[str, Any], list[str], dict[str, Any]]:
    """A network's job, as POST /runs makes it: with its series, its warnings, and what it takes for granted."""
    checked, inputs, settings, thermal = runs.model_of(body, team)
    compressible = runs.compressible_of(body, checked, settings, team)
    job = runs.job_of(body, checked, settings, thermal, compressible, runs.two_phase_of(body, checked, settings))
    lossless = job.get("lossless", [])
    warnings = [*phase_warnings(body, checked, settings, thermal), *warnings_of(lossless)]
    return job, inputs, warnings, assumptions_of(body, checked, settings, thermal, team, lossless)


def start(
    db: Session,
    user: User,
    network_id: int,
    body: NetworkSweepIn,
    team: dict[str, dict[str, Any]],
    model_runs: Runs,
    alone: tuple[str, ...],
) -> NetworkSweep:
    """Start a sweep, and put it in the network's list. The network as it is must run (422 says what keeps it from
    running, as POST /runs does); a point that can't is one that failed."""
    found = networks.network(db, network_id)
    networks.check_not_deleted(found)
    if len(json.dumps(body.setup)) > MOST_SETUP:
        raise runs.Unrunnable("The sweep's setup is too big to keep: sweep fewer settings")
    parts = len(body.network.get("nodes", [])) + len(body.network.get("edges", []))
    job, inputs, warnings, assumptions = _job(body, team)
    if parts * len(body.points) > MOST_RESULTS:
        raise runs.Unrunnable(
            f"{len(body.points)} runs of {parts} parts is more than a sweep keeps: "
            f"take at most {max(MOST_RESULTS // parts, 1)} points"
        )
    base = json.loads(json.dumps(job))
    points: list[dict[str, Any]] = []
    for point in body.points:
        try:
            network = with_changes(body.network, point.changes)
            its_job, _, its_warnings, _ = _job(body.model_copy(update={"network": network}), team)
        except ApiError as error:
            points.append({"refused": error.message})
            continue
        # What the network as it is wouldn't be warned of, but this point is: said of its run.
        said = [one for one in its_warnings if one not in warnings]
        points.append({"changes": difference(base, json.loads(json.dumps(its_job))), "said": said})
    steady = runs.settings_of(body.network).mode == "steady"
    outputs = parts * 10  # about what each part reports
    samples = 0 if steady else min(max(MOST_SAMPLES // (outputs * len(points)), FEWEST_SAMPLES), SAMPLES)
    job["sweep"] = {"points": points, "samples": samples}
    started = model_runs.start(user.id, job, inputs, kind=KIND, alone=alone)
    number = db.scalar(select(func.max(NetworkSweep.number)).where(NetworkSweep.network_id == network_id)) or 0
    kept = NetworkSweep(
        network_id=network_id,
        number=number + 1,
        name=body.name,
        kind=body.kind,
        mode="steady" if steady else "transient",
        length=job["end"] - job["start"],
        revision=body.revision,
        setup=body.setup,
        points=len(points),
        samples=samples,
        assumptions=assumptions,
        warnings=warnings,
        state="running",
        run_id=started.id,
        creator=user,
        created_at=utcnow(),
    )
    db.add(kept)
    try:
        db.commit()
    except Exception:
        model_runs.forget(started.id, user.id)  # it's in no list, so nobody could stop it
        raise
    return kept


def sweeps(db: Session, network_id: int, model_runs: Runs) -> list[NetworkSweep]:
    """A network's sweeps, the newest first."""
    networks.network(db, network_id)
    listed = db.scalars(
        select(NetworkSweep)
        .where(NetworkSweep.network_id == network_id)
        .order_by(NetworkSweep.number.desc())
        .limit(MOST_SHOWN)
    ).all()
    return [settled(db, one, model_runs) for one in listed]


def sweep(db: Session, network_id: int, number: int, model_runs: Runs) -> NetworkSweep:
    networks.network(db, network_id)
    found = db.scalars(
        select(NetworkSweep).where(NetworkSweep.network_id == network_id, NetworkSweep.number == number)
    ).first()
    if found is None:
        raise NotFound(f"This network has no sweep {number}")
    return settled(db, found, model_runs)


def settled(db: Session, found: NetworkSweep, model_runs: Runs) -> NetworkSweep:
    """A sweep, with its results taken into the database if its run has ended since anyone last looked."""
    if found.state != "running":
        return found
    with _settling:
        db.refresh(found)  # another look may have just taken them
        if found.state != "running":
            return found
        try:
            status = model_runs.status(found.run_id, found.created_by)
        except NotFound:
            found.state, found.message = "failed", "The server restarted before it was done: run it again."
            db.commit()
            return found
        if status["state"] == "running":
            return found
        folder = model_runs.folder(found.run_id, found.created_by)
        done = points_of(folder)
        if status["state"] == "failed":
            found.state = "stopped" if status["message"].startswith("Stopped") else "failed"
            found.message = status["message"]
        elif len(done.records) < found.points:
            found.state = "stopped"
            found.message = f"It reached its {FIT_LIMIT / 60:.0f}-minute limit."
        else:
            found.state = "done"
        found.elapsed = status["elapsed"]
        found.results = zlib.compress(json.dumps({"names": done.names, "records": done.records}).encode())
        traces = folder / TRACES_FILE
        found.traces = zlib.compress(traces.read_bytes()) if traces.exists() else None
        db.commit()
        model_runs.forget(found.run_id, found.created_by)
    return found


def points(found: NetworkSweep, model_runs: Runs) -> tuple[Points, float]:
    """What a sweep's runs came to so far, and how long it has taken (s)."""
    if found.state != "running":
        kept = json.loads(zlib.decompress(found.results)) if found.results else {"names": [], "records": []}
        return Points(kept["names"], kept["records"]), found.elapsed
    elapsed = model_runs.status(found.run_id, found.created_by)["elapsed"]
    return points_of(model_runs.folder(found.run_id, found.created_by)), elapsed


def traces(found: NetworkSweep, name: str, model_runs: Runs) -> dict[str, Any]:
    """An output over time in each run made (steady ones have none): the times (t, s from the run's start), and each
    run's values at them, by the point it is."""
    if not found.samples:
        return {"t": [], "traces": {}}
    done, _ = points(found, model_runs)
    if found.state == "running":
        path = model_runs.folder(found.run_id, found.created_by) / TRACES_FILE
        raw = path.read_bytes() if path.exists() else b""
    else:
        raw = zlib.decompress(found.traces) if found.traces else b""
    read = traces_of(raw, done, found.samples, name)
    return {
        "t": [found.length * at / (found.samples - 1) for at in range(found.samples)],
        "traces": {
            str(record["point"]): one for record, one in zip(done.records, read, strict=True) if one is not None
        },
    }


def _check_theirs(user: User, found: NetworkSweep) -> None:
    if found.state == "running" and found.created_by != user.id and not user.is_admin:
        raise Conflict(
            f"{found.creator.name if found.creator else 'Someone'}'s sweep is still going: only they, or an admin, "
            "can stop it",
            code="sweep_going",
        )


def stop(db: Session, user: User, network_id: int, number: int, model_runs: Runs) -> NetworkSweep:
    """Stop a sweep, keeping the runs it made."""
    found = sweep(db, network_id, number, model_runs)
    _check_theirs(user, found)
    if found.state == "running":
        model_runs.cancel(found.run_id, found.created_by)
    return settled(db, found, model_runs)


def remove(db: Session, user: User, network_id: int, number: int, model_runs: Runs) -> None:
    """A sweep out of the network's list, for good, stopped first if it's still going."""
    found = sweep(db, network_id, number, model_runs)
    _check_theirs(user, found)
    if found.state == "running":
        model_runs.forget(found.run_id, found.created_by)
    db.delete(found)
    db.commit()
