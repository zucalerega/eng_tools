"""yorg_models: what a Yorg model's script needs besides FullFlow and ThermoProp.

Yorg writes each model as a FullFlow script (script.py) and runs it on the server, and gives the script and these files
(with components.py and twophase.py, the package yorg_models) to read. The script builds the model from FullFlow's own components, with
ThermoProp's properties through FullFlow's Lookup; Run does the rest. It reads the test's channels into the model
(data["part.link"]: a linked channel's times on the test's clock, and its values in SI units), keeps what Piper says
about the run (where it started from, its liquids, its notes), anchors knobs (components.Anchor), and solves it.

The network runs on its own clock from 0 at the window's start: channels are put on that clock, and results go back on
the test's.

It imports nothing of the server's, since it runs in the browser too: ATMOSPHERE and PSI are catalog.py's.
"""

import math
import re
import time
from collections.abc import Callable
from typing import Any

import numpy as np
from fullflow import (
    Actuator,
    Balance,
    DarcyWeisbach,
    DerivativeError,
    FullFlowError,
    Network,
    Sensor,
    Sequence,
    Solid,
    State,
    SteadyState,
    Transient,
    Volume,
)
from fullplot import Trace

from .components import TURBULENT_FROM, Anchor, Boiling, Friction, Joined, Recorder, tube_friction
from .controls import Asked, Commander, Controller, Follow, Hold, Stop, Switch, Timed, landing, through
from .twophase import (
    LEAST,
    Carried,
    Drawn,
    Emptied,
    Freezing,
    Held,
    Kept,
    Layered,
    LayersKept,
    Passage,
    Pinned,
    Restriction,
    Stepping,
    Stored,
    WallBoiling,
    _nitrous,
    boiling_at,
    brisk,
    fluid_named,
    fluid_property,
    heat_capacity,
)

__all__ = [
    "ATMOSPHERE",
    "Anchor",
    "Carried",
    "Drawn",
    "Friction",
    "Held",
    "Joined",
    "Kept",
    "Layered",
    "LayersKept",
    "ModelError",
    "Passage",
    "Pinned",
    "Recorder",
    "Restriction",
    "Run",
    "Stored",
    "WallBoiling",
    "above",
    "boiling_at",
    "carried",
    "cavitating",
    "compressed",
    "compressible_at",
    "eased",
    "effective_cda",
    "enthalpy_in",
    "entering",
    "fluid_property",
    "friction_along",
    "heat_capacity",
    "leaving",
    "liquid_at",
    "liquid_heat",
    "mixed",
    "nitrous_viscosity",
    "passing",
    "properties",
    "pump_head",
    "quickly",
    "reynolds",
    "share",
    "side_of",
    "turbine_torque",
    "turbulent_friction",
]

ATMOSPHERE = 101325.0  # Pa
PSI = 6894.757  # Pa
MAX_POINTS = 2000  # results per output: plenty to plot, small to send
BOILING = 1.0001  # a liquid's properties are read this much above where it would boil, if its node's pressure is below
EASE = 500.0  # Pa (0.07 psi): within this pressure drop of none, a restriction's flow turns linear (see eased)
LOSSLESS = 1e-3  # of the pressure: the most friction a segmentized node's lines may lose, to be left out
WARMER = 2.0  # K: how far over where it boils a tank's liquid gets before the run says so (check_layers)
SHUT = 1e-3  # a relief valve open less than this is shut, as the run says when it cracked and shut
FLASHED = 1e-6  # the share of a node's mass that has to be vapor (or liquid) to say there's any
TRICKLE = 1e-6  # kg/s: what flows into a liquid node in a steady run is mixed with this much of what it held
RECORDER = "results"  # the component whose attributes are a run's outputs
KNOB = "knob:"  # what an anchored knob is recorded under, before its part.key
ON = "on:"  # and whether its anchor held it
HELD = 0.9  # an anchor that held its knob for less of its span than this says so
STARTS = (10, 100)  # a first time step FullFlow can't start in: taken in this many steps, then this many
FINE = 20  # time steps a pressure wave takes to cross a network's lines, for its later swings to come out well
BENDS = 500  # the most rows of a throttle valve's position over time the solver lands a step on, each
COMMANDED = 1e-6  # s: how long a valve's command takes to change
# FullFlow's transient solver (and its steady sweep): each time step solved to within rtol of its implicit equations.
# FullFlow chooses the rest itself (its Jacobians, its tolerances, how often it retries a step), since 5.0. A model's
# script still adds components in the order values flow (commands, then valves and flows, then what nodes hold).
SOLVER = {"rtol": 1e-6}

# Told the run's time as it goes, by whoever runs the script (the server's runner, to say how far a run has got).
progress: Callable[[float], None] | None = None
# Told the run's time and what it reports (by part.output: their States) as it goes, for a plot that follows a
# transient run (the server's runner).
live: Callable[[float, dict[str, Any]], None] | None = None

Series = tuple[np.ndarray, np.ndarray]


class ModelError(Exception):
    """What's wrong with a model or its run, in words, for Piper to say."""


# A gas node's lines: each (its flow, 1.0 if it flows into the node or -1.0 if out of it, the enthalpy of the gas at
# its other end). Gas flowing in brings the enthalpy of where it came from; gas flowing out takes the node's own.


def entering(edges: list[tuple[Any, float, Any]]) -> float:
    """What flows into a gas node, kg/s."""
    return sum(max(sign * flow.value, 0.0) for flow, sign, _ in edges)


def leaving(edges: list[tuple[Any, float, Any]]) -> float:
    """What flows out of a gas node, kg/s."""
    return sum(max(-sign * flow.value, 0.0) for flow, sign, _ in edges)


def enthalpy_in(edges: list[tuple[Any, float, Any]], own: Any) -> float:
    """The enthalpy of what flows into a gas node (own: the node's, when nothing does), J/kg."""
    mass = energy = 0.0
    for flow, sign, enthalpy in edges:
        inflow = max(sign * flow.value, 0.0)
        if inflow > 0.0:  # a line that can't bring gas in has no enthalpy to read
            mass += inflow
            energy += inflow * enthalpy.value
    return energy / mass if mass > 0.0 else own.value


def above(pressure: Any, boiling: Any) -> State:
    """Where to read a liquid's properties at a node: its pressure, or, below where the liquid would boil (boiling:
    its saturation pressure, None above its critical point), just above that. A junction drained to the atmosphere
    still holds liquid, as far as the model knows, and ThermoProp's vapor there would be no liquid's density."""

    def value() -> float:
        floor = boiling.value
        if floor is None or not math.isfinite(floor):
            return pressure.value
        return max(pressure.value, floor * BOILING)

    return State(value()).derive_from(value)


def liquid_at(kind: Any) -> Callable[..., Any]:
    """A ThermoProp class (kind) for a Lookup of a node's liquid at its own temperature, read just above where it would
    boil there if its pressure is below that (see above)."""

    def state(fluid: str, pressure: float, temperature: float) -> Any:
        found = kind(fluid, pressure=pressure, temperature=temperature)
        boiling = found.saturation_pressure
        if boiling is None or not math.isfinite(boiling) or pressure >= boiling * BOILING:
            return found
        return kind(fluid, pressure=boiling * BOILING, temperature=temperature)

    return state


class _Read:
    """A liquid's properties as compressible_at reads them (state: ThermoProp's, or one below). FullFlow's
    Lookup calls the update method of what it was given before, where it has one, in place of the function it was made
    with: ThermoProp's own would go past what that function does where the liquid would boil, and give its vapor."""

    def __init__(self, state: Any):
        self._state = state

    def __getattr__(self, name: str) -> Any:
        if name in ("_state", "update", "solve"):
            raise AttributeError(name)
        return getattr(self._state, name)


class _Stretched(_Read):
    """A liquid below where it boils, still liquid: as it is where it boils, but as much less dense as its stiffness
    there has it. A step may end a little below boiling, and the run stops there (components.Boiling); vapor's
    density, or one that didn't change, would leave the solver nothing to end it with."""

    def __init__(self, edge: Any, above: Any, step: float, pressure: float):
        super().__init__(edge)
        stiffness = edge.density * step / (above.density - edge.density)  # Pa: its isothermal bulk modulus
        self.pressure = pressure
        self.density = edge.density * math.exp((pressure - edge.pressure) / stiffness)
        self.internal_energy = edge.internal_energy
        self.enthalpy = edge.internal_energy + pressure / self.density


def side_of(kind: Any, liquid: bool) -> Callable[..., Any]:
    """A ThermoProp class (kind) for a Lookup of a tank's liquid, or of its own gas over it, not mixed: which it is, even
    where its pressure would have it the other, as it is just before it would boil or condense."""

    def state(fluid: str, pressure: float, temperature: float) -> Any:
        pure = fluid_named(fluid)
        if temperature < pure.critical_temperature:
            boils = pure.saturated(temperature)[0]
            pressure = max(pressure, boils * BOILING) if liquid else min(pressure, boils * (2.0 - BOILING))
        return _Read(kind(fluid, pressure=pressure, temperature=temperature))

    return state


class _Energy:
    """A liquid's enthalpy at a pressure and temperature, for one ThermoProp works out slowly (a propellant's: 15 ms,
    ten times its density, and a run reads it at every node thousands of times): a polynomial through ThermoProp's own
    values at 5 pressures by 5 temperatures of each cell (2 MPa by 5 K) the run goes through, within 0.02 J/kg of it."""

    CELL = (2e6, 5.0)  # Pa, K
    AT = np.cos(np.pi * np.arange(5) / 4)  # Chebyshev's points, from 1 to -1: a cell's edges are shared
    WEIGHTS = np.array([0.5, -1.0, 1.0, -1.0, 0.5])  # their barycentric weights

    def __init__(self, kind: Any, fluid: str):
        self._kind, self._fluid = kind, fluid
        self._cells: dict[tuple[int, int], np.ndarray] = {}

    def at(self, pressure: float, temperature: float) -> float:
        places = pressure / self.CELL[0], temperature / self.CELL[1]
        cell = (math.floor(places[0]), math.floor(places[1]))
        if cell not in self._cells:
            pressures, temperatures = (
                (index + (self.AT + 1.0) / 2.0) * size for index, size in zip(cell, self.CELL, strict=True)
            )
            self._cells[cell] = np.array(
                [
                    [self._kind(self._fluid, pressure=max(p, 1e3), temperature=t).enthalpy for t in temperatures]
                    for p in pressures
                ]
            )
        rows, columns = (self._shares(2.0 * (place - index) - 1.0) for place, index in zip(places, cell, strict=True))
        return float(rows @ self._cells[cell] @ columns)

    def _shares(self, x: float) -> np.ndarray:
        """How much each of the 5 points counts at x (-1 to 1)."""
        away = x - self.AT
        if (away == 0.0).any():
            return (away == 0.0).astype(float)
        shares = self.WEIGHTS / away
        return shares / shares.sum()


