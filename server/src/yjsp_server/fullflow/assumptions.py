"""What a run takes for granted, for whoever reads its results (History's Assumptions): each setting left at its default,
and what the model of each part of the network leaves out or simplifies. Worked out from the run as it's asked for, so
it says only what bears on this network, and kept with the run.

A change to what simulation/ assumes belongs here too, in the same change: nothing that moves a result goes unsaid.
"""

from collections.abc import Callable
from typing import Any

from ..simulation import catalog
from ..simulation.script import LAMINAR
from ..simulation.spec import Runnable
from . import library
from .runs import LOSSLESS, NetworkRunIn, RunSettingsIn, made_of, segment_of

COMMAND = {"opening_time", "closed_value", "open_value"}  # read only where a valve follows a command
RESTRICTIONS = {"valve", "orifice", "venturi", "gas_valve", "gas_orifice", "regulator", "relief_valve"}


def _named(names: list[str], most: int = 4) -> str:
    """Parts by name, in words: "A, B, and C", or "A, B, C, D, and 3 more"."""
    if len(names) > most + 1:
        names = [*names[:most], f"{len(names) - most} more"]
    if len(names) < 3:
        return " and ".join(names)
    return f"{', '.join(names[:-1])}, and {names[-1]}"


def _defaults(
    body: NetworkRunIn, checked: Runnable, team: dict[str, dict[str, Any]], boils: bool
) -> list[dict[str, Any]]:
    """The settings this run read that nobody set: each part's, by key, with the default it ran at (in SI units)."""
    left = []
    for part in [*body.network.get("nodes", []), *body.network.get("edges", [])]:
        ran = checked.nodes.get(part["id"]) or checked.edges.get(part["id"])
        segment = segment_of(part)
        if ran is None or (segment and segment["index"] > 1):  # a segmentized node's are said once, of its first
            continue
        kind = catalog.IN_NETWORK[ran["type"]]
        given = (made_of(part, team, boils) if kind.kind == "node" else part).get("settings", {})
        followed = {key for key, channel in ran["links"].items() if channel}
        for setting in kind.settings:
            if setting.key in given or setting.key == "gas_model" or setting.key in followed:
                continue
            if not catalog.applies(setting.only_when, ran["settings"]):
                continue
            if ran["settings"][setting.key] is None or setting.key == "size_by":  # blank, or only how it's shown
                continue
            commanded = "command" in followed
            if (setting.key in COMMAND and not commanded) or (setting.key == "position" and commanded):
                continue
            left.append(
                {"part": part["id"], "name": part["name"], "key": setting.key, "value": ran["settings"][setting.key]}
            )
    return left


def _relief(
    valve: dict[str, Any], nodes: dict[str, dict[str, Any]], steady: bool, say: Callable[[str, str], None]
) -> None:
    """A relief valve's: what its pressures are over, what it carries, and how it opens and closes."""
    name, settings = valve["name"], valve["settings"]
    inlet, outlet = nodes[valve["source"]], nodes[valve["target"]]
    say(
        "Relief valves",
        f"{name}'s pressures are its inlet's over its outlet's ({outlet['name']}), as a spring-loaded valve's are: "
        "back pressure there raises the pressure it opens at.",
    )
    tank = next((one for one in (inlet, outlet) if one["type"] == "tank" and one["settings"]["mode"] == "ullage"), None)
    if tank is not None:
        what = "ullage's gas" if valve["phase"] == "gas" else "liquid"
        say("Relief valves", f"{name} carries {tank['name']}'s {what}, and nothing of what else is in it.")
    if steady:
        extra = settings["stay_open"] == "yes" or settings["reseat_pressure"] is not None
        say(
            "Relief valves",
            f"{name} is open in proportion to the pressure between its cracking and set pressures"
            + (": a steady run has no history, so it can't stay open after a pop, or reseat lower." if extra else "."),
        )
    elif settings["stay_open"] == "yes":
        say(
            "Relief valves",
            f"{name} pops fully open at the end of the time step it cracks in, and never shuts, so its set pressure "
            "matters only to a cracking margin. Its CdA stays what it's set to, and flow can come back through it.",
        )
    else:
        reseats = settings["reseat_pressure"]
        closes = (
            "closes the same way, shut at its cracking pressure"
            if reseats is None or reseats >= catalog.cracking_pressure(settings)
            else "as the pressure falls, holds its opening until it meets the line from fully open at its set pressure "
            "to shut at its reseat pressure"
        )
        say(
            "Relief valves",
            f"{name} opens at once, in proportion to the pressure, from its cracking pressure to fully open at its set "
            f"pressure, and {closes}: no lag, chatter, or overpressure.",
        )
    if settings["size_by"] == "cv" and valve["phase"] == "gas":
        say(
            "Relief valves",
            f"{name}'s size was given as a Cv, which is a water flow: its CdA is the one that passes that, and gas "
            "through it is an ideal orifice's of that CdA, which can differ from the maker's gas sizing.",
        )


