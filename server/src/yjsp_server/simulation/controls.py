"""What moves a model's valves while it runs, and what ends the run early: FullFlow the app's sequences, as its script
adds them (library.Run.sequences, stops).

A valve has any number of them, ranked: the first with something to say sets where the valve's told to be, and with none,
it goes to its fixed position. Each is asked once a step, when FullFlow has solved it, from what the network read then, and
what it says holds through the next step, as a real controller's output does between its reads. FullFlow's own event
Sequences instead look for the instant a reading crosses a value, solving the step again and again for it, which made a
valve that opens and closes on a pressure some twenty times slower to run. A delay's end and a controller's next update are
times known ahead, so steps land on them (next_time, landing).
"""

import math
from collections.abc import Callable
from typing import Any

import numpy as np
from fullflow import Component

HAIR = 1e-9  # s: times this close are the same
SAID = 5  # how many times a valve's note says what took over, before it only counts them


def _past(way: str, value: float, limit: float) -> bool:
    return value >= limit if way == "above" else value <= limit


class Asked:
    """A value worked out only when it's read, as FullFlow's States are read: once a step, not in each of its tries."""

    def __init__(self, work_out: Callable[[], float]):
        self._work_out = work_out

    @property
    def value(self) -> float:
        return self._work_out()


class _Reading:
    """What a sequence reads, now and at the step before, and when between the two it crossed a value: on a straight
    line between them, so that a delay counts from there, not from the end of the step."""

    def __init__(self, state: Any):
        self.state = state
        self.now = self.was = math.nan
        self.at = self.was_at = math.nan

    def take(self, t: float) -> None:
        self.was, self.was_at = self.now, self.at
        self.now, self.at = float(self.state.value), t

    def crossed(self, limit: float) -> float:
        if not math.isfinite(self.was) or self.now == self.was:
            return self.at
        share = min(max((limit - self.was) / (self.now - self.was), 0.0), 1.0)
        return self.was_at + share * (self.at - self.was_at)


class _Due:
    """What's to happen once its delay is up, in order."""

    def __init__(self) -> None:
        self.waiting: list[tuple[float, Any]] = []

    def add(self, at: float, what: Any) -> None:
        self.waiting.append((at, what))
        self.waiting.sort(key=lambda one: one[0])  # a stable sort: together, in the order they came

    def take(self, t: float) -> list[Any]:
        up = [what for at, what in self.waiting if at <= t + HAIR]
        self.waiting = [one for one in self.waiting if one[0] > t + HAIR]
        return up

    def next_time(self) -> float:
        return self.waiting[0][0] if self.waiting else math.inf


class Timed:
    """A valve's position over time, a State another component sets."""

    def __init__(self, name: str, state: Any):
        self.name, self.state = name, state

    def starts(self) -> float | None:
        return float(self.state.value)

    def decide(self, t: float, free: bool) -> float | None:
        return float(self.state.value)

    def next_time(self, t: float) -> float:
        return math.inf


class Switch:
    """Opens a valve when a reading crosses one value, and closes it when it crosses another; either may be left out.
    It has nothing to say until the first of them, and then says that until the other."""

    def __init__(
        self,
        name: str,
        reading: Any,
        opens: tuple[str, float, float] | None,  # "above" or "below", the value, and the delay (s)
        closes: tuple[str, float, float] | None,
        cancels: bool = False,  # a reading that crosses back before the delay is up calls it off
    ):
        self.name, self.reading, self.cancels = name, _Reading(reading), cancels
        rules = [(*rule, position) for rule, position in ((opens, 1.0), (closes, 0.0)) if rule is not None]
        # Of two crossed the same way in one step, the further one was crossed last.
        self.rules = sorted(rules, key=lambda one: one[1] if one[0] == "above" else -one[1])
        self.met = [False] * len(rules)
        self.due, self.says = _Due(), None

    def starts(self) -> float | None:
        return None

    def decide(self, t: float, free: bool) -> float | None:
        self.reading.take(t)
        for index, (way, limit, delay, position) in enumerate(self.rules):
            met = _past(way, self.reading.now, limit)
            if met and not self.met[index]:
                self.due.add(self.reading.crossed(limit) + delay, position)
            elif self.met[index] and not met and self.cancels:
                self.due.waiting = [one for one in self.due.waiting if one[1] != position]
            self.met[index] = met
        for position in self.due.take(t):
            self.says = position
        return self.says

    def next_time(self, t: float) -> float:
        return self.due.next_time()


