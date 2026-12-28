"""FullFlow's sweeps: a network run again at each point, with what's different there, and what each run came to."""

import math

import pytest

from yjsp_server.simulation.sweeps import changed, difference

from .test_fullflow import API, TUBING, drawn, edge, make, node

WATER = {"basis": "mass", "rows": [{"fluid": "liquid:Water", "x": 1}]}
BAR = 1e5
CDA = ["settings", "cda"]


def feed(**run) -> dict:
    """Water pushed out of a held tank through a line and an orifice."""
    return drawn(
        node("tank", "tank", "Tank", role="boundary", mix=WATER, settings={"pressure": 40 * BAR, "temperature": 293.0}),
        node(
            "mid",
            "junction",
            "Manifold",
            role="interior",
            mix=WATER,
            settings={"pressure": 30 * BAR, "temperature": 293.0, "volume": 1e-4},
        ),
        node("out", "outlet", "Out", role="boundary", mix=WATER, settings={"pressure": BAR, "temperature": 293.0}),
        edges=(
            edge("in", "tank", "mid", "orifice", "Inlet", settings={"cda": 3e-5}),
            edge("inj", "mid", "out", "orifice", "Injector", settings={"cda": 2e-5}),
        ),
        run={"mode": "steady", "rtol": 1e-8, **run},
    )


def bottle(**run) -> dict:
    """A tank of nitrogen emptying through a vent."""
    nitrogen = {"basis": "mass", "rows": [{"fluid": "gas:Nitrogen", "x": 1}]}
    return drawn(
        node(
            "ullage",
            "gas_junction",
            "Bottle",
            role="interior",
            mix=nitrogen,
            settings={"pressure": 50 * BAR, "temperature": 300.0, "volume": 1e-3},
        ),
        node("out", "outlet", "Ambient", role="boundary", mix=nitrogen, settings={"pressure": BAR, "temperature": 300}),
        edges=(edge("vent", "ullage", "out", "gas_valve", "Vent", settings={"cda": 5e-6}),),
        run={"mode": "transient", "length": 0.1, "dt": 0.005, **run},
    )


def change(id: str, value, path: list | None = None, where: str = "edges", **more) -> dict:
    return {"where": where, "id": id, "path": path or CDA, "value": value, **more}


def point(*changes: dict) -> dict:
    return {"changes": list(changes)}


def start(team, who, network: dict, sent: dict, points: list[dict], **more):
    body = {"name": "Injector CdA", "kind": "sweep", "revision": 1, "network": sent, "points": points, **more}
    return team.client.post(f"{API}/networks/{network['id']}/sweeps", json=body, headers=who)


def started(team, who, network: dict, sent: dict, points: list[dict], **more) -> str:
    response = start(team, who, network, sent, points, **more)
    assert response.status_code == 201, response.text
    return f"{API}/networks/{network['id']}/sweeps/{response.json()['number']}"


def running(team, who, path: str) -> str:
    """The sweep's run on the server."""
    from yjsp_server.fullflow.models import NetworkSweep

    with team.app.state.sessionmaker() as db:
        network, number = path.split("/")[-3], path.split("/")[-1]
        return db.query(NetworkSweep).filter_by(network_id=int(network), number=int(number)).one().run_id


def finished(team, who, path: str) -> dict:
    team.app.state.runs.wait(running(team, who, path), 120)
    response = team.client.get(path, headers=who)
    assert response.status_code == 200, response.text
    return response.json()


def of(sweep: dict, name: str, read: str = "last") -> dict[int, float]:
    """An output's reading at each point that ran."""
    at = sweep["names"].index(name)
    return {one["point"]: one[read][at] for one in sweep["records"] if "failed" not in one}


@pytest.fixture
def chief(team):
    return team.member("chief@x.test", admin=True, analyst=True)


