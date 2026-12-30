"""FullFlow's API (/api/fullflow), for everyone signed in: the version of the FullFlow package the server has, the parts
a network can have, networks in their folders, saving them, their revisions, and who's editing one, and its script; and,
for FullFlow's analysts only (models.User.is_analyst), running one, fitting one, and sweeping one (on the site's
runner), which take the server's time."""

from importlib import metadata
from typing import Annotated, Any

from fastapi import APIRouter, Depends, Request, Response
from sqlalchemy.orm import Session

from ..api.deps import DB, ActiveUser
from ..errors import Forbidden
from ..models import User
from ..simulation import catalog
from ..simulation.runs import Runs
from . import examples, folders, history, library, networks, runs, sweeps
from .assumptions import assumptions_of, phase_warnings, warnings_of
from .models import Network
from .schemas import (
    DuplicateIn,
    ExampleIn,
    ExampleOut,
    FolderChangeIn,
    FolderIn,
    FolderOut,
    LibraryEntryChangeIn,
    LibraryEntryIn,
    LibraryEntryOut,
    LibraryOut,
    LockIn,
    MoveIn,
    NetworkChangeIn,
    NetworkDetailOut,
    NetworkIn,
    NetworkOut,
    NetworkSaveIn,
    NetworksIn,
    PiperUseOut,
    RevisionDetailOut,
    RevisionNoteIn,
    RevisionOut,
    RevisionRestoreIn,
    RunRecordIn,
    RunRecordOut,
    SweepDetailOut,
    SweepOut,
    VaultUseOut,
)

router = APIRouter(prefix="/api/fullflow", tags=["fullflow"])


def analyst_user(user: ActiveUser) -> User:
    if not user.is_analyst:
        raise Forbidden("Only FullFlow's analysts run networks: ask an admin", code="fullflow_analysts_only")
    return user


AnalystUser = Annotated[User, Depends(analyst_user)]
# A FullFlow run, a fit, a controller's gains, and a sweep, yours, never at once (a new one of the same kind replaces
# yours still going, but a sweep's).
ONE_AT_A_TIME = ("fullflow", "fullflow-fit", "fullflow-gains", sweeps.KIND)


@router.get("/about")
def get_about(user: ActiveUser) -> dict[str, str]:
    """The FullFlow package the server simulates with: its version, read without importing it (only a run's own
    process imports FullFlow)."""
    return {"fullflow": metadata.version("fullflow")}


@router.get("/catalog")
def get_catalog(user: ActiveUser) -> dict[str, Any]:
    """The parts a network can have (the site's catalog, as Yorg's system models have): their settings (SI units),
    links, and outputs; and the liquids and gases."""
    return catalog.as_json(network=True)


# --- networks -----------------------------------------------------------------------------------------------------


def _out(found: Network, user: User) -> NetworkOut:
    return NetworkOut.of(found, can_delete=networks.can_delete(user, found), editing=networks.editing(found))


def _detail(db: Session, found: Network, user: User) -> NetworkDetailOut:
    drawn = networks.latest_network(db, found)
    return NetworkDetailOut.of_detail(
        found, drawn, can_delete=networks.can_delete(user, found), editing=networks.editing(found)
    )


@router.get("/networks")
def get_networks(user: ActiveUser, db: DB, deleted: bool = False) -> list[NetworkOut]:
    """The networks, the most recently changed first, without what's drawn (deleted=true: the deleted ones)."""
    return [_out(found, user) for found in networks.networks(db, deleted=deleted)]


@router.post("/networks", status_code=201)
def post_network(body: NetworkIn, user: ActiveUser, db: DB) -> NetworkDetailOut:
    """A new network, as drawn (nothing yet if there's no network): 422 `invalid_network` if it isn't one."""
    new = networks.add(
        db, user, name=body.name, folder_id=body.folder_id, description=body.description, network=body.network
    )
    return _detail(db, new, user)


@router.get("/examples")
def get_examples(user: ActiveUser) -> list[ExampleOut]:
    """The examples a new network can start as, the simplest first, and the files each needs in Yorg."""
    return [ExampleOut(**one) for one in examples.listed()]


@router.get("/examples/{key}/files/{file}")
def get_example_file(key: str, file: str, user: ActiveUser) -> Response:
    """One of an example's files for Yorg (its run's results, or its made-up test), as a CSV file."""
    return Response(examples.file(key, file), media_type="text/csv; charset=utf-8")