def _mass_estimated(node: dict[str, Any]) -> bool:
    """Whether a solid's mass (or volume) is still the estimate its Vault file gave (web/src/fullflow/network.ts)."""
    link = node.get("vault")
    if not isinstance(link, dict) or link.get("estimated") is not True or not isinstance(link.get("taken"), dict):
        return False
    settings = node.get("settings", {})
    return any(key in link["taken"] and settings.get(key) == link["taken"][key] for key in ("mass", "volume"))


def _whole(part: dict[str, Any]) -> str:
    """What the node a segment is of, or an edge between two, is called."""
    segment = segment_of(part)
    if segment is None:
        return str(part["name"])
    ending = f"-{segment['kind']}-{segment['index']}"
    return str(part["name"]).removesuffix(ending)


def warnings_of(lossless: list[dict[str, Any]]) -> list[str]:
    """What a run takes for granted that's said as it starts, not only listed with it: the segmentized nodes it runs as
    lossless (runs.py, lossless_of)."""
    if not lossless:
        return []
    names = _named([one["name"] for one in lossless])
    one = len(lossless) == 1
    return [
        f"{names} {'is' if one else 'are'} treated as lossless between {'its' if one else 'their'} segments: they share "
        "one pressure, and the lines' friction factor and the gas's inertia are left out. Even with every opening "
        f"choked, friction there would take less than {LOSSLESS:.1%} of the pressure, too little for the solver to work "
        "with."
    ]


def _segments(body: NetworkRunIn, lossless: list[dict[str, Any]], say: Callable[[str, str], None]) -> None:
    """What nodes cut into segments (Auto Segmentize) take for granted."""
    wholes: dict[str, list[str]] = {}
    for one in body.network.get("nodes", []):
        segment = segment_of(one)
        if segment and segment["index"] == 1:
            wholes.setdefault(str(one.get("domain", "fluid")), []).append(_whole(one))
    if fluid := wholes.get("fluid"):
        say(
            "Segments",
            f"{_named(fluid)}: each segment holds an equal share of the volume, joined by lines whose lengths add up to "
            "its length, as wide as a round tube of its volume and length, all with its friction factor and no "
            "fittings' losses.",
        )
        for text in warnings_of(lossless):
            say("Segments", text)
        say(
            "Segments",
            "Each segment starts at its node's pressure and temperature: over time, what's past it reaches it as the "
            "run goes.",
        )
    if solids := wholes.get("thermal"):
        say(
            "Segments",
            f"{_named(solids)}: each segment has an equal share of the mass and of the heat source, and heat goes from "
            "one to the next through one even section, its volume over its length. No heat leaves its ends.",
        )


def _colder(specific_heats: list[tuple[float, float]] | None) -> bool:
    """Whether a material's specific heat is known below room temperature (at 80 K, it isn't what it is at 293 K)."""
    known = dict(specific_heats or ())
    return abs(known.get(80.0, 0.0) - known.get(293.15, 0.0)) > 0.02 * known.get(293.15, 0.0)


