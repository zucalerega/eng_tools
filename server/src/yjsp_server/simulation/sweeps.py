"""A sweep: one model run again and again, each time with something about it changed, and what each run came to.

An app sends the job of the model as it is, and each point's as what's different about it (difference), so a hundred
points take little more room than one. The runs go one after another, in the order given, in one process. What each
came to is written as it's done (points.jsonl; over time, traces.f32 too), so a sweep that's stopped, or that reaches
its limit, keeps every run it made; and a run that fails is a point that says why, not the end of the sweep.
"""

import copy
import gc
import json
import math
import time
import traceback
from collections.abc import Callable, Sequence
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any

import numpy as np

from .network import ModelError, Series, run

POINT_LIMIT = 600.0  # seconds any one run may take, as a run on its own may (runs.TIME_LIMIT)
STEPS = 200_000  # a run's steps, all read for its highest and lowest: no run has more
READ = ("last", "high", "low", "mean")  # what's kept of each output: its value at the end, and over the run
POINTS_FILE, TRACES_FILE = "points.jsonl", "traces.f32"


class _OutOfTime(BaseException):
    """The time a run may take is up. Not an Exception, so FullFlow, which tries a hard step again when something goes
    wrong in it, lets it through."""


def difference(base: Any, other: Any) -> list[dict[str, Any]]:
    """What turns base into other (each as JSON has it): [{"path": [...], "value": ...}], or "gone" for a key that
    isn't in other."""
    found: list[dict[str, Any]] = []

    def look(before: Any, after: Any, path: list[str | int]) -> None:
        if isinstance(before, dict) and isinstance(after, dict):
            for key in before.keys() - after.keys():
                found.append({"path": [*path, key], "gone": True})
            for key, value in after.items():
                if key in before:
                    look(before[key], value, [*path, key])
                else:
                    found.append({"path": [*path, key], "value": value})
        elif isinstance(before, list) and isinstance(after, list) and len(before) == len(after):
            for at, (one, two) in enumerate(zip(before, after, strict=True)):
                look(one, two, [*path, at])
        elif before != after or type(before) is not type(after):
            found.append({"path": path, "value": after})

    look(base, other, [])
    return found


def changed(base: dict[str, Any], changes: Sequence[dict[str, Any]]) -> dict[str, Any]:
    """base, a copy, with changes (difference's) made to it."""
    made = copy.deepcopy(base)
    for change in changes:
        *way, last = change["path"]
        at = made
        for step in way:
            at = at[step]
        if change.get("gone"):
            del at[last]
        else:
            at[last] = copy.deepcopy(change["value"])
    return made


def sweep(
    job: dict[str, Any], inputs: dict[str, Series], report: Callable[[dict[str, Any]], None], folder: Path
) -> dict[str, Any]:
    """Run job["sweep"]'s points (each {"changes": difference's, or "refused": why it can't run, "said": what to say of
    it}) within job["deadline"] seconds, writing each to folder as it's done. samples: how many times of a run over
    time to keep of each output (evenly spaced), for its plot; 0, none."""
    base, asked = job, job["sweep"]
    points, samples = asked["points"], int(asked["samples"])
    started = time.monotonic()
    deadline = started + float(job["deadline"])
    names: list[str] = []
    done = 0
    report({"done": 0, "of": len(points), "t": 0.0})
    for at, point in enumerate(points):
        if time.monotonic() > deadline:
            break
        record: dict[str, Any] = {"point": at, "notes": list(point.get("said", []))}
        if "refused" in point:
            record["failed"] = point["refused"]
            values = None
        else:
            began = time.monotonic()
            until = min(deadline, began + POINT_LIMIT)
            try:
                result = run(changed(base, point["changes"]), inputs, _watched(until, report, done, len(points)), STEPS)
            except _OutOfTime:
                if time.monotonic() > deadline:  # the sweep's time, not this run's
                    break
                record["failed"] = f"It took longer than {POINT_LIMIT / 60:.0f} minutes, so it was stopped."
                values = None
            except ModelError as error:
                record["failed"] = str(error)
                values = None
            except MemoryError:
                raise  # the process has run out: what's written is kept
            except Exception as error:  # a bug here or in a library, at this point: the others still run
                traceback.print_exc()
                record["failed"] = f"The run failed: {type(error).__name__}: {error}"
                values = None
            else:
                record["elapsed"] = round(time.monotonic() - began, 3)
                record["notes"] += result.get("notes", [])
                if "stopped" in result:
                    record["stopped"] = result["stopped"]
                values = result
        lines: list[dict[str, Any]] = []
        if values is not None:
            series = values["series"]
            new = [name for name in series if name not in names]
            if new:
                names.extend(new)
                lines.append({"names": names})
            times = np.array(values["times"], dtype=float) - float(base["start"])
            columns = [_column(series.get(name), len(times)) for name in names]
            record.update(_read(times, columns))
            if samples:
                kept = np.linspace(0.0, float(base["end"]) - float(base["start"]), samples)
                with (folder / TRACES_FILE).open("ab") as file:
                    for column in columns:
                        file.write(_sampled(times, column, kept).astype("<f4").tobytes())
                record["traced"] = len(columns)
        lines.append(record)
        with (folder / POINTS_FILE).open("a", encoding="utf-8") as file:
            file.write("".join(json.dumps(line) + "\n" for line in lines))
        done += 1
        report({"done": done, "of": len(points), "t": 0.0})
        values = result = None
        gc.collect()  # a run's network holds itself: without this, a hundred of them fill the memory a run may use
    return {"done": done, "of": len(points), "elapsed": time.monotonic() - started}


