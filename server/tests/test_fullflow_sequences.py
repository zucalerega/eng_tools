"""FullFlow's sequences: what moves a network's valves while a run goes (timers, and links that read a node or an edge),
how they rank, and what ends a run early. All of them on a bottle of nitrogen that fills through a valve from a supply and
leaks through an orifice, but for those a liquid's valve needs."""

import subprocess
import sys

import numpy as np
import pytest

from .test_fullflow import (
    API,
    HOLDS_NITROGEN,
    drawn,
    edge,
    finished,
    make,
    node,
    opened,
    ran,
    refused,
    save,
    saved,
    script_text,
    start,
)

BAR = 1e5
FILL = "fill"


def bottle(*sequences, length: float = 2.0, fixed: float = 0.0, throttle=None, mode="transient", **run) -> dict:
    """The bottle, at 1 bar, with these sequences; its fill valve, left alone, at its fixed position."""

    def holds(id: str, type: str, pressure: float, role: str = "boundary", **settings) -> dict:
        settings = {"pressure": pressure, "temperature": 300.0, **settings}
        return node(id, type, id.capitalize(), role=role, mix=HOLDS_NITROGEN, settings=settings)

    valve = {"cda": 1.5e-6, "opening_time": 0.01, "position": fixed}
    return drawn(
        holds("supply", "source", 7e6),
        holds("bottle", "gas_junction", BAR, "interior", volume=5e-3),
        holds("vent", "outlet", BAR),
        edges=(
            edge(FILL, "supply", "bottle", "gas_valve", "Fill valve", settings=valve, throttle=throttle),
            edge("leak", "bottle", "vent", "gas_orifice", "Leak", settings={"cda": 5e-6}),
        ),
        run={"mode": mode, "length": length, "dt": 0.01, **run},
        sequences=list(sequences),
    )


def link(does: str, name: str = "", source: str = "bottle", reads: str = "pressure", target=FILL, **more) -> dict:
    name = name or does.capitalize()
    made = {"id": f"s-{name}", "kind": "link", "name": name, "source": source, "reads": reads}
    return {**made, "target": target, "does": does, **more}


def timer(**more) -> dict:
    return {"id": "s-timer", "kind": "timer", "name": "Timer 1", "target": FILL, **more}


def opens_at(t: float, length: float = 2.0) -> dict:
    return {f"{FILL}.command": {"name": "Table", "t": [0, t, t, length], "v": [0, 0, 1, 1]}}


def read(result: dict, key: str) -> tuple[np.ndarray, np.ndarray]:
    return np.array(result["times"]), np.array(result["series"][key], dtype=float)


def first(times: np.ndarray, met: np.ndarray) -> float:
    return float(times[np.argmax(met)]) if met.any() else float("inf")


@pytest.fixture
def chief(team):
    return team.member("chief@x.test", admin=True, analyst=True)


def test_a_timer_opens_its_valve_and_its_delay_makes_it_later(team, chief):
    for delay in (0.0, 0.25):
        t, position = read(ran(team, chief, bottle(timer(delay=delay)), opens_at(0.5)), f"{FILL}.position")
        assert position[0] == 0.0 and position[-1] == 1.0
        assert first(t, position > 0) == pytest.approx(0.5 + delay, abs=0.011)


def test_a_link_opens_and_closes_its_valve_as_what_it_reads_crosses_its_values(team, chief):
    holds = link("switch", "Fill", open_way="below", open_at=5 * BAR, close_way="above", close_at=6 * BAR)
    result = ran(team, chief, bottle(holds, length=4.0), {})
    t, pressure = read(result, "bottle.pressure")
    after = pressure[t > first(t, pressure >= 6 * BAR)]
    assert 4.9 * BAR < after.min() < 5.05 * BAR and 5.95 * BAR < after.max() < 6.15 * BAR
    assert any("Fill opened Fill valve" in note and "times" in note for note in result["notes"]), result["notes"]


def test_a_delay_counts_from_when_the_reading_crossed_not_the_steps_end(team, chief):
    def closes(**more) -> tuple[float, float]:
        shuts = link("switch", open_at=None, close_way="above", close_at=3.02 * BAR, **more)
        t, position = read(ran(team, chief, bottle(shuts, fixed=1.0), {}), f"{FILL}.position")
        return first(t, position < 1), position[-1]

    now, end = closes()
    later, _ = closes(close_delay=0.3)
    assert end == 0.0 and later - now == pytest.approx(0.3, abs=0.011)


