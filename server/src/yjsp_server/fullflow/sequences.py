"""A network's sequences: what moves its valves while a run goes, and what ends it early. They're kept in the network's
JSON (web/src/fullflow/sequences.ts, which draws them and changes them), checked here when it's run, and run by
simulation/controls.py, as the run's script says (simulation/script.py, _sequences).

- A timer opens and closes a valve over time (or moves a throttle valve): rows, a CSV file, or a Yorg channel, sent with
  the run as the valve's command series (part.command).
- A link reads a value at a node or an edge, and what it does to its valve depends on the valve. Any valve: open and close
  as the reading crosses values (switch), or be held while it's past one (hold). A throttle valve besides: a PID or an LQR
  controller that holds the reading at a target, or a position for each reading (follow).
- A stop ends the run when a reading crosses a value.

A valve can have several, ranked by their order in the network's list: the first with something to say moves it. A steady
run is one operating point, with no time for them to act in: each valve is at its fixed position.
"""

import math
from typing import Annotated, Any, Literal

from pydantic import BaseModel, ConfigDict, Field, ValidationError

from ..simulation.spec import Runnable
from .schemas import MAX_SEQUENCES

MAX_ROWS = 200  # of a throttle valve's CdA by position, or a position for each reading
FASTEST = 10_000.0  # updates a second, at most
VALVES = ("valve", "gas_valve")
# What a run can read as it goes, by where (the web's sequences.ts, READINGS): a part's output, and its name.
READINGS = {
    "pressure": "pressure",
    "temperature": "temperature",
    "liquid_temperature": "liquid temperature",
    "gas_temperature": "gas temperature",
    "liquid_volume": "liquid volume",
    "mass_flow": "flow",
    "pressure_drop": "ΔP",
    "position": "position",
}

Number = Annotated[float, Field(allow_inf_nan=False)]
Seconds = Annotated[float, Field(ge=0, le=600, allow_inf_nan=False)]
Share = Annotated[float, Field(ge=0, le=1, allow_inf_nan=False)]
Way = Literal["above", "below"]
Row = tuple[Number, Share]


class SequenceIn(BaseModel):
    """One of a network's sequences, as it's kept (SI units): which of these it has depends on what it is."""

    model_config = ConfigDict(extra="ignore")

    id: Annotated[str, Field(min_length=1, max_length=64)]
    kind: Literal["timer", "link", "stop"]
    name: Annotated[str, Field(min_length=1, max_length=100)]
    source: str | None = None  # the part it reads
    reads: str = ""  # and what of it (READINGS)
    target: str | None = None  # the valve it moves
    does: Literal["switch", "hold", "pid", "lqr", "follow"] = "switch"
    # switch: opened and closed by the reading crossing a value, each after a delay
    open_way: Way = "below"
    open_at: Number | None = None
    open_delay: Seconds = 0.0
    close_way: Way = "above"
    close_at: Number | None = None
    close_delay: Seconds = 0.0
    cancels: bool = False
    # hold, and stop: past a value (and, a hold, until it's back past another), after a delay
    way: Way = "above"
    at: Number | None = None
    until: Number | None = None
    position: Share = 0.0
    delay: Seconds = 0.0  # a timer's too: how much later than its rows say
    until_delay: Seconds = 0.0
    # pid, and lqr
    setpoint: Number | None = None
    proportional: Number | None = None  # of the valve's travel, for each Pa (K, kg/s) it's off by
    integral: Number | None = None  # and each second that adds up
    derivative: Number | None = None  # and each Pa/s (K/s, kg/s²) it changes by
    rate: Annotated[float, Field(ge=0.1, le=FASTEST, allow_inf_nan=False)] = 100.0  # updates a second
    raises: bool = True  # whether opening the valve raises the reading
    # lqr's gains are worked out from these (runs.py, gains_job_of)
    tight: Annotated[float, Field(gt=0, allow_inf_nan=False)] | None = None  # how far off the reading may be
    effort: Annotated[float, Field(gt=0, le=1, allow_inf_nan=False)] = 0.1  # how far the valve may move for that
    # follow
    rows: list[Row] = Field(default_factory=list, max_length=MAX_ROWS)


def _positive(value: float | None) -> bool:
    return value is not None and value >= 0


class Refused(Exception):
    """A sequence can't be run: its words say which, and what to do (runs.py answers with them)."""


def _read_in(network: dict[str, Any]) -> list[SequenceIn]:
    listed = network.get("sequences") or []
    if not isinstance(listed, list) or len(listed) > MAX_SEQUENCES:
        raise Refused(f"A network can have up to {MAX_SEQUENCES} sequences")
    found = []
    for at, one in enumerate(listed):
        try:
            found.append(SequenceIn.model_validate(one))
        except ValidationError as error:
            first = error.errors()[0]
            name = one.get("name") if isinstance(one, dict) else None
            field = " ".join(str(part) for part in first["loc"]).replace("_", " ")
            raise Refused(f"{name or f'Sequence {at + 1}'}'s {field} can't be that: {first['msg']}") from None
    ids = [one.id for one in found]
    if len(set(ids)) < len(ids):
        raise Refused("Two sequences share an id")
    return found