def _heat_edges(body: NetworkRunIn, thermal: dict[str, Any], say: Callable[[str, str], None]) -> None:
    """What the heat edges to a segmentized node take for granted: areas shared alike, and flow correlations' limits."""
    flowing = sorted({one["correlation"] for one in thermal["edges"].values() if "flow" in one})
    if any((found := segment_of(one)) and found["kind"] == "segment" for one in body.network.get("edges", [])):
        say("Segments", "A heat edge to a segmentized node has its total area shared equally between the segments.")
    if flowing:
        say(
            "Convection",
            f"{_named(flowing)}: for fully developed turbulent flow along a round, straight tube. Where the flow is so "
            f"slow that laminar flow would move more heat (Nu {LAMINAR}), laminar flow's is used, so between them, and "
            "at a tube's entrance, it's rough.",
        )
        say(
            "Convection",
            "Each segment's coefficient is from the flow between it and the next (the last's, from the one before it).",
        )


def _compressible(
    say: Callable[[str, str], None],
    names: Callable[[list[dict[str, Any]]], str],
    checked: Runnable,
    settings: RunSettingsIn,
    junctions: list[dict[str, Any]],
    stores: bool,
    thermal: dict[str, Any] | None,
) -> None:
    """What a run whose liquids compress (Properties > Models) takes for granted of the nodes that hold them."""
    say(
        "Liquids",
        f"Liquid compresses in {names(junctions)}, each by its own volume of it. A line's liquid moves as one slug, so "
        "a pressure wave goes from node to node: a long line needs several nodes along it, their volumes adding up to "
        "its own.",
    )
    say(
        "Liquids",
        "No line's wall stretches, and no liquid has gas dissolved or trapped in it. Both would slow a pressure wave "
        "and lower its spike: a little in metal tube, much more in flex hose.",
    )
    say(
        "Liquids",
        "The run stops where a node's liquid falls to its boiling pressure. Vapor in a line isn't modeled, nor the "
        "spike as it collapses, which can be higher than the first.",
    )
    say(
        "Solver",
        "Each time step damps a pressure wave a little (backward Euler), so later swings die out sooner than they "
        "would. A shorter time step damps them less.",
    )
    if settings.start_from == "typed":
        say(
            "Start",
            f"{names(junctions)} {'starts' if len(junctions) == 1 else 'start'} at the pressures typed. Where they "
            "don't match the flow, they send a pressure wave of their own at the start.",
        )
    else:
        say(
            "Start",
            f"{names(junctions)} {'starts' if len(junctions) == 1 else 'start'} from the steady solution, with the "
            "boundary values and valves as they are at the start: the pressures typed are only for a node that's "
            "closed off then."
            + (" Tanks with an ullage and gas nodes hold the values typed for it." if stores else "")
            + (" No heat edge acts until the run starts." if thermal else ""),
        )
    if any(checked.nodes[checked.liquid_of[one["id"]]]["settings"]["fluid"] == "RP1" for one in junctions):
        say(
            "Liquids",
            "RP-1's energy is read from a curve through ThermoProp's own values, within about 0.02 J/kg, as working "
            "it out each time would take far longer.",
        )