def test_a_reading_that_crosses_back_calls_off_a_delay_only_if_its_told_to(team, chief):
    # The timer shuts the valve soon after 3 bar, and the bottle leaks back below it before the 0.6 s are up.
    pulse = {f"{FILL}.command": {"name": "Table", "t": [0, 0.35, 0.35, 2.0], "v": [1, 1, 0, 0]}}
    peak = ran(team, chief, bottle(timer()), pulse)["series"]["bottle.pressure"]
    above = max(peak) - 0.02 * BAR
    for cancels, early in ((False, True), (True, False)):
        opens = link("switch", open_way="above", open_at=above, open_delay=0.6, close_at=None, cancels=cancels)
        t, position = read(ran(team, chief, bottle(opens, timer()), pulse), f"{FILL}.position")
        assert bool(position[-1] == 1.0) is early


def test_the_highest_ranked_with_something_to_say_moves_the_valve(team, chief):
    shut = link("hold", "Keep shut", way="above", at=4 * BAR, until=3.5 * BAR, position=0.0)
    filling = link("switch", "Fill", open_way="below", open_at=8 * BAR, close_at=None)
    result = ran(team, chief, bottle(shut, filling, length=3.0), {})
    pressure = result["series"]["bottle.pressure"]
    assert 3.95 * BAR < max(pressure) < 4.1 * BAR
    said = next(note for note in result["notes"] if note.startswith("Fill valve started on"))
    assert "Fill, then went to Keep shut at" in said or "Keep shut at" in said, said
    # The other way round, the hold never has it.
    result = ran(team, chief, bottle(filling, shut, length=3.0), {})
    assert max(result["series"]["bottle.pressure"]) > 5 * BAR


def test_a_valve_nothing_says_anything_of_is_at_its_fixed_position(team, chief):
    never = link("hold", way="above", at=60 * BAR, position=0.0)
    _, position = read(ran(team, chief, bottle(never, fixed=0.4, length=0.2), {}), f"{FILL}.position")
    assert np.allclose(position, 0.4)


def test_a_stop_ends_the_run_and_keeps_whats_before_it(team, chief):
    stop = {"id": "s1", "kind": "stop", "name": "Stop run 1", "source": "bottle", "reads": "pressure"}
    ends = {**stop, "way": "above", "at": 3 * BAR}
    at = []
    for delay in (0.0, 0.2):
        result = ran(team, chief, bottle({**ends, "delay": delay}, fixed=1.0), {})
        assert result["stopped"]["part"] == "bottle" and result["stopped"]["why"] == "sequence"
        assert result["notes"][0].startswith("Stop run 1 ended the run at")
        assert result["times"][-1] == pytest.approx(result["stopped"]["at"])
        at.append(result["stopped"]["at"])
    assert at[1] - at[0] == pytest.approx(0.2, abs=0.011)


def test_a_throttle_valve_moves_part_way_over_time_and_its_cda_follows_its_table(team, chief):
    ramp = {f"{FILL}.command": {"name": "Table", "t": [0, 1.0], "v": [0, 1]}}
    plain = ran(team, chief, bottle(timer(), length=1.0, throttle={"curve": None}), ramp)
    t, position = read(plain, f"{FILL}.position")
    assert np.allclose(position, t, atol=0.02)
    curved = ran(team, chief, bottle(timer(), length=1.0, throttle={"curve": [[0, 0], [0.5, 0.1], [1, 1]]}), ramp)
    at = [float(np.interp(0.5, *read(one, f"{FILL}.mass_flow"))) for one in (plain, curved)]
    assert at[1] / at[0] == pytest.approx(0.2, rel=0.03)
    assert np.allclose(read(curved, f"{FILL}.position")[1], read(curved, f"{FILL}.position")[0], atol=0.02)


def test_a_pid_holds_its_target_and_a_target_over_time(team, chief):
    # Its gains by hand: a bar off, 40% of its travel.
    gains = {"proportional": 0.4 / BAR, "integral": 0.8 / BAR, "derivative": 0.0, "rate": 50.0}
    holds = link("pid", setpoint=4 * BAR, **gains)
    network = bottle(holds, length=4.0, fixed=0.3, throttle={"curve": None})
    t, pressure = read(ran(team, chief, network, {}), "bottle.pressure")
    assert np.allclose(pressure[t > 3.0], 4 * BAR, rtol=0.01)
    target = {"s-Pid.target": {"name": "Table", "t": [0, 2.0, 2.0, 5.0], "v": [3 * BAR, 3 * BAR, 5 * BAR, 5 * BAR]}}
    t, pressure = read(
        ran(team, chief, {**network, "run": {**network["run"], "length": 5.0}}, target), "bottle.pressure"
    )
    assert np.interp(1.95, t, pressure) == pytest.approx(3 * BAR, rel=0.05)
    assert pressure[-1] == pytest.approx(5 * BAR, rel=0.02)