def test_a_difference_makes_the_other_of_the_first():
    base = {"a": {"b": [1, {"c": 2}], "d": 3}, "e": 0, "same": [1, 2]}
    other = {"a": {"b": [1, {"c": 5}], "f": None}, "e": 0.0, "same": [1, 2, 3], "new": {"g": 1}}
    changes = difference(base, other)
    assert changed(base, changes) == other
    assert base["a"]["d"] == 3  # the first is as it was
    assert difference(base, base) == []


def test_a_steady_sweep_runs_the_network_at_each_point(team, chief):
    made = make(team, chief, network=feed())
    points = [point(), point(change("inj", 1e-5)), point(change("inj", 4e-5), change("in", 6e-5))]
    path = started(team, chief, made, feed(), points, setup={"output": "inj.mass_flow"})
    sweep = finished(team, chief, path)
    assert (sweep["state"], sweep["message"], sweep["points"], sweep["count"]) == ("done", "", 3, 3)
    assert (sweep["mode"], sweep["samples"], sweep["setup"]) == ("steady", 0, {"output": "inj.mass_flow"})
    assert sweep["assumptions"]["model"] and sweep["created_by"]["email"] == "chief@x.test"
    # Two orifices in series are one: CdA = 1/√(1/a² + 1/b²); and water's flow is CdA √(2 ρ ΔP).
    flows = of(sweep, "inj.mass_flow")
    density = of(sweep, "mid.density")[0]
    for at, (inlet, injector) in enumerate([(3e-5, 2e-5), (3e-5, 1e-5), (6e-5, 4e-5)]):
        cda = 1 / math.hypot(1 / inlet, 1 / injector)
        assert flows[at] == pytest.approx(cda * math.sqrt(2 * density * 39 * BAR), rel=2e-3)
    # As a run of the network with that typed in has it.
    alone = feed()
    alone["edges"][1]["settings"]["cda"] = 1e-5
    run = team.client.post(f"{API}/runs", json={"network": alone}, headers=chief).json()["id"]
    team.app.state.runs.wait(run, 60)
    result = team.client.get(f"{API}/runs/{run}", headers=chief).json()["result"]
    assert flows[1] == pytest.approx(result["series"]["inj.mass_flow"][-1], rel=1e-9)
    # Steady, there's nothing over time.
    assert team.client.get(f"{path}/traces?output=inj.mass_flow", headers=chief).json() == {"t": [], "traces": {}}


def test_slopes_from_small_steps_are_the_networks_own(team, chief):
    """What a sensitivity's bars are: how far a result moves for a little of a setting, by running a little to each
    side, solved closer than the run itself."""
    sent = feed(rtol=1e-6)
    tight = {"where": "run", "path": ["rtol"], "value": 1e-9}
    step = 0.005
    sides = [point(tight, change("inj", 2e-5 * (1 + side * step))) for side in (1, -1)]
    made = make(team, chief, network=sent)
    sweep = finished(team, chief, started(team, chief, made, sent, [point(tight), *sides], kind="sensitivity"))
    flows = of(sweep, "inj.mass_flow")
    share = (flows[1] - flows[2]) / flows[0] / (2 * step)  # %/%
    assert share == pytest.approx(3**2 / (3**2 + 2**2), rel=1e-3)  # by hand, of two orifices in series


def test_a_sweep_over_time_keeps_each_runs_readings_and_traces(team, chief):
    made = make(team, chief, network=bottle())
    path = started(team, chief, made, bottle(), [point(), point(change("vent", 1e-5))])
    sweep = finished(team, chief, path)
    assert (sweep["state"], sweep["mode"], sweep["length"], sweep["samples"]) == ("done", "transient", 0.1, 200)
    last, high, low, mean = (of(sweep, "ullage.pressure", read) for read in ("last", "high", "low", "mean"))
    for at in (0, 1):
        assert high[at] == pytest.approx(50 * BAR, rel=1e-6) and low[at] == last[at] < mean[at] < high[at]
    assert last[1] < last[0]
    read = team.client.get(f"{path}/traces?output=ullage.pressure", headers=chief).json()
    assert (len(read["t"]), read["t"][0], read["t"][-1]) == (200, 0, pytest.approx(0.1))
    for at in (0, 1):
        trace = read["traces"][str(at)]
        assert trace[0] == pytest.approx(high[at], rel=1e-6) and trace[-1] == pytest.approx(last[at], rel=1e-6)
        assert all(after <= before for before, after in zip(trace, trace[1:], strict=False))
    # Another output's traces are its own.
    flow = team.client.get(f"{path}/traces?output=vent.mass_flow", headers=chief).json()["traces"]["1"]
    assert flow[-1] == pytest.approx(of(sweep, "vent.mass_flow")[1], rel=1e-6)
    assert team.client.get(f"{path}/traces?output=vent.nothing", headers=chief).json()["traces"] == {}