@router.post("/examples/{key}", status_code=201)
def post_example(key: str, body: ExampleIn, user: ActiveUser, db: DB) -> NetworkDetailOut:
    """A new network as an example is: drawn, described, with its run in the history and its sweep. tests: the tests in
    Yorg its files are, which whoever makes it adds first (a run whose test isn't said is left out)."""
    made = examples.make(
        db,
        user,
        key,
        name=body.name,
        folder_id=body.folder_id,
        yorg_folder_id=body.yorg_folder_id,
        tests=body.tests,
    )
    return _detail(db, made, user)


@router.post("/networks/move")
def post_move(body: MoveIn, user: ActiveUser, db: DB) -> list[NetworkOut]:
    """Put networks in a folder (folder_id; null: the top): all of them, or none."""
    return [_out(found, user) for found in networks.move_all(db, user, body.networks, body.folder_id)]


@router.post("/networks/delete")
def post_delete(body: NetworksIn, user: ActiveUser, db: DB) -> list[NetworkOut]:
    """Delete networks, each restorable: all of them, or none (403 `not_yours`) if any isn't yours or you're no
    admin."""
    return [_out(found, user) for found in networks.remove_all(db, user, body.networks)]


@router.post("/networks/restore")
def post_restore(body: NetworksIn, user: ActiveUser, db: DB) -> list[NetworkOut]:
    """Restore deleted networks, each in its folder: all of them, or none if any isn't yours to restore."""
    return [_out(found, user) for found in networks.restore_all(db, user, body.networks)]


@router.get("/piper/{diagram_id}/uses")
def get_piper_uses(diagram_id: int, user: ActiveUser, db: DB) -> list[PiperUseOut]:
    """The networks connected to a Piper diagram, and which of its parts theirs were taken from (none, maybe): what
    Piper lists, to open, and marks, so whoever changes them knows a network uses them."""
    return [PiperUseOut.of(found, parts) for found, parts in networks.piper_uses(db, diagram_id)]


@router.get("/vault/{file_id}/uses")
def get_vault_uses(file_id: int, user: ActiveUser, db: DB) -> list[VaultUseOut]:
    """The networks with solids linked to a Vault file, and which solids: what the file's page lists, so whoever
    changes it knows a network uses it. It says nothing of the file itself, not even whether there is one."""
    return [VaultUseOut.of(found, solids) for found, solids in networks.vault_uses(db, file_id)]


@router.get("/networks/{network_id}")
def get_network(network_id: int, user: ActiveUser, db: DB) -> NetworkDetailOut:
    """A network, as drawn (a deleted one too: deleted_at says so)."""
    return _detail(db, networks.network(db, network_id), user)


@router.patch("/networks/{network_id}")
def patch_network(network_id: int, body: NetworkChangeIn, user: ActiveUser, db: DB) -> NetworkOut:
    """Rename, move, or describe a network, or set the Yorg folder its runs' results go to: what's left out stays as
    it is."""
    given = body.model_fields_set
    changed = networks.change(
        db,
        user,
        network_id,
        name=body.name,
        description=body.description,
        folder_id=body.folder_id,
        move="folder_id" in given,
        yorg_folder_id=body.yorg_folder_id,
        set_yorg="yorg_folder_id" in given,
    )
    return _out(changed, user)


@router.post("/networks/{network_id}/duplicate", status_code=201)
def post_duplicate(network_id: int, body: DuplicateIn, user: ActiveUser, db: DB) -> NetworkDetailOut:
    """A copy of a network as it's drawn now, yours, at version 1: with its links to Piper, without its Yorg folder."""
    copy = networks.duplicate(
        db, user, network_id, name=body.name, folder_id=body.folder_id, move="folder_id" in body.model_fields_set
    )
    return _detail(db, copy, user)


@router.get("/networks/{network_id}/lock")
def get_lock(network_id: int, user: ActiveUser, db: DB) -> NetworkOut:
    """A network without what's drawn: who's editing it (editing), and the version it's at, for someone looking at it
    to ask now and then."""
    return _out(networks.network(db, network_id), user)


@router.post("/networks/{network_id}/lock")
def post_lock(network_id: int, user: ActiveUser, db: DB, body: LockIn | None = None) -> NetworkOut:
    """Start editing a network, or say you're still at it (every minute or so: else it's let go after 10 minutes).
    Someone else editing it: 409 `locked`, with who and since when; an admin can take it over (force)."""
    return _out(networks.take_lock(db, user, network_id, force=body is not None and body.force), user)


@router.delete("/networks/{network_id}/lock")
def delete_lock(network_id: int, user: ActiveUser, db: DB) -> NetworkOut:
    """Done editing a network: anyone can edit it now."""
    return _out(networks.release_lock(db, user, network_id), user)