def test_a_controller_waits_while_a_hold_has_its_valve(team, chief):
    gains = {"proportional": 0.4 / BAR, "integral": 0.8 / BAR, "rate": 50.0}
    holds = link("pid", "Hold 4 bar", setpoint=4 * BAR, **gains)
    shut = link("hold", "Keep shut", "vent", way="above", at=1.5 * BAR, until=1.2 * BAR, position=0.0)
    # The vent's pressure rises past the hold's for half a second, and comes back.
    vent = {
        "vent.pressure": {"name": "Vent", "t": [0, 2, 2.01, 2.5, 2.51, 5], "v": [BAR, BAR, 2 * BAR, 2 * BAR, BAR, BAR]}
    }
    network = bottle(shut, holds, length=5.0, fixed=0.3, throttle={"curve": None})
    result = ran(team, chief, network, vent)
    t, position = read(result, f"{FILL}.position")
    t, pressure = read(result, "bottle.pressure")
    assert np.all(position[(t > 2.05) & (t < 2.48)] == 0.0)
    assert pressure[t > 2.6].max() < 4.2 * BAR and pressure[-1] == pytest.approx(4 * BAR, rel=0.02)


def test_a_position_can_follow_a_reading_by_a_table(team, chief):
    follows = link("follow", rows=[[BAR, 1.0], [3 * BAR, 0.0]])
    result = ran(team, chief, bottle(follows, throttle={"curve": None}, length=3.0), {})
    _, position = read(result, f"{FILL}.position")
    _, pressure = read(result, "bottle.pressure")
    assert np.allclose(position[5:], np.interp(pressure[5:], [BAR, 3 * BAR], [1, 0]), atol=0.05)


def test_a_steady_run_leaves_valves_at_their_fixed_positions_and_says_so(team, chief):
    unfinished = link("switch", source=None)
    network = bottle(unfinished, fixed=0.5, mode="steady", throttle={"curve": [[0, 0], [1, 1]]})
    response = start(team, chief, network)
    assert response.status_code == 201, response.text
    said = [one["text"] for one in response.json()["assumptions"]["model"]]
    assert "Sequences don't act in a steady run: Fill valve stays at its fixed position." in said


def test_a_run_says_what_its_sequences_take_for_granted(team, chief):
    response = start(team, chief, bottle(link("switch", open_at=5 * BAR), throttle={"curve": None}))
    assert response.status_code == 201, response.text
    said = " ".join(one["text"] for one in response.json()["assumptions"]["model"] if one["about"] == "Sequences")
    assert "once a time step" in said and "in proportion to its position" in said
    assert "until its reading first crosses a value" in said
    lqr = link("lqr", setpoint=4e5, proportional=1e-6, integral=1e-6, measured={"position": 0.3, "reading": 4e5})
    rows = link("follow", rows=[[1e5, 1], [5e5, 0]])
    response = start(team, chief, bottle(lqr, rows, throttle={"curve": [[0, 0], [0.5, 0.2], [1, 1]]}))
    assert response.status_code == 201, response.text
    said = " ".join(one["text"] for one in response.json()["assumptions"]["model"] if one["about"] == "Sequences")
    assert "Lqr: its LQR gains were found around 30% open" in said and "around its fixed position" in said
    assert "stays at its end rows' positions" in said and "in proportion" not in said
    # The table a throttle valve starts with is in proportion too, and nobody chose it: it's said.
    response = start(
        team, chief, bottle(link("switch", open_at=5 * BAR), throttle={"curve": [[0, 0], [0.5, 0.5], [1, 1]]})
    )
    assert "in proportion to its position" in " ".join(one["text"] for one in response.json()["assumptions"]["model"])


def test_a_network_keeps_its_sequences_finished_or_not(team, chief):
    unfinished = [link("switch", source=None, x=40, y=60), timer(input={"source": "table", "rows": [[0, 0], [1, 1]]})]
    made = make(team, chief)
    assert saved(team, chief, made, bottle(*unfinished), 1)["version"] == 2
    assert opened(team, chief, made)["network"]["sequences"] == unfinished
    for sent, said in (
        ([{"kind": "timer", "name": "T"}], "Sequence 1 has no id"),
        ([timer(id="leak")], "Two parts share the id leak"),
        ([timer(input={"rows": [[t, 0] for t in range(5001)]})], "Timer 1 has more than 5000 rows"),
    ):
        response = save(team, chief, made, bottle(*sent), 2)
        assert response.status_code == 422 and said in response.json()["message"], response.text


