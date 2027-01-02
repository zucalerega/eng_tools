"""FullFlow, the app: everyone's, but only its analysts run. Its networks, in folders, saved one version at a time,
with their history, who's editing one, and copies."""

import csv
import json
import math
import subprocess
import sys
from datetime import timedelta
from importlib import metadata

import pytest
from sqlalchemy import select

from yjsp_server.fullflow.models import Network, NetworkRevision
from yjsp_server.models import UserStatus
from yjsp_server.simulation.runs import Run

API = "/api/fullflow"


def node(id: str, type: str = "tank", name: str = "", x: float = 0, y: float = 0, **more) -> dict:
    return {"id": id, "type": type, "name": name or id.upper(), "x": x, "y": y, **more}


TUBING = {"diameter": 0.0127, "roughness": 1.5e-6}  # drawn tubing, half an inch inside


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


def test_fullflow_is_everyones(team):
    chief = team.member("chief@x.test", admin=True, analyst=True)
    bob = team.member("bob@x.test")  # neither an admin nor an analyst
    response = team.client.get(f"{API}/about", headers=bob)
    assert (response.status_code, response.json()) == (200, {"fullflow": metadata.version("fullflow")})
    catalog = team.client.get(f"{API}/catalog", headers=bob)
    assert catalog.status_code == 200
    assert {"parts", "liquids", "gases"} <= set(catalog.json())
    made = make(team, chief)
    assert [one["id"] for one in team.client.get(f"{API}/networks", headers=bob).json()] == [made["id"]]
    assert team.client.get(f"{API}/networks/{made['id']}", headers=bob).status_code == 200
    # Bob edits it as anyone does: holds it, saves over it.
    mine = make(team, bob, name="Bob's")
    assert team.client.post(f"{API}/networks/{mine['id']}/duplicate", json={}, headers=bob).status_code == 201
    assert team.client.post(f"{API}/folders", json={"name": "Bob's folder"}, headers=bob).status_code == 201
    # Someone who isn't signed in, or isn't approved yet, still can't.
    assert team.client.get(f"{API}/networks").status_code == 401
    waiting = team.member("wait@x.test", status=UserStatus.PENDING)
    assert team.client.get(f"{API}/networks", headers=waiting).status_code == 403


def test_a_network_is_made_saved_and_listed(team):
    chief = team.member("chief@x.test", admin=True, analyst=True)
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
    chief = team.member("chief@x.test", admin=True, analyst=True)
    made = make(team, chief)
    response = save(team, chief, made, sent, 1)
    assert (response.status_code, response.json()["error"]) == (422, "invalid_network")
    assert response.json()["message"].startswith(said)
    assert opened(team, chief, made)["version"] == 1  # nothing saved


def test_a_save_from_an_old_version_is_refused(team):
    chief = team.member("chief@x.test", admin=True, analyst=True)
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
    chief = team.member("chief@x.test", admin=True, analyst=True)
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
    chief = team.member("chief@x.test", admin=True, analyst=True)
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
    chief = team.member("chief@x.test", admin=True, analyst=True)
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


def test_piper_reads_which_of_a_diagrams_parts_networks_use(team):
    chief = team.member("chief@x.test", admin=True)
    bob = team.member("bob@x.test")
    linked = drawn(
        node("tank", piper={"diagram": 7, "id": "tank", "from": ["p1", "l2"], "taken": {}}),
        node("chamber", "outlet", piper={"diagram": 8, "id": "chamber", "from": ["p9"], "taken": {}}),
        edges=(
            edge("mov", "tank", "chamber", "valve", piper={"diagram": 7, "id": "mov", "from": ["p3", 4, ""]}),
            edge("vent", "tank", "chamber", "orifice", piper="not a link"),
        ),
        piper=[{"diagram": 7}, {"diagram": 8}],
    )
    stand = team.client.post(f"{API}/folders", json={"name": "Test stand"}, headers=chief).json()
    made = make(team, chief, folder_id=stand["id"], network=linked)
    # Connected to it with none of its parts taken yet: listed too, for Piper to open.
    empty = make(team, chief, "Unlinked", network=FEED)
    connected = {"id": empty["id"], "name": "Unlinked", "folder": "", "parts": []}
    uses = team.client.get(f"{API}/piper/7/uses", headers=chief)
    assert uses.status_code == 200, uses.text
    # Only what's a Piper part's or line's id is kept: a number or nothing isn't one.
    assert uses.json() == [
        connected,
        {"id": made["id"], "name": "Feed system", "folder": "Test stand", "parts": ["l2", "p1", "p3"]},
    ]
    assert team.client.get(f"{API}/piper/8/uses", headers=chief).json()[0]["parts"] == ["p9"]
    assert team.client.get(f"{API}/piper/9/uses", headers=chief).json() == []
    # Saved without them, it uses none.
    saved(team, chief, made, drawn(node("tank")), made["version"])
    assert team.client.get(f"{API}/piper/7/uses", headers=chief).json() == [connected]
    # Anyone reads them, as anyone edits Piper's diagrams.
    saved(team, chief, made, linked, made["version"] + 1)
    uses = team.client.get(f"{API}/piper/7/uses", headers=bob).json()
    assert [one["id"] for one in uses] == [made["id"], empty["id"]]


def test_piper_lists_a_network_connected_to_a_diagram_with_no_parts_of_it(team):
    chief = team.member("chief@x.test", admin=True)
    connected = drawn(node("tank"), piper=[{"diagram": 7, "name": "Feed", "version": 1}, "not a diagram"])
    made = make(team, chief, network=connected)
    path = f"{API}/piper/7/uses"
    use = {"id": made["id"], "name": "Feed system", "folder": "", "parts": []}
    assert team.client.get(path, headers=chief).json() == [use]
    # One saved before those were noted is read itself.
    with team.app.state.sessionmaker() as db:
        kept = db.get(Network, made["id"])
        kept.summary = {**kept.summary, "piper": 1, "piper_uses": {}}
        db.commit()
    assert team.client.get(path, headers=chief).json() == [use]


def test_vault_reads_which_networks_solids_are_linked_to_a_file(team):
    chief = team.member("chief@x.test", admin=True)
    bob = team.member("bob@x.test")
    linked = drawn(
        node("a", "solid", "Injector", domain="thermal", vault={"file": 7, "taken": {}}),
        node("b", "solid", "Spare", domain="thermal", vault={"file": 7, "taken": {}}),
        node("c", "solid", "Wall", domain="thermal", vault={"file": True}),
    )
    made = make(team, chief, network=linked)
    make(team, chief, "Unlinked", network=FEED)
    uses = team.client.get(f"{API}/vault/7/uses", headers=bob)
    assert uses.status_code == 200, uses.text
    assert uses.json() == [{"id": made["id"], "name": "Feed system", "folder": "", "solids": ["Injector", "Spare"]}]
    assert team.client.get(f"{API}/vault/1/uses", headers=bob).json() == []
    # Saved without them, it uses none.
    saved(team, chief, made, FEED, made["version"])
    assert team.client.get(f"{API}/vault/7/uses", headers=bob).json() == []


def test_a_networks_runs_are_its_history_new_or_over_the_last_of_their_mode(team):
    chief = team.member("chief@x.test", admin=True, analyst=True)
    ada = team.member("ada@x.test", analyst=True)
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
    # Anyone reads a network's runs; only analysts, who run, record one.
    bob = team.member("bob@x.test")
    assert team.client.get(path, headers=bob).status_code == 200
    refused = team.client.post(path, json=run, headers=bob)
    assert (refused.status_code, refused.json()["error"]) == (403, "fullflow_analysts_only")


def test_networks_are_kept_in_folders(team):
    chief = team.member("chief@x.test", admin=True, analyst=True)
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
        node("heater", "", "Heater", domain="electrical"),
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


def test_only_analysts_run_networks(team):
    bob = team.member("bob@x.test")
    chief = team.member("chief@x.test", admin=True)  # an admin, but no analyst
    for who in (bob, chief):
        refused = start(team, who, drain())
        assert (refused.status_code, refused.json()["error"]) == (403, "fullflow_analysts_only")
        assert refused.json()["message"] == "Only FullFlow's analysts run networks: ask an admin"
        fit = team.client.post(f"{API}/fits", json={"network": drain(), "knobs": []}, headers=who)
        assert (fit.status_code, fit.json()["error"]) == (403, "fullflow_analysts_only")
        # Its script is anyone's: it runs nowhere on the server.
        response = team.client.post(f"{API}/script", json={"network": drain()}, headers=who)
        assert response.status_code == 200, response.text
    assert not team.app.state.runs._runs
    # An admin makes bob an analyst (Admin > Vault Access), and he runs.
    made = team.client.patch(f"/api/users/{team.ids['bob@x.test']}", json={"is_analyst": True}, headers=chief)
    assert (made.status_code, made.json()["is_analyst"], made.json()["is_admin"]) == (200, True, False)
    response = start(team, bob, drain(mode="steady", dt=0.01))
    assert response.status_code == 201, response.text
    finished(team, bob, response.json()["id"])


def test_an_analyst_runs_or_fits_one_at_a_time(team, tmp_path):
    ada = team.member("ada@x.test", analyst=True)
    runs = team.app.state.runs
    # Ada's fit, still going (a process that waits, standing for it).
    waits = subprocess.Popen([sys.executable, "-c", "import time; time.sleep(120)"], start_new_session=True)
    going = Run("ada-fit", team.ids["ada@x.test"], "fullflow-fit", tmp_path, waits, runs.clock(), 1.0, 1800.0)
    runs._runs[going.id] = going
    try:
        refused = start(team, ada, drain(mode="steady", dt=0.01))
        assert (refused.status_code, refused.json()["error"]) == (409, "one_at_a_time")
        assert refused.json()["message"] == "Your fit is still going: stop it, or wait for it to finish"
        # Someone else's fit holds back no one else's run.
        cy = team.member("cy@x.test", analyst=True)
        other = start(team, cy, drain(mode="steady", dt=0.01))
        assert other.status_code == 201, other.text
        finished(team, cy, other.json()["id"])
    finally:
        runs.cancel(going.id, team.ids["ada@x.test"])
    response = start(team, ada, drain(mode="steady", dt=0.01))
    assert response.status_code == 201, response.text
    finished(team, ada, response.json()["id"])


