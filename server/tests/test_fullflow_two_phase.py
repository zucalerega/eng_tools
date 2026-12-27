"""FullFlow's two-phase flow (Properties > Models): fluids that boil and condense, in the nodes, lines, and restrictions
of simulation/twophase.py, checked against CoolProp and what a run has to conserve."""

import csv
import math
import subprocess
import sys

import CoolProp.CoolProp as CP
import pytest

from .test_fullflow import _ALONE, API, finished, ran, refused, script_text, start

BAR = 1e5
ATMOSPHERE = 101325.0
BORE = 0.0127
AREA = math.pi / 4 * BORE**2


def node(id: str, type: str, fluids: dict[str, float], role: str = "interior", basis: str = "volume", **settings):
    rows = [{"fluid": fluid, "x": x} for fluid, x in fluids.items()]
    mix = {"basis": basis, "rows": rows}
    return {"id": id, "type": type, "name": id, "x": 0, "y": 0, "role": role, "mix": mix, "settings": settings}


def edge(id: str, source: str, target: str, type: str = "line", **settings):
    ends = {"source": {"node": source, "port": "e"}, "target": {"node": target, "port": "w"}}
    return {"id": id, "type": type, "name": id, "x": 0, "y": 0, "settings": settings, **ends}


def network(nodes: list, edges: list, **run) -> dict:
    kept = {"mode": "transient", "length": 0.5, "dt": 0.01, "compressible": True, "two_phase": True, **run}
    return {"format": 1, "nodes": nodes, "edges": edges, "run": kept}


def held(fluid: str, pressure: float, temperature: float, phase: str = "liquid") -> dict:
    """A boundary's supply of a liquid (a tank at a pressure) or a gas."""
    kind = {"liquid": ("tank", {"mode": "fixed"}), "gas": ("source", {})}[phase]
    return node(
        "tank", kind[0], {f"{phase}:{fluid}": 1}, "boundary", **kind[1], pressure=pressure, temperature=temperature
    )


def saturated(fluid: str, temperature: float, filled: float, volume: float = 0.01) -> dict:
    """A tank of a liquid under its own vapor, typed at a pressure it can't have."""
    mix = {f"liquid:{fluid}": filled, f"gas:{fluid}": 1 - filled}
    return node("tank", "tank", mix, mode="ullage", pressure=2 * BAR, temperature=temperature, volume=volume)


def out(fluid: str, pressure: float = ATMOSPHERE) -> dict:
    return node("out", "outlet", {f"gas:{fluid}": 1}, "boundary", pressure=pressure, temperature=293.0)


def piped(tank: dict, fluid: str, *, pieces: int = 3, length: float = 2.0, cda: float = 2e-5, to: float, **run) -> dict:
    """A tank, a line in pieces, and a valve to an outlet."""
    at = {"pressure": tank["settings"]["pressure"], "temperature": tank["settings"]["temperature"]}
    volume = AREA * length / pieces
    nodes = [node(f"n{i}", "junction", {f"liquid:{fluid}": 1}, volume=volume, **at) for i in range(pieces)]
    ends = ["tank", *(one["id"] for one in nodes)]
    pipe = {"length": length / pieces, "diameter": BORE, "friction_factor": 0.02}
    edges = [edge(f"l{i}", ends[i], ends[i + 1], **pipe) for i in range(pieces)]
    edges.append(edge("v", ends[-1], "out", "valve", cda=cda, opening_time=0.001))
    return network([tank, *nodes, out(fluid, to)], edges, **run)


def last(result: dict, key: str) -> float:
    return result["series"][key][-1]


@pytest.fixture
def chief(team):
    return team.member("chief@x.test", admin=True, analyst=True)


def test_two_phase_flow_waits_for_compressible_liquids(team, chief):
    """Off, or on with liquids that don't compress (grayed in Properties), a run is what it was without it."""
    line = piped(held("Oxygen", 20 * BAR, 95.0), "Oxygen", to=5 * BAR)
    texts = {}
    for name, run in (
        ("neither", {"compressible": False, "two_phase": False}),
        ("grayed", {"compressible": False, "two_phase": True}),
        ("compressible", {"compressible": True, "two_phase": False}),
        ("both", {}),
    ):
        texts[name] = script_text(team, chief, {**line, "run": {**line["run"], **run}})
    assert texts["neither"] == texts["grayed"]
    assert "Stored(" not in texts["compressible"]
    assert "Stored(" in texts["both"]