@pytest.mark.parametrize(
    ("sequence", "said"),
    [
        (link("switch", source=None, open_at=1), "Connect Switch to the node or edge it reads"),
        (link("switch", target=None, open_at=1), "Connect Switch to the valve it moves"),
        (link("switch", target="leak", open_at=1), "Switch is connected to Leak, which isn't a valve"),
        (link("switch", reads="", open_at=1), "Pick what Switch reads of Bottle"),
        (link("switch", reads="mass_flow", open_at=1), "Switch can't read Bottle's flow"),
        (link("switch"), "Set when Switch opens its valve, or closes it"),
        (link("switch", open_at=6e5, close_at=5e5), "Switch would open and close its valve at the same readings"),
        (link("hold"), "Set Hold's value to hold its valve past"),
        (link("hold", at=5e5, until=6e5), "where it lets go has to be lower"),
        (link("hold", at=5e5, delay=-1), "Hold's delay can't be that"),
        (link("pid", setpoint=4e5, proportional=1e-6), "Fill valve only opens and closes: switch it to Throttle"),
        (timer(), "Give Timer 1 its times"),
        ({"id": "s", "kind": "stop", "name": "Stop", "source": "bottle", "reads": "pressure"}, "Set Stop's value"),
    ],
)
def test_what_keeps_a_sequence_from_running_is_said(team, chief, sequence, said):
    refused(team, chief, bottle(sequence), {}, [], said)


@pytest.mark.parametrize(
    ("sequence", "said"),
    [
        (link("pid", proportional=1e-6), "Set the target Pid holds"),
        (link("pid", setpoint=4e5), "Set Pid's gains"),
        (link("pid", setpoint=4e5, proportional=-1e-6), "gains can't be below 0"),
        (
            link(
                "pid",
                setpoint=4e5,
                proportional=1e-6,
                rate=10_000,
            ),
            None,
        ),
        (link("lqr", setpoint=4e5), "Work out Lqr's gains first"),
        (link("follow", rows=[[1e5, 0.0]]), "Follow's table needs two rows or more"),
        (link("follow", rows=[[2e5, 0.0], [1e5, 1.0]]), "its readings have to go up"),
    ],
)
def test_what_keeps_a_throttle_valves_controller_from_running_is_said(team, chief, sequence, said):
    if said is None:
        long = bottle(sequence, throttle={"curve": None}, length=100.0)
        refused(team, chief, long, {}, [], "make its rate slower")
    else:
        refused(team, chief, bottle(sequence, throttle={"curve": None}), {}, [], said)


def test_everything_a_link_can_read_is_there_as_a_run_goes(team, chief):
    """A tank pressed by gas that drains through a valve: each of its parts' readings, wherever it can be read."""
    network = drawn(
        node("copv", "source", "COPV", settings={"pressure": 31e6}, role="boundary"),
        node("tank", "tank", "Tank", settings={"fluid": "Water", "mode": "ullage", "pressure": 4e6}),
        node("feed", "junction", "Feed"),
        node("out", "outlet", "Chamber", settings={"pressure": 2.4e6}, role="boundary"),
        edges=(
            edge("press", "copv", "tank", "gas_valve", "Press valve", settings={"cda": 1e-6}),
            edge("mov", "tank", "feed", "valve", "Main valve", settings={"cda": 1.2e-4}),
            edge("inj", "feed", "out", "orifice", "Injector", settings={"cda": 1e-4}),
        ),
        run={"mode": "transient", "length": 0.05, "dt": 0.01},
    )
    of = {
        **dict.fromkeys(("copv", "feed", "out"), ("pressure", "temperature")),
        "tank": ("pressure", "liquid_temperature", "gas_temperature", "liquid_volume"),
        **dict.fromkeys(("press", "mov"), ("mass_flow", "pressure_drop", "position")),
        "inj": ("mass_flow", "pressure_drop"),
    }
    reads = [(part, one) for part, ones in of.items() for one in ones]
    network["sequences"] = [
        link("hold", f"{part} {one}", part, one, "mov", way="above", at=1e12, position=0.0) for part, one in reads
    ]
    result = ran(team, chief, network, {})
    assert result["series"]["inj.mass_flow"][-1] > 0


