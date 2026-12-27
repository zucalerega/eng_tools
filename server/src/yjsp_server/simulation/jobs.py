"""A run's job, as runner.py reads it: the checked model, its window and time step, and its solver. Any app that runs a
model makes its job here, and adds what's its own (Yorg: a fit's knobs, anchors)."""

from typing import Any

from .spec import Runnable


def window_job(
    checked: Runnable, start: float, end: float, dt: float, solver: str, rtol: float | None = None
) -> dict[str, Any]:
    """A run's job, but for its data: the checked model, its window (seconds, on its inputs' clock) and time step, and
    its solver (transient, or steady: FullFlow's quasi-steady sweep); rtol, the solver's tolerance (None: the
    library's)."""
    job: dict[str, Any] = {
        "model": {"nodes": checked.nodes, "edges": checked.edges},
        "liquid_of": checked.liquid_of,
        "gas_of": checked.gas_of,
        "gas_model_of": checked.gas_model_of,
        **({"boils_of": checked.boils_of} if checked.boils_of else {}),
        "start": start,
        "end": end,
        "dt": dt,
        "solver": solver,
    }
    if rtol is not None:
        job["rtol"] = rtol
    return job