def test_a_tank_of_a_liquid_under_its_own_vapor_follows_its_saturation_curve(team, chief):
    """Nitrous oxide pushes itself out: the tank starts at its boiling pressure at its temperature, not the one typed, and
    cools down the curve as its liquid boils to fill what leaves. What left is what the tank lost."""
    line = piped(saturated("NitrousOxide", 293.15, 0.9), "NitrousOxide", pieces=2, length=1.0, cda=3e-5, to=20 * BAR)
    line["run"].update(length=4.0, dt=0.02)
    result = ran(team, chief, line, {})
    series = result["series"]
    for index in (0, -1):
        boils = CP.PropsSI("P", "T", series["tank.liquid_temperature"][index], "Q", 0, "NitrousOxide")
        assert series["tank.pressure"][index] == pytest.approx(boils, rel=1e-4)
    assert series["tank.pressure"][0] == pytest.approx(50.4 * BAR, rel=0.01)
    assert last(result, "tank.liquid_temperature") < 285
    assert any("starts at" in note and "boiling pressure" in note for note in result["notes"])
    lost = series["tank.liquid_mass"][0] - last(result, "tank.liquid_mass")
    times, flow = result["times"], series["l0.mass_flow"]
    through = sum((flow[i] + flow[i + 1]) / 2 * (times[i + 1] - times[i]) for i in range(len(times) - 1))
    assert through < lost < through * 1.2  # the rest boiled, to fill the volume the liquid left
    # Each node reports how much of it is gas, by mass and by volume.
    for part in ("tank", "n1"):
        mass, volume = last(result, f"{part}.gas_fraction"), last(result, f"{part}.gas_volume_fraction")
        assert 0 < mass < volume < 1


def test_warm_gas_raises_a_tank_of_its_own_liquid_along_the_curve(team, chief):
    """Liquid nitrogen pushed by warm nitrogen: the gas condenses, warms it, and raises its boiling pressure."""
    line = piped(saturated("Nitrogen", 80.0, 0.8, 0.02), "Nitrogen", pieces=2, to=ATMOSPHERE, length=2.0, dt=0.02)
    line["run"].update(length=2.0)
    line["nodes"].append(
        node("bottle", "source", {"gas:Nitrogen": 1}, "boundary", pressure=200 * BAR, temperature=290.0)
    )
    line["edges"].append(edge("reg", "bottle", "tank", "regulator", setpoint=6 * BAR, droop=0.5 * BAR, cda=3e-6))
    result = ran(team, chief, line, {})
    pressure, temperature = result["series"]["tank.pressure"], result["series"]["tank.liquid_temperature"]
    assert pressure[-1] > 1.2 * pressure[0]
    assert temperature[-1] > temperature[0]
    assert pressure[-1] == pytest.approx(CP.PropsSI("P", "T", temperature[-1], "Q", 0, "Nitrogen"), rel=1e-4)


def test_a_line_boils_as_its_pressure_falls_steady(team, chief):
    """Warm liquid oxygen: along the line its enthalpy stays what the tank gave it, so its pressure says how much boils."""
    line = piped(held("Oxygen", 3 * BAR, 102.0), "Oxygen", pieces=4, length=5.0, to=ATMOSPHERE, mode="steady")
    result = ran(team, chief, line, {})
    flows = [last(result, f"l{i}.mass_flow") for i in range(4)] + [last(result, "v.mass_flow")]
    assert flows == pytest.approx([flows[0]] * 5, rel=1e-4)
    brought = CP.PropsSI("H", "T", 102.0, "P", 3 * BAR, "Oxygen")
    pressures = [last(result, f"n{i}.pressure") for i in range(4)]
    assert pressures == sorted(pressures, reverse=True)
    quality = CP.PropsSI("Q", "P", pressures[-1], "H", brought, "Oxygen")
    assert last(result, "n3.gas_fraction") == pytest.approx(max(quality, 0.0), abs=2e-3)


@pytest.mark.parametrize("model", ["dyer", "equilibrium"])
def test_an_injector_flows_as_its_model_has_it(team, chief, model):
    """Saturated nitrous oxide at 20 °C, to 20 bar, against both models worked out here from CoolProp."""
    warm, back, cda = 293.15, 20 * BAR, 2e-5
    supply = CP.PropsSI("P", "T", warm, "Q", 0, "NitrousOxide") * 1.0001
    drawn = network(
        [held("NitrousOxide", supply, warm), out("NitrousOxide", back)],
        [edge("inj", "tank", "out", "orifice", cda=cda)],
        mode="steady",
        two_phase_flow=model,
    )
    flow = last(ran(team, chief, drawn, {}), "inj.mass_flow")
    density, enthalpy, entropy = (CP.PropsSI(one, "T", warm, "Q", 0, "NitrousOxide") for one in "DHS")

    def boiled(pressure: float) -> float:
        there = [CP.PropsSI(one, "P", pressure, "S", entropy, "NitrousOxide") for one in "DH"]
        return there[0] * math.sqrt(max(2 * (enthalpy - there[1]), 0.0))

    most = max(boiled(back + (supply - back) * i / 400) for i in range(400))
    whole = math.sqrt(2 * density * (supply - back))
    # Dyer's: from its own boiling pressure, half and half.
    expected = most if model == "equilibrium" else (whole + most) / 2
    assert flow / cda == pytest.approx(expected, rel=0.01)


