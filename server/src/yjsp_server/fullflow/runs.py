"""Running a network (for FullFlow's analysts, api.analyst_user): its fluid parts as a system model, run on the site's runner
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
from typing import Annotated, Any, Literal

from pydantic import BaseModel, Field, ValidationError

from ..errors import ApiError
from ..simulation import catalog
from ..simulation.jobs import window_job
from ..simulation.script import Unrunnable as ScriptUnrunnable
from ..simulation.script import script
from ..simulation.spec import DisplayIn, EdgeIn, PartIn, Runnable, SystemModelIn, runnable
from ..simulation.standalone import standalone
from . import library
from .schemas import check_network
from .sequences import Refused, SequenceIn, sequences_of, targets_of

MAX_DURATION = 600.0  # simulated seconds in one run, as Yorg's
MAX_STEPS = 200_000
MAX_POINTS = 100_000  # in one series
FOLLOWED = ("boundary", "command")  # the links a series can set: what a part follows, or a valve's command
MAX_KNOBS = 8  # a fit's: each costs a run per try
MAX_ANCHORS = 200
MAX_TOGETHER = 200  # the parts one knob turns, past its first
# The knob an anchored edge moves: its CdA, or, for those with none, a line's fittings' K (friction and fittings' losses),
# a pump's shutoff head, a turbine's flow parameter, a nozzle's throat area (web:
# measured.ts, EDGE_KNOBS).
EDGE_KNOB = {
    "line": "loss_coefficient",
    "gas_line": "loss_coefficient",
    "pump": "shutoff_head",
    "turbine": "flow_parameter",
    "nozzle": "throat_area",
}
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
    dt: float = Field(default=0.01, ge=0.00001, le=1.0)
    rtol: float = Field(default=1e-6, ge=1e-10, le=0.1)
    # Every gas's properties (Properties > Models): None in a network from before it had them, whose tanks and gas
    # supplies each have their own.
    gas_model: Literal["real", "ideal"] | None = None
    # Whether liquid nodes hold compressed liquid (Properties > Models), so a fast valve makes a pressure wave; and
    # where they then start: from the steady solution, or at their own pressures (Properties > Solver).
    compressible: bool = False
    start_from: Literal["steady", "typed"] = "steady"
    # Whether its pure fluids can be liquid, vapor, or both at once (Properties > Models), which needs its liquids to
    # compress; and how much of one that boils on its way flows through a valve, an orifice, or an injector: Dyer's model,
    # or homogeneous equilibrium (simulation/twophase.py).
    two_phase: bool = False
    two_phase_flow: Literal["dyer", "equilibrium"] = "dyer"

    # Whether a node of a liquid under its own gas can keep them apart (Properties > Models), each at a temperature of its
    # own, as each such node's Non-mixed tank says.
    unmixed_tanks: bool = False

    @property
    def boils(self) -> bool:
        return self.two_phase and self.compressible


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
    """A setting a fit turns; also: other parts whose setting of that key turns with it, as one knob (the lines between a
    segmentized node's segments, or the heat edges to them)."""

    part: str = Field(max_length=64)
    key: str = Field(max_length=40)
    also: list[Annotated[str, Field(max_length=64)]] = Field(default_factory=list, max_length=MAX_TOGETHER)


class NetworkRunIn(BaseModel):
    network: dict[str, Any]
    series: dict[str, SeriesIn] = Field(default_factory=dict, max_length=400)  # by part id.link (p1.pressure)
    anchors: list[AnchorIn] = Field(default_factory=list, max_length=MAX_ANCHORS)


class ScriptIn(NetworkRunIn):
    """A script asked for: as the server runs it, or, standalone, with all it needs besides FullFlow in it."""

    standalone: bool = False


class NetworkFitIn(NetworkRunIn):
    """A fit: the knobs to turn (settings marked tunable), until the model best matches what was measured."""

    knobs: list[KnobIn] = Field(min_length=1, max_length=MAX_KNOBS)


class NetworkGainsIn(NetworkRunIn):
    """An LQR controller's gains to work out: which sequence is it, and how long to watch what it reads answer its valve
    (seconds; at most the run's length)."""

    sequence: str = Field(min_length=1, max_length=64)
    length: float = Field(default=1.0, gt=0, le=60.0)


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


# --- what a node holds ------------------------------------------------------------------------------------------
# A fluid node has no type to pick: it holds fluids (its concentration: each a fluid and its fraction, by mass or by
# volume), and the web app runs it as the catalog's part that holds them (web/src/fullflow/network.ts, settle): inside
# the network, a tank with an ullage (a liquid and a gas: the liquid at the bottom), a gas junction (a gas), or a
# junction (a liquid, which doesn't compress unless the network says it does, compressible_of: its volume is of the
# liquid whose temperature what flows in changes); at its boundary, an outlet (where the edges point only into it), a gas supply (a gas), or a tank at a fixed pressure (a
# liquid). Which it is changes nothing it's asked for or can do: each holds its pressure and its temperature, constant
# or over time, and gives what flows out of it at that temperature, whichever way its edges point. What it holds is
# filled in here, as the catalog's part takes it: a user-defined liquid as FullFlow's Custom one, and a tank's liquid at
# the start from its fractions.


def _held_fluid(ref: Any, team: dict[str, dict[str, Any]], name: str) -> tuple[str, str, dict[str, Any]]:
    """A fluid a node holds, by reference: whether it's a liquid or a gas, what it's called, and the settings it gives
    the part it's in."""
    kind, _, what = str(ref).partition(":")
    if kind == "liquid" and what in catalog.LIQUIDS and what != "Custom":
        return "liquid", what, {"fluid": what}
    if kind == "gas" and what in catalog.GASES:
        return "gas", what, {"gas": what}
    entry = team.get(str(ref)) if kind == "user" else None
    if entry is None:
        raise Unrunnable(f"{name} holds a fluid that's gone (someone deleted it): pick another in its concentration")
    if entry["kind"] == "liquid":
        kept = {key: entry["properties"].get(key) for key in ("density", "vapor_pressure", "viscosity")}
        settings = {"fluid": "Custom", **{key: value for key, value in kept.items() if value is not None}}
        return "liquid", entry["name"], settings
    if entry["kind"] == "gas":
        raise Unrunnable(f"{name} holds {entry['name']}, a user-defined gas: FullFlow doesn't run those yet")
    raise Unrunnable(f"{name} holds {entry['name']}, which is a material, not a fluid")


def made_of(part: dict[str, Any], team: dict[str, dict[str, Any]], boils: bool = False) -> dict[str, Any]:
    """A fluid node with what it holds filled into its settings, as the catalog's part it runs as takes it; a node
    typed by hand (in a network from before nodes held fluids) as it is. boils: whether its fluids can (two-phase flow),
    so a tank of a liquid and its own gas holds them where it boils."""
    mix = part.get("mix")
    if not isinstance(mix, dict):
        return part
    name, rows = part["name"], mix.get("rows")
    if not isinstance(rows, list) or not rows:
        raise Unrunnable(f"Pick what {name} holds: add a fluid to its concentration")
    liquids: list[tuple[str, dict[str, Any], float]] = []
    gases: list[tuple[str, dict[str, Any], float]] = []
    for row in rows:
        fraction = row.get("x") if isinstance(row, dict) else None
        if not isinstance(row, dict) or not row.get("fluid"):
            raise Unrunnable(f"Pick each fluid in {name}'s concentration")
        if not isinstance(fraction, int | float) or isinstance(fraction, bool) or not 0 <= fraction <= 1:
            raise Unrunnable(f"Give each fluid in {name}'s concentration a fraction from 0 to 1")
        phase, called, gives = _held_fluid(row["fluid"], team, name)
        (liquids if phase == "liquid" else gases).append((called, gives, float(fraction)))
    total = sum(one[2] for one in [*liquids, *gases])
    if abs(total - 1.0) > 1e-6:
        raise Unrunnable(f"{name}'s concentration adds up to {total:g}: make its fractions add up to 1")
    if len(liquids) > 1:
        raise Unrunnable(f"{name} holds two liquids: FullFlow runs one liquid in a node, for now")
    if len(gases) > 1:
        raise Unrunnable(f"{name} holds a mix of gases: FullFlow runs one gas in a node, for now")
    settings = dict(part.get("settings", {}))
    kind = part.get("type")
    if kind == "tank":
        if not liquids:
            raise Unrunnable(f"{name} holds no liquid, so it can't be a tank")
        settings.update(liquids[0][1])
        if settings.get("mode") == "ullage":
            if not gases:
                raise Unrunnable(f"{name} holds no gas, so it has no ullage")
            settings.update(gases[0][1])
            apart = settings.get("mixing") == "apart"
            if not apart or settings.get("gas_temperature") is None:
                settings["gas_temperature"] = settings.get("temperature", 293.15)  # one temperature for all it holds
            settings["liquid_volume"] = _liquid_volume(name, settings, liquids[0], gases[0], mix.get("basis"), boils)
    elif kind == "source":
        if not gases:
            raise Unrunnable(f"{name} holds no gas, so it can't supply one")
        settings.update(gases[0][1])
    # Every fluid node has a volume, a pressure, and a temperature; the part it runs as reads those it has (what's at a
    # boundary has no volume, and a liquid junction's starting pressure is settled by the pressures around it).
    known = catalog.BY_TYPE.get(str(kind))
    if known is not None:
        settings = {key: value for key, value in settings.items() if any(one.key == key for one in known.settings)}
    # What it says it holds, by phase: a gas path with no supply and no ullage carries what its nodes hold.
    holds = {"gas": gases[0][0] if gases else None, "liquid": liquids[0][0] if liquids else None}
    return {**part, "settings": settings, "holds": holds}


def _in_network(part: dict[str, Any], run: RunSettingsIn) -> dict[str, Any]:
    """A part with every setting it has in a network, those not set at a network's defaults (catalog.NETWORK_DEFAULTS),
    and no wall around its gas; its gas's properties the network's, where its Properties have them."""
    given = part.get("settings", {})
    known = {one.key for one in catalog.BY_TYPE[part["type"]].settings}
    settings = catalog.network_settings(part["type"], given)
    if run.gas_model is not None and "gas_model" in settings:
        settings["gas_model"] = run.gas_model
    # One it doesn't have stays, for the model's check to refuse.
    # A blank one is left out, for it to say what to set.
    settings = {key: value for key, value in settings.items() if value is not None}
    return {**part, "settings": {**{key: value for key, value in given.items() if key not in known}, **settings}}


def _apart(part: dict[str, Any]) -> None:
    """Unrunnable if a tank can't keep its liquid and the gas over it apart: they're one fluid, one that boils, whose
    gas starts as gas."""
    settings = part["settings"]
    if part["type"] != "tank" or settings.get("mode") != "ullage" or settings.get("mixing") != "apart":
        return
    name, fluid = part["name"], settings["fluid"]
    if fluid != settings["gas"]:
        raise Unrunnable(
            f"{name} holds {fluid if fluid != 'Custom' else 'a liquid'} under {settings['gas']}: a non-mixed tank is a "
            "liquid under its own gas. Turn Non-mixed tank off for it"
        )
    if fluid not in catalog.BOILS:
        raise Unrunnable(f"{name}: a non-mixed tank of {fluid} can't be run. Turn Non-mixed tank off for it")
    if settings.get("gas_model") == "ideal":
        raise Unrunnable(f"{name} is a non-mixed tank, which needs real gases (Properties > Models)")
    pressure, temperature = float(settings["pressure"]), float(settings["gas_temperature"])
    boiling = library.boiling_pressure(fluid, temperature)
    if boiling is not None and pressure > boiling * 1.001:
        raise Unrunnable(
            f"{name}'s gas would be liquid at its start: at {temperature:g} K, {fluid} is gas up to "
            f"{boiling / 1e5:.4g} bar. Start its gas warmer, or its pressure lower"
        )


def _filled_in(part: dict[str, Any]) -> None:
    """Unrunnable if a setting a network has no default for is blank (a CdA, a roughness): nothing's taken for it."""
    now = catalog.settings_of(part["type"], part["settings"])
    for setting in catalog.IN_NETWORK[part["type"]].settings:
        blank = setting.key not in part["settings"] and setting.default is None and not setting.optional
        if blank and catalog.applies(setting.only_when, now):
            raise Unrunnable(f"Set {part['name']}'s {catalog.in_words(setting.label)}")


def _warmed(checked: Runnable, parts: list[dict[str, Any]], given: dict[str, dict[str, Any]]) -> None:
    """Each liquid node with no temperature of its own (typed by hand, in a network from before every node had one) at
    its tank's."""
    for part in parts:
        tank = checked.liquid_of.get(part["id"])
        if part["type"] in ("junction", "outlet") and tank is not None and "temperature" not in given[part["id"]]:
            checked.nodes[part["id"]]["settings"]["temperature"] = checked.nodes[tank]["settings"]["temperature"]


def _liquid_volume(
    name: str,
    settings: dict[str, Any],
    liquid: tuple[str, dict[str, Any], float],
    gas: tuple[str, dict[str, Any], float],
    basis: Any,
    boils: bool = False,
) -> float:
    """How much of a tank's volume its liquid fills at the start (m³), from its fractions: by volume, as they are; by
    mass, through each one's density at the tank's pressure and temperature."""
    now = catalog.settings_of("tank", settings)
    volume, x_liquid, x_gas = float(now["volume"]), liquid[2], gas[2]
    if basis != "mass":
        return volume * x_liquid / (x_liquid + x_gas)
    pressure, temperature = float(now["pressure"]), float(now["temperature"])
    try:
        if now["mixing"] == "apart" and now["fluid"] == now["gas"] and now["fluid"] in catalog.BOILS:
            rho_liquid = library.boiling_densities(now["fluid"], temperature)[0]
            rho_gas = library.gas_density(now["gas"], True, pressure, float(now["gas_temperature"]))
        elif boils and now["fluid"] == now["gas"] and now["fluid"] in catalog.BOILS:
            rho_liquid, rho_gas = library.boiling_densities(now["fluid"], temperature)
        else:
            rho_liquid = (
                float(now["density"])
                if now["fluid"] == "Custom"
                else library.liquid_density(now["fluid"], pressure, temperature)
            )
            rho_gas = library.gas_density(now["gas"], now.get("gas_model", "real") == "real", pressure, temperature)
    except Exception as error:  # ThermoProp's, past its range: say which node, and what it said
        raise Unrunnable(f"{name}'s fluids have no density at its pressure and temperature: {error}") from None
    liquid_part, gas_part = x_liquid / rho_liquid, x_gas / rho_gas
    return volume * liquid_part / (liquid_part + gas_part)


# --- the solids ---------------------------------------------------------------------------------------------------
# A network's solids (web/src/fullflow/solids.ts) aren't the catalog's parts: they go into the run's job beside its
# system model, as FullFlow's own Solid, Conduction, Convection, and Radiation (simulation/script.py writes them). A solid
# node inside the network holds heat (its temperature solved for, from its mass and its material's specific heat at its
# starting temperature), with a heat source; one at the boundary holds a temperature. A heat edge moves heat between a
# solid and another solid (conduction, through the two materials' conductivities, in series: each half the distance) or
# a fluid node (convection, by a coefficient given or one of FullFlow's correlations; radiation). Heat into
# a fluid node warms its gas where the run keeps its gas's energy (a gas junction's, a tank's ullage); a liquid, a
# boundary, and a node whose pressure is held stay at their temperature.

HEAT_KINDS = ("conduction", "convection", "radiation")
NATURAL = ("VerticalPlateConvection", "HorizontalPlateConvection")  # correlations from the fluid's properties alone
NATURAL_ALIASES = {  # FullFlow 6.0 removed NaturalConvection and ChurchillChu; both stand for VerticalPlateConvection
    "NaturalConvection": "VerticalPlateConvection",
    "ChurchillChu": "VerticalPlateConvection",
}
# These need a flow past the solid too, along a tube: a segmentized node's, from each segment to the next, or, for a node in
# one piece, the average of what flows into it and out of it, through a tube of the heat edge's diameter.
FLOWING = ("Gnielinski", "Petukhov", "SiederTate", "DittusBoelter", "Boiling")
ROUGH = ("Gnielinski", "Petukhov")  # and these read its friction factor, which its roughness makes
# And these, more than a run has: why not, in words.
UNREAD = {
    "Miropolskii": "is for a film of vapor alone, one part of what Boiling (two-phase flow's) covers",
    "Bartz": "needs a chamber's combustion gas, which FullFlow doesn't have yet",
}


# --- segments --------------------------------------------------------------------------------------------------------
# A node cut into segments in the web app (Auto Segmentize, web/src/fullflow/segments.ts) comes here as its segments and the
# edges between them, each saying which it is ("segment"): of which node (of), a segment or an edge between two (kind),
# which one (index, from 1), and out of how many segments (count). They run as any parts do, but for what's between two: a
# solid's conduction goes through its own section, and a fluid's flow says how fast it passes the solid it touches.


def segment_of(part: dict[str, Any]) -> dict[str, Any] | None:
    """Which segment of a node (or edge between two) a part is, or None for one that isn't."""
    found = part.get("segment")
    if not isinstance(found, dict) or found.get("kind") not in ("segment", "edge"):
        return None
    numbers = (found.get("index"), found.get("count"))
    if not isinstance(found.get("of"), str) or not all(type(one) is int and one >= 1 for one in numbers):
        return None
    return found


def _past(network: dict[str, Any], node: dict[str, Any]) -> dict[str, Any] | None:
    """The line whose flow passes a segment of a fluid node: to the next segment, or, for the last, from the one before
    it. None: the node isn't cut into segments."""
    mine = segment_of(node)
    if mine is None or mine["kind"] != "segment":
        return None
    index = min(mine["index"], mine["count"] - 1)
    for edge in network.get("edges", []):
        found = segment_of(edge)
        if found and (found["of"], found["kind"], found["index"]) == (mine["of"], "edge", index):
            return edge
    return None


def _number(
    part: dict[str, Any], key: str, label: str, most: float | None = None, otherwise: float | None = None
) -> float:
    """A solid part's number, set and more than 0 (and at most `most`), or Unrunnable says what to set."""
    value = part.get("settings", {}).get(key, otherwise)
    if not isinstance(value, int | float) or isinstance(value, bool) or not math.isfinite(value):
        raise Unrunnable(f"Set {part['name']}'s {label}")
    if value <= 0 or (most is not None and value > most):
        limit = f" and at most {most:g}" if most is not None else ""
        raise Unrunnable(f"{part['name']}'s {label} has to be more than 0{limit}")
    return float(value)


def _roughness(edge: dict[str, Any]) -> float:
    """A heat edge's tube's absolute roughness, m: 0 (smooth) or more."""
    value = edge.get("settings", {}).get("roughness")
    if not isinstance(value, int | float) or isinstance(value, bool) or not 0.0 <= value <= 0.01:
        raise Unrunnable(f"Set {edge['name']}'s absolute roughness, from 0 (smooth) to 0.01 m")
    return float(value)


def _series(key: str, name: str, label: str, series: SeriesIn) -> tuple[array, array]:
    if len(series.t) != len(series.v):
        raise Unrunnable(f"{name}'s {label} has {len(series.t)} times but {len(series.v)} values")
    if not all(math.isfinite(one) for one in [*series.t, *series.v]):
        raise Unrunnable(f"{name}'s {label} has a value that isn't a number")
    if any(later < earlier for earlier, later in zip(series.t, series.t[1:], strict=False)):
        raise Unrunnable(f"{name}'s {label}: its times have to go up, row by row")
    return array("d", series.t), array("d", series.v)


def thermal_of(
    network: dict[str, Any],
    body: NetworkRunIn,
    team: dict[str, dict[str, Any]],
    fluid_nodes: dict[str, dict[str, Any]],
    boils: bool = False,
) -> tuple[dict[str, Any] | None, dict[str, tuple[array, array]]]:
    """A network's solids as a run's job has them (None: it has none), and the series they follow by part.link (a
    solid's heat source, a solid boundary's temperature); or Unrunnable says what keeps them from running.
    fluid_nodes: the network's fluid nodes, by id, as they're run; boils: whether their fluids can (two-phase flow), so
    a wall may be chilled a long way, with its specific heat as it is at each temperature on the way."""
    nodes = {one["id"]: one for one in network.get("nodes", []) if one.get("domain") == "thermal"}
    edges = [one for one in network.get("edges", []) if one.get("domain") == "thermal"]
    if not nodes and not edges:
        return None, {}
    inputs: dict[str, tuple[array, array]] = {}
    for key, series in body.series.items():
        part_id, _, link = key.partition(".")
        node = nodes.get(part_id)
        if node is None:
            continue
        if link != "temperature" and (link != "heat" or node.get("role") == "boundary"):
            raise Unrunnable(f"{node['name']} has no {link} to set over time, or to measure")
        inputs[key] = _series(key, node["name"], "heat source" if link == "heat" else "temperature", series)
    picked = set(network.get("materials", []))
    solids: dict[str, dict[str, Any]] = {}
    for node_id, node in nodes.items():
        name, settings = node["name"], node.get("settings", {})
        if node.get("role") == "boundary":
            followed = f"{node_id}.temperature" in inputs
            temperature = settings.get("temperature")
            if not followed:
                temperature = _number(node, "temperature", "temperature")
            elif not isinstance(temperature, int | float):
                temperature = float(inputs[f"{node_id}.temperature"][1][0])
            solids[node_id] = {"name": name, "boundary": True, "temperature": float(temperature)}
            continue
        material = settings.get("material")
        if not isinstance(material, str) or not material:
            raise Unrunnable(f"Pick {name}'s material")
        if material not in picked:
            raise Unrunnable(f"{name}'s material isn't one of the network's: pick it in Properties > Materials")
        temperature = _number(node, "temperature", "temperature")
        try:
            made = library.material_at(material, team, temperature)
        except KeyError:
            raise Unrunnable(f"{name}'s material is gone (someone deleted it): pick another") from None
        except library.NoProperty as error:
            raise Unrunnable(f"{name}: {error}") from None
        if isinstance(settings.get("mass"), int | float):
            mass = _number(node, "mass", "mass")
        elif isinstance(settings.get("volume"), int | float):
            mass = _number(node, "volume", "volume") * made["density"]
        else:
            raise Unrunnable(f"Set {name}'s mass or its volume")
        heat = settings.get("heat", 0.0)
        if not isinstance(heat, int | float) or isinstance(heat, bool) or not math.isfinite(heat):
            raise Unrunnable(f"{name}'s heat source isn't a number")
        solids[node_id] = {
            "name": name,
            "boundary": False,
            "temperature": temperature,
            "mass": mass,
            "material": made["name"],
            "specific_heat": made["specific_heat"],
            "conductivity": made["conductivity"],
            "heat": float(heat),
            "volume": mass / made["density"],
            **({"specific_heats": library.specific_heats(material, team)} if boils else {}),
            # A thermocouple's, compared with its temperature (compared_of).
            "measured": f"{node_id}.temperature" in inputs,
        }
    names = {one["id"]: one["name"] for one in network.get("nodes", [])}
    drawn = {one["id"]: one for one in network.get("nodes", [])}
    heat_edges: dict[str, dict[str, Any]] = {}
    for edge in edges:
        name = edge["name"]
        ends = []
        for end, said in (("source", "first"), ("target", "second")):
            attach = edge.get(end)
            if not isinstance(attach, dict):
                raise Unrunnable(f"Connect {name}'s {said} end to a node")
            ends.append(attach["node"])
        a, b = ends if ends[0] in solids else ends[::-1]
        if a not in solids:
            raise Unrunnable(f"{name} needs a solid at one end at least")
        if b not in solids and b not in fluid_nodes:
            raise Unrunnable(f"{name} is connected to {names.get(b, b)}, which isn't a node that's run")
        boundary = next((one for one in (a, b) if one in solids and solids[one]["boundary"]), None)
        other = b if boundary == a else a
        if boundary is not None and not (other in solids and not solids[other]["boundary"]):
            raise Unrunnable(
                f"{solids[boundary]['name']} is a solid boundary: it connects only to solids inside the network"
            )
        kind = edge.get("type")
        both = b in solids
        if kind not in HEAT_KINDS:
            raise Unrunnable(f"Pick {name}'s type")
        if (kind == "conduction") != both:
            raise Unrunnable(
                f"{name}: conduction is between two solids"
                if kind == "conduction"
                else f"{name}: {kind} is between a solid and a fluid"
            )
        made: dict[str, Any] = {
            "name": name,
            "kind": kind,
            "a": a,
            "b": b,
            "forward": edge["source"]["node"] == a,  # its heat, as reported, goes from its first node to its second
        }
        if kind == "conduction" and edge.get("settings", {}).get("through") == "solid" and "volume" in solids[a]:
            # Between two segments of a solid: through its own section, its volume over its length.
            made["area"] = solids[a]["volume"] / _number(edge, "length", "distance")
        else:
            made["area"] = _number(edge, "area", "area")
        if kind == "conduction":
            made["length"] = _number(edge, "length", "distance")
            conductivities = [solids[one]["conductivity"] for one in (a, b) if not solids[one]["boundary"]]
            made["conductivity"] = len(conductivities) / sum(1.0 / one for one in conductivities)
        elif kind == "radiation":
            made["view_factor"] = _number(edge, "view_factor", "view factor", most=1.0, otherwise=1.0)
            made["emissivity_solid"] = _number(edge, "emissivity_solid", "solid's emissivity", most=1.0)
            made["emissivity_fluid"] = _number(edge, "emissivity_fluid", "fluid's emissivity", most=1.0)
        else:
            correlation = edge.get("settings", {}).get("correlation", "user")
            correlation = NATURAL_ALIASES.get(correlation, correlation)
            made["correlation"] = correlation
            if correlation == "user":
                made["coefficient"] = _number(edge, "coefficient", "convection coefficient")
            elif correlation in NATURAL:
                made["characteristic_length"] = _number(edge, "characteristic_length", "characteristic length")
                if correlation == "HorizontalPlateConvection":
                    faces_up = edge.get("settings", {}).get("faces_up", "yes")
                    if faces_up not in ("yes", "no"):
                        raise Unrunnable(f"{name}: faces_up must be yes or no")
                    made["faces_up"] = faces_up
            elif correlation in FLOWING:
                if correlation == "Boiling" and not boils:
                    raise Unrunnable(
                        f"{name}'s boiling correlation needs a fluid that can boil: turn on Two-phase flow (Properties > "
                        "Models), or use another"
                    )
                line = _past(network, drawn[b])
                if line is not None:
                    made["flow"] = line["id"]
                    made["hydraulic_diameter"] = _number(line, "diameter", "inner diameter")
                else:  # the flow along the whole node, through the tube the heat edge says it is
                    made["hydraulic_diameter"] = _number(edge, "diameter", "inner diameter")
                    if correlation in ROUGH:
                        made["roughness"] = _roughness(edge)
            elif correlation in UNREAD:
                raise Unrunnable(
                    f"{name}: FullFlow's {correlation} correlation {UNREAD[correlation]}: give its coefficient, or use "
                    "another"
                )
            else:
                raise Unrunnable(f"{name}'s coefficient can't come from {correlation}")
        if not both:
            temperature = network_temperature(network, b)
            if temperature is not None:
                made["fluid_temperature"] = temperature
        heat_edges[edge["id"]] = made
    return {"solids": solids, "edges": heat_edges}, inputs


def network_temperature(network: dict[str, Any], node_id: str) -> float | None:
    """A fluid node's temperature as the network has it (its setting), for a heat edge to read where the run has none
    of its own: a junction's liquid, an outlet's."""
    node = next((one for one in network.get("nodes", []) if one["id"] == node_id), None)
    value = (node or {}).get("settings", {}).get("temperature")
    return float(value) if isinstance(value, int | float) and not isinstance(value, bool) else None


def model_of(
    body: NetworkRunIn, team: dict[str, dict[str, Any]] | None = None
) -> tuple[Runnable, dict[str, tuple[array, array]], RunSettingsIn, dict[str, Any] | None]:
    """A network as a checked system model of its fluid parts (custom and electric parts are drawn, not run), the
    series it follows by part.link, how it runs, and its solids (thermal_of; None: it has none); or Unrunnable (or
    BadModel, from the model's checks) says what keeps it from running. team: the team's gases, liquids, and
    materials, by reference (library.team_entries), which its nodes may hold and its solids be made of."""
    network = body.network
    check_network(network)
    settings = settings_of(network)
    nodes = [node for node in network.get("nodes", []) if _fluid(node)]
    edges = [edge for edge in network.get("edges", []) if _fluid(edge)]
    if not nodes and not edges and not any(one.get("domain") == "thermal" for one in network.get("nodes", [])):
        raise Unrunnable("There's nothing to run: put fluid or solid parts on the network, and connect them")
    names = {part["id"]: part["name"] for part in [*network.get("nodes", []), *network.get("edges", [])]}
    fluid_nodes = {node["id"] for node in nodes}
    links: dict[str, dict[str, str]] = {}
    for key, series in body.series.items():
        part_id, _, link = key.partition(".")
        links.setdefault(part_id, {})[link] = series.name
    parts: list[dict[str, Any]] = []
    given: dict[str, dict[str, Any]] = {}  # what each part's settings are, before a network's defaults fill them in
    for part in [*nodes, *edges]:
        if not settings.unmixed_tanks and part.get("settings", {}).get("mixing"):
            part = {**part, "settings": {**part["settings"], "mixing": "mixed"}}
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
        made = made_of(part, team or {}, settings.boils) if kind.kind == "node" else part
        given[part["id"]] = made.get("settings", {})
        parts.append(_in_network(made, settings))
        _filled_in(parts[-1])
        _apart(parts[-1])
    known = {part["id"]: part for part in parts}
    thermal, inputs = thermal_of(
        network, body, team or {}, {one["id"]: one for one in parts if one["id"] in fluid_nodes}, settings.boils
    )
    solid = set(thermal["solids"]) if thermal else set()
    targets = targets_of(network)
    for key, series in body.series.items():
        part_id, _, link_key = key.partition(".")
        part = known.get(part_id)
        if part_id in solid:
            continue  # thermal_of's
        if key in targets:  # a controller's, which moves a valve (sequences.py)
            inputs[key] = _series(key, targets[key], "target", series)
            continue
        if part is None:
            raise Unrunnable(f"A boundary value is for {names.get(part_id, part_id)}, which isn't a fluid part to run")
        link = next((one for one in catalog.IN_NETWORK[part["type"]].links if one.key == link_key), None)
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

    try:
        model = SystemModelIn(
            nodes=[PartIn(**shape(part)) for part in parts if catalog.BY_TYPE[part["type"]].kind == "node"],
            edges=[
                EdgeIn(**shape(part), source=part["source"]["node"], target=part["target"]["node"])
                for part in parts
                if catalog.BY_TYPE[part["type"]].kind == "edge"
            ],
            display=DisplayIn(gauge=False),  # FullFlow shows pressures absolute only
        )
    except ValidationError as error:
        first = error.errors()[0]
        raise Unrunnable(
            f"The network can't be run: {'.'.join(str(one) for one in first['loc'])} {first['msg']}"
        ) from None
    if settings.mode == "transient" and settings.length / settings.dt > MAX_STEPS:
        raise Unrunnable(f"That's more than {MAX_STEPS} time steps: make the time step longer, or the run shorter")
    # Solids alone are a model of their own: no fluid to check.
    holding = {part["id"]: part["holds"]["gas"] for part in parts if part.get("holds", {}).get("gas")}
    held = {part["id"]: part["holds"]["liquid"] or part["holds"]["gas"] for part in parts if part.get("holds")}
    two_phase = held if settings.boils else None
    checked = Runnable(nodes={}, edges={}) if not parts and thermal else runnable(model, holding, two_phase)
    for edge in thermal["edges"].values() if thermal else ():
        if edge.get("correlation") == "Boiling" and edge["b"] not in checked.boils_of:
            raise Unrunnable(
                f"{edge['name']}'s boiling correlation needs a fluid that can boil, which {names[edge['b']]} doesn't hold: "
                "use another"
            )
    if settings.gas_model is not None:
        checked.gas_model_of = dict.fromkeys(checked.gas_model_of, settings.gas_model)
    _warmed(checked, parts, given)
    _thick(network, checked, team or {})
    return checked, inputs, settings, thermal


def _user_liquid(node: dict[str, Any], team: dict[str, dict[str, Any]]) -> dict[str, Any] | None:
    """The user-defined liquid a node holds, or None."""
    entries = [team.get(str(row.get("fluid"))) for row in (node.get("mix") or {}).get("rows", [])]
    return next((one for one in entries if one is not None and one["kind"] == "liquid"), None)


def _thick(network: dict[str, Any], checked: Runnable, team: dict[str, dict[str, Any]]) -> None:
    """Unrunnable if a line carries a user-defined liquid with no viscosity, which its friction is worked out from."""
    drawn = {one["id"]: one for one in network.get("nodes", [])}
    for edge in checked.edges.values():
        if edge["type"] != "line" or edge["id"] in checked.boils_of:
            continue
        tank = checked.liquid_of[edge["id"]]
        settings = checked.nodes[tank]["settings"]
        if settings["fluid"] == "Custom" and settings.get("viscosity") is None:
            entry = _user_liquid(drawn[tank], team)
            raise Unrunnable(
                f"{entry['name'] if entry else 'The liquid in ' + drawn[tank]['name']} has no viscosity, which "
                f"{edge['name']}'s friction is worked out from: give it one (User-defined)"
            )


def compressible_of(
    body: NetworkRunIn, checked: Runnable, settings: RunSettingsIn, team: dict[str, dict[str, Any]] | None = None
) -> dict[str, Any] | None:
    """What a run whose liquids compress needs besides its model (None: they don't, or it's steady, which comes out the
    same): where its liquid nodes start, each one's own pressure, and each user-defined liquid's bulk modulus, by the
    node whose liquid it is; or Unrunnable says what's missing."""
    junctions = [
        one for one in checked.nodes.values() if one["type"] == "junction" and one["id"] not in checked.boils_of
    ]
    if not settings.compressible or settings.mode == "steady" or not junctions:
        return None
    drawn = {one["id"]: one for one in body.network.get("nodes", [])}
    pressures = {
        one["id"]: _number(drawn[one["id"]], "pressure", "pressure at the start (its liquid compresses)")
        for one in junctions
    }
    stiffness: dict[str, float] = {}
    for tank in sorted({checked.liquid_of[one["id"]] for one in junctions}):
        if checked.nodes[tank]["settings"]["fluid"] != "Custom":
            continue
        entry = _user_liquid(drawn[tank], team or {})
        value = entry["properties"].get("bulk_modulus") if entry else None
        if value is None:
            raise Unrunnable(
                f"{entry['name'] if entry else 'The liquid in ' + drawn[tank]['name']} has no bulk modulus, so it can't "
                "compress: give it one (User-defined), or turn Compressible liquids off (Properties > Models)"
            )
        stiffness[tank] = float(value)
    return {"start": settings.start_from, "pressures": pressures, "bulk_modulus": stiffness}


LOSSLESS = 1e-3  # of its pressure: the most a segmentized gas node may lose to friction, to run as lossless
CHOKED = 0.73  # ṁ √(R T) / (P A) of choked flow, at most (a monatomic gas's: the most of any)


def _opening(edge: dict[str, Any]) -> float | None:
    """The most area a gas edge passes gas through (m²), or None where its settings don't say."""
    settings = edge["settings"]
    if edge["type"] == "gas_line":
        return math.pi * float(settings["diameter"]) ** 2 / 4
    found = next((settings[key] for key in ("cda", "throat_area", "flow_parameter") if settings.get(key)), None)
    return None if found is None else float(found)


def _choked_reynolds(gas: str, temperature: float, flux: float, diameter: float) -> float:
    """A gas's Reynolds number along a tube at a flux (kg/s·m²), as an ideal gas."""
    from thermoprop import IdealGas  # noqa: PLC0415 (slow: only when it's wanted)

    held = IdealGas(gas, "mass", pressure=catalog.ATMOSPHERE, temperature=temperature)
    return flux * diameter / float(held.dynamic_viscosity)


def _gas_constant(gas: str) -> float:
    from thermoprop import IdealGas  # noqa: PLC0415 (slow: only when it's wanted)

    return 8.314462618 / float(IdealGas(gas, "mass", pressure=catalog.ATMOSPHERE, temperature=300.0).molar_mass)


def _crossing(gas: str, temperature: float, length: float) -> float:
    """How long sound takes to go so far through a gas (s), as an ideal gas."""
    from thermoprop import IdealGas  # noqa: PLC0415 (slow: only when it's wanted)

    held = IdealGas(gas, "mass", pressure=catalog.ATMOSPHERE, temperature=temperature)
    return length / math.sqrt(float(held.gamma) * 8.314462618 / float(held.molar_mass) * temperature)


def lossless_of(
    body: NetworkRunIn, checked: Runnable, settings: RunSettingsIn, anchors: list[dict[str, Any]], pins: list[dict]
) -> list[dict[str, Any]]:
    """The segmentized gas nodes whose segments run at one pressure, with nothing lost between them: each one's id, name,
    segments, and the lines between them, in order. In a wide vessel (a COPV), friction from one segment to the next is a
    fraction of a pascal in hundreds of bar: too little for FullFlow to solve for, so its solver fails and falls back on
    one that takes minutes a step.

    It's done where friction can't matter: even with every opening of the node choked at once (a flow it can't pass),
    its lines would lose no more than LOSSLESS of its pressure, which comes to f L/D (CHOKED ΣA/A)²/2, whatever the
    gas. And only in time steps longer than sound takes to cross the node, as the gas's inertia is left out too: shorter
    ones could follow a pressure wave along it (and make its lines solvable as they are)."""
    if settings.mode == "steady":
        return []
    held = {one["part"] for one in [*anchors, *pins]}
    cut: dict[str, tuple[dict[int, str], dict[int, str]]] = {}
    names: dict[str, str] = {}
    for at, parts in enumerate((body.network.get("nodes", []), body.network.get("edges", []))):
        for part in parts:
            found = segment_of(part)
            if found is None or part.get("id") not in (checked.edges if at else checked.nodes):
                continue
            if found["kind"] == ("edge" if at else "segment"):
                cut.setdefault(found["of"], ({}, {}))[at][found["index"]] = part["id"]
                if not at and found["index"] == 1:
                    names[found["of"]] = str(part["name"]).removesuffix("-segment-1")
    lossless = []
    for of, (segments, lines) in cut.items():
        count = len(segments)
        if count < 2 or set(segments) != set(range(1, count + 1)) or set(lines) != set(range(1, count)):
            continue
        nodes = [segments[at] for at in range(1, count + 1)]
        edges = [lines[at] for at in range(1, count)]
        ends = [(checked.edges[one]["source"], checked.edges[one]["target"]) for one in edges]
        if ends != list(zip(nodes, nodes[1:], strict=False)) or held & {*nodes, *edges}:
            continue
        # One whose gas can boil runs on twophase.py's parts, which lines join.
        if any(checked.nodes[one]["type"] != "gas_junction" or one in checked.boils_of for one in nodes):
            continue
        # Each starts at its channel's reading, where one's measured: one pressure can't start at two.
        if any(checked.nodes[one]["links"].get("pressure") for one in nodes[1:]):
            continue
        if any(checked.edges[one]["type"] != "gas_line" for one in edges):
            continue
        most = _most_lost(body, checked, nodes, edges)
        first = checked.nodes[nodes[0]]["settings"]
        length = sum(float(checked.edges[one]["settings"]["length"]) for one in edges)
        if most is None or most > LOSSLESS:
            continue
        if settings.dt < _crossing(checked.gas_of[nodes[0]], float(first["temperature"]), length):
            continue
        lossless.append({"of": of, "name": names[of], "nodes": nodes, "edges": edges})
    return lossless


def _most_lost(body: NetworkRunIn, checked: Runnable, nodes: list[str], edges: list[str]) -> float | None:
    """The most of its pressure a segmentized node's lines could lose to friction, with all its openings choked (None:
    one's area isn't known). What flows in from a higher pressure is as much more."""
    measured = body.series.get(f"{nodes[0]}.pressure")  # where it starts, if a channel says
    pressure = max(measured.v[0] if measured else float(checked.nodes[nodes[0]]["settings"]["pressure"]), 1.0)
    gas, temperature = checked.gas_of[nodes[0]], float(checked.nodes[nodes[0]]["settings"]["temperature"])
    opening = 0.0
    for edge_id, edge in checked.edges.items():
        ends = {edge["source"], edge["target"]}
        if edge_id in edges or not ends & set(nodes):
            continue
        area = _opening(edge)
        if area is None:
            return None
        outside = 0.0
        for other in ends - set(nodes):
            series = body.series.get(f"{other}.pressure")
            outside = max(
                float(checked.nodes[other]["settings"].get("pressure") or 0.0), *(series.v if series else [0.0])
            )
        opening += area * max(1.0, outside / pressure)
    lost = 0.0
    for edge_id in edges:
        line = checked.edges[edge_id]["settings"]
        diameter = float(line["diameter"])
        across = CHOKED * opening / (math.pi * diameter**2 / 4)
        # Friction takes the most at the most flow, whatever its factor does on the way there.
        flux = across * pressure / math.sqrt(_gas_constant(gas) * temperature)
        reynolds = _choked_reynolds(gas, temperature, flux, diameter)
        friction = catalog.tube_friction(reynolds, float(line["roughness"]) / diameter)
        losses = friction * float(line["length"]) / diameter + float(line["loss_coefficient"])
        lost += losses * across**2 / 2
    return lost


def two_phase_of(body: NetworkRunIn, checked: Runnable, settings: RunSettingsIn) -> dict[str, Any] | None:
    """What a run whose fluids can boil needs besides its model (None: none does): how much flows through a restriction,
    and where its liquid nodes start, each one's own pressure; or Unrunnable says what's missing."""
    if not checked.boils_of:
        return None
    drawn = {one["id"]: one for one in body.network.get("nodes", [])}
    pressures = {
        one["id"]: _number(drawn[one["id"]], "pressure", "pressure at the start (its liquid compresses)")
        for one in checked.nodes.values()
        if one["type"] == "junction" and one["id"] in checked.boils_of
    }
    return {"flow": settings.two_phase_flow, "start": settings.start_from, "pressures": pressures}


def job_of(
    body: NetworkRunIn,
    checked: Runnable,
    settings: RunSettingsIn,
    thermal: dict[str, Any] | None = None,
    compressible: dict[str, Any] | None = None,
    two_phase: dict[str, Any] | None = None,
) -> dict[str, Any]:
    """A run's job: over the run's length in its time steps, or, steady, one step's operating point; with its anchors
    (the knobs they move), pins (the nodes' values they hold), solids (thermal_of), what its liquids need to
    compress (compressible_of) and its fluids to boil (two_phase_of), and the segmentized nodes that run as lossless (lossless_of)."""
    steady = settings.mode == "steady"
    end = settings.dt if steady else settings.length
    job = window_job(checked, 0.0, end, settings.dt, "steady" if steady else "transient", settings.rtol)
    moved, pins = anchored(checked, body.anchors, end, steady, compressible is not None or two_phase is not None)
    job = {**job, "origin": "fullflow", "anchors": moved, "pins": pins}  # a network's, on the run's own clock
    if compressible:
        job["compressible"] = compressible
    if two_phase:
        job["two_phase"] = two_phase
    if lossless := lossless_of(body, checked, settings, moved, pins):
        job["lossless"] = lossless
    try:
        solids = (thermal or {}).get("solids", {})
        length = None if steady else settings.length
        moves = sequences_of(body.network, checked, body.series, solids, length, MAX_STEPS)
    except Refused as error:
        raise Unrunnable(str(error)) from None
    if moves:
        job["sequences"] = moves
    return {**job, "thermal": thermal} if thermal else job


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
    checked: Runnable, anchors: list[AnchorIn], end: float, steady: bool, compressible: bool = False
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
                f"{part['name']}'s temperature can't be held: its liquid takes the temperature of what flows in"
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
    _check_constraints(checked, moved, pins, steady, compressible)
    return moved, [{"part": part_id, "link": link} for part_id, link in sorted(pins)]


def _check_constraints(
    checked: Runnable, moved: list[dict[str, Any]], pins: set[tuple[str, str]], steady: bool, compressible: bool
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
        balances = (node["type"] == "junction" and not compressible) or (steady and node["type"] == "gas_junction")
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
    for solid_id, solid in (job.get("thermal") or {}).get("solids", {}).items():
        if solid.get("measured"):
            compared.append({"output": f"{solid_id}.temperature", "input": f"{solid_id}.temperature"})
    return compared


def _heat_knob(heat_edges: dict[str, dict[str, Any]], knob: KnobIn) -> dict[str, Any] | None:
    """A knob that's a heat edge's convection coefficient, given (None: it isn't one's), with those that turn with it."""
    if knob.part not in heat_edges or knob.key != "coefficient":
        return None
    for one in (knob.part, *knob.also):
        if "coefficient" not in heat_edges.get(one, {}):
            named = heat_edges[one]["name"] if one in heat_edges else one
            raise Unrunnable(f"{named} has no coefficient of its own to fit: give it one (User-specified)")
    return {"part": knob.part, "key": knob.key, "also": knob.also}


def fit_job_of(
    body: NetworkFitIn, team: dict[str, dict[str, Any]] | None = None
) -> tuple[dict[str, Any], dict[str, tuple[array, array]]]:
    """A fit's job: the network's run, its anchors held in each try, and the knobs to turn until it best matches what
    was measured (but what the anchors hold it to)."""
    checked, inputs, settings, thermal = model_of(body, team)
    compressible = compressible_of(body, checked, settings, team)
    job = job_of(body, checked, settings, thermal, compressible, two_phase_of(body, checked, settings))
    parts = {**checked.nodes, **checked.edges}
    knobs: list[dict[str, Any]] = []
    for knob in body.knobs:
        if heat := _heat_knob((thermal or {}).get("edges", {}), knob):
            knobs.append(heat)
            continue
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
        for one in knob.also:
            if one not in parts or parts[one]["type"] != part["type"]:
                raise Unrunnable(f"{named} can't be fitted as one with {parts[one]['name'] if one in parts else one}'s")
        knobs.append({"part": knob.part, "key": knob.key, "also": knob.also})
    turned = {
        part for one in knobs if one["key"] in ("roughness", "loss_coefficient") for part in (one["part"], *one["also"])
    }
    job["lossless"] = [one for one in job.get("lossless", []) if not turned & set(one["edges"])]
    compared = compared_of(checked, job)
    if not compared:
        raise Unrunnable(
            "Nothing measured is left to fit to: measure a part by a test's channel (and leave it unanchored)"
        )
    job["fit"] = {"knobs": knobs, "compared": compared}
    return job, inputs


def gains_job_of(
    body: NetworkGainsIn, team: dict[str, dict[str, Any]] | None = None
) -> tuple[dict[str, Any], dict[str, tuple[array, array]]]:
    """The job of working out an LQR controller's gains (simulation/gains.py): the network's run, and what's asked of
    it."""
    listed = [one for one in body.network.get("sequences") or [] if isinstance(one, dict)]
    asked = next((one for one in listed if one.get("id") == body.sequence and one.get("does") == "lqr"), None)
    if asked is None:
        raise Unrunnable("That isn't one of the network's LQR controllers")
    # Its own gains, not worked out yet, are what's asked for: any do, to check the rest of it.
    stand_in = {**asked, "proportional": 1.0, "integral": 0.0, "setpoint": asked.get("setpoint") or 0.0}
    network = {**body.network, "sequences": [stand_in if one is asked else one for one in listed]}
    body = body.model_copy(update={"network": network, "anchors": []})
    checked, inputs, settings, thermal = model_of(body, team)
    if settings.mode == "steady":
        raise Unrunnable("Gains come from a run over time: turn steady off (Properties > Solver)")
    compressible = compressible_of(body, checked, settings, team)
    job = job_of(body, checked, settings, thermal, compressible, two_phase_of(body, checked, settings))
    found = SequenceIn.model_validate(stand_in)
    if found.tight is None:
        raise Unrunnable(f"Set how closely {found.name} holds its target")
    length = min(body.length, settings.length)
    if length * found.rate < 5:
        raise Unrunnable(f"Watch {found.name}'s reading for longer: it needs 5 updates at least")
    reads = {"part": found.source, "output": found.reads}
    job["gains"] = {
        "valve": found.target,
        "reads": reads,
        "rate": found.rate,
        "length": length,
        "tight": found.tight,
        "effort": found.effort,
    }
    return job, inputs


def script_of(body: ScriptIn, team: dict[str, dict[str, Any]] | None = None) -> str:
    """The FullFlow script a run of the network runs, as the server runs it; or, standalone, one that runs anywhere."""
    checked, inputs, settings, thermal = model_of(body, team)
    try:
        compressible = compressible_of(body, checked, settings, team)
        two_phase = two_phase_of(body, checked, settings)
        text = script(job_of(body, checked, settings, thermal, compressible, two_phase))
        return standalone(text, inputs) if body.standalone else text
    except ScriptUnrunnable as error:
        raise Unrunnable(str(error)) from error
