"""FullFlow, the app: admins' while it's built. Its networks, in folders, saved one version at a time, with their
history, who's editing one, and copies."""

import math
from datetime import timedelta
from importlib import metadata

import pytest
from sqlalchemy import select

from yjsp_server.fullflow.models import Network, NetworkRevision

API = "/api/fullflow"


def node(id: str, type: str = "tank", name: str = "", x: float = 0, y: float = 0, **more) -> dict:
    return {"id": id, "type": type, "name": name or id.upper(), "x": x, "y": y, **more}


def edge(id: str, source: str, target: str, type: str = "line", name: str = "", **more) -> dict:
    return {
        "id": id,
        "type": type,
        "name": name or id.upper(),
        "source": {"node": source, "port": "e"},  # at the node's east point
        "target": {"node": target, "port": "w"},
        "x": 0,
        "y": 0,
        **more,
    }


def drawn(*nodes, edges: tuple = (), **more) -> dict:
    return {"format": 1, "nodes": list(nodes), "edges": list(edges), **more}


FEED = drawn(
    node("tank", settings={"volume": 0.01}),
    node("chamber", "outlet"),
    edges=(edge("mov", "tank", "chamber", "valve", settings={"cda": 1e-5}),),
    piper=[{"diagram": 7}],
)


def make(team, who, name: str = "Feed system", **body) -> dict:
    made = team.client.post(f"{API}/networks", json={"name": name, **body}, headers=who)
    assert made.status_code == 201, made.text
    return made.json()


def save(team, who, network: dict, sent: dict, version: int, **more):
    body = {"network": sent, "version": version, **more}
    return team.client.put(f"{API}/networks/{network['id']}/network", json=body, headers=who)


def saved(team, who, network: dict, sent: dict, version: int, **more) -> dict:
    response = save(team, who, network, sent, version, **more)
    assert response.status_code == 200, response.text
    return response.json()


def opened(team, who, network: dict) -> dict:
    response = team.client.get(f"{API}/networks/{network['id']}", headers=who)
    assert response.status_code == 200, response.text
    return response.json()


def history(team, who, network: dict) -> list[tuple[int, str, str, int | None]]:
    """Its revisions, the latest first: each one's number, author, name, and the revision it was restored from."""
    response = team.client.get(f"{API}/networks/{network['id']}/revisions", headers=who)
    assert response.status_code == 200, response.text
    return [(r["number"], r["author"]["email"], r["note"], r["restored_from"]) for r in response.json()]


def age(team, network: dict, number: int, minutes: int) -> None:
    """As if a revision had begun `minutes` earlier."""
    with team.app.state.sessionmaker() as db:
        found = db.scalar(
            select(NetworkRevision).where(NetworkRevision.network_id == network["id"], NetworkRevision.number == number)
        )
        found.created_at -= timedelta(minutes=minutes)
        db.commit()


def age_lock(team, network: dict, minutes: int) -> None:
    """As if whoever's editing a network had last said so `minutes` earlier."""
    with team.app.state.sessionmaker() as db:
        found = db.get(Network, network["id"])
        found.lock_seen_at -= timedelta(minutes=minutes)
        db.commit()


def test_fullflow_is_for_admins_while_its_built(team):
    chief = team.member("chief@x.test", admin=True)
    bob = team.member("bob@x.test")
    response = team.client.get(f"{API}/about", headers=bob)
    assert (response.status_code, response.json()["error"]) == (403, "fullflow_admins_only")
    response = team.client.get(f"{API}/about", headers=chief)
    assert response.status_code == 200
    assert response.json() == {"fullflow": metadata.version("fullflow")}
    made = make(team, chief)
    for method, path in [
        ("get", "/networks"),
        ("post", "/networks"),
        ("get", f"/networks/{made['id']}"),
        ("put", f"/networks/{made['id']}/network"),
        ("post", f"/networks/{made['id']}/duplicate"),
        ("get", "/folders"),
        ("post", "/folders"),
    ]:
        response = team.client.request(method, f"{API}{path}", json={}, headers=bob)
        assert (response.status_code, response.json()["error"]) == (403, "fullflow_admins_only"), path


