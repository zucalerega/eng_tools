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
from .runs import FLOWING, LOSSLESS, NetworkRunIn, RunSettingsIn, made_of, segment_of

COMMAND = {"opening_time", "closed_value", "open_value"}  # read only where a valve follows a command
SHOWN = {"size_by", "mixing"}  # said by the model's own assumptions, or only how a size is typed
CORRELATIONS = {"SiederTate": "Sieder-Tate", "DittusBoelter": "Dittus-Boelter"}  # those not called by their own keys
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
            if ran["settings"][setting.key] is None or setting.key in SHOWN:  # blank, or only how it's shown
                continue
            if setting.key == "collapse_factor" and ran["settings"]["mixing"] == "apart":  # not read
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
    say("Relief valves", f"{name}'s pressures are over its outlet's ({outlet['name']}).")
    tank = next((one for one in (inlet, outlet) if one["type"] == "tank" and one["settings"]["mode"] == "ullage"), None)
    if tank is not None:
        say("Relief valves", f"{name} carries only {tank['name']}'s {'gas' if valve['phase'] == 'gas' else 'liquid'}.")
    reseats = settings["reseat_pressure"]
    if steady:
        extra = settings["stay_open"] == "yes" or reseats is not None
        say(
            "Relief valves",
            f"{name} opens in proportion to the pressure from cracking to set"
            + (": steady, it can't stay open or reseat lower." if extra else "."),
        )
    elif settings["stay_open"] == "yes":
        say("Relief valves", f"{name} pops fully open the time step it cracks in, and never shuts.")
    else:
        closes = (
            "closes the same way"
            if reseats is None or reseats >= catalog.cracking_pressure(settings)
            else "holds its opening as the pressure falls, then shuts by its reseat pressure"
        )
        say(
            "Relief valves",
            f"{name} opens at once, in proportion to the pressure from cracking to set, and {closes}: no lag or chatter.",
        )


def _mass_estimated(node: dict[str, Any]) -> bool:
    """Whether a solid's mass (or volume) is still the estimate its Vault file gave (web/src/fullflow/network.ts)."""
    link = node.get("vault")
    if not isinstance(link, dict) or link.get("estimated") is not True or not isinstance(link.get("taken"), dict):
        return False
    settings = node.get("settings", {})
    return any(key in link["taken"] and settings.get(key) == link["taken"][key] for key in ("mass", "volume"))


def _measured_about(part: dict[str, Any]) -> bool:
    """Whether a setting of a part's is still what Caliper measured from the 3D view's flat facets, which is close, not
    exact (web/src/fullflow/network.ts, FromCaliper)."""
    taken = part.get("caliper")
    settings = part.get("settings", {})
    return isinstance(taken, dict) and any(
        isinstance(one, dict) and one.get("about") is True and key in settings and settings[key] == one.get("value")
        for key, one in taken.items()
    )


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
    return [
        f"Due to solver's minimum line loss constraints (pressure loss <{LOSSLESS:.1%} of node pressure), the fluid nodes in "
        f"{_named([one['name'] for one in lossless])} are treated as lossless. Friction factor & inertia are lumped "
        "together between segments."
    ]


