"""What a system model is made of: its parts, each part's settings (in SI units), what each can be linked to in a
test's data, and what a run reports for it. The web app draws its P&ID and forms from this; script.py writes the
simulation from the same list, so the two can't drift apart.
"""

import math
from dataclasses import asdict, dataclass, replace
from typing import Any

PSI = 6894.757
# The Reynolds numbers up to which a tube's flow is laminar, and from which it's turbulent (components.py's).
LAMINAR_TO, TURBULENT_FROM = 2300.0, 4000.0
ATMOSPHERE = 101325.0

# Liquids and gases as ThermoProp has them (script.py says which of its classes, by name). "Custom" is a liquid of a
# density you give: IPA, Jet-A, or anything ThermoProp doesn't have.
LIQUIDS = (
    "Water",
    "Ethanol",
    "Methanol",
    "RP1",
    "Oxygen",
    "Nitrogen",
    "NitrousOxide",
    "Methane",
    "CarbonDioxide",
    "Custom",
)
LIQUID_LABELS = tuple("RP-1" if liquid == "RP1" else liquid for liquid in LIQUIDS)
GASES = ("Nitrogen", "Helium", "Air", "Oxygen", "NitrousOxide", "Methane", "CarbonDioxide")
# Those a FullFlow network can run as liquid, vapor, or both at once (Properties > Models, Two-phase flow): the pure
# fluids a run is likely to take across their boiling line. RP-1 and a user-defined liquid have no equation of state to do
# it with, air is a mix, and helium never comes near its own.
BOILS = frozenset({"Water", "Ethanol", "Methanol", "Oxygen", "Nitrogen", "NitrousOxide", "Methane", "CarbonDioxide"})

# When a setting or link matters: (setting, value) pairs that must all hold. None of them: always.
Conditions = tuple[tuple[str, str], ...]


@dataclass(frozen=True)
class Setting:
    key: str
    label: str
    # pressure (absolute, shown gauge or absolute), pressure_abs (always absolute), pressure_drop (a difference),
    # temperature, length, diameter, area, volume, volume_flow, density, mass, specific_heat, conductance, time,
    # ratio, percent (kept 0 to 1), roughness (a length as small as a tube's wall is rough), number, or choice
    quantity: str
    # None: it has none, so it's blank until it's set, and a run needs it set, unless it's optional.
    default: float | str | None
    minimum: float | None = None
    maximum: float | None = None
    tunable: bool = False  # a knob to fit the model to what was measured
    choices: tuple[str, ...] = ()
    choice_labels: tuple[str, ...] = ()  # how each choice reads, if not as it is
    only_when: Conditions = ()
    help: str = ""
    optional: bool = False  # it can be left blank (its default None), which its help or its part's says the meaning of
    # A FullFlow network's alone, which a P&ID has no field for (as_json leaves it out, and a run has its default).
    network_only: bool = False


@dataclass(frozen=True)
class Link:
    key: str
    label: str
    quantity: str  # what the channel measures: pressure, temperature, mass_flow, pressure_drop, or command
    # boundary: the model follows it; start: its value at the run's start starts the model, which it's then compared
    # with; sensor: compared with the model; command: opens and closes a valve
    role: str
    help: str = ""
    only_when: Conditions = ()
    start_when: Conditions | None = None  # a boundary that's a start instead, then: an ullage tank's pressure
    # A FullFlow network's alone: measured in its own right, where a Piper P&ID has no instrument that reads it (a
    # junction's temperature, an edge's ΔP), so a P&ID's model leaves it out.
    network_only: bool = False


@dataclass(frozen=True)
class Output:
    key: str
    label: str
    quantity: str


@dataclass(frozen=True)
class Part:
    type: str
    label: str
    kind: str  # node (a point with a pressure) or edge (a flow path from one node to another)
    # liquid, gas, or any: what flows through it, or what it holds (an edge of any: what's at its ends, spec.py)
    phase: str
    help: str
    settings: tuple[Setting, ...] = ()
    links: tuple[Link, ...] = ()
    outputs: tuple[Output, ...] = ()
    # What else a FullFlow network's run reports of it (DETAILS): worked out from what's solved, for its channels.
    details: tuple[Output, ...] = ()


def in_words(label: str) -> str:
    """A label as it reads in a sentence: lowercase, but for symbols and names like CdA, hA, K, and n."""
    return " ".join(
        word if len(word) == 1 or any(letter.isupper() for letter in word[1:]) else word.lower()
        for word in label.split(" ")
    )


def applies(conditions: Conditions | None, settings: dict[str, Any]) -> bool:
    """Whether every condition holds for a part set up as settings (no conditions: yes)."""
    return conditions is not None and all(settings.get(key) == value for key, value in conditions)