class _Quick(_Read):
    """A propellant's state (state: ThermoProp's), its enthalpy and internal energy from an _Energy."""

    def __init__(self, state: Any, energy: _Energy, pressure: float, temperature: float):
        super().__init__(state)
        self.pressure, self.density = pressure, state.density
        self.enthalpy = energy.at(pressure, temperature)
        self.internal_energy = self.enthalpy - pressure / self.density


def quickly(kind: Any) -> Callable[..., Any]:
    """A ThermoProp class of propellants (kind) for compressible_at, with its slow energies read from _Energy."""
    energies: dict[str, _Energy] = {}

    def state(fluid: str, pressure: float, temperature: float) -> Any:
        energy = energies.setdefault(fluid, _Energy(kind, fluid))
        return _Quick(kind(fluid, pressure=pressure, temperature=temperature), energy, pressure, temperature)

    return state


def compressible_at(kind: Any) -> Callable[..., Any]:
    """A ThermoProp class (kind) for a Lookup of a compressed liquid at its node's own pressure and temperature; below
    where it would boil there, still as liquid (see _Stretched)."""

    def state(fluid: str, pressure: float, temperature: float) -> Any:
        found = kind(fluid, pressure=max(pressure, 1.0), temperature=temperature)
        boiling = found.saturation_pressure
        if boiling is None or not math.isfinite(boiling) or pressure >= boiling * BOILING:
            return _Read(found)
        edge = boiling * BOILING
        step = max(1e-3 * edge, 1e4)
        at, more = (kind(fluid, pressure=one, temperature=temperature) for one in (edge, edge + step))
        return _Stretched(at, more, step, pressure)

    return state


def compressed(density: float, bulk_modulus: float, pressure: Any) -> State:
    """A user-defined liquid's density at a pressure: its density at one atmosphere, and its bulk modulus (Pa)."""
    return State(density).derive_from(lambda: density * math.exp((pressure.value - ATMOSPHERE) / bulk_modulus))


def _sound(liquid: Any) -> float:
    """How fast a pressure wave travels in a liquid (its Lookup, or, for a user-defined one, its density and bulk
    modulus), m/s: from its compressibility at constant entropy, as a node that keeps its mass and energy has it."""
    if isinstance(liquid, tuple):
        density, bulk_modulus = liquid
        return math.sqrt(bulk_modulus / density.value)
    fluid = str(liquid.args[0])
    pressure, temperature = (_start(liquid.kwargs[key]) for key in ("pressure", "temperature"))

    def density(p: float, t: float) -> float:
        return float(liquid.callable(fluid, pressure=p, temperature=t).density)

    here = density(pressure, temperature)
    by_pressure = (density(pressure + 2e4, temperature) - here) / 2e4
    expansion = -(density(pressure, temperature + 0.05) - here) / (0.05 * here)
    cp = float(liquid.callable(fluid, pressure=pressure, temperature=temperature).specific_heat_cp)
    return 1.0 / math.sqrt(by_pressure - temperature * expansion * expansion / cp)


def liquid_heat(edges: list[tuple[Any, float, Any]], own: Any) -> float:
    """The heat what flows into a liquid node brings, over what it holds (own: its enthalpy), W: what flows out leaves
    at its own, which changes nothing. edges: as a gas node's."""
    heat = 0.0
    for flow, sign, enthalpy in edges:
        inflow = max(sign * flow.value, 0.0)
        if inflow > 0.0:
            heat += inflow * (enthalpy.value - own.value)
    return heat


def mixed(edges: list[tuple[Any, float, Any]], liquid: Any, start: float, added: Any) -> State:
    """How far a liquid node (liquid: its Lookup) is in a steady run from the temperature of what flows in, mixed, and
    of the heat added to it (W), in K. With next to nothing flowing, any temperature would do: it's where it starts."""

    def value() -> float:
        cp = liquid.specific_heat_cp.value
        inflow = sum(max(sign * flow.value, 0.0) for flow, sign, _ in edges)
        heat = liquid_heat(edges, liquid.enthalpy) + added.value
        return (heat / cp + TRICKLE * (start - liquid.temperature.value)) / (inflow + TRICKLE)

    return State(0.0).derive_from(value)


def eased(coefficient: Any, upstream: Any, downstream: Any) -> State:
    """A restriction's discharge coefficient, eased off within EASE of no pressure drop across it. A restriction's flow
    goes as the root of its pressure drop, which has no slope at none: a junction between a shut valve and an orifice
    then gives the solver nothing to settle it with. Eased, the flow turns linear in the pressure drop there instead,
    and is a part in a million less at 0.25 MPa."""

    def value() -> float:
        drop = abs(upstream.value - downstream.value)
        return coefficient.value * math.sqrt(drop / math.sqrt(drop * drop + EASE * EASE))

    return State(value()).derive_from(value)


def nitrous_viscosity(temperature: Any, liquid: bool) -> State:
    """Real nitrous oxide's viscosity (Pa·s) at a temperature: ESDU's, as ThermoProp has none."""

    def value() -> float:
        return _nitrous(temperature.value, liquid)[0]

    return State(value()).derive_from(value)


def turbulent_friction(reynolds: Any, roughness: Any, diameter: float) -> State:
    """A round tube's friction factor for a turbulent flow's correlation: Colebrook's, as if turbulent where it's slower
    (laminar flow's would take Petukhov's through a division by 0)."""

    def value() -> float:
        rough = roughness.value if isinstance(roughness, State) else roughness
        return tube_friction(max(reynolds.value, TURBULENT_FROM), rough, diameter)

    return State(value()).derive_from(value)


def passing(flows: list[tuple[Any, float]], boundary: bool = False) -> State:
    """The flow along a node (kg/s), from its edges' (each flow, 1.0 if it flows in, -1.0 out): the average of what flows
    in and what flows out; or, at a boundary, where one of them is outside the network, the larger."""

    def value() -> float:
        into = sum(max(sign * flow.value, 0.0) for flow, sign in flows)
        out = sum(max(-sign * flow.value, 0.0) for flow, sign in flows)
        return max(into, out) if boundary else (into + out) / 2.0

    return State(0.0).derive_from(value)  # nothing has flowed yet


def pump_head(
    flow: Any, density: Any, speed: Any, rated_speed: float, shutoff: Any, rated_head: Any, rated_flow: float
) -> State:
    """A pump's head (m): its curve, falling as the square of its flow by volume from its shutoff head through its
    rated point, its shutoff head scaled by the square of its speed (the affinity laws). Flow back through it raises it
    the other way, so the curve has a slope everywhere for the solver."""

    def value() -> float:
        q = flow.value / density.value
        ratio = speed.value / rated_speed
        return shutoff.value * ratio * ratio - (shutoff.value - rated_head.value) * q * abs(q) / (
            rated_flow * rated_flow
        )

    return State(value()).derive_from(value)


def turbine_torque(
    speed: Any,
    efficiency: Any,
    flow_parameter: Any,
    upstream: Any,
    temperature: Any,
    downstream: Any,
    gas_constant: Any,
    gamma: Any,
) -> State:
    """A gas turbine's torque (N·m): its efficiency's share of the gas's ideal expansion from the pressure before it to
    the pressure past it, ṁ cp T₀ (1 − (P/P₀)^((γ − 1)/γ)), its flow its flow parameter's, over its speed. FullFlow's
    GasTurbine takes the torque, and works its efficiency back out of it."""

    def value() -> float:
        po, to, r, g = upstream.value, temperature.value, gas_constant.value, gamma.value
        flow = flow_parameter.value * po / math.sqrt(r * to)
        ratio = max(downstream.value / po, 0.0)
        ideal = g * r / (g - 1.0) * to * (1.0 - ratio ** ((g - 1.0) / g))
        return efficiency.value * flow * ideal / (math.pi / 30.0 * speed.value)

    return State(value()).derive_from(value)


def cavitating(upstream: Any, downstream: Any, vapor: Any, recovery: Any) -> float:
    """1 while a cavitating venturi cavitates, as FullFlow's CavitatingVenturi decides it (and doesn't say), else 0."""
    p1, p2, pv = upstream.value, downstream.value, vapor.value
    return 1.0 if p1 > p2 and p2 <= pv + recovery.value * (p1 - pv) else 0.0


# What else a FullFlow network's run reports (catalog.DETAILS), worked out after it's solved from what it reported (as
# arrays: NaN where a value is missing, or where it has none, which the result leaves out).


def properties(
    kind: Any, fluid: str, pressure: np.ndarray, temperature: np.ndarray, name: str, above_boiling: bool = False
) -> np.ndarray:
    """A fluid's property (name: ThermoProp's, density, enthalpy...) at each pressure and temperature, from ThermoProp
    (kind: its class); above_boiling: read just above where a liquid would boil, if it's below, as a junction's liquid
    is in the run (see above). NaN where ThermoProp hasn't it."""
    found = np.full(len(pressure), np.nan)
    cache: dict[tuple[float, float], float] = {}
    for index, (p, t) in enumerate(zip(pressure, temperature, strict=True)):
        if not (math.isfinite(p) and math.isfinite(t)):
            continue
        if (p, t) not in cache:
            try:
                state = kind(fluid, pressure=float(p), temperature=float(t))
                if above_boiling:
                    boiling = state.saturation_pressure
                    if boiling is not None and math.isfinite(boiling) and p < boiling * BOILING:
                        state = kind(fluid, pressure=float(boiling * BOILING), temperature=float(t))
                value = getattr(state, name)
                if value is None and (fluid, name) == ("NitrousOxide", "dynamic_viscosity"):
                    value = _nitrous(float(t), "liquid" in str(state.phase).lower())[0]
                cache[(p, t)] = math.nan if value is None else float(value)
            except Exception:  # out of ThermoProp's range there, or above a liquid's critical point
                cache[(p, t)] = math.nan
        found[index] = cache[(p, t)]
    return found