def test_a_steady_run_finds_the_networks_operating_point(team):
    chief = team.member("chief@x.test", admin=True, analyst=True)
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
    chief = team.member("chief@x.test", admin=True, analyst=True)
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
        (
            drawn(node("heater", "", domain="electrical")),
            {},
            "There's nothing to run: put fluid or solid parts on the network",
        ),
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
    chief = team.member("chief@x.test", admin=True, analyst=True)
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
    chief = team.member("chief@x.test", admin=True, analyst=True)
    network = drawn(
        node("copv", "source", "COPV", settings={"pressure": 31e6}, role="boundary"),
        node("manifold", "gas_junction", "Press manifold"),
        node("tank", "tank", "Water tank", settings={"fluid": "Water", "mode": "ullage", "pressure": 4e6}),
        node("feed", "junction", "Feed manifold"),
        node("out", "outlet", "Chamber", settings={"pressure": 2.4e6}, role="boundary"),
        edges=(
            edge("reg", "copv", "manifold", "regulator", "Regulator", settings={"cda": 1e-5}),
            edge("press", "manifold", "tank", "gas_valve", "Press valve", settings={"cda": 1e-5}),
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
    chief = team.member("chief@x.test", admin=True, analyst=True)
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
            edge("reg", "copv", "manifold", "regulator", "Regulator", settings={"cda": 1e-5}),
            edge("press", "manifold", "tank", "gas_valve", "Press valve", settings={"cda": 1e-5}),
            edge("mov", "tank", "feed", "valve", "Main valve", settings={"cda": 1.2e-4}),
            edge("feedline", "feed", "manifold2", "line", "Feed line", settings={**TUBING, "length": 1.0}),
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


def test_a_run_starts_where_its_nodes_start_far_apart(team):
    """A press manifold starting at the atmosphere beside a tank's 4 MPa ullage, which a line drains: FullFlow's first
    time step, which it takes once to find how fast everything starts to change and doesn't retry shorter, can't
    settle a start that far off, so the run takes its first time step in shorter ones, and says so."""
    chief = team.member("chief@x.test", admin=True, analyst=True)
    network = drawn(
        node("copv", "source", "COPV", settings={"pressure": 20e6}, role="boundary"),
        node("manifold", "gas_junction", "Press manifold", settings={"pressure": ATMOSPHERE}),
        node("tank", "tank", "Water tank", settings={"fluid": "Water", "mode": "ullage", "pressure": 4e6}),
        node("out", "outlet", "Chamber", settings={"pressure": 2e6}, role="boundary"),
        edges=(
            edge("orifice", "copv", "manifold", "gas_orifice", "Press orifice", settings={"cda": 1e-5}),
            edge("press", "manifold", "tank", "gas_orifice", "Press line", settings={"cda": 1e-5}),
            edge("feed", "tank", "out", "line", "Feed line", settings={**TUBING, "length": 1.0}),
        ),
        run={"mode": "transient", "length": 0.1, "dt": 0.01},
    )
    response = start(team, chief, network)
    assert response.status_code == 201, response.text
    result = finished(team, chief, response.json()["id"])
    assert result["times"][0] == pytest.approx(0.0) and result["times"][-1] == pytest.approx(0.1)
    assert all(later > earlier for earlier, later in zip(result["times"], result["times"][1:], strict=False))
    assert result["series"]["feed.mass_flow"][-1] > 0


# --- measured by a test, anchored, fitted ---------------------------------------------------------------------------


def through(**run) -> dict:
    """Water from a tank at 300 psig through a main valve to a feed manifold, then an injector to the atmosphere."""
    return drawn(
        node("tank", "tank", "Water tank", settings={"fluid": "Water", "pressure": 300 * PSI + ATMOSPHERE}),
        node("feed", "junction", "Feed manifold"),
        node("out", "outlet", "Atmosphere", role="boundary"),
        edges=(
            edge("mov", "tank", "feed", "valve", "Main valve", settings={"cda": 6e-5}),
            edge("inj", "feed", "out", "orifice", "Injector", settings={"cda": 3e-5}),
        ),
        run=run or {"mode": "steady", "dt": 0.01},
    )


def constant(value: float, name: str = "Hot fire 3: FM-1", length: float = 1.0) -> dict:
    return {"name": name, "t": [0.0, length], "v": [value, value]}


def ran(team, who, network: dict, series: dict, anchors: list | None = None, path: str = "runs", **more) -> dict:
    body = {"network": network, "series": series, "anchors": anchors or [], **more}
    response = team.client.post(f"{API}/{path}", json=body, headers=who)
    assert response.status_code == 201, response.text
    return finished(team, who, response.json()["id"])


def refused(team, who, network: dict, series: dict, anchors: list, said: str) -> None:
    body = {"network": network, "series": series, "anchors": anchors}
    response = team.client.post(f"{API}/runs", json=body, headers=who)
    assert response.status_code == 422, response.text
    assert response.json()["error"] == "unrunnable"
    assert said in response.json()["message"], response.json()["message"]


def test_an_edge_anchored_to_its_measured_flow_finds_its_cda(team):
    """The injector's flow, measured, holds the model to it: FullFlow moves the injector's CdA in each step until its
    flow is what was measured. Measured but not anchored, the feed manifold's pressure is only compared."""
    chief = team.member("chief@x.test", admin=True, analyst=True)
    plain = ran(team, chief, through(), {})
    flow = plain["series"]["inj.mass_flow"][-1]
    series = {"inj.flow": constant(0.8 * flow), "feed.pressure": constant(200 * PSI + ATMOSPHERE, "PT-2")}
    result = ran(team, chief, through(), series, [{"part": "inj", "link": "flow"}])
    assert result["series"]["inj.mass_flow"][-1] == pytest.approx(0.8 * flow, rel=1e-3)
    (found,) = result["anchors"]
    assert (found["part"], found["key"], found["sensor"], found["link"]) == ("inj", "cda", "inj", "flow")
    assert found["value"] < 3e-5 and found["start"] == pytest.approx(3e-5)
    assert result["anchored"]["inj.cda"][-1] == pytest.approx(found["value"], rel=1e-6)


def test_an_edge_anchored_to_its_measured_pressure_drop_finds_its_cda(team):
    """A ΔP (a ΔP transducer's, or two pressure transducers' difference, as the web app sends it) holds an edge's ΔP:
    the main valve's CdA moves until the drop across it is what was measured."""
    chief = team.member("chief@x.test", admin=True, analyst=True)
    drop = 40 * PSI
    result = ran(
        team,
        chief,
        through(),
        {"mov.pressure_drop": constant(drop, "DP-1")},
        [{"part": "mov", "link": "pressure_drop"}],
    )
    tank, feed = result["series"]["tank.pressure"][-1], result["series"]["feed.pressure"][-1]
    assert tank - feed == pytest.approx(drop, rel=1e-3)
    assert result["series"]["mov.pressure_drop"][-1] == pytest.approx(drop, rel=1e-3)
    assert result["anchors"][0]["key"] == "cda"


def test_a_lines_anchor_moves_its_fittings_k(team):
    chief = team.member("chief@x.test", admin=True, analyst=True)
    network = through()
    network["edges"][0] = edge("mov", "tank", "feed", "line", "Feed line", settings={**TUBING, "length": 1.0})
    plain = ran(team, chief, network, {})
    flow = plain["series"]["mov.mass_flow"][-1]
    result = ran(team, chief, network, {"mov.flow": constant(0.7 * flow)}, [{"part": "mov", "link": "flow"}])
    assert result["anchors"][0]["key"] == "loss_coefficient"
    assert result["anchors"][0]["value"] > 0
    assert result["series"]["mov.mass_flow"][-1] == pytest.approx(0.7 * flow, rel=1e-3)


def test_a_node_anchored_to_its_measured_pressure_is_pinned_to_it(team):
    """The feed manifold's pressure, anchored, is held to what was measured, as a boundary's is: the valve and the
    injector each flow as that pressure says, and what flows in no longer has to flow out."""
    chief = team.member("chief@x.test", admin=True, analyst=True)
    held = 120 * PSI + ATMOSPHERE
    network = through(mode="transient", length=0.2, dt=0.02)
    series = {"feed.pressure": {"name": "PT-2", "t": [0.0, 0.2], "v": [held, held + 20 * PSI]}}
    text = script_text(team, chief, network, series) if False else None
    response = team.client.post(
        f"{API}/script",
        json={"network": network, "series": series, "anchors": [{"part": "feed", "link": "pressure"}]},
        headers=chief,
    )
    assert response.status_code == 200, response.text
    assert "held to what was measured" in response.json()["script"]
    del text
    result = ran(team, chief, network, series, [{"part": "feed", "link": "pressure"}])
    pressures = result["series"]["feed.pressure"]
    assert pressures[0] == pytest.approx(held, rel=1e-6) and pressures[-1] == pytest.approx(held + 20 * PSI, rel=1e-3)
    assert result["series"]["mov.mass_flow"][-1] != pytest.approx(result["series"]["inj.mass_flow"][-1], rel=1e-2)


@pytest.mark.parametrize(
    ("series", "anchors", "said"),
    [
        ({}, [{"part": "inj", "link": "flow"}], "Pick the channel Injector's flow meter is measured by"),
        (
            {"inj.flow": constant(1.0), "inj.pressure_drop": constant(1e5)},
            [{"part": "inj", "link": "flow"}, {"part": "inj", "link": "pressure_drop"}],
            "Anchor Injector's flow or its ΔP, not both",
        ),
        (
            {"inj.flow": constant(1.0), "mov.flow": constant(1.0)},
            [{"part": "inj", "link": "flow"}, {"part": "mov", "link": "flow"}],
            "Every flow through Feed manifold is anchored",
        ),
        (
            {"feed.temperature": constant(300.0, "TC-1")},
            [{"part": "feed", "link": "temperature"}],
            "Feed manifold's temperature can't be held",
        ),
        (
            {"inj.flow": constant(1.0)},
            [{"part": "inj", "link": "flow", "start": 0.5, "end": 0.2}],
            "ends before it starts",
        ),
    ],
)
def test_anchors_that_cant_hold_are_refused(team, series, anchors, said):
    chief = team.member("chief@x.test", admin=True, analyst=True)
    refused(team, chief, through(mode="transient", length=1.0, dt=0.05), series, anchors, said)


def test_a_drop_held_at_both_ends_and_a_gas_temperature_alone_are_refused(team):
    chief = team.member("chief@x.test", admin=True, analyst=True)
    refused(
        team,
        chief,
        drain(mode="steady", dt=0.01),
        {"inj.pressure_drop": constant(1e5)},
        [{"part": "inj", "link": "pressure_drop"}],
        "Injector's ΔP is held by the pressures at both its ends",
    )
    network = drawn(
        node("copv", "source", "COPV", settings={"pressure": 20e6}, role="boundary"),
        node("manifold", "gas_junction", "Press manifold", settings={"pressure": 4e6}),
        node("out", "outlet", "Outside", role="boundary"),
        edges=(
            edge("in", "copv", "manifold", "gas_orifice", "Bleed in", settings={"cda": 1e-5}),
            edge("v", "manifold", "out", "gas_orifice", "Vent", settings={"cda": 1e-5}),
        ),
        run={"mode": "transient", "length": 0.1, "dt": 0.01},
    )
    refused(
        team,
        chief,
        network,
        {"manifold.temperature": constant(280.0, "TC-1")},
        [{"part": "manifold", "link": "temperature"}],
        "Anchor Press manifold's pressure too",
    )


def test_a_fit_turns_knobs_until_the_network_matches_what_was_measured(team):
    """The injector's CdA, fitted to its measured flow (a steady run, each try one operating point): the fit finds the
    CdA that flows it, and its best run is the result."""
    chief = team.member("chief@x.test", admin=True, analyst=True)
    truth = through()
    truth["edges"][1]["settings"] = {"cda": 2e-5}
    flow = ran(team, chief, truth, {})["series"]["inj.mass_flow"][-1]
    result = ran(
        team, chief, through(), {"inj.flow": constant(flow)}, path="fits", knobs=[{"part": "inj", "key": "cda"}]
    )
    (knob,) = result["fit"]["knobs"]
    assert (knob["part"], knob["key"], knob["start"]) == ("inj", "cda", pytest.approx(3e-5))
    assert knob["value"] == pytest.approx(2e-5, rel=0.02)
    assert result["fit"]["compared"][0]["output"] == "inj.mass_flow"
    assert result["series"]["inj.mass_flow"][-1] == pytest.approx(flow, rel=0.02)


def test_a_fit_needs_something_measured_it_isnt_anchored_to(team):
    chief = team.member("chief@x.test", admin=True, analyst=True)
    body = {
        "network": through(),
        "series": {"inj.flow": constant(1.0)},
        "anchors": [{"part": "inj", "link": "flow"}],
        "knobs": [{"part": "mov", "key": "cda"}],
    }
    response = team.client.post(f"{API}/fits", json=body, headers=chief)
    assert response.status_code == 422, response.text
    assert response.json()["message"].startswith("Nothing measured is left to fit to")
    body["knobs"] = [{"part": "inj", "key": "cda"}]
    response = team.client.post(f"{API}/fits", json=body, headers=chief)
    assert response.json()["message"] == "Injector's CdA is anchored, so it can't be fitted too"


def test_a_runs_history_keeps_its_test_and_what_it_found(team):
    chief = team.member("chief@x.test", admin=True, analyst=True)
    network = make(team, chief)
    body = {
        "mode": "steady",
        "length": 0.01,
        "dt": 0.01,
        "rtol": 1e-6,
        "revision": 1,
        "values": {"inj.mass_flow": 1.2},
        "method": "fit",
        "test_name": "Hot fire 3",
        "details": {
            "found": [{"part": "inj", "key": "cda", "value": 2e-5, "start": 3e-5, "how": "fit"}],
            "errors": [{"name": "Injector · Mass flow", "rms": 0.01}],
        },
    }
    response = team.client.post(f"{API}/networks/{network['id']}/history", json=body, headers=chief)
    assert response.status_code == 201, response.text
    (kept,) = team.client.get(f"{API}/networks/{network['id']}/history", headers=chief).json()
    assert (kept["method"], kept["test_name"]) == ("fit", "Hot fire 3")
    assert kept["details"]["found"][0]["value"] == 2e-5 and kept["details"]["errors"][0]["rms"] == 0.01


# --- gases, liquids, and materials: FullFlow's and the team's, and what a node holds ----------------------------

WATER_N2 = {"basis": "volume", "rows": [{"fluid": "liquid:Water", "x": 0.75}, {"fluid": "gas:Nitrogen", "x": 0.25}]}


def library(team, who) -> dict:
    response = team.client.get(f"{API}/library", headers=who)
    assert response.status_code == 200, response.text
    return response.json()


def add(team, who, kind: str, name: str, properties: dict):
    return team.client.post(f"{API}/library", json={"kind": kind, "name": name, "properties": properties}, headers=who)


def added(team, who, kind: str, name: str, properties: dict) -> dict:
    response = add(team, who, kind, name, properties)
    assert response.status_code == 201, response.text
    return response.json()


STEEL = {
    "density": 7900,
    "ultimate_strength": 5.0e8,
    "yield_strength": 2.1e8,
    "specific_heat": {"value": 500},
    "conductivity": {"rows": [[300, 16], [600, 20]], "file": "k.csv"},
}


def test_fullflows_database_lists_its_gases_liquids_and_materials(team):
    chief = team.member("chief@x.test", admin=True, analyst=True)
    found = library(team, chief)
    gases = {gas["name"]: gas for gas in found["database"]["gases"]}
    assert gases["Helium"]["gamma"] == pytest.approx(5 / 3, rel=1e-3)
    assert gases["Nitrogen"]["molar_mass"] == pytest.approx(28.01, rel=1e-3)  # kg/kmol
    assert "RP-1" in [liquid["label"] for liquid in found["database"]["liquids"]]
    assert "Custom" not in [liquid["name"] for liquid in found["database"]["liquids"]]
    inconel = next(one for one in found["database"]["materials"] if one["name"] == "Inconel 718")
    assert inconel["density"] == pytest.approx(8190, rel=0.01)
    assert found["entries"] == [] and found["can_delete"] is True


def test_thermoprops_wrong_specific_heats_are_corrected_wherever_theyre_read(team):
    chief = team.member("chief@x.test", admin=True, analyst=True)
    materials = {one["name"]: one for one in library(team, chief)["database"]["materials"]}
    assert materials["Aluminum 7075"]["specific_heat"] == pytest.approx(954, abs=5)  # ThermoProp's: 15
    assert materials["Stainless Steel 304"]["specific_heat"] == pytest.approx(508, abs=5)  # ThermoProp's: 297
    assert "NASA" in materials["Aluminum 7075"]["corrected"] and materials["Inconel 718"]["corrected"] is None
    assert library_material("material:Aluminum 7075", 77.0)["specific_heat"] == pytest.approx(347, abs=5)
    assert library_material("material:Stainless Steel 304", 80.0)["specific_heat"] == pytest.approx(215.3)
    assert library_material("material:Stainless Steel 304", 1000.0)["specific_heat"] == pytest.approx(604, abs=1)
    assert library_material("material:Aluminum 7075", 400.0)["density"] == pytest.approx(2810, rel=0.01)


def test_the_teams_entries_are_added_changed_and_deleted(team):
    chief = team.member("chief@x.test", admin=True, analyst=True)
    kero = added(team, chief, "liquid", "Jet-A", {"density": 800, "vapor_pressure": 1000})
    added(team, chief, "gas", "Argon mix", {"gamma": 1.6, "molar_mass": 38})
    steel = added(team, chief, "material", "A36 steel", STEEL)
    assert steel["properties"]["conductivity"] == {"value": None, "rows": [[300, 16], [600, 20]], "file": "k.csv"}
    assert [(one["kind"], one["name"]) for one in library(team, chief)["entries"]] == [
        ("gas", "Argon mix"),
        ("liquid", "Jet-A"),
        ("material", "A36 steel"),
    ]
    changed = team.client.patch(
        f"{API}/library/{kero['id']}",
        json={"name": "Jet A", "properties": {"density": 810, "vapor_pressure": 900}},
        headers=chief,
    )
    assert changed.status_code == 200, changed.text
    assert (changed.json()["name"], changed.json()["properties"]["density"]) == ("Jet A", 810)
    assert team.client.delete(f"{API}/library/{kero['id']}", headers=chief).status_code == 204
    gone = team.client.patch(f"{API}/library/{kero['id']}", json={"name": "Again"}, headers=chief)
    assert gone.status_code == 404


def test_everyone_reaches_the_library(team):
    bob = team.member("bob@x.test")
    response = team.client.get(f"{API}/library", headers=bob)
    assert (response.status_code, response.json()["can_delete"]) == (200, False)


@pytest.mark.parametrize(
    ("kind", "name", "properties", "code", "said"),
    [
        ("gas", "Helium", {"gamma": 1.6, "molar_mass": 4}, "library_name_taken", "FullFlow already has a gas"),
        ("liquid", "rp-1", {"density": 800, "vapor_pressure": 0}, "library_name_taken", "FullFlow already has"),
        ("material", "inconel 718", STEEL, "library_name_taken", "FullFlow already has a material"),
        ("gas", "Heavy", {"gamma": 0.9, "molar_mass": 4}, "invalid_library_entry", "Its gamma"),
        ("liquid", "Mud", {"density": 800}, "invalid_library_entry", "Its vapor pressure"),
        (
            "material",
            "Odd",
            {**STEEL, "specific_heat": {"rows": [[600, 1], [300, 2]]}},
            "invalid_library_entry",
            "Its specific heat: its temperatures have to go up",
        ),
        (
            "material",
            "Odd",
            {**STEEL, "conductivity": {}},
            "invalid_library_entry",
            "Its conductivity: give a value, or rows",
        ),
    ],
)
def test_what_an_entry_cant_be_is_said(team, kind, name, properties, code, said):
    chief = team.member("chief@x.test", admin=True, analyst=True)
    response = add(team, chief, kind, name, properties)
    assert response.json()["error"] == code, response.text
    assert said in response.json()["message"]


def test_two_of_a_kind_cant_share_a_name(team):
    chief = team.member("chief@x.test", admin=True, analyst=True)
    added(team, chief, "liquid", "Jet-A", {"density": 800, "vapor_pressure": 1000})
    response = add(team, chief, "liquid", "jet-a", {"density": 800, "vapor_pressure": 1000})
    assert (response.status_code, response.json()["error"]) == (409, "library_name_taken")
    assert add(team, chief, "gas", "Jet-A", {"gamma": 1.4, "molar_mass": 29}).status_code == 201


# --- what a node holds, as a run takes it -------------------------------------------------------------------------


def tank(mix: dict, **settings) -> dict:
    """A tank of what it holds, at 300 psia, draining through an injector to the atmosphere."""
    return drawn(
        node(
            "tank",
            "tank",
            "Tank",
            mix=mix,
            settings={"mode": "ullage", "volume": 0.02, "pressure": 300 * PSI, "temperature": 293.15, **settings},
        ),
        node(
            "out",
            "outlet",
            "Atmosphere",
            role="boundary",
            mix={"basis": "mass", "rows": [{"fluid": "gas:Air", "x": 1}]},
        ),
        edges=(edge("inj", "tank", "out", "orifice", "Injector", settings={"cda": 3e-5}),),
        run={"mode": "transient", "length": 0.05, "dt": 0.01},
    )


def test_a_tanks_fractions_by_volume_fill_its_liquid_at_the_start(team):
    chief = team.member("chief@x.test", admin=True, analyst=True)
    script = script_text(team, chief, tank(WATER_N2))
    assert "0.015" in script  # 3/4 of its 0.02 m³
    assert "'Water'" in script and "'Nitrogen'" in script


def test_a_tanks_fractions_by_mass_go_through_each_ones_density(team):
    chief = team.member("chief@x.test", admin=True, analyst=True)
    by_mass = {"basis": "mass", "rows": [{"fluid": "liquid:Water", "x": 0.99}, {"fluid": "gas:Nitrogen", "x": 0.01}]}
    script = script_text(team, chief, tank(by_mass))
    # 0.99 kg of water (998 kg/m³) to 0.01 kg of nitrogen at 300 psia, 20 °C (~23.9 kg/m³): the water fills ~70%.
    rho_gas = 300 * PSI * 0.0280134 / (8.314462 * 293.15)
    expected = 0.02 * (0.99 / 998.2) / (0.99 / 998.2 + 0.01 / rho_gas)
    assert f"{expected:.3f}"[:5] in script


def test_a_user_defined_liquid_runs_as_fullflows_custom_one(team):
    chief = team.member("chief@x.test", admin=True, analyst=True)
    jet = added(team, chief, "liquid", "Jet-A", {"density": 804.5, "vapor_pressure": 1234.0})
    mix = {"basis": "volume", "rows": [{"fluid": f"user:{jet['id']}", "x": 0.5}, {"fluid": "gas:Helium", "x": 0.5}]}
    script = script_text(team, chief, tank(mix))
    assert "804.5" in script and "1234" in script and "'Helium'" in script


@pytest.mark.parametrize(
    ("rows", "said"),
    [
        ([], "Pick what Tank holds"),
        ([{"fluid": "", "x": 1}], "Pick each fluid in Tank's concentration"),
        ([{"fluid": "liquid:Water", "x": None}], "Give each fluid in Tank's concentration a fraction"),
        ([{"fluid": "liquid:Water", "x": 0.5}, {"fluid": "gas:Nitrogen", "x": 0.4}], "adds up to 0.9"),
        (
            [
                {"fluid": "liquid:Water", "x": 0.5},
                {"fluid": "gas:Nitrogen", "x": 0.25},
                {"fluid": "gas:Helium", "x": 0.25},
            ],
            "Tank holds a mix of gases",
        ),
        ([{"fluid": "liquid:Water", "x": 0.5}, {"fluid": "liquid:Ethanol", "x": 0.5}], "Tank holds two liquids"),
        ([{"fluid": "user:999", "x": 1}], "Tank holds a fluid that's gone"),
        ([{"fluid": "liquid:Water", "x": 1}], "Tank holds no gas, so it has no ullage"),
    ],
)
def test_what_a_node_cant_hold_is_said(team, rows, said):
    chief = team.member("chief@x.test", admin=True, analyst=True)
    response = start(team, chief, tank({"basis": "volume", "rows": rows}))
    assert (response.status_code, response.json()["error"]) == (422, "unrunnable"), response.text
    assert said in response.json()["message"]


def test_a_user_defined_gas_isnt_run_yet(team):
    chief = team.member("chief@x.test", admin=True, analyst=True)
    argon = added(team, chief, "gas", "Argon mix", {"gamma": 1.6, "molar_mass": 38})
    mix = {"basis": "volume", "rows": [{"fluid": "liquid:Water", "x": 0.5}, {"fluid": f"user:{argon['id']}", "x": 0.5}]}
    response = start(team, chief, tank(mix))
    assert "Argon mix, a user-defined gas: FullFlow doesn't run those yet" in response.json()["message"]


def test_every_fluid_node_keeps_a_volume_pressure_and_temperature_its_part_reads_as_it_can(team):
    """A junction's starting pressure is worked out from those around it, and a boundary has no volume: the settings
    every fluid node has that the part it runs as doesn't read are let go, not refused."""
    chief = team.member("chief@x.test", admin=True, analyst=True)
    water = {"basis": "mass", "rows": [{"fluid": "liquid:Water", "x": 1}]}
    held = {"volume": 0.001, "pressure": 300 * PSI, "temperature": 293.15}
    network = drawn(
        node("tank", "tank", "Water tank", role="boundary", mix=water, settings={"mode": "fixed", **held}),
        node("feed", "junction", "Feed", mix=water, settings=held),
        node("out", "outlet", "Atmosphere", role="boundary", mix=water, settings={**held, "pressure": ATMOSPHERE}),
        edges=(
            edge("mov", "tank", "feed", "valve", "MOV", settings={"cda": 1e-4}),
            edge("inj", "feed", "out", "orifice", "Injector", settings={"cda": 3e-5}),
        ),
        run={"mode": "steady", "dt": 0.01},
    )
    response = start(team, chief, network)
    assert response.status_code == 201, response.text
    assert finished(team, chief, response.json()["id"])["series"]["inj.mass_flow"][-1] > 0


# --- every node alike, flow either way, and nothing assumed unsaid -----------------------------------------------------

HOLDS_NITROGEN = {"basis": "mass", "rows": [{"fluid": "gas:Nitrogen", "x": 1}]}
HOLDS_WATER = {"basis": "mass", "rows": [{"fluid": "liquid:Water", "x": 1}]}
HOLDS_OXYGEN = {"basis": "mass", "rows": [{"fluid": "liquid:Oxygen", "x": 1}]}


def vented(
    kind: str = "gas_valve", pressure: float = 3e6, temperature: float = 300.0, drawn_back=False, **more
) -> dict:
    """A 1 L bottle of nitrogen at the atmosphere, 300 K, connected to a boundary above its pressure: drawn from the
    bottle to the boundary, or (drawn_back) from the boundary to the bottle."""
    bottle = node("bottle", "gas_junction", "Bottle", role="interior", mix=HOLDS_NITROGEN)
    vent = node("vent", "source" if drawn_back else "outlet", "Vent", role="boundary", mix=HOLDS_NITROGEN)
    bottle["settings"] = {"volume": 1e-3, "pressure": ATMOSPHERE, "temperature": 300.0}
    vent["settings"] = {"pressure": pressure, "temperature": temperature}
    ends = ("vent", "bottle") if drawn_back else ("bottle", "vent")
    return drawn(
        bottle,
        vent,
        edges=(edge("v", *ends, kind, "Vent valve", settings={"cda": 1e-6, **more}),),
        run={"mode": "transient", "length": 0.5, "dt": 0.01},
    )


def test_gas_flows_back_from_a_boundary_at_its_temperature(team):
    """A boundary above what's upstream of it flows back, at its own temperature (once a hidden 293 K, and only through
    a valve set to let it), whichever way the edge is drawn: the flow goes as 1/√T, and the bottle fills hotter."""
    chief = team.member("chief@x.test", admin=True, analyst=True)
    cold, hot, back = (
        ran(team, chief, vented(temperature=t, drawn_back=way), {})["series"]
        for t, way in ((300.0, False), (600.0, False), (600.0, True))
    )
    assert cold["v.mass_flow"][-1] < 0
    # At 3 MPa and 300 K, choked nitrogen: CdA P √(γ/(RT)) (2/(γ + 1))^((γ + 1)/(2(γ − 1))), ideal, within a few %.
    assert -cold["v.mass_flow"][-1] == pytest.approx(1e-6 * 3e6 * 0.6847 / (296.8 * 300.0) ** 0.5, rel=0.03)
    assert hot["v.mass_flow"][-1] / cold["v.mass_flow"][-1] == pytest.approx(0.5**0.5, rel=0.03)
    # Filling from a supply at T, a bottle with no heat in or out heads for γT.
    assert 300.0 < cold["bottle.temperature"][-1] < 1.45 * 300.0
    assert 600.0 < hot["bottle.temperature"][-1] < 1.45 * 600.0
    assert back["v.mass_flow"][-1] == pytest.approx(-hot["v.mass_flow"][-1], rel=1e-6)
    assert back["bottle.temperature"][-1] == pytest.approx(hot["bottle.temperature"][-1], rel=1e-6)
    assert hot["vent.temperature"][-1] == 600.0


def test_a_boundarys_temperature_follows_a_series_whatever_it_runs_as(team):
    chief = team.member("chief@x.test", admin=True, analyst=True)
    series = {"vent.temperature": {"name": "Vent TC", "t": [0, 0.5], "v": [300.0, 900.0]}}
    for drawn_back in (False, True):
        result = ran(team, chief, vented(drawn_back=drawn_back), series)["series"]
        assert result["vent.temperature"][-1] == pytest.approx(900.0)
        flows = [abs(one) for one in result["v.mass_flow"]]
        assert flows[-1] / flows[1] == pytest.approx((300 / 900) ** 0.5, rel=0.05)


@pytest.mark.parametrize(
    ("kind", "more"), [("gas_valve", {}), ("regulator", {"setpoint": 5e6}), ("gas_line", {"roughness": 1.5e-6})]
)
def test_only_a_check_valve_stops_flow_back(team, kind, more):
    chief = team.member("chief@x.test", admin=True, analyst=True)
    network = vented(kind, **more)
    if kind == "gas_line":
        del network["edges"][0]["settings"]["cda"]
    if kind == "regulator":  # flowing to a node: from the bottle into a second one, already above it
        network["nodes"][1] = node("vent", "gas_junction", "Vent", role="interior", mix=HOLDS_NITROGEN)
        network["nodes"][1]["settings"] = {"volume": 1e-3, "pressure": 3e6, "temperature": 300.0}
    assert ran(team, chief, network, {})["series"]["v.mass_flow"][1] < 0
    if kind != "gas_line":
        network["edges"][0]["settings"]["check"] = "yes"
        assert ran(team, chief, network, {})["series"]["v.mass_flow"][1] == pytest.approx(0.0, abs=1e-9)


def test_a_liquid_junctions_temperature_is_what_flows_in_mixed(team):
    """A junction's own temperature and volume count: it starts at its temperature, takes its tank's as the tank's
    water replaces its own, and the boundary's once that flows back."""
    chief = team.member("chief@x.test", admin=True, analyst=True)
    network = drawn(
        node(
            "tank",
            "tank",
            role="boundary",
            mix=HOLDS_WATER,
            settings={"mode": "fixed", "pressure": 2e6, "temperature": 290.0},
        ),
        node(
            "feed",
            "junction",
            role="interior",
            mix=HOLDS_WATER,
            settings={"volume": 2e-4, "pressure": 1e5, "temperature": 320.0},
        ),
        node(
            "out", "outlet", role="boundary", mix=HOLDS_WATER, settings={"pressure": ATMOSPHERE, "temperature": 350.0}
        ),
        edges=(
            edge("mov", "tank", "feed", "valve", "MOV", settings={"cda": 3e-5}),
            edge("inj", "feed", "out", "orifice", "Injector", settings={"cda": 3e-5}),
        ),
        run={"mode": "transient", "length": 2.0, "dt": 0.02},
    )
    series = {"out.pressure": {"name": "Pc", "t": [0, 1.0, 1.1, 2.0], "v": [ATMOSPHERE, ATMOSPHERE, 4e6, 4e6]}}
    result = ran(team, chief, network, series)
    times, feed = result["times"], result["series"]["feed.temperature"]
    middle = next(i for i, t in enumerate(times) if t >= 1.0)
    assert feed[0] == pytest.approx(320.0)
    assert feed[middle] == pytest.approx(290.0, abs=1.0) and feed[-1] == pytest.approx(350.0, abs=1.5)
    # And it mixes as a volume of water does: T − T_in falls as exp(−ṁt/ρV).
    early = next(i for i, t in enumerate(times) if t >= 0.1)
    flow = result["series"]["mov.mass_flow"][early]
    share = (feed[early] - 290.0) / 30.0
    assert share == pytest.approx(math.exp(-flow * times[early] / (990.0 * 2e-4)), abs=0.05)
    # Flowing back, the density is what flows: the boundary's hot water's.
    assert result["series"]["inj.mass_flow"][-1] < 0
    assert abs(result["series"]["inj.mass_flow"][-1] / result["series"]["inj.volume_flow"][-1]) == pytest.approx(
        975, rel=0.01
    )
    # Steady, it's what flows in, mixed.
    network["run"] = {"mode": "steady", "dt": 0.01}
    assert ran(team, chief, network, {})["series"]["feed.temperature"][-1] == pytest.approx(290.0, abs=0.5)


def test_a_line_flows_either_way_steady(team):
    chief = team.member("chief@x.test", admin=True, analyst=True)
    network = through()
    network["edges"][0] = edge("mov", "tank", "feed", "line", "Feed line", settings={**TUBING, "length": 1.0})
    network["nodes"][2]["settings"] = {"pressure": 5e6, "temperature": 340.0}
    result = ran(team, chief, network, {})["series"]
    assert result["mov.mass_flow"][-1] == pytest.approx(result["inj.mass_flow"][-1], rel=1e-5)
    assert result["mov.mass_flow"][-1] < 0 and result["feed.temperature"][-1] == pytest.approx(340.0, abs=1.0)


def test_a_pump_warms_what_it_pumps(team):
    """The work a pump's shaft puts in goes on with the liquid: over an efficiency of 50%, half its head's work is
    heat, so water pumped up 1000 m warms by g·H·(1/η − 1)/cp, a couple of kelvin, and what its pressure does."""
    chief = team.member("chief@x.test", admin=True, analyst=True)
    settings = {"shutoff_head": 1200.0, "rated_head": 1000.0, "rated_flow": 1e-3, "efficiency": 0.5}
    network = through()
    network["edges"][0] = edge("mov", "tank", "feed", "pump", "Pump", settings=settings)
    result = ran(team, chief, network, {})["series"]
    warmed = result["feed.temperature"][-1] - 293.15
    head = result["mov.head"][-1]
    assert warmed == pytest.approx(9.80665 * head / 4180.0, rel=0.1)


def test_a_warm_manifold_starts_cold_and_the_run_says_so(team):
    chief = team.member("chief@x.test", admin=True, analyst=True)
    network = drawn(
        node(
            "tank",
            "tank",
            role="boundary",
            mix=HOLDS_OXYGEN,
            settings={"mode": "fixed", "pressure": 2e6, "temperature": 90.0},
        ),
        node(
            "feed",
            "junction",
            "LOX manifold",
            role="interior",
            mix=HOLDS_OXYGEN,
            settings={"volume": 1e-4, "temperature": 293.0},
        ),
        node(
            "out", "outlet", role="boundary", mix=HOLDS_OXYGEN, settings={"pressure": ATMOSPHERE, "temperature": 293.0}
        ),
        edges=(
            edge("mov", "tank", "feed", settings={**TUBING, "length": 1.0}),
            edge("inj", "feed", "out", "orifice", settings={"cda": 3e-5}),
        ),
        run={"mode": "transient", "length": 0.2, "dt": 0.01},
    )
    result = ran(team, chief, network, {})
    assert result["series"]["feed.temperature"][0] == pytest.approx(90.0)
    assert any("LOX manifold starts at 90.0 K, not its 293.0 K" in note for note in result["notes"])
    network["nodes"][2]["settings"]["pressure"] = 4e6
    assert any("where Oxygen at 293 K is a gas" in note for note in ran(team, chief, network, {})["notes"])


def test_a_turbine_pushed_back_says_its_flow_isnt_right(team):
    chief = team.member("chief@x.test", admin=True, analyst=True)
    network = vented("turbine")
    network["edges"][0]["settings"] = {}
    assert any("only flows forward" in note for note in ran(team, chief, network, {})["notes"])


def test_no_node_has_a_wall_nobody_drew(team):
    """An ullage blowing down is alone with its liquid: no wall warms it, not the defaults a P&ID's tank has, nor one
    an older network carries."""
    chief = team.member("chief@x.test", admin=True, analyst=True)
    half = {"basis": "volume", "rows": [{"fluid": "liquid:Water", "x": 0.5}, {"fluid": "gas:Nitrogen", "x": 0.5}]}
    settings = {"mode": "ullage", "volume": 0.01, "pressure": 4e6, "temperature": 300.0}
    network = drawn(
        node("tank", "tank", "Tank", role="interior", mix=half, settings=settings),
        node(
            "out", "outlet", role="boundary", mix=HOLDS_WATER, settings={"pressure": ATMOSPHERE, "temperature": 300.0}
        ),
        edges=(edge("inj", "tank", "out", "orifice", settings={"cda": 5e-5}),),
        run={"mode": "transient", "length": 0.5, "dt": 0.01},
    )
    result = ran(team, chief, network, {})["series"]
    assert "tank.wall_temperature" not in result
    # Isentropic: T falls as P^((γ − 1)/γ), near enough for nitrogen at 40 bar.
    ratio = result["tank.pressure"][-1] / result["tank.pressure"][0]
    assert ratio < 0.8
    assert result["tank.gas_temperature"][-1] / 300.0 == pytest.approx(ratio ** (0.4 / 1.4), rel=0.02)
    network["nodes"][0]["settings"] = {**settings, "heat_transfer": 20.0, "wall_mass": 5.0}
    assert "Convection" not in script_text(team, chief, network)
    assert ran(team, chief, network, {})["series"]["tank.gas_temperature"] == result["tank.gas_temperature"]


def test_the_catalog_of_a_networks_parts_is_its_own(team):
    """What a network's part has that a P&ID's doesn't (a boundary's temperature, a regulator's check valve), and the
    other way round (a wall): each catalog has its own, and neither has the other's."""
    who = team.member("a@x.test", admin=True)
    ours, yorgs = (
        {
            one["type"]: {setting["key"]: setting["default"] for setting in one["settings"]}
            for one in team.client.get(path, headers=who).json()["parts"]
        }
        for path in (f"{API}/catalog", "/api/yorg/models/catalog")
    )
    assert ours["outlet"]["temperature"] == 293.15 and "temperature" not in yorgs["outlet"]
    assert ours["regulator"]["check"] == "no" and "check" not in yorgs["regulator"]
    assert ours["gas_valve"]["check"] == "no" and yorgs["gas_valve"]["check"] == "yes"
    assert "heat_transfer" not in ours["tank"] and yorgs["tank"]["heat_transfer"] == 20.0
    assert not {"wall", "wall_mass"} & set(ours["gas_junction"]) and yorgs["gas_junction"]["wall"] == "tubing"


def test_a_networks_gases_are_real_or_ideal_together(team):
    chief = team.member("chief@x.test", admin=True, analyst=True)
    network = vented()
    assert "IdealGas,\n" not in script_text(team, chief, network)
    network["run"]["gas_model"] = "ideal"
    text = script_text(team, chief, network)
    assert text.count("IdealGas,\n") == 2 and "    Fluid,\n" not in text


def test_a_run_says_what_it_takes_for_granted_and_its_history_keeps_it(team):
    chief = team.member("chief@x.test", admin=True, analyst=True)
    network = vented(check="yes")
    network["nodes"][1]["mix"] = {"basis": "mass", "rows": [{"fluid": "gas:Air", "x": 1}]}
    response = start(team, chief, network)
    assert response.status_code == 201, response.text
    said = response.json()["assumptions"]
    finished(team, chief, response.json()["id"])
    # Nobody set the valve's position; its opening time moves nothing, as it follows no command.
    assert {"part": "v", "name": "Vent valve", "key": "position", "value": 1.0} in said["defaults"]
    assert not {"opening_time", "cda", "check", "volume", "temperature"} & {one["key"] for one in said["defaults"]}
    words = " ".join(one["text"] for one in said["model"])
    assert "Vent (Air, run as Nitrogen)" in words
    assert "except Vent valve, set as a check valve" in words
    assert "never flashes" not in words
    for gone in ("wall", "levation", "total pressure", "stretch"):
        assert gone not in words
    made = make(team, chief)
    record = {"mode": "steady", "length": 1.0, "dt": 0.01, "rtol": 1e-6, "revision": 1}
    kept = team.client.post(
        f"{API}/networks/{made['id']}/history", json={**record, "details": {"assumptions": said}}, headers=chief
    )
    assert kept.status_code == 201, kept.text
    assert kept.json()["details"]["assumptions"] == said


# --- relief valves ------------------------------------------------------------------------------------------------

RELIEF = {"cda": 4e-5, "set_pressure": 100 * PSI, "cracking_margin": 0.1}
FILL = {"fill.command": {"name": "Fill", "t": [0, 3.0, 3.001, 8.0], "v": [1, 1, 0, 0]}}  # open for 3 s, then shut


def relieved(outlet: float = ATMOSPHERE, mode: str = "transient", length: float = 8.0, **settings) -> dict:
    """A 5 L bottle of nitrogen, filled from a supply for 3 s, with a relief valve to an outlet."""
    bottle = node("bottle", "gas_junction", "Bottle", role="interior", mix=HOLDS_NITROGEN)
    bottle["settings"] = {"volume": 5e-3, "pressure": outlet, "temperature": 300.0}
    supply = node("supply", "source", "Supply", role="boundary", mix=HOLDS_NITROGEN)
    supply["settings"] = {"pressure": 7e6, "temperature": 300.0}
    vent = node("vent", "outlet", "Vent", role="boundary", mix=HOLDS_NITROGEN)
    vent["settings"] = {"pressure": outlet, "temperature": 300.0}
    given = {key: value for key, value in {**RELIEF, **settings}.items() if value is not None}
    return drawn(
        supply,
        bottle,
        vent,
        edges=(
            edge("fill", "supply", "bottle", "gas_valve", "Fill valve", settings={"cda": 1.5e-6, "opening_time": 0.01}),
            edge("prv", "bottle", "vent", "relief_valve", "PRV-1", settings=given),
        ),
        run={"mode": mode, "length": length, "dt": 0.01},
    )


def relief_run(team, who, network: dict) -> tuple[list[float], list[float], list[float], list[str]]:
    """A relief valve's run: its times, its inlet over its outlet (psi), its opening, and what the run said."""
    result = ran(team, who, network, FILL)
    series = result["series"]
    over = [(a - b) / PSI for a, b in zip(series["bottle.pressure"], series["vent.pressure"], strict=True)]
    return result["times"], over, series["prv.position"], result["notes"]


def test_a_relief_valve_opens_from_its_cracking_to_its_set_pressure_and_closes_the_same_way(team):
    chief = team.member("chief@x.test", admin=True, analyst=True)
    # Whatever the pressure past it: what lifts it is its inlet's over its outlet's.
    for outlet in (ATMOSPHERE, 5 * ATMOSPHERE):
        times, over, opening, notes = relief_run(team, chief, relieved(outlet))
        for pressure, lift in zip(over, opening, strict=True):
            assert lift == pytest.approx(min(max((pressure - 90.0) / 10.0, 0.0), 1.0), abs=1e-3)
        assert 0.2 < max(opening) < 1.0  # it held the pressure partway open
        assert over[-1] == pytest.approx(90.0, abs=0.5) and opening[-1] < 0.05
        cracked = next(t for t, lift in zip(times, opening, strict=True) if lift > 1e-3)
        assert any(one.startswith(f"PRV-1 cracked at {cracked:.4g} s, was ") for one in notes), notes


def test_a_cracking_pressure_is_as_its_margin(team):
    chief = team.member("chief@x.test", admin=True, analyst=True)
    by_margin = relief_run(team, chief, relieved())
    by_pressure = relief_run(team, chief, relieved(cracking_margin=None, cracking_pressure=90 * PSI))
    assert by_pressure[2] == pytest.approx(by_margin[2], abs=1e-6)


def test_a_relief_valve_set_to_stay_open_pops_when_it_cracks(team):
    chief = team.member("chief@x.test", admin=True, analyst=True)
    times, over, opening, notes = relief_run(team, chief, relieved(stay_open="yes"))
    popped = opening.index(1.0)
    assert set(opening[:popped]) == {0.0} and set(opening[popped:]) == {1.0}
    # At the end of the step it reached its cracking pressure in, short of its set pressure.
    assert 90.0 <= max(over) < 95.0
    assert over[-1] < 20.0  # and it let the bottle down, past where it cracked
    assert any("PRV-1 cracked and popped at" in one and "stayed open" in one for one in notes), notes


def test_a_relief_valve_reseats_at_its_reseat_pressure(team):
    chief = team.member("chief@x.test", admin=True, analyst=True)
    times, over, opening, notes = relief_run(team, chief, relieved(reseat_pressure=70 * PSI))
    peak = next(index for index, lift in enumerate(opening) if lift > max(opening) - 1e-6)  # then it holds, to 1e-10
    for pressure, lift in zip(over[: peak + 1], opening[: peak + 1], strict=True):  # opening as with none
        assert lift == pytest.approx(min(max((pressure - 90.0) / 10.0, 0.0), 1.0), abs=2e-2)
    assert any(lift > 0.05 and pressure < 85.0 for pressure, lift in zip(over, opening, strict=True))
    assert min(over[peak:]) == pytest.approx(70.0, abs=1.5)
    # Never more open than the line from fully open at its set pressure to shut at its reseat pressure.
    assert all(lift <= max((pressure - 70.0) / 30.0, 0.0) + 1e-3 for pressure, lift in zip(over, opening, strict=True))


def test_a_relief_valve_that_never_cracks_says_so(team):
    chief = team.member("chief@x.test", admin=True, analyst=True)
    _, _, opening, notes = relief_run(team, chief, relieved(set_pressure=900 * PSI))
    assert set(opening) == {0.0}
    assert "PRV-1 stayed shut: it never reached its cracking pressure." in notes


def liquid_relief(**settings) -> dict:
    """Water from a tank at 500 psia through an orifice to a manifold, whose only way out is a relief valve."""
    return drawn(
        node("tank", "tank", "Tank", settings={"fluid": "Water", "mode": "fixed", "pressure": 500 * PSI}),
        node("manifold", "junction", "Manifold"),
        node("out", "outlet", "Drain", role="boundary"),
        edges=(
            edge("inlet", "tank", "manifold", "orifice", "Inlet orifice", settings={"cda": 1e-5}),
            edge("prv", "manifold", "out", "relief_valve", "PRV-1", settings={**RELIEF, **settings}),
        ),
        run={"mode": "transient", "length": 0.2, "dt": 0.01},
    )


@pytest.mark.parametrize("mode", ["steady", "transient"])
def test_a_relief_valve_carries_liquid_too(team, mode):
    chief = team.member("chief@x.test", admin=True, analyst=True)
    network = liquid_relief()
    network["run"]["mode"] = mode
    assert "DischargeCoefficient(" in script_text(team, chief, network)
    end = {key: values[-1] for key, values in ran(team, chief, network, {})["series"].items()}
    over = (end["manifold.pressure"] - ATMOSPHERE) / PSI
    assert end["prv.position"] == pytest.approx((over - 90.0) / 10.0, abs=1e-3) and 0 < end["prv.position"] < 1
    assert end["prv.mass_flow"] == pytest.approx(end["inlet.mass_flow"]) and end["prv.mass_flow"] > 0
    assert end["prv.effective_cda"] == pytest.approx(4e-5 * end["prv.position"], rel=1e-3)
    popped = ran(team, chief, liquid_relief(stay_open="yes"), {})["series"]
    assert popped["prv.position"][-1] == 1.0 and popped["manifold.pressure"][-1] < 90 * PSI


def test_a_relief_valve_on_a_tank_vents_its_ullage(team):
    chief = team.member("chief@x.test", admin=True, analyst=True)
    tank = {"fluid": "Water", "mode": "ullage", "pressure": 110 * PSI + ATMOSPHERE, "volume": 0.02}
    network = drawn(
        node("tank", "tank", "Tank", settings={**tank, "liquid_volume": 0.015}),
        node("vent", "outlet", "Vent", role="boundary"),
        edges=(edge("prv", "tank", "vent", "relief_valve", "PRV-1", settings=RELIEF),),
        run={"mode": "transient", "length": 1.0, "dt": 0.01},
    )
    result = ran(team, chief, network, {})
    assert result["series"]["prv.position"][1] == 1.0
    assert result["series"]["tank.liquid_volume"][-1] == pytest.approx(0.015, rel=1e-3)  # the water, expanding
    assert result["series"]["tank.pressure"][-1] < 100 * PSI + ATMOSPHERE


def test_an_anchored_relief_valve_finds_its_cda(team):
    chief = team.member("chief@x.test", admin=True, analyst=True)
    network = liquid_relief(cracking_margin=0.5)
    flow = ran(team, chief, network, {})["series"]["prv.mass_flow"][-1]
    network["edges"][1]["settings"]["cda"] = 3e-5
    result = ran(team, chief, network, {"prv.flow": constant(flow)}, [{"part": "prv", "link": "flow"}])
    assert result["anchors"][0]["key"] == "cda"
    assert result["anchors"][0]["value"] == pytest.approx(4e-5, rel=1e-3)


@pytest.mark.parametrize(
    ("changed", "said"),
    [
        ({"cda": None}, "Set PRV-1's CdA fully open"),
        ({"set_pressure": None}, "Set PRV-1's set pressure"),
        ({"cracking_margin": None}, "Set PRV-1's cracking pressure, or its cracking margin"),
        ({"cracking_pressure": 90 * PSI}, "PRV-1 has a cracking pressure and a cracking margin: clear one"),
        (
            {"cracking_margin": None, "cracking_pressure": 100 * PSI},
            "PRV-1's cracking pressure has to be below its set pressure",
        ),
        ({"reseat_pressure": 95 * PSI}, "PRV-1's reseat pressure can't be above its cracking pressure"),
        ({"cracking_margin": 1.5}, "PRV-1's cracking margin is above 0.99"),
    ],
)
def test_what_a_relief_valve_needs_is_said(team, changed, said):
    chief = team.member("chief@x.test", admin=True, analyst=True)
    response = start(team, chief, relieved(**changed))
    assert response.status_code == 422, response.text
    assert response.json()["message"].startswith(said), response.json()["message"]


def test_a_run_says_what_it_takes_for_granted_of_a_relief_valve(team):
    chief = team.member("chief@x.test", admin=True, analyst=True)

    def said(network: dict) -> str:
        response = start(team, chief, network)
        assert response.status_code == 201, response.text
        finished(team, chief, response.json()["id"])
        assumed = response.json()["assumptions"]
        assert not {"cracking_pressure", "reseat_pressure", "size_by"} & {one["key"] for one in assumed["defaults"]}
        return " ".join(one["text"] for one in assumed["model"] if one["about"] in ("Relief valves", "Edges"))

    words = said(relieved(length=0.05, size_by="cv"))
    assert "PRV-1's pressures are over its outlet's (Vent)" in words
    assert "closes the same way" in words and "PRV-1: a Cv is taken as the CdA" in words
    assert "pops fully open the time step it cracks in" in said(relieved(length=0.05, stay_open="yes"))
    assert "steady, it can't stay open" in said(relieved(mode="steady", stay_open="yes"))


def test_a_steady_run_finds_where_a_relief_valve_holds_the_pressure(team):
    """From a bottle at the atmosphere, where the valve is shut and what fills it choked: no slope to go by there."""
    chief = team.member("chief@x.test", admin=True, analyst=True)
    series = ran(team, chief, relieved(mode="steady"), {})["series"]
    assert series["prv.mass_flow"][-1] == pytest.approx(series["fill.mass_flow"][-1])
    over = (series["bottle.pressure"][-1] - ATMOSPHERE) / PSI
    assert 90 < over < 100 and series["prv.position"][-1] == pytest.approx((over - 90) / 10, abs=1e-3)


# --- solids -------------------------------------------------------------------------------------------------------

INCONEL = "material:Inconel 718"  # 8190 kg/m³, and 435 J/kg/K and 11.2 W/m/K at 300 K (ThermoProp's)


def begun(response) -> str:
    assert response.status_code == 201, response.text
    return response.json()["id"]


def solid(id: str, name: str = "", **settings) -> dict:
    return node(id, "solid", name, domain="thermal", role="interior", settings={"material": INCONEL, **settings})


def heat(id: str, a: str, b: str, kind: str, **settings) -> dict:
    return edge(id, a, b, kind, domain="thermal", settings=settings)


def solids(*parts, length: float = 1.0) -> dict:
    nodes = [one for one in parts if "source" not in one]
    edges = tuple(one for one in parts if "source" in one)
    return drawn(*nodes, edges=edges, materials=[INCONEL], run={"mode": "transient", "length": length, "dt": 0.05})


def test_a_solid_holds_the_heat_put_into_it(team):
    """A kilogram of Inconel 718 heated by 1 kW warms by 1000 / 435 K a second; one given by its volume is as heavy as
    its density makes it, and a heat source can follow a value over time."""
    chief = team.member("chief@x.test", admin=True, analyst=True)
    network = solids(
        solid("block", "Block", temperature=300.0, mass=1.0, heat=1000.0),
        solid("plate", "Plate", temperature=300.0, volume=1.0 / 8190.0),
    )
    series = {"plate.heat": {"name": "Heater", "t": [0, 1], "v": [0, 2000]}}
    result = finished(team, chief, begun(start(team, chief, network, series)))
    assert result["series"]["block.temperature"][-1] == pytest.approx(300 + 1000 / 435, rel=1e-3)
    assert result["series"]["block.heat_rate"][-1] == pytest.approx(1000)
    # Ramped from 0 to 2 kW over the second: 1 kJ in all.
    assert result["series"]["plate.temperature"][-1] == pytest.approx(300 + 1000 / 435, rel=0.03)


def test_conduction_moves_heat_from_a_hot_solid_to_a_cold_one(team):
    """Two blocks of Inconel, at 400 K and 300 K, 1 cm apart through 1 cm²: k A / L ΔT moves from one to the other, and
    what one loses the other gains. A heat edge between two solids is conduction, and its heat goes from its first
    node to its second."""
    chief = team.member("chief@x.test", admin=True, analyst=True)
    network = solids(
        solid("hot", "Hot block", temperature=400.0, mass=0.1),
        solid("cold", "Cold block", temperature=300.0, mass=0.1),
        heat("path", "hot", "cold", "conduction", area=1e-4, length=0.01),
    )
    result = finished(team, chief, begun(start(team, chief, network)))
    first = result["series"]["path.heat_rate"][0]
    k = library_material(INCONEL, 400.0)["conductivity"], library_material(INCONEL, 300.0)["conductivity"]
    assert first == pytest.approx(2 / (1 / k[0] + 1 / k[1]) * 1e-4 / 0.01 * 100, rel=0.05)
    hot, cold = result["series"]["hot.temperature"], result["series"]["cold.temperature"]
    assert hot[-1] < 400 and cold[-1] > 300
    assert (400 - hot[-1]) == pytest.approx(cold[-1] - 300, rel=0.05)  # one specific heat for both, near enough


def library_material(ref: str, temperature: float) -> dict:
    from yjsp_server.fullflow import library as kept

    return kept.material_at(ref, {}, temperature)


def test_a_run_says_a_corrected_material_and_a_mass_vault_estimated(team):
    chief = team.member("chief@x.test", admin=True, analyst=True)
    al = "material:Aluminum 7075"
    link = {"file": 7, "estimated": True, "taken": {"mass": 1.0, "material": al}}
    network = solids(
        solid("fin", "Fin", temperature=300.0, mass=1.0, heat=954.0, material=al) | {"vault": link},
        solid("lug", "Lug", temperature=300.0, mass=2.0) | {"vault": link},  # typed over since
    )
    network["materials"] = [INCONEL, al]
    response = start(team, chief, network)
    assert response.status_code == 201, response.text
    words = " ".join(one["text"] for one in response.json()["assumptions"]["model"])
    assert "Aluminum 7075's specific heat is from" in words
    assert "Fin: mass or volume estimated by Vault" in words
    result = finished(team, chief, response.json()["id"])
    assert result["series"]["fin.temperature"][-1] == pytest.approx(301.0, abs=0.01)  # 954 W into 954 J/K for 1 s


def test_a_run_says_a_size_caliper_measured_from_facets(team):
    chief = team.member("chief@x.test", admin=True, analyst=True)

    def measured(value: float, about: bool) -> dict:
        return {"caliper": {"mass": {"file": 7, "value": value, "about": about}}}

    network = solids(
        solid("fin", "Fin", temperature=300.0, mass=1.0) | measured(1.0, True),
        solid("lug", "Lug", temperature=300.0, mass=2.0) | measured(1.0, True),  # typed over since
        solid("rib", "Rib", temperature=300.0, mass=1.0) | measured(1.0, False),
    )
    response = start(team, chief, network)
    assert response.status_code == 201, response.text
    said = [one["text"] for one in response.json()["assumptions"]["model"] if one["about"] == "Measurements"]
    assert said == ["Fin: a size measured in Caliper from the 3D view's flat facets, not exact."]
    finished(team, chief, response.json()["id"])


def test_a_solid_held_at_a_boundary_and_a_fluid_take_heat_from_a_solid(team):
    """A plate between a solid boundary at 300 K (conduction) and the atmosphere at 300 K (convection, by a coefficient
    given, and radiation) cools from 500 K: the boundary and the outlet stay at their temperatures."""
    chief = team.member("chief@x.test", admin=True, analyst=True)
    network = drain(mode="transient", length=0.5, dt=0.05)
    network["nodes"][1] |= {
        "settings": {"temperature": 300.0},
        "mix": {"basis": "mass", "rows": [{"fluid": "gas:Air", "x": 1}]},
    }
    network = {
        **network,
        "nodes": [
            *network["nodes"],
            solid("plate", "Plate", temperature=500.0, mass=0.2),
            node(
                "mount", "solid_boundary", "Mount", domain="thermal", role="boundary", settings={"temperature": 300.0}
            ),
        ],
        "edges": [
            *network["edges"],
            heat("bolt", "mount", "plate", "conduction", area=1e-4, length=0.02),
            heat("air", "plate", "out", "convection", area=0.01, coefficient=25.0),
            heat("glow", "plate", "out", "radiation", area=0.01, emissivity_solid=0.8, emissivity_fluid=1.0),
        ],
        "materials": [INCONEL],
    }
    result = finished(team, chief, begun(start(team, chief, network)))
    plate = result["series"]["plate.temperature"]
    assert plate[-1] < 500
    assert result["series"]["mount.temperature"][-1] == pytest.approx(300)
    assert result["series"]["air.heat_rate"][0] == pytest.approx(25 * 0.01 * 200, rel=0.01)
    sigma = 5.670374419e-8
    assert result["series"]["glow.heat_rate"][0] == pytest.approx(0.8 * sigma * 0.01 * (500**4 - 300**4), rel=0.01)
    assert result["series"]["bolt.heat_rate"][0] < 0  # from the mount to the plate, but the plate's hotter
    text = script_text(team, chief, network)
    for component in ("Solid(", "Conduction(", "Convection(", "Radiation("):
        assert component in text


def test_heat_into_a_gas_warms_it(team):
    """A hot wall convecting into a closed gas junction's nitrogen: the gas warms, and the wall cools."""
    chief = team.member("chief@x.test", admin=True, analyst=True)
    network = drawn(
        node("copv", "source", "Bottle", role="boundary", settings={"pressure": 2e6, "temperature": 300.0}),
        node("vessel", "gas_junction", "Vessel", settings={"pressure": 2e6, "temperature": 300.0, "volume": 0.01}),
        solid("wall", "Wall", temperature=600.0, mass=1.0),
        edges=(
            edge("valve", "copv", "vessel", "gas_valve", "Valve", settings={"cda": 1e-12}),
            heat("film", "wall", "vessel", "convection", area=0.1, coefficient=200.0),
        ),
        materials=[INCONEL],
        run={"mode": "transient", "length": 0.5, "dt": 0.05},
    )
    result = finished(team, chief, begun(start(team, chief, network)))
    assert result["series"]["vessel.temperature"][-1] > 305
    assert result["series"]["wall.temperature"][-1] < 600


def test_natural_convection_comes_from_fullflows_correlation(team):
    chief = team.member("chief@x.test", admin=True, analyst=True)
    network = drawn(
        node("copv", "source", "Bottle", role="boundary", settings={"pressure": 2e5, "temperature": 300.0}),
        node("vessel", "gas_junction", "Vessel", settings={"pressure": 2e5, "temperature": 300.0, "volume": 0.01}),
        solid("wall", "Wall", temperature=400.0, mass=1.0),
        edges=(
            edge("valve", "copv", "vessel", "gas_valve", "Valve", settings={"cda": 1e-12}),
            heat(
                "film",
                "wall",
                "vessel",
                "convection",
                area=0.1,
                correlation="VerticalPlateConvection",
                characteristic_length=0.3,
            ),
        ),
        materials=[INCONEL],
        run={"mode": "transient", "length": 0.1, "dt": 0.05},
    )
    result = finished(team, chief, begun(start(team, chief, network)))
    # Nitrogen at 2 bar on a 30 cm wall 100 K hotter: some 10 W/m²/K, so some 100 W from the wall through 0.1 m².
    assert 20 < result["series"]["film.heat_rate"][0] < 300
    assert "VerticalPlateConvection(" in script_text(team, chief, network)
    # Old FullFlow 5 correlation keys still run as VerticalPlateConvection.
    legacy = {
        **network,
        "edges": [
            {**e, "settings": {**e["settings"], "correlation": "ChurchillChu"}} if e["id"] == "film" else e
            for e in network["edges"]
        ],
    }
    assert "VerticalPlateConvection(" in script_text(team, chief, legacy)


def test_horizontal_plate_convection_faces_up_transfers_more_than_down_when_hot(team):
    """A hot horizontal plate facing up stirs the fluid above it and transfers more heat than one facing down."""
    chief = team.member("chief@x.test", admin=True, analyst=True)

    def run_plate(faces_up: str):
        settings = {"area": 0.1, "correlation": "HorizontalPlateConvection", "characteristic_length": 0.3}
        if faces_up == "no":
            settings["faces_up"] = "no"
        network = drawn(
            node("copv", "source", "Bottle", role="boundary", settings={"pressure": 2e5, "temperature": 300.0}),
            node("vessel", "gas_junction", "Vessel", settings={"pressure": 2e5, "temperature": 300.0, "volume": 0.01}),
            solid("wall", "Wall", temperature=400.0, mass=1.0),
            edges=(
                edge("valve", "copv", "vessel", "gas_valve", "Valve", settings={"cda": 1e-12}),
                heat("film", "wall", "vessel", "convection", **settings),
            ),
            materials=[INCONEL],
            run={"mode": "transient", "length": 0.1, "dt": 0.05},
        )
        return finished(team, chief, begun(start(team, chief, network)))

    up = run_plate("yes")["series"]["film.heat_rate"][0]
    down = run_plate("no")["series"]["film.heat_rate"][0]
    assert up > down > 0


@pytest.mark.parametrize(
    ("parts", "said"),
    [
        ((solid("block", "Block", temperature=300.0, mass=1.0, material=""),), "Pick Block's material"),
        (
            (solid("block", "Block", temperature=300.0, mass=1.0, material="material:Graphite"),),
            "Block's material isn't one of the network's",
        ),
        ((solid("block", "Block", temperature=300.0),), "Set Block's mass or its volume"),
        ((solid("block", "Block", mass=1.0),), "Set Block's temperature"),
        (
            (solid("block", "Block", temperature=300.0, mass=1.0, material="user:999"), "user:999"),
            "Block's material is gone",
        ),
        (
            (
                solid("a", "A", temperature=300.0, mass=1.0),
                solid("b", "B", temperature=300.0, mass=1.0),
                heat("h", "a", "b", "convection", area=1.0, coefficient=1.0),
            ),
            "H: convection is between a solid and a fluid",
        ),
        (
            (
                solid("a", "A", temperature=300.0, mass=1.0),
                solid("b", "B", temperature=300.0, mass=1.0),
                heat("h", "a", "b", "conduction", length=0.1),
            ),
            "Set H's area",
        ),
        (
            (
                node("m", "solid_boundary", "Mount", domain="thermal", role="boundary", settings={"temperature": 1.0}),
                node("n", "solid_boundary", "Base", domain="thermal", role="boundary", settings={"temperature": 1.0}),
                heat("h", "m", "n", "conduction", area=1.0, length=0.1),
            ),
            "Mount is a solid boundary: it connects only to solids inside the network",
        ),
    ],
)
def test_what_keeps_a_solid_from_running_is_said(team, parts, said):
    chief = team.member("chief@x.test", admin=True, analyst=True)
    network = solids(*(one for one in parts if isinstance(one, dict)))
    if "user:999" in parts:
        network["materials"] = [*network["materials"], "user:999"]
    response = start(team, chief, network)
    assert response.status_code == 422, response.text
    assert response.json()["message"].startswith(said), response.json()["message"]


def test_a_flow_correlation_and_a_boundary_on_a_fluid_are_refused(team):
    chief = team.member("chief@x.test", admin=True, analyst=True)
    network = drain()
    network["nodes"][1] |= {
        "settings": {"temperature": 300.0},
        "mix": {"basis": "mass", "rows": [{"fluid": "gas:Air", "x": 1}]},
    }
    plate = solid("plate", "Plate", temperature=500.0, mass=0.2)
    flowing = {
        **network,
        "nodes": [*network["nodes"], plate],
        "edges": [
            *network["edges"],
            heat("air", "plate", "out", "convection", area=0.01, correlation="DittusBoelter"),
        ],
        "materials": [INCONEL],
    }
    response = start(team, chief, flowing)
    assert response.status_code == 422
    assert response.json()["message"] == "Set AIR's inner diameter"
    mount = node("mount", "solid_boundary", "Mount", domain="thermal", role="boundary", settings={"temperature": 300.0})
    held = {
        **network,
        "nodes": [*network["nodes"], mount],
        "edges": [*network["edges"], heat("air", "mount", "out", "convection", area=0.01, coefficient=10.0)],
    }
    response = start(team, chief, held)
    assert response.status_code == 422
    assert response.json()["message"].startswith("Mount is a solid boundary")


# --- FullFlow's other edges ------------------------------------------------------------------------------------------


def steady(*parts) -> dict:
    nodes = [one for one in parts if "source" not in one]
    edges = tuple(one for one in parts if "source" in one)
    return drawn(*nodes, edges=edges, run={"mode": "steady", "length": 1.0, "dt": 0.01})


def test_a_pump_settles_where_its_head_meets_the_pressure_it_raises(team):
    """Water from 1 bar to 30 bar through a pump at 90% of its rated speed: its head, its shutoff head scaled by the
    square of its speed less the fall to its rated point, is the pressure it raises."""
    chief = team.member("chief@x.test", admin=True, analyst=True)
    network = steady(
        node("tank", "tank", "Tank", settings={"fluid": "Water", "pressure": 1e5}, role="boundary"),
        node("out", "outlet", "Manifold", settings={"pressure": 30e5}, role="boundary"),
        edge(
            "pump",
            "tank",
            "out",
            "pump",
            "Pump",
            settings={"speed": 27000.0, "rated_speed": 30000.0, "shutoff_head": 400.0, "rated_head": 300.0},
        ),
    )
    result = finished(team, chief, begun(start(team, chief, network)))
    rho, g = 998.0, 9.80665
    head = 29e5 / (rho * g)
    q = 0.01 * ((400.0 * 0.81 - head) / 100.0) ** 0.5  # its rated flow, 0.01 m³/s
    assert result["series"]["pump.mass_flow"][-1] == pytest.approx(rho * q, rel=0.02)
    assert result["series"]["pump.head"][-1] == pytest.approx(head, rel=0.01)
    assert "ConstantDensityPump(" in script_text(team, chief, network)


NITROGEN = {"pressure": 20e5, "temperature": 300.0, "gas": "Nitrogen", "gas_model": "ideal"}


def test_a_nozzle_chokes_and_reports_its_thrust(team):
    chief = team.member("chief@x.test", admin=True, analyst=True)
    network = steady(
        node("bottle", "source", "Bottle", settings=NITROGEN, role="boundary"),
        node("out", "outlet", "Atmosphere", role="boundary"),
        edge("nozzle", "bottle", "out", "nozzle", "Nozzle", settings={"throat_area": 1e-5, "expansion_ratio": 3.0}),
    )
    result = finished(team, chief, begun(start(team, chief, network)))
    gamma, r = 1.4, 8.314462618 / 0.0280134
    choked = 1e-5 * 20e5 * (gamma / (r * 300.0)) ** 0.5 * (2 / (gamma + 1)) ** ((gamma + 1) / (2 * (gamma - 1)))
    assert result["series"]["nozzle.mass_flow"][-1] == pytest.approx(choked, rel=0.02)
    assert result["series"]["nozzle.exit_mach"][-1] > 2
    # Its thrust and specific impulse, worked out from what it reports: an ideal nitrogen nozzle's Isp is some 60 s.
    assert result["series"]["nozzle.thrust"][-1] > 0
    assert 40 < result["series"]["nozzle.specific_impulse"][-1] < 90


def test_a_gas_turbine_flows_its_flow_parameter_and_drives_its_shaft(team):
    chief = team.member("chief@x.test", admin=True, analyst=True)
    network = steady(
        node("bottle", "source", "Bottle", settings=NITROGEN, role="boundary"),
        node("out", "outlet", "Atmosphere", role="boundary"),
        edge("turbine", "bottle", "out", "turbine", "Turbine", settings={"flow_parameter": 1e-5, "efficiency": 0.5}),
    )
    result = finished(team, chief, begun(start(team, chief, network)))
    r = 8.314462618 / 0.0280134
    flow = 1e-5 * 20e5 / (r * 300.0) ** 0.5
    assert result["series"]["turbine.mass_flow"][-1] == pytest.approx(flow, rel=0.02)
    ideal = 1.4 * r / 0.4 * 300.0 * (1 - (101325 / 20e5) ** (0.4 / 1.4))
    assert result["series"]["turbine.power"][-1] == pytest.approx(0.5 * flow * ideal, rel=0.02)


def test_a_gas_line_loses_pressure_to_friction(team):
    chief = team.member("chief@x.test", admin=True, analyst=True)
    network = steady(
        node("bottle", "source", "Bottle", settings=NITROGEN, role="boundary"),
        node("out", "outlet", "Vent", settings={"pressure": 19e5}, role="boundary"),
        edge(
            "tube",
            "bottle",
            "out",
            "gas_line",
            "Tube",
            settings={"length": 2.0, "diameter": 0.005, "roughness": 1.5e-6},
        ),
    )
    result = finished(team, chief, begun(start(team, chief, network)))
    rho = 20e5 / (8.314462618 / 0.0280134 * 300.0)
    area = 3.141592653589793 * 0.005**2 / 4
    flow, reynolds, friction = (
        result["series"][f"tube.{key}"][-1] for key in ("mass_flow", "reynolds", "friction_factor")
    )
    assert reynolds == pytest.approx(4 * flow / (math.pi * 0.005 * 1.79e-5), rel=0.02)
    assert friction == pytest.approx(colebrook(reynolds, 1.5e-6 / 0.005), rel=1e-6)
    # ΔP = f L/D ṁ² / (2 ρ A²), the upstream's density.
    assert flow == pytest.approx((1e5 * 2 * rho * area**2 / (friction * 2.0 / 0.005)) ** 0.5, rel=0.05)


def colebrook(reynolds: float, rough: float) -> float:
    """Colebrook's equation, solved by going around it: 1/√f = −2 log₁₀(ε/D/3.7 + 2.51/(Re √f))."""
    factor = 0.02
    for _ in range(100):
        factor = (-2 * math.log10(rough / 3.7 + 2.51 / (reynolds * math.sqrt(factor)))) ** -2
    return factor


@pytest.mark.parametrize("fluid", ["Water", "RP1", "NitrousOxide"])
def test_a_lines_friction_is_colebrooks_at_its_roughness_and_reynolds_number(team, fluid):
    """Steady, a line's flow is what its drop, its fittings' K, and Colebrook's friction at that flow make it; rougher, it's
    less."""
    chief = team.member("chief@x.test", admin=True, analyst=True)
    flows = {}
    for roughness in (0.0, 45e-6):
        settings = {"length": 3.0, "diameter": 0.01, "roughness": roughness, "loss_coefficient": 2.0}
        network = steady(
            node("tank", "tank", settings={"fluid": fluid, "pressure": 70e5, "temperature": 285.0}, role="boundary"),
            node("out", "outlet", settings={"pressure": 69e5, "temperature": 285.0}, role="boundary"),
            edge("feed", "tank", "out", "line", "Feed line", settings=settings),
        )
        got = {key: values[-1] for key, values in ran(team, chief, network, {})["series"].items()}
        assert got["feed.friction_factor"] == pytest.approx(colebrook(got["feed.reynolds"], roughness / 0.01), rel=1e-6)
        taken = got["feed.friction_factor"] * 300 + 2.0
        assert taken * got["tank.density"] * got["feed.velocity"] ** 2 / 2 == pytest.approx(1e5, rel=1e-4)
        flows[roughness] = got["feed.mass_flow"]
    assert flows[45e-6] < 0.95 * flows[0.0]


def test_a_slow_line_is_laminar(team):
    """Below a Reynolds number of 2300, a line's friction is 64/Re: Poiseuille's flow, in proportion to its drop."""
    chief = team.member("chief@x.test", admin=True, analyst=True)
    network = steady(
        node(
            "tank", "tank", settings={"fluid": "Water", "pressure": 1e5 + 50.0, "temperature": 293.15}, role="boundary"
        ),
        node("out", "outlet", settings={"pressure": 1e5, "temperature": 293.15}, role="boundary"),
        edge("feed", "tank", "out", "line", settings={"length": 2.0, "diameter": 0.005, "roughness": 1.5e-6}),
    )
    got = {key: values[-1] for key, values in ran(team, chief, network, {})["series"].items()}
    poiseuille = math.pi * 0.005**4 * 50.0 / (128 * 1.0016e-3 * 2.0)
    assert got["feed.volume_flow"] == pytest.approx(poiseuille, rel=0.01)
    assert got["feed.friction_factor"] == pytest.approx(64 / got["feed.reynolds"], rel=1e-9)


@pytest.mark.parametrize(
    ("part", "said"),
    [
        (("line", {"length": 1.0, "diameter": 0.01}), "Set Feed line's absolute roughness"),
        (("line", {"length": 1.0, "diameter": 0.01, "friction_factor": 0.02}), "Set Feed line's absolute roughness"),
        (("valve", {}), "Set Feed line's CdA"),
        (("venturi", {}), "Set Feed line's throat CdA"),
    ],
)
def test_a_roughness_and_a_cda_are_never_taken_for_granted(team, part, said):
    chief = team.member("chief@x.test", admin=True, analyst=True)
    network = through()
    network["edges"][0] = edge("mov", "tank", "feed", part[0], "Feed line", settings=part[1])
    refused(team, chief, network, {}, [], said)


def test_what_a_turbines_shaft_takes_cools_the_gas_past_it(team):
    chief = team.member("chief@x.test", admin=True, analyst=True)

    def vessel(efficiency: float) -> float:
        network = drawn(
            node("bottle", "source", "Bottle", settings=NITROGEN, role="boundary"),
            node("vessel", "gas_junction", "Vessel", settings={"pressure": 2e5, "temperature": 300.0, "volume": 0.002}),
            node("out", "outlet", "Atmosphere", role="boundary"),
            edges=(
                edge("turbine", "bottle", "vessel", "turbine", "Turbine", settings={"efficiency": efficiency}),
                edge("vent", "vessel", "out", "gas_orifice", "Vent", settings={"cda": 2e-5}),
            ),
            run={"mode": "transient", "length": 0.3, "dt": 0.01},
        )
        return finished(team, chief, begun(start(team, chief, network)))["series"]["vessel.temperature"][-1]

    assert vessel(0.9) < vessel(0.01) - 20


def test_a_nozzle_anchored_to_its_measured_flow_finds_its_throat_area(team):
    chief = team.member("chief@x.test", admin=True, analyst=True)
    network = steady(
        node("bottle", "source", "Bottle", settings=NITROGEN, role="boundary"),
        node("out", "outlet", "Atmosphere", role="boundary"),
        edge("nozzle", "bottle", "out", "nozzle", "Nozzle", settings={"throat_area": 1e-5, "expansion_ratio": 3.0}),
    )
    flow = ran(team, chief, network, {})["series"]["nozzle.mass_flow"][-1]
    result = ran(team, chief, network, {"nozzle.flow": constant(1.2 * flow)}, [{"part": "nozzle", "link": "flow"}])
    (found,) = result["anchors"]
    assert found["key"] == "throat_area"
    assert found["value"] == pytest.approx(1.2e-5, rel=0.01)  # choked: its flow goes as its throat's area


# --- compressible liquids (water hammer) ----------------------------------------------------------------------------

LINE, BORE, PIECES = 3.0, 0.0127, 10  # a 3 m, 1/2 in line, drawn as ten
AREA = math.pi / 4 * BORE**2
SHUT = 0.004  # s: when its valve starts to close, over 2 ms
CLOSING = {"name": "MFV", "t": [0.0, SHUT, SHUT + 0.002, 1.0], "v": [1.0, 1.0, 0.0, 0.0]}


def feed_line(fluid: str = "liquid:Water", cda: float = 0.05 * AREA, pieces: int = PIECES, **more) -> dict:
    """A line from a tank at 600 psia to a valve, then 400 psia, cut into pieces with a node after each."""
    held = {"basis": "mass", "rows": [{"fluid": fluid, "x": 1}]}
    temperature = more.pop("temperature", 293.15)
    typed = more.pop("typed", 600 * PSI)
    outlet = more.pop("outlet", 400 * PSI)

    def at(id: str, type: str, role: str, **settings) -> dict:
        return node(id, type, role=role, mix=held, settings={"temperature": temperature, **settings})

    return drawn(
        at("tank", "tank", "boundary", mode="fixed", pressure=600 * PSI),
        *(at(f"n{i}", "junction", "interior", pressure=typed, volume=AREA * LINE / pieces) for i in range(pieces)),
        at("out", "outlet", "boundary", pressure=outlet),
        edges=(
            *(
                edge(
                    f"l{i}",
                    "tank" if i == 0 else f"n{i - 1}",
                    f"n{i}",
                    "line",
                    settings={"length": LINE / pieces, "diameter": BORE, "roughness": 1.5e-6},
                )
                for i in range(pieces)
            ),
            edge("mfv", f"n{pieces - 1}", "out", "valve", settings={"cda": cda, "opening_time": 1e-3}),
        ),
        run={"mode": "transient", "length": 0.012, "dt": 0.0002, "compressible": True, **more},
    )


def textbook(density: float, sound: float, cda: float = 0.05 * AREA, outlet: float = 400 * PSI) -> float:
    """The first spike at the valve of feed_line, Pa: the method of characteristics, as a textbook has it, with the
    valve's CdA falling in proportion to its position."""
    cells = 150
    step = LINE / cells / sound
    impedance = sound / AREA
    friction = 0.02 * (LINE / cells) / (2 * BORE * density * AREA**2)
    source = 600 * PSI
    flow = math.sqrt((source - outlet) / (friction * cells + 1 / (2 * density * cda**2)))
    flows = [flow] * (cells + 1)
    pressures = [source - friction * i * flow * flow for i in range(cells + 1)]
    highest = 0.0
    for tick in range(1, int(0.012 / step)):
        opened = cda * min(1.0, max(0.0, 1 - (tick * step - SHUT) / 0.002))
        ahead = [p + (impedance - friction * abs(q)) * q for p, q in zip(pressures[:-1], flows[:-1], strict=True)]
        behind = [p - (impedance - friction * abs(q)) * q for p, q in zip(pressures[1:], flows[1:], strict=True)]
        pressures = [source, *((a + b) / 2 for a, b in zip(ahead[:-1], behind[1:], strict=True)), 0.0]
        flows = [(source - behind[0]) / impedance]
        flows += [(a - b) / (2 * impedance) for a, b in zip(ahead[:-1], behind[1:], strict=True)]
        through, drop = 2 * density * opened**2, ahead[-1] - outlet
        last = (-through * impedance + math.sqrt((through * impedance) ** 2 + 4 * through * abs(drop))) / 2
        flows.append(math.copysign(last, drop))
        pressures[-1] = ahead[-1] - impedance * flows[-1]
        highest = max(highest, pressures[-1])
    return highest


@pytest.mark.parametrize(
    ("fluid", "temperature", "density", "sound"),
    [("liquid:Water", 293.15, 1000.0, 1488.0), ("liquid:Oxygen", 95.0, 1130.0, 893.0)],
)
def test_a_valve_closing_fast_spikes_as_a_textbook_has_it(team, fluid, temperature, density, sound):
    """Water hammer, with each node's liquid compressing: the spike at the valve is what the method of characteristics
    finds with the liquid's own speed of sound. Without it, it comes out nothing like it."""
    chief = team.member("chief@x.test", admin=True, analyst=True)
    network = feed_line(fluid, temperature=temperature)
    result = ran(team, chief, network, {"mfv.command": CLOSING})
    peak = result["peaks"]["n9"]
    assert peak["high"] == pytest.approx(textbook(density, sound), rel=0.015)
    assert max(result["series"]["n9.pressure"]) == pytest.approx(peak["high"])  # its results keep the spike's top
    assert SHUT < peak["high_at"] < SHUT + 0.006
    # It started settled: nothing moves until the valve does.
    before = [
        p for t, p in zip(result["times"], result["series"]["n9.pressure"], strict=True) if t < SHUT and p is not None
    ]
    assert max(before) - min(before) < 0.1 * PSI
    assert "stopped" not in result
    assert set(result["peaks"]) == {f"n{i}" for i in range(PIECES)}


def test_a_run_stops_where_a_liquid_boils_and_keeps_what_came_before(team):
    """A valve that lets three times the flow through: the wave comes back low enough to boil the water at it."""
    chief = team.member("chief@x.test", admin=True, analyst=True)
    network = feed_line(cda=0.15 * AREA, length=0.03)
    result = ran(team, chief, network, {"mfv.command": CLOSING})
    assert result["stopped"]["part"] == "n9"
    assert SHUT < result["times"][-1] <= result["stopped"]["at"] < 0.03
    assert min(p for p in result["series"]["n9.pressure"] if p is not None) > 0
    assert result["peaks"]["n9"]["high"] == pytest.approx(textbook(1000.0, 1488.0, 0.15 * AREA), rel=0.015)
    assert result["notes"][0].startswith("The run stopped at") and "boiling pressure" in result["notes"][0]


def test_liquid_nodes_start_from_the_steady_solution_or_as_typed(team):
    chief = team.member("chief@x.test", admin=True, analyst=True)
    still = {"mfv.command": constant(1.0)}
    first = {}
    for start_from in ("steady", "typed"):
        network = feed_line(pieces=3, typed=500 * PSI, length=0.002, start_from=start_from)
        first[start_from] = ran(team, chief, network, still)["series"]["n0.pressure"][0]
    network = feed_line(pieces=3)
    network["run"] = {"mode": "steady", "dt": 0.01}
    settled = ran(team, chief, network, still)["series"]["n0.pressure"][-1]
    assert first["steady"] == pytest.approx(settled, rel=1e-3)
    assert first["typed"] == pytest.approx(500 * PSI, rel=1e-3)


def test_a_node_closed_off_at_the_start_keeps_its_own_pressure(team):
    """A section trapped between two shut valves has no steady pressure: it starts at what's typed, and says so."""
    chief = team.member("chief@x.test", admin=True, analyst=True)
    network = feed_line(pieces=3, typed=550 * PSI, length=0.004)
    network["edges"][0] = edge("l0", "tank", "n0", "valve", settings={"cda": 1e-5, "position": 0.0})
    result = ran(team, chief, network, {"mfv.command": constant(0.0)})
    for i in range(3):
        assert result["series"][f"n{i}.pressure"][-1] == pytest.approx(550 * PSI, rel=1e-3)
    assert any("N0 is closed off at the start" in note for note in result["notes"]), result["notes"]


def test_a_time_step_too_long_for_a_pressure_wave_is_said(team):
    chief = team.member("chief@x.test", admin=True, analyst=True)
    coarse = ran(team, chief, feed_line(pieces=2, length=0.004, dt=0.001), {"mfv.command": constant(1.0)})
    (said,) = [note for note in coarse["notes"] if note.startswith("A pressure wave crosses")]
    tried = float(said.split("Try ")[1].split(" s")[0])
    fine = ran(team, chief, feed_line(pieces=2, length=0.002, dt=tried), {"mfv.command": constant(1.0)})
    assert not [note for note in fine["notes"] if note.startswith("A pressure wave crosses")]


def test_a_user_defined_liquid_compresses_by_its_bulk_modulus(team):
    chief = team.member("chief@x.test", admin=True, analyst=True)
    oil = added(team, chief, "liquid", "Oil", {"density": 870.0, "vapor_pressure": 100.0})
    network = feed_line(f"user:{oil['id']}")
    refused(team, chief, network, {}, [], "Oil has no viscosity, which L0's friction is worked out from")
    thick = {"density": 870.0, "vapor_pressure": 100.0, "viscosity": 5e-4}
    changed = team.client.patch(f"{API}/library/{oil['id']}", json={"name": "Oil", "properties": thick}, headers=chief)
    assert changed.status_code == 200, changed.text
    refused(team, chief, network, {}, [], "Oil has no bulk modulus, so it can't compress")
    changed = team.client.patch(
        f"{API}/library/{oil['id']}",
        json={"name": "Oil", "properties": {**thick, "bulk_modulus": 1.5e9}},
        headers=chief,
    )
    assert changed.status_code == 200, changed.text
    result = ran(team, chief, network, {"mfv.command": CLOSING})
    assert result["peaks"]["n9"]["high"] == pytest.approx(textbook(870.0, math.sqrt(1.5e9 / 870.0)), rel=0.015)
    # Off, it needs none.
    network["run"]["compressible"] = False
    assert "compress" not in script_text(team, chief, network).lower().replace("compressibleorifice", "")


def test_liquids_compress_only_where_a_network_says_so_over_time(team):
    """Off, or steady, a network's script is the one it was before liquids could compress."""
    chief = team.member("chief@x.test", admin=True, analyst=True)
    network = feed_line(pieces=2)
    assert "run.settle(" in script_text(team, chief, network)
    typed = {**network, "run": {**network["run"], "start_from": "typed"}}
    assert "run.settle(" not in script_text(team, chief, typed) and "run.compressible(" in script_text(
        team, chief, typed
    )
    for run in ({"mode": "transient", "length": 0.01, "dt": 0.001}, {"mode": "steady", "dt": 0.001}):
        before = script_text(team, chief, {**network, "run": run})
        assert "compressible" not in before and "run.settle(" not in before
        off = {**run, "compressible": run["mode"] == "steady", "start_from": "typed"}
        assert script_text(team, chief, {**network, "run": off}) == before


@pytest.mark.parametrize("extra", [{}, {"reseat_pressure": 200 * PSI}, {"stay_open": "yes"}])
def test_a_relief_valve_takes_the_top_off_a_water_hammer_spike(team, extra):
    """One at the end of a line that compresses: shut as the run settles its start, it opens as the valve beside it
    closes, and the spike comes out lower than without it."""
    chief = team.member("chief@x.test", admin=True, analyst=True)
    bare = feed_line(pieces=4)
    relieved_line = feed_line(pieces=4)
    relieved_line["nodes"].append(
        node(
            "vent", "outlet", role="boundary", mix=relieved_line["nodes"][-1]["mix"], settings={"pressure": ATMOSPHERE}
        )
    )
    settings = {"cda": 1e-5, "set_pressure": 660 * PSI, "cracking_margin": 0.05, **extra}
    relieved_line["edges"].append(edge("prv", "n3", "vent", "relief_valve", "PRV-1", settings=settings))
    spike = ran(team, chief, bare, {"mfv.command": CLOSING})["peaks"]["n3"]["high"]
    result = ran(team, chief, relieved_line, {"mfv.command": CLOSING})
    assert result["series"]["prv.position"][0] == 0.0
    assert max(result["series"]["prv.position"]) > 0.1
    assert 640 * PSI < result["peaks"]["n3"]["high"] < spike - 20 * PSI
    assert any("cracked" in one for one in result["notes"]), result["notes"]


def test_a_tanks_ullage_and_gas_supply_hold_while_its_liquid_line_settles(team):
    chief = team.member("chief@x.test", admin=True, analyst=True)
    network = feed_line(pieces=3, length=0.002)
    network["nodes"][0] = node(
        "tank",
        "tank",
        role="interior",
        mix={"basis": "volume", "rows": [{"fluid": "liquid:Water", "x": 0.7}, {"fluid": "gas:Nitrogen", "x": 0.3}]},
        settings={"mode": "ullage", "volume": 0.02, "pressure": 600 * PSI, "temperature": 293.15},
    )
    network["nodes"].append(
        node("gn2", "source", role="boundary", mix=HOLDS_NITROGEN, settings={"pressure": 700 * PSI})
    )
    network["edges"].append(edge("reg", "gn2", "tank", "gas_orifice", settings={"cda": 1e-6}))
    result = ran(team, chief, network, {"mfv.command": constant(1.0)})
    assert result["series"]["tank.pressure"][0] == pytest.approx(600 * PSI, rel=1e-3)
    flows = [result["series"][f"{one}.mass_flow"][0] for one in ("l0", "l2", "mfv")]
    assert flows[0] > 0.1 and flows == pytest.approx([flows[0]] * 3, rel=1e-3)


def test_what_a_compressible_run_takes_for_granted_and_finds_is_kept(team):
    chief = team.member("chief@x.test", admin=True, analyst=True)
    network = feed_line(pieces=2, length=0.002)
    response = start(team, chief, network)
    assert response.status_code == 201, response.text
    said = response.json()["assumptions"]
    result = finished(team, chief, response.json()["id"])
    words = " ".join(one["text"] for one in said["model"])
    for part in (
        "Liquid compresses in N0 and N1",
        "from the steady solution",
        "No gas is dissolved or trapped",
        "stops where",
    ):
        assert part in words, words
    assert "doesn't compress" not in words
    typed = {**network, "run": {**network["run"], "start_from": "typed"}}
    response = start(team, chief, typed)
    finished(team, chief, response.json()["id"])
    assert "start at the pressures typed" in " ".join(one["text"] for one in response.json()["assumptions"]["model"])
    made = make(team, chief)
    peaks = [{"part": part, "name": part, **one} for part, one in result["peaks"].items()]
    details = {"assumptions": said, "peaks": peaks, "stopped": {"part": "n1", "name": "n1", "at": 0.001}}
    record = {"mode": "transient", "length": 0.002, "dt": 0.0002, "rtol": 1e-6, "revision": 1, "details": details}
    kept = team.client.post(f"{API}/networks/{made['id']}/history", json=record, headers=chief)
    assert kept.status_code == 201, kept.text
    assert kept.json()["details"]["peaks"] == peaks
    assert kept.json()["details"]["stopped"]["at"] == 0.001
    for why in ("emptied", "sequence"):  # a non-mixed tank's, and a Stop run's
        details["stopped"]["why"] = why
        kept = team.client.post(f"{API}/networks/{made['id']}/history", json=record, headers=chief)
        assert kept.status_code == 201, kept.text
        assert kept.json()["details"]["stopped"]["why"] == why


def test_a_compressed_liquid_below_boiling_stays_liquid_as_a_run_goes():
    """FullFlow's Lookup updates what it was given in place where it can, which for ThermoProp's own state would read
    vapor's density (0.007 kg/m³) where a step ends below boiling."""
    code = """
from fullflow import Lookup, Network, State
from thermoprop import Fluid
from yjsp_server.simulation.library import compressible_at
pressure = State(3e6)
water = Lookup("water", Network("n"), compressible_at(Fluid), "Water", pressure=pressure, temperature=State(293.15))
print(water.density.value)
pressure.value = 1000.0
print(water.density.value)
"""
    done = subprocess.run([sys.executable, "-c", code], capture_output=True, text=True, check=True)
    assert [round(float(line)) for line in done.stdout.split()] == [1000, 998]


# --- segments -------------------------------------------------------------------------------------------------------
# A node cut into segments (web/src/fullflow/segments.ts) comes spread out, as the web app sends it: these do the same.

N2 = {"basis": "mass", "rows": [{"fluid": "gas:Nitrogen", "x": 1}]}


def cut(of: str, kind: str, index: int, count: int) -> dict:
    return {"segment": {"of": of, "kind": kind, "index": index, "count": count}}


def tube(
    id: str, name: str, count: int, *, volume: float, length: float, roughness: float = 1.5e-6, **settings
) -> list:
    """A segmentized gas node: its segments, and the lines between them."""
    diameter = math.sqrt(4 * volume / (math.pi * length))
    nodes = [
        node(
            f"{id}-s{at}",
            "gas_junction",
            f"{name}-segment-{at}",
            role="interior",
            mix=N2,
            settings={"volume": volume / count, **settings},
            **cut(id, "segment", at, count),
        )
        for at in range(1, count + 1)
    ]
    lines = [
        edge(
            f"{id}-e{at}",
            f"{id}-s{at}",
            f"{id}-s{at + 1}",
            "gas_line",
            f"{name}-edge-{at}",
            settings={"length": length / (count - 1), "diameter": diameter, "roughness": roughness},
            **cut(id, "edge", at, count),
        )
        for at in range(1, count)
    ]
    return [*nodes, *lines]


def wall(id: str, name: str, count: int, *, mass: float, length: float, **settings) -> list:
    """A segmentized solid node: its segments, and the conduction between them."""
    nodes = [
        solid(f"{id}-s{at}", f"{name}-segment-{at}", mass=mass / count, **settings) | cut(id, "segment", at, count)
        for at in range(1, count + 1)
    ]
    between = [
        heat(f"{id}-e{at}", f"{id}-s{at}", f"{id}-s{at + 1}", "conduction", length=length / count, through="solid")
        | {"name": f"{name}-edge-{at}"}
        | cut(id, "edge", at, count)
        for at in range(1, count)
    ]
    return [*nodes, *between]


def cooled(count: int = 3, run: dict | None = None, **film) -> dict:
    """Cold nitrogen through a hot tube of so many segments, its wall in as many, a heat edge from each to its own."""
    parts = [
        *tube("t", "Tube", count, volume=1.27e-4, length=1.0, pressure=2e6, temperature=300.0),
        *wall("w", "Wall", count, mass=0.3, length=1.0, temperature=500.0),
        *(
            heat(f"h-s{at}", f"w-s{at}", f"t-s{at}", "convection", area=0.04 / count, **film)
            | {"name": f"Film-{at}"}
            | cut("h", "segment", at, count)
            for at in range(1, count + 1)
        ),
    ]
    return drawn(
        node("up", "source", "Supply", role="boundary", mix=N2, settings={"pressure": 2.2e6, "temperature": 300.0}),
        node("out", "outlet", "Out", role="boundary", mix=N2, settings={"pressure": 1e5, "temperature": 300.0}),
        *(one for one in parts if "source" not in one),
        edges=(
            edge("in", "up", "t-s1", "gas_orifice", "Inlet", settings={"cda": 3e-5}),
            edge("ex", f"t-s{count}", "out", "gas_orifice", "Exit", settings={"cda": 1e-5}),
            *(one for one in parts if "source" in one),
        ),
        materials=[INCONEL],
        fluids=["gas:Nitrogen"],
        run=run or {"mode": "transient", "length": 0.2, "dt": 0.02},
    )


def test_a_segmentized_solid_conducts_through_its_own_section(team):
    """A bar of 3 segments, each a third of its length from the next: heat goes between them through its volume over its
    length."""
    chief = team.member("chief@x.test", admin=True, analyst=True)
    parts = wall("bar", "Bar", 3, mass=0.3, length=0.3, temperature=400.0)
    parts[0]["settings"]["temperature"] = 500.0
    result = finished(team, chief, begun(start(team, chief, solids(*parts, length=0.05))))
    made = library_material(INCONEL, 500.0)
    k = 2 / (1 / made["conductivity"] + 1 / library_material(INCONEL, 400.0)["conductivity"])
    section = (0.1 / made["density"]) / 0.1  # a segment's volume over its length
    assert result["series"]["bar-e1.heat_rate"][0] == pytest.approx(k * section / 0.1 * 100, rel=0.02)


def test_a_flow_correlation_reads_the_flow_past_each_segment(team):
    """Dittus-Boelter along a segmentized tube: each segment's heat is its own flow's, as the correlation has it by hand."""
    from thermoprop import Fluid

    chief = team.member("chief@x.test", admin=True, analyst=True)
    result = finished(team, chief, begun(start(team, chief, cooled(correlation="DittusBoelter"))))
    series = {key: values[-1] for key, values in result["series"].items()}
    diameter = math.sqrt(4 * 1.27e-4 / math.pi)
    for at, line in ((1, 1), (2, 2), (3, 2)):  # the last segment's flow is what comes from the one before it
        gas = Fluid("Nitrogen", pressure=series[f"t-s{at}.pressure"], temperature=series[f"t-s{at}.temperature"])
        reynolds = 4 * abs(series[f"t-e{line}.mass_flow"]) / (math.pi * diameter * gas.dynamic_viscosity)
        prandtl = gas.dynamic_viscosity * gas.specific_heat_cp / gas.thermal_conductivity
        assert reynolds > 10_000
        h = 0.023 * reynolds**0.8 * prandtl**0.4 * gas.thermal_conductivity / diameter
        moved = h * 0.04 / 3 * (series[f"w-s{at}.temperature"] - series[f"t-s{at}.temperature"])
        assert series[f"h-s{at}.heat_rate"] == pytest.approx(moved, rel=0.01)
    assert series["t-s3.temperature"] > series["t-s1.temperature"]


@pytest.mark.parametrize("kind", ["Gnielinski", "Petukhov", "SiederTate"])
def test_the_other_flow_correlations_run_and_with_no_flow_too(team, kind):
    """Each runs along a tube, near Dittus-Boelter's heat; and with the tube shut off, on laminar flow's."""
    chief = team.member("chief@x.test", admin=True, analyst=True)
    short = {"mode": "transient", "length": 0.06, "dt": 0.02}
    going = finished(team, chief, begun(start(team, chief, cooled(2, short, correlation=kind))))
    usual = finished(team, chief, begun(start(team, chief, cooled(2, short, correlation="DittusBoelter"))))
    assert going["series"]["h-s1.heat_rate"][-1] == pytest.approx(usual["series"]["h-s1.heat_rate"][-1], rel=0.35)
    shut = cooled(2, short, correlation=kind)
    shut["edges"] = [one for one in shut["edges"] if one["id"] != "ex"]
    shut["nodes"] = [one for one in shut["nodes"] if one["id"] != "out"]
    next(one for one in shut["nodes"] if one["id"] == "up")["settings"]["pressure"] = 2e6
    still = finished(team, chief, begun(start(team, chief, shut)))
    # 3.66 k / D is about 7.5 W/m²/K: through half of 0.04 m², and 200 K, some 30 W.
    assert 20 < still["series"]["h-s1.heat_rate"][-1] < 60


def test_a_liquids_wall_correlation_runs_steady(team):
    """Steady, a heated wall settles where the water takes all its heat, however far off its starting temperature is."""
    chief = team.member("chief@x.test", admin=True, analyst=True)
    network = cooled(2, {"mode": "steady", "length": 1, "dt": 0.05}, correlation="SiederTate")
    water = {"basis": "mass", "rows": [{"fluid": "liquid:Water", "x": 1}]}
    for one in network["nodes"]:
        if one.get("domain") == "thermal":
            one["settings"]["heat"] = 10_000.0
            continue
        one["mix"] = water
        one["type"] = {"source": "tank", "gas_junction": "junction", "outlet": "outlet"}[one["type"]]
        if one["id"] == "up":
            one["settings"]["mode"] = "fixed"
    for one in network["edges"]:
        one["type"] = {"gas_line": "line", "gas_orifice": "orifice"}.get(one["type"], one["type"])
    network["fluids"] = ["liquid:Water"]
    result = finished(team, chief, begun(start(team, chief, network)))
    series = {key: values[-1] for key, values in result["series"].items()}
    assert series["h-s1.heat_rate"] + series["h-s2.heat_rate"] == pytest.approx(20_000, rel=1e-3)
    assert 301 < series["t-s1.temperature"] < series["w-s1.temperature"] < 373


@pytest.mark.parametrize("kind", ["Gnielinski", "Petukhov", "SiederTate", "DittusBoelter"])
def test_a_flow_correlation_works_along_a_node_in_one_piece(team, kind):
    """With no segments, it reads the average of what flows in and out, through a tube of the heat edge's diameter: with the
    flow settled, near what the same tube's segments pass."""
    chief = team.member("chief@x.test", admin=True, analyst=True)
    cut = finished(team, chief, begun(start(team, chief, cooled(2, correlation=kind))))
    network = cooled(2, correlation=kind)
    diameter = next(one for one in network["edges"] if one["type"] == "gas_line")["settings"]["diameter"]
    vessel = {**next(one for one in network["nodes"] if one["id"] == "t-s1"), "id": "t", "name": "Tube"}
    vessel["settings"] = {**vessel["settings"], "volume": 1.27e-4}
    vessel.pop("segment")
    network["nodes"] = [one for one in network["nodes"] if not one["id"].startswith("t-s")] + [vessel]
    network["edges"] = [one for one in network["edges"] if one["type"] != "gas_line"]
    for one in network["edges"]:
        for end in ("source", "target"):
            if one[end]["node"].startswith("t-s"):
                one[end] = {**one[end], "node": "t"}
        if one["type"] == "convection":
            one.pop("segment", None)
            one["settings"] = {**one["settings"], "diameter": diameter, "roughness": 1.5e-6}
    whole = finished(team, chief, begun(start(team, chief, network)))

    def heat_of(result: dict) -> float:
        return sum(
            values[-1] for key, values in result["series"].items() if key.endswith(".heat_rate") and key[0] == "h"
        )

    assert heat_of(whole) == pytest.approx(heat_of(cut), rel=0.1)
    if kind in ("Gnielinski", "Petukhov"):
        next(one for one in network["edges"] if one["type"] == "convection")["settings"].pop("roughness")
        refused(team, chief, network, {}, [], "absolute roughness")


def test_correlations_a_run_cant_read_are_refused(team):
    chief = team.member("chief@x.test", admin=True, analyst=True)
    refused(team, chief, cooled(correlation="Bartz"), {}, [], "needs a chamber's combustion gas")
    refused(team, chief, cooled(correlation="Miropolskii"), {}, [], "one part of what Boiling")


def test_one_knob_turns_every_segments_coefficient(team):
    """A fit to a thermocouple on one segment of the wall: the film's coefficient turns on all three heat edges as one."""
    chief = team.member("chief@x.test", admin=True, analyst=True)
    truth = finished(team, chief, begun(start(team, chief, cooled(coefficient=400.0))))
    channel = {"name": "TC-2", "t": truth["times"], "v": truth["series"]["w-s2.temperature"]}
    knob = {"part": "h-s1", "key": "coefficient", "also": ["h-s2", "h-s3"]}
    network, series = cooled(coefficient=150.0), {"w-s2.temperature": channel}
    found = ran(team, chief, network, series, path="fits", knobs=[knob])["fit"]
    assert found["knobs"][0]["value"] == pytest.approx(400.0, rel=0.02)
    assert [one["output"] for one in found["compared"]] == ["w-s2.temperature"]
    body = {"network": cooled(correlation="DittusBoelter"), "series": series, "knobs": [knob]}
    response = team.client.post(f"{API}/fits", json=body, headers=chief)
    assert response.status_code == 422 and "no coefficient of its own to fit" in response.json()["message"]


def test_one_knob_turns_every_lines_friction(team):
    chief = team.member("chief@x.test", admin=True, analyst=True)
    network = cooled(coefficient=100.0)
    for one in network["edges"]:
        if one["type"] == "gas_line":
            one["settings"]["length"] = 20.0  # long enough for its friction to show
    truth_of = json.loads(json.dumps(network))
    for one in truth_of["edges"]:
        if one["type"] == "gas_line":
            one["settings"]["roughness"] = 1e-3
    truth = finished(team, chief, begun(start(team, chief, truth_of)))
    series = {"t-s3.pressure": {"name": "PT-3", "t": truth["times"], "v": truth["series"]["t-s3.pressure"]}}
    knob = {"part": "t-e1", "key": "roughness", "also": ["t-e2"]}
    found = ran(team, chief, network, series, path="fits", knobs=[knob])["fit"]
    assert found["knobs"][0]["value"] == pytest.approx(1e-3, rel=0.05)
    body = {"network": network, "series": series, "knobs": [{**knob, "also": ["ex"]}]}
    response = team.client.post(f"{API}/fits", json=body, headers=chief)
    assert response.status_code == 422 and "can't be fitted as one with Exit's" in response.json()["message"]


def test_a_run_says_what_segments_take_for_granted(team):
    chief = team.member("chief@x.test", admin=True, analyst=True)
    response = start(team, chief, cooled(correlation="Gnielinski"))
    assert response.status_code == 201, response.text
    said = response.json()["assumptions"]
    words = " ".join(one["text"] for one in said["model"])
    for wanted in (
        "Tube: equal volumes along a round tube",
        "Wall: equal masses",
        "area is shared equally",
        "Gnielinski: developed turbulent flow",
    ):
        assert wanted in words
    assert not any("segment-2" in one["name"] for one in said["defaults"])
    team.client.delete(f"{API}/runs/{response.json()['id']}", headers=chief)


def test_the_script_downloaded_runs_on_its_own(team, tmp_path):
    """The script's Download has the site's own code and its data in it: with only FullFlow installed, it runs, and gives what
    the site's run gives."""
    chief = team.member("chief@x.test", admin=True, analyst=True)
    network = cooled(2, {"mode": "transient", "length": 0.06, "dt": 0.02}, correlation="Gnielinski")
    series = {"up.pressure": {"name": "Table", "t": [0, 0.06], "v": [2.2e6, 2.4e6]}}
    result = finished(team, chief, begun(start(team, chief, network, series)))
    body = {"network": network, "series": series, "standalone": True}
    response = team.client.post(f"{API}/script", json=body, headers=chief)
    assert response.status_code == 200, response.text
    file = tmp_path / "tube.py"
    file.write_text(response.json()["script"], encoding="utf-8")
    alone = subprocess.run(  # noqa: S603 (the site's own script, as a person runs it: its packages, and none of the site)
        [sys.executable, "-c", _ALONE, str(file)], capture_output=True, text=True, cwd=tmp_path, timeout=120
    )
    assert alone.returncode == 0, alone.stderr
    rows = list(csv.DictReader((tmp_path / "tube.csv").open(encoding="utf-8")))
    assert float(rows[-1]["Film-1 heat_rate"]) == pytest.approx(result["series"]["h-s1.heat_rate"][-1], rel=1e-6)


# Runs a script with nothing of the site's to import.
_ALONE = """
import runpy, sys
class Refuse:
    def find_spec(self, name, path=None, target=None):
        if name.split(".")[0] == "yjsp_server":
            raise ImportError(name)
sys.meta_path.insert(0, Refuse())
runpy.run_path(sys.argv[1], run_name="__main__")
"""


# --- segments run as lossless -------------------------------------------------------------------------------------------


def copv(count: int = 4, dt: float = 0.01, length: float = 0.05, **tubing) -> dict:
    """A 55 L nitrogen vessel at 310 bar, 0.25 m wide, in so many segments (1: in one piece), blowing down to the air."""
    made = {"volume": 0.055, "length": 1.1303, "pressure": 3.1e7, "temperature": 293.0, **tubing}
    whole = {key: value for key, value in made.items() if key not in ("length", "roughness")}
    parts = (
        tube("c", "COPV", count, **made)
        if count > 1
        else [node("c-s1", "gas_junction", "COPV", role="interior", mix=N2, settings=whole)]
    )
    return drawn(
        node("out", "outlet", "Out", role="boundary", mix=N2, settings={"pressure": 1e5, "temperature": 293.0}),
        *(one for one in parts if "source" not in one),
        edges=(
            edge("ex", f"c-s{count}", "out", "gas_orifice", "Exit", settings={"cda": 2.8e-5}),
            *(one for one in parts if "source" in one),
        ),
        fluids=["gas:Nitrogen"],
        run={"mode": "transient", "length": length, "dt": dt},
    )


def test_a_wide_vessels_segments_run_as_lossless(team):
    """Friction between them is too little to solve for: they share a pressure, come out as the vessel in one piece does,
    and the run says so as it starts, and in what it takes for granted."""
    chief = team.member("chief@x.test", admin=True, analyst=True)
    started = start(team, chief, copv(length=0.5)).json()
    [warning] = started["warnings"]
    assert "the fluid nodes in COPV are treated as lossless" in warning
    assert {"about": "Segments", "text": warning} in started["assumptions"]["model"]
    cut_up = finished(team, chief, started["id"])
    whole = start(team, chief, copv(1, length=0.5)).json()
    assert whole["warnings"] == []
    whole = finished(team, chief, whole["id"])
    series = cut_up["series"]
    assert series["c-s1.pressure"] == series["c-s4.pressure"]
    assert series["c-s4.pressure"][-1] < 2.95e7
    for output in ("pressure", "temperature"):
        assert series[f"c-s4.{output}"][-1] == pytest.approx(whole["series"][f"c-s1.{output}"][-1], rel=1e-5)
    # Each line carries what the segments before it gave up: a quarter, a half, and three quarters of what leaves.
    for at in (1, 2, 3):
        assert series[f"c-e{at}.mass_flow"][-1] == pytest.approx(series["ex.mass_flow"][-1] * at / 4, rel=0.02)
    assert not any("lossless" in note for note in cut_up["notes"])


@pytest.mark.parametrize(
    "network",
    [
        cooled(coefficient=500.0),  # a tube as narrow as its openings: its friction matters
        copv(dt=0.001),  # shorter than sound takes to cross it: a pressure wave could be followed
        copv(volume=0.0003),
    ],
    ids=["tube", "short steps", "narrow vessel"],
)
def test_segments_keep_their_friction_where_it_could_matter(team, network):
    chief = team.member("chief@x.test", admin=True, analyst=True)
    assert start(team, chief, network).json()["warnings"] == []


def test_a_vessel_whose_gas_can_boil_keeps_the_lines_between_its_segments(team):
    """With two-phase flow, nitrogen runs on parts of its own, which solve for so little friction: nothing's left out, and
    the segments still come out as the vessel in one piece."""
    chief = team.member("chief@x.test", admin=True, analyst=True)
    ends = []
    for count in (4, 1):
        network = copv(count, length=0.2)
        network["run"].update(compressible=True, two_phase=True)
        started = start(team, chief, network).json()
        assert started["warnings"] == []
        ends.append(finished(team, chief, started["id"])["series"][f"c-s{count}.pressure"][-1])
    assert ends[0] == pytest.approx(ends[1], rel=1e-4)


def test_a_run_says_if_friction_it_left_out_would_have_mattered(team):
    """A small bottle, empty at the start, filled at once from a far higher pressure, feeds the vessel far faster than
    where it started says it could."""
    chief = team.member("chief@x.test", admin=True, analyst=True)
    network = copv(pressure=1e5, roughness=1e-3)
    boundary = {"pressure": 3e7, "temperature": 293.0}
    network["nodes"] += [
        node("up", "source", "Supply", role="boundary", mix=N2, settings=boundary),
        node(
            "b",
            "gas_junction",
            "Bottle",
            role="interior",
            mix=N2,
            settings={"volume": 0.01, **boundary, "pressure": 1e5},
        ),
    ]
    network["edges"] += [
        edge("fill", "up", "b", "gas_orifice", "Fill", settings={"cda": 3e-3}),
        edge("feed", "b", "c-s1", "gas_orifice", "Feed", settings={"cda": 5e-3}),
    ]
    started = start(team, chief, network).json()
    assert started["warnings"]
    notes = finished(team, chief, started["id"])["notes"]
    assert any(note.startswith("COPV ran as lossless between its segments, but at the flow it had") for note in notes)


def test_a_supernode_changes_nothing_that_runs(team):
    """Parts put in a supernode are the network's as they were: it's kept as sent, and it runs, and is written, the same."""
    chief = team.member("chief@x.test", admin=True, analyst=True)
    plain = drain()
    gathered = {
        **plain,
        "nodes": [{**one, "within": "g1"} for one in plain["nodes"][:1]] + plain["nodes"][1:],
        "edges": [{**one, "within": "g1"} for one in plain["edges"]],
        "supers": [
            {
                "id": "g1",
                "name": "Tank side",
                "x": 0,
                "y": 0,
                "joins": [{"item": plain["nodes"][1]["id"], "port": "w", "at": "e", "end": None, "x": 160, "y": 0}],
            }
        ],
    }
    assert script_text(team, chief, gathered) == script_text(team, chief, plain)
    made = make(team, chief)
    saved(team, chief, made, gathered, made["version"])
    assert opened(team, chief, made)["network"] == gathered
    before, after = (ran(team, chief, one, {}) for one in (plain, gathered))
    assert (before["times"], before["series"]) == (after["times"], after["series"])