def test_a_network_is_made_saved_and_listed(team):
    chief = team.member("chief@x.test", admin=True)
    made = make(team, chief, description="Vespula's")
    assert made["network"] == {"format": 1, "nodes": [], "edges": []}
    assert (made["version"], made["revision"], made["nodes"], made["edges"], made["yorg_folder_id"]) == (
        1,
        1,
        0,
        0,
        None,
    )
    assert made["editing"] is None and made["can_delete"]
    after = saved(team, chief, made, FEED, 1)
    assert (after["version"], after["nodes"], after["edges"], after["piper"]) == (2, 2, 1, 1)
    # Not connected yet, and its type not chosen yet: kept, as it's drawn.
    loose = drawn(node("tank"), edges=({**edge("mov", "tank", "x"), "target": None, "type": ""},))
    assert saved(team, chief, made, loose, 2)["edges"] == 1
    saved(team, chief, made, FEED, 3)
    assert opened(team, chief, made)["network"] == FEED  # as it was sent, settings and all
    listed = team.client.get(f"{API}/networks", headers=chief).json()
    assert [(each["name"], each["description"]) for each in listed] == [("Feed system", "Vespula's")]


@pytest.mark.parametrize(
    ("sent", "said"),
    [
        (drawn(node("a"), node("a", name="B")), "Two parts share the id a"),
        (drawn(node("a", name="Tank"), node("b", name="Tank")), "Two parts are called Tank"),
        (drawn(node("a"), edges=({**edge("e", "a", "a"), "source": "a"},)), "Edge 1's source isn't an object"),
        (drawn(node("a"), edges=(edge("e", "a", "b"),)), "E goes to b, which isn't one of the network's nodes"),
        (drawn(node("a"), edges=(edge("e", "a", "a"),)), "E goes from a node back to the same one"),
        (drawn({"id": "a", "type": "tank", "x": 0, "y": 0}), "Node 1 has no name"),
        (drawn(node("a", x="far")), "Node 1's x isn't a number"),
        ({"format": 2, "nodes": [], "edges": []}, "The network's format is newer than this server knows of"),
        ({"format": 1, "nodes": []}, "The network has no edges"),
        (
            drawn(node("a", inputs={"pressure": {"source": "csv", "rows": [[0, 1]] * 5001}})),
            "A's pressure has more than 5000 rows",
        ),
    ],
)
def test_what_isnt_a_network_is_refused(team, sent, said):
    chief = team.member("chief@x.test", admin=True)
    made = make(team, chief)
    response = save(team, chief, made, sent, 1)
    assert (response.status_code, response.json()["error"]) == (422, "invalid_network")
    assert response.json()["message"].startswith(said)
    assert opened(team, chief, made)["version"] == 1  # nothing saved


def test_a_save_from_an_old_version_is_refused(team):
    chief = team.member("chief@x.test", admin=True)
    ada = team.member("ada@x.test", admin=True)
    made = make(team, chief)
    saved(team, chief, made, FEED, 1)
    response = save(team, ada, made, drawn(), 1)
    assert (response.status_code, response.json()["error"]) == (409, "changed")
    assert (
        response.json()["details"]["version"] == 2
        and response.json()["details"]["updated_by"]["email"] == "chief@x.test"
    )
    assert opened(team, ada, made)["network"] == FEED