@pytest.mark.parametrize(
    ("temperature", "pressure", "measured"),
    [(111.8, 49.2, 62900), (119.6, 54.6, 60100), (125.0, 43.4, 40800), (130.3, 52.7, 42100), (136.0, 86.0, 64700)],
)
def test_nitrogen_chokes_as_nasa_measured_it(team, chief, temperature, pressure, measured):
    """Subcooled and supercritical nitrogen through a nozzle's throat (kg/s·m²): NASA TP-1484 (1979), table IX."""
    drawn = network(
        [held("Nitrogen", pressure * BAR, temperature), out("Nitrogen")],
        [edge("throat", "tank", "out", "orifice", cda=2e-5)],
        mode="steady",
        two_phase_flow="equilibrium",
    )
    assert last(ran(team, chief, drawn, {}), "throat.mass_flow") / 2e-5 == pytest.approx(measured, rel=0.07)


def test_a_nitrous_tank_empties_about_as_fast_as_one_did(team, chief):
    """20 kg of nitrous oxide out of a 35.4 L tank at 285.5 K, through a CdA of 0.75 cm²: its liquid lasted about 5 s in
    Zilliac and Karabeyoglu's test (AIAA 2005-3549)."""
    volume, temperature = 0.0354, 285.5
    liquid, vapor = (CP.PropsSI("D", "T", temperature, "Q", q, "NitrousOxide") for q in (0, 1))
    tank = saturated("NitrousOxide", temperature, (20.0 / volume - vapor) / (liquid - vapor), volume)
    valve = edge("v", "tank", "out", "valve", cda=7.5e-5, opening_time=0.001)
    result = ran(team, chief, network([tank, out("NitrousOxide")], [valve], length=6.0, dt=0.05), {})
    left = result["series"]["tank.liquid_mass"]
    gone = next(t for t, mass in zip(result["times"], left, strict=True) if mass < 0.02 * left[0])
    assert gone == pytest.approx(5.0, abs=0.75)


def test_warm_nitrogen_goes_from_a_gas_to_a_liquid_as_its_bottle_empties(team, chief):
    """All the way down: a 300 bar bottle at 20 °C, blown down fast, condenses, and stops at nothing."""
    nitrogen = {"gas:Nitrogen": 1}
    drawn = network(
        [
            node("bottle", "gas_junction", nitrogen, pressure=300 * BAR, temperature=293.0, volume=0.002),
            out("Nitrogen"),
        ],
        [edge("o", "bottle", "out", "gas_orifice", cda=3e-5)],
        length=5.0,
        dt=0.02,
    )
    result = ran(team, chief, drawn, {})
    gas = result["series"]["bottle.gas_fraction"]
    assert gas[0] == 1.0 and 0.5 < min(gas) < 1.0
    # With nothing warming it, what stays in the bottle expands at the entropy it had.
    kept = CP.PropsSI("S", "T", 293.0, "P", 300 * BAR, "Nitrogen")
    index = next(i for i, x in enumerate(gas) if x < 1.0)
    there = result["series"]["bottle.pressure"][index]
    assert result["series"]["bottle.temperature"][index] == pytest.approx(
        CP.PropsSI("T", "P", there, "S", kept, "Nitrogen"), rel=0.01
    )


def test_carbon_dioxide_stops_where_it_would_freeze(team, chief):
    """A vented tank of it gets as cold as dry ice, which isn't modeled: the run stops there, and says why."""
    drawn = network(
        [saturated("CarbonDioxide", 290.0, 0.6, 0.002), out("CarbonDioxide")],
        [edge("vent", "tank", "out", "gas_valve", cda=3e-5, opening_time=0.01)],
        length=20.0,
        dt=0.05,
    )
    result = ran(team, chief, drawn, {})
    assert result["stopped"]["part"] == "tank" and result["stopped"]["why"] == "freezing"
    assert result["series"]["tank.liquid_temperature"][-1] == pytest.approx(216.6, abs=1.0)
    assert "dry ice" in result["notes"][0]


