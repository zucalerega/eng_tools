"""Running a network (for admins, while FullFlow is built): its fluid parts as a system model, run on the site's runner
(yjsp_server/simulation/), steady or over time, as its Properties say.

A network's boundary values (a boundary node's pressure and temperature, a valve's command) are constants in its
parts' settings, or series the web app sends with the run: a table typed in, a CSV file's, or a Yorg test's channel,
which the web app reads through Yorg's API, as any client does, and sends in SI units, on the run's clock (0 at its
start). FullFlow imports nothing of Yorg's; the runner, the catalog, and the script writer are the site's.
"""

import math
from array import array
from typing import Any, Literal

from pydantic import BaseModel, Field, ValidationError

from ..errors import ApiError
from ..simulation import catalog
from ..simulation.jobs import window_job
from ..simulation.script import Unrunnable as ScriptUnrunnable
from ..simulation.script import script
from ..simulation.spec import DisplayIn, EdgeIn, PartIn, Runnable, SystemModelIn, runnable
from .schemas import check_network

MAX_DURATION = 600.0  # simulated seconds in one run, as Yorg's
MAX_STEPS = 200_000
MAX_POINTS = 100_000  # in one series
FOLLOWED = ("boundary", "command")  # the links a series can set: what a part follows, or a valve's command


class Unrunnable(ApiError):
    """The network can't be run as it is: the message says which part, and what to do."""

    status = 422
    code = "unrunnable"


class RunSettingsIn(BaseModel):
    """How a network runs, from its Properties: steady (one operating point) or over time, for how long, in what time
    steps, and how closely each step's solved (FullFlow's tolerance: the most scaled residual it accepts)."""

    mode: Literal["steady", "transient"] = "transient"
    length: float = Field(default=1.0, gt=0, le=MAX_DURATION)
    dt: float = Field(default=0.01, ge=0.0005, le=1.0)
    rtol: float = Field(default=1e-6, ge=1e-10, le=0.1)


class SeriesIn(BaseModel):
    """A boundary value over time: its times (seconds from the run's start) and values (SI units), and what it is, for
    the script to say (a table, a file's name, a test's channel)."""

    name: str = Field(default="Table", min_length=1, max_length=200)
    t: list[float] = Field(min_length=1, max_length=MAX_POINTS)
    v: list[float] = Field(min_length=1, max_length=MAX_POINTS)


class NetworkRunIn(BaseModel):
    network: dict[str, Any]
    series: dict[str, SeriesIn] = Field(default_factory=dict, max_length=400)  # by part id.link (p1.pressure)


def settings_of(network: dict[str, Any]) -> RunSettingsIn:
    """A network's run settings (its Properties), defaults for those it hasn't."""
    try:
        return RunSettingsIn.model_validate(network.get("run") or {})
    except ValidationError as error:
        first = error.errors()[0]
        field = ".".join(str(one) for one in first["loc"]) or "run"
        raise Unrunnable(f"The run's {field} can't be that: {first['msg']}") from None


def _fluid(part: dict[str, Any]) -> bool:
    return part.get("domain", "fluid") == "fluid"