def test_saves_amend_a_revision_until_its_someone_elses_named_or_old(team):
    chief = team.member("chief@x.test", admin=True)
    ada = team.member("ada@x.test", admin=True)
    made = make(team, chief)
    saved(team, chief, made, FEED, 1)
    assert history(team, chief, made) == [(1, "chief@x.test", "", None)]  # your own revision takes your saves
    saved(team, ada, made, drawn(), 2)
    assert [each[:2] for each in history(team, chief, made)] == [(2, "ada@x.test"), (1, "chief@x.test")]
    age(team, made, 2, 31)
    saved(team, ada, made, FEED, 3)
    assert [each[0] for each in history(team, chief, made)] == [3, 2, 1]
    named = team.client.patch(f"{API}/networks/{made['id']}/revisions/3", json={"note": "Before the MOV"}, headers=ada)
    assert named.json()["note"] == "Before the MOV"
    saved(team, ada, made, drawn(), 4)
    assert [each[:3] for each in history(team, chief, made)][:2] == [
        (4, "ada@x.test", ""),
        (3, "ada@x.test", "Before the MOV"),
    ]
    saved(team, ada, made, FEED, 5, fresh=True)
    assert history(team, chief, made)[0][0] == 5
    restored = team.client.post(f"{API}/networks/{made['id']}/revisions/2/restore", json={"version": 6}, headers=chief)
    assert restored.status_code == 200, restored.text
    assert restored.json()["network"] == drawn() and restored.json()["revision"] == 6
    assert history(team, chief, made)[0] == (6, "chief@x.test", "", 2)
    kept = team.client.get(f"{API}/networks/{made['id']}/revisions/5", headers=chief).json()
    assert kept["network"] == FEED


def test_one_person_edits_a_network_at_a_time(team):
    chief = team.member("chief@x.test", admin=True)
    ada = team.member("ada@x.test", admin=True)
    made = make(team, chief)
    taken = team.client.post(f"{API}/networks/{made['id']}/lock", headers=chief)
    assert taken.json()["editing"]["by"]["email"] == "chief@x.test"
    refused = team.client.post(f"{API}/networks/{made['id']}/lock", headers=ada)
    assert (refused.status_code, refused.json()["error"]) == (409, "locked")
    refused = save(team, ada, made, FEED, 1)
    assert (refused.status_code, refused.json()["error"]) == (409, "locked")
    assert refused.json()["details"]["editing"]["by"]["email"] == "chief@x.test"
    assert opened(team, ada, made)["version"] == 1  # the refused save took no version
    saved(team, chief, made, FEED, 1)
    age_lock(team, made, 11)  # their editor stopped saying so: it lapses
    assert team.client.post(f"{API}/networks/{made['id']}/lock", headers=ada).status_code == 200
    forced = team.client.post(f"{API}/networks/{made['id']}/lock", json={"force": True}, headers=chief)
    assert forced.json()["editing"]["by"]["email"] == "chief@x.test"
    done = team.client.delete(f"{API}/networks/{made['id']}/lock", headers=chief)
    assert done.json()["editing"] is None


def test_a_duplicate_keeps_its_piper_links_but_not_its_yorg_folder(team):
    chief = team.member("chief@x.test", admin=True)
    ada = team.member("ada@x.test", admin=True)
    stand = team.client.post(f"{API}/folders", json={"name": "Test stand"}, headers=chief).json()
    made = make(team, chief, folder_id=stand["id"], network=FEED)
    changed = team.client.patch(f"{API}/networks/{made['id']}", json={"yorg_folder_id": 12}, headers=chief)
    assert changed.json()["yorg_folder_id"] == 12
    copy = team.client.post(f"{API}/networks/{made['id']}/duplicate", json={}, headers=ada)
    assert copy.status_code == 201, copy.text
    copy = copy.json()
    assert (copy["name"], copy["folder"], copy["version"], copy["revision"]) == ("Feed system copy", "Test stand", 1, 1)
    assert copy["network"] == FEED  # its parts' links to Piper too
    assert copy["yorg_folder_id"] is None and copy["created_by"]["email"] == "ada@x.test"
    named = team.client.post(
        f"{API}/networks/{made['id']}/duplicate", json={"name": "Hotfire", "folder_id": None}, headers=ada
    )
    assert (named.json()["name"], named.json()["folder"]) == ("Hotfire", "")
    assert opened(team, chief, made)["yorg_folder_id"] == 12  # the original keeps its own
    cleared = team.client.patch(f"{API}/networks/{made['id']}", json={"yorg_folder_id": None}, headers=chief)
    assert cleared.json()["yorg_folder_id"] is None