# What a FullFlow network's lines have in place of a friction factor, which it's worked out from as they run.
_ROUGHNESS = Setting(
    "roughness",
    "Absolute roughness",
    "roughness",
    None,
    0.0,
    0.01,
    tunable=True,
    help="Of its inside: its friction factor is worked out from this and its Reynolds number as it runs, by "
    "Colebrook's equation. Drawn tubing about 1.5 µm (59 µin), commercial steel pipe about 45 µm (1770 µin); 0 is smooth",
    optional=True,
    network_only=True,
)
# How a FullFlow network's CdA is shown and typed: it's kept as its CdA whichever way, which a run reads.
_BY_CD: Conditions = (("size_by", "cd"),)
_SIZE_BY = Setting(
    "size_by",
    "Size given as",
    "choice",
    "cda",
    choices=("cda", "cv", "cd"),
    choice_labels=("CdA", "Cv", "Cd"),
    help="How its size is shown and typed: it's kept as its CdA either way",
    network_only=True,
)
_SIZED = (
    _SIZE_BY,
    Setting("cd", "Cd", "ratio", None, 0.0, 2.0, only_when=_BY_CD, optional=True, network_only=True),
    Setting(
        "bore", "Orifice diameter", "diameter", None, 1e-6, 10.0, only_when=_BY_CD, optional=True, network_only=True
    ),
)

_ULLAGE: Conditions = (("mode", "ullage"),)
_APART: Conditions = (*_ULLAGE, ("mixing", "apart"))  # its liquid and its own gas over it, not in equilibrium
_CUSTOM: Conditions = (("fluid", "Custom"),)
_WALL: Conditions = (("wall", "vessel"),)


def _wall(only_when: Conditions, mass: float, mass_help: str) -> tuple[Setting, ...]:
    """The wall around a gas, which trades heat with it: an ullage's tank, or a vessel like a COPV."""
    return (
        Setting("wall_mass", "Wall mass", "mass", mass, 0.001, 1e5, only_when=only_when, help=mass_help),
        Setting(
            "wall_specific_heat",
            "Wall specific heat",
            "specific_heat",
            900.0,
            1.0,
            1e5,
            only_when=only_when,
            help="Aluminum 900, steel 500, carbon fiber about 800 J/kg·K",
        ),
        Setting(
            "wall_temperature",
            "Wall temperature at the start",
            "temperature",
            293.15,
            1.0,
            2000.0,
            only_when=only_when,
        ),
        Setting(
            "heat_transfer",
            "Wall hA",
            "conductance",
            20.0,
            0.0,
            1e6,
            tunable=True,
            only_when=only_when,
            help="Heat transfer coefficient times the wall's area the gas touches: the more, the nearer the gas stays "
            "to the wall's temperature; 0, none moves",
        ),
    )


def _wall_link(only_when: Conditions) -> Link:
    return Link(
        "wall_temperature",
        "Wall temperature",
        "temperature",
        "start",
        "Its value at the start is the wall's, and it's compared with the model",
        only_when=only_when,
    )


def _gas_model(only_when: Conditions = ()) -> Setting:
    """A gas's properties, where it's held: real (ThermoProp's, at its pressure and temperature) or ideal."""
    return Setting(
        "gas_model",
        "Gas properties",
        "choice",
        "real",
        choices=("real", "ideal"),
        choice_labels=("Real (ThermoProp)", "Ideal"),
        only_when=only_when,
        help="Real: ThermoProp's, at the gas's pressure and temperature, as FullFlow models have them. Ideal: pV = mRT, "
        "which overstates a gas's mass at bottle pressures",
    )


_COMMAND = (
    Setting("opening_time", "Opening time", "time", 0.05, 0.001, 60.0, tunable=True, help="Fully closed to fully open"),
    Setting("closed_value", "Command when closed", "number", 0.0, help="The command channel's value when closed"),
    Setting("open_value", "Command when open", "number", 1.0, help="The command channel's value when fully open"),
    Setting("position", "Position without a command", "ratio", 1.0, 0.0, 1.0, help="0 closed, 1 open"),
)
_CHECK = Setting(
    "check",
    "Check valve",
    "choice",
    "yes",
    choices=("yes", "no"),
    choice_labels=("Yes: no flow back", "No: flows either way"),
)
_FLOW = Link("flow", "Flow meter", "mass_flow", "sensor")
_DROP = Link(
    "pressure_drop",
    "ΔP",
    "pressure_drop",
    "sensor",
    "Its inlet's pressure less its outlet's: a ΔP transducer's, or two pressure transducers' difference",
    network_only=True,
)
_MASS_FLOW = Output("mass_flow", "Flow", "mass_flow")