def _reads(one: SequenceIn, checked: Runnable, solids: dict[str, Any], names: dict[str, str]) -> dict[str, str]:
    """What a link or a stop reads, checked: a part, and which of its outputs."""
    if one.source is None:
        raise Refused(f"Connect {one.name} to the node or edge it reads")
    node, edge = checked.nodes.get(one.source), checked.edges.get(one.source)
    if node is not None:
        # A tank with an ullage has its liquid's temperature and its gas's.
        ullage = node["type"] == "tank" and node["settings"]["mode"] == "ullage"
        can = [
            "pressure",
            *(("liquid_temperature", "gas_temperature", "liquid_volume") if ullage else ("temperature",)),
        ]
    elif edge is not None:
        can = ["mass_flow", "pressure_drop"]
        if edge["type"] in (*VALVES, "regulator", "relief_valve"):
            can.append("position")
    elif one.source in solids:
        can = ["temperature"]
    else:
        raise Refused(f"{one.name} reads {names.get(one.source, 'a part')}, which isn't one that's run")
    if one.reads not in can:
        said = READINGS.get(one.reads)
        whose = names.get(one.source, one.source)
        raise Refused(f"{one.name} can't read {whose}'s {said}" if said else f"Pick what {one.name} reads of {whose}")
    return {"part": one.source, "output": one.reads}


def _needed(one: SequenceIn, value: float | None, what: str) -> float:
    if value is None:
        raise Refused(f"Set {one.name}'s {what}")
    return value


def _switch(one: SequenceIn) -> dict[str, Any]:
    if one.open_at is None and one.close_at is None:
        raise Refused(f"Set when {one.name} opens its valve, or closes it")
    if one.open_at is not None and one.close_at is not None:
        if one.open_way == one.close_way:
            both = one.open_at == one.close_at
        else:
            above, below = (one.open_at, one.close_at) if one.open_way == "above" else (one.close_at, one.open_at)
            both = above <= below
        if both:
            raise Refused(
                f"{one.name} would open and close its valve at the same readings: leave a gap between where it opens and "
                "where it closes"
            )
    return {
        "opens": None if one.open_at is None else [one.open_way, one.open_at, one.open_delay],
        "closes": None if one.close_at is None else [one.close_way, one.close_at, one.close_delay],
        "cancels": one.cancels,
    }


def _hold(one: SequenceIn) -> dict[str, Any]:
    limit = _needed(one, one.at, "value to hold its valve past")
    until = limit if one.until is None else one.until
    if (until > limit) if one.way == "above" else (until < limit):
        raise Refused(
            f"{one.name} holds its valve {one.way} one value, so where it lets go has to be "
            f"{'lower' if one.way == 'above' else 'higher'}, or the same"
        )
    return {
        "way": one.way,
        "limit": limit,
        "until": until,
        "position": one.position,
        "delay": one.delay,
        "until_delay": one.until_delay,
        "cancels": one.cancels,
    }


def _controller(one: SequenceIn, series: dict[str, Any], length: float, most: int) -> dict[str, Any]:
    lqr = one.does == "lqr"
    if one.setpoint is None and f"{one.id}.target" not in series:
        raise Refused(f"Set the target {one.name} holds")
    gains = (one.proportional, one.integral, one.derivative)
    if lqr and (one.proportional is None or one.integral is None):
        raise Refused(f"Work out {one.name}'s gains first (its Work out gains button)")
    if all(not gain for gain in gains):
        raise Refused(f"Set {one.name}'s gains: with none, it never moves its valve")
    if not all(gain is None or _positive(gain) for gain in gains):
        raise Refused(f"{one.name}'s gains can't be below 0: say instead that opening its valve lowers what it reads")
    if length * one.rate > most:
        raise Refused(f"{one.name} would update more than {most} times in the run: make its rate slower")
    return {
        "does": "controller",
        "target": one.setpoint or 0.0,  # its series', where it has one
        "proportional": one.proportional or 0.0,
        "integral": one.integral or 0.0,
        "derivative": (one.derivative or 0.0) if not lqr else 0.0,
        "rate": one.rate,
        "raises": one.raises,
    }


def _rising(rows: list[Row], whose: str, what: str) -> list[list[float]]:
    if len(rows) < 2:
        raise Refused(f"{whose} needs two rows or more")
    if any(later[0] <= earlier[0] for earlier, later in zip(rows, rows[1:], strict=False)):
        raise Refused(f"{whose}: its {what} have to go up, row by row")
    return [list(row) for row in rows]


