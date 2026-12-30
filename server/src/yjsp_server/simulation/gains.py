"""A controller's gains, worked out from the model itself (LQR): how the reading answers its valve is measured, by running
the model twice with the valve held a little to each side of its fixed position; what's between the two runs is fitted as
a reading that keeps some of itself from one update to the next and gains some from the valve; and the gains are those
that spend the least, for good, of how far off the reading is and how far the valve moves, each as a share of what's
given for it. With one reading and one valve, that's a proportional and an integral gain.

FullFlow's own linearize would give the same model without running it, but it refuses most of a run over time's States
(docs/fullflow.md, Sequences), so it's measured.
"""

import copy
import math
from collections.abc import Callable
from typing import Any

import numpy as np

from .network import ModelError, Series, run

STEP = 0.05  # of the valve's travel, to each side of its fixed position
ROUGH = 0.25  # the most of the reading's change the fitted answer may be off by


def gains(job: dict[str, Any], inputs: dict[str, Series], report: Callable[[dict[str, Any]], None]) -> dict[str, Any]:
    """Work out job["gains"]'s gains: valve, the part's id; reads, the output it reads; rate, updates a second; length,
    how long to watch the reading for (s); tight, how far off the reading may be (SI); effort, how far the valve may move
    for it (a share of its travel)."""
    asked = job["gains"]
    valve, reads, rate = asked["valve"], asked["reads"], float(asked["rate"])
    names = {one["id"]: one["name"] for one in [*job["model"]["nodes"].values(), *job["model"]["edges"].values()]}
    called = names[valve]
    fixed = float(job["model"]["edges"][valve]["settings"]["position"])
    low = min(max(fixed - STEP, 0.0), 1.0 - 2 * STEP)
    times = np.arange(math.floor(float(asked["length"]) * rate + 1e-6) + 1) / rate
    read = []
    for at, position in enumerate((low, low + 2 * STEP)):
        report({"tries": at, "of": 2})
        result = run(_held(job, valve, position, float(times[-1]), rate), _without(inputs, valve), lambda t: None)
        values = result["series"].get(f"{reads['part']}.{reads['output']}")
        if "stopped" in result or values is None or any(one is None for one in values):
            raise ModelError(
                f"The run used to work out the gains, with {called} held {position:.0%} open, ended early: "
                f"{' '.join(result['notes'][:1]) or 'its reading has no values.'}"
            )
        read.append(np.interp(times, np.array(result["times"]) - float(job["start"]), np.array(values, dtype=float)))
    found = _fitted(read[1] - read[0], 2 * STEP, called)
    proportional, integral = _least(found, float(asked["tight"]), float(asked["effort"]), 1.0 / rate, float(times[-1]))
    return {
        "gains": {
            "proportional": proportional,
            "integral": integral,
            "raises": found["gain"] > 0,
            "rate": rate,
            "position": low + STEP,
            "reading": float((read[0][0] + read[1][0]) / 2),
            "length": float(times[-1]),
            "keeps": found["keeps"],
            "gain": found["gain"],
            "off": found["off"],
        }
    }


def _held(job: dict[str, Any], valve: str, position: float, length: float, rate: float) -> dict[str, Any]:
    """The job, run for so long with the valve held still: nothing else that moves it, and nothing that ends the run."""
    held = copy.deepcopy(job)
    edge = held["model"]["edges"][valve]
    edge["settings"]["position"] = position
    edge["links"].pop("command", None)
    held["sequences"]["valves"][valve]["ranked"] = []
    held["sequences"]["stops"] = []
    held["end"] = held["start"] + length
    held["dt"] = min(float(held["dt"]), 1.0 / rate)
    return held


def _without(inputs: dict[str, Series], valve: str) -> dict[str, Series]:
    return {key: series for key, series in inputs.items() if key != f"{valve}.command"}


def _fitted(between: np.ndarray, moved: float, valve: str) -> dict[str, float]:
    """How a reading answers its valve, from what's between two runs (between, at each update) with the valve that far
    apart (moved): the share of itself it keeps from one update to the next, and what a fully open valve adds in one."""
    most = float(np.abs(between).max())
    if most <= 1e-9:
        raise ModelError(f"Moving {valve} doesn't move what the controller reads, so it can't hold it at a target")
    if abs(between[0]) > 0.01 * most:  # it answers at once: from nothing, before the valve moved
        between = np.concatenate([[0.0], between])
    before, after = between[:-1], between[1:]
    terms = np.column_stack([before / most, np.full(len(before), moved)])
    keeps, gain = np.linalg.lstsq(terms, after / most, rcond=None)[0]
    keeps, gain = float(keeps), float(gain) * most
    said, value = [between[0]], float(between[0])
    for _ in after:
        value = keeps * value + gain * moved
        said.append(value)
    off = float(np.abs(np.array(said) - between).max()) / most
    if not math.isfinite(off) or off > ROUGH or gain == 0.0:
        raise ModelError(
            f"What the controller reads doesn't answer {valve} simply enough to work out gains from (its answer is "
            f"{off:.0%} off a simple lag's): use a PID controller, and set its gains by hand"
        )
    return {"keeps": keeps, "gain": gain, "off": off}


def _least(found: dict[str, float], tight: float, effort: float, period: float, length: float) -> tuple[float, float]:
    """The proportional and integral gains of the least cost, with the reading's error counted as shares of tight, what
    it adds up to as shares of tight over the time the reading takes to answer, and the valve's move of effort."""
    from scipy.linalg import solve_discrete_are  # noqa: PLC0415 (slow: only when it's wanted)

    keeps, gain = found["keeps"], found["gain"]
    lasts = min(max(period / (1.0 - keeps), 5 * period), length) if keeps < 1.0 else length
    # In shares of tight, so its numbers are near 1 whatever the reading's unit.
    a = np.array([[keeps, 0.0], [period / lasts, 1.0]])
    b = np.array([[gain / tight], [0.0]])
    cost = np.array([[1.0 / effort**2]])
    try:
        p = solve_discrete_are(a, b, np.eye(2), cost)
        k = np.linalg.solve(cost + b.T @ p @ b, b.T @ p @ a)[0]
    except (np.linalg.LinAlgError, ValueError) as error:
        raise ModelError(f"No gains come out of how the reading answers the valve: {error}") from error
    return abs(float(k[0])) / tight, abs(float(k[1])) / (tight * lasts)