def test_a_spike_pulls_a_line_below_boiling_and_goes_on(team, chief):
    """A valve shut fast on liquid oxygen: vapor opens up behind the wave, and closes, where compressed liquid alone
    would have stopped the run."""
    line = piped(held("Oxygen", 20 * BAR, 118.0), "Oxygen", pieces=6, length=3.0, cda=3e-5, to=5 * BAR)
    line["run"].update(length=0.04, dt=0.0005)
    shut = {"v.command": {"name": "Valve", "t": [0, 0.005, 0.006, 1], "v": [1, 1, 0, 0]}}
    result = ran(team, chief, line, shut)
    assert "stopped" not in result
    assert result["times"][-1] == pytest.approx(0.04)
    assert result["peaks"]["n5"]["high"] > 40 * BAR
    void = result["series"]["n5.gas_volume_fraction"]
    assert max(void) > 0.0 and void[0] == 0.0


def chilled(seconds: float = 0.1, **run) -> dict:
    """Liquid nitrogen into a warm steel tube, segmentized with its wall."""
    pieces, length, wall = 2, 0.3, 0.0005
    supply = held("Nitrogen", 4 * BAR, 80.0)
    line = piped(supply, "Nitrogen", pieces=pieces, length=length, cda=3e-5, to=ATMOSPHERE, **run)
    line["run"].update(length=seconds, dt=0.05)
    mass = math.pi * (BORE + wall) * wall * 8000 * length
    for index in range(pieces):
        fluid = line["nodes"][1 + index]
        fluid.update(type="gas_junction", segment={"of": "n", "kind": "segment", "index": index + 1, "count": pieces})
        fluid["mix"]["rows"] = [{"fluid": "gas:Nitrogen", "x": 1}]
        fluid["settings"].update(pressure=ATMOSPHERE, temperature=293.0)
        if index:
            line["edges"][index]["segment"] = {"of": "n", "kind": "edge", "index": index, "count": pieces}
        settings = {"material": "material:Stainless Steel 304", "mass": mass / pieces, "temperature": 293.0}
        solid = {"id": f"w{index}", "type": "solid", "domain": "thermal", "role": "interior", "name": f"w{index}"}
        line["nodes"].append({**solid, "x": 0, "y": 0, "settings": settings})
        film = edge(
            f"h{index}",
            f"w{index}",
            f"n{index}",
            "convection",
            area=math.pi * BORE * length / pieces,
            correlation="Boiling",
        )
        line["edges"].append({**film, "domain": "thermal"})
    line["materials"] = ["material:Stainless Steel 304"]
    return line


def test_a_warm_line_chills_down(team, chief, tmp_path):
    """From room temperature to the liquid's: film boiling first, slow, then the wall quenches; and the script
    downloaded, with nothing of the site's to import, gives the same."""
    line = chilled(26.0)
    result = ran(team, chief, line, {})
    wall = result["series"]["w0.temperature"]
    assert wall[0] == pytest.approx(293.0)
    assert wall[-1] < 95 and wall[-1] >= 79.9
    rates = [(wall[i] - wall[i + 1]) / (result["times"][i + 1] - result["times"][i]) for i in range(len(wall) - 1)]
    early = max(rate for rate, there in zip(rates, wall, strict=False) if there > 200)
    assert max(rate for rate, there in zip(rates, wall, strict=False) if there < 150) > early  # it quenches
    brief = chilled()
    given = ran(team, chief, brief, {})
    body = {"network": brief, "series": {}, "standalone": True}
    response = team.client.post(f"{API}/script", json=body, headers=chief)
    assert response.status_code == 200, response.text
    file = tmp_path / "chill.py"
    file.write_text(response.json()["script"], encoding="utf-8")
    alone = subprocess.run(  # noqa: S603 (the site's own script, as a person runs it)
        [sys.executable, "-c", _ALONE, str(file)], capture_output=True, text=True, cwd=tmp_path, timeout=120
    )
    assert alone.returncode == 0, alone.stderr
    rows = list(csv.DictReader((tmp_path / "chill.csv").open(encoding="utf-8")))
    column = next(key for key in rows[-1] if key.startswith("w0") and "temperature" in key)
    assert float(rows[-1][column]) == pytest.approx(last(given, "w0.temperature"), rel=1e-6)


def test_boiling_is_only_for_a_fluid_that_boils(team, chief):
    refused(team, chief, chilled(two_phase=False), {}, [], "turn on Two-phase flow")


