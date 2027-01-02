"""What a Yorg model needs of its own besides FullFlow's components (which model all its physics): a Sensor that
anchors a knob to a test's channel, and a component that collects the run's outputs. They follow FullFlow's recipe for
custom components: constructor arguments become states in setup(), and evaluate_states() computes.
"""

import math

import numpy as np
from fullflow import Colebrook, Component, Sensor, Volume

# The Reynolds numbers up to which a tube's flow is laminar, and from which it's turbulent.
LAMINAR_TO, TURBULENT_FROM = 2300.0, 4000.0


def tube_friction(reynolds: float, roughness: float, diameter: float) -> float:
    """A round tube's Darcy friction factor: laminar flow's 64/Re, and turbulent flow's by Colebrook's equation, as
    FullFlow's Colebrook solves it. That jumps from one to the other at one Reynolds number, which a line whose flow is
    there can't be solved across: between the two, this is a straight line."""
    if reynolds <= LAMINAR_TO:
        return 64.0 / reynolds
    turbulent = Colebrook.colebrook_explicit(None, max(reynolds, TURBULENT_FROM), roughness, diameter)
    share = min((reynolds - LAMINAR_TO) / (TURBULENT_FROM - LAMINAR_TO), 1.0)
    return 64.0 / LAMINAR_TO * (1.0 - share) + float(turbulent) * share


def tube_reynolds(flow: float, diameter: float, viscosity: float) -> float:
    """A round tube's Reynolds number, 4 m / (pi D mu): 1 at least, as laminar flow's friction factor has no end."""
    return max(4.0 * abs(flow) / (math.pi * diameter * viscosity), 1.0)


class Friction(Colebrook):
    """FullFlow's Colebrook for a round tube, with a straight line from laminar to turbulent flow (tube_friction)."""

    def evaluate_states(self):
        diameter = self.hydraulic_diameter.value
        reynolds = tube_reynolds(self.mass_flow.value, diameter, self.dynamic_viscosity.value)
        self.reynolds_number.value = reynolds
        self.friction_factor.value = tube_friction(reynolds, self.roughness.value, diameter)


class Anchor(Sensor):
    """FullFlow's Sensor anchoring a knob to a channel, reading the channel as a straight line between its samples
    (times, values) rather than holding the last one, over [start, end]; and off for a step shorter than shortest, and
    for the rest of a step it failed in.

    FullFlow lands a step on each change of a valve's command, and retries a hard one in halves, so some steps are a
    sliver of the rest: anchored over one, a knob that acts through what a tank holds would make up a whole step's
    difference from the data at once, far past anything real. Off, FullFlow holds the knob where it was.

    Where no value of the knob matches the channel in a step (a valve's CdA while it's shut; a line's flow that its
    inertia keeps from jumping to the test's), FullFlow's solve of the step fails, after SciPy has tried all it may, and
    FullFlow retries it in halves. The anchor is off for those, up to the end of the step it failed: anchored for them
    too, each would fail as long again, before one short enough to be off."""

    def __init__(self, name, network, reading, variable, data, times, values, start, end, shortest):
        super().__init__(name, network, reading=reading, variable=variable, data=data)
        self._times, self._values = times, values
        self._span, self._shortest = (start, end), shortest
        self._solved = (math.nan, math.nan)  # the step solved last: its time, and the target it was solved to
        self._tried = (math.nan, math.nan)  # the step tried first from the last time reached: where from, and to
        self._failed = -math.inf  # the end of a step the anchor failed in, up to which it's off

    def _target_value(self, time_value=None):
        t = float(self.network.time.value if time_value is None else time_value)
        try:
            previous = float(self.network.time.previous)
        except ValueError:  # no step taken yet: the run's start, which nothing is solved at
            return math.nan
        if t == previous:  # the step to t is done, and read for its results: as it was solved
            return self._solved[1] if self._solved[0] == t else math.nan
        if previous != self._tried[0]:
            self._tried = (previous, t)
        elif t < self._tried[1] and math.isfinite(self._solved[1]):  # FullFlow retrying a step it was anchored in
            self._failed = max(self._failed, self._tried[1])
        if t <= self._failed or t - previous < self._shortest or not self._span[0] <= t <= self._span[1]:
            target = math.nan
        else:
            target = float(np.interp(t, self._times, self._values))
        self._solved = (t, target)
        return target


