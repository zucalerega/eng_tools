"""A system model as a client sends it (Piper builds one from a P&ID): nodes and the edges between them, each with its
settings and links to channels. Its parts must fit together (check_shape), and to run it must be one that can be
simulated (runnable), or the server says in words which part is the problem.
"""

from dataclasses import dataclass, field
from typing import Any, Literal

from pydantic import BaseModel, Field

from ..errors import ApiError
from .catalog import BOILS, BY_TYPE, applies, cracking_pressure, in_words, settings_of

_ID = r"^[A-Za-z0-9_-]{1,40}$"
# Where liquid and gas can go: an ullage tank holds both, an outlet takes either.
_LIQUID_ENDS = {"tank", "junction", "outlet"}
_GAS_ENDS = {"source", "gas_junction", "tank", "outlet"}


class BadModel(ApiError):
    status = 422
    code = "bad_model"


class PartIn(BaseModel):
    id: str = Field(pattern=_ID)
    type: str = Field(max_length=40)
    name: str = Field(min_length=1, max_length=80)
    x: float = 0.0
    y: float = 0.0
    settings: dict[str, float | str] = Field(default_factory=dict)
    links: dict[str, str] = Field(default_factory=dict)  # a link's key: the name of the channel in it ("": none)


class EdgeIn(PartIn):
    source: str = Field(pattern=_ID)  # the node it flows from (positive flow)
    target: str = Field(pattern=_ID)  # and the node it flows to


class DisplayIn(BaseModel):
    """How the web app shows the model; a run also reads channels without units in these."""

    units: Literal["us", "si"] = "us"
    gauge: bool = True  # pressures shown (and channels read) above the atmosphere
    ambient: float = Field(default=101325.0, gt=0, lt=2e5)  # Pa: the atmosphere, for gauge pressures


class SystemModelIn(BaseModel):
    version: Literal[1] = 1
    nodes: list[PartIn] = Field(default_factory=list, max_length=200)
    edges: list[EdgeIn] = Field(default_factory=list, max_length=400)
    display: DisplayIn = Field(default_factory=DisplayIn)


def check_shape(model: SystemModelIn) -> None:
    """What any saved model needs: parts of known types with unique ids, and edges between its nodes."""
    seen: set[str] = set()
    for part in [*model.nodes, *model.edges]:
        if part.id in seen:
            raise BadModel(f"Two parts are called {part.id}")
        seen.add(part.id)
        found = BY_TYPE.get(part.type)
        if found is None:
            raise BadModel(f"{part.name} is a {part.type}, which isn't a part a model can have")
        if found.kind != ("edge" if isinstance(part, EdgeIn) else "node"):
            raise BadModel(
                f"{part.name} is a {in_words(found.label)}, which goes {'between' if found.kind == 'edge' else 'at'} nodes"
            )
    nodes = {node.id for node in model.nodes}
    for edge in model.edges:
        if edge.source not in nodes or edge.target not in nodes:
            raise BadModel(f"{edge.name} isn't connected at both ends")
        if edge.source == edge.target:
            raise BadModel(f"{edge.name} starts and ends at the same place")


@dataclass
class Runnable:
    """A checked model: every part's settings (defaults filled in), each liquid part's liquid, and each gas part's
    gas."""

    nodes: dict[str, dict[str, Any]]
    edges: dict[str, dict[str, Any]]
    liquid_of: dict[str, str] = field(default_factory=dict)  # liquid node or edge id: the id of the tank it's from
    gas_of: dict[str, str] = field(default_factory=dict)  # gas node or edge id: the gas in it (Nitrogen)
    gas_model_of: dict[str, str] = field(default_factory=dict)  # and its properties: real or ideal
    # With two-phase flow (a FullFlow network's), each part whose fluid can be liquid, vapor, or both: the fluid. They're
    # in none of the three above, but for a tank's or an outlet's other side.
    boils_of: dict[str, str] = field(default_factory=dict)