@router.put("/networks/{network_id}/network")
def put_network(network_id: int, body: NetworkSaveIn, user: ActiveUser, db: DB) -> NetworkOut:
    """Save a network as drawn, changed from `version`. If someone saved it since, 409 `changed`, with the version it's
    at, who saved it, and when; if someone else is editing it, 409 `locked`, with who. fresh: begin a new revision even
    if the latest is yours."""
    return _out(networks.save(db, user, network_id, body.network, body.version, fresh=body.fresh), user)


@router.get("/networks/{network_id}/revisions")
def get_revisions(network_id: int, user: ActiveUser, db: DB) -> list[RevisionOut]:
    """A network's revisions, the latest first, without what's drawn in them."""
    return [RevisionOut.of(found) for found in networks.revisions(db, network_id)]


@router.get("/networks/{network_id}/revisions/{number}")
def get_revision(network_id: int, number: int, user: ActiveUser, db: DB) -> RevisionDetailOut:
    """A revision, as drawn."""
    found = networks.revision(db, network_id, number)
    return RevisionDetailOut.of_detail(found, networks.unpack(found.network))


@router.patch("/networks/{network_id}/revisions/{number}")
def patch_revision(network_id: int, number: int, body: RevisionNoteIn, user: ActiveUser, db: DB) -> RevisionOut:
    """Name a revision, which keeps it as it is ("": no name)."""
    return RevisionOut.of(networks.name_revision(db, network_id, number, body.note))


@router.post("/networks/{network_id}/revisions/{number}/restore")
def post_restore_revision(
    network_id: int, number: int, body: RevisionRestoreIn, user: ActiveUser, db: DB
) -> NetworkDetailOut:
    """Make a revision the network again, as a new revision, if the network is still at `version` (else 409
    `changed`, as for a save) and no one else is editing it (else 409 `locked`)."""
    return _detail(db, networks.restore_revision(db, user, network_id, number, body.version), user)


# --- folders ------------------------------------------------------------------------------------------------------


@router.get("/folders")
def get_folders(user: ActiveUser, db: DB) -> list[FolderOut]:
    """Every folder, by name: each says which it's in (parent_id), for building the tree."""
    return [FolderOut.of(found) for found in folders.folders(db)]


@router.post("/folders", status_code=201)
def post_folder(body: FolderIn, user: ActiveUser, db: DB) -> FolderOut:
    """A new folder, in another (parent_id) or at the top: 409 `name_taken` if one there has its name."""
    return FolderOut.of(folders.add_folder(db, user, name=body.name, parent_id=body.parent_id))


@router.patch("/folders/{folder_id}")
def patch_folder(folder_id: int, body: FolderChangeIn, user: ActiveUser, db: DB) -> FolderOut:
    """Rename a folder, or move it (parent_id; null: the top): 409 `name_taken`, or `cycle` into itself."""
    changed = folders.change_folder(
        db, user, folder_id, name=body.name, parent_id=body.parent_id, move="parent_id" in body.model_fields_set
    )
    return FolderOut.of(changed)


@router.delete("/folders/{folder_id}", status_code=204)
def delete_folder(folder_id: int, user: ActiveUser, db: DB) -> Response:
    """Delete an empty folder (409 `not_empty` if it isn't)."""
    folders.remove_folder(db, user, folder_id)
    return Response(status_code=204)


# --- run history --------------------------------------------------------------------------------------------------


@router.get("/networks/{network_id}/history")
def get_history(network_id: int, user: ActiveUser, db: DB) -> list[RunRecordOut]:
    """A network's runs, newest first: how each ran, and where its results are (a Yorg test, or a steady run's
    values)."""
    return [RunRecordOut.of(run) for run in history.history(db, network_id)]


@router.post("/networks/{network_id}/history", status_code=201)
def post_history(network_id: int, body: RunRecordIn, user: AnalystUser, db: DB) -> RunRecordOut:
    """A run, done, in the network's history: a new one, or (overwrite) over its latest run of the same mode (409
    `no_last_run` if it has none). Analysts', as only they run."""
    return RunRecordOut.of(history.record(db, user, network_id, body))


@router.delete("/networks/{network_id}/history/{number}", status_code=204)
def delete_history(network_id: int, number: int, user: ActiveUser, db: DB) -> Response:
    """A run out of the network's history (its Yorg test stays in Yorg)."""
    history.remove(db, network_id, number)
    return Response(status_code=204)