def test_a_downloaded_script_with_sequences_runs_on_its_own(team, chief, tmp_path):
    stop = {"id": "s1", "kind": "stop", "name": "Stop run 1", "source": "bottle", "reads": "pressure", "at": 3 * BAR}
    network = bottle(link("switch", open_at=5 * BAR), stop, length=1.0)
    text = script_text(team, chief, network)
    assert "run.sequences('fill', fill_valve_command, 0.0, [" in text and "run.switch(" in text
    body = {"network": network, "series": {}, "standalone": True}
    response = team.client.post(f"{API}/script", json=body, headers=chief)
    (tmp_path / "bottle.py").write_text(response.json()["script"], encoding="utf-8")
    ran_it = subprocess.run([sys.executable, "bottle.py"], cwd=tmp_path, capture_output=True, text=True, timeout=120)
    assert ran_it.returncode == 0, ran_it.stderr
    assert "Stop run 1 ended the run" in ran_it.stdout


def gains_of(team, who, network: dict, sequence: dict, **more) -> dict:
    body = {"network": network, "series": {}, "sequence": sequence["id"], **more}
    response = team.client.post(f"{API}/gains", json=body, headers=who)
    assert response.status_code == 201, response.text
    return finished(team, who, response.json()["id"])["gains"]


def test_an_lqrs_gains_come_from_how_its_reading_answers_its_valve(team, chief):
    lqr = link("lqr", "Hold 4 bar", setpoint=4 * BAR, tight=0.1 * BAR, effort=0.2, rate=50.0)
    network = bottle(lqr, length=4.0, fixed=0.3, throttle={"curve": None})
    found = gains_of(team, chief, network, lqr)
    assert found["raises"] is True and found["proportional"] > 0 and found["integral"] > 0
    assert found["position"] == pytest.approx(0.3) and found["reading"] == pytest.approx(BAR, rel=0.01)
    # Held twice as closely, it works its valve harder.
    closer = {**lqr, "tight": 0.05 * BAR}
    assert gains_of(team, chief, {**network, "sequences": [closer]}, closer)["proportional"] > found["proportional"]
    kept = {**lqr, **{key: found[key] for key in ("proportional", "integral", "raises")}}
    t, pressure = read(ran(team, chief, {**network, "sequences": [kept]}, {}), "bottle.pressure")
    assert np.allclose(pressure[t > 3.0], 4 * BAR, rtol=0.02) and pressure.max() < 4.4 * BAR


def test_an_lqr_on_a_vent_knows_that_opening_it_lowers_the_pressure(team, chief):
    lqr = link("lqr", setpoint=4 * BAR, tight=0.1 * BAR, effort=0.2, target="leak", rate=50.0)
    network = bottle(lqr, length=1.0, fixed=0.3)
    vent = {"cda": 5e-6, "position": 0.5}
    network["edges"][1] = edge(
        "leak", "bottle", "vent", "gas_valve", "Vent valve", settings=vent, throttle={"curve": None}
    )
    network["nodes"][1]["settings"]["pressure"] = 4 * BAR
    assert gains_of(team, chief, network, lqr)["raises"] is False


def test_gains_are_refused_where_they_cant_be_worked_out(team, chief):
    lqr = link("lqr", "Hold", "supply", setpoint=4 * BAR, tight=0.1 * BAR, rate=50.0)
    network = bottle(lqr, throttle={"curve": None})

    def asked(sequence: dict, **more):
        body = {"network": {**network, "sequences": [sequence]}, "series": {}, "sequence": sequence["id"], **more}
        return team.client.post(f"{API}/gains", json=body, headers=chief)

    for sequence, more, said in (
        ({**lqr, "tight": None}, {}, "Set how closely Hold holds its target"),
        ({**lqr, "does": "pid"}, {}, "That isn't one of the network's LQR controllers"),
        (lqr, {"length": 0.02}, "it needs 5 updates at least"),
    ):
        response = asked(sequence, **more)
        assert response.status_code == 422 and said in response.json()["message"], response.text
    # The supply's pressure is held, whatever the valve does.
    run_id = asked(lqr).json()["id"]
    team.app.state.runs.wait(run_id, timeout=120)
    status = team.client.get(f"{API}/runs/{run_id}", headers=chief).json()
    assert status["state"] == "failed" and "doesn't move what the controller reads" in status["message"]
    bob = team.member("bob@x.test")
    assert team.client.post(f"{API}/gains", json={"network": network, "sequence": "x"}, headers=bob).status_code == 403