def _settings(part: PartIn) -> dict[str, Any]:
    kind = BY_TYPE[part.type]
    unknown = set(part.settings) - {setting.key for setting in kind.settings}
    if unknown:
        raise BadModel(f"{part.name} has no setting {sorted(unknown)[0]}")
    values = settings_of(part.type, part.settings)
    for setting in kind.settings:
        value = values[setting.key]
        if value is None:
            if setting.optional or not applies(setting.only_when, values):
                continue
            raise BadModel(f"Set {part.name}'s {in_words(setting.label)}")
        if setting.quantity == "choice":
            if value not in setting.choices:
                raise BadModel(
                    f"{part.name}'s {in_words(setting.label)} can't be {value}: pick one of {', '.join(setting.choices)}"
                )
            continue
        if isinstance(value, str):
            raise BadModel(f"{part.name}'s {in_words(setting.label)} has to be a number")
        if setting.minimum is not None and value < setting.minimum:
            raise BadModel(f"{part.name}'s {in_words(setting.label)} is below {setting.minimum:g} (in SI units)")
        if setting.maximum is not None and value > setting.maximum:
            raise BadModel(f"{part.name}'s {in_words(setting.label)} is above {setting.maximum:g} (in SI units)")
    unknown_links = set(part.links) - {link.key for link in kind.links}
    if unknown_links:
        raise BadModel(f"{part.name} can't be linked to a {sorted(unknown_links)[0]} channel")
    if part.type == "relief_valve":
        _check_relief(part.name, values)
    return values


def _check_relief(name: str, settings: dict[str, Any]) -> None:
    """A relief valve cracks at one pressure, below where it's fully open, and reseats no higher than it cracks."""
    pressure, margin = settings["cracking_pressure"], settings["cracking_margin"]
    if pressure is None and margin is None:
        raise BadModel(f"Set {name}'s cracking pressure, or its cracking margin")
    if pressure is not None and margin is not None:
        raise BadModel(f"{name} has a cracking pressure and a cracking margin: clear one")
    cracks = cracking_pressure(settings)
    if cracks > settings["set_pressure"] * (1 - 0.001 + 1e-9):
        raise BadModel(f"{name}'s cracking pressure has to be below its set pressure, by 0.1% of it at least")
    reseats = settings["reseat_pressure"]
    if settings["stay_open"] == "no" and reseats is not None and reseats > cracks * (1 + 1e-9):
        raise BadModel(f"{name}'s reseat pressure can't be above its cracking pressure")


def _ullage(node: dict[str, Any]) -> bool:
    return node["type"] == "tank" and node["settings"]["mode"] == "ullage"


def _phase(edge: dict[str, Any], source: dict[str, Any], target: dict[str, Any]) -> str:
    """What an edge carries: its type's phase; or, for one that carries either (a relief valve), what's at its ends. A
    tank under an ullage has both: it gives the edge its gas, unless the other end is a liquid's."""
    phase = BY_TYPE[edge["type"]].phase
    if phase != "any":
        return phase
    ends = (source, target)
    if any(end["type"] == "junction" or (end["type"] == "tank" and not _ullage(end)) for end in ends):
        return "liquid"
    if any(end["type"] in ("source", "gas_junction") or _ullage(end) for end in ends):
        return "gas"
    raise BadModel(
        f"{edge['name']} is between two outlets, so nothing says what it carries: connect its inlet to what it relieves"
    )