def curve_of(edge: dict[str, Any]) -> tuple[bool, list[list[float]] | None]:
    """Whether a drawn valve is a throttle valve, and its CdA by position (None: in proportion to it), as shares of its
    travel and of its full CdA."""
    throttle = edge.get("throttle")
    if not isinstance(throttle, dict):
        return False, None
    rows = throttle.get("curve")
    if not rows:
        return True, None
    whose = f"{edge['name']}'s CdA by position"
    if not isinstance(rows, list) or len(rows) > MAX_ROWS:
        raise Refused(f"{whose} can have up to {MAX_ROWS} rows")
    for row in rows:
        numbers = isinstance(row, list | tuple) and len(row) == 2
        if not numbers or not all(
            isinstance(one, int | float) and not isinstance(one, bool) and math.isfinite(one) and 0 <= one <= 1
            for one in row
        ):
            raise Refused(f"{whose}: each row is a position and a share of its CdA, from 0 to 100%")
    return True, _rising([(row[0], row[1]) for row in rows], whose, "positions")


def sequences_of(
    network: dict[str, Any],
    checked: Runnable,
    series: dict[str, Any],
    solids: dict[str, Any],
    length: float | None,
    most: int,
) -> dict[str, Any] | None:
    """What a run's job has of its network's sequences (None: it has none, nor a throttle valve): each valve's, ranked,
    with whether it's a throttle valve and its CdA by position; and what ends the run. Or Refused says what's wrong.
    series: what's sent with the run, by key; length: the run's (None: it's steady, so none of them act, and they may be
    unfinished); most: updates a controller may make in one."""
    names = {one["id"]: one["name"] for one in [*network.get("nodes", []), *network.get("edges", [])]}
    valves: dict[str, dict[str, Any]] = {}
    for edge in network.get("edges", []):
        if edge["id"] in checked.edges and edge.get("type") in VALVES:
            throttle, curve = curve_of(edge)
            if throttle:
                valves[edge["id"]] = {"throttle": True, "curve": curve, "ranked": []}
    if length is None:
        return {"valves": valves, "stops": []} if valves else None
    stops = []
    for one in _read_in(network):
        if one.kind == "stop":
            reads = _reads(one, checked, solids, names)
            at = _needed(one, one.at, "value to end the run at")
            stops.append({"name": one.name, "reads": reads, "way": one.way, "at": at, "delay": one.delay})
            continue
        if one.target is None:
            raise Refused(f"Connect {one.name} to the valve it moves")
        edge = checked.edges.get(one.target)
        if edge is None or edge["type"] not in VALVES:
            raise Refused(f"{one.name} is connected to {names.get(one.target, 'a part')}, which isn't a valve")
        valve = valves.setdefault(one.target, {"throttle": False, "curve": None, "ranked": []})
        made: dict[str, Any] = {"id": one.id, "name": one.name, "does": one.does}
        if one.kind == "timer":
            if any(other["does"] == "timer" for other in valve["ranked"]):
                raise Refused(f"{edge['name']} has two timers: only the first would ever move it. Delete one")
            if f"{one.target}.command" not in series:
                raise Refused(f"Give {one.name} its times")
            valve["ranked"].append({**made, "does": "timer", "delay": one.delay})
            continue
        made["reads"] = _reads(one, checked, solids, names)
        if one.does == "switch":
            made |= _switch(one)
        elif one.does == "hold":
            made |= _hold(one)
        elif not valve["throttle"]:
            raise Refused(
                f"{one.name} moves its valve part way, and {edge['name']} only opens and closes: make it a throttle valve"
            )
        elif one.does == "follow":
            made["rows"] = _rising(one.rows, f"{one.name}'s table", "readings")
        else:
            made |= _controller(one, series, length, most)
        valve["ranked"].append(made)
    for edge_id, valve in valves.items():
        # A command sent with no timer drawn (a network from before sequences, or a client of the API's): below the rest.
        if f"{edge_id}.command" in series and not any(one["does"] == "timer" for one in valve["ranked"]):
            valve["ranked"].append({"id": f"{edge_id}.command", "name": "its command", "does": "timer", "delay": 0.0})
    return {"valves": valves, "stops": stops} if valves or stops else None


def targets_of(network: dict[str, Any]) -> dict[str, str]:
    """The controllers whose target can be a series, by its key (id.target): each one's name."""
    listed = network.get("sequences")
    return {
        f"{one['id']}.target": str(one.get("name") or "A controller")
        for one in (listed if isinstance(listed, list) else [])
        if isinstance(one, dict) and one.get("id") and one.get("does") in ("pid", "lqr")
    }