def _two_phase(
    say: Callable[[str, str], None],
    names: Callable[[list[dict[str, Any]]], str],
    checked: Runnable,
    settings: RunSettingsIn,
    holds: dict[str, dict[str, Any]],
    thermal: dict[str, Any] | None,
) -> None:
    """What a run whose fluids can boil (Properties > Models, Two-phase flow) takes for granted of them."""
    nodes, steady = checked.nodes, settings.mode == "steady"
    boils = [one for one in nodes.values() if one["id"] in checked.boils_of and one["type"] != "outlet"]
    edges = [one for one in checked.edges.values() if one["id"] in checked.boils_of]
    fluids = _named(sorted(set(checked.boils_of.values())))
    say(
        "Two-phase flow",
        f"{fluids}: liquid, gas, or both at once, from CoolProp's equations of state, wherever its pressure and "
        "temperature put it. Its liquid and gas are always in equilibrium, at one temperature, and move at one speed: no "
        "liquid is superheated, no gas slips past it, and it doesn't settle to the bottom of a line.",
    )
    tanks = [one for one in boils if one["type"] == "tank" and one["settings"]["mode"] == "ullage"]
    if tanks:
        say(
            "Two-phase flow",
            f"{names(tanks)}: the liquid and the gas over it are the same fluid, at one temperature, so the pressure is "
            "always where the liquid boils at that temperature, and starts there, not at the pressure typed. Pressurant "
            "of the same fluid condenses into the liquid as it comes in and warms all of it, which raises the pressure "
            "along the saturation curve. A real tank's warm layer at the top holds its pressure up with less pressurant. "
            "Liquid lines draw liquid and gas lines draw gas, while there is any.",
        )
    restrictions = [one for one in edges if one["type"] in RESTRICTIONS and one["type"] != "venturi"]
    if restrictions:
        say(
            "Two-phase flow",
            f"Flow through {names(restrictions)} is "
            + (
                "Dyer's model: part what the pressure drop would push through if no liquid had time to boil, and part "
                "homogeneous equilibrium, where it boils at once"
                if settings.two_phase_flow == "dyer"
                else "homogeneous equilibrium: whatever boils on the way does it at once, which is the least flow a real "
                "short orifice or injector passes"
            )
            + ". It chokes by itself. Each one's CdA stays the same whatever flows through it.",
        )
    if any(one["type"] == "venturi" for one in edges):
        said = names([one for one in edges if one["type"] == "venturi"])
        say("Two-phase flow", f"{said} chokes as its throat starts to boil, by homogeneous equilibrium.")
    if any(one["type"] in ("line", "gas_line") for one in edges):
        say(
            "Two-phase flow",
            "A boiling line's friction uses the average density of its liquid and gas together, with the friction factor "
            "it's set to, and speeding up as it boils takes pressure too. A line longer than a node's worth of boiling "
            "needs several nodes along it.",
        )
    ideal = [one for one in edges if one["type"] in ("turbine", "nozzle")]
    if ideal:
        say("Two-phase flow", f"{names(ideal)} takes what it's fed for an ideal gas, even if some of it is liquid.")
    if settings.gas_model == "ideal":
        say("Two-phase flow", f"{fluids} is never an ideal gas, though the network's gases are set to be.")
    sided = [
        one
        for one in nodes.values()
        if one["type"] == "tank"
        and one["id"] not in checked.boils_of
        and any(edge["phase"] == "liquid" and one["id"] in (edge["source"], edge["target"]) for edge in edges)
    ]
    if sided:
        say(
            "Two-phase flow",
            f"In {names(sided)}, the liquid is under another gas, and never boils into it, even where the ullage falls "
            "below its boiling pressure. The run says if it does.",
        )
    others = [
        f"{one['name']} ({(holds[one['id']].get('liquid') or holds[one['id']].get('gas'))})"
        for one in nodes.values()
        if one["id"] in checked.boils_of
        and one["id"] in holds
        and (holds[one["id"]].get("liquid") or holds[one["id"]].get("gas")) not in (None, checked.boils_of[one["id"]])
    ]
    if others:
        say(
            "Two-phase flow",
            f"Connected lines carry one fluid, which isn't what the concentration says in {_named(others)}: any that flows "
            "back from there is the lines' own, at its temperature.",
        )
    inside = [one for one in boils if one["type"] == "junction"]
    if inside and not steady:
        say(
            "Start",
            f"{names(inside)} {'starts' if len(inside) == 1 else 'start'} "
            + (
                "from the steady solution, with the boundary values and valves as they are at the start: the pressures "
                "typed are only for a node that's closed off then."
                if settings.start_from == "steady"
                else "at the pressures typed."
            )
            + " Nodes that hold a gas, and tanks, start at the values typed."
            + (" No heat edge acts until the run starts." if thermal and settings.start_from == "steady" else ""),
        )
    if inside and not steady:
        say(
            "Two-phase flow",
            "No line's wall stretches, which would lower a pressure spike a little, and each time step damps a pressure "
            "wave a little.",
        )
        say(
            "Two-phase flow",
            "Each node is one well-mixed volume. As liquid fills the last of a node that held gas, its pressure can jump "
            "for a moment more than a real line's would: more nodes along the line make the jump smaller.",
        )
    if not steady:
        say("Two-phase flow", "The run stops where a node gets as cold as its fluid freezes: dry ice isn't modeled.")
    if "NitrousOxide" in checked.boils_of.values() and thermal and thermal["edges"]:
        say(
            "Two-phase flow",
            "Nitrous oxide's viscosity and conductivity, which CoolProp doesn't have, are ESDU 91022's, along its boiling "
            "line.",
        )
    if thermal and any(one.get("correlation") == "Boiling" for one in thermal["edges"].values()):
        say(
            "Convection",
            "Boiling: Dittus and Boelter's for flow that isn't boiling, Cooper's for nucleate boiling up to Zuber's "
            "critical heat flux, and the larger of Miropolskii's and Bromley's for a film of vapor, from Lienhard's "
            "Leidenfrost temperature up, with a straight line on a log scale between the two. Each is for a pool or a long "
            "tube, so a chilldown's time can be off by 25% or more.",
        )