# --- runs ---------------------------------------------------------------------------------------------------------


def get_runs(request: Request) -> Runs:
    return request.app.state.runs


NetworkRuns = Annotated[Runs, Depends(get_runs)]


@router.post("/runs", status_code=201)
def post_run(body: runs.NetworkRunIn, user: AnalystUser, db: DB, model_runs: NetworkRuns) -> dict[str, Any]:
    """Start running a network as it's drawn (its fluid parts), as its Properties say (network.run), with the boundary
    values it follows over time (series, by part.link, in SI units from the run's start): 422 `unrunnable` or
    `bad_model` says what keeps it from running. Ask GET /runs/{id} how it's going. assumptions: what it takes for
    granted (its settings left at their defaults, and what the model simplifies), to keep with it in the history; warnings:
    those of them to say as it starts, and what would boil or condense where the run won't have it."""
    team = library.team_entries(db)
    checked, inputs, settings, thermal = runs.model_of(body, team)
    compressible = runs.compressible_of(body, checked, settings, team)
    job = runs.job_of(body, checked, settings, thermal, compressible, runs.two_phase_of(body, checked, settings))
    # Its own kind: a FullFlow run replaces your last FullFlow run still going, never a Yorg run.
    lossless = job.get("lossless", [])
    assumptions = assumptions_of(body, checked, settings, thermal, team, lossless)
    started = model_runs.start(user.id, job, inputs, kind="fullflow", alone=ONE_AT_A_TIME)
    warnings = [*phase_warnings(body, checked, settings, thermal), *warnings_of(lossless)]
    return {"id": started.id, "assumptions": assumptions, "warnings": warnings}


@router.post("/fits", status_code=201)
def post_fit(body: runs.NetworkFitIn, user: AnalystUser, db: DB, model_runs: NetworkRuns) -> dict[str, Any]:
    """Start fitting a network's knobs (settings marked tunable, up to 8) to what it's measured by (series of its
    measured links, but those its anchors hold it to, which hold in each try): it runs again and again, the knobs
    turned until it matches best, for up to 30 minutes. Ask GET /runs/{id} how it's going (its tries, and the best so
    far); its result is the best run, with what the fit found ("fit"). assumptions and warnings
    are as POST /runs has them."""
    team = library.team_entries(db)
    job, inputs = runs.fit_job_of(body, team)
    checked, _, settings, thermal = runs.model_of(body, team)
    lossless = job.get("lossless", [])
    assumptions = assumptions_of(body, checked, settings, thermal, team, lossless)
    started = model_runs.start(user.id, job, inputs, kind="fullflow-fit", alone=ONE_AT_A_TIME)
    warnings = [*phase_warnings(body, checked, settings, thermal), *warnings_of(lossless)]
    return {"id": started.id, "assumptions": assumptions, "warnings": warnings}


@router.post("/gains", status_code=201)
def post_gains(body: runs.NetworkGainsIn, user: AnalystUser, db: DB, model_runs: NetworkRuns) -> dict[str, str]:
    """Start working out an LQR controller's gains (a sequence's, by its id) from how the network answers its valve: two
    short runs with the valve held still, and nothing changed in the network. Ask GET /runs/{id} how it's going; its
    result has them ("gains")."""
    job, inputs = runs.gains_job_of(body, library.team_entries(db))
    return {"id": model_runs.start(user.id, job, inputs, kind="fullflow-gains", alone=ONE_AT_A_TIME).id}


@router.get("/runs/{run_id}")
def get_run(run_id: str, user: ActiveUser, model_runs: NetworkRuns, since: int | None = None) -> dict:
    """How a run is going, and its result (each output's values, by part.output, at its times) when it's done; since:
    a transient run's results so far, from that step on, for a plot that follows it."""
    return model_runs.status(run_id, user.id, since)


@router.delete("/runs/{run_id}", status_code=204)
def delete_run(run_id: str, user: ActiveUser, model_runs: NetworkRuns) -> Response:
    """Stop a run."""
    model_runs.cancel(run_id, user.id)
    return Response(status_code=204)


@router.post("/script")
def post_script(body: runs.ScriptIn, user: ActiveUser, db: DB) -> dict[str, str]:
    """The FullFlow script a run of the network runs, as the server runs it (the series it follows are its
    data); or, standalone, one that runs anywhere FullFlow is installed, with them in it."""
    return {"script": runs.script_of(body, library.team_entries(db))}


# --- sweeps -------------------------------------------------------------------------------------------------------