PARTS: tuple[Part, ...] = (
    Part(
        "tank",
        "Tank",
        "node",
        "liquid",
        "A propellant tank. At a fixed pressure (a regulated tank, or one whose pressure you measured), or with a gas "
        "ullage whose pressure falls as the liquid drains, rises with pressurant from a gas valve or regulator, and "
        "falls through a vent.",
        settings=(
            Setting("fluid", "Liquid", "choice", "Water", choices=LIQUIDS, choice_labels=LIQUID_LABELS),
            Setting("density", "Density", "density", 1000.0, 1.0, 30000.0, only_when=_CUSTOM),
            Setting(
                "viscosity",
                "Viscosity",
                "viscosity",
                None,
                1e-7,
                1e4,
                only_when=_CUSTOM,
                help="What a FullFlow network's lines work out their friction with",
                optional=True,
                network_only=True,
            ),
            Setting(
                "vapor_pressure",
                "Vapor pressure",
                "pressure_abs",
                5000.0,
                0.0,
                1e8,
                only_when=_CUSTOM,
                help="Where a cavitating venturi chokes",
            ),
            Setting(
                "temperature",
                "Liquid temperature",
                "temperature",
                293.15,
                1.0,
                2000.0,
                help="Sets its density and vapor pressure",
            ),
            Setting(
                "mode",
                "Pressurized by",
                "choice",
                "fixed",
                choices=("fixed", "ullage"),
                choice_labels=("A fixed pressure", "A gas ullage"),
            ),
            Setting("pressure", "Pressure", "pressure", 300 * PSI, 0.0, 1e9, help="Ullage: at the start"),
            Setting("volume", "Tank volume", "volume", 0.02, 1e-6, 1000.0, only_when=_ULLAGE),
            Setting("liquid_volume", "Liquid at the start", "volume", 0.015, 0.0, 1000.0, only_when=_ULLAGE),
            Setting("gas", "Ullage gas", "choice", "Nitrogen", choices=GASES, only_when=_ULLAGE),
            _gas_model(_ULLAGE),
            Setting(
                "gas_temperature",
                "Ullage temperature at the start",
                "temperature",
                293.15,
                1.0,
                2000.0,
                only_when=_ULLAGE,
            ),
            Setting(
                "mixing",
                "Liquid and gas",
                "choice",
                "mixed",
                choices=("mixed", "apart"),
                choice_labels=("Mixed", "Not mixed"),
                only_when=_ULLAGE,
                help="Not mixed: the liquid at the bottom and its own gas over it each have a temperature, and trade heat "
                "and mass only where they meet",
                network_only=True,
            ),
            Setting(
                "surface_area",
                "Liquid's surface area",
                "area",
                None,
                1e-8,
                1000.0,
                only_when=_APART,
                help="Where the liquid meets the gas: the tank's cross-section, if it stands upright",
                optional=True,
                network_only=True,
            ),
            Setting(
                "surface_coefficient",
                "Surface heat transfer coefficient",
                "heat_transfer",
                None,
                0.0,
                1e7,
                tunable=True,
                only_when=_APART,
                help="From the gas to the surface, and from the surface to the liquid: what boils or condenses there is "
                "what the two don't balance. 0: no heat or mass crosses it",
                optional=True,
                network_only=True,
            ),
            *_wall(_ULLAGE, 5.0, "Of the tank wall around the ullage"),
            Setting(
                "collapse_factor",
                "Collapse factor",
                "ratio",
                1.0,
                1.0,
                10.0,
                tunable=True,
                only_when=_ULLAGE,
                help="Pressurant that flows in, per what stays as gas: 1 when none cools or condenses away",
            ),
        ),
        links=(
            Link(
                "pressure",
                "Pressure",
                "pressure",
                "boundary",
                "Fixed: the tank's pressure follows it. Ullage: its value at the start is the ullage's, and it's "
                "compared with the model.",
                start_when=_ULLAGE,
            ),
            Link(
                "temperature",
                "Liquid temperature",
                "temperature",
                "boundary",
                "The liquid's density and vapor pressure follow it",
                start_when=_APART,
            ),
            Link(
                "gas_temperature",
                "Ullage temperature",
                "temperature",
                "start",
                "Its value at the start is the ullage gas's, and it's compared with the model",
                only_when=_ULLAGE,
            ),
            _wall_link(_ULLAGE),
        ),
        outputs=(
            Output("pressure", "Pressure", "pressure"),
            Output("liquid_volume", "Liquid", "volume"),
            Output("gas_temperature", "Ullage temperature", "temperature"),
            Output("wall_temperature", "Wall temperature", "temperature"),
        ),
    ),
    Part(
        "source",
        "Gas supply",
        "node",
        "gas",
        "Pressurant from a bottle or a facility line, at a fixed pressure or one you measured.",
        settings=(
            Setting("gas", "Gas", "choice", "Nitrogen", choices=GASES),
            _gas_model(),
            Setting("pressure", "Pressure", "pressure", 2000 * PSI, 0.0, 1e9),
            Setting("temperature", "Temperature", "temperature", 293.15, 1.0, 2000.0),
        ),
        links=(
            Link("pressure", "Pressure", "pressure", "boundary", "The supply's pressure follows it"),
            Link("temperature", "Temperature", "temperature", "boundary", "The gas's temperature follows it"),
        ),
        outputs=(Output("pressure", "Pressure", "pressure"),),
    ),
    Part(
        "junction",
        "Junction",
        "node",
        "liquid",
        "A point in the liquid lines between parts: a tee, a manifold, where a pressure transducer sits. Its pressure "
        "is whatever makes what flows in flow out.",
        settings=(
            Setting(
                "volume",
                "Volume",
                "volume",
                1e-4,
                1e-8,
                1000.0,
                help="Of the liquid it holds, whose heat the run keeps",
                network_only=True,
            ),
            Setting(
                "temperature",
                "Temperature at the start",
                "temperature",
                293.15,
                1.0,
                2000.0,
                help="Then what flows in mixes with what it holds",
                network_only=True,
            ),
        ),
        links=(
            Link("pressure", "Pressure transducer", "pressure", "sensor"),
            Link(
                "temperature",
                "Temperature sensor",
                "temperature",
                "sensor",
                "Compared with its liquid's temperature",
                network_only=True,
            ),
        ),
        outputs=(Output("pressure", "Pressure", "pressure"),),
    ),
    Part(
        "gas_junction",
        "Gas junction",
        "node",
        "gas",
        "A point in the gas lines: between a regulator and a valve, a press manifold, where a pressure transducer "
        "sits. It holds the gas in the tubing around it, or in a vessel (a COPV, a bottle) whose wall warms it as it "
        "blows down.",
        settings=(
            Setting(
                "wall",
                "Holds its gas in",
                "choice",
                "tubing",
                choices=("tubing", "vessel"),
                choice_labels=("Tubing: no heat moves", "A vessel, with a wall that trades heat"),
                help="A vessel's wall (a COPV's, a bottle's) keeps its gas warmer than it would be as it blows down",
            ),
            Setting(
                "volume",
                "Volume",
                "volume",
                0.0002,
                1e-8,
                10.0,
                help="The tubing's (1 m of 1/2 in tube: 0.1 L), or the vessel's",
            ),
            Setting("pressure", "Pressure at the start", "pressure", ATMOSPHERE, 0.0, 1e9),
            Setting("temperature", "Temperature at the start", "temperature", 293.15, 1.0, 2000.0),
            *_wall(_WALL, 10.0, "Of the vessel: its liner and overwrap"),
        ),
        links=(
            Link(
                "pressure",
                "Pressure transducer",
                "pressure",
                "start",
                "Its value at the start is the junction's, and it's compared with the model",
            ),
            Link(
                "temperature",
                "Temperature",
                "temperature",
                "start",
                "Its value at the start is the gas's, and it's compared with the model",
            ),
            _wall_link(_WALL),
        ),
        outputs=(
            Output("pressure", "Pressure", "pressure"),
            Output("temperature", "Temperature", "temperature"),
            Output("wall_temperature", "Wall temperature", "temperature"),
        ),
    ),
    Part(
        "outlet",
        "Outlet",
        "node",
        "any",
        "Where the flow goes: the atmosphere, a chamber, a catch tank, a vent stack. At a fixed pressure or one you "
        "measured; an engine's chamber, with its injector's stiffness, reached at its injector manifold's.",
        settings=(
            Setting("pressure", "Pressure", "pressure", ATMOSPHERE, 0.0, 1e9),
            Setting(
                "stiffness",
                "Injector stiffness",
                "ratio",
                0.0,
                0.0,
                10.0,
                help="An engine's: the drop across its injector over its chamber's pressure (absolute). Flow reaches "
                "it at its pressure times one plus this, its injector manifold's. 0: none (a vent)",
            ),
            Setting(
                "temperature",
                "Temperature",
                "temperature",
                293.15,
                1.0,
                2000.0,
                help="Of what flows back in from it, when its pressure is above what's upstream",
                network_only=True,
            ),
        ),
        links=(
            Link("pressure", "Pressure", "pressure", "boundary", "The outlet's pressure follows it (chamber pressure)"),
            Link(
                "manifold",
                "Injector manifold pressure",
                "pressure",
                "sensor",
                "Compared with where flow reaches it: its pressure, times one plus its injector stiffness",
            ),
            Link(
                "temperature",
                "Temperature",
                "temperature",
                "boundary",
                "What flows back in from it comes at this temperature",
                network_only=True,
            ),
        ),
        outputs=(
            Output("pressure", "Pressure", "pressure"),
            Output("manifold", "Injector manifold pressure", "pressure"),
        ),
    ),
    Part(
        "line",
        "Line",
        "edge",
        "liquid",
        "Tubing: friction along it, fittings' losses, and the liquid's inertia.",
        settings=(
            Setting("length", "Length", "length", 1.0, 0.001, 1000.0),
            Setting("diameter", "Inner diameter", "diameter", 0.0127, 0.0001, 2.0),
            Setting("friction_factor", "Friction factor f", "ratio", 0.02, 0.0, 1.0, tunable=True, help="Darcy"),
            _ROUGHNESS,
            Setting(
                "loss_coefficient",
                "Fittings' K",
                "ratio",
                0.0,
                0.0,
                10000.0,
                tunable=True,
                help="Bends, tees, and fittings, added up",
            ),
        ),
        links=(_FLOW, _DROP),
        outputs=(_MASS_FLOW,),
    ),
    Part(
        "valve",
        "Valve",
        "edge",
        "liquid",
        "A valve that opens and closes as a command channel says (or stays at one position), over its opening time.",
        settings=(Setting("cda", "CdA when open", "area", 5e-5, 0.0, 1.0, tunable=True), *_SIZED, *_COMMAND),
        links=(Link("command", "Command", "command", "command"), _FLOW, _DROP),
        outputs=(_MASS_FLOW, Output("position", "Position", "ratio")),
    ),
    Part(
        "orifice",
        "Orifice",
        "edge",
        "liquid",
        "A fixed restriction: an injector, a metering orifice.",
        settings=(Setting("cda", "CdA", "area", 3e-5, 0.0, 1.0, tunable=True), *_SIZED),
        links=(_FLOW, _DROP),
        outputs=(_MASS_FLOW,),
    ),
    Part(
        "venturi",
        "Cavitating venturi",
        "edge",
        "liquid",
        "A venturi whose throat cavitates once the pressure after it falls far enough: then its flow is set by the "
        "pressure before it and the liquid's vapor pressure alone.",
        settings=(
            Setting("cda", "Throat CdA", "area", 2e-5, 0.0, 1.0, tunable=True, help="Cavitating: Cd times throat area"),
            *_SIZED,
            Setting(
                "recovery",
                "Pressure recovery",
                "ratio",
                0.85,
                0.05,
                0.99,
                tunable=True,
                help="It cavitates while the pressure after it is below the vapor pressure plus this share of the rest "
                "of the pressure before it: 0.8 to 0.9 for most venturis",
            ),
        ),
        links=(_FLOW, _DROP),
        outputs=(_MASS_FLOW, Output("cavitating", "Cavitating", "ratio")),
    ),
    Part(
        "gas_valve",
        "Gas valve",
        "edge",
        "gas",
        "A valve in the gas lines, choked or not: a press valve into a tank, a vent out of one. It opens and closes as "
        "a command channel says (or stays at one position), over its opening time.",
        settings=(Setting("cda", "CdA when open", "area", 1e-5, 0.0, 1.0, tunable=True), *_SIZED, _CHECK, *_COMMAND),
        links=(Link("command", "Command", "command", "command"), _FLOW, _DROP),
        outputs=(_MASS_FLOW, Output("position", "Position", "ratio")),
    ),
    Part(
        "gas_orifice",
        "Gas orifice",
        "edge",
        "gas",
        "A fixed restriction in the gas lines, choked or not: a metering orifice, a bleed.",
        settings=(Setting("cda", "CdA", "area", 1e-5, 0.0, 1.0, tunable=True), *_SIZED),
        links=(_FLOW, _DROP),
        outputs=(_MASS_FLOW,),
    ),
    Part(
        "regulator",
        "Regulator",
        "edge",
        "gas",
        "A pressure regulator: it opens as the pressure where it flows to falls below its set pressure, fully open "
        "at its droop below it, and closes above it.",
        settings=(
            Setting(
                "setpoint",
                "Set pressure",
                "pressure",
                300 * PSI + ATMOSPHERE,
                0.0,
                1e9,
                tunable=True,
                help="Where it closes (lock-up)",
            ),
            Setting(
                "droop",
                "Droop",
                "pressure_drop",
                20 * PSI,
                1.0,
                1e8,
                tunable=True,
                help="How far below its set pressure it's fully open",
            ),
            Setting("cda", "CdA fully open", "area", 1e-5, 0.0, 1.0, tunable=True),
            *_SIZED,
            replace(_CHECK, network_only=True),
        ),
        links=(_FLOW, _DROP),
        outputs=(_MASS_FLOW, Output("position", "Opening", "ratio")),
    ),
    Part(
        "relief_valve",
        "Relief valve",
        "edge",
        "any",
        "A relief valve, in gas or liquid lines: shut until its cracking pressure, then opening in proportion to the "
        "pressure, and fully open at its set pressure. It closes the way it opened, or at its reseat pressure; or, set "
        "to stay open, it pops fully open when it cracks and stays open.",
        settings=(
            Setting("cda", "CdA fully open", "area", None, 1e-12, 1.0, tunable=True),
            *(replace(one, network_only=False) for one in _SIZED),
            Setting(
                "set_pressure",
                "Set pressure",
                "pressure_drop",
                None,
                1.0,
                1e9,
                tunable=True,
                help="Where it's fully open: a gauge pressure, as its nameplate has it",
            ),
            Setting(
                "cracking_pressure",
                "Cracking pressure",
                "pressure_drop",
                None,
                1.0,
                1e9,
                optional=True,
                help="Where it starts to open. Give this or its cracking margin: clear one to type the other",
            ),
            Setting(
                "cracking_margin",
                "Cracking margin",
                "percent",
                None,
                0.001,
                0.99,
                optional=True,
                help="How far below its set pressure it cracks, as a share of the set pressure. Give this or its "
                "cracking pressure: clear one to type the other",
            ),
            Setting(
                "stay_open",
                "Stay open after pop",
                "choice",
                "no",
                choices=("no", "yes"),
                choice_labels=("Off", "On"),
                help="On: it pops fully open when it cracks, and stays open for the rest of the run",
            ),
            Setting(
                "reseat_pressure",
                "Reseat pressure",
                "pressure_drop",
                None,
                1.0,
                1e9,
                optional=True,
                only_when=(("stay_open", "no"),),
                help="Where it's shut again as the pressure falls. Blank: its cracking pressure",
            ),
        ),
        links=(_FLOW, _DROP),
        outputs=(_MASS_FLOW, Output("position", "Opening", "ratio")),
    ),
    # FullFlow's other edges (M4): a network's. Piper's pumps become pumps in a network made of a P&ID.
    Part(
        "pump",
        "Pump",
        "edge",
        "liquid",
        "A pump at a set speed: its head falls with its flow, from its shutoff head through its rated point, and "
        "scales with the square of its speed (the affinity laws). FullFlow's ConstantDensityPump.",
        settings=(
            Setting("speed", "Speed (rpm)", "number", 30000.0, 0.0, 1e6, help="What it turns at through the run"),
            Setting("rated_speed", "Rated speed (rpm)", "number", 30000.0, 1.0, 1e6, help="Where its curve was taken"),
            Setting(
                "shutoff_head",
                "Shutoff head",
                "length",
                800.0,
                0.0,
                1e5,
                tunable=True,
                help="Its head with no flow, at its rated speed",
            ),
            Setting("rated_head", "Rated head", "length", 600.0, 0.0, 1e5, tunable=True, help="At its rated flow"),
            Setting("rated_flow", "Rated flow", "volume_flow", 0.01, 1e-7, 100.0, help="By volume, at its rated speed"),
            Setting("efficiency", "Efficiency", "ratio", 0.6, 0.01, 1.0, help="Its hydraulic power over its shaft's"),
        ),
        links=(_FLOW, _DROP),
        outputs=(_MASS_FLOW, Output("head", "Head", "length")),
    ),
    Part(
        "gas_line",
        "Gas line",
        "edge",
        "gas",
        "Tubing in the gas lines: friction along it, and the gas's inertia. FullFlow's FlowTube.",
        settings=(
            Setting("length", "Length", "length", 1.0, 0.001, 1000.0),
            Setting("diameter", "Inner diameter", "diameter", 0.00635, 0.0001, 2.0),
            Setting("friction_factor", "Friction factor f", "ratio", 0.02, 0.0, 1.0, tunable=True, help="Darcy"),
            _ROUGHNESS,
            Setting(
                "loss_coefficient",
                "Fittings' K",
                "ratio",
                0.0,
                0.0,
                10000.0,
                tunable=True,
                help="Bends, tees, and fittings, added up",
            ),
        ),
        links=(_FLOW, _DROP),
        outputs=(_MASS_FLOW,),
    ),
    Part(
        "turbine",
        "Gas turbine",
        "edge",
        "gas",
        "A turbine at a set speed, driven by the gas through it: its flow is its flow parameter's (it runs choked), "
        "and its shaft takes its efficiency's share of the gas's ideal expansion, which cools what leaves it. "
        "FullFlow's GasTurbine.",
        settings=(
            Setting("speed", "Speed (rpm)", "number", 30000.0, 1.0, 1e6, help="What it turns at through the run"),
            Setting(
                "flow_parameter",
                "Flow parameter",
                "area",
                1e-5,
                1e-9,
                1.0,
                tunable=True,
                help="ṁ √(R T₀) / P₀ (m²): its flow for the pressure and temperature before it",
            ),
            Setting("efficiency", "Efficiency", "ratio", 0.5, 0.01, 1.0, tunable=True, help="Its shaft's share"),
        ),
        links=(_FLOW, _DROP),
        outputs=(_MASS_FLOW, Output("power", "Shaft power", "power")),
    ),
    Part(
        "nozzle",
        "Nozzle",
        "edge",
        "gas",
        "A converging-diverging nozzle, choked or not, into the pressure past it: its thrust and specific impulse "
        "come with its run. FullFlow's IsentropicNozzle (an ideal gas, expanding isentropically).",
        settings=(
            Setting("throat_area", "Throat area", "area", 1e-4, 1e-9, 10.0, tunable=True),
            Setting(
                "expansion_ratio",
                "Expansion ratio",
                "number",
                4.0,
                1.0,
                1000.0,
                help="Its exit's area over its throat's",
            ),
        ),
        links=(_FLOW, _DROP),
        outputs=(
            _MASS_FLOW,
            Output("exit_mach", "Exit Mach number", "number"),
            Output("exit_pressure", "Exit pressure", "pressure"),
            Output("exit_velocity", "Exit velocity", "velocity"),
        ),
    ),
)