def test_a_run_that_ends_early_is_a_point_that_says_so(team, chief):
    sent = bottle()
    sent["sequences"] = [
        {"id": "s1", "kind": "stop", "name": "Low", "x": 0, "y": 0, "source": "ullage", "reads": "pressure"}
        | {"way": "below", "at": 45 * BAR, "delay": 0}
    ]
    made = make(team, chief, network=sent)
    lower = change("s1", BAR * 1.5, ["at"], "sequences")
    path = started(team, chief, made, sent, [point(), point(lower)])
    early, whole = finished(team, chief, path)["records"]
    assert early["stopped"]["why"] == "sequence" and 0 < early["stopped"]["at"] < 0.1
    assert "stopped" not in whole
    traces = team.client.get(f"{path}/traces?output=ullage.pressure", headers=chief).json()["traces"]
    assert traces["0"][0] and traces["0"][-1] is None and traces["1"][-1]


def test_a_point_that_cant_run_says_why_and_the_rest_run(team, chief):
    made = make(team, chief, network=feed())
    points = [point(change("inj", -1.0)), point(change("mid", None, ["mix"], "nodes", gone=True)), point()]
    sweep = finished(team, chief, started(team, chief, made, feed(), points))
    assert sweep["state"] == "done" and [one["point"] for one in sweep["records"]] == [0, 1, 2]
    assert "Injector" in sweep["records"][0]["failed"] and "Manifold" in sweep["records"][1]["failed"]
    assert set(of(sweep, "inj.mass_flow")) == {2}


def test_a_sweep_that_cant_start_is_refused(team, chief):
    made = make(team, chief, network=feed())
    broken = feed()
    del broken["edges"][1]["settings"]["cda"]
    for sent, points, said in [
        (broken, [point()], "Injector"),  # the network as it is must run
        (feed(), [point()] * 401, None),
        (feed(), [], None),
    ]:
        response = start(team, chief, made, sent, points)
        assert response.status_code == 422, response.text
        assert said is None or said in response.json()["message"]
    big = feed()
    big["nodes"] += [node(f"spare{at}", "note", domain="custom") for at in range(60)]
    response = start(team, chief, made, big, [point()] * 400)
    assert (response.status_code, response.json()["error"]) == (422, "unrunnable")
    assert "at most 307 points" in response.json()["message"]
    assert team.client.get(f"{API}/networks/{made['id']}/sweeps", headers=chief).json() == []


def test_changes_that_arent_the_networks_fail_their_points(team, chief):
    made = make(team, chief, network=feed())
    points = [
        point(change("nobody", 1)),
        point(change("inj", 1, ["type", "deep"])),
        point({"where": "run", "path": ["length"], "value": 5}),
        point(change("inj", 1, ["nothing"], gone=True)),
    ]
    records = finished(team, chief, started(team, chief, made, feed(), points))["records"]
    assert [one["failed"] for one in records] == [
        "The sweep changes nobody, which isn't in the network",
        "The sweep changes type.deep of inj, which isn't there",
        "Of how a network runs, a sweep's point changes only its solver residual",
        "The sweep changes nothing of inj, which isn't there",
    ]