@router.get("/networks/{network_id}/sweeps")
def get_sweeps(network_id: int, user: ActiveUser, db: DB, model_runs: NetworkRuns) -> list[SweepOut]:
    """A network's sweeps, the newest first, those still going too: without what their runs came to."""
    return [SweepOut.of(one) for one in sweeps.sweeps(db, network_id, model_runs)]


@router.post("/networks/{network_id}/sweeps", status_code=201)
def post_sweep(
    network_id: int, body: sweeps.NetworkSweepIn, user: AnalystUser, db: DB, model_runs: NetworkRuns
) -> SweepOut:
    """Start a sweep: the network as sent (as POST /runs has it) run at each point, with what's different there
    (changes), for up to 30 minutes, keeping the runs it made if it's stopped or out of time. 422 `unrunnable` or
    `bad_model` says what keeps the network as it is from running; a point that can't run is one that failed."""
    team = library.team_entries(db)
    return SweepOut.of(sweeps.start(db, user, network_id, body, team, model_runs, ONE_AT_A_TIME))


@router.get("/networks/{network_id}/sweeps/{number}")
def get_sweep(
    network_id: int, number: int, user: ActiveUser, db: DB, model_runs: NetworkRuns, since: int = 0
) -> SweepDetailOut:
    """A sweep, and what its runs came to, from the since-th made on, for a plot that follows it."""
    found = sweeps.sweep(db, network_id, number, model_runs)
    done, elapsed = sweeps.points(found, model_runs)
    return SweepDetailOut(
        **{**SweepOut.fields_of(found), "elapsed": elapsed},
        setup=found.setup,
        samples=found.samples,
        assumptions=found.assumptions,
        warnings=found.warnings,
        names=done.names,
        records=done.records[max(since, 0) :],
        count=len(done.records),
    )


@router.get("/networks/{network_id}/sweeps/{number}/traces")
def get_sweep_traces(
    network_id: int, number: int, output: str, user: ActiveUser, db: DB, model_runs: NetworkRuns
) -> dict[str, Any]:
    """One output (part.output) over time in each run a sweep made: its times (t) and each point's values at them
    (traces, by the point); a steady sweep has none."""
    return sweeps.traces(sweeps.sweep(db, network_id, number, model_runs), output, model_runs)


@router.post("/networks/{network_id}/sweeps/{number}/stop")
def post_stop_sweep(network_id: int, number: int, user: ActiveUser, db: DB, model_runs: NetworkRuns) -> SweepOut:
    """Stop a sweep, keeping the runs it made (whoever started it, or an admin: 409 `sweep_going`)."""
    return SweepOut.of(sweeps.stop(db, user, network_id, number, model_runs))


@router.delete("/networks/{network_id}/sweeps/{number}", status_code=204)
def delete_sweep(network_id: int, number: int, user: ActiveUser, db: DB, model_runs: NetworkRuns) -> Response:
    """A sweep out of the network's list, for good (one still going, only by whoever started it, or an admin: 409
    `sweep_going`)."""
    sweeps.remove(db, user, network_id, number, model_runs)
    return Response(status_code=204)


# --- user-defined gases, liquids, and materials ------------------------------------------------------------------


@router.get("/library")
def get_library(user: ActiveUser, db: DB) -> LibraryOut:
    """FullFlow's own gases, liquids, and materials (its database, read only) and the team's (Properties >
    User-defined)."""
    return LibraryOut(
        database=library.database(),
        entries=[LibraryEntryOut.of(one) for one in library.entries(db)],
        can_delete=user.is_admin,
    )


@router.post("/library", status_code=201)
def post_library(body: LibraryEntryIn, user: ActiveUser, db: DB) -> LibraryEntryOut:
    """A user-defined gas, liquid, or material: 409 `library_name_taken` if FullFlow or the team has one called that
    already, 422 `invalid_library_entry` if a property can't be what was sent."""
    return LibraryEntryOut.of(library.add(db, user, body.kind, body.name, body.properties))


@router.patch("/library/{entry_id}")
def patch_library(entry_id: int, body: LibraryEntryChangeIn, user: ActiveUser, db: DB) -> LibraryEntryOut:
    """A user-defined entry's new name or properties (anyone who may use FullFlow)."""
    return LibraryEntryOut.of(library.change(db, user, entry_id, body.name, body.properties))


@router.delete("/library/{entry_id}", status_code=204)
def delete_library(entry_id: int, user: ActiveUser, db: DB) -> Response:
    """A user-defined entry, gone for good (admins: 403 `library_admins_delete` otherwise)."""
    library.remove(db, user, entry_id)
    return Response(status_code=204)