# What else a FullFlow network's run reports of each part, besides its outputs: worked out from what FullFlow solves
# (script.py, for a job from FullFlow). Its nodes hold one phase each, unless Two-phase flow is on, so a liquid's margin above its vapor
# pressure is how near it is to flashing, and a tank's mass fractions are its liquid's and its ullage gas's.
# Quantities beyond Setting's: enthalpy (J/kg), volume_flow (m³/s), velocity (m/s), power (W), force (N), and percent
# (a share, 0 to 1, shown as %).
_LIQUID_HERE = (
    Output("density", "Density", "density"),
    Output("enthalpy", "Enthalpy", "enthalpy"),
    Output("vapor_pressure", "Vapor pressure", "pressure_abs"),
    Output("margin", "Margin above vapor pressure", "pressure_drop"),
)
_GAS_HERE = (
    Output("density", "Density", "density"),
    Output("enthalpy", "Enthalpy", "enthalpy"),
)
# Where a network's fluids can boil (Two-phase flow), how much of what a node holds is gas.
_VAPOR_HERE = (
    Output("gas_fraction", "Gas mass fraction", "ratio"),
    Output("gas_volume_fraction", "Gas volume fraction", "ratio"),
)
_THROUGH = (
    Output("inlet_pressure", "Inlet pressure", "pressure"),
    Output("outlet_pressure", "Outlet pressure", "pressure"),
    Output("pressure_drop", "Pressure drop", "pressure_drop"),
    Output("volume_flow", "Volume flow", "volume_flow"),
)
_FRICTION = (  # a line's, which its flow and roughness make it
    Output("velocity", "Velocity", "velocity"),
    Output("reynolds", "Reynolds number", "number"),
    Output("friction_factor", "Friction factor f", "ratio"),
)
_CHOKED = Output("choked", "Choked: 1 yes, 0 no", "number")  # where a network's fluids can boil
_LIQUID_THROUGH = (*_THROUGH, Output("effective_cda", "Effective CdA", "area"))
DETAILS: dict[str, tuple[Output, ...]] = {
    "tank": (
        Output("liquid_temperature", "Liquid temperature", "temperature"),
        Output("density", "Liquid density", "density"),
        Output("enthalpy", "Liquid enthalpy", "enthalpy"),
        Output("vapor_pressure", "Vapor pressure", "pressure_abs"),
        Output("margin", "Margin above vapor pressure", "pressure_drop"),
        Output("liquid_mass", "Liquid mass", "mass"),
        Output("gas_mass", "Ullage gas mass", "mass"),
        Output("liquid_fraction", "Liquid mass fraction", "ratio"),
        Output("gas_fraction", "Gas mass fraction", "ratio"),
        Output("gas_volume_fraction", "Gas volume fraction", "ratio"),
        Output("fill", "Fill", "percent"),
        Output("ullage_volume", "Ullage volume", "volume"),
        Output("gas_density", "Ullage density", "density"),
        Output("heat", "Heat into the ullage", "power"),
        Output("boiloff", "Boiling at the surface", "mass_flow"),
    ),
    "source": (Output("temperature", "Temperature", "temperature"), *_GAS_HERE, *_VAPOR_HERE),
    "junction": (Output("temperature", "Temperature", "temperature"), *_LIQUID_HERE, *_VAPOR_HERE),
    "outlet": (Output("temperature", "Temperature", "temperature"), *_GAS_HERE, *_VAPOR_HERE),
    "gas_junction": (
        *_GAS_HERE,
        *_VAPOR_HERE,
        Output("gas_mass", "Gas mass", "mass"),
        Output("heat", "Heat into the gas", "power"),
    ),
    "line": (*_LIQUID_THROUGH, *_FRICTION),
    "valve": (*_LIQUID_THROUGH, _CHOKED),
    "orifice": (*_LIQUID_THROUGH, _CHOKED),
    "venturi": _LIQUID_THROUGH,
    "gas_valve": (*_THROUGH, _CHOKED),
    "gas_orifice": (*_THROUGH, _CHOKED),
    "regulator": (*_THROUGH, _CHOKED),
    "relief_valve": (*_LIQUID_THROUGH, _CHOKED),  # its effective CdA in liquid lines alone
    "pump": (*_LIQUID_THROUGH, Output("power", "Shaft power", "power")),
    "gas_line": (*_THROUGH, *_FRICTION),
    "turbine": _THROUGH,
    "nozzle": (*_THROUGH, Output("thrust", "Thrust", "force"), Output("specific_impulse", "Specific impulse", "time")),
}
PARTS = tuple(replace(part, details=DETAILS.get(part.type, ())) for part in PARTS)