def test_a_networks_runs_are_its_history_new_or_over_the_last_of_their_mode(team):
    chief = team.member("chief@x.test", admin=True)
    ada = team.member("ada@x.test", admin=True)
    made = make(team, chief, network=FEED)
    path = f"{API}/networks/{made['id']}/history"
    run = {"mode": "transient", "length": 2, "dt": 0.01, "rtol": 1e-6, "revision": 1, "steps": 200, "elapsed": 1.5}
    # Nothing to overwrite yet.
    response = team.client.post(path, json={**run, "overwrite": True}, headers=chief)
    assert (response.status_code, response.json()["error"]) == (409, "no_last_run")
    first = team.client.post(path, json={**run, "yorg_dataset_id": 40, "yorg_name": "Feed system run 1"}, headers=chief)
    assert first.status_code == 201, first.text
    assert (first.json()["number"], first.json()["yorg_dataset_id"], first.json()["overwrites"]) == (1, 40, 0)
    # A steady run's values are kept here, never a Yorg test's.
    steady = {**run, "mode": "steady", "values": {"tank.pressure": 2e6, "mov.mass_flow": None}, "yorg_dataset_id": 9}
    second = team.client.post(path, json=steady, headers=ada).json()
    assert (second["number"], second["values"], second["yorg_dataset_id"]) == (2, steady["values"], None)
    # Over the last transient run: its number kept, its results the new ones.
    again = team.client.post(
        path, json={**run, "yorg_dataset_id": 41, "yorg_name": "Feed system run 1", "overwrite": True}, headers=ada
    ).json()
    assert (again["number"], again["yorg_dataset_id"], again["overwrites"], again["ran_by"]["email"]) == (
        1,
        41,
        1,
        "ada@x.test",
    )
    listed = team.client.get(path, headers=chief).json()
    assert [one["number"] for one in listed] == [1, 2]  # the last run first
    assert team.client.delete(f"{path}/2", headers=chief).status_code == 204
    assert [one["number"] for one in team.client.get(path, headers=chief).json()] == [1]
    assert team.client.delete(f"{path}/2", headers=chief).status_code == 404
    bob = team.member("bob@x.test")
    assert team.client.get(path, headers=bob).status_code == 403


def test_networks_are_kept_in_folders(team):
    chief = team.member("chief@x.test", admin=True)
    vespula = team.client.post(f"{API}/folders", json={"name": "Vespula"}, headers=chief).json()
    feed = team.client.post(f"{API}/folders", json={"name": "Feed", "parent_id": vespula["id"]}, headers=chief).json()
    assert feed["path"] == "Vespula/Feed"
    taken = team.client.post(f"{API}/folders", json={"name": "vespula"}, headers=chief)
    assert (taken.status_code, taken.json()["error"]) == (409, "name_taken")
    looped = team.client.patch(f"{API}/folders/{vespula['id']}", json={"parent_id": feed["id"]}, headers=chief)
    assert (looped.status_code, looped.json()["error"]) == (409, "cycle")
    made = make(team, chief)
    moved = team.client.post(
        f"{API}/networks/move", json={"networks": [made["id"]], "folder_id": feed["id"]}, headers=chief
    )
    assert moved.json()[0]["folder"] == "Vespula/Feed"
    full = team.client.delete(f"{API}/folders/{feed['id']}", headers=chief)
    assert (full.status_code, full.json()["error"]) == (409, "not_empty")
    gone = team.client.post(f"{API}/networks/delete", json={"networks": [made["id"]]}, headers=chief).json()[0]
    assert gone["deleted_at"] is not None
    assert team.client.get(f"{API}/networks", headers=chief).json() == []
    assert save(team, chief, made, FEED, 1).json()["error"] == "deleted"
    assert team.client.delete(f"{API}/folders/{feed['id']}", headers=chief).status_code == 204
    back = team.client.post(f"{API}/networks/restore", json={"networks": [made["id"]]}, headers=chief).json()[0]
    assert (back["deleted_at"], back["folder"]) == (None, "Vespula")  # in the folder its folder was in
    names = [each["path"] for each in team.client.get(f"{API}/folders", headers=chief).json()]
    assert names == ["Vespula"]


# --- runs ---------------------------------------------------------------------------------------------------------

PSI = 6894.757293168
ATMOSPHERE = 101325.0


