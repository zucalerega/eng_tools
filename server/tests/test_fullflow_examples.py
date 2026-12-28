"""The examples a new network can start as: each made whole, by anyone, with its run, and its sweep and test."""

import json

import pytest

from yjsp_server.fullflow import examples

from .test_fullflow import API, finished, opened, start
from .test_yorg import upload


@pytest.fixture
def bob(team):
    return team.member("bob@x.test")  # neither an admin nor an analyst


def added(team, who, key: str) -> dict[str, int]:
    """An example's files, added to Yorg, as the web app adds them: each one's test."""
    listed = {one["key"]: one for one in team.client.get(f"{API}/examples", headers=who).json()}
    tests = {}
    for one in listed[key]["files"]:
        csv = team.client.get(f"{API}/examples/{key}/files/{one['file']}", headers=who)
        assert csv.status_code == 200
        made = upload(team, who, csv.content, one["file"], name=one["name"])
        assert (made["status"], made["error"]) == ("ready", None)
        tests[one["file"]] = made["id"]
    return tests


def made(team, who, key: str, **body) -> dict:
    response = team.client.post(f"{API}/examples/{key}", json={"name": "Mine", **body}, headers=who)
    assert response.status_code == 201, response.text
    return response.json()


def read(team, who, network: dict, what: str):
    response = team.client.get(f"{API}/networks/{network['id']}/{what}", headers=who)
    assert response.status_code == 200, response.text
    return response.json()


def test_the_examples_are_listed_for_everyone(team, bob):
    listed = team.client.get(f"{API}/examples", headers=bob).json()
    assert [one["key"] for one in listed] == list(examples.KEYS)
    assert all(one["label"] and one["name"] for one in listed)
    assert [one["file"] for one in listed[0]["files"]] == ["simple-blowdown.test.csv", "simple-blowdown.run.csv"]


@pytest.mark.parametrize("key", examples.KEYS)
def test_an_example_is_made_whole(team, bob, key):
    tests = added(team, bob, key)
    network = made(team, bob, key, tests=tests, yorg_folder_id=3)
    assert (network["name"], network["revision"], network["yorg_folder_id"]) == ("Mine", 1, 3)
    assert network["created_by"]["email"] == "bob@x.test"
    assert network["description"]
    drawn = network["network"]
    assert drawn["nodes"] and drawn["edges"]
    assert examples.STANDS_IN not in json.dumps(drawn)  # nothing left standing in
    (run,) = read(team, bob, network, "history")
    assert (run["number"], run["revision"], run["mode"]) == (1, 1, drawn["run"]["mode"])
    assert run["details"]["example"] is True
    if run["mode"] == "steady":
        assert run["values"] and run["yorg_dataset_id"] is None
    else:
        assert run["yorg_dataset_id"] == tests[f"{key}.run.csv"]


def test_the_simple_blowdown_has_a_test_to_fit_to_and_a_sweep(team, bob):
    tests = added(team, bob, "simple-blowdown")
    network = made(team, bob, "simple-blowdown", tests=tests)
    (test,) = network["network"]["tests"]
    assert test["dataset"] == tests["simple-blowdown.test.csv"]
    assert test["measured"]["p1.pressure"]["channel"] == "PT-1"
    assert network["network"]["test"] == test["id"]
    (listed,) = read(team, bob, network, "sweeps")
    assert (listed["state"], listed["points"]) == ("done", 12)
    sweep = read(team, bob, network, "sweeps/1")
    assert (sweep["count"], len(sweep["records"])) == (12, 12)
    traces = read(team, bob, network, "sweeps/1/traces?output=p1.pressure")
    at = sweep["names"].index("p1.pressure")
    assert len(traces["t"]) == sweep["samples"]
    for record in sweep["records"]:  # each run's trace is its own: it ends where the run did
        trace = traces["traces"][str(record["point"])]
        assert trace[0] == pytest.approx(200e5, rel=1e-3)
        assert trace[-1] == pytest.approx(record["last"][at], rel=1e-4)


def test_an_examples_material_is_added_once(team, bob):
    first, second = (made(team, bob, "copv-blowdown") for _ in range(2))
    entries = team.client.get(f"{API}/library", headers=bob).json()["entries"]
    (material,) = [one for one in entries if one["name"] == "Carbon fiber (example)"]
    for network in (first, second):
        assert f"user:{material['id']}" in network["network"]["materials"]


def test_a_run_with_no_test_in_yorg_is_left_out(team, bob):
    network = made(team, bob, "simple-blowdown")
    assert read(team, bob, network, "history") == []
    assert network["network"]["tests"][0]["dataset"] is None


def test_theres_no_such_example(team, bob):
    for response in (
        team.client.post(f"{API}/examples/nothing", json={"name": "Mine"}, headers=bob),
        team.client.get(f"{API}/examples/nothing/files/a.csv", headers=bob),
        team.client.get(f"{API}/examples/nitrous/files/a.csv", headers=bob),
    ):
        assert (response.status_code, response.json()["error"]["code"]) == (404, "not_found")


def test_the_kept_runs_are_what_the_networks_give_now(team):
    """A steady one run again: a change to what FullFlow works out means making the examples again (make.mjs)."""
    chief = team.member("chief@x.test", admin=True, analyst=True)
    network = made(team, chief, "turbopump")
    (kept,) = read(team, chief, network, "history")
    run = start(team, chief, opened(team, chief, network)["network"])
    assert run.status_code == 201, run.text
    done = finished(team, chief, run.json()["id"])
    for name, value in kept["values"].items():
        assert done["series"][name][-1] == pytest.approx(value, rel=1e-3), name