BY_TYPE = {part.type: part for part in PARTS}


# What a FullFlow network's parts are, where they differ from a P&ID's: no wall around a gas (a network draws its own,
# as a solid and a heat edge, so none is ever there unseen), and gas flows back through a valve or a regulator unless
# it's set not to.
# Its lines have a roughness, not a friction factor, and no CdA fills itself in: each is blank until it's typed.
WALL = frozenset({"wall", "wall_mass", "wall_specific_heat", "wall_temperature", "heat_transfer"})
NETWORK_DEFAULTS: dict[str, dict[str, float | str]] = {"gas_valve": {"check": "no"}, "regulator": {"check": "no"}}


ASKED = {"roughness", "surface_area", "surface_coefficient"}  # what a network has no default for, and can't leave blank


def _in_a_network(part: Part) -> Part:
    defaults: dict[str, float | str | None] = {"cda": None, **NETWORK_DEFAULTS.get(part.type, {})}
    settings = [
        replace(one, default=defaults.get(one.key, one.default), optional=one.optional and one.key not in ASKED)
        for one in part.settings
        if one.key not in WALL and one.key != "friction_factor"
    ]
    return replace(
        part,
        settings=tuple(settings),
        links=tuple(one for one in part.links if one.key not in WALL),
        outputs=tuple(one for one in part.outputs if one.key not in WALL),
    )