def runnable(
    model: SystemModelIn, holding: dict[str, str] | None = None, two_phase: dict[str, str] | None = None
) -> Runnable:
    """Check a model can be simulated: each part set up within its limits; liquid paths between tanks, junctions,
    and outlets, and gas paths between gas supplies, gas junctions, tanks' ullages, and outlets; every liquid path
    reaching a tank (whose liquid it carries), and every gas path a gas supply or an ullage (whose gas it carries).
    holding: the gas each other node says it holds (a FullFlow network's), which a gas path with neither carries.
    two_phase: a FullFlow network's whose fluids may boil: what every node says it holds, by id. Its paths of one of
    BOILS then go anywhere that fluid is, whether an edge is a liquid's or a gas's."""
    check_shape(model)
    if not model.nodes:
        raise BadModel("Draw the system first: tanks, lines, valves, and where they lead")
    nodes = {
        node.id: {"id": node.id, "type": node.type, "name": node.name, "settings": _settings(node), "links": node.links}
        for node in model.nodes
    }
    edges = {
        edge.id: {
            "id": edge.id,
            "type": edge.type,
            "name": edge.name,
            "source": edge.source,
            "target": edge.target,
            "settings": _settings(edge),
            "links": edge.links,
        }
        for edge in model.edges
    }
    for node in nodes.values():
        settings = node["settings"]
        if _ullage(node) and settings["liquid_volume"] >= settings["volume"]:
            raise BadModel(f"{node['name']} has no room for its ullage: its liquid fills it")
    checked = Runnable(nodes, edges)
    if two_phase is not None:
        _boiling(checked, two_phase)
    liquid_edges: dict[str, list[str]] = {node_id: [] for node_id in nodes}
    gas_edges: dict[str, list[str]] = {node_id: [] for node_id in nodes}
    for edge in edges.values():
        source, target = nodes[edge["source"]], nodes[edge["target"]]
        edge["phase"] = _phase(edge, source, target)
        if edge["id"] in checked.boils_of:
            if edge["type"] == "regulator" and target["type"] not in ("gas_junction", "junction", "tank"):
                raise BadModel(f"{edge['name']} holds the pressure where it flows to: connect it to a node inside")
            continue
        if edge["phase"] == "gas":
            for end in (source, target):
                if end["type"] not in _GAS_ENDS:
                    raise BadModel(
                        f"{edge['name']} carries gas, so it can't connect to {end['name']}, a liquid junction: use a "
                        "gas junction"
                    )
                if end["type"] == "tank" and not _ullage(end):
                    raise BadModel(
                        f"{edge['name']} carries gas into or out of {end['name']}'s ullage: set {end['name']}'s "
                        "pressure to gas ullage"
                    )
            if edge["type"] == "regulator" and target["type"] not in ("gas_junction", "tank"):
                raise BadModel(
                    f"{edge['name']} holds the pressure where it flows to: connect it to a gas junction or a tank"
                )
            ends = gas_edges
        else:
            for end in (source, target):
                if end["type"] not in _LIQUID_ENDS:
                    kind = in_words(BY_TYPE[end["type"]].label)
                    raise BadModel(f"{edge['name']} carries liquid, so it can't connect to {end['name']}, a {kind}")
            ends = liquid_edges
        ends[source["id"]].append(edge["id"])
        ends[target["id"]].append(edge["id"])
    _liquids(checked, liquid_edges)
    _gases(checked, gas_edges, holding or {})
    return checked


def _sided(node: dict[str, Any]) -> bool:
    """Whether a tank holds a liquid under another fluid's gas, or under its own, not mixed: two paths' fluids, which its
    ullage keeps apart."""
    settings = node["settings"]
    return _ullage(node) and (settings["fluid"] != settings["gas"] or settings["mixing"] == "apart")


def _boiling(checked: Runnable, holding: dict[str, str]) -> None:
    """The parts whose fluid can be liquid, vapor, or both (checked.boils_of): each connected run of parts of one fluid
    of BOILS, whatever phase its edges are drawn for. What's in a run is what its tanks and supplies hold, or, with
    neither, its nodes inside, or its ends. An outlet ends one: what flows back from it is the run's own fluid. A run of
    more than one fluid, or of another, is left to the rules for one phase, which say what's wrong with it."""
    nodes, edges = checked.nodes, checked.edges
    # Each node's places in a run: its own, but for a tank of two fluids, a side of it for each phase; and an outlet,
    # one for each edge.
    around: dict[tuple[str, str], list[str]] = {}
    places: dict[str, tuple[tuple[str, str], tuple[str, str]]] = {}
    for edge_id, edge in edges.items():
        ends = nodes[edge["source"]], nodes[edge["target"]]
        phase = _phase(edge, *ends)
        places[edge_id] = tuple(
            (end["id"], phase if _sided(end) else edge_id if end["type"] == "outlet" else "") for end in ends
        )
        for place in places[edge_id]:
            around.setdefault(place, []).append(edge_id)
    for node_id, node in nodes.items():
        if node["type"] != "outlet" and not _sided(node):
            around.setdefault((node_id, ""), [])

    def held(place: tuple[str, str]) -> str | None:
        node, side = nodes[place[0]], place[1]
        if node["type"] == "tank":
            return node["settings"]["gas" if side == "gas" else "fluid"]
        return node["settings"]["gas"] if node["type"] == "source" else holding.get(node["id"])

    seen: set[tuple[str, str]] = set()
    for start in around:
        if start in seen:
            continue
        run, through, pending = [], set(), [start]
        while pending:
            here = pending.pop()
            if here in seen:
                continue
            seen.add(here)
            run.append(here)
            for edge_id in around[here]:
                through.add(edge_id)
                pending.extend(places[edge_id])
        kinds = (("tank", "source"), ("junction", "gas_junction"), ("outlet",))
        by_kind = [[one for one in run if nodes[one[0]]["type"] in types] for types in kinds]
        deciding = next(group for group in by_kind if group)
        fluids = {held(one) for one in deciding}
        fluid = next(iter(fluids))
        if len(fluids) > 1 or fluid not in BOILS:
            continue
        for place in by_kind[1]:
            other = held(place)
            if other not in (None, fluid) and nodes[place[0]]["type"] == "gas_junction":
                raise BadModel(
                    f"{nodes[place[0]]['name']} holds {other}, in lines of {fluid}: a node holds one fluid, so fill it "
                    f"with {fluid} at the start (as a gas, if it's warm)"
                )
        for edge_id in through:
            checked.boils_of[edge_id] = fluid
        for place in run:
            if not _sided(nodes[place[0]]):
                checked.boils_of[place[0]] = fluid