def phase_warnings(
    body: NetworkRunIn, checked: Runnable, settings: RunSettingsIn, thermal: dict[str, Any] | None
) -> list[str]:
    """What's sure to boil or condense where the run won't have it, said as it starts, as such a run can come out far
    off, or hardly move: a gas that starts where it would be liquid, and a liquid beside a solid hot enough to boil it."""
    drawn = {one["id"]: one for one in body.network.get("nodes", [])}
    said: dict[str, None] = {}  # each once, in order: a segmentized node's are all the same
    for node in checked.nodes.values():
        held, tank = node["settings"], node["type"] == "tank"
        gas = checked.gas_of.get(node["id"])
        if tank:
            gas = held.get("gas") if held.get("mode") == "ullage" else None
        temperature = held.get("gas_temperature" if tank else "temperature")
        pressure = drawn[node["id"]].get("settings", {}).get("pressure")
        if gas not in catalog.BOILS or node["type"] == "outlet" or node["id"] in checked.boils_of:
            continue
        if not isinstance(pressure, int | float) or temperature is None:
            continue
        boiling = library.boiling_pressure(gas, float(temperature))
        if boiling is not None and pressure > boiling * 1.001:
            said[
                f"{_whole(drawn[node['id']])}'s gas would be liquid as it starts: at {temperature:g} K, {gas} is a gas "
                f"only up to {boiling / catalog.PSI:.3g} psia. Kept a gas here, its pressure can come out far off. Turn "
                "on Two-phase flow (Properties > Models), or start it warmer."
            ] = None
    for edge in thermal["edges"].values() if thermal else ():
        node, solid = checked.nodes.get(edge["b"]), thermal["solids"].get(edge["a"]) if thermal else None
        if node is None or solid is None or node["type"] != "junction":
            continue
        boils = node["id"] in checked.boils_of
        if boils and edge.get("correlation") not in set(FLOWING) - {"Boiling"}:
            continue
        tank = checked.liquid_of.get(node["id"])
        fluid = checked.boils_of.get(node["id"]) or (checked.nodes[tank]["settings"].get("fluid") if tank else None)
        pressure = drawn[node["id"]].get("settings", {}).get("pressure")
        if fluid not in catalog.BOILS or not isinstance(pressure, int | float):
            continue
        warm = library.boiling_temperature(fluid, float(pressure))
        if warm is None or solid["temperature"] <= warm:
            continue
        hot = (
            f"{_whole(drawn[edge['a']])} ({solid['temperature']:g} K) is hot enough to boil the {fluid} in "
            f"{_whole(drawn[node['id']])}, which boils at {warm:.0f} K"
        )
        said[
            f"{hot}: {CORRELATIONS.get(edge['correlation'], edge['correlation'])} is for one phase. Use the "
            "Boiling correlation between them."
            if boils
            else f"{hot}. Kept a liquid here, the run can come out wrong, or hardly move. Turn on Two-phase flow "
            "(Properties > Models), and use the Boiling correlation between them."
        ] = None
    return list(said)


def _sequences(body: NetworkRunIn, checked: Runnable, steady: bool, say: Callable[[str, str], None]) -> None:
    """What moves the valves while a run goes, and a throttle valve's CdA."""
    listed = [one for one in body.network.get("sequences") or [] if isinstance(one, dict)]
    moved = [one.get("target") for one in listed if one.get("target") in checked.edges]
    drawn = [one for one in body.network.get("edges", []) if one["id"] in checked.edges]
    if steady and moved:
        names = [one["name"] for one in drawn if one["id"] in moved]
        stay = "stays at its fixed position" if len(names) == 1 else "stay at their fixed positions"
        say("Sequences", f"Sequences don't act in a steady run: {_named(names)} {stay}.")
    elif any(one.get("kind") != "timer" for one in listed):
        say(
            "Sequences",
            "Sequences read the network once a time step, and what they say holds through the next: a valve acts up to a "
            "time step after a reading crosses its value.",
        )
        links = [one for one in listed if one.get("kind") == "link"]
        does = {one.get("does", "switch") for one in links}
        if does & {"switch", "hold"}:
            say(
                "Sequences",
                "Bang bang control does nothing until its reading first crosses a value, and bounded control nothing "
                "but while its reading is past one: meanwhile what's under it controls its valve, or its fixed position.",
            )
        if does & {"pid", "lqr"}:
            say(
                "Sequences",
                "A controller reads exact values, with no sensor noise or lag, and moves its valve around its fixed "
                "position.",
            )
        for one in links:
            if one.get("does") == "lqr" and isinstance(one.get("measured"), dict):
                at = one["measured"].get("position")
                around = f" around {at:.0%} open" if isinstance(at, int | float) else ""
                say(
                    "Sequences",
                    f"{one.get('name')}: its LQR gains were found{around}, don't count its valve's opening time, and "
                    "aren't found again when the network changes.",
                )
        if "follow" in does:
            say(
                "Sequences",
                "A fixed schedule goes on straight lines between its rows, and stays at its end rows' positions past them.",
            )
    straight = [
        one["name"]
        for one in drawn
        if one.get("type") in ("valve", "gas_valve")
        and isinstance(one.get("throttle"), dict)
        and all(at == share for at, share in one["throttle"].get("curve") or [])
    ]
    if straight:
        its = "its" if len(straight) == 1 else "their"
        say("Sequences", f"{_named(straight)}: CdA in proportion to {its} position (a throttle valve starts that way).")