def _watched(until: float, report: Callable[[dict[str, Any]], None], done: int, of: int) -> Callable[[float], None]:
    """What a point's run tells how far it is: it's stopped once its time's up."""
    last = time.monotonic()

    def progress(t: float) -> None:
        nonlocal last
        now = time.monotonic()
        if now > until:
            raise _OutOfTime
        if now - last > 0.5:
            last = now
            report({"done": done, "of": of, "t": t})

    return progress


def _column(values: list[float | None] | None, length: int) -> np.ndarray:
    if values is None:
        return np.full(length, np.nan)
    return np.array([math.nan if one is None else one for one in values], dtype=float)


def _read(times: np.ndarray, columns: list[np.ndarray]) -> dict[str, list[float | None]]:
    """Each output's value at the run's end, its highest and lowest, and its average over the run's time."""
    read: dict[str, list[float | None]] = {name: [] for name in READ}
    for column in columns:
        real = np.isfinite(column)
        if not real.any():
            for name in READ:
                read[name].append(None)
            continue
        there, then = column[real], times[real]
        span = float(then[-1] - then[0])
        read["last"].append(_short(column[-1]))
        read["high"].append(_short(there.max()))
        read["low"].append(_short(there.min()))
        read["mean"].append(_short(np.trapezoid(there, then) / span if span > 0 else there[-1]))
    return read


def _short(value: float) -> float | None:
    """A value to 10 digits: more than any run solves to, and shorter to send."""
    return float(f"{value:.10g}") if math.isfinite(value) else None


def _sampled(times: np.ndarray, column: np.ndarray, kept: np.ndarray) -> np.ndarray:
    """An output at the times kept: between two of the run's steps, on the line between them; nothing (NaN) after the
    run ended, where it ended early."""
    real = np.isfinite(column)
    if not real.any():
        return np.full(len(kept), np.nan)
    hair = 1e-6 * max(float(kept[-1]), 1e-12)
    found = np.interp(kept, times[real], column[real])
    return np.where((kept <= times[real][-1] + hair) & (kept >= times[real][0] - hair), found, np.nan)


# --- reading it back, on the server ---------------------------------------------------------------------------------


@dataclass
class Points:
    """What a sweep's runs came to so far: its outputs' names (part.output), and a record for each run made, in the
    order they were made: the point it is, and its readings (READ), each a value for each name (fewer than there are
    names, where later runs had more), or why it failed."""

    names: list[str] = field(default_factory=list)
    records: list[dict[str, Any]] = field(default_factory=list)


def points_of(folder: Path) -> Points:
    """What a sweep has written: a line still being written is left for later."""
    found = Points()
    try:
        text = (folder / POINTS_FILE).read_text(encoding="utf-8")
    except FileNotFoundError:
        return found
    for line in text.split("\n")[:-1]:
        read = json.loads(line)
        if "names" in read:
            found.names = read["names"]
        else:
            found.records.append(read)
    return found


def traces_of(raw: bytes, points: Points, samples: int, name: str) -> list[list[float | None] | None]:
    """An output's trace in each run made, in points.records' order, at each of its samples; None: it hasn't one."""
    found: list[list[float | None] | None] = []
    at = points.names.index(name) if name in points.names else None
    before = 0  # traces written before this run's
    for record in points.records:
        traced = record.get("traced", 0)
        start = (before + (at or 0)) * samples * 4
        if at is None or at >= traced or start + samples * 4 > len(raw):
            found.append(None)
        else:
            trace = np.frombuffer(raw, dtype="<f4", count=samples, offset=start)
            found.append([float(f"{one:.7g}") if math.isfinite(one) else None for one in trace])
        before += traced
    return found