def model_of(body: NetworkRunIn) -> tuple[Runnable, dict[str, tuple[array, array]], RunSettingsIn]:
    """A network as a checked system model of its fluid parts (the rest are drawn, not run), the series it follows by
    part.link, and how it runs; or Unrunnable (or BadModel, from the model's checks) says what keeps it from running."""
    network = body.network
    check_network(network)
    settings = settings_of(network)
    nodes = [node for node in network.get("nodes", []) if _fluid(node)]
    edges = [edge for edge in network.get("edges", []) if _fluid(edge)]
    if not nodes and not edges:
        raise Unrunnable("There's nothing to run: put fluid parts on the network, and connect them")
    names = {part["id"]: part["name"] for part in [*network.get("nodes", []), *network.get("edges", [])]}
    fluid_nodes = {node["id"] for node in nodes}
    links: dict[str, dict[str, str]] = {}
    for key, series in body.series.items():
        part_id, _, link = key.partition(".")
        links.setdefault(part_id, {})[link] = series.name
    parts: list[dict[str, Any]] = []
    for part in [*nodes, *edges]:
        if not part.get("type"):
            raise Unrunnable(f"Pick {part['name']}'s type")
        kind = catalog.BY_TYPE.get(part["type"])
        if kind is None:
            raise Unrunnable(f"{part['name']} is a {part['type']}, which FullFlow can't run")
        if kind.kind == "edge":
            for end, said in (("source", "inlet"), ("target", "outlet")):
                attach = part.get(end)
                if not isinstance(attach, dict):
                    raise Unrunnable(f"Connect {part['name']}'s {said} to a node")
                if attach["node"] not in fluid_nodes:
                    raise Unrunnable(
                        f"{part['name']}'s {said} is connected to {names.get(attach['node'], attach['node'])}, which "
                        "isn't a fluid node"
                    )
        parts.append(part)
    known = {part["id"]: part for part in parts}
    inputs: dict[str, tuple[array, array]] = {}
    for key, series in body.series.items():
        part_id, _, link_key = key.partition(".")
        part = known.get(part_id)
        if part is None:
            raise Unrunnable(f"A boundary value is for {names.get(part_id, part_id)}, which isn't a fluid part to run")
        link = next((one for one in catalog.BY_TYPE[part["type"]].links if one.key == link_key), None)
        settings_now = catalog.settings_of(part["type"], part.get("settings", {}))
        if (
            link is None
            or not catalog.applies(link.only_when, settings_now)
            or catalog.link_role(link, settings_now) not in FOLLOWED
        ):
            raise Unrunnable(f"{part['name']} has no {link_key} to set over time")
        if len(series.t) != len(series.v):
            raise Unrunnable(f"{part['name']}'s {link_key} has {len(series.t)} times but {len(series.v)} values")
        if not all(math.isfinite(one) for one in [*series.t, *series.v]):
            raise Unrunnable(f"{part['name']}'s {link_key} has a value that isn't a number")
        if any(later < earlier for earlier, later in zip(series.t, series.t[1:], strict=False)):
            raise Unrunnable(f"{part['name']}'s {link_key}: its times have to go up, row by row")
        inputs[key] = (array("d", series.t), array("d", series.v))

    def shape(part: dict[str, Any]) -> dict[str, Any]:
        return {
            "id": part["id"],
            "type": part["type"],
            "name": part["name"],
            "x": part.get("x", 0.0),
            "y": part.get("y", 0.0),
            "settings": part.get("settings", {}),
            "links": links.get(part["id"], {}),
        }

    units = network.get("units") or {}
    try:
        model = SystemModelIn(
            nodes=[PartIn(**shape(part)) for part in parts if catalog.BY_TYPE[part["type"]].kind == "node"],
            edges=[
                EdgeIn(**shape(part), source=part["source"]["node"], target=part["target"]["node"])
                for part in parts
                if catalog.BY_TYPE[part["type"]].kind == "edge"
            ],
            display=DisplayIn(gauge=units.get("gauge", True) is not False, ambient=units.get("ambient", 101325.0)),
        )
    except ValidationError as error:
        first = error.errors()[0]
        raise Unrunnable(
            f"The network can't be run: {'.'.join(str(one) for one in first['loc'])} {first['msg']}"
        ) from None
    if settings.mode == "transient" and settings.length / settings.dt > MAX_STEPS:
        raise Unrunnable(f"That's more than {MAX_STEPS} time steps: make the time step longer, or the run shorter")
    return runnable(model), inputs, settings


def job_of(checked: Runnable, settings: RunSettingsIn) -> dict[str, Any]:
    """A run's job: over the run's length in its time steps, or, steady, one step's operating point."""
    steady = settings.mode == "steady"
    end = settings.dt if steady else settings.length
    job = window_job(checked, 0.0, end, settings.dt, "steady" if steady else "transient", settings.rtol)
    return {**job, "origin": "fullflow"}  # its script says it's a network's, on the run's own clock


def script_of(body: NetworkRunIn) -> str:
    """The FullFlow script a run of the network runs, as the server runs it."""
    checked, _, settings = model_of(body)
    try:
        return script(job_of(checked, settings))
    except ScriptUnrunnable as error:
        raise Unrunnable(str(error)) from error
