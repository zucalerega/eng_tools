"""A checked system model as a FullFlow script: the code a run runs (network.run executes it), which Piper's Simulation
mode shows (its Script).

The script is the model as FullFlow's own models are written: FullFlow's components, with each fluid's properties from
ThermoProp through FullFlow's Lookup. Gas valves, orifices, and regulators are CompressibleOrifices; liquid valves and
orifices DischargeCoefficients; a relief valve either, by what it carries; lines DarcyWeisbach; venturis CavitatingVenturis; a valve's travel an Actuator. What a
node holds is a Volume: a junction's balance, a gas junction's gas, and a tank's liquid and ullage gas, which a Balance
holds at one pressure, beside its wall (a Solid) and the heat through it (Convection). A gas is real or ideal at its
node's pressure and temperature; a liquid is its tank's at each node's pressure. Yorg's own (library.py and
components.py, which the script imports as yorg_models) puts the test's channels in, anchors knobs, and reads the
results out.

The script adds components in the order values flow (commands and properties, then flows, then what nodes hold), so
FullFlow settles each trial in one pass. It depends on the job alone, so the copy Piper shows and the one the server runs
are the same text. It reads the test's channels from data["part.link"] (their times on the test's clock, values in SI units), which
whoever runs it provides.

What goes into the script from the model goes in as Python literals (repr), never as code: a part's name, a channel's,
a setting; a comment gets words on one line. Writing it imports neither FullFlow nor the library, so the site's own
process can.
"""

import builtins
import keyword
import math
import re
import textwrap
from dataclasses import dataclass, field
from typing import Any

from .catalog import BY_TYPE, applies, cracking_pressure, in_words, output_of

POINTS = 2000  # results per output, unless asked for fewer (library.MAX_POINTS)
WIDTH = 110  # a line's length, past which a call is broken into one argument a line
SHORT = 72  # a dict's or list's, past which it's one entry a line

# Names a script's variables don't take: Python's, the lowercase names the script imports (its own are lowercase), and
# its own.
RESERVED = (
    set(keyword.kwlist)
    | set(keyword.softkwlist)
    | set(dir(builtins))
    | {"math", "net", "run", "data", "result", "above", "cavitating", "eased", "entering", "leaving", "enthalpy_in"}
    | {"compressed", "compressible_at", "quickly", "boiling_at", "fluid_property", "heat_capacity"}
    | {"liquid_at", "liquid_heat", "mixed", "carried", "properties", "share", "reynolds", "effective_cda"}
    | {"friction_along", "nitrous_viscosity", "passing", "turbulent_friction", "side_of"}
    | {"annotations", "dataclass", "dataset_names", "field", "h5py", "hdf5_filename", "hdf5_path", "hdf5_target"}
    | {"inspect", "is_assignable_state_like", "is_state_like", "json", "label_state_refs", "main", "np"}
    | {"object_path", "resolve_numeric", "resolve_value", "run_group_path", "safe_group_name", "sys", "wrightomega"}
    | {"write_failures", "write_model_option_results", "write_solution", "write_tables", "write_transient_solution"}
)

UNITS = {
    "pressure": "Pa",
    "pressure_abs": "Pa",
    "pressure_drop": "Pa",
    "temperature": "K",
    "length": "m",
    "diameter": "m",
    "area": "m²",
    "volume": "m³",
    "density": "kg/m³",
    "mass": "kg",
    "mass_flow": "kg/s",
    "specific_heat": "J/kg·K",
    "conductance": "W/K",
    "roughness": "m",
    "time": "s",
}

LAMINAR = 3.66  # the Nusselt number of laminar flow along a tube with a wall at one temperature

# A liquid's ThermoProp class and name, where it isn't Fluid's of the catalog's name: RP-1 is a propellant there.
PROPELLANTS = {"RP1": "RP-1"}


def _thermoprop(fluid: str) -> tuple[str, str]:
    """A liquid's ThermoProp class, and its name there."""
    return ("Propellant", PROPELLANTS[fluid]) if fluid in PROPELLANTS else ("Fluid", fluid)


def _phase(edge: dict[str, Any]) -> str:
    """What an edge carries, liquid or gas: its type's, or, where that's either, what the model's check found (spec.py)."""
    return edge.get("phase") or BY_TYPE[edge["type"]].phase


class Unrunnable(Exception):
    """A model that checks out but can't be run as asked (a knob anchored that nothing reads), in words."""


def script(job: dict[str, Any], max_points: int = POINTS) -> str:
    """The FullFlow script that runs job's model over its window (see runner.py for the job)."""
    return _Writer(job, max_points).text()


def _number(value: float) -> str:
    """A float as Python that reads back as the same float."""
    value = float(value)
    if math.isnan(value):
        return 'float("nan")'
    if math.isinf(value):
        return 'float("inf")' if value > 0 else '-float("inf")'
    return repr(value)


def _words(text: str) -> str:
    """Text for a comment: on one line, whatever it held."""
    return re.sub(r"\s+", " ", "".join(char if char.isprintable() else " " for char in str(text))).strip()


def _identifier(text: str) -> str:
    name = re.sub(r"[^0-9a-zA-Z]+", "_", str(text)).strip("_").lower()
    return f"part_{name}" if name[:1].isdigit() else name


@dataclass
class _Call:
    """A call in the script: on one line if it fits (indented as much as it will be), else an argument a line."""

    function: str
    args: tuple["str | _Call", ...] = ()
    kwargs: dict[str, "str | _Call"] = field(default_factory=dict)

    def render(self, prefix: str = "", indent: int = 0) -> str:
        flat = [*map(str, self.args), *(f"{key}={value}" for key, value in self.kwargs.items())]
        one = f"{prefix}{self.function}({', '.join(flat)})"
        if indent + len(one) <= WIDTH and "\n" not in one:
            return one
        parts = [
            *(one.render("", indent + 4) if isinstance(one, _Call) else one for one in self.args),
            *(
                value.render(f"{key}=", indent + 4) if isinstance(value, _Call) else f"{key}={value}"
                for key, value in self.kwargs.items()
            ),
        ]
        return f"{prefix}{self.function}(\n" + "".join(textwrap.indent(part, "    ") + ",\n" for part in parts) + ")"

    def __str__(self) -> str:
        return self.render()


def _call(callee: str, /, *args: object, **kwargs: object) -> _Call:
    keep = lambda value: value if isinstance(value, _Call) else str(value)  # noqa: E731
    return _Call(callee, tuple(map(keep, args)), {key: keep(value) for key, value in kwargs.items()})


def _listed(opening: str, items: list[str], closing: str) -> str:
    """A dict's entries or a list's items as code: on one line if short, else one a line."""
    one = f"{opening}{', '.join(items)}{closing}"
    if len(one) <= SHORT:
        return one
    return f"{opening}\n" + "".join(f"    {item},\n" for item in items) + closing


def _derived(start: str, expression: str) -> _Call:
    """A State FullFlow works out from others (start: its first value)."""
    return _call(f"State({start}).derive_from", f"lambda: {expression}")


def _total(flows: list[str]) -> str:
    """Flows added up, as a FullFlow expression (none: nothing flows)."""
    return " + ".join(flows) if flows else "0.0"


class _Names:
    """Variable names, each taken once."""

    def __init__(self) -> None:
        self.taken: set[str] = set(RESERVED)

    def take(self, wanted: str) -> str:
        name = wanted if wanted.isidentifier() else "part"
        found, count = name, 1
        while found in self.taken:
            count += 1
            found = f"{name}_{count}"
        self.taken.add(found)
        return found