def drain(**run) -> dict:
    """A tank of water at 300 psig draining through an injector to the atmosphere, as FullFlow draws it, with a note
    (which isn't run) and the run's Properties."""
    return drawn(
        node("tank", "tank", "Water tank", settings={"fluid": "Water", "pressure": 300 * PSI + ATMOSPHERE}),
        node("out", "outlet", "Atmosphere", role="boundary"),
        node("heater", "", "Heater", domain="thermal"),
        edges=(edge("inj", "tank", "out", "orifice", "Injector", settings={"cda": 3e-5}),),
        notes=[{"id": "n1", "text": "Drain test", "x": 0, "y": 0}],
        **({"run": run} if run else {}),
    )


def start(team, who, network: dict, series: dict | None = None):
    return team.client.post(f"{API}/runs", json={"network": network, "series": series or {}}, headers=who)


def finished(team, who, run_id: str) -> dict:
    assert team.app.state.runs.wait(run_id, timeout=120) == 0
    response = team.client.get(f"{API}/runs/{run_id}", headers=who)
    assert response.status_code == 200, response.text
    status = response.json()
    assert status["state"] == "done", status
    return status["result"]


def script_text(team, who, network: dict, series: dict | None = None) -> str:
    response = team.client.post(f"{API}/script", json={"network": network, "series": series or {}}, headers=who)
    assert response.status_code == 200, response.text
    return response.json()["script"]


def test_only_admins_run_networks(team):
    bob = team.member("bob@x.test")
    assert start(team, bob, drain()).status_code == 403
    response = team.client.post(f"{API}/script", json={"network": drain()}, headers=bob)
    assert response.status_code == 403


def test_a_steady_run_finds_the_networks_operating_point(team):
    chief = team.member("chief@x.test", admin=True)
    response = start(team, chief, drain(mode="steady", dt=0.01))
    assert response.status_code == 201, response.text
    run_id = response.json()["id"]
    assert team.app.state.runs._runs[run_id].kind == "fullflow"  # it replaces no Yorg run of yours
    result = finished(team, chief, run_id)
    flow = result["series"]["inj.mass_flow"][-1]
    # Water through a CdA of 3e-5 m² at 300 psi: mdot = CdA * sqrt(2 * rho * dp).
    assert flow == pytest.approx(3e-5 * (2 * 998 * 300 * PSI) ** 0.5, rel=0.03)
    assert result["series"]["out.pressure"][-1] == pytest.approx(ATMOSPHERE)


def test_a_transient_run_follows_its_boundary_values_over_its_length(team):
    chief = team.member("chief@x.test", admin=True)
    # The atmosphere's pressure ramps from 0 to 200 psig over the run's half second.
    series = {"out.pressure": {"name": "Back pressure.csv", "t": [0, 0.5], "v": [ATMOSPHERE, ATMOSPHERE + 200 * PSI]}}
    network = drain(mode="transient", length=0.5, dt=0.05, rtol=1e-8)
    text = script_text(team, chief, network, series)
    assert "rtol=1e-08" in text and "Back pressure.csv" in text
    assert text.startswith('"""A FullFlow network as a FullFlow script')
    assert text.startswith('"""A FullFlow network as a FullFlow script')
    response = start(team, chief, network, series)
    assert response.status_code == 201, response.text
    result = finished(team, chief, response.json()["id"])
    assert result["times"][-1] == pytest.approx(0.5)
    back = result["series"]["out.pressure"]
    assert back[0] == pytest.approx(ATMOSPHERE, rel=1e-3) and back[-1] == pytest.approx(
        ATMOSPHERE + 200 * PSI, rel=1e-3
    )
    flows = result["series"]["inj.mass_flow"]
    assert flows[-1] < flows[0]


def unhook(network: dict, end: str) -> dict:
    return {**network, "edges": [{**network["edges"][0], end: None}]}