class Hold:
    """Holds a valve at a position from when a reading crosses one value until it's back past another; the rest of the
    time it has nothing to say."""

    def __init__(
        self,
        name: str,
        reading: Any,
        way: str,
        limit: float,
        until: float,
        position: float,
        delay: float = 0.0,
        until_delay: float = 0.0,
        cancels: bool = False,
    ):
        self.name, self.reading, self.cancels = name, _Reading(reading), cancels
        self.way, self.limit, self.until, self.position = way, limit, until, position
        self.delay, self.until_delay = delay, until_delay
        self.met = self.on = False
        self.due = _Due()

    def starts(self) -> float | None:
        return None

    def decide(self, t: float, free: bool) -> float | None:
        self.reading.take(t)
        value = self.reading.now
        # Between the two values, it stays as it was.
        met = _past(self.way, value, self.until) if self.met else _past(self.way, value, self.limit)
        if met != self.met:
            self.met = met
            if self.cancels and self.due.waiting:
                self.due.waiting.pop()  # the other way's, not up yet
            else:
                limit, delay = (self.limit, self.delay) if met else (self.until, self.until_delay)
                last = self.due.waiting[-1][0] if self.due.waiting else -math.inf
                self.due.add(max(self.reading.crossed(limit) + delay, last), met)
        for on in self.due.take(t):
            self.on = on
        return self.position if self.on else None

    def next_time(self, t: float) -> float:
        return self.due.next_time()


class Follow:
    """Sets a valve's position from a reading, by a table, on straight lines between its rows."""

    def __init__(self, name: str, reading: Any, readings: list[float], positions: list[float]):
        self.name, self.reading = name, reading
        self.readings, self.positions = readings, positions

    def starts(self) -> float | None:
        return None

    def decide(self, t: float, free: bool) -> float | None:
        return float(np.interp(float(self.reading.value), self.readings, self.positions))

    def next_time(self, t: float) -> float:
        return math.inf


class Controller:
    """Holds a reading at a target: the valve's fixed position, plus gains times how far off it is, times that added up
    over time, and less one times how fast the reading changes (not the target: a step in it would kick the valve). It
    updates at its rate, and holds between. What's added up stops adding while the valve is at the end of its travel and
    would be pushed further, and while something ranked above has the valve, so it takes up again where it left off."""

    def __init__(
        self,
        name: str,
        reading: Any,
        target: Callable[[float], float],
        proportional: float,
        integral: float,
        derivative: float,
        rate: float,
        around: float,
        raises: bool = True,  # opening the valve raises the reading
    ):
        self.name, self.reading, self.target = name, reading, target
        self.gains = (proportional, integral, derivative)
        self.period, self.around, self.way = 1.0 / rate, around, 1.0 if raises else -1.0
        self.updates = 0  # how many updates since the run's start: its next one's time doesn't drift
        self.added = 0.0
        self.was: float | None = None
        self.says: float | None = None

    def starts(self) -> float | None:
        return self.around

    def decide(self, t: float, free: bool) -> float | None:
        if t < self.updates * self.period - HAIR:
            return self.says
        self.updates = math.floor(t / self.period + 1e-6) + 1
        reading = float(self.reading.value)
        off = self.way * (self.target(t) - reading)
        proportional, integral, derivative = self.gains
        speed = 0.0 if self.was is None else self.way * (reading - self.was) / self.period
        self.was = reading
        if not free:
            self.was = None  # how fast it changed while something else had the valve isn't this one's to answer
            return self.says
        added = self.added + integral * off * self.period
        rest = self.around + proportional * off - derivative * speed
        if 0.0 <= rest + added <= 1.0 or (rest + added > 1.0) == (added < self.added):
            self.added = added
        self.says = min(max(rest + self.added, 0.0), 1.0)
        return self.says

    def next_time(self, t: float) -> float:
        return self.updates * self.period