def assumptions_of(
    body: NetworkRunIn,
    checked: Runnable,
    settings: RunSettingsIn,
    thermal: dict[str, Any] | None,
    team: dict[str, dict[str, Any]],
    lossless: list[dict[str, Any]],
) -> dict[str, Any]:
    """What a run takes for granted: its settings left at their defaults, and the model's own assumptions, each about
    something (about) in words (text)."""
    nodes, edges = checked.nodes, checked.edges
    said: list[dict[str, str]] = []

    def say(about: str, text: str) -> None:
        said.append({"about": about, "text": text})

    def nodes_of(*types: str) -> list[dict[str, Any]]:
        return [one for one in nodes.values() if one["type"] in types]

    def edges_of(*types: str) -> list[dict[str, Any]]:
        return [one for one in edges.values() if one["type"] in types]

    # A segmentized node's segments, and the lines between them, by the node's name, as one.
    called = {
        one["id"]: f"{_whole(one)}'s segments" if segment_of(one) else one["name"]
        for one in [*body.network.get("nodes", []), *body.network.get("edges", [])]
    }

    def names(parts: list[dict[str, Any]]) -> str:
        return _named(list(dict.fromkeys(called.get(one["id"], one["name"]) for one in parts)))

    steady = settings.mode == "steady"
    holds = {
        one["id"]: made_of(one, team, settings.boils).get("holds", {})
        for one in body.network.get("nodes", [])
        if one["id"] in nodes
    }
    ullages = [
        one for one in nodes_of("tank") if one["settings"]["mode"] == "ullage" and one["id"] not in checked.boils_of
    ]

    if nodes:
        say("Nodes", "Each node is well mixed: one pressure and one temperature all through it, with no layers.")
        say(
            "Nodes",
            "A node's pressure is a total pressure: how fast the fluid moves through the node isn't taken off it.",
        )
        say("Nodes", "Elevation isn't modeled: no line or tank has a head of liquid from gravity.")
        say(
            "Nodes",
            "No node has a wall: no heat comes in or goes out but through the solids and heat edges drawn.",
        )

    gas_nodes = [one for one in nodes.values() if one["id"] in checked.gas_of]
    junctions = [one for one in nodes_of("junction") if one["id"] not in checked.boils_of]
    liquid_edges = [one for one in edges.values() if one["phase"] == "liquid" and one["id"] not in checked.boils_of]
    if checked.boils_of:
        _two_phase(say, names, checked, settings, holds, thermal)
    compressible = settings.compressible and not steady and bool(junctions)
    if compressible:
        _compressible(say, names, checked, settings, junctions, bool(ullages or gas_nodes), thermal)
    elif junctions:
        say(
            "Liquids",
            f"Liquid doesn't compress in {names(junctions)}: what flows in flows out at once, so their starting "
            "pressures are worked out from the pressures around them, not read from the nodes."
            + ("" if steady else " A fast valve makes no pressure wave, and its spike can come out far too high."),
        )
        custom = [one for one in junctions if nodes[checked.liquid_of[one["id"]]]["settings"]["fluid"] == "Custom"]
        if len(custom) < len(junctions) and not steady:
            say(
                "Liquids",
                "Their temperatures start at the nodes' own, then follow what flows in, mixed with the volume each "
                "holds. That volume's mass is its liquid's, whether or not it starts full.",
            )
    if liquid_edges:
        say(
            "Liquids",
            ("Outside the nodes of compressed liquid, liquid stays liquid:" if compressible else "Liquid stays liquid:")
            + " where a pressure falls below its vapor pressure, it's read as liquid just above "
            "boiling, with no flashing"
            + (" (a cavitating venturi's throat is the exception)." if edges_of("venturi") else "."),
        )
        tanks = sorted({checked.liquid_of[one["id"]] for one in liquid_edges})
        for tank in tanks:
            fluid = nodes[tank]["settings"]["fluid"]
            others = [
                nodes[one]["name"]
                for one, held in holds.items()
                if one != tank
                and checked.liquid_of.get(one) == tank
                and one not in checked.gas_of
                and fluid != "Custom"
                and (held.get("liquid") or held.get("gas"))
                and held.get("liquid") != fluid
            ]
            if others:
                say(
                    "Liquids",
                    f"Connected liquid lines carry one liquid: {_named(others)} "
                    f"{'runs' if len(others) == 1 else 'run'} as holding {nodes[tank]['name']}'s {fluid}, not what "
                    f"{'its' if len(others) == 1 else 'their'} concentration says, flow back included.",
                )
    custom_tanks = [one for one in nodes_of("tank") if one["settings"]["fluid"] == "Custom"]
    if custom_tanks:
        say(
            "Liquids",
            f"The user-defined liquid in {names(custom_tanks)} has one density at every "
            + (
                "temperature, its own at one atmosphere, and compresses by its bulk modulus alone, and "
                if compressible
                else "pressure and temperature, and "
            )
            + "the lines it's in have no temperature of their own.",
        )
    if ullages:
        say(
            "Tanks",
            f"In {names(ullages)}, the liquid stays at its starting temperature, and it and the gas over it trade no "
            "heat and no mass: nothing evaporates or condenses"
            + (
                "."
                if all(one["settings"]["collapse_factor"] == 1.0 for one in ullages)
                else ", but for the collapse factor's share of the pressurant that flows in."
            ),
        )
        if steady:
            say("Tanks", f"Steady, {names(ullages)} {'holds' if len(ullages) == 1 else 'hold'} the starting pressure.")

    if gas_nodes:
        models = {checked.gas_model_of.get(one["id"], "real") for one in gas_nodes}
        say(
            "Gases",
            "Gases are real: ThermoProp's properties at each node's pressure and temperature."
            if models == {"real"}
            else "Gases are ideal: pV = mRT, which overstates a gas's mass at bottle pressures."
            if models == {"ideal"}
            else "Some gases are real (ThermoProp's properties), and some ideal, as each supply and tank is set.",
        )
        others = [
            f"{one['name']} ({holds[one['id']]['gas']}, run as {checked.gas_of[one['id']]})"
            for one in gas_nodes
            if holds.get(one["id"], {}).get("gas") not in (None, checked.gas_of[one["id"]])
        ]
        if others:
            say(
                "Gases",
                f"Connected gas lines carry one gas, which isn't what the concentration says in {_named(others)}, flow "
                "back included.",
            )
    low = [one for one in nodes_of("gas_junction") + ullages if one["settings"]["pressure"] < 1000.0]
    if low and not steady:
        say("Gases", f"{names(low)} {'starts' if len(low) == 1 else 'start'} at 1,000 Pa, the least a gas starts at.")

    if edges:
        one_way = [one for one in edges_of("gas_valve", "regulator") if one["settings"]["check"] == "yes"]
        forward = edges_of("turbine", "nozzle")
        exceptions = []
        if one_way:
            exceptions.append(f"{names(one_way)}, set as {'a check valve' if len(one_way) == 1 else 'check valves'}")
        if forward:
            exceptions.append(f"{names(forward)}, which FullFlow only runs forward")
        say(
            "Flow direction",
            "Flow goes either way through every edge, whichever way its arrow points, at the temperature and density of "
            "the end it comes from" + (f", except {'; and '.join(exceptions)}." if exceptions else "."),
        )
    if any(one["type"] in RESTRICTIONS for one in edges.values()):
        say(
            "Edges",
            "Within about 500 Pa (0.07 psi) of no pressure drop, a restriction's flow is eased to a straight line, so "
            "the solver can settle it.",
        )
    if edges_of("line", "gas_line"):
        say("Edges", "A line's friction factor stays what it's set to, whatever its Reynolds number.")
    regulators = edges_of("regulator")
    if regulators:
        say(
            "Edges",
            f"{names(regulators)} {'opens and closes' if len(regulators) == 1 else 'open and close'} at once, in "
            "proportion to how far the outlet's pressure is below the set pressure: no lag, and no inlet effect.",
        )
    for one in edges_of("relief_valve"):
        _relief(one, nodes, steady, say)
    commanded = [one for one in edges_of("valve", "gas_valve") if one["links"].get("command")]
    if commanded:
        say("Edges", f"The command of {names(commanded)} is read to the nearest 1% open.")
    if edges_of("pump"):
        say(
            "Edges",
            f"{names(edges_of('pump'))} turns at a set speed, on its curve, with no cavitation or inducer limits.",
        )
    if edges_of("turbine"):
        say(
            "Edges",
            f"{names(edges_of('turbine'))} is always choked: its flow doesn't change with its outlet's pressure.",
        )
    if edges_of("nozzle"):
        say("Edges", f"{names(edges_of('nozzle'))} expands an ideal gas isentropically, with no losses.")
    stiff = [one for one in nodes_of("outlet") if one["settings"]["stiffness"] > 0]
    for one in stiff:
        say(
            "Edges",
            f"Flow into {one['name']} meets {1 + one['settings']['stiffness']:g} times its pressure: its injector "
            f"stiffness, {one['settings']['stiffness']:.0%}, on top of the edges drawn.",
        )
    if thermal and thermal["edges"]:
        _heat_edges(body, thermal, say)
    _segments(body, lossless, say)
    if thermal and any(not one["boundary"] for one in thermal["solids"].values()):
        say(
            "Solids",
            "Each solid is at one temperature all through, and keeps the "
            + ("conductivity" if settings.boils else "specific heat and conductivity")
            + " its material has at its starting temperature."
            + (" Its specific heat follows its temperature." if settings.boils else ""),
        )
        flat = sorted(
            {
                one["material"]
                for one in thermal["solids"].values()
                if settings.boils and not one["boundary"] and not _colder(one.get("specific_heats"))
            }
        )
        if flat:
            say(
                "Solids",
                f"{_named(flat)}: there's no specific heat for it below room temperature, so its room temperature one is "
                "used all the way down. A real metal's falls by half or more by 80 K, so a chilldown comes out slow.",
            )
        used = {one["material"] for one in thermal["solids"].values() if not one["boundary"]}
        for name in sorted(used & library.CORRECTED.keys()):
            say(
                "Solids",
                f"{name}'s specific heat isn't FullFlow's own, which is far too low: it's from "
                f"{library.CORRECTED[name]['said']}.",
            )
    estimated = [one["name"] for one in body.network.get("nodes", []) if _mass_estimated(one)]
    if estimated:
        say(
            "Solids",
            f"{_named(estimated)}: mass or volume estimated by Vault from the 3D shape, as SolidWorks gave none (a "
            "curved part comes out a little light).",
        )
    say(
        "Solver",
        f"{'Steady: nothing is stored, and the run is one operating point' if steady else f'Time steps of {settings.dt:g} s'}"
        f", each solved until its equations are met to within {settings.rtol:g} of their size.",
    )
    return {"defaults": _defaults(body, checked, team, settings.boils), "model": said}