@pytest.mark.parametrize(
    ("network", "series", "said"),
    [
        (drawn(node("heater", "", domain="thermal")), {}, "There's nothing to run: put fluid parts on the network"),
        (drawn(node("tank", ""), node("out", "outlet")), {}, "Pick TANK's type"),
        (unhook(drain(), "target"), {}, "Connect Injector's outlet to a node"),
        (unhook(drain(), "source"), {}, "Connect Injector's inlet to a node"),
        (
            {**drain(), "edges": [edge("inj", "heater", "out", "orifice", "Injector", settings={"cda": 3e-5})]},
            {},
            "Injector's inlet is connected to Heater, which isn't a fluid node",
        ),
        (drain(), {"inj.cda": {"t": [0], "v": [1e-5]}}, "Injector has no cda to set over time"),
        (drain(), {"heater.pressure": {"t": [0], "v": [1]}}, "A boundary value is for Heater"),
        (drain(), {"out.pressure": {"t": [0, 1], "v": [1]}}, "Atmosphere's pressure has 2 times but 1 values"),
        (drain(), {"out.pressure": {"t": [1, 0], "v": [1, 2]}}, "Atmosphere's pressure: its times have to go up"),
        (drain(length=200, dt=0.0005, mode="transient"), {}, "That's more than 200000 time steps"),
        (drain(dt=5), {}, "The run's dt can't be that"),
    ],
)
def test_what_keeps_a_network_from_running_is_said(team, network, series, said):
    chief = team.member("chief@x.test", admin=True)
    for response in (
        start(team, chief, network, series),
        team.client.post(f"{API}/script", json={"network": network, "series": series}, headers=chief),
    ):
        assert response.status_code == 422, response.text
        assert response.json()["error"] == "unrunnable"
        assert response.json()["message"].startswith(said), response.json()["message"]


def test_a_pressurized_tank_runs_over_time(team):
    """A COPV through a regulator pressing a tank of water, which drains through a valve and an injector: FullFlow's
    checkpoints, which such a run takes, put back what its components hold, the runner's progress among them."""
    chief = team.member("chief@x.test", admin=True)
    network = drawn(
        node("copv", "source", "COPV", settings={"pressure": 31e6}, role="boundary"),
        node("manifold", "gas_junction", "Press manifold"),
        node("tank", "tank", "Water tank", settings={"fluid": "Water", "mode": "ullage", "pressure": 4e6}),
        node("feed", "junction", "Feed manifold"),
        node("out", "outlet", "Chamber", settings={"pressure": 2.4e6}, role="boundary"),
        edges=(
            edge("reg", "copv", "manifold", "regulator", "Regulator"),
            edge("press", "manifold", "tank", "gas_valve", "Press valve"),
            edge("mov", "tank", "feed", "valve", "Main valve", settings={"cda": 1.2e-4}),
            edge("inj", "feed", "out", "orifice", "Injector", settings={"cda": 1.25e-4}),
        ),
        run={"mode": "transient", "length": 0.2, "dt": 0.01},
    )
    response = start(team, chief, network)
    assert response.status_code == 201, response.text
    result = finished(team, chief, response.json()["id"])
    assert result["times"][-1] == pytest.approx(0.2)
    assert result["series"]["inj.mass_flow"][-1] > 0