class _Writer:
    def __init__(self, job: dict[str, Any], max_points: int):
        self.job, self.max_points = job, max_points
        self.steady = job.get("solver") == "steady"
        # A FullFlow network's nodes each keep a temperature of their own, and its edges carry what's at the end the
        # flow comes from, whichever way it goes. A P&ID's liquid is its tank's everywhere, and its edges carry their
        # inlets'.
        self.network = job.get("origin") == "fullflow"
        self.nodes: dict[str, dict[str, Any]] = job["model"]["nodes"]
        self.edges: dict[str, dict[str, Any]] = job["model"]["edges"]
        self.liquid_of: dict[str, str] = job["liquid_of"]
        self.gas_of: dict[str, str] = dict(job.get("gas_of", {}))
        self.gas_model_of: dict[str, str] = dict(job.get("gas_model_of", {}))
        # With two-phase flow (a network's), the parts whose fluid can boil (spec.py, boils_of), and how they run
        # (fullflow/runs.py, two_phase_of): the custom components of twophase.py hold them, and carry them.
        self.boils: dict[str, str] = dict(job.get("boils_of", {}))
        self.two_phase: dict[str, Any] = job.get("two_phase") or {}
        self.stored: dict[str, str] = {}  # each such node that keeps what it holds: its Stored
        self.kept: dict[str, str] = {}  # and its balance: its Kept (or Pinned)
        self.measured_at: dict[str, str] = {}  # the measured pressure it's held to, where it is
        self.passages: dict[str, str] = {}  # each such line: its Passage
        self.ports: dict[tuple[str, str, str], dict[str, str]] = {}  # what each such node gives an edge (_port)
        self.carries: dict[str, str] = {}  # what a correlation reads of each such node: its Carried
        parts = {**self.nodes, **self.edges}
        # A FullFlow network's solids and heat edges (fullflow/runs.py, thermal_of), beside its system model.
        thermal = job.get("thermal") or {}
        # Its liquid nodes hold compressed liquid (fullflow/runs.py, compressible_of; None: what flows in flows out).
        self.compressible: dict[str, Any] | None = None if self.steady else job.get("compressible")
        self.compressed: dict[str, str] = {}  # the nodes that do: what their steady start is found with (run.settle)
        self.solids: dict[str, dict[str, Any]] = thermal.get("solids", {})
        self.heat_edges: dict[str, dict[str, Any]] = thermal.get("edges", {})
        self.names = _Names()
        # Each part's own name in the script, taken first: its variables' names start with it.
        self.base = {
            part_id: self.names.take(_identifier(part["name"]) or _identifier(part_id) or "part")
            for part_id, part in {**parts, **self.solids, **self.heat_edges}.items()
        }
        # The channels the model is linked to, by part.link: each one's name in the test, and what it measures.
        self.channels = {
            f"{part['id']}.{link.key}": (part["links"][link.key], link.quantity)
            for part in parts.values()
            for link in BY_TYPE[part["type"]].links
            if part["links"].get(link.key) and applies(link.only_when, part["settings"])
        }
        self.sources = {edge["source"] for edge in self.edges.values()}  # nodes something flows from
        # The values held to what was measured (a FullFlow network's pins), by (part, link): a node's pressure (and a
        # gas's temperature, with it) follows its channel, as a boundary's does, instead of being solved for.
        self.pinned = {(pin["part"], pin["link"]) for pin in job.get("pins", [])}
        self.lines: list[str] = []
        self.pressure: dict[str, str] = {}  # every node's, by id (a tank under an ullage: its gas's)
        self.liquid_pressure: dict[str, str] = {}  # every liquid node's liquid's (a tank under an ullage: its liquid's)
        self.temperature: dict[str, str] = {}  # every gas node's
        self.gas: dict[str, str] = {}  # every gas node's gas: its Lookup
        self.liquid: dict[str, str] = {}  # each liquid node's liquid, where ThermoProp has it: its Lookup
        self.density: dict[str, str] = {}  # each liquid node's liquid's density
        self.vapor: dict[str, str] = {}  # each tank's liquid's vapor pressure
        self.liquid_temperature: dict[str, str] = {}  # each tank's (in a network, each liquid node's)
        self.mixes: set[str] = set()  # the liquid junctions that keep their liquid's heat (a network's)
        self.flow: dict[str, str] = {}  # every edge's
        self.outputs: dict[str, str] = {}  # the other outputs, by part.output
        self.viscosities: dict[str, str] = {}  # each node's fluid's, where its Lookup hasn't it
        self.layers: dict[str, str] = {}  # each tank whose liquid and gas are kept apart: its Layered
        self.frictions: dict[str, str] = {}  # each line's friction factor, worked out from its roughness
        self.knobs: dict[str, str] = {}  # every tunable setting made a State, by part.key
        self.anchored = {f"{one['part']}.{one['key']}" for one in job.get("anchors", [])}
        self.scales: dict[str, str] = {}  # an anchored knob's scale, which its anchor moves, by part.key
        self.held: dict[str, str] = {}  # each tank's liquid kept through the run: its Volume
        self.heat: dict[str, str] = {}  # the heat into each walled gas (a tank's ullage, a vessel's gas), W
        self.heated: dict[str, list[str]] = {}  # the heat edges' heat into each fluid node's gas, W (_thermal)
        self.leaves: dict[str, str] = {}  # what a gas edge gives the gas past it, where it isn't what's before it
        # The segmentized gas nodes that run as lossless (fullflow/runs.py, lossless_of): each segment past the first, and
        # the line that joins it to the one before.
        self.lossless: list[dict[str, Any]] = job.get("lossless", [])
        self.joined: dict[str, str] = {
            node_id: edge_id
            for one in self.lossless
            for node_id, edge_id in zip(one["nodes"][1:], one["edges"], strict=True)
        }
        self.leads: dict[str, str] = {node_id: one["nodes"][0] for one in self.lossless for node_id in one["nodes"][1:]}
        self.reliefs: dict[str, bool] = {}  # the relief valves, by id: whether each stays open once it pops
        self.probes: dict[str, str] = {}
        # What moves the valves as the run goes (fullflow/sequences.py): each one's sequences, by its id.
        self.sequenced: dict[str, dict[str, Any]] = job.get("sequences", {}).get("valves", {})
        self.timers: dict[str, str] = {}  # each such valve's timer's position ("": it has none)
        self.commands: dict[str, str] = {}  # and its command, which they set
        self.positions: dict[str, str] = {}  # every valve's position (a throttle valve's share of its CdA is another)

    # --- writing ---------------------------------------------------------------------------------------------------

    def text(self) -> str:
        self._head()
        # Tanks first: the liquids the other nodes hold are theirs.
        for node in sorted(self.nodes.values(), key=lambda node: node["type"] != "tank"):
            self._node(node)
        for edge in self.edges.values():
            self._edge(edge)
        self._thermal()
        self._storage()
        if self.boils:
            self._two_phase()
        if self.compressible is None:
            self._guess_junctions()
        if self.network:
            self._details()
        self._record()
        if self.reliefs and not self.steady:
            self.line(f"run.reliefs({self.reliefs!r})", "it says when each cracked and shut (True: it stays open)")
        if not self.steady:
            self._sequences()
        for anchor in self.job.get("anchors", []):
            self._anchor(anchor)
        if self.compressed:
            self._compressed()
        self.emit("")
        self.comment("Solve it: the result is what Piper shows (the outputs at each time, and what the run says)")
        self.emit(f"result = run.solve({'' if self.max_points == POINTS else f'max_points={self.max_points}'})")
        if getattr(self, "worked_out", None):
            self.emit("")
            self.comment(
                "What else each part does, for FullFlow's channels: worked out from what the run reported (s, each "
                "output's values as an array), after it's solved"
            )
            self.emit("run.work_out(result, {")
            for key, code in self.worked_out.items():
                self.emit(f"    {key!r}: lambda s: {code},")
            self.emit("})")
        if self.network:
            self._look_back()
        return "\n".join(self.lines) + "\n"

    def emit(self, line: str = "") -> None:
        self.lines.append(line)

    def comment(self, text: str) -> None:
        self.lines.extend(f"# {line}" for line in textwrap.wrap(_words(text), WIDTH - 2))

    def line(self, code: str, note: str | None = None) -> None:
        """A line (or lines) of code, with a note beside it if it fits, else above it."""
        note = _words(note) if note else ""
        if note and "\n" not in code and len(code) + len(note) + 4 <= WIDTH:
            self.lines.append(f"{code}  # {note}")
            return
        if note:
            self.comment(note[:1].upper() + note[1:])
        self.lines.append(code)

    def assign(self, wanted: str, code: str | _Call, note: str | None = None, own: bool = False) -> str:
        """A variable (named wanted, or near it; own: a part's own name) set to code: its name."""
        name = wanted if own else self.names.take(wanted)
        self.line(code.render(f"{name} = ") if isinstance(code, _Call) else f"{name} = {code}", note)
        return name

    def knob(self, part: dict[str, Any], key: str) -> str:
        """A tunable setting, as a State of its own that an anchor (or you) can move. Without bounds: see
        library.Run.anchor. An anchored one that isn't 0 is its setting times a scale, which the anchor moves: FullFlow
        settles each step until its equations are met to within rtol, as it scales them, and a knob as small as a CdA
        (1e-5 m²) beside pressures in the millions would be settled only to a fraction of a percent."""
        setting = next(one for one in BY_TYPE[part["type"]].settings if one.key == key)
        unit = UNITS.get(setting.quantity)
        knob, start = f"{part['id']}.{key}", float(part["settings"][key])
        note = f"knob: {setting.label}{f' ({unit})' if unit else ''}"
        if knob in self.anchored and start != 0.0:
            scale = self.assign(f"{self.base[part['id']]}_{key}_scale", "State(1.0)", "what the anchor moves")
            name = self.assign(
                f"{self.base[part['id']]}_{key}", _derived(_number(start), f"{_number(start)} * {scale}.value"), note
            )
            self.scales[knob] = scale
        else:
            name = self.assign(f"{self.base[part['id']]}_{key}", f"State({_number(start)})", note)
        self.knobs[knob] = name
        return name

    def linked(self, part: dict[str, Any], key: str) -> str | None:
        """The name of the channel a part's link is to, if it's linked and counts as the part is set up."""
        return self.channels.get(f"{part['id']}.{key}", (None, ""))[0]

    def unit(self, part: dict[str, Any], key: str) -> str:
        quantity = next(one.quantity for one in BY_TYPE[part["type"]].links if one.key == key)
        return UNITS.get(quantity, "")

    def following(self, part: dict[str, Any], key: str, constant: float, wanted: str) -> str:
        """A value that follows its channel through the run, or stays at constant."""
        channel = self.linked(part, key)
        if channel is None:
            return self.assign(wanted, f"State({_number(constant)})", self.unit(part, key))
        follows = _call("run.following", repr(f"{part['id']}.{key}"), otherwise=_number(constant))
        return self.assign(wanted, follows, f"follows {channel}")

    def starting(self, part: dict[str, Any], key: str, default: float, low: float | None = None) -> str:
        """Code for a value the model starts from: its channel's at the run's start, or the setting's (at least low)."""
        if self.linked(part, key) is None:
            return _number(max(float(default), low) if low is not None else float(default))
        extra = {} if low is None else {"low": _number(low)}
        return str(_call("run.starting", repr(f"{part['id']}.{key}"), otherwise=_number(default), **extra))

    def solving(self, part: dict[str, Any], key: str) -> str:
        """What a note says of a value FullFlow solves for, which starts from a link's channel or a setting."""
        channel = self.linked(part, key)
        return f"solved for, from {channel} at the start" if channel else f"{self.unit(part, key)}, solved for"

    def solved(self, code: str) -> _Call:
        """A State FullFlow solves for: without bounds, as FullFlow's own models have them. Bounded, SciPy's trust region
        takes steps the size of the distance to a bound, which made every step a third slower (and a steady junction
        from its first guess, a regulator shut at its bound, ran out of tries before it settled)."""
        return _call("State", code)

    # --- the script's head ------------------------------------------------------------------------------------------

    def _head(self) -> None:
        job = self.job
        how = "steady (FullFlow's quasi-steady sweep)" if self.steady else "transient"
        if job.get("origin") == "fullflow":  # a FullFlow network's: its clock is the run's own, from 0
            self.emit('"""A FullFlow network as a FullFlow script, as the site writes it from the network drawn.')
            self.emit("")
            self.emit(
                f"It runs from {_number(job['start'])} to {_number(job['end'])} s, {how}, in time steps of "
                f"{_number(job['dt'])} s."
            )
            self.emit("FullFlow's Run runs it on the server, as it's written.")
            self.emit("data['part.link'] is a boundary value over time: its times from the run's start, and its values")
            self.emit("in SI units (Pa, K; a valve's command as it is). Settings are in SI units too.")
        else:
            self.emit('"""A system model as a FullFlow script, as Yorg writes it from a Piper P&ID\'s.')
            self.emit("")
            self.emit(
                f"It runs from {_number(job['start'])} to {_number(job['end'])} s on the test's clock, {how}, in time "
                f"steps of {_number(job['dt'])} s."
            )
            self.emit("Yorg runs it on the server, as it's written.")
            self.emit(
                "data['part.link'] is a linked channel's samples: their times on the test's clock, and their values"
            )
            self.emit("in SI units (Pa, K, kg/s; a valve's command as it is). Settings are in SI units too.")
        self.emit('"""')
        self.emit("")
        self.emit("import math")
        self.emit("")
        self.emit("from fullflow import *")
        self.emit("from thermoprop import Fluid, IdealGas, Propellant  # fluids' properties, through FullFlow's Lookup")
        self.emit("from yorg_models import *  # Yorg's own: Run, which puts the test's data in and the results out")
        self.emit("")
        self.comment(
            "The run: its window on the test's clock, its time step, each part's name (for what the run says), and "
            "the channels the model is linked to, by part.link (data's keys): each one's name, and what it measures."
        )
        named = {**self.nodes, **self.edges, **self.solids, **self.heat_edges}
        names = [f"{part_id!r}: {part['name']!r}" for part_id, part in named.items()]
        channels = [f"{key!r}: ({channel!r}, {quantity!r})" for key, (channel, quantity) in self.channels.items()]
        run = _call(
            "Run",
            "data",
            start=_number(job["start"]),
            end=_number(job["end"]),
            dt=_number(job["dt"]),
            steady=repr(self.steady),
            names=_listed("{", names, "}"),
            channels=_listed("{", channels, "}"),
            **({"rtol": _number(job["rtol"])} if job.get("rtol") is not None else {}),
        )
        self.emit(run.render("run = "))
        self.emit("net = run.net  # FullFlow's Network: each component below is added to it")

    # --- nodes: their pressures, and what they hold ----------------------------------------------------------------

    def _node(self, node: dict[str, Any]) -> None:
        node_id, kind, settings = node["id"], node["type"], node["settings"]
        base = self.base[node_id]
        self.emit("")
        if node_id in self.boils and kind != "outlet":
            self._boiling_node(node)
        elif kind == "tank":
            self._tank(node)
        elif kind == "source":
            self.comment(f"{node['name']}: a gas supply")
            pressure = self.following(node, "pressure", settings["pressure"], f"{base}_pressure")
            temperature = self.following(node, "temperature", settings["temperature"], f"{base}_temperature")
            self._gas(node, pressure, temperature)
        elif kind == "outlet":
            self.comment(f"{node['name']}: an outlet")
            pressure = self.following(node, "pressure", settings["pressure"], f"{base}_pressure")
            self.outputs[f"{node_id}.pressure"] = pressure
            if settings["stiffness"] > 0:
                # An engine's chamber, reached through its injector: flow meets its manifold's pressure, the stiffness
                # (the injector's drop over the chamber's pressure) above it.
                factor = 1.0 + float(settings["stiffness"])
                pressure = self.assign(
                    f"{base}_manifold",
                    _derived(_number(float(settings["pressure"]) * factor), f"{pressure}.value * {_number(factor)}"),
                    "Pa: its injector manifold's",
                )
            self.outputs[f"{node_id}.manifold"] = pressure
            self.pressure[node_id] = self.liquid_pressure[node_id] = pressure
            gas = node_id in self.gas_of and (self.network or self._gives_gas(node_id))
            liquid = node_id in self.liquid_of and (self.network or node_id in self.sources)
            if gas or self.network:
                self.comment("What flows back in from it comes at its temperature")
                temperature = self.following(node, "temperature", settings["temperature"], f"{base}_temperature")
                if self.network:
                    self.liquid_temperature[node_id] = temperature
                    self.outputs[f"{node_id}.temperature"] = temperature
            if gas:
                self._gas(node, pressure, temperature)
            if liquid:
                self._liquid(node, pressure)
        elif kind == "gas_junction" and self._holds(node):
            # Steady, what's stored holds what was measured, as a tank does: a bottle has no steady state of its own.
            self.comment(f"{node['name']}: a gas junction, which holds the pressure measured in a steady run")
            pressure = self.following(node, "pressure", settings["pressure"], f"{base}_pressure")
            temperature = self.following(node, "temperature", settings["temperature"], f"{base}_temperature")
            self._gas(node, pressure, temperature)
            self.outputs[f"{node_id}.temperature"] = temperature
        elif kind == "gas_junction":
            self.comment(f"{node['name']}: a gas junction, holding the gas in the tubing around it")
            if node_id in self.leads:
                lead = self.leads[node_id]
                note = f"{self.nodes[lead]['name']}'s: nothing's lost between them"
                pressure = self.assign(f"{base}_pressure", self.pressure[lead], note)
            else:
                start = self.starting(node, "pressure", settings["pressure"], low=1000.0)
                pressure = self.assign(f"{base}_pressure", self.solved(start), self.solving(node, "pressure"))
            start = self.starting(node, "temperature", settings["temperature"])
            temperature = self.assign(f"{base}_temperature", self.solved(start), self.solving(node, "temperature"))
            self._gas(node, pressure, temperature)
            self.outputs[f"{node_id}.temperature"] = temperature
        elif self._pins(node, "pressure"):
            self.comment(
                f"{node['name']}: a junction whose pressure is held to what was measured, as a boundary's is: what "
                "flows in needn't flow out"
            )
            pressure = self.following(node, "pressure", 101325.0, f"{base}_pressure")
            self.pressure[node_id] = self.liquid_pressure[node_id] = pressure
            self._mixing(node)
            self._liquid(node, pressure)
        elif self._compresses(node):
            self.comment(f"{node['name']}: a node of compressed liquid")
            start = self.starting(node, "pressure", self.compressible["pressures"][node_id])
            pressure = self.assign(f"{base}_pressure", self.solved(start), self.solving(node, "pressure"))
            self.pressure[node_id] = self.liquid_pressure[node_id] = pressure
            self._mixing(node)
            self._liquid(node, pressure)
        else:
            self.comment(f"{node['name']}: a junction, whose pressure makes what flows in flow out")
            pressure = self.assign(
                f"{base}_pressure", self.solved("ATMOSPHERE"), "Pa, solved for: see run.guess_junctions"
            )
            self.pressure[node_id] = self.liquid_pressure[node_id] = pressure
            self._mixing(node)
            self._liquid(node, pressure)

    def _compresses(self, node: dict[str, Any]) -> bool:
        """Whether a node holds compressed liquid: a network's liquid junction, where its Properties say so, but one
        whose pressure is held to what was measured."""
        return (
            self.compressible is not None
            and node["type"] == "junction"
            and node["id"] not in self.boils
            and not self._pins(node, "pressure")
        )

    def _stiffness(self, tank: str) -> float | None:
        """A user-defined liquid's bulk modulus, Pa (None: ThermoProp has the liquid, or it doesn't compress)."""
        return self.compressible["bulk_modulus"].get(tank) if self.compressible is not None else None

    def _mixing(self, node: dict[str, Any]) -> None:
        """A network's liquid junction's temperature, which what flows in changes (_storage): solved for, from its
        setting. A Custom liquid is as dense at any temperature, and has none of its own."""
        node_id = node["id"]
        if not self.network or self.liquid_of[node_id] not in self.liquid:
            return
        self.mixes.add(node_id)
        tank = self.liquid_of[node_id]
        start = _call(
            "run.liquid_start",
            repr(node_id),
            self.liquid[tank],
            _number(node["settings"]["temperature"]),
            self.liquid_temperature[tank],
        )
        self.liquid_temperature[node_id] = self.assign(
            f"{self.base[node_id]}_temperature", self.solved(str(start)), "K, solved for"
        )

    def _tank(self, tank: dict[str, Any]) -> None:
        """A tank's pressure (its ullage's, solved for, or one it holds), and its liquid's and ullage gas's
        properties."""
        tank_id, settings = tank["id"], tank["settings"]
        base = self.base[tank_id]
        ullage = settings["mode"] == "ullage"
        stores = self._stores(tank)  # its liquid and its ullage's gas are kept through the run
        if self._apart(tank):
            what = "whose liquid isn't mixed with its own gas over it"
        elif stores:
            what = "with a gas ullage"
        elif ullage and not self.steady:
            what = "with a gas ullage, whose pressure is held to what was measured"
        elif ullage:
            what = "with a gas ullage, which holds its pressure in a steady run"
        else:
            what = "whose pressure follows its channel" if self.linked(tank, "pressure") else "at a pressure"
        self.comment(f"{tank['name']}: a tank {what}")
        if self._apart(tank):
            pressure = liquid_pressure = self._layered(tank)
            temperature = self.temperature[tank_id]
        elif stores:
            start = self.starting(tank, "pressure", settings["pressure"], low=1000.0)
            pressure = self.assign(f"{base}_pressure", self.solved(start), self.solving(tank, "pressure"))
            start = self.starting(tank, "gas_temperature", settings["gas_temperature"])
            temperature = self.assign(
                f"{base}_gas_temperature", self.solved(start), self.solving(tank, "gas_temperature")
            )
            liquid_pressure = self.assign(
                f"{base}_liquid_pressure",
                self.solved(f"{pressure}.value"),
                "its liquid's: its ullage's, as a Balance holds it",
            )
        else:
            pressure = self.following(tank, "pressure", settings["pressure"], f"{base}_pressure")
            liquid_pressure = pressure
            if ullage:
                temperature = self.following(
                    tank, "gas_temperature", settings["gas_temperature"], f"{base}_gas_temperature"
                )
        self.pressure[tank_id], self.liquid_pressure[tank_id] = pressure, liquid_pressure
        if settings["fluid"] == "Custom":
            density, vapor = self.names.take(f"{base}_density"), self.names.take(f"{base}_vapor_pressure")
            liquid = _call(
                "run.custom_liquid",
                repr(tank_id),
                density=_number(settings["density"]),
                vapor_pressure=_number(settings["vapor_pressure"]),
                temperature=_number(settings["temperature"]),
            )
            self.line(liquid.render(f"{density}, {vapor} = "), "a liquid of the density and vapor pressure given")
            self.density[tank_id], self.vapor[tank_id] = density, vapor
            if self._stiffness(tank_id) is not None:
                self.density[tank_id] = self._squeezed(tank_id, tank_id, liquid_pressure)
        else:
            if not self._apart(tank):
                self.liquid_temperature[tank_id] = self.following(
                    tank, "temperature", settings["temperature"], f"{base}_liquid_temperature"
                )
            kind, name = _thermoprop(settings["fluid"])
            liquid = self.assign(
                f"{base}_liquid",
                _call(
                    "Lookup",
                    repr(f"{tank_id}:liquid_properties"),
                    "net",
                    f"side_of({kind}, liquid=True)" if self._apart(tank) else kind,
                    repr(name),
                    pressure=liquid_pressure,
                    temperature=self.liquid_temperature[tank_id],
                ),
                f"ThermoProp's {name}, at its pressure and temperature",
            )
            self.line(f"run.liquid({tank_id!r}, {liquid})", "what Piper says of it, and a check that it's liquid")
            self.liquid[tank_id] = liquid
            self.density[tank_id], self.vapor[tank_id] = f"{liquid}.density", f"{liquid}.saturation_pressure"
            if self._apart(tank):
                self.density[tank_id] = f"{self.layers[tank_id]}.liquid_density"
        if ullage:
            self._gas(tank, pressure, temperature)

    def _layered(self, tank: dict[str, Any]) -> str:
        """A tank whose liquid isn't mixed with its own gas over it: a Layered, both its temperatures and how much of it is
        liquid solved for. Its pressure, as code."""
        tank_id, settings, base = tank["id"], tank["settings"], self.base[tank["id"]]
        for key, setting, held in (
            ("liquid_temperature", "temperature", self.liquid_temperature),
            ("gas_temperature", "gas_temperature", self.temperature),
        ):
            start = self.solved(self.starting(tank, setting, settings[setting]))
            held[tank_id] = self.assign(f"{base}_{key}", start, self.solving(tank, setting))
        layers = _call(
            "Layered",
            repr(f"{tank_id}:layers"),
            "net",
            repr(settings["fluid"]),
            volume=_number(settings["volume"]),
            starts_at=self.starting(tank, "pressure", settings["pressure"], low=1000.0),
            liquid_volume=self.assign(
                f"{base}_liquid_volume", self.solved(_number(settings["liquid_volume"])), "m³, solved for"
            ),
            liquid_temperature=self.liquid_temperature[tank_id],
            gas_temperature=self.temperature[tank_id],
            area=_number(settings["surface_area"]),
            coefficient=self.knob(tank, "surface_coefficient"),
        )
        self.layers[tank_id] = self.assign(
            f"{base}_layers", layers, "both, and the heat and mass that cross its surface"
        )
        return f"{self.layers[tank_id]}.pressure"

    def _layers_kept(self, tank: dict[str, Any]) -> None:
        """The mass and energy of a tank whose liquid and gas are kept apart, each one's own."""
        tank_id, base = tank["id"], self.base[tank["id"]]
        layers = self.layers[tank_id]
        self.comment(f"{tank['name']}: the mass and energy of its liquid, and of its gas")
        lines = {}
        for phase, held in (("liquid", self.liquid), ("gas", self.gas)):
            at = [f"{one[:-1]}, {layers}.{phase}_enthalpy)" for one in self._lines(tank_id, phase, held)]
            lines[phase] = self.assign(
                f"{base}_{phase}_lines",
                _listed("[", at, "]"),
                "each line's flow, 1.0 if it flows in (-1.0 out), the enthalpy at its other end, and what it takes from here",
            )
        heat = self._heated(tank_id, None)
        if heat:
            self.heat[tank_id] = heat
        kept = _call("LayersKept", repr(tank_id), "net", layers, **lines, **({"heat": heat} if heat else {}))
        self.assign(base, kept, own=True)
        self.outputs[f"{tank_id}.liquid_volume"] = f"{layers}.liquid_volume"
        self.outputs[f"{tank_id}.gas_temperature"] = self.temperature[tank_id]
        self.line(f"run.layered({tank_id!r}, {layers})", "it stops where one of them is gone")

    def _gas(self, node: dict[str, Any], pressure: str, temperature: str) -> None:
        """A gas node's gas: ThermoProp's, real or ideal, at the node's pressure and temperature."""
        node_id, settings = node["id"], node["settings"]
        gas = self.gas_of.get(node_id, settings.get("gas", "Nitrogen"))
        real = self.gas_model_of.get(node_id, settings.get("gas_model", "real")) == "real"
        kind = "side_of(Fluid, liquid=False)" if self._apart(node) else "Fluid" if real else "IdealGas"
        lookup = self.assign(
            f"{self.base[node_id]}_gas",
            _call(
                "Lookup",
                repr(f"{node_id}:gas_properties"),
                "net",
                kind,
                repr(gas),
                pressure=pressure,
                temperature=temperature,
            ),
            f"{'real' if real else 'ideal'} {gas}, at its pressure and temperature",
        )
        self.line(f"run.gas({node_id!r}, {lookup})", "a check that ThermoProp has it at the start")
        self.pressure[node_id], self.temperature[node_id], self.gas[node_id] = pressure, temperature, lookup

    def _holds(self, node: dict[str, Any]) -> bool:
        """Whether a gas junction holds the pressure its transducer measured: in a steady run, where it has one, or
        where it's pinned to it."""
        return (self.steady and self.linked(node, "pressure") is not None) or self._pins(node, "pressure")

    def _pins(self, node: dict[str, Any], link: str) -> bool:
        """Whether a node's value (its pressure) is held to what its channel measured: a FullFlow network's pin."""
        return (node["id"], link) in self.pinned and self.linked(node, link) is not None

    def _stores(self, tank: dict[str, Any]) -> bool:
        """Whether a tank keeps its liquid and its ullage's gas through the run: one with an ullage, over time, that
        isn't pinned to the pressure measured."""
        return tank["settings"]["mode"] == "ullage" and not self.steady and not self._pins(tank, "pressure")

    def _apart(self, node: dict[str, Any]) -> bool:
        """Whether a tank's liquid and its own gas over it are kept apart, each at a temperature of its own (Layered)."""
        return node["type"] == "tank" and node["settings"].get("mixing") == "apart" and self._stores(node)

    def _gives_gas(self, node_id: str) -> bool:
        """Whether gas can flow out of a node into the lines: from it, or back through a line with no check valve."""
        for edge in self.edges.values():
            if _phase(edge) != "gas" or node_id not in (edge["source"], edge["target"]):
                continue
            checked = edge["settings"].get("check") == "yes"
            if edge["source"] == node_id or not checked:
                return True
        return False

    def _liquid(self, node: dict[str, Any], pressure: str) -> None:
        """What a liquid junction (or outlet) holds: its tank's liquid, at its own pressure (and, in a network, its own
        temperature)."""
        node_id = node["id"]
        tank = self.liquid_of[node_id]
        if tank not in self.liquid:  # a Custom liquid's density is the same everywhere, unless it compresses
            squeezed = self._stiffness(tank) is not None
            self.density[node_id] = self._squeezed(node_id, tank, pressure) if squeezed else self.density[tank]
            return
        kind, name = _thermoprop(self.nodes[tank]["settings"]["fluid"])
        if self.network:
            liquid = _call(
                "Lookup",
                repr(f"{node_id}:liquid_properties"),
                "net",
                f"liquid_at({kind})"
                if not self._compresses(node)
                else f"compressible_at(quickly({kind}))"
                if kind == "Propellant"
                else f"compressible_at({kind})",
                repr(name),
                pressure=pressure,
                temperature=self.liquid_temperature[node_id],
            )
            liquid = self.assign(
                f"{self.base[node_id]}_liquid",
                liquid,
                f"{name}, at its pressure and temperature"
                + ("" if self._compresses(node) else " (where it would boil, just above it)"),
            )
            self.liquid[node_id], self.density[node_id] = liquid, f"{liquid}.density"
            return
        liquid = self.assign(
            f"{self.base[node_id]}_liquid",
            _call(
                "Lookup",
                repr(f"{node_id}:liquid_properties"),
                "net",
                kind,
                repr(name),
                pressure=f"above({pressure}, {self.liquid[tank]}.saturation_pressure)",
                temperature=self.liquid_temperature[tank],
            ),
            f"{self.nodes[tank]['name']}'s {name}, at its pressure (where it would boil, just above it)",
        )
        self.liquid[node_id], self.density[node_id] = liquid, f"{liquid}.density"

    def _squeezed(self, node_id: str, tank: str, pressure: str) -> str:
        """A user-defined liquid's density at a node's pressure: a State's name."""
        density, stiffness = self.nodes[tank]["settings"]["density"], self._stiffness(tank)
        return self.assign(
            f"{self.base[node_id]}_density",
            _call("compressed", _number(density), bulk_modulus=_number(stiffness), pressure=pressure),
            "kg/m³, at its pressure",
        )

    # --- edges: what flows ----------------------------------------------------------------------------------------

    def _edge(self, edge: dict[str, Any]) -> None:
        edge_id, kind, settings = edge["id"], edge["type"], edge["settings"]
        base = self.base[edge_id]
        source, target = edge["source"], edge["target"]
        label = in_words(BY_TYPE[kind].label)
        self.emit("")
        self.comment(
            f"{edge['name']}: {'an' if label[:1] in 'aeiou' else 'a'} {label}, "
            f"from {self.nodes[source]['name']} to {self.nodes[target]['name']}"
        )
        if edge_id in self.boils and kind not in ("pump", "turbine", "nozzle"):
            self._boiling_edge(edge)
            return
        if kind in ("gas_line", "turbine", "nozzle"):
            self._gas_machine(edge)
            return
        if kind == "pump":
            self._pump(edge)
            return
        if _phase(edge) == "gas":
            upstream, downstream = self.pressure[source], self.pressure[target]
            position: str | None = None  # a valve's, a regulator's, or a relief valve's: 0 closed, 1 open
            if kind == "regulator":
                position, check = self._regulator(edge), settings["check"] == "yes"
            elif kind == "gas_valve":
                position, check = self._opening(edge), settings["check"] == "yes"
            elif kind == "relief_valve":
                position, check = self._relief(edge, upstream, downstream), False
            else:  # a gas orifice
                check = False
            opening = position or "State(1.0)"
            if check:
                opening = self.assign(
                    f"{base}_open",
                    _derived("0.0", f"{position}.value if {upstream}.value >= {downstream}.value else 0.0"),
                    "as open as it is, but shut to gas flowing back",
                )
            discharge = self.eased(base, opening, upstream, downstream)
            cda = self.knob(edge, "cda")
            gas, temperature = self.gas[source], self.temperature[source]
            gas_constant, gamma = f"{gas}.gas_constant", f"{gas}.specific_heat_ratio"
            enthalpy = f"{gas}.enthalpy"
            if self.network and not check:
                self.comment("Whichever way it flows, it's the gas at the end it comes from")
                other, forward = self.gas[target], f"{upstream}.value >= {downstream}.value"
                gas_constant = self._carried(base, "gas_constant", forward, gas_constant, f"{other}.gas_constant")
                gamma = self._carried(base, "gamma", forward, gamma, f"{other}.specific_heat_ratio")
                enthalpy = self._carried(base, "enthalpy", forward, enthalpy, f"{other}.enthalpy")
                temperature = self._carried(base, "temperature", forward, temperature, self.temperature[target])
            orifice = _call(
                "CompressibleOrifice",
                repr(edge_id),
                "net",
                upstream_total_pressure=upstream,
                upstream_total_temperature=temperature,
                downstream_pressure=downstream,
                discharge_coefficient=discharge,
                cross_sectional_area=cda,
                gas_constant=gas_constant,
                specific_heat_ratio=gamma,
                upstream_static_enthalpy=enthalpy,
                upstream_static_temperature=temperature,
            )
            self.flow[edge_id] = f"{self.assign(base, orifice, own=True)}.mass_flow"
            if position is not None:
                self.outputs[f"{edge_id}.position"] = self.positions.get(edge_id, position)
            return
        tank = self.liquid_of[edge_id]
        density = self.density[source]
        upstream, downstream = self.liquid_pressure[source], self.liquid_pressure[target]
        if kind != "line":
            density = self._carried(
                base, "density", f"{upstream}.value >= {downstream}.value", density, self.density.get(target)
            )
        if kind == "line":
            flow = f"State({_number(self._first_flow(settings, 1000.0))})"
            if self.network:
                flow = self.assign(f"{base}_flow", flow, "kg/s, solved for")
            if self.network and self.density.get(target, density) != density:
                density = self._carried(base, "density", f"{flow}.value >= 0.0", density, self.density[target])
            f, k = self._friction(edge, flow), self.knob(edge, "loss_coefficient")
            ratio = settings["diameter"] / settings["length"]
            start = settings["friction_factor"] + settings["loss_coefficient"] * ratio
            self.comment("Fittings' K added to the tubing's friction: (f L/D + K) ρv²/2 is (f + K D/L) L/D ρv²/2")
            friction = self.assign(
                f"{base}_friction", _derived(_number(start), f"{f}.value + {k}.value * {_number(ratio)}")
            )
            line = _call(
                "DarcyWeisbach",
                repr(edge_id),
                "net",
                mass_flow=flow,
                upstream_pressure=upstream,
                downstream_pressure=downstream,
                length=_number(settings["length"]),
                hydraulic_diameter=_number(settings["diameter"]),
                density=density,
                friction_factor=friction,
            )
            self.flow[edge_id] = f"{self.assign(base, line, own=True)}.mass_flow"
        elif kind in ("valve", "orifice", "relief_valve"):
            if kind == "valve":
                opening = self._opening(edge)
            elif kind == "relief_valve":
                opening = self._relief(edge, upstream, downstream)
            else:
                opening = "State(1.0)"
            discharge = self.eased(base, opening, upstream, downstream)
            cda = self.knob(edge, "cda")
            restriction = _call(
                "DischargeCoefficient",
                repr(edge_id),
                "net",
                upstream_pressure=upstream,
                downstream_pressure=downstream,
                density=density,
                discharge_coefficient=discharge,
                cross_sectional_area=cda,
            )
            self.flow[edge_id] = f"{self.assign(base, restriction, own=True)}.mass_flow"
            if kind != "orifice":
                self.outputs[f"{edge_id}.position"] = self.positions.get(edge_id, opening)
        else:  # a cavitating venturi
            vapor = self.vapor[tank]
            if self.network and source in self.liquid:
                vapor = f"{self.liquid[source]}.saturation_pressure"  # at its inlet's own temperature
            self.emit(f"run.needs_vapor_pressure({edge_id!r}, {tank!r}, {vapor})")
            recovery = self.knob(edge, "recovery")
            cda = self.knob(edge, "cda")
            self.comment(
                "Cavitating, its flow is CdA √(2ρ(P1 − Pv)); not, CdA/√(1 − R) √(2ρ ΔP): the two meet where it starts "
                "to cavitate, at ΔP = (1 − R)(P1 − Pv)"
            )
            unchoked = self.assign(
                f"{base}_noncavitating",
                _derived(
                    _number(1.0 / math.sqrt(1.0 - settings["recovery"])), f"1.0 / math.sqrt(1.0 - {recovery}.value)"
                ),
            )
            unchoked = self.eased(base, unchoked, upstream, downstream)
            venturi = _call(
                "CavitatingVenturi",
                repr(edge_id),
                "net",
                upstream_pressure=upstream,
                downstream_pressure=downstream,
                density=density,
                throat_area=cda,
                vapor_pressure=vapor,
                pressure_recovery_factor=recovery,
                cavitating_discharge_coefficient="1.0",
                noncavitating_discharge_coefficient=unchoked,
            )
            name = self.assign(base, venturi, own=True)
            self.flow[edge_id] = f"{name}.mass_flow"
            self.outputs[f"{edge_id}.cavitating"] = self.assign(
                f"{base}_cavitating",
                _derived("0.0", f"cavitating({upstream}, {downstream}, {vapor}, {recovery})"),
                "1 while it cavitates, as CavitatingVenturi decides it",
            )

    def _carried(self, base: str, what: str, forward: str, source: str, target: str | None) -> str:
        """A property of what a network's edge carries: its inlet node's while it flows forward (forward: an expression
        that says so), and its outlet node's while it flows back. A P&ID's: its inlet's."""
        if not self.network or target is None or target == source:
            return source
        return self.assign(f"{base}_{what}", _derived("0.0", f"{source}.value if {forward} else {target}.value"))

    def _friction(self, edge: dict[str, Any], flow: str) -> str:
        """A line's friction factor: its setting's, or, in a network, what its roughness and its flow make it."""
        if edge["settings"].get("roughness") is None:
            return self.knob(edge, "friction_factor")
        edge_id = edge["id"]
        ends = [self._viscosity(edge[end], _phase(edge)) for end in ("source", "target")]
        viscosity = self._carried(self.base[edge_id], "viscosity", f"{flow}.value >= 0.0", *ends)
        name = self._rough(
            self.base[edge_id],
            edge_id,
            flow,
            viscosity,
            _number(edge["settings"]["diameter"]),
            self.knob(edge, "roughness"),
        )
        self.frictions[edge_id] = f"{name}.friction_factor"
        self.outputs[f"{edge_id}.friction_factor"] = f"{name}.friction_factor"
        self.outputs[f"{edge_id}.reynolds"] = f"{name}.reynolds_number"
        return self.frictions[edge_id]

    def _rough(self, base: str, part_id: str, flow: str, viscosity: str, diameter: str, roughness: str) -> str:
        """A round tube's Friction, by its roughness (m): its name."""
        area = _number(math.pi * float(diameter) ** 2 / 4)
        friction = _call(
            "Friction",
            repr(f"{part_id}:friction"),
            "net",
            mass_flow=flow,
            friction_factor="State(0.02)",
            hydraulic_diameter=diameter,
            dynamic_viscosity=viscosity,
            cross_sectional_area=area,
            roughness=roughness,
        )
        return self.assign(f"{base}_colebrook", friction, "its friction factor: Colebrook's, at its Reynolds number")

    def _viscosity(self, node_id: str, phase: str) -> str:
        """The viscosity of what a node holds of a phase, as code: a State."""
        held = (self.gas if phase == "gas" else self.liquid).get(node_id)
        if held is None:  # a user-defined liquid's is the same everywhere
            return self._custom_viscosity(self.liquid_of[node_id])
        if phase == "gas":
            settings = self.nodes[node_id]["settings"]
            fluid = self.gas_of.get(node_id, settings.get("gas", "Nitrogen"))
            lacks = self.gas_model_of.get(node_id, settings.get("gas_model", "real")) == "real"
        else:
            fluid, lacks = self.nodes[self.liquid_of[node_id]]["settings"]["fluid"], True
        if fluid != "NitrousOxide" or not lacks:
            return f"{held}.dynamic_viscosity"
        key = f"{node_id}:{phase}"
        if key not in self.viscosities:
            temperature = (self.temperature if phase == "gas" else self.liquid_temperature)[node_id]
            self.viscosities[key] = self.assign(
                f"{self.base[node_id]}_viscosity",
                f"nitrous_viscosity({temperature}, liquid={phase != 'gas'})",
                "Pa·s: ESDU's, as ThermoProp has none for real nitrous oxide",
            )
        return self.viscosities[key]

    def _custom_viscosity(self, tank: str) -> str:
        if tank not in self.viscosities:
            value = self.nodes[tank]["settings"].get("viscosity")
            if value is None:
                raise Unrunnable(
                    f"{self.nodes[tank]['name']}'s liquid has no viscosity, which its lines' friction needs"
                )
            self.viscosities[tank] = self.assign(f"{self.base[tank]}_viscosity", f"State({_number(value)})", "Pa·s")
        return self.viscosities[tank]

    def _first_flow(self, settings: dict[str, Any], flux: float) -> float:
        """The flow a line starts from, kg/s: none, over time; steady, in a network, that of a flux (kg/s·m²: a liquid at
        about 1 m/s), as friction has no slope at none and the solver takes many tries, or gives up, from there."""
        return flux * math.pi * float(settings["diameter"]) ** 2 / 4.0 if self.steady and self.network else 0.0

    def _pump(self, edge: dict[str, Any]) -> None:
        """A pump at its speed: FullFlow's ConstantDensityPump settles its flow where its head (its curve, pump_head)
        raises the pressure before it to the pressure past it."""
        edge_id, settings = edge["id"], edge["settings"]
        base = self.base[edge_id]
        boils = edge_id in self.boils
        before = self._port(edge["source"], edge) if boils else {}
        density = before["density"] if boils else self.density[edge["source"]]
        upstream, downstream = self.liquid_pressure[edge["source"]], self.liquid_pressure[edge["target"]]
        flow = self.assign(
            f"{base}_flow",
            self.solved(f"{_number(settings['rated_flow'])} * {density}.value"),
            "kg/s, solved for: from its rated flow",
        )
        speed = self.assign(f"{base}_speed", f"State({_number(settings['speed'])})", "rpm")
        shutoff, rated_head = self.knob(edge, "shutoff_head"), self.knob(edge, "rated_head")
        head = self.assign(
            f"{base}_head",
            _call(
                "pump_head",
                flow,
                density,
                speed,
                rated_speed=_number(settings["rated_speed"]),
                shutoff=shutoff,
                rated_head=rated_head,
                rated_flow=_number(settings["rated_flow"]),
            ),
            "m: its curve at its flow and speed",
        )
        pump = _call(
            "ConstantDensityPump",
            repr(edge_id),
            "net",
            mass_flow=flow,
            rotor_speed=speed,
            head_rise=head,
            density=density,
            upstream_pressure=upstream,
            discharge_pressure=downstream,
        )
        self.assign(base, pump, own=True)
        self.flow[edge_id] = flow
        source = edge["source"]
        enthalpy = before["enthalpy"] if boils else f"{self.liquid[source]}.enthalpy" if source in self.liquid else None
        if self.network and enthalpy:
            # What its shaft puts in goes on with the liquid: its head's work over its efficiency.
            work = f"9.80665 * {head}.value / {_number(settings['efficiency'])}"
            self.leaves[edge_id] = self.assign(
                f"{base}_leaves", _derived("0.0", f"{enthalpy}.value + {work}"), "J/kg: past it"
            )
        self.outputs[f"{edge_id}.head"] = head

    def _gas_machine(self, edge: dict[str, Any]) -> None:
        """A gas line (FullFlow's FlowTube: friction and the gas's inertia), a gas turbine at its speed (GasTurbine, its
        torque its efficiency's share of the ideal expansion, turbine_torque), or a nozzle (IsentropicNozzle, into the
        pressure past it)."""
        edge_id, kind, settings = edge["id"], edge["type"], edge["settings"]
        base = self.base[edge_id]
        source, target = edge["source"], edge["target"]
        upstream, downstream = self.pressure[source], self.pressure[target]
        temperature = self.temperature[source]
        if edge_id in self.boils:
            before = self._port(source, edge)
            lookup = _call(
                "Lookup",
                repr(f"{edge_id}:gas_properties"),
                "net",
                "IdealGas",
                repr(self.boils[edge_id]),
                pressure=upstream,
                temperature=temperature,
            )
            gas = self.assign(f"{base}_gas", lookup, "what's before it, as an ideal gas")
            enthalpy = before["enthalpy"]
        else:
            gas = self.gas[source]
            enthalpy = f"{gas}.enthalpy"
        if kind == "gas_line":
            past = {"downstream_density": f"{self.gas[target]}.density"} if target in self.gas else {}
            flow = f"State({_number(self._first_flow(settings, 100.0))})"
            if edge_id in self.joined.values():
                self.comment("Run as lossless: its friction is too little to solve for, so its ends share a pressure")
                self.flow[edge_id] = self.assign(f"{base}_flow", "State(0.0)", "kg/s, solved for: what fills the next")
                return
            if self.network:
                flow = self.assign(f"{base}_flow", flow, "kg/s, solved for")
            friction, k = self._friction(edge, flow), self.knob(edge, "loss_coefficient")
            ratio = _number(settings["diameter"] / settings["length"])
            self.comment("Fittings' K added to the tubing's friction: (f L/D + K) ρv²/2 is (f + K D/L) L/D ρv²/2")
            losses = f"{friction}.value + {k}.value * {ratio}"
            if self.network:
                self.comment("FlowTube's friction reads its inlet's density: flowing back, it's scaled to its outlet's")
                scale = f"(1.0 if {flow}.value >= 0.0 else {gas}.density.value / {self.gas[target]}.density.value)"
                losses = f"({losses}) * {scale}"
            friction = self.assign(f"{base}_friction", _derived("0.02", losses))
            tube = _call(
                "FlowTube",
                repr(edge_id),
                "net",
                mass_flow=flow,
                upstream_static_pressure=upstream,
                downstream_static_pressure=downstream,
                length=_number(settings["length"]),
                hydraulic_diameter=_number(settings["diameter"]),
                upstream_density=f"{gas}.density",
                friction_factor=friction,
                **past,
            )
            self.flow[edge_id] = f"{self.assign(base, tube, own=True)}.mass_flow"
        elif kind == "turbine":
            speed = self.assign(f"{base}_speed", f"State({_number(settings['speed'])})", "rpm")
            flow_parameter, efficiency = self.knob(edge, "flow_parameter"), self.knob(edge, "efficiency")
            torque = self.assign(
                f"{base}_torque",
                _call(
                    "turbine_torque",
                    speed,
                    efficiency,
                    flow_parameter,
                    upstream,
                    temperature,
                    downstream,
                    f"{gas}.gas_constant",
                    f"{gas}.specific_heat_ratio",
                ),
                "N·m: its efficiency's share of the gas's ideal expansion",
            )
            turbine = _call(
                "GasTurbine",
                repr(edge_id),
                "net",
                rotor_speed=speed,
                torque=torque,
                flow_parameter=flow_parameter,
                upstream_total_pressure=upstream,
                upstream_total_temperature=temperature,
                discharge_pressure=downstream,
                gas_constant=f"{gas}.gas_constant",
                specific_heat_ratio=f"{gas}.specific_heat_ratio",
                upstream_total_enthalpy=enthalpy,
            )
            name = self.assign(base, turbine, own=True)
            self.flow[edge_id] = f"{name}.mass_flow"
            self.leaves[edge_id] = f"{name}.discharge_total_enthalpy"  # what it gives the gas past it: cooled
            self.outputs[f"{edge_id}.power"] = f"{name}.shaft_power"
        else:
            nozzle = _call(
                "IsentropicNozzle",
                repr(edge_id),
                "net",
                upstream_total_pressure=upstream,
                upstream_total_temperature=temperature,
                ambient_pressure=downstream,
                specific_heat_ratio=f"{gas}.specific_heat_ratio",
                gas_constant=f"{gas}.gas_constant",
                throat_area=self.knob(edge, "throat_area"),
                expansion_ratio=_number(settings["expansion_ratio"]),
                upstream_total_enthalpy=enthalpy,
            )
            name = self.assign(base, nozzle, own=True)
            self.flow[edge_id] = f"{name}.mass_flow"
            self.outputs[f"{edge_id}.exit_mach"] = f"{name}.exit_mach_number"
            self.outputs[f"{edge_id}.exit_pressure"] = f"{name}.exit_static_pressure"
            self.outputs[f"{edge_id}.exit_velocity"] = f"{name}.exit_velocity"

    def eased(self, base: str, coefficient: str, upstream: str, downstream: str) -> str:
        """A restriction's discharge coefficient, eased off within 500 Pa of no pressure drop (library.eased): its
        variable."""
        return self.assign(
            f"{base}_cd",
            f"eased({coefficient}, {upstream}, {downstream})",
            "its discharge coefficient, eased off near no pressure drop",
        )

    def _opening(self, edge: dict[str, Any]) -> str:
        """A valve's position: fixed, or following its command channel (0 closed to 1 open), as fast as its opening
        time lets it move."""
        edge_id, settings = edge["id"], edge["settings"]
        base = self.base[edge_id]
        channel = self.linked(edge, "command")
        sequenced = self.sequenced.get(edge_id, {})
        ranked = [] if self.steady else sequenced.get("ranked", [])
        if channel is None and not ranked:
            position = self.assign(f"{base}_position", f"State({_number(settings['position'])})", "0 closed, 1 open")
            return self._throttled(edge, position)
        timer = next((one for one in ranked if one["does"] == "timer"), {})
        command = ""
        if channel is not None:
            delay = {"delay": _number(timer["delay"])} if timer.get("delay") else {}
            command = self.assign(
                f"{base}_{'timer' if len(ranked) > 1 else 'command'}",
                _call(
                    "run.travel" if sequenced.get("throttle") else "run.command",
                    repr(f"{edge_id}.command"),
                    closed=_number(settings["closed_value"]),
                    opened=_number(settings["open_value"]),
                    otherwise=_number(settings["position"]),
                    **delay,
                ),
                f"{channel}, as 0 closed to 1 open",
            )
        if len(ranked) > 1 or not command:  # more than its timer: _sequences says which moves it
            self.timers[edge_id] = command
            # Where the highest ranked that knows before the run starts has it.
            first = next((one["does"] for one in ranked if one["does"] in ("timer", "controller")), "")
            start = f"{command}.value" if first == "timer" else _number(settings["position"])
            command = self.assign(f"{base}_command", f"State({start})", "where its sequences have it, as the run goes")
            self.commands[edge_id] = command
        position = self.assign(f"{base}_position", f"State({command}.value)")
        opening_time = self.knob(edge, "opening_time")
        actuator = _call(
            "Actuator",
            repr(f"{edge_id}:actuator"),
            "net",
            command=command,
            position=position,
            minimum="0.0",
            maximum="1.0",
            rate_limit=_derived(_number(1.0 / settings["opening_time"]), f"1.0 / {opening_time}.value"),
        )
        self.line(actuator.render(), "It moves to its command, no faster than its opening time allows")
        return self._throttled(edge, position)

    def _throttled(self, edge: dict[str, Any], position: str) -> str:
        """How open a valve is, as a share of its full CdA: its position, but a throttle valve's by its table."""
        self.positions[edge["id"]] = position
        curve = self.sequenced.get(edge["id"], {}).get("curve")
        if not curve:
            return position
        positions, shares = (_listed("[", [_number(row[at]) for row in curve], "]") for at in (0, 1))
        return self.assign(
            f"{self.base[edge['id']]}_share",
            _call("run.throttled", position, positions, shares),
            "its CdA there, as a share of its full one",
        )

    def _read(self, reads: dict[str, str]) -> str:
        """The variable a sequence reads: a part's output (part.output), as the run reports it."""
        part, output = reads["part"], reads["output"]
        reading = self.probes.get(f"{part}.{output}")
        if reading is None and output == "pressure_drop" and part in self.edges:
            edge = self.edges[part]
            ends = self.pressure if _phase(edge) == "gas" else self.liquid_pressure
            reading = f"({ends[edge['source']]} - {ends[edge['target']]})"
        if reading is None and output in ("temperature", "liquid_temperature"):
            reading = self.liquid_temperature.get(part) or self.temperature.get(part)
        if reading is None and output == "liquid_volume" and part in self.stored:  # its fluid can boil
            volume = _number(self.nodes[part]["settings"]["volume"])
            reading = f"run.liquid_left({self.stored[part]}, {self.boils[part]!r}, {volume})"
        if reading is None and output == "gas_temperature":
            reading = self.temperature.get(part)
        if reading is None:
            named = {**self.nodes, **self.edges, **self.solids}.get(part, {}).get("name", part)
            raise Unrunnable(f"{named}'s {output.replace('_', ' ')} can't be read while a run goes")
        return reading

    def _sequences(self) -> None:
        """What moves the valves as the run goes, and what ends it (fullflow/sequences.py, sequences_of): written last, as
        they read what the rest works out."""
        for edge_id, command in self.commands.items():
            edge = self.edges[edge_id]
            self.emit("")
            self.comment(
                f"{edge['name']}'s sequences, highest rank first: the first with something to say moves it. They read the "
                "network once a time step"
            )
            ranked = [self._sequence(edge_id, one).render("", 4) for one in self.sequenced[edge_id]["ranked"]]
            self.emit(f"run.sequences({edge_id!r}, {command}, {_number(edge['settings']['position'])}, [")
            for one in ranked:
                self.lines.extend(textwrap.indent(f"{one},", "    ").split("\n"))
            self.emit("])")
        for one in self.job.get("sequences", {}).get("stops", []):
            self.emit("")
            self.line(
                _call(
                    "run.stop",
                    repr(one["name"]),
                    repr(one["reads"]["part"]),
                    self._read(one["reads"]),
                    repr(one["way"]),
                    _number(one["at"]),
                    delay=_number(one["delay"]),
                ).render(),
                "it ends the run there",
            )

    def _sequence(self, edge_id: str, one: dict[str, Any]) -> _Call:
        name, does = repr(one["name"]), one["does"]
        if does == "timer":
            return _call("run.timed", name, self.timers[edge_id])
        reading = self._read(one["reads"])
        if does == "switch":
            rules = {
                key: f"({rule[0]!r}, {_number(rule[1])}, {_number(rule[2])})" if rule else "None"
                for key, rule in (("opens", one["opens"]), ("closes", one["closes"]))
            }
            return _call("run.switch", name, reading, **rules, cancels=repr(one["cancels"]))
        if does == "hold":
            numbers = {key: _number(one[key]) for key in ("limit", "until", "position", "delay", "until_delay")}
            return _call("run.hold", name, reading, way=repr(one["way"]), **numbers, cancels=repr(one["cancels"]))
        if does == "follow":
            readings, positions = (_listed("[", [_number(row[at]) for row in one["rows"]], "]") for at in (0, 1))
            return _call("run.follow", name, reading, readings, positions)
        gains = {key: _number(one[key]) for key in ("proportional", "integral", "derivative", "rate")}
        around = _number(self.edges[edge_id]["settings"]["position"])
        return _call(
            "run.controller",
            name,
            reading,
            _number(one["target"]),
            repr(f"{one['id']}.target"),
            **gains,
            around=around,
            raises=repr(one["raises"]),
        )

    def _regulator(self, edge: dict[str, Any]) -> str:
        """A regulator's opening: where the pressure it holds (where it flows to) puts it, solved with the rest in each
        step. (FullFlow's Actuator would move it once a step, a step behind the little volume of tubing after it.)"""
        base = self.base[edge["id"]]
        sensed = self.pressure[edge["target"]]
        setpoint, droop = self.knob(edge, "setpoint"), self.knob(edge, "droop")
        self.comment("It opens as the pressure it holds falls below its set pressure, fully open at its droop below it")
        return self.assign(
            f"{base}_position", f"(({setpoint} - {sensed}) / {droop}).clip(0.0, 1.0)", "0 closed, 1 open"
        )

    def _relief(self, edge: dict[str, Any], upstream: str, downstream: str) -> str:
        """A relief valve's opening: where its inlet's pressure over its outlet's puts it, between its cracking and its
        set pressure, solved with the rest in each step, as a regulator's is. Reseating below where it cracks, or
        staying open, it also depends on what it did before (library.Run.reseating, popping), which a steady run, one
        operating point, has none of."""
        edge_id, settings = edge["id"], edge["settings"]
        base = self.base[edge_id]
        setpoint = self.knob(edge, "set_pressure")
        if settings["cracking_pressure"] is not None:
            cracking = self.assign(
                f"{base}_cracking", f"State({_number(settings['cracking_pressure'])})", "Pa: where it starts to open"
            )
        else:
            cracking = self.assign(
                f"{base}_cracking",
                f"{setpoint} * (1.0 - {_number(settings['cracking_margin'])})",
                "Pa: its margin below its set pressure, where it starts to open",
            )
        over = self.assign(
            f"{base}_over", f"{upstream} - {downstream}", "Pa: its inlet's pressure over its outlet's, which lifts it"
        )
        reseats = settings["reseat_pressure"]
        if not self.steady and settings["stay_open"] == "yes":
            self.comment("It pops fully open when it cracks, and stays open")
            opening = str(_call("run.popping", repr(edge_id), over, cracking))
        elif not self.steady and reseats is not None and reseats < cracking_pressure(settings):
            self.comment(
                "It opens from its cracking pressure to its set pressure, and as the pressure falls holds its opening "
                "until it's on the line from fully open at its set pressure to shut at its reseat pressure"
            )
            opening = str(_call("run.reseating", repr(edge_id), over, setpoint, cracking, _number(reseats)))
        else:
            self.comment("It opens from its cracking pressure to its set pressure, and closes the same way")
            opening = f"(({over} - {cracking}) / ({setpoint} - {cracking})).clip(0.0, 1.0)"
        position = self.assign(f"{base}_position", opening, "0 closed, 1 open")
        self.reliefs[edge_id] = settings["stay_open"] == "yes"
        inlet = self.nodes[edge["source"]]
        if self.steady and inlet["type"] == "gas_junction" and not self._holds(inlet) and edge_id not in self.boils:
            self.line(
                f"run.start_relieving({upstream}, {downstream}, {setpoint}, {cracking})",
                "where the solver looks from: with it shut, no pressure there may move any flow",
            )
        return position

    # --- what nodes hold ------------------------------------------------------------------------------------------

    def _storage(self) -> None:
        """Each liquid junction balances its flows; each gas junction keeps its gas, and each tank under an ullage its
        liquid and its gas."""
        liquid_in: dict[str, list[str]] = {node_id: [] for node_id in self.nodes}
        liquid_out: dict[str, list[str]] = {node_id: [] for node_id in self.nodes}
        for edge_id, edge in self.edges.items():
            if _phase(edge) != "gas":
                liquid_out[edge["source"]].append(self.flow[edge_id])
                liquid_in[edge["target"]].append(self.flow[edge_id])
        for node_id, node in self.nodes.items():
            settings = node["settings"]
            if node_id in self.boils:
                if node_id in self.stored and not (self.steady and node["type"] == "tank"):
                    self.emit("")
                    self._boiling_balance(node)
            elif self._compresses(node):
                self.emit("")
                self._compressed_volume(node)
            elif node["type"] == "junction" and not self._pins(node, "pressure"):
                self.emit("")
                self.comment(f"{node['name']}: what flows in flows out")
                junction = _call(
                    "Volume",
                    repr(node_id),
                    "net",
                    pressure=self.pressure[node_id],
                    mass_flow_in=_total(liquid_in[node_id]),
                    mass_flow_out=_total(liquid_out[node_id]),
                )
                self.assign(self.base[node_id], junction, own=True)
                self._liquid_mixing(node)
            elif node_id in self.mixes:
                self.emit("")
                self._liquid_mixing(node)
            elif node["type"] == "gas_junction" and not self._holds(node):
                self.emit("")
                vessel = settings["wall"] == "vessel"
                walled = vessel and self._walled(node)
                self.comment(
                    f"{node['name']}: its gas"
                    + (
                        ", exchanging heat with its vessel's wall"
                        if walled
                        else " (no heat moves through its vessel's wall: an hA of 0)"
                        if vessel
                        else ""
                    )
                )
                heat = self._heated(node_id, self._wall(node) if walled else None)
                if heat:
                    self.heat[node_id] = heat
                self._gas_volume(node, _number(settings["volume"]), name=self.base[node_id], heat=heat)
            elif node["type"] == "tank" and self._stores(node):
                self.emit("")
                if self._apart(node):
                    self._layers_kept(node)
                    continue
                self._tank_storage(node, liquid_in[node_id], liquid_out[node_id])

    def _compressed_volume(self, node: dict[str, Any]) -> None:
        """A node's compressed liquid: a Volume whose mass FullFlow keeps, so its pressure rises as more flows in than
        out, and whose energy it keeps too, which makes a pressure wave as fast as the liquid's sound (at a constant
        temperature it would be slower: by a third, in liquid oxygen). A user-defined liquid has no temperature: its
        bulk modulus is all it has."""
        node_id = node["id"]
        base, liquid = self.base[node_id], self.liquid.get(node_id)
        self.comment(f"{node['name']}: its liquid, whose pressure rises as more flows in than out")
        lines = self.assign(
            f"{base}_lines",
            _listed("[", self._lines(node_id, "liquid", self.liquid), "]"),
            "each line's flow, 1.0 if it flows in (-1.0 out), and the enthalpy at its other end",
        )
        energy: dict[str, object] = {}
        if liquid is not None:
            energy = {
                "temperature": self.liquid_temperature[node_id],
                "internal_energy": f"{liquid}.internal_energy",
                "enthalpy": f"{liquid}.enthalpy",
                "energy_variable": '"temperature"',
                "total_enthalpy_in": _derived("0.0", f"enthalpy_in({lines}, {liquid}.enthalpy)"),
            }
            heat = self._heated(node_id, None)
            if heat:
                energy["heat_rate"] = heat
        volume = _call(
            "Volume",
            repr(node_id),
            "net",
            pressure=self.pressure[node_id],
            volume=_number(node["settings"]["volume"]),
            density=self.density[node_id],
            mass_flow_in=_derived("0.0", f"entering({lines})"),
            mass_flow_out=_derived("0.0", f"leaving({lines})"),
            **energy,
        )
        self.compressed[node_id] = f"({self.assign(base, volume, own=True)}, {liquid}, {lines})"

    def _compressed(self) -> None:
        """Where the nodes of compressed liquid start, and what the run watches of them."""
        if self.compressible["start"] == "steady":
            known = [
                f"{node_id!r}: {self.liquid_pressure[node_id]}"
                for node_id in self.liquid_pressure
                if node_id not in self.compressed
            ]
            edges = [
                f"({edge['source']!r}, {edge['target']!r}, {self.outputs.get(f'{edge_id}.position', 'None')})"
                for edge_id, edge in self.edges.items()
                if _phase(edge) != "gas"
            ]
            self.emit("")
            self.comment(
                "They start from the steady solution: their flows balanced, with the boundary values and valves as they "
                "are at the start (each path: its ends, and its valve's position)"
            )
            nodes = [f"{node_id!r}: {code}" for node_id, code in self.compressed.items()]
            self.emit(
                _call(
                    "run.settle",
                    _listed("{", nodes, "}"),
                    known=_listed("{", known, "}"),
                    edges=_listed("[", edges, "]"),
                ).render()
            )

        def of(node_id: str) -> tuple[str, str]:
            """A node's liquid (its Lookup, or a user-defined one's density and bulk modulus), and its vapor pressure."""
            tank, liquid = self.liquid_of[node_id], self.liquid.get(node_id)
            if liquid is None:
                return f"({self.density[node_id]}, {_number(self._stiffness(tank))})", self.vapor[tank]
            return liquid, f"{liquid}.saturation_pressure"

        watched = [f"{node_id!r}: ({self.pressure[node_id]}, {of(node_id)[1]})" for node_id in self.compressed]
        lines = []
        for edge in self.edges.values():
            at = next((one for one in (edge["source"], edge["target"]) if one in self.compressed), None)
            if edge["type"] == "line" and at is not None:
                length = _number(edge["settings"]["length"])
                lines.append(f"({edge['source']!r}, {edge['target']!r}, {length}, {of(at)[0]})")
        self.emit("")
        self.comment(
            "It stops where one boils (vapor in a line isn't modeled), reports each one's highest and lowest pressure, "
            "and says whether its time step follows a pressure wave down its lines"
        )
        self.emit(_call("run.compressible", _listed("{", watched, "}"), lines=_listed("[", lines, "]")).render())

    def _liquid_mixing(self, node: dict[str, Any]) -> None:
        """A network's liquid junction's temperature: its volume of liquid, warmed or cooled by what flows in, from
        whichever end it comes, and by the heat edges at it."""
        node_id = node["id"]
        if node_id not in self.mixes:
            return
        base, liquid = self.base[node_id], self.liquid[node_id]
        lines = self.assign(
            f"{base}_lines",
            _listed("[", self._lines(node_id, "liquid", self.liquid), "]"),
            "each line's flow, 1.0 if it flows in (-1.0 out), and the enthalpy at its other end",
        )
        added = "".join(f" + {one}.value" for one in self.heated.get(node_id, [])).replace("+ -", "- ")
        if self.steady:
            start = self.assign(
                f"{base}_start", f"{self.liquid_temperature[node_id]}.value", "K: its own, if nothing flows"
            )
            self.line(
                _call(
                    "Balance",
                    repr(f"{node_id}:mixing"),
                    "net",
                    variable=self.liquid_temperature[node_id],
                    function=f"mixed({lines}, {liquid}, {start}, State(0.0).derive_from(lambda: 0.0{added}))",
                ).render(),
                "Its liquid's temperature: what flows in, mixed",
            )
            return
        self.line(
            _call(
                "Solid",
                repr(f"{node_id}:mixing"),
                "net",
                temperature=self.liquid_temperature[node_id],
                mass=_derived("1.0", f"{liquid}.density.value * {_number(node['settings']['volume'])}"),
                specific_heat=f"{liquid}.specific_heat_cp",
                heat_rate=_derived("0.0", f"liquid_heat({lines}, {liquid}.enthalpy){added}"),
            ).render(),
            "Its liquid's heat: a lumped heat capacity (FullFlow's Solid) of its volume of liquid",
        )

    def _tank_storage(self, tank: dict[str, Any], liquid_in: list[str], liquid_out: list[str]) -> None:
        """A tank's liquid, and its ullage's gas over it (a Balance holds them at one pressure), exchanging heat with
        the tank's wall (a Solid) by Convection."""
        tank_id, settings = tank["id"], tank["settings"]
        base = self.base[tank_id]
        walled = self._walled(tank)
        self.comment(
            f"{tank['name']}: its liquid, and its ullage's gas over it"
            + (", exchanging heat with its wall" if walled else " (no heat moves through its wall: an hA of 0)")
        )
        held = _call(
            "Volume",
            repr(f"{tank_id}:liquid"),
            "net",
            pressure=self.liquid_pressure[tank_id],
            volume=f"State({_number(settings['liquid_volume'])})",
            density=self.density[tank_id],
            mass_flow_in=_total(liquid_in),
            mass_flow_out=_total(liquid_out),
        )
        held = self.assign(f"{base}_liquid_node", held)
        self.held[tank_id] = held
        heat = self._heated(tank_id, self._wall(tank) if walled else None)
        if heat:
            self.heat[tank_id] = heat
        collapse = self.knob(tank, "collapse_factor")
        self.comment("The ullage is what the liquid leaves of the tank")
        ullage = self._gas_volume(
            tank,
            f"{_number(settings['volume'])} - {held}.volume",
            collapse=collapse,
            heat=heat,
            name=f"{base}_ullage",
        )
        self.line(
            _call(
                "Balance",
                repr(f"{tank_id}:surface"),
                "net",
                variable=f"{held}.volume",
                function=f"{held}.pressure - {ullage}.pressure",
            ).render(),
            "The liquid's pressure is the ullage's, where they meet",
        )
        self.outputs[f"{tank_id}.liquid_volume"] = f"{held}.volume"
        self.outputs[f"{tank_id}.gas_temperature"] = self.temperature[tank_id]

    def _heated(self, node_id: str, wall: str | None) -> str | None:
        """The heat into a node's gas: its wall's, and the heat edges' (_thermal), as one expression (None: none)."""
        terms = ([wall] if wall else []) + self.heated.get(node_id, [])
        if len(terms) <= 1:
            return terms[0] if terms else None
        return self.assign(f"{self.base[node_id]}_heat", " + ".join(terms).replace("+ -", "- "), "W: into its gas")

    # --- two-phase flow -------------------------------------------------------------------------------------------

    def _boiling_node(self, node: dict[str, Any]) -> None:
        """A node whose fluid can be liquid, vapor, or both (twophase.py): inside the network, a Stored, whose density
        and temperature the run solves for, and its pressure with them; at the boundary, or held to what was measured, its
        pressure and temperature, which _port reads its fluid at."""
        node_id, kind, settings = node["id"], node["type"], node["settings"]
        base, fluid = self.base[node_id], self.boils[node_id]
        tank = kind == "tank" and settings["mode"] == "ullage"
        if tank and self._pins(node, "pressure"):
            self.comment(f"{node['name']}: a tank of {fluid} under its own vapor, held to the pressure measured")
            pressure = self.following(node, "pressure", settings["pressure"], f"{base}_pressure")
            temperature = self.assign(
                f"{base}_temperature", _call("boiling_at", repr(fluid), pressure), "K: where it boils"
            )
        elif kind in ("source", "tank") and not tank:
            self.comment(f"{node['name']}: a {'gas supply' if kind == 'source' else 'tank at a pressure'}, of {fluid}")
            pressure = self.following(node, "pressure", settings["pressure"], f"{base}_pressure")
            temperature = self.following(node, "temperature", settings["temperature"], f"{base}_temperature")
        elif (kind == "gas_junction" and self._holds(node)) or (
            kind == "junction" and self._pins(node, "pressure") and self.linked(node, "temperature") is not None
        ):
            self.comment(f"{node['name']}: a node of {fluid}, held to the pressure measured, at a temperature given")
            pressure = self.following(node, "pressure", settings.get("pressure", 101325.0), f"{base}_pressure")
            temperature = self.following(node, "temperature", settings["temperature"], f"{base}_temperature")
        else:
            what = f"a tank of {fluid} under its own vapor" if tank else f"a node of {fluid}"
            self.comment(
                f"{node['name']}: {what}, liquid, vapor, or both, in equilibrium: its density and temperature are solved "
                "for"
            )
            start = self.starting(
                node, "pressure", self.two_phase["pressures"].get(node_id, settings.get("pressure")), low=1000.0
            )
            first = self.starting(node, "temperature", settings["temperature"])
            temperature = self.assign(f"{base}_temperature", self.solved(first), "K, solved for")
            extra: dict[str, object] = {"liquid": repr(kind != "gas_junction")}
            if tank:
                extra = {"liquid_share": _number(settings["liquid_volume"] / settings["volume"])}
            stored = _call(
                "Stored",
                repr(f"{node_id}:fluid"),
                "net",
                repr(fluid),
                volume=_number(settings["volume"]),
                starts_at=start,
                temperature=temperature,
                **extra,
            )
            self.stored[node_id] = self.assign(f"{base}_fluid", stored)
            pressure = f"{self.stored[node_id]}.pressure"
            if self._pins(node, "pressure"):
                self.measured_at[node_id] = self.following(
                    node, "pressure", settings.get("pressure", 101325.0), f"{base}_measured"
                )
        self.pressure[node_id] = self.liquid_pressure[node_id] = pressure
        self.temperature[node_id] = self.liquid_temperature[node_id] = temperature
        if kind in ("source", "tank") and not tank:
            held = self._port(node_id, {"id": node_id, "type": "line", "phase": "liquid" if kind == "tank" else "gas"})
            self.line(
                f"run.holds({node_id!r}, {held['name']}, liquid={kind == 'tank'})", "a check that it's that phase"
            )

    def _port(self, node_id: str, edge: dict[str, Any]) -> dict[str, str]:
        """What a node gives an edge whose fluid can boil: its fluid's density, temperature, and enthalpy, as code. A
        tank gives its liquid to a liquid's edge and its vapor to a gas's."""
        node, fluid = self.nodes[node_id], self.boils[edge["id"]]
        base = self.base[node_id]
        tank = node["type"] == "tank" and node["settings"]["mode"] == "ullage"
        side = ("vapor" if _phase(edge) == "gas" else "liquid") if tank else ""
        key = (node_id, fluid, side)
        if key in self.ports:
            return self.ports[key]
        density = "density"
        if node_id in self.stored and not tank:
            name = self.stored[node_id]
        elif node_id in self.stored:
            stored = self.stored[node_id]
            draw = _call(
                "Drawn",
                repr(f"{node_id}:{side}"),
                "net",
                repr(fluid),
                density=f"{stored}.density",
                temperature=self.temperature[node_id],
                bottom=repr(side == "liquid"),
            )
            name = self.assign(
                f"{base}_{side}",
                draw,
                f"what leaves {node['name']} by its {'bottom: its liquid' if side == 'liquid' else 'top: its vapor'}, "
                "while it has any",
            )
            density = "drawn"
        else:
            liquid = side == "liquid" or node["type"] in ("tank", "junction") and side != "vapor"
            pressure = self.liquid_pressure[node_id] if liquid else self.pressure[node_id]
            temperature = self.liquid_temperature if liquid or node_id not in self.temperature else self.temperature
            extra = {"liquid": "True"} if liquid else {}
            if tank and node_id not in self.boils:
                extra["always"] = "True"  # its ullage's model has it stay so
            held = _call(
                "Held",
                repr(f"{node_id}:{fluid}{f':{side}' if side else ''}"),
                "net",
                repr(fluid),
                pressure=pressure,
                temperature=temperature[node_id],
                **extra,
            )
            name = self.assign(f"{base}_{side or 'fluid'}", held, f"{fluid}, at its pressure and temperature")
        self.ports[key] = {
            "name": name,
            "density": f"{name}.{density}",
            "temperature": self.liquid_temperature[node_id] if side != "vapor" else self.temperature[node_id],
            "enthalpy": f"{name}.enthalpy",
        }
        return self.ports[key]

    def _boiling_edge(self, edge: dict[str, Any]) -> None:
        """An edge whose fluid can boil: a line (Passage), or anything with a CdA (Restriction), at what's at the end the
        flow comes from."""
        edge_id, kind, settings = edge["id"], edge["type"], edge["settings"]
        base, fluid = self.base[edge_id], self.boils[edge_id]
        source, target = edge["source"], edge["target"]
        ends = self.pressure if _phase(edge) == "gas" else self.liquid_pressure
        upstream, downstream = ends[source], ends[target]
        before, past = self._port(source, edge), self._port(target, edge)
        states = {
            "upstream_pressure": upstream,
            "upstream_density": before["density"],
            "upstream_temperature": before["temperature"],
            "downstream_pressure": downstream,
            "downstream_density": past["density"],
            "downstream_temperature": past["temperature"],
        }
        if kind in ("line", "gas_line"):
            first = self._first_flow(settings, 1000.0 if kind == "line" else 100.0)
            flow = self.assign(f"{base}_flow", f"State({_number(first)})", "kg/s, solved for")
            passage = _call(
                "Passage",
                repr(edge_id),
                "net",
                repr(fluid),
                mass_flow=flow,
                **states,
                length=_number(settings["length"]),
                hydraulic_diameter=_number(settings["diameter"]),
                roughness=self.knob(edge, "roughness"),
                loss_coefficient=self.knob(edge, "loss_coefficient"),
            )
            self.passages[edge_id] = self.assign(base, passage, own=True)
            self.frictions[edge_id] = self.outputs[f"{edge_id}.friction_factor"] = f"{base}.friction_factor"
            self.outputs[f"{edge_id}.reynolds"] = f"{base}.reynolds_number"
            self.flow[edge_id] = flow
            return
        position: str | None = None
        extra: dict[str, object] = {}
        model = self.two_phase["flow"]
        if kind in ("valve", "gas_valve"):
            position = self._opening(edge)
        elif kind == "regulator":
            position = self._regulator(edge)
        elif kind == "relief_valve":
            position = self._relief(edge, upstream, downstream)
        elif kind == "venturi":
            extra["recovery"] = self.knob(edge, "recovery")
            model = "equilibrium"  # its throat's long enough to boil in, and it chokes there
        if position is not None:
            extra["opening"] = position
        if settings.get("check") == "yes":
            extra["one_way"] = "True"
        restriction = _call(
            "Restriction",
            repr(edge_id),
            "net",
            repr(fluid),
            **states,
            effective_area=self.knob(edge, "cda"),
            model=repr(model),
            **extra,
        )
        name = self.assign(base, restriction, own=True)
        self.flow[edge_id] = f"{name}.mass_flow"
        if position is not None:
            self.outputs[f"{edge_id}.position"] = self.positions.get(edge_id, position)
        self.outputs[f"{edge_id}.{'cavitating' if kind == 'venturi' else 'choked'}"] = f"{name}.choked"

    def _boiling_balance(self, node: dict[str, Any]) -> None:
        """The mass and energy of a node whose fluid can boil (Kept), with what flows in bringing the enthalpy of where it
        came from."""
        node_id = node["id"]
        base = self.base[node_id]
        lines = []
        for edge_id, edge in self.edges.items():
            for end, other, sign in (("target", "source", "1.0"), ("source", "target", "-1.0")):
                if edge[end] == node_id:
                    there = self._port(edge[other], edge)["enthalpy"]
                    if end == "target" and edge_id in self.leaves:
                        there = self.leaves[edge_id]  # what a pump's or a turbine's shaft did to it
                    lines.append(f"({self.flow[edge_id]}, {sign}, {there}, {self._port(node_id, edge)['enthalpy']})")
        self.comment(f"{node['name']}: its mass and energy")
        at = self.assign(
            f"{base}_lines",
            _listed("[", lines, "]"),
            "each line's flow, 1.0 if it flows in (-1.0 out), the enthalpy at its other end, and what it takes from here",
        )
        extra: dict[str, object] = {}
        heat = self._heated(node_id, None)
        if heat:
            self.heat[node_id] = extra["heat"] = heat
        if self.steady:
            extra["steady"] = "True"
        balance = "Kept"
        if node_id in self.measured_at:
            balance, extra["pinned"] = "Pinned", self.measured_at[node_id]
        kept = _call(balance, repr(node_id), "net", self.stored[node_id], at, **extra)
        self.kept[node_id] = self.assign(base, kept, own=True)

    def _two_phase(self) -> None:
        """Where the nodes whose fluid can boil start, and what the run watches of them."""
        kinds = {"junction": "liquid", "gas_junction": "gas", "tank": "tank"}
        nodes = [
            f"{node_id!r}: ({kinds[self.nodes[node_id]['type']]!r}, {name})" for node_id, name in self.kept.items()
        ]
        known = [f"{node_id!r}: {name}" for node_id, name in self.liquid_pressure.items() if node_id not in self.kept]
        known += [
            f"{node_id!r}: {name}"
            for node_id, name in self.pressure.items()
            if node_id not in self.kept and node_id not in self.liquid_pressure
        ]
        edges = [
            f"({edge['source']!r}, {edge['target']!r}, {self.outputs.get(f'{edge_id}.position', 'None')})"
            for edge_id, edge in self.edges.items()
            if edge_id in self.boils
        ]
        lines = [
            f"({self.edges[edge_id]['source']!r}, {self.edges[edge_id]['target']!r}, "
            f"{_number(self.edges[edge_id]['settings']['length'])}, {name})"
            for edge_id, name in self.passages.items()
        ]
        ullages = {
            node_id: self.boils[edge_id]
            for edge_id, edge in self.edges.items()
            for node_id in (edge["source"], edge["target"])
            if edge_id in self.boils
            and _phase(edge) != "gas"
            and self.nodes[node_id]["type"] == "tank"
            and node_id not in self.boils
            and node_id not in self.layers
        }
        wet = [
            (edge_id, edge["source"])
            for edge_id, edge in self.edges.items()
            if edge_id in self.boils and edge["type"] in ("turbine", "nozzle")
        ]
        extra: dict[str, object] = {}
        if ullages:
            extra["ullages"] = repr(ullages)
        if wet:
            extra["wet"] = repr(wet)
        self.emit("")
        self.comment(
            "Where the nodes whose fluid can boil start: a liquid's from the steady solution, or as typed, and a gas's and "
            "a tank's as typed (known: the pressures held; edges: each one's ends, and its valve's position; lines: each "
            "one's ends and length)"
        )
        self.emit(
            _call(
                "run.two_phase",
                _listed("{", nodes, "}"),
                known=_listed("{", known, "}"),
                edges=_listed("[", edges, "]"),
                lines=_listed("[", lines, "]"),
                steady=repr(self.two_phase["start"] == "steady"),
                **extra,
            ).render()
        )

    def _carries(self, node_id: str) -> str:
        """What a correlation reads of a node whose fluid can boil: a Carried's name."""
        if node_id not in self.carries:
            edge = {"id": node_id, "type": "line", "phase": "liquid"}
            held = self._port(node_id, edge) if node_id not in self.stored else {"name": self.stored[node_id]}
            self.carries[node_id] = self._carried_by(
                f"{node_id}:properties", held["name"], node_id, f"{self.base[node_id]}_properties"
            )
        return self.carries[node_id]

    def _carried_by(self, component: str, holds: str, node_id: str, wanted: str) -> str:
        carried = _call(
            "Carried",
            repr(component),
            "net",
            repr(self.boils[node_id]),
            density=f"{holds}.density",
            temperature=f"{holds}.temperature",
        )
        return self.assign(wanted, carried, "its fluid's properties (boiling, its liquid's and vapor's, mixed by mass)")

    def _chilled(self, edge_id: str, edge: dict[str, Any], wall: str) -> str:
        """The coefficient of a wall a fluid that can boil flows past, through every regime of a chilldown."""
        node_id = edge["b"]
        if node_id not in self.boils:
            raise Unrunnable(
                f"{edge['name']}'s boiling correlation needs a fluid that can boil: turn on Two-phase flow (Properties > "
                f"Models), and hold one in {self.nodes[node_id]['name']}"
            )
        held = (
            self.stored.get(node_id) or self._port(node_id, {"id": node_id, "type": "line", "phase": "liquid"})["name"]
        )
        found = self.assign(
            f"{self.base[edge_id]}_boiling",
            _call(
                "WallBoiling",
                repr(f"{edge_id}:coefficient"),
                "net",
                repr(self.boils[node_id]),
                wall_temperature=wall,
                density=f"{held}.density",
                temperature=f"{held}.temperature",
                mass_flow=self._passing(edge_id, edge),
                hydraulic_diameter=_number(edge["hydraulic_diameter"]),
            ),
            "W/m²·K: a film of vapor, transition, nucleate boiling, or no boiling, by how hot the wall is",
        )
        return f"{found}.convection_coefficient"

    def _warm(self, node_id: str) -> str:
        """The output that's a node's temperature, as an edge of a fluid that can boil finds it."""
        sided = self.nodes[node_id]["type"] == "tank"
        return f"s[{f'{node_id}.liquid_temperature' if sided else f'{node_id}.temperature'!r}]"

    def _boiling_details(self, node: dict[str, Any]) -> None:
        """What a node whose fluid can boil reports besides its pressure: what its component works out as it goes, and
        what's worked out from that after the solve."""
        node_id, kind, settings = node["id"], node["type"], node["settings"]
        fluid, out, later = self.boils[node_id], self.outputs, self.worked_out
        key = f"{node_id}."
        if kind == "outlet" and len({one for one in self.ports if one[0] == node_id}) != 1:
            return  # more than one fluid goes there: neither's properties are its own
        tank = kind == "tank"
        at = f"s[{key + 'liquid_temperature' if tank else key + 'temperature'!r}]"
        out[key + ("liquid_temperature" if tank else "temperature")] = self.liquid_temperature[node_id]
        if tank and settings["mode"] == "ullage":
            out[key + "gas_temperature"] = self.temperature[node_id]
            if node_id not in self.stored:
                return
            stored, total = self.stored[node_id], _number(settings["volume"])
            out[key + "_mean_density"] = f"{stored}.density"
            out[key + "gas_fraction"] = f"{stored}.quality"

            def of(what: str) -> str:
                return f"fluid_property({fluid!r}, s[{key + '_mean_density'!r}], {at}, {what!r})"

            later[key + "vapor_pressure"] = of("vapor_pressure")
            later[key + "margin"] = f"s[{key + 'pressure'!r}] - s[{key + 'vapor_pressure'!r}]"
            later[key + "density"], later[key + "gas_density"] = of("liquid_density"), of("vapor_density")
            later[key + "gas_volume_fraction"] = of("void")
            mass, vapor = f"s[{key + '_mean_density'!r}] * {total}", f"s[{key + 'gas_fraction'!r}]"
            later[key + "liquid_fraction"] = f"1.0 - {vapor}"
            later[key + "liquid_mass"], later[key + "gas_mass"] = f"{mass} * (1.0 - {vapor})", f"{mass} * {vapor}"
            later[key + "ullage_volume"] = f"s[{key + 'gas_volume_fraction'!r}] * {total}"
            later[key + "fill"] = f"1.0 - s[{key + 'gas_volume_fraction'!r}]"
            later[key + "liquid_volume"] = f"{total} - s[{key + 'ullage_volume'!r}]"
        else:
            held = self.stored.get(node_id) or next(
                one["name"] for name, one in self.ports.items() if name[0] == node_id
            )
            out[key + "density"], out[key + "enthalpy"] = f"{held}.density", f"{held}.enthalpy"
            out[key + "gas_fraction"] = f"{held}.quality"
            of_it = f"{fluid!r}, s[{key + 'density'!r}], {at}"
            later[key + "gas_volume_fraction"] = f"fluid_property({of_it}, 'void')"
            if kind in ("tank", "junction"):
                later[key + "vapor_pressure"] = f"fluid_property({of_it}, 'vapor_pressure')"
                later[key + "margin"] = f"s[{key + 'pressure'!r}] - s[{key + 'vapor_pressure'!r}]"
            if kind == "gas_junction":
                later[key + "gas_mass"] = (
                    f"s[{key + 'density'!r}] * s[{key + 'gas_fraction'!r}] * {_number(settings['volume'])}"
                )
        if node_id in self.heat and kind != "junction":
            out[key + "_heat_out"] = self.heat[node_id].removeprefix("-")
            later[key + "heat"] = f"{'-' if self.heat[node_id].startswith('-') else ''}s[{key + '_heat_out'!r}]"

    # --- a FullFlow network's solids --------------------------------------------------------------------------------

    def _thermal(self) -> None:
        """Each solid's temperature (a boundary's held, one inside the network solved for), each heat edge's heat, and
        each solid inside the network keeping what comes in (FullFlow's Solid). A heat edge's heat goes into its first
        node (a solid) from its second, as FullFlow's components have it; what goes into a fluid node goes into its
        gas, where the run keeps its gas's energy (_heated), and leaves a liquid's or a held one's temperature as it
        is."""
        if not self.solids:
            return
        self.emit("")
        self.comment("The solids: each one's temperature, held at a boundary, solved for inside the network")
        temperature: dict[str, str] = {}
        for solid_id, solid in self.solids.items():
            base = self.base[solid_id]
            if solid["boundary"]:
                temperature[solid_id] = self._solid_value(
                    solid_id, "temperature", solid["temperature"], f"{base}_temperature", "K: held"
                )
            else:
                temperature[solid_id] = self.assign(
                    f"{base}_temperature", self.solved(_number(self._solid_start(solid_id))), "K, solved for"
                )
            self.outputs[f"{solid_id}.temperature"] = temperature[solid_id]
        into: dict[str, list[str]] = {solid_id: [] for solid_id in self.solids}
        for edge_id, edge in self.heat_edges.items():
            self.emit("")
            heat = self._heat_edge(edge_id, edge, temperature)
            into[edge["a"]].append(heat)
            gone = f"-{heat}"
            if edge["b"] in self.solids:
                into[edge["b"]].append(gone)
            elif self._keeps_heat(edge["b"]):
                self.heated.setdefault(edge["b"], []).append(gone)
            else:
                self.comment(
                    f"{self.nodes[edge['b']]['name']} stays at its temperature: the run doesn't keep the energy of "
                    "what it holds (a tank's liquid, a boundary, or one held to what was measured)"
                )
            self.outputs[f"{edge_id}.heat_rate"] = self.assign(
                f"{self.base[edge_id]}_heat",
                _derived("0.0", f"-{heat}.value" if edge["forward"] else f"{heat}.value"),
                "W: from its first node to its second",
            )
        for solid_id, solid in self.solids.items():
            base = self.base[solid_id]
            terms = list(into[solid_id])
            if not solid["boundary"]:
                source = self._solid_value(solid_id, "heat", solid["heat"], f"{base}_heat_source", "W: put into it")
                terms.append(source)
            values = " + ".join(f"{one}.value" for one in terms).replace("+ -", "- ") if terms else "0.0"
            total = self.assign(f"{base}_heat_in", _derived("0.0", values), "W: all the heat into it")
            self.outputs[f"{solid_id}.heat_rate"] = total
            if solid["boundary"]:
                continue
            self.line(
                _call(
                    "Solid",
                    repr(solid_id),
                    "net",
                    temperature=temperature[solid_id],
                    mass=_number(solid["mass"]),
                    specific_heat=self._heat_capacity(solid_id, temperature[solid_id]),
                    heat_rate=total,
                ).render(),
                f"{solid['material']}: its specific heat at its "
                + ("temperature" if solid.get("specific_heats") else "starting temperature"),
            )

    def _heat_capacity(self, solid_id: str, temperature: str) -> str:
        """A solid's specific heat: at its starting temperature, or, with two-phase flow, at its temperature as it goes."""
        solid = self.solids[solid_id]
        curve = solid.get("specific_heats")
        if not curve:
            return _number(solid["specific_heat"])
        points = _listed("[", [f"({_number(at)}, {_number(cp)})" for at, cp in curve], "]")
        return self.assign(
            f"{self.base[solid_id]}_specific_heat",
            _call("heat_capacity", temperature, points),
            f"J/kg·K: {solid['material']}'s, from its value at each of these temperatures (K)",
        )

    def _solid_start(self, solid_id: str) -> float:
        """The temperature a solid starts from. Steady, where it settles doesn't depend on it: it's only a guess, and
        from that of a fluid that heats or cools it, the solver finds the solution, where from a wall a hundred kelvin
        off, with a lot of flow past it, it often didn't."""
        for edge in self.heat_edges.values() if self.steady else ():
            fluid = self.nodes.get(edge["b"]) if edge["a"] == solid_id else None
            if fluid is not None and fluid["settings"].get("temperature") is not None:
                return float(fluid["settings"]["temperature"])
        return float(self.solids[solid_id]["temperature"])

    def _solid_value(self, solid_id: str, key: str, constant: float, wanted: str, note: str) -> str:
        """A solid's value that follows its series through the run (data['id.key']), or, with none, stays at constant."""
        return self.assign(wanted, _call("run.following", repr(f"{solid_id}.{key}"), otherwise=_number(constant)), note)

    def _keeps_heat(self, node_id: str) -> bool:
        """Whether the run keeps a fluid node's energy, so heat into it warms it: a gas junction's, a tank's ullage's, a
        liquid junction's."""
        node = self.nodes[node_id]
        if node_id in self.mixes:
            return True
        if node_id in self.boils:
            return node_id in self.stored and not (self.steady and node["type"] == "tank")
        if node["type"] == "gas_junction":
            return not self._holds(node)
        return node["type"] == "tank" and self._stores(node)

    def _fluid_temperature(self, node_id: str, edge: dict[str, Any]) -> str:
        """A fluid node's temperature, as a heat edge reads it: its gas's, its liquid's, or, where the run has none of
        its own (a junction's liquid, an outlet's), the network's setting, held."""
        if node_id in self.temperature:
            return self.temperature[node_id]
        if node_id in self.liquid_temperature:
            return self.liquid_temperature[node_id]
        if "fluid_temperature" not in edge:
            raise Unrunnable(f"Set {self.nodes[node_id]['name']}'s temperature, which {edge['name']} reads")
        return self.assign(
            f"{self.base[node_id]}_temperature", f"State({_number(edge['fluid_temperature'])})", "K: held"
        )

    def _heat_edge(self, edge_id: str, edge: dict[str, Any], temperature: dict[str, str]) -> str:
        """A heat edge's component: its heat into its first node (a solid) from its second, as a State's code."""
        a, b, kind = edge["a"], edge["b"], edge["kind"]
        base = self.base[edge_id]
        hot = temperature[b] if b in temperature else self._fluid_temperature(b, edge)
        other = self.solids[b]["name"] if b in self.solids else self.nodes[b]["name"]
        self.comment(f"{edge['name']}: {kind} between {self.solids[a]['name']} and {other}")
        if kind == "conduction":
            component = _call(
                "Conduction",
                repr(edge_id),
                "net",
                temperature1=temperature[a],
                temperature2=hot,
                thermal_conductivity=f"State({_number(edge['conductivity'])})",
                length=_number(edge["length"]),
                conductive_area=_number(edge["area"]),
            )
        elif kind == "radiation":
            component = _call(
                "Radiation",
                repr(edge_id),
                "net",
                temperature1=temperature[a],
                temperature2=hot,
                emissivity1=_number(edge["emissivity_solid"]),
                emissivity2=_number(edge["emissivity_fluid"]),
                radiative_area1=_number(edge["area"]),
                view_factor12=_number(edge["view_factor"]),
            )
        else:
            coefficient = (
                _number(edge["coefficient"])
                if edge["correlation"] == "user"
                else self._chilled(edge_id, edge, temperature[a])
                if edge["correlation"] == "Boiling"
                else self._forced(edge_id, edge, temperature[a])
                if "hydraulic_diameter" in edge
                else self._natural(edge_id, edge, temperature[a], hot)
            )
            component = _call(
                "Convection",
                repr(edge_id),
                "net",
                surface_temperature=temperature[a],
                fluid_temperature=hot,
                convective_area=_number(edge["area"]),
                convection_coefficient=coefficient,
            )
        return f"{self.assign(base, component, own=True)}.heat_rate"

    def _properties(self, edge: dict[str, Any]) -> str:
        """The properties of what a heat edge's fluid node holds, as its correlation reads them: a Lookup's name."""
        node_id = edge["b"]
        if node_id in self.boils:
            return self._carries(node_id)
        lookup = self.gas.get(node_id) or self.liquid.get(node_id)
        if lookup is None:
            raise Unrunnable(
                f"{edge['name']}'s correlation needs the properties of what {self.nodes[node_id]['name']} holds, which "
                "the run doesn't have (a user-defined liquid): give its coefficient instead"
            )
        return lookup

    def _passing(self, edge_id: str, edge: dict[str, Any]) -> str:
        """The flow past the solid at a heat edge: through the line beside it (a segment's), or along its whole node."""
        if "flow" in edge:
            return self.flow[edge["flow"]]
        node = self.nodes[edge["b"]]
        flows = [
            f"({self.flow[one]}, {sign})"
            for one, there in self.edges.items()
            for end, sign in (("target", "1.0"), ("source", "-1.0"))
            if there[end] == node["id"]
        ]
        extra = ", boundary=True" if node["type"] in ("source", "outlet") or not self._keeps_heat(node["id"]) else ""
        return self.assign(
            f"{self.base[edge_id]}_flow",
            f"passing({_listed('[', flows, ']')}{extra})",
            f"kg/s along {node['name']}: "
            + ("what flows in or out" if extra else "the average of what flows in and what flows out"),
        )

    def _forced(self, edge_id: str, edge: dict[str, Any], wall: str) -> str:
        """A forced-convection coefficient from FullFlow's correlation, with the flow through the line past the solid and
        the fluid's properties at its node; or laminar flow's, where that's more: the correlations are for turbulent
        flow, and fall to nothing (or below it) as it slows."""
        node_id, base, kind = edge["b"], self.base[edge_id], edge["correlation"]
        lookup = self._properties(edge)
        viscosity = self._viscosity_by(node_id, lookup)
        diameter = _number(edge["hydraulic_diameter"])
        area = _number(math.pi * float(edge["hydraulic_diameter"]) ** 2 / 4)
        flow = self._passing(edge_id, edge)
        of = self.edges[edge["flow"]]["name"] if "flow" in edge else self.nodes[node_id]["name"]
        reynolds = self.assign(
            f"{base}_reynolds",
            _derived("1.0", f"max(abs({flow}.value) * {diameter} / ({viscosity}.value * {area}), 1.0)"),
            f"of the flow through {of} (1 at least: with none, FullFlow divides by 0)",
        )
        given = {
            "mass_flow": flow,
            "hydraulic_diameter": diameter,
            "fluid_conductivity": f"{lookup}.thermal_conductivity",
            "fluid_specific_heat": f"{lookup}.specific_heat_cp",
            "cross_sectional_area": area,
            "reynolds_number": reynolds,
        }
        if kind == "SiederTate":
            given["bulk_fluid_dynamic_viscosity"] = viscosity
            given["wall_fluid_dynamic_viscosity"] = f"{self._at_wall(edge_id, node_id, wall)}.dynamic_viscosity"
        else:
            given["fluid_dynamic_viscosity"] = viscosity
        if kind in ("Gnielinski", "Petukhov"):
            if "flow" in edge:
                line = self.edges[edge["flow"]]
                roughness = self.knobs.get(f"{line['id']}.roughness") or _number(line["settings"]["roughness"])
            else:
                roughness = _number(edge["roughness"])
            given["friction_factor"] = self.assign(
                f"{base}_friction",
                f"turbulent_friction({reynolds}, {roughness}, {diameter})",
                "Colebrook's: turbulent flow's, as the correlation is",
            )
        found = self.assign(
            f"{base}_correlation", _call(kind, repr(f"{edge_id}:coefficient"), "net", **given), f"FullFlow's {kind}"
        )
        return self.assign(
            f"{base}_coefficient",
            _derived(
                "0.0",
                f"max({found}.convection_coefficient.value, {LAMINAR} * {lookup}.thermal_conductivity.value / {diameter})",
            ),
            f"W/m²·K: laminar flow's (Nu {LAMINAR}) at least",
        )

    def _viscosity_by(self, node_id: str, lookup: str) -> str:
        """A fluid node's viscosity, as a correlation reads it: its Lookup's, where ThermoProp has one."""
        if node_id in self.boils:
            return f"{lookup}.dynamic_viscosity"
        return self._viscosity(node_id, "gas" if node_id in self.gas else "liquid")

    def _at_wall(self, edge_id: str, node_id: str, wall: str) -> str:
        """What a fluid node holds, at its own pressure and a wall's temperature: a Lookup's name. A liquid stays liquid."""
        if node_id in self.boils:
            held = _call(
                "Held",
                repr(f"{edge_id}:at_wall"),
                "net",
                repr(self.boils[node_id]),
                pressure=self.pressure[node_id],
                temperature=wall,
            )
            held = self.assign(f"{self.base[edge_id]}_at_wall", held, "the fluid, at the wall's temperature")
            return self._carried_by(
                f"{edge_id}:wall_properties", held, node_id, f"{self.base[edge_id]}_wall_properties"
            )
        if node_id in self.gas:
            what, pressure = self._gas_of(node_id), self.pressure[node_id]
        else:
            kind, name = _thermoprop(self.nodes[self.liquid_of[node_id]]["settings"]["fluid"])
            what, pressure = f"liquid_at({kind}), {name!r}", self.liquid_pressure[node_id]
        lookup = _call("Lookup", repr(f"{edge_id}:at_wall"), "net", what, pressure=pressure, temperature=wall)
        return self.assign(f"{self.base[edge_id]}_at_wall", lookup, "the fluid, at the wall's temperature")

    def _natural(self, edge_id: str, edge: dict[str, Any], wall: str, fluid: str) -> str:
        """A natural-convection coefficient from FullFlow's correlation, with the fluid's properties at its node."""
        lookup = self._properties(edge)
        correlation_kwargs: dict[str, str] = {
            "wall_temperature": wall,
            "fluid_temperature": fluid,
            "characteristic_length": _number(edge["characteristic_length"]),
            "fluid_density": f"{lookup}.density",
            "fluid_specific_heat": f"{lookup}.specific_heat_cp",
            "fluid_dynamic_viscosity": f"{lookup}.dynamic_viscosity",
            "fluid_conductivity": f"{lookup}.thermal_conductivity",
            "thermal_expansion_coefficient": f"{lookup}.thermal_expansion_coefficient",
        }
        if edge["correlation"] == "HorizontalPlateConvection":
            correlation_kwargs["faces_up"] = "True" if edge.get("faces_up", "yes") != "no" else "False"
        correlation = _call(
            edge["correlation"],
            repr(f"{edge_id}:coefficient"),
            "net",
            **correlation_kwargs,
        )
        found = self.assign(f"{self.base[edge_id]}_correlation", correlation, f"FullFlow's {edge['correlation']}")
        return f"{found}.convection_coefficient"

    def _walled(self, part: dict[str, Any]) -> bool:
        """Whether heat moves between a part's gas and its wall: its hA isn't 0, it's anchored, or the wall's
        temperature is measured."""
        anchored = any(
            (one["part"], one["key"]) == (part["id"], "heat_transfer") for one in self.job.get("anchors", [])
        )
        return part["settings"]["heat_transfer"] > 0 or anchored or self.linked(part, "wall_temperature") is not None

    def _wall(self, part: dict[str, Any]) -> str:
        """A part's wall (a Solid) trading heat with its gas by Convection: a tank's around its ullage, or a vessel's.
        The heat into the gas."""
        part_id, settings = part["id"], part["settings"]
        base = self.base[part_id]
        wall = self.assign(
            f"{base}_wall_temperature",
            self.solved(self.starting(part, "wall_temperature", settings["wall_temperature"])),
            self.solving(part, "wall_temperature"),
        )
        heat_transfer = self.knob(part, "heat_transfer")
        convection = _call(
            "Convection",
            repr(f"{part_id}:convection"),
            "net",
            surface_temperature=wall,
            fluid_temperature=self.temperature[part_id],
            convective_area="1.0",
            convection_coefficient=heat_transfer,
        )
        convection = self.assign(f"{base}_convection", convection)
        self.emit(
            _call(
                "Solid",
                repr(f"{part_id}:wall"),
                "net",
                temperature=wall,
                mass=_number(settings["wall_mass"]),
                specific_heat=_number(settings["wall_specific_heat"]),
                heat_rate=f"{convection}.heat_rate",
            ).render()
        )
        self.comment("Convection's heat goes into the wall, out of the gas")
        self.outputs[f"{part_id}.wall_temperature"] = wall
        return f"-{convection}.heat_rate"

    def _lines(self, node_id: str, phase: str, holds: dict[str, str]) -> list[str]:
        """Each of a phase's lines at a node, which way it flows in, and the enthalpy of what's at its other end (holds:
        each node's Lookup; None: nothing comes back from there), as code."""
        lines = []
        for edge_id, edge in self.edges.items():
            if (_phase(edge) == "gas") != (phase == "gas"):
                continue
            for end, other, sign in (("target", "source", "1.0"), ("source", "target", "-1.0")):
                if edge[end] == node_id:
                    enthalpy = f"{holds[edge[other]]}.enthalpy" if edge[other] in holds else "None"
                    if edge_id in self.boils:
                        enthalpy = self._port(edge[other], edge)["enthalpy"]
                    if end == "target" and edge_id in self.leaves:
                        # A turbine's gas, cooled by what its shaft took; a pump's liquid, by what its shaft put in.
                        enthalpy = self.leaves[edge_id]
                    lines.append(f"({self.flow[edge_id]}, {sign}, {enthalpy})")
        return lines

    def _gas_volume(
        self, node: dict[str, Any], volume: str, name: str, collapse: str | None = None, heat: str | None = None
    ) -> str:
        """A gas node's Volume: its gas, whose mass and energy FullFlow keeps as it iterates its pressure and
        temperature, with what flows in bringing the enthalpy of where it came from: its variable."""
        node_id = node["id"]
        gas = self.gas[node_id]
        lines = self._lines(node_id, "gas", self.gas)
        at = self.assign(
            f"{self.base[node_id]}_lines",
            _listed("[", lines, "]"),
            "each gas line's flow, 1.0 if it flows in (-1.0 out), and the enthalpy at its other end",
        )
        divided = f" / {collapse}.value" if collapse else ""
        if collapse:
            self.comment("Of the pressurant that flows in, 1 / collapse factor stays as gas")
        extra = {"heat_rate": heat} if heat else {}
        volume_call = _call(
            "Joined" if node_id in self.joined else "Volume",
            repr(f"{node_id}:gas"),
            "net",
            pressure=self.pressure[node_id],
            temperature=self.temperature[node_id],
            volume=volume,
            density=f"{gas}.density",
            internal_energy=f"{gas}.internal_energy",
            enthalpy=f"{gas}.enthalpy",
            energy_variable='"temperature"',
            mass_flow_in=_derived("0.0", f"entering({at}){divided}"),
            total_enthalpy_in=_derived("0.0", f"enthalpy_in({at}, {gas}.enthalpy)"),
            mass_flow_out=_derived("0.0", f"leaving({at})"),
            **extra,
        )
        kept = self.assign(name, volume_call, own=name == self.base[node_id])
        if node_id in self.joined:
            self.line(f"{kept}.through({self.flow[self.joined[node_id]]})", "the flow that fills it")
        return kept

    def _guess_junctions(self) -> None:
        junctions = [
            node_id
            for node_id, node in self.nodes.items()
            if node["type"] == "junction" and not self._pins(node, "pressure") and node_id not in self.boils
        ]
        if not junctions:
            return
        known = [f"{node_id!r}: {name}" for node_id, name in self.pressure.items() if node_id not in junctions]
        edges = [
            f"({edge['source']!r}, {edge['target']!r}, {self.outputs.get(f'{edge_id}.position', 'None')})"
            for edge_id, edge in self.edges.items()
            if edge["source"] in junctions or edge["target"] in junctions
        ]
        self.emit("")
        readings = [
            f"{node_id!r}: {node_id + '.pressure'!r}"
            for node_id in junctions
            if self.linked(self.nodes[node_id], "pressure")
        ]
        self.comment(
            "Each junction's pressure to start from: its pressure transducer's reading (readings), or the average of its "
            "neighbors' through paths open at the start (each path: its ends, and its valve's position), spreading out "
            "from the pressures known"
        )
        extra = {"readings": _listed("{", readings, "}")} if readings else {}
        self.emit(
            _call(
                "run.guess_junctions",
                _listed("{", [f"{node_id!r}: {self.pressure[node_id]}" for node_id in junctions], "}"),
                known=_listed("{", known, "}"),
                edges=_listed("[", edges, "]"),
                **extra,
            ).render()
        )

    # --- what else a FullFlow network's run reports (catalog.DETAILS) -----------------------------------------------

    def _details(self) -> None:
        """What else each part does, for its channels in Yorg: what FullFlow has already (a liquid's density, a gas's
        enthalpy) is reported with the rest (self.outputs); what's worked out from those is worked out after the
        solve, from what's reported (self.worked_out), as State expressions here would be evaluated in every one of
        FullFlow's iterations and slow the run several times over."""
        self.worked_out: dict[str, str] = {}  # by part.output: a NumPy expression of the series reported, s[...]
        for node in self.nodes.values():
            self._node_details(node)
        for edge in self.edges.values():
            self._edge_details(edge)

    def _look_back(self) -> None:
        """What the run says where flow went a way FullFlow's component, or a node's liquid, can't be right about."""
        for one in self.lossless:
            lines = []
            for edge_id in one["edges"]:
                edge = self.edges[edge_id]
                diameter = float(edge["settings"]["diameter"])
                area, long = math.pi * diameter**2 / 4, float(edge["settings"]["length"]) / diameter
                lines.append(f"({edge_id!r}, {edge['source']!r}, {edge['target']!r}, {_number(area)}, {_number(long)})")
            self.emit("")
            self.comment("What friction would have taken at the flows it had, and a note if that isn't next to nothing")
            call = _call("run.check_lossless", "result", repr(one["name"]), _listed("[", lines, "]"))
            self.emit(call.render())
        for tank_id in self.layers:
            self.emit("")
            self.emit(f"run.check_layers(result, {tank_id!r})  # a note if its liquid got much warmer than it boils")
        one_way = [edge_id for edge_id, edge in self.edges.items() if edge["type"] in ("turbine", "nozzle")]
        ends = [
            f"({edge_id!r}, {edge[end]!r}, {sign}, {self.liquid[edge[end]]})"
            for edge_id, edge in self.edges.items()
            for end, sign in (("source", "1.0"), ("target", "-1.0"))
            if _phase(edge) != "gas" and self.nodes[edge[end]]["type"] == "outlet" and edge[end] in self.liquid
        ]
        if one_way or ends:
            self.emit("")
            self.comment("Where flow went a way the model has only roughly, the run says so")
            call = _call("run.look_back", "result", one_way=repr(one_way), ends=_listed("[", ends, "]"))
            self.emit(call.render())

    def _at(self, node_id: str) -> str:
        """The output that's a node's pressure where lines meet it: an outlet's injector manifold's."""
        return f"{node_id}.manifold" if self.nodes[node_id]["type"] == "outlet" else f"{node_id}.pressure"

    def _liquid_of(self, tank: str) -> str | None:
        """A tank's liquid as ThermoProp has it, as code (its class and name), or None for a Custom one."""
        fluid = self.nodes[tank]["settings"]["fluid"]
        if fluid == "Custom":
            return None
        kind, name = _thermoprop(fluid)
        return f"{kind}, {name!r}"

    def _gas_of(self, node_id: str) -> str:
        """A gas node's gas as ThermoProp has it, as code (its class and name)."""
        settings = self.nodes[node_id]["settings"]
        gas = self.gas_of.get(node_id, settings.get("gas", "Nitrogen"))
        real = self.gas_model_of.get(node_id, settings.get("gas_model", "real")) == "real"
        return f"{'Fluid' if real else 'IdealGas'}, {gas!r}"

    def _node_details(self, node: dict[str, Any]) -> None:
        """A node's: its fluid's properties, at its pressure and temperature, from ThermoProp after the solve (library.
        properties); FullFlow's own Lookups of them, reported, would be evaluated in each of its iterations."""
        if node["id"] in self.boils:
            self._boiling_details(node)
            return
        node_id, kind, settings = node["id"], node["type"], node["settings"]
        out, later = self.outputs, self.worked_out
        key = f"{node_id}."

        def s_(name: str) -> str:
            return f"s[{key + name!r}]"

        if kind in ("tank", "junction"):
            tank = node_id if kind == "tank" else self.liquid_of[node_id]
            liquid = self._liquid_of(tank)
            temperature = "liquid_temperature" if kind == "tank" else "temperature"
            if liquid is None:  # Custom: its density and vapor pressure, as given
                later[key + temperature] = (
                    f"{_number(self.nodes[tank]['settings']['temperature'])} + 0 * {s_('pressure')}"
                )
                out[key + "density"], out[key + "vapor_pressure"] = self.density[node_id], self.vapor[tank]
            else:
                if kind == "tank":
                    out[key + temperature] = self.liquid_temperature[tank]
                else:
                    out[key + temperature] = self.liquid_temperature[node_id]
                # A junction's liquid is read just above where it would boil, as FullFlow's Lookup reads it there.
                at = f"{liquid}, {s_('pressure')}, {s_(temperature)}"
                boils = ", above_boiling=True" if kind == "junction" else ""
                later[key + "density"] = f"properties({at}, 'density'{boils})"
                later[key + "enthalpy"] = f"properties({at}, 'enthalpy'{boils})"
                later[key + "vapor_pressure"] = f"properties({at}, 'saturation_pressure')"
            later[key + "margin"] = f"{s_('pressure')} - {s_('vapor_pressure')}"
        if kind == "tank" and self._apart(node):
            # Its liquid may be warmer than it boils, and its gas colder, which ThermoProp has as the other.
            layers = self.layers[node_id]
            for name in ("density", "enthalpy", "gas_density"):
                later.pop(key + name, None)
                out[key + name] = f"{layers}.{name if name == 'gas_density' else f'liquid_{name}'}"
            out[key + "temperature"] = self.liquid_temperature[node_id]
            out[key + "_condensing"] = f"{self.layers[node_id]}.condensing"
            later[key + "boiloff"] = f"-{s_('_condensing')}"
        if kind == "tank" and node_id in self.gas:
            gas_temperature = key + "gas_temperature"
            if gas_temperature not in out:  # one that holds its pressure: its ullage's temperature, reported for this
                gas_temperature = key + "_gas_temperature"
                out[gas_temperature] = self.temperature[node_id]
            at = f"{self._gas_of(node_id)}, {s_('pressure')}, s[{gas_temperature!r}]"
            if key + "gas_density" not in out:
                later[key + "gas_density"] = f"properties({at}, 'density')"
            if node_id in self.held or node_id in self.layers:
                total = _number(settings["volume"])
                volume = s_("liquid_volume")
                liquid_mass = later[key + "liquid_mass"] = f"{volume} * {s_('density')}"
                gas_mass = later[key + "gas_mass"] = f"({total} - {volume}) * {s_('gas_density')}"
                later[key + "liquid_fraction"] = f"share({liquid_mass}, {liquid_mass} + {gas_mass})"
                later[key + "gas_fraction"] = f"share({gas_mass}, {liquid_mass} + {gas_mass})"
                later[key + "fill"] = f"{volume} / {total}"
                later[key + "ullage_volume"] = f"{total} - {volume}"
                later[key + "gas_volume_fraction"] = f"1.0 - {volume} / {total}"
        elif kind == "outlet":
            liquid = self._liquid_of(self.liquid_of[node_id]) if node_id in self.liquid_of else None
            if node_id in self.gas_of and node_id in self.liquid_of:
                pass  # gas and liquid both go there: neither's properties are its own
            elif node_id in self.gas_of or liquid is not None:
                fluid = self._gas_of(node_id) if node_id in self.gas_of else liquid
                boils = ", above_boiling=True" if liquid is not None else ""
                at = f"{fluid}, {s_('manifold')}, {s_('temperature')}"
                later[key + "density"] = f"properties({at}, 'density'{boils})"
                later[key + "enthalpy"] = f"properties({at}, 'enthalpy'{boils})"
        elif kind in ("source", "gas_junction"):
            if kind == "source":
                out[key + "temperature"] = self.temperature[node_id]
            at = f"{self._gas_of(node_id)}, {s_('pressure')}, {s_('temperature')}"
            later[key + "density"] = f"properties({at}, 'density')"
            later[key + "enthalpy"] = f"properties({at}, 'enthalpy')"
            if kind == "gas_junction":
                later[key + "gas_mass"] = f"{s_('density')} * {_number(settings['volume'])}"
        if node_id in self.heat:  # into the gas: what convection takes out of it, less
            out[key + "_heat_out"] = self.heat[node_id].removeprefix("-")
            later[key + "heat"] = f"-{s_('_heat_out')}"

    def _edge_details(self, edge: dict[str, Any]) -> None:
        edge_id, kind, settings = edge["id"], edge["type"], edge["settings"]
        source, target = edge["source"], edge["target"]
        later = self.worked_out
        key = f"{edge_id}."
        flow, upstream, downstream = f"s[{key + 'mass_flow'!r}]", f"s[{self._at(source)!r}]", f"s[{self._at(target)!r}]"
        later[key + "inlet_pressure"], later[key + "outlet_pressure"] = upstream, downstream
        later[key + "pressure_drop"] = f"{upstream} - {downstream}"
        gas = _phase(edge) == "gas"

        def density_at(node_id: str) -> str | None:
            """The output that's the density of what a node gives the edge, or None where it isn't reported."""
            name = f"{node_id}.gas_density" if gas and self.nodes[node_id]["type"] == "tank" else f"{node_id}.density"
            return f"s[{name!r}]" if name in later or name in self.outputs else None

        def through(at_source: str | None, at_target: str | None) -> str | None:
            """A property of what flows through it, from the end it comes from."""
            if at_source is None or at_target is None or at_source == at_target:
                return at_source or at_target
            return f"carried({flow}, {at_source}, {at_target})"

        density = through(density_at(source), density_at(target))
        if density is None:
            return
        if gas:
            later[key + "volume_flow"] = f"{flow} / {density}"
            if kind == "gas_line":
                area = math.pi * float(settings["diameter"]) ** 2 / 4.0
                later[key + "velocity"] = f"{flow} / ({density} * {_number(area)})"
                if key + "reynolds" not in self.outputs:  # run as lossless: its friction is only worked out
                    diameter = _number(settings["diameter"])

                    def viscosity_at(node_id: str) -> str:
                        at = f"s[{self._at(node_id)!r}], s[{f'{node_id}.temperature'!r}]"
                        return f"properties({self._gas_of(node_id)}, {at}, 'dynamic_viscosity')"

                    viscosity = through(viscosity_at(source), viscosity_at(target))
                    later[key + "reynolds"] = f"reynolds({flow}, {diameter}, {viscosity})"
                    roughness = _number(settings["roughness"])
                    later[key + "friction_factor"] = f"friction_along(s[{key + 'reynolds'!r}], {roughness}, {diameter})"
            elif kind == "nozzle":
                # Thrust: what leaves it times its speed, and its exit's pressure over what's past it on its exit's area.
                exit_area = float(settings["throat_area"]) * float(settings["expansion_ratio"])
                thrust = (
                    f"{flow} * s[{key + 'exit_velocity'!r}] + (s[{key + 'exit_pressure'!r}] - {downstream})"
                    f" * {_number(exit_area)}"
                )
                later[key + "thrust"] = thrust
                later[key + "specific_impulse"] = f"share({thrust}, {flow} * 9.80665)"
            return
        later[key + "volume_flow"] = f"{flow} / {density}"
        later[key + "effective_cda"] = f"effective_cda({flow}, {density}, {upstream} - {downstream})"
        if kind == "pump":
            efficiency = float(settings["efficiency"])
            later[key + "power"] = f"{flow} * 9.80665 * s[{key + 'head'!r}] / {_number(efficiency)}"
        if kind == "line":
            diameter = float(settings["diameter"])
            later[key + "velocity"] = f"{flow} / ({density} * {_number(math.pi * diameter * diameter / 4.0)})"

    def _record(self) -> None:
        self.probes = {
            **{f"{node_id}.pressure": self.pressure[node_id] for node_id in self.nodes},
            **{f"{edge_id}.mass_flow": name for edge_id, name in self.flow.items()},
            **self.outputs,
        }
        self.emit("")
        self.comment("What the run reports, by part.output: Piper plots them")
        self.emit("run.record({")
        for key, name in self.probes.items():
            self.emit(f"    {key!r}: {name},")
        self.emit("})")

    def _anchor(self, anchor: dict[str, Any]) -> None:
        parts = {**self.nodes, **self.edges}
        part, sensor = parts[anchor["part"]], parts[anchor["sensor"]]
        setting = next(one for one in BY_TYPE[part["type"]].settings if one.key == anchor["key"])
        link = next(one for one in BY_TYPE[sensor["type"]].links if one.key == anchor["link"])
        named = f"{part['name']}'s {in_words(setting.label)}"
        measured = f"{sensor['name']}'s {in_words(link.label)}"
        knob = f"{anchor['part']}.{anchor['key']}"
        variable = self.knobs.get(knob)
        if variable is None:
            raise Unrunnable(f"{named} doesn't change anything in this model, so it can't be anchored")
        reading = self.probes.get(f"{anchor['sensor']}.{output_of(link)}")
        if reading is None and link.key == "pressure_drop" and anchor["sensor"] in self.edges:
            # Its ΔP, which a run otherwise works out after it's solved: as a State here, for FullFlow to match.
            edge = self.edges[anchor["sensor"]]
            ends = self.pressure if _phase(edge) == "gas" else self.liquid_pressure
            upstream, downstream = ends[edge["source"]], ends[edge["target"]]
            reading = self.assign(
                f"{self.base[anchor['sensor']]}_pressure_drop",
                _derived(f"{upstream}.value - {downstream}.value", f"{upstream}.value - {downstream}.value"),
                "Pa: its inlet's pressure less its outlet's",
            )
        if reading is None:
            raise Unrunnable(f"{measured} has nothing in the run's window to anchor {named} to")
        limits = tuple(_number(one) if one is not None else "None" for one in (setting.minimum, setting.maximum))
        self.emit("")
        self.comment(
            f"{named}, anchored to {measured}: in each time step from start to end, FullFlow moves the knob until the "
            "model reads what the channel measured"
        )
        self.emit(
            _call(
                "run.anchor",
                self.scales.get(knob, variable),
                reading,
                key=repr(f"{anchor['sensor']}.{anchor['link']}"),
                start=_number(anchor["start"]),
                end=_number(anchor["end"]),
                knob=repr(knob),
                named=repr(named),
                measured=repr(measured),
                limits=f"({limits[0]}, {limits[1]})",
                **({"value": variable} if knob in self.scales else {}),
            ).render()
        )