def _segments(body: NetworkRunIn, lossless: list[dict[str, Any]], say: Callable[[str, str], None]) -> None:
    """What nodes cut into segments (Auto Segmentize) take for granted."""
    wholes: dict[str, list[str]] = {}
    for one in body.network.get("nodes", []):
        segment = segment_of(one)
        if segment and segment["index"] == 1:
            wholes.setdefault(str(one.get("domain", "fluid")), []).append(_whole(one))
    if fluid := wholes.get("fluid"):
        say("Segments", f"{_named(fluid)}: equal volumes along a round tube of its volume and length.")
        for text in warnings_of(lossless):
            say("Segments", text)
    if solids := wholes.get("thermal"):
        say("Segments", f"{_named(solids)}: equal masses, sharing the heat source, with one even section.")


def _colder(specific_heats: list[tuple[float, float]] | None) -> bool:
    """Whether a material's specific heat is known below room temperature (at 80 K, it isn't what it is at 293 K)."""
    known = dict(specific_heats or ())
    return abs(known.get(80.0, 0.0) - known.get(293.15, 0.0)) > 0.02 * known.get(293.15, 0.0)


def _heat_edges(body: NetworkRunIn, thermal: dict[str, Any], say: Callable[[str, str], None]) -> None:
    """What the heat edges to a segmentized node take for granted: areas shared alike, and flow correlations' limits."""
    flowing = [one for one in thermal["edges"].values() if "hydraulic_diameter" in one]
    turbulent = sorted({one["correlation"] for one in flowing if one["correlation"] != "Boiling"})
    if any((found := segment_of(one)) and found["kind"] == "segment" for one in body.network.get("edges", [])):
        say("Segments", "A heat edge's area is shared equally between the segments.")
    if turbulent:
        say(
            "Convection",
            f"{_named(turbulent)}: developed turbulent flow in a round tube, or laminar flow's (Nu {LAMINAR}) where "
            "that's more.",
        )
    if whole := sorted({one["name"] for one in flowing if "flow" not in one}):
        say(
            "Convection",
            f"{_named(whole)}: at the average of what flows into and out of the node, along a tube of the inner diameter "
            "typed.",
        )
    if "DittusBoelter" in turbulent:
        say(
            "Convection",
            "Dittus-Boelter uses FullFlow's heating exponent (Pr^0.4, fluid_is_heated=True).",
        )
    for one in thermal["edges"].values():
        if one.get("correlation") == "HorizontalPlateConvection":
            side = "up" if one.get("faces_up", "yes") != "no" else "down"
            say("Convection", f"{one['name']}: horizontal plate facing {side} (area / perimeter as length).")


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
        "Liquids", f"Liquid compresses in {names(junctions)}. A long line needs several nodes to carry a pressure wave."
    )
    say("Liquids", "No gas is dissolved or trapped in it.")
    say("Liquids", "The run stops where a liquid falls to its boiling pressure.")
    say("Solver", "Each time step damps a pressure wave a little: shorter ones, less.")
    starts = "starts" if len(junctions) == 1 else "start"
    if settings.start_from == "typed":
        say("Start", f"{names(junctions)} {starts} at the pressures typed.")
    else:
        say(
            "Start",
            f"{names(junctions)} {starts} from the steady solution, not the pressures typed."
            + (" Tanks and gas nodes start as typed." if stores else "")
            + (" Heat edges act once the run starts." if thermal else ""),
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
    apart = any(one["type"] == "tank" and one["settings"]["mixing"] == "apart" for one in nodes.values()) and not steady
    say(
        "Two-phase flow",
        f"{fluids}: its liquid and gas are in equilibrium, at one temperature and one speed"
        + (", except in a non-mixed tank." if apart else "."),
    )
    tanks = [one for one in boils if one["type"] == "tank" and one["settings"]["mode"] == "ullage"]
    if tanks:
        say(
            "Two-phase flow",
            f"{names(tanks)}: liquid and gas at one temperature, starting at its boiling pressure, not the one typed. "
            "Pressurant of the same fluid condenses at once.",
        )
    restrictions = [one for one in edges if one["type"] in RESTRICTIONS and one["type"] != "venturi"]
    if restrictions:
        flows = "flows" if len(restrictions) == 1 else "flow"
        how = "by Dyer's model" if settings.two_phase_flow == "dyer" else "by homogeneous equilibrium"
        say("Two-phase flow", f"{names(restrictions)} {flows} {how}, at one CdA for liquid and gas.")
    if any(one["type"] == "venturi" for one in edges):
        said = names([one for one in edges if one["type"] == "venturi"])
        say("Two-phase flow", f"{said} chokes by homogeneous equilibrium.")
    if any(one["type"] in ("line", "gas_line") for one in edges):
        say("Two-phase flow", "A boiling line's friction is its liquid and gas's as one fluid, averaged.")
    ideal = [one for one in edges if one["type"] in ("turbine", "nozzle")]
    if ideal:
        say("Two-phase flow", f"{names(ideal)} takes what it's fed for an ideal gas.")
    if settings.gas_model == "ideal":
        say("Two-phase flow", f"{fluids} is real, though the network's gases are ideal.")
    sided = [
        one
        for one in nodes.values()
        if one["type"] == "tank"
        and one["id"] not in checked.boils_of
        and one["settings"]["mixing"] != "apart"
        and any(edge["phase"] == "liquid" and one["id"] in (edge["source"], edge["target"]) for edge in edges)
    ]
    if sided:
        say("Two-phase flow", f"The liquid in {names(sided)}, under another gas, never boils there.")
    others = [
        f"{one['name']} ({(holds[one['id']].get('liquid') or holds[one['id']].get('gas'))})"
        for one in nodes.values()
        if one["id"] in checked.boils_of
        and one["id"] in holds
        and (holds[one["id"]].get("liquid") or holds[one["id"]].get("gas")) not in (None, checked.boils_of[one["id"]])
    ]
    if others:
        say("Two-phase flow", f"What flows back from {_named(others)} is its lines' own fluid.")
    inside = [one for one in boils if one["type"] == "junction"]
    if inside and not steady:
        starts = "starts" if len(inside) == 1 else "start"
        say(
            "Start",
            f"{names(inside)} {starts} "
            + (
                "from the steady solution, not the pressures typed. Tanks and gas nodes start as typed."
                if settings.start_from == "steady"
                else "at the pressures typed."
            )
            + (" Heat edges act once the run starts." if thermal and settings.start_from == "steady" else ""),
        )
        say("Two-phase flow", "A node's pressure can jump for a moment as the last of its gas goes: more nodes, less.")
    if not steady:
        say("Two-phase flow", "The run stops where a fluid would freeze.")
    if "NitrousOxide" in checked.boils_of.values() and (
        (thermal and thermal["edges"]) or any(one["type"] in ("line", "gas_line") for one in edges)
    ):
        say("Two-phase flow", "Nitrous oxide's viscosity and conductivity are ESDU 91022's, along its boiling line.")
    if thermal and any(one.get("correlation") == "Boiling" for one in thermal["edges"].values()):
        say(
            "Convection",
            "Boiling's correlations are for a pool or a long tube: a chilldown's time can be 25% off, or more.",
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
        apart = [one for one in ullages if one["settings"]["mixing"] == "apart" and not steady]
        but = f" but {names(apart)}" if apart else ""
        say("Nodes", f"Each node{but} is well mixed: one pressure and one temperature.")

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
            f"Liquid doesn't compress in {names(junctions)}: starting pressures there are worked out, not read"
            + ("." if steady else ", and a fast valve makes no pressure wave."),
        )
    if liquid_edges:
        say(
            "Liquids",
            ("Outside those nodes, liquid" if compressible else "Liquid")
            + " never flashes: below its vapor pressure, it's read as liquid just above boiling"
            + (" (but in a venturi's throat)." if edges_of("venturi") else "."),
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
                    f"{_named(others)} {'runs' if len(others) == 1 else 'run'} as holding {nodes[tank]['name']}'s {fluid}: "
                    "connected lines carry one liquid.",
                )
    custom_tanks = [one for one in nodes_of("tank") if one["settings"]["fluid"] == "Custom"]
    if custom_tanks:
        say(
            "Liquids",
            f"The user-defined liquid in {names(custom_tanks)} has one density"
            + (" (but for its bulk modulus)" if compressible else "")
            + ", one viscosity, and no temperature.",
        )
    layered = [one for one in ullages if one["settings"]["mixing"] == "apart" and not steady]
    if layered:
        say(
            "Tanks",
            f"{names(layered)}: liquid and gas each have one temperature, and heat and mass cross only the surface between "
            "them, which stays its size and at boiling, with one coefficient each way. Heat edges reach the gas.",
        )
    others = [one for one in ullages if one not in layered]
    if others:
        say(
            "Tanks",
            f"In {names(others)}, the liquid stays at its temperature, and trades no heat or mass with the gas"
            + (
                "."
                if all(one["settings"]["collapse_factor"] == 1.0 for one in others)
                else ", but for the collapse factor."
            ),
        )
        if steady:
            say("Tanks", f"Steady, {names(others)} {'holds' if len(others) == 1 else 'hold'} the starting pressure.")

    if gas_nodes:
        models = {checked.gas_model_of.get(one["id"], "real") for one in gas_nodes}
        say(
            "Gases",
            "Gases are real (ThermoProp's properties)."
            if models == {"real"}
            else "Gases are ideal, which overstates their mass at bottle pressures."
            if models == {"ideal"}
            else "Some gases are real and some ideal, as each supply and tank is set.",
        )
        others = [
            f"{one['name']} ({holds[one['id']]['gas']}, run as {checked.gas_of[one['id']]})"
            for one in gas_nodes
            if holds.get(one["id"], {}).get("gas") not in (None, checked.gas_of[one["id"]])
        ]
        if others:
            say(
                "Gases",
                f"{_named(others)}: connected gas lines carry one gas.",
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
            exceptions.append(f"{names(forward)}, forward only")
        say(
            "Flow direction",
            "Flow goes either way through every edge"
            + (f", except {'; and '.join(exceptions)}." if exceptions else "."),
        )
    if any(one["type"] in RESTRICTIONS for one in edges.values()):
        say(
            "Edges",
            "Within about 500 Pa (0.07 psi) of no pressure drop, a restriction's flow is linear.",
        )
    if edges_of("line", "gas_line"):
        say(
            "Edges",
            "A line's friction factor is Colebrook's from a Reynolds number of 4,000, laminar flow's up to 2,300, and a "
            "straight line between.",
        )
    by_cv = [one for one in edges.values() if one["settings"].get("size_by") == "cv" and one["phase"] == "gas"]
    if by_cv:
        say("Edges", f"{names(by_cv)}: a Cv is taken as the CdA that passes that much water.")
    regulators = edges_of("regulator")
    if regulators:
        say(
            "Edges",
            f"{names(regulators)} {'opens' if len(regulators) == 1 else 'open'} at once, in proportion to how far the "
            "outlet is below the set pressure: no lag, no inlet effect.",
        )
    for one in edges_of("relief_valve"):
        _relief(one, nodes, steady, say)
    commanded = [one for one in edges_of("valve", "gas_valve") if one["links"].get("command")]
    if commanded:
        say("Edges", f"The command of {names(commanded)} is read to the nearest 1%.")
    _sequences(body, checked, steady, say)
    if edges_of("pump"):
        say(
            "Edges",
            f"{names(edges_of('pump'))} turns at a set speed, on its curve, and never cavitates.",
        )
    if edges_of("turbine"):
        say(
            "Edges",
            f"{names(edges_of('turbine'))} is always choked.",
        )
    if edges_of("nozzle"):
        say("Edges", f"{names(edges_of('nozzle'))} expands an ideal gas with no losses.")
    stiff = [one for one in nodes_of("outlet") if one["settings"]["stiffness"] > 0]
    for one in stiff:
        say(
            "Edges",
            f"Flow into {one['name']} meets {1 + one['settings']['stiffness']:g} times its pressure, by its injector "
            "stiffness.",
        )
    if thermal and thermal["edges"]:
        _heat_edges(body, thermal, say)
    _segments(body, lossless, say)
    if thermal and any(not one["boundary"] for one in thermal["solids"].values()):
        say(
            "Solids",
            "Each solid is at one temperature, with its "
            + ("conductivity" if settings.boils else "specific heat and conductivity")
            + " at its starting temperature.",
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
                f"{_named(flat)}: no specific heat known below room temperature, so its room temperature one is used, and a "
                "chilldown comes out slow.",
            )
        used = {one["material"] for one in thermal["solids"].values() if not one["boundary"]}
        for name in sorted(used & library.CORRECTED.keys()):
            say(
                "Solids",
                f"{name}'s specific heat is from {library.CORRECTED[name]['said']}, as FullFlow's own is far too low.",
            )
    estimated = [one["name"] for one in body.network.get("nodes", []) if _mass_estimated(one)]
    if estimated:
        say(
            "Solids",
            f"{_named(estimated)}: mass or volume estimated by Vault from the 3D shape.",
        )
    parts = [*body.network.get("nodes", []), *body.network.get("edges", [])]
    about = list(dict.fromkeys(_whole(one) for one in parts if _measured_about(one)))
    if about:
        say("Measurements", f"{_named(about)}: a size measured in Caliper from the 3D view's flat facets, not exact.")
    say(
        "Solver",
        f"{'Steady: one operating point' if steady else f'Time steps of {settings.dt:g} s'}, solved to {settings.rtol:g}.",
    )
    return {"defaults": _defaults(body, checked, team, settings.boils), "model": said}
