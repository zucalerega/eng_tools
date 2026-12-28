"""A model's script (script.py) made one that runs on its own: with what it imports of the site's (library.py, components.py,
twophase.py, and controls.py, as yorg_models) and its data written into it, so that it needs only Python and FullFlow. It's what the script's
Download gives."""

from collections.abc import Mapping, Sequence
from importlib.metadata import version
from pathlib import Path

HERE = Path(__file__).parent

# The site's sources are quoted in ''', which none has.
LOADER = """
import sys
import types

# What it uses of the site's own, as the site has it: yorg_models, put together from the sources here.
_COMPONENTS = r'''%s'''

_TWO_PHASE = r'''%s'''

_CONTROLS = r'''%s'''

_LIBRARY = r'''%s'''

_package = sys.modules["yorg_models"] = types.ModuleType("yorg_models")
_parts = sys.modules["yorg_models.components"] = types.ModuleType("yorg_models.components")
_boils = sys.modules["yorg_models.twophase"] = types.ModuleType("yorg_models.twophase")
_moves = sys.modules["yorg_models.controls"] = types.ModuleType("yorg_models.controls")
_package.__path__ = []
_package.__package__ = _parts.__package__ = _boils.__package__ = _moves.__package__ = "yorg_models"
exec(compile(_COMPONENTS, "yorg_models/components.py", "exec"), _parts.__dict__)
exec(compile(_TWO_PHASE, "yorg_models/twophase.py", "exec"), _boils.__dict__)
exec(compile(_CONTROLS, "yorg_models/controls.py", "exec"), _moves.__dict__)
exec(compile(_LIBRARY, "yorg_models/library.py", "exec"), _package.__dict__)

# Its values over time, by part.link: the times (s, from the run's start), and the values (SI units).
data = {
%s}

"""

RESULTS = """
# What it found, as CSV beside this script: its times (s), then each part's outputs (SI units).
if __name__ == "__main__":
    import csv
    from pathlib import Path

    _file = Path(__file__).with_suffix(".csv")
    _names = {key: f"{run.names.get(key.split('.', 1)[0], key)} {key.split('.', 1)[1]}" for key in result["series"]}
    with _file.open("w", newline="", encoding="utf-8") as _out:
        _rows = csv.writer(_out)
        _rows.writerow(["time", *_names.values()])
        _rows.writerows(zip(result["times"], *result["series"].values()))
    print(*result["notes"], f"Its results are in {_file}", sep="\\n")
"""


def standalone(text: str, inputs: Mapping[str, tuple[Sequence[float], Sequence[float]]]) -> str:
    """A script, script.py's, with its data (inputs, by part.link) and the site's own code in it."""
    head, found, rest = text.partition("\nimport math\n")
    if not found:
        raise ValueError("That isn't a script the site wrote")
    packages = " ".join(f"{name}=={version(name)}" for name in ("fullflow", "thermoprop"))
    needs = f"\n# To run it: Python 3.13, and pip install {packages}\n"
    names = ("components.py", "twophase.py", "controls.py", "library.py")
    sources = [(HERE / name).read_text(encoding="utf-8") for name in names]
    rows = "".join(f"    {key!r}: ({list(t)!r}, {list(v)!r}),\n" for key, (t, v) in inputs.items())
    return head + needs + LOADER % (*sources, rows) + found.lstrip("\n") + rest + RESULTS