def _circuit(checked: Runnable, start: str, ends: dict[str, list[str]]) -> tuple[set[str], list[str]]:
    """The nodes and edges connected to start through ends' edges, and the nodes among them."""
    circuit, found, pending = set(), [], [start]
    while pending:
        here = pending.pop()
        if here in circuit:
            continue
        circuit.add(here)
        found.append(here)
        for edge_id in ends[here]:
            circuit.add(edge_id)
            edge = checked.edges[edge_id]
            pending.extend(end for end in (edge["source"], edge["target"]) if end not in circuit)
    return circuit, found


def _liquids(checked: Runnable, ends: dict[str, list[str]]) -> None:
    """Each connected run of liquid parts carries one tank's liquid."""
    for node_id, node in checked.nodes.items():
        if node_id in checked.boils_of and not ends[node_id]:
            continue
        if node_id in checked.liquid_of or not (node["type"] in ("tank", "junction") or ends[node_id]):
            continue
        circuit, found = _circuit(checked, node_id, ends)
        tanks = [one for one in found if checked.nodes[one]["type"] == "tank"]
        if not tanks:
            raise BadModel(f"{node['name']} isn't connected to a tank, so nothing says what liquid is there")
        liquids = {_liquid(checked.nodes[tank]["settings"]) for tank in tanks}
        if len(liquids) > 1:
            named = " and ".join(
                f"{checked.nodes[tank]['name']} ({_liquid(checked.nodes[tank]['settings'])})" for tank in tanks[:2]
            )
            raise BadModel(f"{named} are connected, but a model carries one liquid in each connected set of lines")
        for part_id in circuit:
            checked.liquid_of[part_id] = tanks[0]


def _gases(checked: Runnable, ends: dict[str, list[str]], holding: dict[str, str]) -> None:
    """Each connected run of gas parts carries one gas: its supplies' and ullages', or, with neither, what the nodes
    in it hold (those inside before those at its ends)."""
    for node_id, node in checked.nodes.items():
        if node_id in checked.boils_of and not ends[node_id]:
            continue
        if node_id in checked.gas_of or not (node["type"] in ("source", "gas_junction") or ends[node_id]):
            continue
        circuit, found = _circuit(checked, node_id, ends)
        holders = [one for one in found if checked.nodes[one]["type"] == "source" or _ullage(checked.nodes[one])]
        if not holders:
            inside = sorted(
                (one for one in found if one in holding), key=lambda one: checked.nodes[one]["type"] == "outlet"
            )
            if inside:
                for part_id in circuit:
                    checked.gas_of[part_id] = holding[inside[0]]
                    checked.gas_model_of[part_id] = "real"
                continue
            raise BadModel(
                f"{node['name']} isn't connected to a gas supply or a tank's ullage, so nothing says what gas is there"
            )
        by_gas: dict[tuple[str, str], str] = {}  # each gas, and its properties: the first part holding it
        for holder in holders:
            settings = checked.nodes[holder]["settings"]
            by_gas.setdefault((settings["gas"], settings["gas_model"]), holder)
        if len(by_gas) > 1:
            named = " and ".join(
                f"{_holder(checked.nodes[holder])} ({gas if model == 'real' else f'ideal {gas}'})"
                for (gas, model), holder in list(by_gas.items())[:2]
            )
            raise BadModel(
                f"{named} are connected, but a model carries one gas in each connected set of gas lines: make them "
                "the same"
            )
        gas, model = next(iter(by_gas))
        for part_id in circuit:
            checked.gas_of[part_id] = gas
            checked.gas_model_of[part_id] = model


def _holder(node: dict[str, Any]) -> str:
    return f"{node['name']}'s ullage" if node["type"] == "tank" else node["name"]


def _liquid(settings: dict[str, Any]) -> str:
    return settings["fluid"] if settings["fluid"] != "Custom" else f"{settings['density']:g} kg/m³"