NETWORK_PARTS = tuple(_in_a_network(part) for part in PARTS)
IN_NETWORK = {part.type: part for part in NETWORK_PARTS}


def network_settings(part_type: str, given: dict[str, Any]) -> dict[str, Any]:
    """A network's part's settings, as the simulation takes them: what's given of those a network's part has, each
    missing one at a network's default, and no wall."""
    settings = {setting.key: given.get(setting.key, setting.default) for setting in IN_NETWORK[part_type].settings}
    walled = {setting.key for setting in BY_TYPE[part_type].settings} & WALL
    return {**settings, **{key: value for key, value in (("wall", "tubing"), ("heat_transfer", 0.0)) if key in walled}}


def tube_friction(reynolds: float, relative_roughness: float) -> float:
    """A round tube's Darcy friction factor, as the script has it (components.py, tube_friction): laminar's 64/Re, then
    Colebrook's, with a straight line between."""
    if reynolds <= LAMINAR_TO:
        return 64.0 / max(reynolds, 1e-9)
    at = max(reynolds, TURBULENT_FROM)
    root = 0.02**-0.5
    for _ in range(50):
        root = -2.0 * math.log10(relative_roughness / 3.7 + 2.51 * root / at)
    turbulent = root**-2
    share = min((reynolds - LAMINAR_TO) / (TURBULENT_FROM - LAMINAR_TO), 1.0)
    return 64.0 / LAMINAR_TO * (1.0 - share) + turbulent * share