def test_analysts_sweep_and_everyone_looks(team, chief):
    bob = team.member("bob@x.test")
    ada = team.member("ada@x.test", analyst=True)
    made = make(team, chief, network=feed())
    refused = start(team, bob, made, feed(), [point()])
    assert (refused.status_code, refused.json()["error"]) == (403, "fullflow_analysts_only")
    path = started(team, ada, made, feed(), [point()])
    finished(team, bob, path)
    listed = team.client.get(f"{API}/networks/{made['id']}/sweeps", headers=bob).json()
    assert [(one["number"], one["name"], one["state"]) for one in listed] == [(1, "Injector CdA", "done")]
    # Kept once it's done: the runner has forgotten it, and it's all still there.
    assert team.client.get(path, headers=chief).json()["count"] == 1
    assert team.client.get(f"{path}?since=1", headers=chief).json()["records"] == []
    assert team.client.delete(path, headers=bob).status_code == 204
    assert team.client.get(path, headers=bob).status_code == 404


def test_a_sweep_stopped_keeps_the_runs_it_made(team, chief):
    bob = team.member("bob@x.test")
    long = bottle(length=2.0, dt=0.0005)
    made = make(team, chief, network=long)
    points = [point(change("vent", 5e-6)) for _ in range(300)]
    path = started(team, chief, made, long, points)
    # Yours alone to stop or delete while it's going, or an admin's; and nothing else of yours runs meanwhile.
    for refused in (team.client.post(f"{path}/stop", headers=bob), team.client.delete(path, headers=bob)):
        assert (refused.status_code, refused.json()["error"]) == (409, "sweep_going")
    run = team.client.post(f"{API}/runs", json={"network": feed()}, headers=chief)
    assert (run.status_code, run.json()["error"]) == (409, "one_at_a_time")
    assert "sweep" in run.json()["message"]
    another = start(team, chief, made, long, [point()])  # nor another sweep, which would lose what this one's made
    assert (another.status_code, another.json()["error"]) == (409, "one_at_a_time")
    while (seen := team.client.get(path, headers=bob).json())["count"] < 1:
        assert seen["state"] == "running"
    stopped = team.client.post(f"{path}/stop", headers=chief).json()
    assert (stopped["state"], stopped["message"]) == ("stopped", "Stopped.")
    kept = team.client.get(path, headers=bob).json()
    assert 1 <= kept["count"] < 300 and len(of(kept, "vent.mass_flow")) == kept["count"]


def test_a_sweep_the_server_restarted_under_says_so(team, chief):
    made = make(team, chief, network=feed())
    path = started(team, chief, made, feed(), [point()])
    team.app.state.runs.forget(running(team, chief, path), 1)
    sweep = team.client.get(path, headers=chief).json()
    assert (sweep["state"], sweep["count"]) == ("failed", 0)
    assert sweep["message"] == "The server restarted before it was done: run it again."


def test_a_sweep_out_of_time_keeps_what_it_has(team, chief, monkeypatch):
    from yjsp_server.simulation import runs

    monkeypatch.setattr(runs, "FIT_LIMIT", 66.0)  # it stops itself a minute before
    long = bottle(length=2.0, dt=0.0005)
    made = make(team, chief, network=long)
    sweep = finished(team, chief, started(team, chief, made, long, [point()] * 200))
    assert sweep["state"] == "stopped" and sweep["message"].startswith("It reached its")
    assert 1 <= sweep["count"] < 200


def test_lines_and_heat_sweep_too(team, chief):
    """A job's lists and solids are in a point's difference as its settings are."""
    sent = feed()
    sent["edges"][0] = edge("in", "tank", "mid", "line", "Inlet", settings={**TUBING, "length": 1.0})
    made = make(team, chief, network=sent)
    points = [point(change("in", length, ["settings", "length"])) for length in (0.5, 5.0)]
    flows = of(finished(team, chief, started(team, chief, made, sent, points)), "in.mass_flow")
    assert flows[1] < flows[0]