def test_a_networks_run_reports_what_else_each_part_does(team):
    """Beside what FullFlow solves, a network's run works out the rest for its channels: what each node holds, what
    goes through each edge, and a tank's liquid and ullage gas (FullFlow 5 holds one phase at each node)."""
    chief = team.member("chief@x.test", admin=True)
    network = drawn(
        node("copv", "source", "COPV", settings={"pressure": 31e6}, role="boundary"),
        node("manifold", "gas_junction", "Press manifold"),
        node(
            "tank",
            "tank",
            "Water tank",
            settings={"fluid": "Water", "mode": "ullage", "pressure": 4e6, "volume": 0.05, "liquid_volume": 0.03},
        ),
        node("feed", "junction", "Feed manifold"),
        node("manifold2", "junction", "Injector manifold"),
        node("out", "outlet", "Chamber", settings={"pressure": 2.4e6}, role="boundary"),
        edges=(
            edge("reg", "copv", "manifold", "regulator", "Regulator"),
            edge("press", "manifold", "tank", "gas_valve", "Press valve"),
            edge("mov", "tank", "feed", "valve", "Main valve", settings={"cda": 1.2e-4}),
            edge("feedline", "feed", "manifold2", "line", "Feed line", settings={"diameter": 0.0127, "length": 1.0}),
            edge("inj", "manifold2", "out", "orifice", "Injector", settings={"cda": 1.25e-4}),
        ),
        run={"mode": "transient", "length": 0.1, "dt": 0.01},
    )
    response = start(team, chief, network)
    assert response.status_code == 201, response.text
    series = {key: values[-1] for key, values in finished(team, chief, response.json()["id"])["series"].items()}
    # The tank: its liquid's mass and its gas's, as shares of what it holds; how full it is.
    liquid, gas = series["tank.liquid_mass"], series["tank.gas_mass"]
    assert liquid == pytest.approx(series["tank.liquid_volume"] * series["tank.density"])
    assert gas == pytest.approx((0.05 - series["tank.liquid_volume"]) * series["tank.gas_density"])
    assert series["tank.liquid_fraction"] + series["tank.gas_fraction"] == pytest.approx(1.0)
    assert series["tank.liquid_fraction"] == pytest.approx(liquid / (liquid + gas))
    assert series["tank.fill"] == pytest.approx(series["tank.liquid_volume"] / 0.05)
    assert series["tank.ullage_volume"] == pytest.approx(0.05 - series["tank.liquid_volume"])
    assert 990 < series["tank.density"] < 1000 and series["tank.liquid_temperature"] == pytest.approx(293.15)
    assert series["tank.margin"] == pytest.approx(series["tank.pressure"] - series["tank.vapor_pressure"], rel=1e-6)
    # A junction's liquid, at its pressure; the gas at the supply and the manifold.
    assert series["feed.margin"] == pytest.approx(series["feed.pressure"] - series["feed.vapor_pressure"])
    assert series["copv.density"] > 100 and series["manifold.gas_mass"] > 0
    # Through each edge: its pressures, and its flow by volume; an orifice's CdA as its flow says it is.
    assert series["inj.pressure_drop"] == pytest.approx(series["manifold2.pressure"] - series["out.manifold"])
    assert series["inj.volume_flow"] == pytest.approx(series["inj.mass_flow"] / series["manifold2.density"])
    assert series["inj.effective_cda"] == pytest.approx(1.25e-4, rel=1e-3)
    area = math.pi * 0.0127**2 / 4
    assert series["feedline.velocity"] == pytest.approx(series["feedline.mass_flow"] / (series["feed.density"] * area))
    assert series["feedline.reynolds"] > 1e4
    assert series["reg.inlet_pressure"] == pytest.approx(31e6)
    assert not [key for key in series if key.split(".", 1)[1].startswith("_")]  # reported only to work out the rest


def test_a_transient_runs_results_so_far_are_read_as_it_goes(tmp_path, monkeypatch):
    """The runner writes what a transient run reports as it goes (each step's values once the next step starts,
    thinned to the points a result keeps), and a status asks for the steps since those it has: a line still being
    written waits, and steps from before a checkpoint the run went back to aren't read twice."""
    from yjsp_server.simulation import runner, runs

    class Reading:
        def __init__(self, value):
            self.value = value

    monkeypatch.setattr(runner, "LIVE_RATE", 1e9)  # written at every step, here
    path = tmp_path / "live.jsonl"
    live = runner._Live(path, start=10.0, every=0.02)
    pressure, flow, knob = Reading(0.0), Reading(float("nan")), Reading(1.0)
    for t, iterations in [(0.0, 3), (0.01, 2), (0.02, 4), (0.03, 1), (0.04, 2)]:
        for _ in range(iterations):  # FullFlow's iterations of a step, its states still the last step's at the first
            live(t, {"tank.pressure": pressure, "inj.mass_flow": flow, "inj.cda:knob": knob})
        pressure.value = t * 100  # solved
    read = runs._live(path, 0)
    assert read["names"] == ["tank.pressure", "inj.mass_flow"]
    assert read["rows"] == [[10.0, 0.0, None], [10.02, 2.0, None]]  # 0.04's comes as the next step starts
    with path.open("a") as file:
        file.write("[10.01, 1.0, null]\n[10.04, 4.0, nu")  # a step from before a checkpoint, and one being written
    assert runs._live(path, 1) == {"names": read["names"], "rows": [[10.02, 2.0, None]], "count": 2}