class Boiling(Component):
    """Stops a transient run, cleanly, at the first step where a liquid is at or below the pressure it boils at: a node
    that holds compressed liquid holds no vapor, so what comes after isn't modeled. FullFlow asks each of its Sequences,
    as a step is done, whether to stop there, and takes for one whatever answers as they do (command_trace_records,
    check_abort); its own Sequence.abort takes only a condition on a test's channel."""

    def __init__(self, name, network):
        self._watched = {}  # by node: its pressure, and its liquid's vapor pressure
        self._found = None
        self.setup()

    def watch(self, node, pressure, boiling) -> None:
        self._watched[node] = (pressure, boiling)

    @property
    def found(self):
        """The first node that boiled, and when (None: none has)."""
        return self._found

    def boils(self) -> str | None:
        """The node furthest below where its liquid boils, now (None: every one's above it)."""
        worst, deepest = None, 0.0
        for node, (pressure, boiling) in self._watched.items():
            floor = boiling.value
            if floor is None or not math.isfinite(floor):  # above its critical point, it doesn't boil
                continue
            depth = float(floor) - float(pressure.value)
            if depth >= 0.0 and (worst is None or depth > deepest):
                worst, deepest = node, depth
        return worst

    def evaluate_states(self):
        pass

    def _command_trace_records(self):
        return []

    def _check_abort(self, time_value=None):
        node = self.boils()
        if node is None:
            return None
        time = float(self.network.time.value if time_value is None else time_value)
        self._found = (node, time)
        return {"status": "aborted", "sequence": self.name, "time": time, "message": f"{node} boils"}


class Joined(Volume):
    """A gas node at the same pressure as the one before it, with nothing lost between the two: a segment of a wide
    vessel. Both have one pressure State, which the first's own mass is kept by; this one's mass is kept by the flow
    that joins them (through), so FullFlow solves for that flow as what fills it, not from a pressure drop between
    them that's too small to solve for."""

    def through(self, flow) -> None:
        self._joining = flow

    @property
    def dynamics(self):
        (_, *mass), *energy = super().dynamics
        return [(self._joining, *mass), *energy]


class Actuator(Component):
    """Follows a command at a limited speed, within its travel (FullFlow 6.0 removed its built-in one)."""

    def __init__(self, name, network, command, position, minimum, maximum, rate_limit):
        self.setup()

    def evaluate_states(self):
        previous = self.position.previous
        step = self.rate_limit.value * (self.network.time.value - self.network.time.previous)
        command = max(self.minimum.value, min(self.maximum.value, self.command.value))
        self.position.value = max(previous - step, min(previous + step, command))


class Recorder(Component):
    """Reports the values a run's results need (nodes' pressures, edges' flows), each under a name of its own
    (part.output), so they can be read back by part and output; and tells how far the run has got.

    One component for them all: FullFlow evaluates every component many times in each time step, so a component for
    each value would cost more than some of the physics.
    """

    def __init__(self, name, network):
        self._readings = {}
        self._progress = None
        self._live = None
        self.setup()

    def add(self, key, state) -> None:
        self._readings[key] = state

    def on_progress(self, progress) -> None:
        self._progress = progress

    def on_live(self, live) -> None:
        """Told the run's time and its readings as it goes, for a plot that follows it (the runner's live.jsonl)."""
        self._live = live

    @property
    def readings(self):
        return dict(self._readings)

    def evaluate_states(self):
        if self._progress is not None:
            self._progress(float(self.network.time.value))
        if self._live is not None:
            self._live(float(self.network.time.value), self._readings)
