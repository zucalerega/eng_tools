"""Running a network (for admins, while FullFlow is built): its fluid parts as a system model, run on the site's runner
(yjsp_server/simulation/), steady or over time, as its Properties say.

A network's boundary values (a boundary node's pressure and temperature, a valve's command) are constants in its
parts' settings, or series the web app sends with the run: a table typed in, a CSV file's, or a Yorg test's channel,
which the web app reads through Yorg's API, as any client does, and sends in SI units, on the run's clock (0 at its
start). FullFlow imports nothing of Yorg's; the runner, the catalog, and the script writer are the site's.

What a test measured comes the same way, as the series of the links it's measured by (a junction's pressure, an
edge's flow or ΔP): the model is compared with each, and fitted to them. An anchored one holds the model to it: an
edge's CdA (a line's fittings' K) moves, in each time step of its span, until the edge's flow or ΔP is what was
measured (FullFlow's Sensors, library.Run.anchor); a node's pressure (and a gas's temperature, with it) is pinned to
it, followed as a boundary's is, instead of being solved for.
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
MAX_KNOBS = 8  # a fit's: each costs a run per try
MAX_ANCHORS = 200
# The knob an anchored edge moves: its CdA, or a line's fittings' K (a line has no CdA: friction and fittings' losses).
EDGE_KNOB = {"line": "loss_coefficient"}
PINNED = {"pressure", "temperature", "gas_temperature"}  # a node's links an anchor pins, a gas's temperature with it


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


class AnchorIn(BaseModel):
    """A measured link anchored (part.link: an edge's flow or ΔP, a node's pressure or temperature), over a span of the
    run (seconds from its start; left out: from its start, or to its end)."""

    part: str = Field(max_length=64)
    link: str = Field(max_length=40)
    start: float | None = None
    end: float | None = None


class KnobIn(BaseModel):
    part: str = Field(max_length=64)
    key: str = Field(max_length=40)


class NetworkRunIn(BaseModel):
    network: dict[str, Any]
    series: dict[str, SeriesIn] = Field(default_factory=dict, max_length=400)  # by part id.link (p1.pressure)
    anchors: list[AnchorIn] = Field(default_factory=list, max_length=MAX_ANCHORS)


class NetworkFitIn(NetworkRunIn):
    """A fit: the knobs to turn (settings marked tunable), until the model best matches what was measured."""

    knobs: list[KnobIn] = Field(min_length=1, max_length=MAX_KNOBS)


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
        if link is None or not (
            catalog.link_role(link, settings_now) in FOLLOWED
            and catalog.applies(link.only_when, settings_now)
            or catalog.compared(link, settings_now)
        ):
            raise Unrunnable(f"{part['name']} has no {link_key} to set over time, or to measure")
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


def job_of(checked: Runnable, settings: RunSettingsIn, anchors: list[AnchorIn] | None = None) -> dict[str, Any]:
    """A run's job: over the run's length in its time steps, or, steady, one step's operating point; with its anchors
    (the knobs they move) and pins (the nodes' values they hold)."""
    steady = settings.mode == "steady"
    end = settings.dt if steady else settings.length
    job = window_job(checked, 0.0, end, settings.dt, "steady" if steady else "transient", settings.rtol)
    moved, pins = anchored(checked, anchors or [], end, steady)
    return {**job, "origin": "fullflow", "anchors": moved, "pins": pins}  # a network's, on the run's own clock


def _held(part: dict[str, Any], pins: set[tuple[str, str]], steady: bool) -> bool:
    """Whether a node's pressure is held, not solved for: a boundary's, a pinned node's, and, in a steady run, a tank's
    and a gas junction's that's measured (script.py's)."""
    kind = part["type"]
    if kind in ("source", "outlet") or (kind == "tank" and part["settings"]["mode"] != "ullage"):
        return True
    if (part["id"], "pressure") in pins:
        return True
    return steady and (kind == "tank" or (kind == "gas_junction" and bool(part["links"].get("pressure"))))


def anchored(
    checked: Runnable, anchors: list[AnchorIn], end: float, steady: bool
) -> tuple[list[dict[str, Any]], list[dict[str, str]]]:
    """The anchors asked for, checked, as a run's job has them: each edge's knob anchored to its own flow or ΔP over
    its span, and each node's value pinned; or Unrunnable says why one can't be (a link that isn't measured, two on
    one edge, a model they'd hold too tight)."""
    parts = {**checked.nodes, **checked.edges}
    moved: list[dict[str, Any]] = []
    pins: set[tuple[str, str]] = set()
    for anchor in anchors:
        part = parts.get(anchor.part)
        if part is None:
            raise Unrunnable(f"An anchor is on {anchor.part}, which isn't a fluid part to run")
        kind = catalog.BY_TYPE[part["type"]]
        link = next((one for one in kind.links if one.key == anchor.link), None)
        if link is None or not catalog.compared(link, part["settings"]) and anchor.link != "temperature":
            raise Unrunnable(f"{part['name']} can't be anchored by its {anchor.link}")
        if not part["links"].get(anchor.link):
            raise Unrunnable(f"Pick the channel {part['name']}'s {catalog.in_words(link.label)} is measured by")
        if anchor.part in checked.edges:
            if anchor.link not in ("flow", "pressure_drop"):
                raise Unrunnable(f"{part['name']} can't be anchored by its {anchor.link}")
            if any(one["part"] == anchor.part for one in moved):
                raise Unrunnable(f"Anchor {part['name']}'s flow or its ΔP, not both: they move the same CdA")
            start = 0.0 if anchor.start is None else max(anchor.start, 0.0)
            stop = end if anchor.end is None else min(anchor.end, end)
            if stop <= start:
                raise Unrunnable(f"{part['name']}'s anchor ends before it starts, or outside the run")
            knob = EDGE_KNOB.get(part["type"], "cda")
            moved.append(
                {
                    "part": anchor.part,
                    "key": knob,
                    "sensor": anchor.part,
                    "link": anchor.link,
                    "start": start,
                    "end": stop,
                }
            )
            continue
        if anchor.link not in PINNED or part["type"] == "outlet":
            raise Unrunnable(f"{part['name']} can't be anchored by its {anchor.link}")
        if part["type"] == "junction" and anchor.link == "temperature":
            raise Unrunnable(
                f"{part['name']}'s temperature can't be held: a junction's liquid is its tank's, at its temperature"
            )
        if part["type"] == "tank" and anchor.link == "temperature":
            continue  # a tank's liquid follows the temperature it's measured at, anchored or not
        pins.add((anchor.part, anchor.link))
    for part_id, link in pins:
        if link != "pressure" and (part_id, "pressure") not in pins:
            raise Unrunnable(
                f"Anchor {parts[part_id]['name']}'s pressure too: a gas's temperature can only be held with its "
                "pressure"
            )
    _check_constraints(checked, moved, pins, steady)
    return moved, [{"part": part_id, "link": link} for part_id, link in sorted(pins)]


def _check_constraints(
    checked: Runnable, moved: list[dict[str, Any]], pins: set[tuple[str, str]], steady: bool
) -> None:
    """Unrunnable if the anchors hold the model tighter than it can be: a junction (with no storage, or any node that
    balances in a steady run) whose every edge's flow is anchored, as what flows in has to flow out; or an edge whose
    ΔP is anchored between two nodes that hold their pressures, which no CdA moves."""
    flows = {one["part"] for one in moved if one["link"] == "flow"}
    for one in moved:
        if one["link"] != "pressure_drop":
            continue
        edge = checked.edges[one["part"]]
        if all(_held(checked.nodes[node], pins, steady) for node in (edge["source"], edge["target"])):
            raise Unrunnable(
                f"{edge['name']}'s ΔP is held by the pressures at both its ends, so no CdA moves it: anchor its flow "
                "instead"
            )
    for node_id, node in checked.nodes.items():
        balances = node["type"] == "junction" or (steady and node["type"] == "gas_junction")
        if not balances or _held(node, pins, steady):
            continue
        around = [edge_id for edge_id, edge in checked.edges.items() if node_id in (edge["source"], edge["target"])]
        if len(around) > 0 and all(edge_id in flows for edge_id in around):
            raise Unrunnable(
                f"Every flow through {node['name']} is anchored, but what flows in has to flow out: anchor one fewer, "
                "or anchor its pressure"
            )


def compared_of(checked: Runnable, job: dict[str, Any]) -> list[dict[str, str]]:
    """What a fit compares the model with: each measured link's output (and the input holding it), but those an anchor
    holds the model to, and those the model follows."""
    holding = {f"{one['sensor']}.{one['link']}" for one in job["anchors"]}
    holding |= {f"{one['part']}.{one['link']}" for one in job["pins"]}
    steady = job["solver"] == "steady"
    pins = {(one["part"], one["link"]) for one in job["pins"]}
    compared = []
    for part in [*checked.nodes.values(), *checked.edges.values()]:
        for link in catalog.BY_TYPE[part["type"]].links:
            key = f"{part['id']}.{link.key}"
            if not part["links"].get(link.key) or not catalog.compared(link, part["settings"]) or key in holding:
                continue
            if part["id"] in checked.nodes and link.key == "pressure" and _held(part, pins, steady):
                continue
            compared.append({"output": f"{part['id']}.{catalog.output_of(link)}", "input": key})
    return compared


def fit_job_of(body: NetworkFitIn) -> tuple[dict[str, Any], dict[str, tuple[array, array]]]:
    """A fit's job: the network's run, its anchors held in each try, and the knobs to turn until it best matches what
    was measured (but what the anchors hold it to)."""
    checked, inputs, settings = model_of(body)
    job = job_of(checked, settings, body.anchors)
    parts = {**checked.nodes, **checked.edges}
    knobs: list[dict[str, str]] = []
    for knob in body.knobs:
        part = parts.get(knob.part)
        setting = part and next((one for one in catalog.BY_TYPE[part["type"]].settings if one.key == knob.key), None)
        if part is None or setting is None or not setting.tunable:
            raise Unrunnable(f"{part['name'] if part else knob.part} has no {knob.key} to fit")
        named = f"{part['name']}'s {catalog.in_words(setting.label)}"
        if not catalog.applies(setting.only_when, part["settings"]):
            raise Unrunnable(f"{named} doesn't matter as it's set up, so it can't be fitted")
        if any((one["part"], one["key"]) == (knob.part, knob.key) for one in job["anchors"]):
            raise Unrunnable(f"{named} is anchored, so it can't be fitted too")
        if any((one["part"], one["key"]) == (knob.part, knob.key) for one in knobs):
            raise Unrunnable(f"{named} is picked twice")
        knobs.append({"part": knob.part, "key": knob.key})
    compared = compared_of(checked, job)
    if not compared:
        raise Unrunnable(
            "Nothing measured is left to fit to: measure a part by a test's channel (and leave it unanchored)"
        )
    job["fit"] = {"knobs": knobs, "compared": compared}
    return job, inputs


def script_of(body: NetworkRunIn) -> str:
    """The FullFlow script a run of the network runs, as the server runs it."""
    checked, _, settings = model_of(body)
    try:
        return script(job_of(checked, settings, body.anchors))
    except ScriptUnrunnable as error:
        raise Unrunnable(str(error)) from error