class Commander(Component):
    """A valve's sequences, ranked: where the first with something to say puts it (target, a valve's command), or its
    fixed position. FullFlow asks it as it does its own Sequences, when a step is done (commit_commands)."""

    def __init__(self, name: str, network: Any, target: Any, fixed: float, ranked: list[Any]):
        self._target, self._fixed, self._ranked = target, fixed, ranked
        self._command = float(target.value)
        self._asked = -math.inf
        self._history: list[tuple[float, int | None, float]] = []  # each change: when, whose, and where to
        self.setup()

    def _command_trace_records(self):
        return []

    def evaluate_states(self):
        self._target.value = self._command

    def _commit_commands(self):
        t = float(self.network.time.value)
        if t <= self._asked:
            return
        self._asked = t
        chosen, command = None, self._fixed
        for index, one in enumerate(self._ranked):
            says = one.decide(t, chosen is None)  # each is asked, so it keeps up with what it reads
            if says is not None and chosen is None:
                chosen, command = index, says
        self._command = self._target.value = min(max(command, 0.0), 1.0)
        self._target._store_previous()
        if not self._history or self._history[-1][1:] != (chosen, self._command):
            self._history.append((t, chosen, self._command))

    def next_time(self, t: float) -> float:
        return min((one.next_time(t) for one in self._ranked), default=math.inf)

    def said(self, valve: str, start: float) -> list[str]:
        """What the run says of it: when each of its sequences took over, and how often one opened or closed it."""
        notes = []
        turns = [one for at, one in enumerate(self._history) if at == 0 or one[1] != self._history[at - 1][1]]

        def who(index: int | None) -> str:
            return "its fixed position" if index is None else self._ranked[index].name

        if len(self._ranked) > 1 or len(turns) > 1:
            first, *rest = turns
            text = f"{valve} started on {who(first[1])}"
            if rest:
                text += ", then went to " + ", ".join(f"{who(one)} at {start + t:.4g} s" for t, one, _ in rest[:SAID])
            if len(rest) > SAID:
                text += f", and changed {len(rest) - SAID} more times"
            notes.append(text + ".")
        for index, one in enumerate(self._ranked):
            if not isinstance(one, Switch):
                continue
            moves = [(t, position) for t, chosen, position in self._history if chosen == index]
            # The same position again, after something above it had the valve, isn't another move.
            moves = [move for at, move in enumerate(moves) if at == 0 or move[1] != moves[at - 1][1]]
            if not moves:
                notes.append(f"{one.name} never moved {valve}: what it reads never crossed its values.")
                continue
            for position, did in ((1.0, "opened"), (0.0, "closed")):
                times = [start + t for t, to in moves if to == position]
                if len(times) == 1:
                    notes.append(f"{one.name} {did} {valve} at {times[0]:.4g} s.")
                elif times:
                    notes.append(
                        f"{one.name} {did} {valve} {len(times)} times, first at {times[0]:.4g} s and last at "
                        f"{times[-1]:.4g} s."
                    )
        return notes


class Stop(Component):
    """Ends a run, cleanly, once a reading has crossed a value, and its delay is up. FullFlow asks it as it asks its
    Sequences whether to stop (components.Boiling)."""

    def __init__(self, name: str, network: Any, part: str, reading: Any, way: str, limit: float, delay: float):
        self._part, self._reading, self._way = part, _Reading(reading), way
        self._limit, self._delay = limit, delay
        self._at = math.inf
        self._asked = -math.inf
        self._found: float | None = None
        self.setup()

    @property
    def found(self) -> tuple[str, float] | None:
        """The part it reads, and when it ended the run (None: it hasn't)."""
        return None if self._found is None else (self._part, self._found)

    def _command_trace_records(self):
        return []

    def evaluate_states(self):
        pass

    def _commit_commands(self):
        t = float(self.network.time.value)
        if t <= self._asked:
            return
        self._asked = t
        self._reading.take(t)
        if self._at == math.inf and _past(self._way, self._reading.now, self._limit):
            self._at = self._reading.crossed(self._limit) + self._delay

    def next_time(self, t: float) -> float:
        return self._at

    def _check_abort(self, time_value=None):
        t = float(self.network.time.value if time_value is None else time_value)
        if self._at > t + HAIR:
            return None
        self._found = t
        return {"status": "aborted", "sequence": self.name, "time": t, "message": f"{self.name} ended the run"}


def landing(transient: Any, watched: list[Any]) -> Any:
    """FullFlow's transient solver, taking a step short where one of these acts at a time it knows ahead."""
    picks = transient._pick_timestep

    def picked(dt: float, end: float, known: tuple[float, ...] = (), shortest: float = 0.0) -> float:
        now = float(transient.network.time.value)
        due = {t for one in watched if now + HAIR < (t := one.next_time(now)) < math.inf}
        return picks(dt, end, tuple(sorted({*known, *due})), shortest)

    transient._pick_timestep = picked
    return transient


def through(position: Any, positions: list[float], shares: list[float]) -> Callable[[], float]:
    """How much of its full CdA a throttle valve has at its position, by a table, on straight lines between its rows."""
    return lambda: float(np.interp(position.value, positions, shares))