def fed(mode: str) -> dict:
    """Nitrous oxide through a valve to a manifold, then an injector."""
    manifold = node("m", "junction", {"liquid:NitrousOxide": 1}, pressure=50 * BAR, temperature=292.0, volume=2e-4)
    return network(
        [held("NitrousOxide", 52 * BAR, 293.0), manifold, out("NitrousOxide", 20 * BAR)],
        [
            edge("mov", "tank", "m", "valve", cda=5e-5, opening_time=0.01),
            edge("inj", "m", "out", "orifice", cda=2e-5),
        ],
        mode=mode,
        length=0.1,
    )


@pytest.mark.parametrize("mode", ["steady", "transient"])
def test_anchors_hold_nodes_that_boil(team, chief, mode):
    """An injector anchored to a pressure drop finds its CdA; a manifold held to its measured pressure boils as much as
    what flows in has it, whatever its own temperature says."""
    drop = {"inj.pressure_drop": {"name": "DP", "t": [0, 1], "v": [28 * BAR] * 2}}
    result = ran(team, chief, fed(mode), drop, [{"part": "inj", "link": "pressure_drop"}])
    assert last(result, "m.pressure") == pytest.approx(48 * BAR, rel=1e-4)
    assert result["anchored"]["inj.cda"][-1] > 2.2e-5
    pressure = {"m.pressure": {"name": "PT", "t": [0, 1], "v": [48 * BAR] * 2}}
    result = ran(team, chief, fed(mode), pressure, [{"part": "m", "link": "pressure"}])
    brought = CP.PropsSI("H", "T", 293.0, "P", 52 * BAR, "NitrousOxide")
    quality = CP.PropsSI("Q", "P", 48 * BAR, "H", brought, "NitrousOxide")
    assert last(result, "m.pressure") == pytest.approx(48 * BAR, rel=1e-5)
    assert last(result, "m.gas_fraction") == pytest.approx(quality, abs=2e-3 if mode == "steady" else 0.01)


def test_every_edge_carries_a_fluid_that_can_boil(team, chief):
    """Pump, venturi, relief valve, check valve, regulator, gas line, nozzle, and turbine, each between a supply and a
    node, with an orifice after it: steady, what flows in flows out."""
    ends = {
        "liquid": (held("Oxygen", 20 * BAR, 118.0), "junction", 115.0),
        "gas": (held("Nitrogen", 60 * BAR, 200.0, "gas"), "gas_junction", 200.0),
    }
    for kind, phase, settings in (
        ("pump", "liquid", {"shutoff_head": 200.0, "rated_head": 150.0, "rated_flow": 0.002}),
        ("venturi", "liquid", {"cda": 2e-5}),
        ("relief_valve", "liquid", {"cda": 2e-5, "set_pressure": 12 * BAR, "cracking_margin": 0.1}),
        ("gas_valve", "gas", {"cda": 2e-5, "check": "yes"}),
        ("regulator", "gas", {"setpoint": 30 * BAR, "droop": 2 * BAR, "cda": 2e-5}),
        ("gas_line", "gas", {"length": 1.0, "diameter": 0.01, "friction_factor": 0.02}),
        ("nozzle", "gas", {"throat_area": 1e-5}),
        ("turbine", "gas", {}),
    ):
        supply, middle, warm = ends[phase]
        fluid = supply["mix"]["rows"][0]["fluid"]
        between = node("m", middle, {fluid: 1}, pressure=8 * BAR, temperature=warm, volume=2e-4)
        drawn = network(
            [supply, between, out(fluid.split(":")[1], 3 * BAR)],
            [
                edge("e", "tank", "m", kind, **settings),
                edge("o", "m", "out", "orifice" if phase == "liquid" else "gas_orifice", cda=1e-5),
            ],
            mode="steady",
        )
        result = ran(team, chief, drawn, {})
        assert last(result, "e.mass_flow") > 0, kind
        assert last(result, "e.mass_flow") == pytest.approx(last(result, "o.mass_flow"), rel=1e-4), kind


def test_a_run_says_what_two_phase_flow_takes_for_granted(team, chief):
    line = piped(saturated("NitrousOxide", 293.15, 0.9), "NitrousOxide", pieces=1, to=20 * BAR, length=1.0)
    line["run"].update(length=0.02)
    response = start(team, chief, line)
    assert response.status_code == 201, response.text
    finished(team, chief, response.json()["id"])
    words = " ".join(one["text"] for one in response.json()["assumptions"]["model"] if one["about"] == "Two-phase flow")
    for part in ("in equilibrium", "along the saturation curve", "Dyer's model", "well-mixed"):
        assert part in words, words