def cracking_pressure(settings: dict[str, Any]) -> float:
    """Where a relief valve starts to open: its cracking pressure, or its margin below its set pressure."""
    if settings["cracking_pressure"] is not None:
        return float(settings["cracking_pressure"])
    return float(settings["set_pressure"]) * (1.0 - float(settings["cracking_margin"]))


def settings_of(part_type: str, given: dict[str, Any]) -> dict[str, Any]:
    """A part's settings: what's given, with each missing one at its default."""
    return {setting.key: given.get(setting.key, setting.default) for setting in BY_TYPE[part_type].settings}


def link_role(link: Link, settings: dict[str, Any]) -> str:
    """What a link does for a part set up as settings: an ullage tank's pressure starts the model, where a fixed
    tank's is followed."""
    return "start" if applies(link.start_when, settings) else link.role


def output_of(link: Link) -> str:
    """The output a link's channel is compared with: an edge's flow, or the node's value of the link's name."""
    return "mass_flow" if link.quantity == "mass_flow" else link.key


def compared(link: Link, settings: dict[str, Any]) -> bool:
    """Whether a link's channel is compared with the model (and fitted to)."""
    return applies(link.only_when, settings) and link_role(link, settings) in ("start", "sensor")


def as_json(network: bool = False) -> dict[str, Any]:
    """The catalog as the web app reads it: a P&ID's parts, or a FullFlow network's."""
    parts = (
        NETWORK_PARTS
        if network
        else [replace(part, settings=tuple(one for one in part.settings if not one.network_only)) for part in PARTS]
    )
    return {"parts": [asdict(part) for part in parts], "liquids": list(LIQUIDS), "gases": list(GASES)}