def carried(flow: np.ndarray, source: np.ndarray, target: np.ndarray) -> np.ndarray:
    """A property of what an edge carries: its inlet node's, or, flowing back, its outlet node's."""
    return np.where(flow >= 0.0, source, target)


def share(part: np.ndarray, whole: np.ndarray) -> np.ndarray:
    """A part of a whole, 0 to 1 (none of nothing)."""
    with np.errstate(divide="ignore", invalid="ignore"):
        return np.where(whole > 0.0, part / whole, np.nan)


def effective_cda(flow: np.ndarray, density: np.ndarray, drop: np.ndarray) -> np.ndarray:
    """The CdA that would pass a liquid's flow at its pressure drop, ṁ / √(2ρΔP), m² (none with no drop)."""
    with np.errstate(divide="ignore", invalid="ignore"):
        return np.where(np.abs(drop) > 0.0, np.abs(flow) / np.sqrt(2.0 * density * np.abs(drop)), np.nan)


def reynolds(flow: np.ndarray, diameter: float, viscosity: np.ndarray) -> np.ndarray:
    """A round line's Reynolds number, 4ṁ / (πDμ)."""
    with np.errstate(divide="ignore", invalid="ignore"):
        return 4.0 * np.abs(flow) / (math.pi * diameter * viscosity)


def friction_along(reynolds: np.ndarray, roughness: float, diameter: float) -> np.ndarray:
    """A round line's friction factor at each Reynolds number (tube_friction)."""
    return np.array([tube_friction(max(one, 1.0), roughness, diameter) if one >= 0.0 else np.nan for one in reynolds])


def _thinned(
    times: Any, values: Any, dt: float, duration: float, max_points: int, keep: tuple[float, ...] = ()
) -> dict[float, float]:
    """A tracked value at up to max_points of the steps FullFlow took: at the first step on or after each time on a
    grid of whole time steps (FullFlow also takes shorter steps, landing on a valve's command or retrying a hard one,
    which a plot doesn't need), at the end, and at the times to keep (a peak's)."""
    times, values = np.asarray(times, dtype=float), np.asarray(values, dtype=float)
    if times.size == 0:
        return {}
    every = dt * max(1, math.ceil(duration / max_points / dt - 1e-9))
    hair = 1e-6 * dt
    grid = np.arange(math.floor(float(times[-1]) / every + 1e-6) + 1) * every
    kept = np.searchsorted(times, keep, side="left")
    picked = np.unique(np.concatenate([np.searchsorted(times, grid - hair, side="left"), kept, [times.size - 1]]))
    picked = picked.astype(int)
    picked = picked[picked < times.size]
    return {float(times[i]): float(values[i]) for i in picked}


def _joined(first: dict[str, Any], then: dict[str, Any]) -> dict[str, Any]:
    """Two solves' tracked histories, the second going on from the first (its own steps only, if it has the first's
    too), as one."""
    joined = {}
    for name, found in first.items():
        more = then.get(name, {"time": [], "values": []})
        times, values = np.asarray(more["time"], dtype=float), np.asarray(more["values"], dtype=float)
        before = np.asarray(found["time"], dtype=float)
        after = times > (before[-1] if before.size else -math.inf)
        joined[name] = {
            "time": np.concatenate([before, times[after]]),
            "values": np.concatenate([np.asarray(found["values"], dtype=float), values[after]]),
        }
    return joined


def _finite(value: float | None) -> float | None:
    """A result's value, or None where it has none (NaN, which JSON can't carry)."""
    return value if value is not None and math.isfinite(value) else None


def _start(state: Any) -> float:
    return float(state.value if hasattr(state, "value") else state)


class Run:
    """A model's run: its FullFlow network (net), the test's channels it reads (data), and what Piper shows of it.

    start and end are the window, on the test's clock; dt the time step; steady, FullFlow's quasi-steady sweep instead
    of a transient. names are the parts', by id, for what the run says; channels, the channels the model is linked to,
    by part.link (data's keys): each one's name in the test, and what it measures.
    """

    def __init__(
        self,
        data: dict[str, Series],
        start: float,
        end: float,
        dt: float,
        steady: bool = False,
        names: dict[str, str] | None = None,
        channels: dict[str, tuple[str, str]] | None = None,
        rtol: float = SOLVER["rtol"],
    ):
        self.data = data
        self.start, self.end, self.dt = float(start), float(end), float(dt)
        self.duration = self.end - self.start
        self.steady = steady
        self.names = dict(names or {})
        self.channels = dict(channels or {})
        self.rtol = float(rtol)  # the most scaled residual FullFlow accepts at each step
        self.net = Network("System model")
        self.notes: list[str] = []
        self.liquids: dict[str, dict[str, Any]] = {}  # each tank's liquid: what, at what temperatures, how dense
        self.initial: list[dict[str, Any]] = []  # values the run started from, taken from channels
        self.probes: dict[str, State] = {}  # what it reports, by part.output
        self.anchors: list[dict[str, Any]] = []
        self.relief_valves: dict[str, bool] = {}
        self.boiling: Boiling | None = None  # what stops it where a compressed liquid boils
        self.compressed: list[str] = []  # the nodes that hold compressed liquid
        self.phases: dict[str, tuple[str, Kept]] = {}  # the nodes whose fluid can boil: what each starts as, by id
        self.ullages: dict[str, str] = {}  # the tanks of such a liquid under another gas: the liquid, by id
        self.wet: list[tuple[str, str]] = []  # the edges an ideal gas flows through, and the node each is fed by
        self.emptied: Emptied | None = None  # what stops it where a tank's liquid, or the gas over it, is gone
        self.freezing: Freezing | None = None  # what stops it where one of them would freeze
        self.commanders: dict[str, Commander] = {}  # what moves each valve that has sequences, by id
        self.stoppers: list[Stop] = []  # what may end it early
        self.recorder = Recorder(RECORDER, self.net)
        self.recorder.on_progress(progress)
        if not steady:
            self.recorder.on_live(live)

    # --- a test's data -------------------------------------------------------------------------------------------

    def series(self, key: str) -> Series | None:
        """A linked channel's samples (data[key]) on the run's clock (0 at the window's start), missing ones left out."""
        found = self.data.get(key)
        if found is None:
            return None
        times, values = np.asarray(found[0], dtype=float), np.asarray(found[1], dtype=float)
        keep = np.isfinite(times) & np.isfinite(values)
        return (times[keep] - self.start, values[keep]) if keep.any() else None

    def starting(self, key: str, otherwise: float, low: float | None = None) -> float:
        """A value the model starts from: its channel's (data[key]) at the run's start, noted for Piper; or, with
        no samples, otherwise. At least low, if given."""
        found = self.series(key)
        if found is None:
            value = float(otherwise)
        else:
            value = float(np.interp(0.0, *found))
            part, link = key.split(".", 1)
            channel, quantity = self.channels.get(key, ("", ""))
            self.initial.append({"part": part, "key": link, "channel": channel, "quantity": quantity, "value": value})
        return value if low is None else max(value, float(low))

    def following(self, key: str, otherwise: float) -> State:
        """A value that follows its channel (data[key]) through the run; or, with no samples, stays at otherwise."""
        found = self.series(key)
        if found is None:
            return State(float(otherwise))
        times, values = found
        state = State(float(np.interp(0.0, times, values)))
        Sequence(f"{key}:data", self.net, target=state, function=lambda t: float(np.interp(t, times, values)))
        return state

    def command(self, key: str, closed: float, opened: float, otherwise: float, delay: float = 0.0) -> State:
        """A valve's command, 0 closed to 1 open, from its channel (data[key], read closed to opened). A sample says
        what the command was since the sample before it, as FullFlow records a run (each step's states at its end): so
        each change is a step the solver lands on, a hair after the sample before it, and the step from there to the
        sample is a whole one, as a run's results there (and an anchor's) want. A run of FullFlow's, fed back as a
        test, gets its commands when it had them. With no samples, otherwise. delay: how much later than its samples say
        (s), as it was at the start until then."""
        found = self.series(key)
        if found is None:
            return State(float(otherwise))
        part = key.split(".", 1)[0]
        span = opened - closed
        if span == 0:
            raise ModelError(f"{self.names.get(part, part)}: its command's open and closed values are the same")
        times, raw = found
        commanded = np.round(np.clip((raw - closed) / span, 0.0, 1.0), 2)
        first = min(int(np.searchsorted(times, 0.0, side="left")), len(times) - 1)  # what holds from the start
        points_t, points_v = [0.0], [float(commanded[first])]
        for index in np.flatnonzero(np.diff(commanded) != 0) + 1:
            t, value = float(times[index - 1]) + delay, float(commanded[index])
            if t < points_t[-1] or t + COMMANDED >= self.duration:
                continue
            if t > points_t[-1]:
                points_t.append(t)
                points_v.append(points_v[-1])
            points_t.append(t + COMMANDED)
            points_v.append(value)
        points_t.append(self.duration)
        points_v.append(points_v[-1])
        state = State(points_v[0])
        Sequence(f"{part}:command", self.net, target=state, times=points_t, values=points_v)
        return state

    def travel(self, key: str, closed: float, opened: float, otherwise: float, delay: float = 0.0) -> State:
        """A throttle valve's position over time, 0 closed to 1 open, from its channel (data[key], read closed to
        opened): on a straight line between its samples, as command's is not, and as its first until then."""
        found = self.series(key)
        if found is None:
            return State(float(otherwise))
        part = key.split(".", 1)[0]
        if opened == closed:
            raise ModelError(f"{self.names.get(part, part)}: its command's open and closed values are the same")
        times, raw = found[0] + delay, np.clip((found[1] - closed) / (opened - closed), 0.0, 1.0)
        # The solver lands on its bends: a channel's thousands of samples aren't bends worth a step each.
        state = State(float(np.interp(0.0, times, raw)))
        inside = (times > 0.0) & (times < self.duration) & np.concatenate([np.diff(times) > 0.0, [True]])
        if np.count_nonzero(inside) <= BENDS and np.all(np.diff(times) > 0.0):
            points = [0.0, *times[inside].tolist(), self.duration]
            positions = [float(np.interp(t, times, raw)) for t in points]
            Sequence(f"{part}:command", self.net, target=state, times=points, values=positions)
        else:
            Sequence(f"{part}:command", self.net, target=state, function=lambda t: float(np.interp(t, times, raw)))
        return state

    # --- sequences -----------------------------------------------------------------------------------------------

    def sequences(self, part: str, command: Any, fixed: float, ranked: list[Any]) -> None:
        """What moves a valve while the run goes, the highest ranked first (switch, hold, follow, controller, timed):
        its command is what the first with something to say says, or its fixed position."""
        self.commanders[part] = Commander(f"{part}:sequences", self.net, command, fixed, ranked)

    def timed(self, name: str, position: Any) -> Timed:
        """A valve's position over time (command's, or travel's), ranked among its other sequences."""
        return Timed(name, position)

    def switch(self, name: str, reading: Any, **rules: Any) -> Switch:
        """Opens a valve when a reading crosses a value, and closes it when it crosses another (controls.Switch)."""
        return Switch(name, reading, **rules)

    def hold(self, name: str, reading: Any, **rule: Any) -> Hold:
        """Holds a valve at a position while a reading is past a value (controls.Hold)."""
        return Hold(name, reading, **rule)

    def follow(self, name: str, reading: Any, readings: list[float], positions: list[float]) -> Follow:
        """Sets a valve's position from a reading, by a table."""
        return Follow(name, reading, readings, positions)

    def controller(self, name: str, reading: Any, target: float, key: str, **how: Any) -> Controller:
        """Holds a reading at a target (or its channel's, data[key], where it has one), by its gains
        (controls.Controller)."""
        found = self.series(key)
        if found is None:
            return Controller(name, reading, lambda t: target, **how)
        times, values = found
        return Controller(name, reading, lambda t: float(np.interp(t, times, values)), **how)

    def liquid_left(self, held: Any, fluid: str, volume: float) -> Asked:
        """How much liquid (m³) a tank whose fluid can boil holds, worked out when it's read."""

        def left() -> float:
            at = np.array([held.density.value]), np.array([held.temperature.value])
            return volume * (1.0 - float(fluid_property(fluid, *at, "void")[0]))

        return Asked(left)

    def stop(self, name: str, part: str, reading: Any, way: str, limit: float, delay: float = 0.0) -> None:
        """End the run once a reading crosses a value, and its delay is up."""
        self.stoppers.append(Stop(name, self.net, part, reading, way, limit, delay))

    def throttled(self, position: Any, positions: list[float], shares: list[float]) -> State:
        """How open a throttle valve is, as a share of its full CdA, at its position, by its table."""
        return State(float(np.interp(_start(position), positions, shares))).derive_from(
            through(position, positions, shares)
        )

    # --- relief valves -------------------------------------------------------------------------------------------

    def popping(self, part: str, over: Any, cracking: Any) -> State:
        """The opening of a relief valve that pops fully open when it cracks (over, its inlet's pressure over its
        outlet's, at its cracking pressure) and stays open: a command FullFlow keeps from step to step, as its own relief
        valve example does, so it pops at the end of the step it cracks in."""
        opening = State(0.0)

        def popped(t: float, pressure: float, cracks: float, before: float) -> float:
            return 1.0 if before >= 1.0 or pressure >= cracks else 0.0

        Sequence(f"{part}:pop", self.net, target=opening, function=popped, inputs=[over, cracking, opening])
        return opening

    def reseating(self, part: str, over: Any, setpoint: Any, cracking: Any, reseat: float) -> State:
        """The opening of a relief valve that reseats below where it cracks. Rising, it's on the line from shut at its
        cracking pressure to fully open at its set pressure; falling, it holds its opening until it's on the line from
        there to shut at its reseat pressure. Between the two it stays as open as the last step left it (held), so it
        has no jumps, and the solver settles it with the pressure that opens it."""
        held = State(0.0)

        def opening() -> float:
            pressure, full = over.value, setpoint.value
            rising = min(max((pressure - cracking.value) / (full - cracking.value), 0.0), 1.0)
            falling = min(max((pressure - reseat) / (full - reseat), 0.0), 1.0)
            return min(max(held.value, rising), falling)

        position = State(0.0).derive_from(opening)
        Sequence(f"{part}:held", self.net, target=held, function=lambda t, before: before, inputs=[position])
        return position

    def start_relieving(self, inlet: Any, outlet: Any, setpoint: Any, cracking: Any) -> None:
        """Have a steady run look for a gas node's pressure (inlet) from where a relief valve on it is half open, if it
        starts lower: with the valve shut and what fills it choked, no pressure moves any flow, so the solver would have
        nothing to go by. Where it settles doesn't depend on it: steady, a node's starting pressure is only a guess."""
        inlet.value = max(inlet.value, outlet.value + 0.5 * (setpoint.value + cracking.value))

    def reliefs(self, stays: dict[str, bool]) -> None:
        """Say, once the run's solved, when each relief valve (by id: whether it stays open once it pops) cracked, was
        fully open, and shut."""
        self.relief_valves = dict(stays)

    def _relieved(self, tracked: dict[str, Any]) -> list[str]:
        """What each relief valve did, from its opening at every step FullFlow took."""
        notes = []
        for part, stays in self.relief_valves.items():
            name, found = self.names.get(part, part), tracked.get(f"{part}.position")
            if found is None:
                continue
            times, opening = np.asarray(found["time"], dtype=float), np.asarray(found["values"], dtype=float)
            is_open = opening > SHUT
            if not is_open.any():
                notes.append(f"{name} stayed shut: it never reached its cracking pressure.")
                continue
            at = [f"{self.start + float(t):.4g} s" for t in times]
            first = int(np.argmax(is_open))
            if stays:
                notes.append(f"{name} cracked and popped at {at[first]}, and stayed open.")
                continue
            full = np.flatnonzero(opening >= 1.0 - SHUT)
            most = (
                f"was fully open at {at[full[0]]}"
                if len(full)
                else f"was {float(opening.max()):.0%} open at most, at {at[int(opening.argmax())]}"
            )
            shuts = np.flatnonzero(is_open[:-1] & ~is_open[1:]) + 1
            cracks = int(is_open[0]) + int(np.count_nonzero(~is_open[:-1] & is_open[1:]))
            end = f"shut at {at[shuts[-1]]}" if not is_open[-1] else "was open at the run's end"
            said = f"{name} cracked at {at[first]}, {most}, and {end}."
            notes.append(said if cracks == 1 else f"{said} It opened {cracks} times.")
        return notes

    # --- properties ----------------------------------------------------------------------------------------------

    def liquid(self, tank: str, properties: Any) -> None:
        """Note a tank's liquid for Piper (properties: its Lookup of ThermoProp's): what it is, and its temperature,
        density, and vapor pressure at the run's start, as ThermoProp has them there; and, where its temperature follows
        a channel, over the temperatures that reads. ThermoProp says, in words, where it hasn't the liquid at all (below
        its freezing point, out of its range); where it has it as something else, the run says so."""
        name = self.names.get(tank, tank)
        fluid = str(properties.args[0])
        pressure, temperature = (_start(properties.kwargs[key]) for key in ("pressure", "temperature"))
        follows = f"{tank}.temperature"
        found = self.series(follows)
        temperatures = [temperature]
        if found is not None:
            times, values = found
            inside = values[(times >= 0.0) & (times <= self.duration)]
            temperatures = [float(inside.min()), float(inside.max())] if len(inside) else temperatures
        states, phases = [], set()
        for each in [temperature, *temperatures]:
            try:
                state = properties.callable(fluid, pressure=pressure, temperature=each)
                states.append(state)
                phases.add(str(state.phase))
            except Exception as error:  # ThermoProp says why: below its freezing point, out of range
                raise ModelError(
                    f"{name}: ThermoProp can't give {fluid}'s properties at {each:.1f} K and {pressure / PSI:.0f} psia "
                    f"({error}). Check the liquid's temperature."
                ) from error
        try:
            vapor = float(states[0].saturation_pressure)
        except Exception:  # above its critical point: no vapor pressure (and no venturi can use it)
            vapor = math.nan
        for phase in sorted(phases):
            if "liquid" not in phase.lower():
                self.notes.append(
                    f"{name}: {fluid} is {phase.lower()} at {min(temperatures):.1f}–{max(temperatures):.1f} K and "
                    f"{pressure / PSI:.0f} psia, not liquid: check the liquid's temperature."
                )
        self.liquids[tank] = {
            "fluid": fluid,
            "temperature": temperature,
            "density": float(states[0].density),
            "vapor_pressure": vapor,
            "phase": ", ".join(sorted(phases)),
            "follows": self.channels.get(follows, ("", ""))[0] if found is not None else None,
        }
        if found is not None:
            self.liquids[tank]["temperatures"] = [min(temperatures), max(temperatures)]
            densities = [float(state.density) for state in states[1:]]
            self.liquids[tank]["densities"] = [min(densities), max(densities)]

    def layered(self, tank: str, layers: Layered) -> None:
        """Stop where a tank whose liquid isn't mixed with the gas over it has none of one of them left."""
        if self.emptied is None:
            self.emptied = Emptied("emptied", self.net)
        self.emptied.watch(tank, layers)

    def liquid_start(self, node: str, liquid: Any, temperature: float, tank: Any) -> float:
        """The temperature a liquid node inside a network starts at: its own; or, where its liquid (liquid: its tank's
        Lookup) wouldn't be liquid there, its tank's, which the run says. A warm manifold a cryogenic liquid chills as
        it fills holds two phases, which FullFlow's nodes don't."""
        fluid = str(liquid.args[0])
        try:
            phase = str(liquid.callable(fluid, pressure=liquid.pressure.value, temperature=temperature).phase)
        except Exception as error:  # out of ThermoProp's range: frozen, or too hot
            phase = f"out of range ({error})"
        if "liquid" in phase.lower():
            return temperature
        self.notes.append(
            f"{self.names.get(node, node)} starts at {tank.value:.1f} K, not its {temperature:.1f} K: {fluid} isn't "
            "liquid there, and a node holds one phase, so chilling it down isn't modeled."
        )
        return float(tank.value)

    def custom_liquid(
        self, tank: str, density: float, vapor_pressure: float, temperature: float
    ) -> tuple[State, State]:
        """A liquid of a density and vapor pressure given, for one ThermoProp doesn't have."""
        self.liquids[tank] = {
            "fluid": "Custom",
            "temperature": float(temperature),
            "density": float(density),
            "vapor_pressure": float(vapor_pressure),
            "phase": "liquid",
            "follows": None,
        }
        return State(float(density)), State(float(vapor_pressure))

    def gas(self, part: str, properties: Any) -> None:
        """Check ThermoProp has a node's gas (properties: its Lookup) at the run's start: where it hasn't, the run says
        why in words, before FullFlow would find it can't."""
        gas = str(properties.args[0])
        pressure, temperature = (_start(properties.kwargs[key]) for key in ("pressure", "temperature"))
        try:
            float(properties.callable(gas, pressure=pressure, temperature=temperature).density)
        except Exception as error:
            raise ModelError(
                f"{self.names.get(part, part)}: ThermoProp can't give {gas}'s properties at {temperature:.1f} K and "
                f"{pressure / PSI:.0f} psia ({error})"
            ) from error

    def needs_vapor_pressure(self, venturi: str, tank: str, vapor: Any) -> None:
        """A cavitating venturi chokes at its liquid's vapor pressure, which one above its critical point hasn't."""
        value = vapor.value
        if value is None or not math.isfinite(value):
            raise ModelError(
                f"{self.names.get(venturi, venturi)}: {self.names.get(tank, tank)}'s liquid is above its critical "
                "point, so it has no vapor pressure to cavitate at"
            )

    # --- the network's start --------------------------------------------------------------------------------------

    def guess_junctions(
        self,
        junctions: dict[str, State],
        known: dict[str, State],
        edges: list[tuple[str, str, State | None]],
        readings: dict[str, str] | None = None,
    ) -> None:
        """Start each liquid junction (junctions, by id) where its pressure transducer read at the start (readings: its
        channel's key, where it has one and the test has it); or else at the average of its neighbors through paths
        open at the start (edges: each one's ends, and its valve's position if it has one), spreading out from the
        pressures known (tanks, outlets). The solver then settles it in the first time step."""
        values = {node: state.value for node, state in known.items()}
        for node, key in (readings or {}).items():
            if self.series(key) is not None:
                values[node] = self.starting(key, ATMOSPHERE)
        for _ in range(len(junctions)):
            changed = False
            for node in junctions:
                if node in values:
                    continue
                around = []
                for source, target, position in edges:
                    if node not in (source, target):
                        continue
                    if position is not None and position.value <= 0.0:
                        continue  # closed at the start
                    other = target if source == node else source
                    if other in values:
                        around.append(values[other])
                if around:
                    values[node] = sum(around) / len(around)
                    changed = True
            if not changed:
                break
        for node, state in junctions.items():
            state.value = max(values.get(node, ATMOSPHERE), 1.0)

    # --- compressed liquid -----------------------------------------------------------------------------------------

    def settle(
        self,
        nodes: dict[str, tuple[Volume, Any, list[tuple[Any, float, Any]]]],
        known: dict[str, State],
        edges: list[tuple[str, str, State | None]],
    ) -> None:
        """Start the nodes that hold compressed liquid (nodes, by id: each one's Volume, its liquid's Lookup or None
        for a user-defined one, and its lines) from the network's steady solution: each one's flows balanced, and its
        temperature what flows in, mixed, with the boundary values and the valves as they are at the start. All that
        stores something else (a tank's liquid and ullage, a gas node, a solid) holds what it starts with meanwhile,
        and no heat edge acts. Nodes closed off from every pressure known (known; edges: each one's ends, and its
        valve's position) have no steady pressure: they keep their own, and nothing flows in their lines."""
        reached = set(known)
        while True:
            more = {
                other
                for source, target, position in edges
                if position is None or position.value > 0.0
                for one, other in ((source, target), (target, source))
                if one in reached and other in nodes and other not in reached
            }
            if not more:
                break
            reached |= more
        settled = {node: one for node, one in nodes.items() if node in reached}
        for node, (volume, _, lines) in nodes.items():
            if node not in reached:
                for flow, _, _ in lines:
                    flow.value = 0.0
                self.notes.append(
                    f"{self.names.get(node, node)} is closed off at the start, so it starts at its own pressure: "
                    f"{volume.pressure.value / PSI:.1f} psia."
                )
        if not settled:
            return
        still = {flow for node, (_, _, lines) in nodes.items() if node not in reached for flow, _, _ in lines}
        components, balances = list(self.net.component_list), list(self.net.balance_list)
        for one in components:
            idle = isinstance(one, DarcyWeisbach) and any(one.mass_flow is flow for flow in still)
            if isinstance(one, Volume | Solid | Sensor | Kept | LayersKept | Passage) or idle:
                self.net.remove_component(one)
        for node, (volume, _, lines) in settled.items():
            Volume(
                f"{node}:settling",
                self.net,
                pressure=volume.pressure,
                mass_flow_in=State(0.0).derive_from(lambda lines=lines: entering(lines)),
                mass_flow_out=State(0.0).derive_from(lambda lines=lines: leaving(lines)),
            )
        own = {node: float(volume.pressure.value) for node, (volume, _, _) in settled.items()}
        temperatures = {
            node: float(volume.temperature.value) for node, (volume, liquid, _) in settled.items() if liquid
        }
        flows = {  # the lines', which they're solved for: a restriction's flow has no value until it's worked out
            id(flow): (flow, float(flow.value))
            for _, _, lines in settled.values()
            for flow, _, _ in lines
            if flow.is_assigned
        }
        failed: Exception | None = None
        for guessed in (True, False):  # from the pressures around each, or else from their own
            for node, (volume, _, _) in settled.items():
                volume.pressure.value = own[node]
                if node in temperatures:
                    volume.temperature.value = temperatures[node]
            if guessed:
                self.guess_junctions({node: volume.pressure for node, (volume, _, _) in settled.items()}, known, edges)
            for flow, value in flows.values():
                flow.value = value
            self.net.balance_list.clear()
            self.net.mark_structure_changed()
            try:
                # The flows and pressures first, at the temperatures typed: which way each line flows, which decides
                # whose temperature it carries, is then settled when the temperatures are solved for with them.
                SteadyState(self.net).solve(rtol=self.rtol)
                for node, start in temperatures.items():
                    volume, liquid, lines = settled[node]
                    Balance(
                        f"{node}:settling_mix",
                        self.net,
                        variable=volume.temperature,
                        function=mixed(lines, liquid, start, State(0.0)),
                    )
                if temperatures:
                    SteadyState(self.net).solve(rtol=self.rtol)
                failed = None
                break
            except (FullFlowError, ValueError, ArithmeticError) as error:  # SciPy's, past what it can take
                failed = error
        if failed is not None:
            raise ModelError(
                "The run couldn't find the steady solution it starts from, with its boundary values and valves as they "
                "are at the start. Check them, or start from the nodes' own pressures: Properties > Solver > Start "
                "from > Typed pressures."
            ) from failed
        self.net.component_list[:] = components
        self.net.balance_list[:] = balances
        self.net.mark_structure_changed()

    def compressible(self, nodes: dict[str, tuple[State, Any]], lines: list[tuple[str, str, float, Any]]) -> None:
        """Watch the nodes that hold compressed liquid (nodes, by id: each one's pressure, and its liquid's vapor
        pressure): the run reports each one's highest and lowest pressure, and stops where one boils. lines (each its
        ends, its length, and its liquid: a node's Lookup, or a user-defined one's density and bulk modulus) say how
        long a pressure wave takes to cross the network, and so whether the time step follows it."""
        self.compressed = list(nodes)
        self.boiling = Boiling("boiling", self.net)
        for node, (pressure, vapor) in nodes.items():
            self.boiling.watch(node, pressure, vapor)
        node = self.boiling.boils()
        if node is not None:
            pressure, vapor = nodes[node]
            raise ModelError(
                f"{self.names.get(node, node)} starts at {pressure.value / PSI:.1f} psia, and its liquid boils at "
                f"{vapor.value / PSI:.1f} psia there: a node that holds compressed liquid holds no vapor. Raise its "
                "pressure, or turn Compressible liquids off (Properties > Models)."
            )
        times: dict[tuple[str, str], float] = {}
        for source, target, length, liquid in lines:
            took = length / _sound(liquid)
            for pair in ((source, target), (target, source)):
                times[pair] = min(took, times.get(pair, math.inf))
        self._follows_waves(times)

    def _follows_waves(self, times: dict[tuple[str, str], float]) -> None:
        """Say if the time step is too long to follow a pressure wave across the network's liquid lines (times: how long
        it takes down each, by its ends, both ways)."""
        longest = 0.0
        for first in {pair[0] for pair in times}:  # the furthest apart two nodes are, the shortest way between them
            reached, waiting = {first: 0.0}, [first]
            while waiting:
                here = waiting.pop(0)
                for (source, target), took in times.items():
                    if source == here and reached[here] + took < reached.get(target, math.inf):
                        reached[target] = reached[here] + took
                        waiting.append(target)
            longest = max(longest, *reached.values())
        if longest > 0.0 and self.dt > longest / FINE * (1 + 1e-9):
            digit = 10.0 ** math.floor(math.log10(longest / FINE))
            enough = math.floor(longest / FINE / digit) * digit
            self.notes.append(
                f"A pressure wave crosses this network's liquid lines in {longest * 1e3:.3g} ms, and the time step is "
                f"{self.dt * 1e3:.3g} ms: too long to follow it well, so spikes come out low and die out too soon. Try "
                f"{enough:g} s or shorter (Properties > Solver)."
            )

    # --- two-phase flow --------------------------------------------------------------------------------------------

    def holds(self, node: str, held: Held, liquid: bool) -> None:
        """Check a boundary's fluid at the run's start (held): that it has properties there, and that it's the phase the
        network says it holds; if it isn't, it's run as what it is, which the run says."""
        fluid, name = held.called, self.names.get(node, node)
        pressure, temperature = held.pressure.value, held.temperature.value
        try:
            held.evaluate_states()
        except ValueError as error:
            raise ModelError(
                f"{name}: {fluid} has no properties at {temperature:.1f} K and {pressure / PSI:.1f} psia ({error})"
            ) from error
        vapor = held.quality.value >= 1.0
        if vapor == liquid:
            self.notes.append(
                f"{name} is said to hold {fluid} as a {'liquid' if liquid else 'gas'}, but at {temperature:.1f} K and "
                f"{pressure / PSI:.1f} psia it's {'a gas' if vapor else 'liquid'}, which is what flows from it."
            )

    def two_phase(
        self,
        nodes: dict[str, tuple[str, Kept]],
        known: dict[str, State],
        edges: list[tuple[str, str, State | None]],
        lines: list[tuple[str, str, float, Passage]],
        steady: bool,
        ullages: dict[str, str] | None = None,
        wet: list[tuple[str, str]] | None = None,
    ) -> None:
        """Start the nodes whose fluid can boil (nodes, by id: what each starts as, "liquid", "gas", or a "tank" of both,
        and its balance), and watch them. Those that start as liquid start from the steady solution (steady), as a node
        of compressed liquid does (settle), or as typed; the rest as typed. known: the pressures held, by node; edges:
        each one's ends, and its valve's position; lines: each one's ends, its length, and its Passage; ullages: the
        tanks of a liquid under another gas, and the liquid; wet: the edges that take what they're fed for an ideal gas,
        and the node each is fed by."""
        self.phases, self.ullages, self.wet = dict(nodes), dict(ullages or {}), list(wet or [])
        self.freezing = Freezing("freezing", self.net)
        for node, (_, kept) in nodes.items():
            self.freezing.watch(node, kept.holds)
        node = self.freezing.freezes()
        if node is not None:
            held = nodes[node][1].holds
            raise ModelError(
                f"{self.names.get(node, node)} starts at {held.temperature.value:.1f} K, where {held.pure.name} is "
                f"frozen: below {held.pure.freezes:.1f} K it isn't a fluid"
            )
        for node, (starts, kept) in nodes.items():
            held = kept.holds
            if starts == "tank":
                typed = float(held.starts_at.value)
                if abs(held.pressure.value / typed - 1.0) > 0.02:
                    self.notes.append(
                        f"{self.names.get(node, node)} starts at {held.pressure.value / PSI:.1f} psia, where "
                        f"{held.pure.name} boils at its {held.temperature.value:.1f} K, not at the {typed / PSI:.1f} "
                        "psia typed: a liquid under its own vapor is at its boiling pressure."
                    )
            elif starts == "gas" and held.quality.value < 1.0:
                self.notes.append(
                    f"{self.names.get(node, node)} is said to start as a gas, but {held.pure.name} at "
                    f"{held.temperature.value:.1f} K and {held.pressure.value / PSI:.1f} psia is liquid, so it starts as "
                    "one."
                )
        liquid = {node: kept for node, (starts, kept) in nodes.items() if starts == "liquid"}
        everything = {**known, **{node: kept.holds.pressure for node, (_, kept) in nodes.items() if node not in liquid}}
        if self.steady:
            self._guess_liquid(liquid, everything, edges)
            return
        if steady and liquid:
            self._settle_boiling(liquid, everything, edges, lines)
        for node, kept in liquid.items():
            held = kept.holds
            if held.quality.value > 0.0 and not steady:
                self.notes.append(
                    f"{self.names.get(node, node)} is said to start as a liquid, but {held.pure.name} at "
                    f"{held.temperature.value:.1f} K and {held.pressure.value / PSI:.1f} psia is a gas, so it starts as "
                    "one."
                )
        self.compressed += list(liquid)
        times: dict[tuple[str, str], float] = {}
        for source, target, length, _ in lines:
            at = next((nodes[end][1].holds for end in (source, target) if end in liquid), None)
            if at is None or 0.0 < at.quality.value < 1.0:
                continue
            took = length / at.pure.sound(at.density.value, at.temperature.value)
            for pair in ((source, target), (target, source)):
                times[pair] = min(took, times.get(pair, math.inf))
        self._follows_waves(times)

    def _guess_liquid(
        self, nodes: dict[str, Kept], known: dict[str, State], edges: list[tuple[str, str, State | None]]
    ) -> None:
        """Start liquid nodes from the average of the pressures around them, as liquid, at their own temperatures."""
        guesses = {node: State(ATMOSPHERE) for node in nodes}
        self.guess_junctions(guesses, known, edges)
        for node, kept in nodes.items():
            kept.holds.start(guesses[node].value, kept.holds.temperature.value, stays=True)

    def _settle_boiling(
        self,
        nodes: dict[str, Kept],
        known: dict[str, State],
        edges: list[tuple[str, str, State | None]],
        lines: list[tuple[str, str, float, Passage]],
    ) -> None:
        """Start nodes of a liquid that can boil from the network's steady solution (as settle does those of compressed
        liquid): what flows in flows out, with the energy it brings, so one that boils as its pressure falls along a line
        starts with that much vapor in it. All else holds what it starts with, and no heat edge acts."""
        reached = set(known)
        while True:
            more = {
                other
                for source, target, position in edges
                if position is None or position.value > 0.0
                for one, other in ((source, target), (target, source))
                if one in reached and other in nodes and other not in reached
            }
            if not more:
                break
            reached |= more
        settled = {node: kept for node, kept in nodes.items() if node in reached}
        for node, kept in nodes.items():
            if node not in reached:
                self.notes.append(
                    f"{self.names.get(node, node)} is closed off at the start, so it starts at its own pressure: "
                    f"{kept.holds.pressure.value / PSI:.1f} psia."
                )
        if not settled:
            return
        components, balances = list(self.net.component_list), list(self.net.balance_list)
        moving = [
            (one, settled[source if source in settled else target].holds)
            for source, target, _, one in lines
            if source in settled or target in settled
        ]
        for one in components:
            idle = isinstance(one, Kept) and all(one is not kept for kept in settled.values())
            idle = idle or (isinstance(one, Passage) and all(one is not line for line, _ in moving))
            if isinstance(one, Volume | Solid | Sensor | DarcyWeisbach | LayersKept) or idle:
                self.net.remove_component(one)
        self.net.balance_list.clear()
        typed = {
            node: (float(kept.holds.starts_at.value), float(kept.holds.temperature.value))
            for node, kept in settled.items()
        }
        failed: Exception | None = None
        for guessed in (True, False):  # from the pressures around each, or else from their own
            for node, kept in settled.items():
                kept.holds.start(*typed[node], stays=True)
                kept.settling(typed[node][1], heats=False)
            if guessed:
                self._guess_liquid(settled, known, edges)
            for one, held in moving:  # at about 1 m/s: friction has no slope at none
                one.mass_flow.value = held.density.value * math.pi / 4.0 * one.hydraulic_diameter.value**2
            self.net.mark_structure_changed()
            try:
                SteadyState(self.net).solve(rtol=self.rtol)
                failed = None
                break
            except (FullFlowError, ValueError, ArithmeticError) as error:
                failed = error
        if failed is not None and self._waited(settled, known, edges, moving, typed):
            failed = None
        if failed is not None:
            raise ModelError(
                "The run couldn't find the steady solution it starts from, with its boundary values and valves as they "
                "are at the start. Check them, or start from the nodes' own pressures: Properties > Solver > Start "
                "from > Typed pressures."
            ) from failed
        for kept in settled.values():
            kept.settling(None)
            kept.holds.rebase()
        self.net.component_list[:] = components
        self.net.balance_list[:] = balances
        self.net.mark_structure_changed()

    def _waited(
        self,
        settled: dict[str, Kept],
        known: dict[str, State],
        edges: list[tuple[str, str, State | None]],
        moving: list[tuple[Passage, Any]],
        typed: dict[str, tuple[float, float]],
    ) -> bool:
        """Find the steady solution by waiting for it, where the solver can't go straight there (a line that boils along
        most of its length): run the network over time, with nothing changing, until what each node holds has been
        through a few times, and settle it from there. Whether it did."""
        for node, kept in settled.items():
            kept.holds.start(*typed[node], stays=True)
        self._guess_liquid(settled, known, edges)
        for one, _ in moving:
            one.mass_flow.value = 0.0
        try:
            self._run_on(list(settled.values()), heats=False)
            for node, kept in settled.items():
                kept.settling(typed[node][1], heats=False)
            SteadyState(self.net).solve(rtol=self.rtol)
        except (FullFlowError, ValueError, ArithmeticError):
            return False
        return True

    def _roughly(self, series: dict[str, dict[float, float]]) -> list[str]:
        """The tanks of a liquid under its own vapor that ran out of it, and what the model has only roughly where a fluid
        can boil."""
        notes = []

        def quality(node: str) -> list[tuple[float, float]]:
            return sorted((t, one) for t, one in series.get(f"{node}.gas_fraction", {}).items() if math.isfinite(one))

        for node, (kind, kept) in self.phases.items():
            if kind != "tank":
                continue
            held = series.get(f"{node}._mean_density", {})
            fluid, warm = kept.holds.pure.name, series.get(f"{node}.liquid_temperature", {})
            times = sorted(t for t, one in held.items() if math.isfinite(one) and t in warm)
            filled = 1.0 - fluid_property(
                fluid, np.array([held[t] for t in times]), np.array([warm[t] for t in times]), "void"
            )
            empty = next((t for t, one in zip(times, filled, strict=True) if one < LEAST), None)
            if empty is not None:
                notes.append(
                    f"{self.names.get(node, node)} ran out of liquid at {self.start + empty:.4g} s: under "
                    f"{LEAST:.0%} of it was liquid, so what leaves it from then is mostly gas."
                )
        for tank, liquid in self.ullages.items():
            fluid = fluid_named(liquid)
            pressures, temperatures = (series.get(f"{tank}.{key}", {}) for key in ("pressure", "liquid_temperature"))
            below = next(
                (
                    t
                    for t, p in sorted(pressures.items())
                    if (warm := temperatures.get(t)) is not None
                    and fluid.freezes < warm < fluid.critical_temperature
                    and p < fluid.saturated(warm)[0]
                ),
                None,
            )
            if below is not None:
                notes.append(
                    f"{self.names.get(tank, tank)}'s ullage fell below its liquid's boiling pressure at "
                    f"{self.start + below:.4g} s. Its {liquid} would boil then, and hold the pressure up, which isn't "
                    "modeled under a different gas: take what follows as rough."
                )
        for edge, node in self.wet:
            since = next((t for t, x in quality(node) if x < 1.0 - FLASHED), None)
            if since is not None:
                notes.append(
                    f"{self.names.get(edge, edge)} was fed liquid from {self.start + since:.4g} s, and it's modeled for "
                    "an ideal gas: take its results from then as rough."
                )
        return notes

    # --- what it reports ------------------------------------------------------------------------------------------

    def record(self, probes: dict[str, State]) -> None:
        """Report these (by part.output) at each of the run's points."""
        for name, state in probes.items():
            self.recorder.add(name, state)
            self.probes[name] = state

    def anchor(
        self,
        variable: State,
        reading: State,
        key: str,
        start: float,
        end: float,
        knob: str,
        named: str,
        measured: str,
        limits: tuple[float | None, float | None],
        value: State | None = None,
    ) -> None:
        """Anchor a knob (variable, part.key knob, named in words) to a sensor's channel (data[key], measured in words):
        a FullFlow Sensor (components.Anchor) moves it, in each time step from start to end (the test's clock), so the
        model reads what the channel measured; before then the knob is its setting, and after, it holds. The channel is
        averaged over each time step, which quiets its noise, and read between steps as a straight line. value: the
        knob, where what's moved is a scale of it (the knob, its setting times the scale), as script.py writes a small
        one."""
        knob_state = variable if value is None else value
        found = self.series(key)
        if found is None:
            raise ModelError(f"{measured} has nothing in the run's window to anchor {named} to")
        times, values = found
        hair = 1e-6 * self.dt  # times this close are the same time: sums of dt, and a channel's, differ in last digits
        grid = np.arange(math.ceil(self.duration / self.dt) + 1) * self.dt
        grid = np.append(grid[grid < self.duration - hair], self.duration)
        means = np.interp(grid, times, values)  # for a step without samples
        steps = np.searchsorted(grid + hair, times, side="left")  # a sample in (grid[k - 1], grid[k]] is step k's
        inside = (steps > 0) & (steps < len(grid))
        counts = np.bincount(steps[inside], minlength=len(grid))
        sums = np.bincount(steps[inside], weights=values[inside], minlength=len(grid))
        means[counts > 0] = sums[counts > 0] / counts[counts > 0]
        span = (start - self.start, end - self.start)
        # The anchor's residual, the model's reading less the data, is FullFlow's to keep within rtol as it is: as a
        # share of the channel's size, like the rest, rather than in pascals, which swamp the others for SciPy.
        size = float(np.abs(means).max()) or 1.0
        sensor = Anchor(
            f"{knob}:anchor",
            self.net,
            reading=State(0.0).derive_from(lambda: reading.value / size),
            variable=variable,
            data=Trace(x=grid, y=means / size, name=measured, role="data"),
            times=grid,
            values=means / size,
            start=max(span[0], float(times[0])) - hair,
            end=min(span[1], float(times[-1])) + hair,
            shortest=self.dt / 3,  # a retried step's halves count (a hair short of dt / 2); its quarters don't
        )
        self.recorder.add(KNOB + knob, knob_state)
        self.recorder.add(ON + knob, sensor.active)
        part, setting = knob.split(".", 1)
        sensor_part, link = key.split(".", 1)
        self.anchors.append(
            {
                "knob": knob,
                "part": part,
                "key": setting,
                "sensor": sensor_part,
                "link": link,
                "start": float(knob_state.value),  # its setting
                "span": span,
                "named": named,
                "measured": measured,
                "limits": limits,
            }
        )

    def _anchored(self, anchor: dict[str, Any], history: dict[float, float], on: dict[float, float]) -> dict[str, Any]:
        """What an anchor found: its knob where it held it (in its span, as FullFlow matched the sensor), as the
        median (a value to apply) and the 10th and 90th percentiles (how much it moved). Where no value of the knob
        matched the sensor in a step, FullFlow retried the step in halves until the anchor was off for a sliver of one
        (components.Anchor), and held the knob: that's no finding, so it's left out. That's a valve's CdA while the
        valve is shut; and, in a transient run, an anchor starting partway through where the model is off from the
        test, since a line's flow (or a tank's pressure) can't jump to what was measured in one step."""
        start, end = anchor["span"]
        hair = 1e-6 * self.dt
        span = [t for t in history if t > 0.0 and start - hair <= t <= end + hair]
        found = np.array([history[t] for t in span if on.get(t) and math.isfinite(history[t])])
        named, measured = anchor["named"], anchor["measured"]
        if span and len(found) < HELD * len(span):
            self.notes.append(
                f"FullFlow anchored {named} to {measured} for {len(found) / len(span):.0%} of its span, and held it "
                "for the rest, where no value of it matched in a step: a valve's CdA while the valve is shut, or, "
                "starting partway through a transient run, a flow its line's inertia can't reach at once (start the "
                "anchor with the run, or anchor in a steady run). What it found is from where it anchored it."
            )
        low, high = anchor["limits"]
        low, high = -math.inf if low is None else low, math.inf if high is None else high
        if len(found) and (found.min() < low or found.max() > high):
            self.notes.append(
                f"{named} went past its limits to match {measured}: no value it can really have does. If that channel "
                "is noisy, a longer time step averages more of it (a knob that acts through what a tank holds asks for "
                "its slope); if not, something else in the model is off."
            )

        def percentile(q: float) -> float | None:
            return float(np.percentile(found, q)) if len(found) else None

        return {
            "part": anchor["part"],
            "key": anchor["key"],
            "sensor": anchor["sensor"],
            "link": anchor["link"],
            "start": anchor["start"],
            "value": percentile(50),
            "low": percentile(10),
            "high": percentile(90),
            "share": len(found) / len(span) if span else 0.0,  # of its span, where it held the knob
        }

    # --- solving --------------------------------------------------------------------------------------------------

    def solve(self, max_points: int = MAX_POINTS) -> dict[str, Any]:
        """Solve the network over the window (FullFlow's Transient, or its steady sweep), and give what Piper shows:
        each output's values at up to max_points times (on the test's clock), the liquids, where the run started
        from, its notes, and, with anchors, each knob's history and what it settled at."""
        # Only what the recorder reports is kept, at every step FullFlow takes: a run's every component at every step
        # would take more memory than a run may use.
        for name, state in self.recorder.readings.items():
            self.net.track(name, state)
        started = time.monotonic()
        try:
            solved = self._solved()
        except FullFlowError as error:
            raise ModelError(self.explain(error)) from error
        elapsed = time.monotonic() - started
        if self.boiling is not None and self.boiling.found is not None:  # the step that ended below boiling: not a
            ended = self.boiling.found[1]  # pressure the liquid can have, so it isn't kept
            for found in solved["tracked"].values():
                kept = max(int(np.searchsorted(found["time"], ended - 1e-6 * self.dt, side="left")), 1)
                found["time"], found["values"] = found["time"][:kept], found["values"][:kept]
        peaks = self._peaks(solved["tracked"])
        keep = tuple(sorted({one[key] for one in peaks.values() for key in ("high_at", "low_at")}))
        recorded = {
            name: _thinned(found["time"], found["values"], self.dt, self.duration, max_points, keep)
            for name, found in solved["tracked"].items()
        }
        series = {name: recorded.get(name, {}) for name in self.probes}
        knobs = {anchor["knob"]: recorded.get(KNOB + anchor["knob"], {}) for anchor in self.anchors}
        times = sorted({t for values in series.values() for t in values})
        anchors = [
            self._anchored(anchor, knobs[anchor["knob"]], recorded.get(ON + anchor["knob"], {}))
            for anchor in self.anchors
        ]
        result: dict[str, Any] = {
            "times": [self.start + t for t in times],
            "series": {name: [_finite(values.get(t)) for t in times] for name, values in series.items()},
            "liquids": self.liquids,
            "initial": self.initial,
            "notes": self.notes
            + [one for part, had in self.commanders.items() for one in had.said(self.names.get(part, part), self.start)]
            + self._relieved(solved["tracked"])
            + self._dry(series)
            + self._roughly(series),
            "steps": len(times),
            "elapsed": elapsed,
        }
        if peaks:
            result["peaks"] = {
                node: {key: value + self.start if key.endswith("_at") else value for key, value in one.items()}
                for node, one in peaks.items()
            }
        if self.boiling is not None and self.boiling.found is not None:
            node, at = self.boiling.found
            result["stopped"] = {"part": node, "at": self.start + at}
            result["notes"].insert(
                0,
                f"The run stopped at {self.start + at:.4g} s of {self.end:.4g} s, where {self.names.get(node, node)} "
                "fell to its liquid's boiling pressure: vapor in a liquid line isn't modeled, nor the spike as it "
                "collapses, which can be higher than the first. The results up to there are kept.",
            )
        if self.freezing is not None and self.freezing.found is not None:
            node, at = self.freezing.found
            fluid = self.phases[node][1].holds.pure
            result["stopped"] = {"part": node, "at": self.start + at, "why": "freezing"}
            result["notes"].insert(
                0,
                f"The run stopped at {self.start + at:.4g} s of {self.end:.4g} s, where {self.names.get(node, node)} got "
                f"as cold as {fluid.name} freezes, {fluid.freezes:.1f} K: solid isn't modeled"
                + (" (dry ice)" if fluid.name == "CarbonDioxide" else "")
                + ". The results up to there are kept.",
            )
        if self.emptied is not None and self.emptied.found is not None:
            node, at, what = self.emptied.found
            result["stopped"] = {"part": node, "at": self.start + at, "why": "emptied"}
            result["notes"].insert(
                0,
                f"The run stopped at {self.start + at:.4g} s of {self.end:.4g} s, where {self.names.get(node, node)} ran out "
                f"of {what}: a non-mixed tank needs both its liquid and its gas. The results up to there are kept.",
            )
        ended = next((one for one in self.stoppers if one.found is not None), None)
        if ended is not None and "stopped" not in result:
            node, at = ended.found
            result["stopped"] = {"part": node, "at": self.start + at, "why": "sequence"}
            result["notes"].insert(0, f"{ended.name} ended the run at {self.start + at:.4g} s of {self.end:.4g} s.")
        if anchors:
            result["anchored"] = {key: [values.get(t) for t in times] for key, values in knobs.items()}
            result["anchors"] = anchors
        return result

    def _peaks(self, tracked: dict[str, Any]) -> dict[str, dict[str, float]]:
        """The highest and lowest pressure of each node that holds compressed liquid, at any step FullFlow took, and
        when: a spike can come and go between two of the points a result keeps."""
        peaks = {}
        for node in self.compressed:
            found = tracked.get(f"{node}.pressure")
            if found is None or not len(found["values"]):
                continue
            times, values = np.asarray(found["time"], dtype=float), np.asarray(found["values"], dtype=float)
            high, low = int(np.argmax(values)), int(np.argmin(values))
            peaks[node] = {
                "high": float(values[high]),
                "high_at": float(times[high]),
                "low": float(values[low]),
                "low_at": float(times[low]),
            }
        return peaks

    def _solved(self) -> dict[str, Any]:
        """FullFlow's solve over the window, quicker to shorten a step where a fluid can boil (twophase.brisk), but where
        something's anchored: an anchor is off for the shorter ones, and what it takes to reach one is what's tried last."""
        if not self.phases or self.anchors:
            return self._stepped()
        with brisk():
            return self._stepped()

    def _settled(self) -> dict[str, Any]:
        return SteadyState(self.net).solve(dt=self.dt, t_final=self.duration, history="tracked", rtol=self.rtol)

    def _ran_on(self) -> bool:
        """Where a steady run's solver can't go straight to its solution (a regulator or a relief valve, open only in a
        narrow band of its node's pressure): run the network over time from where its nodes start, with nothing
        changing, to near it, for the solver to go on from there. Whether it could."""
        components = list(self.net.component_list)
        kept = [(one, float(one.holds.starts_at.value), one.settles_from) for _, one in self.phases.values()]
        for one, pressure, temperature in kept:
            one.holds.start(pressure, temperature)
        try:
            self._run_on([one for one, _, _ in kept])
        except (FullFlowError, ValueError, ArithmeticError):
            return False
        finally:
            for one, _, temperature in kept:
                one.settling(temperature)
            self.net.component_list[:] = components
            self.net.mark_structure_changed()
        return True

    def _run_on(self, nodes: list[Kept], heats: bool = True) -> None:
        """Run the network over time, with nothing changing, until what each node holds has been through a few times."""
        for kept in nodes:
            kept.settling(None, heats)
        for one in list(self.net.component_list):
            if isinstance(one, Sequence | Actuator | Commander | Stop | Recorder | Freezing | Boiling | Emptied):
                self.net.remove_component(one)
        self.net.mark_structure_changed()
        now = float(self.net.time.value)
        try:
            with brisk():
                for step, steps in ((0.002, 50), (0.02, 50), (0.2, 50)):
                    self.net.time.value = now
                    Stepping(self.net).solve(dt=step, t_final=now + step * steps, rtol=1e-5)
        finally:
            self.net.time.value = now

    def _stepped(self) -> dict[str, Any]:
        """FullFlow's solve over the window. A transient's first step is taken once, at the whole time step, to find
        how fast everything starts to change, and FullFlow doesn't retry it in shorter steps as it does the rest: a
        start far from settled (a manifold at the atmosphere beside a pressed tank) can't be solved in it. Then the
        first time step is taken in STARTS shorter ones (or more), and the run goes on from there in its own."""
        if self.steady:
            try:
                return self._settled()
            except FullFlowError:
                if not self.phases or self.anchors or not self._ran_on():
                    raise
                return self._settled()
        transient = Stepping(self.net) if self.phases else Transient(self.net)
        if watched := [*self.commanders.values(), *self.stoppers]:
            landing(transient, watched)
        try:
            return transient.solve(dt=self.dt, t_final=self.duration, history="tracked", rtol=self.rtol)
        except DerivativeError as error:
            if float(self.net.time.value) != 0.0:
                raise
            failed = error
        first = min(self.dt, self.duration)
        for parts in STARTS:
            try:
                started = transient.solve(dt=first / parts, t_final=first, history="tracked", rtol=self.rtol)
            except DerivativeError:
                if float(self.net.time.value) != 0.0:
                    raise
                continue
            self.notes.append(
                f"The run took its first time step in shorter ones ({first / parts:g} s): it starts far from settled "
                "(a node's starting pressure or temperature far from its neighbors'). Starting values nearer theirs "
                "would let it start in its own."
            )
            if first >= self.duration or any(
                one is not None and one.found is not None
                for one in (self.boiling, self.freezing, self.emptied, *self.stoppers)
            ):
                return started
            rest = transient.solve(dt=self.dt, t_final=self.duration, history="tracked", rtol=self.rtol)
            return {"tracked": _joined(started["tracked"], rest["tracked"])}
        raise failed

    def work_out(self, result: dict[str, Any], formulas: dict[str, Callable[[dict[str, np.ndarray]], Any]]) -> None:
        """Add to a run's result what's worked out from what it reported (formulas: each of an output's values, from
        s, every output's as an array); and leave out what was reported only for them (an output starting "_")."""
        series = result["series"]
        arrays = {name: np.array(values, dtype=float) for name, values in series.items()}
        for name, formula in formulas.items():
            try:
                with np.errstate(divide="ignore", invalid="ignore"):
                    values = np.broadcast_to(np.asarray(formula(arrays), dtype=float), (len(result["times"]),))
            except KeyError:  # what it's worked out from wasn't reported
                continue
            arrays[name] = values
            series[name] = [_finite(float(value)) for value in values]
        for name in [name for name in series if name.split(".", 1)[-1].startswith("_")]:
            del series[name]

    def check_lossless(
        self, result: dict[str, Any], node: str, lines: list[tuple[str, str, str, float, float]]
    ) -> None:
        """Check a segmentized node run as lossless against the flows it had: say so if the friction left out would have
        been more than LOSSLESS of its pressure. lines: each one, its ends, its area, and its L/D."""
        series = {name: np.array(values, dtype=float) for name, values in result["series"].items()}
        lost = np.zeros(len(result["times"]))
        for line, source, target, area, long in lines:
            flow = series[f"{line}.mass_flow"]
            density = carried(flow, series[f"{source}.density"], series[f"{target}.density"])
            lost += series[f"{line}.friction_factor"] * long * flow**2 / (2.0 * density * area**2)
        share = lost / series[f"{lines[0][1]}.pressure"]
        if np.any(np.isfinite(share)) and (most := float(np.nanmax(share))) > LOSSLESS:
            when = result["times"][int(np.nanargmax(share))]
            result["notes"].append(
                f"{node} ran as lossless between its segments, but at the flow it had at {when:.3g} s, friction would "
                f"have taken {most:.2g} of its pressure ({most:.1%}): its segments' pressures are that far off."
            )

    def check_layers(self, result: dict[str, Any], tank: str) -> None:
        """Say so if the liquid of a tank not mixed with its gas got more than WARMER over where it boils at the tank's
        pressure: one that warm boils all through, not only at its surface."""
        fluid, series = self.emptied.watched[tank].pure, result["series"]
        most, when = 0.0, 0.0
        for t, pressure, warm in zip(
            result["times"], series[f"{tank}.pressure"], series[f"{tank}.temperature"], strict=True
        ):
            boils = None if pressure is None or warm is None else fluid.boils_at(pressure)
            if boils is not None and warm - boils > most:
                most, when = warm - boils, t
        if most > WARMER:
            result["notes"].append(
                f"{self.names.get(tank, tank)}'s liquid got as much as {most:.1f} K warmer than it boils at the tank's "
                f"pressure (at {when:.4g} s). Here it boils only at its surface. A real one that warm boils all through, "
                "which holds the pressure up: a higher surface heat transfer coefficient does the same."
            )

    def look_back(self, result: dict[str, Any], one_way: list[str], ends: list[tuple[str, str, float, Any]]) -> None:
        """Say where flow went a way the model has only roughly: a turbine or a nozzle (one_way) with the pressure
        higher past it than before it, which FullFlow's components don't have; and what's no liquid flowing back into
        liquid lines from a boundary (ends: each edge there, the boundary, the sign of flow out of it, its Lookup)."""
        series = result["series"]

        def first(times: list[bool]) -> float | None:
            return next((t for t, here in zip(result["times"], times, strict=True) if here), None)

        for edge in one_way:
            inlet, outlet = (series.get(f"{edge}.{key}", []) for key in ("inlet_pressure", "outlet_pressure"))
            pairs = zip(inlet, outlet, strict=True)
            since = first([a is not None and b is not None and b > a * (1 + 1e-6) for a, b in pairs])
            if since is not None:
                result["notes"].append(
                    f"{self.names.get(edge, edge)}'s outlet was above its inlet's pressure from "
                    f"{self.start + since:.3g} s: FullFlow's component only flows forward, so its flow isn't right then."
                )
        for edge, node, sign, liquid in ends:
            flows = series.get(f"{edge}.mass_flow", [])
            since = first([one is not None and sign * one > 1e-9 for one in flows])
            if since is None:
                continue
            state = liquid.callable(*liquid.args, pressure=liquid.pressure.value, temperature=liquid.temperature.value)
            if "liquid" not in str(state.phase).lower():
                result["notes"].append(
                    f"{self.names.get(node, node)} flowed back through {self.names.get(edge, edge)} from "
                    f"{self.start + since:.3g} s, where {liquid.args[0]} at {liquid.temperature.value:.0f} K is a gas: "
                    "it's in liquid lines, which hold one phase, so take what follows as rough."
                )

    # --- saying what happened -------------------------------------------------------------------------------------

    def _named(self, component: str) -> str:
        part = component.split(":")[0].split(".")[0]
        return self.names.get(part, component)

    def explain(self, error: BaseException) -> str:
        """A run that FullFlow couldn't solve, in words: when, and around which parts (those whose equations it
        couldn't meet)."""
        causes: list[BaseException] = []
        cause: BaseException | None = error
        while cause is not None and len(causes) < 5:
            causes.append(cause)
            cause = cause.__cause__
        text = "\n".join(str(one) for one in causes)
        at = re.search(r"^time = ([-+0-9.eE]+)", text, re.MULTILINE)
        # The residuals FullFlow lists, largest first ("- tank:liquid:ullage_volume.integration: -1.6e-05"): those within
        # its tolerance settled, so they aren't where it went wrong.
        listed = re.findall(r"^\s+- (\S+): ([-+0-9.eE]+)$", text, re.MULTILINE)
        where = [component for component, value in listed if abs(float(value)) > self.rtol]
        parts = list(dict.fromkeys(self._named(component) for component in where))[:3]
        anchored = " If it settles without its anchors, anchor over a shorter span." if self.anchors else ""
        if at:
            when = float(at.group(1)) + self.start
            around = f", around {' and '.join(parts)}" if parts else ""
            return (
                f"The simulation didn't settle at {when:.3f} s{around}. Try a shorter time step, or check the "
                f"settings there (a CdA of 0, a line with no length).{anchored}"
            )
        return (
            f"FullFlow couldn't run the model: {text.splitlines()[0] if text else type(causes[0]).__name__}{anchored}"
        )

    def _dry(self, series: dict[str, dict[float, float]]) -> list[str]:
        """Tanks that ran out of liquid in the run."""
        notes = []
        for name, volumes in series.items():
            if not name.endswith(".liquid_volume"):
                continue
            empty = [t for t, volume in sorted(volumes.items()) if volume <= 0.0]
            if empty:
                tank = name.removesuffix(".liquid_volume")
                notes.append(
                    f"{self.names.get(tank, tank)} ran out of liquid at {self.start + empty[0]:.2f} s: after that, "
                    "the model isn't meaningful."
                )
        return notes
