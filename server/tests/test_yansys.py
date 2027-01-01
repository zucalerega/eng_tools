"""Yansys on the server: analyses saved one version at a time, with their history and what their load cases came to; who
sees and changes them; and the materials."""

import io
import math
import zipfile

import pytest

from yjsp_server.yansys import materials, templates

API = "/api/yansys"


def model(**more) -> dict:
    """A model of a part with one load, one support, and one load case."""
    return {
        "format": 1,
        "part": {"file": 7, "version": 2, "path": "Valve/Body.SLDPRT", "configuration": "Default"},
        "material": {"from": "library:al-6061-t6"},
        "supports": [{"id": "s1", "name": "Bolted face", "type": "fixed", "faces": [3]}],
        "loads": [{"id": "l1", "name": "MEOP", "type": "pressure", "faces": [1], "magnitude": "=MEOP"}],
        "cases": [{"id": "c1", "name": "Proof", "type": "static", "loads": [{"load": "l1", "factor": "1.5"}]}],
        "requirements": [{"id": "r1", "name": "No yield", "case": "c1"}],
        "sheets": [{"id": "h1", "name": "Loads", "cells": {"A1": {"text": "=2 MPa", "name": "MEOP"}}}],
        **more,
    }


RESULT = {
    "inputs": "abc123",
    "values": {"max_von_mises": 1.2e8, "frequencies": [100.0, 250.0], "buckling": None},
    "mesh": {"nodes": 12000, "elements": 7000, "size": 0.002},
    "solver": "CalculiX 2.21",
    "elapsed": 3.2,
}
CARD = {"youngs_modulus": 70e9, "poissons_ratio": 0.33, "density": 2700.0}


@pytest.fixture
def ann(team):
    return team.member("ann@example.com", admin=True)


@pytest.fixture
def ben(team):
    return team.member("ben@example.com", admin=True)


def make(team, who, name: str = "Valve body", **body) -> dict:
    made = team.client.post(f"{API}/analyses", json={"name": name, **body}, headers=who)
    assert made.status_code == 201, made.text
    return made.json()


def save(team, who, analysis: dict, sent: dict, version: int):
    return team.client.put(
        f"{API}/analyses/{analysis['id']}/model", json={"model": sent, "version": version}, headers=who
    )


def opened(team, who, analysis: dict) -> dict:
    response = team.client.get(f"{API}/analyses/{analysis['id']}", headers=who)
    assert response.status_code == 200, response.text
    return response.json()


# --- who sees and changes what ------------------------------------------------------------------------------------


@pytest.fixture
def valve(team, ann):
    """A part in a folder the crew can see: cat and dan, who aren't admins, view it, lee leads it, and eve has nothing."""
    people = {name: team.member(f"{name}@example.com") for name in ("cat", "dan", "lee", "eve")}
    body = part(team, ann, "Valve/Body.STEP")
    for name, role in (("cat", "viewer"), ("dan", "viewer"), ("lee", "lead")):
        team.grant(ann, "Valve", f"{name}@example.com", role)
    return people, body


def part(team, ann, path: str) -> dict:
    team.client.post("/api/folders", json={"path": path.split("/")[0]}, headers=ann)
    checked_in = team.checkin(ann, {path: b"solid"})
    assert checked_in.status_code == 200, checked_in.text
    return {"file": checked_in.json()["files"][0]["file"]["id"], "version": 1, "path": path}


def editor(team, who, analysis: dict, name: str, method: str = "PUT"):
    user = team.ids[f"{name}@example.com"]
    return team.client.request(method, f"{API}/analyses/{analysis['id']}/editors/{user}", headers=who)


def may(seen: dict) -> tuple[bool, bool, bool]:
    return seen["can_edit"], seen["can_share"], seen["can_delete"]


def test_anyone_signed_in_uses_it(team):
    cat = team.member("cat@example.com")
    for path in ("/analyses", "/materials"):
        assert team.client.get(f"{API}{path}", headers=cat).status_code == 200
        assert team.client.get(f"{API}{path}").status_code == 401


def test_only_its_maker_leads_admins_and_who_they_add_change_it(team, ann, valve):
    people, body = valve
    made = make(team, people["cat"], model=model(part=body))
    assert {name: may(opened(team, who, made)) for name, who in people.items() if name != "eve"} == {
        "cat": (True, True, True),
        "dan": (False, False, False),
        "lee": (True, True, False),
    }
    assert may(opened(team, ann, made)) == (True, True, True)

    url = f"{API}/analyses/{made['id']}"
    attempts = [
        ("PUT", "/model", {"model": model(part=body, cases=[]), "version": 1}),
        ("PATCH", "", {"name": "Dan's"}),
        ("PUT", "/results/c1", RESULT),
        ("PATCH", "/revisions/1", {"note": "Dan's"}),
        ("POST", "/revisions/1/restore", {"version": 1}),
    ]
    for method, path, sent in attempts:
        refused = team.client.request(method, url + path, json=sent, headers=people["dan"])
        assert (refused.status_code, refused.json()["error"]) == (403, "not_an_editor"), path
    assert "Only Cat, the people added to Valve body" in refused.json()["message"]
    assert opened(team, people["cat"], made)["version"] == 1  # as it was
    # To read, and to copy, which makes it dan's own.
    assert team.client.get(f"{url}/revisions/1", headers=people["dan"]).status_code == 200
    copy = team.client.post(f"{url}/duplicate", headers=people["dan"]).json()
    assert (copy["created_by"]["name"], copy["editors"], may(copy)) == ("Dan", [], (True, True, True))

    assert save(team, people["lee"], made, model(part=body), 1).status_code == 200
    assert save(team, ann, made, model(part=body), 2).status_code == 200


def test_someone_added_changes_it_and_adds_no_one(team, valve):
    people, body = valve
    made = make(team, people["cat"], model=model(part=body))
    refused = editor(team, people["dan"], made, "dan")
    assert (refused.status_code, refused.json()["error"]) == (403, "not_yours")

    added = editor(team, people["cat"], made, "dan").json()
    assert [one["name"] for one in added["editors"]] == ["Dan"]
    assert editor(team, people["lee"], made, "dan").json()["editors"] == added["editors"]  # already on it
    assert may(opened(team, people["dan"], made)) == (True, False, False)
    assert save(team, people["dan"], made, model(part=body, cases=[]), 1).status_code == 200
    assert editor(team, people["dan"], made, "lee").json()["error"] == "not_yours"
    assert team.client.delete(f"{API}/analyses/{made['id']}", headers=people["dan"]).json()["error"] == "not_yours"

    assert editor(team, people["cat"], made, "dan", "DELETE").json()["editors"] == []
    assert save(team, people["dan"], made, model(part=body), 2).json()["error"] == "not_an_editor"
    # Someone added can take themselves off.
    editor(team, people["cat"], made, "dan")
    assert editor(team, people["dan"], made, "dan", "DELETE").json()["can_edit"] is False


def test_who_can_be_added(team, valve):
    people, body = valve
    made = make(team, people["cat"], model=model(part=body))
    hidden = editor(team, people["cat"], made, "eve")
    assert (hidden.status_code, hidden.json()["error"]) == (409, "cant_see_part")
    assert "Eve can't see Valve body's part in Vault" in hidden.json()["message"]
    nobody = team.client.put(f"{API}/analyses/{made['id']}/editors/9999", headers=people["cat"])
    assert (nobody.status_code, nobody.json()["error"]) == (400, "not_a_member")
    assert editor(team, people["cat"], made, "cat").json()["editors"] == []  # it's hers already


def test_an_analysis_of_a_part_you_cant_see_isnt_there(team, ann, valve):
    people, body = valve
    made = make(team, people["cat"], model=model(part=body))
    gone = make(team, people["cat"], "Gone", model=model(part=body))
    team.client.delete(f"{API}/analyses/{gone['id']}", headers=people["cat"])
    for asked in ("", "?deleted=true"):
        assert team.client.get(f"{API}/analyses{asked}", headers=people["eve"]).json() == []
        assert len(team.client.get(f"{API}/analyses{asked}", headers=people["dan"]).json()) == 1
    url = f"{API}/analyses/{made['id']}"
    for method, path, sent in (
        ("GET", "", None),
        ("GET", "/revisions", None),
        ("GET", "/revisions/1", None),
        ("POST", "/duplicate", None),
        ("DELETE", "", None),
        ("PUT", "/model", {"model": model(), "version": 1}),
        ("PUT", f"/editors/{team.ids['eve@example.com']}", None),
    ):
        hidden = team.client.request(method, url + path, json=sent, headers=people["eve"])
        assert (hidden.status_code, hidden.json()["message"]) == (404, f"There's no analysis {made['id']}"), path

    # Nor for whoever made it, or was added to it, once they can't see its part.
    editor(team, people["cat"], made, "dan")
    for name in ("cat", "dan"):
        team.grant(ann, "Valve", f"{name}@example.com", None)
        assert team.client.get(url, headers=people[name]).status_code == 404
    assert may(opened(team, people["lee"], made)) == (True, True, False)


def test_an_analysis_goes_on_a_part_you_can_see(team, ann, valve):
    people, body = valve
    secret = part(team, ann, "Secret/Body.STEP")
    for wrong in (secret, {**body, "file": 9999}):
        refused = team.client.post(
            f"{API}/analyses", json={"name": "Mine", "model": model(part=wrong)}, headers=people["cat"]
        )
        assert (refused.status_code, refused.json()["error"]) == (403, "cant_see_part")
    made = make(team, people["cat"], model=model(part=body))
    assert save(team, people["cat"], made, model(part=secret), 1).json()["error"] == "cant_see_part"
    assert opened(team, people["cat"], made)["version"] == 1


def test_a_revision_of_a_part_you_cant_see_isnt_there(team, ann, valve):
    people, body = valve
    made = make(team, ann, model=model(part=part(team, ann, "Secret/Body.STEP")))
    url = f"{API}/analyses/{made['id']}"
    team.client.patch(f"{url}/revisions/1", json={"note": "Before"}, headers=ann)
    save(team, ann, made, model(part=body), 1)
    assert opened(team, people["lee"], made)["revision"] == 2
    assert team.client.get(f"{url}/revisions/1", headers=people["lee"]).status_code == 404
    back = team.client.post(f"{url}/revisions/1/restore", json={"version": 2}, headers=people["lee"])
    assert back.status_code == 404
    assert opened(team, people["lee"], made)["version"] == 2


def test_only_admins_change_the_materials_cards(team, ann):
    cat = team.member("cat@example.com")
    new = {"name": "Plate", "properties": CARD}
    card = team.client.post(f"{API}/materials", json=new, headers=ann).json()
    url = f"{API}/materials/{card['id']}"
    for method, path, sent in (
        ("POST", f"{API}/materials", {**new, "name": "Mine"}),
        ("PATCH", url, {"revision": 1, "properties": {**CARD, "density": 1.0}}),
        ("DELETE", url, None),
    ):
        refused = team.client.request(method, path, json=sent, headers=cat)
        assert (refused.status_code, refused.json()["error"]) == (403, "admin_only")
    seen = team.client.get(f"{API}/materials", headers=cat).json()["cards"]
    assert [(one["name"], one["revision"], one["properties"]["density"]) for one in seen] == [("Plate", 1, 2700.0)]
    assert len(team.client.get(f"{url}/revisions", headers=cat).json()) == 1


# --- analyses -----------------------------------------------------------------------------------------------------


def test_an_analysis_is_kept_as_it_was_sent(team, ann, ben):
    made = make(team, ann, model=model(view={"anything": [1, 2.5, "ü"]}))
    assert opened(team, ben, made)["model"] == model(view={"anything": [1, 2.5, "ü"]})
    listed = team.client.get(f"{API}/analyses", headers=ben).json()
    assert [(one["name"], one["summary"]["cases"], one["summary"]["part"]["path"]) for one in listed] == [
        ("Valve body", 1, "Valve/Body.SLDPRT")
    ]
    assert "model" not in listed[0]


def test_a_mesh_control_is_kept_with_whatever_the_page_says_of_it(team, ann):
    controls = [{"id": "m1", "name": "Sphere of influence", "type": "body", "faces": [], "radius": "12 mm"}]
    made = make(team, ann, model=model(controls=controls))
    assert opened(team, ann, made)["model"]["controls"] == controls


def test_a_new_one_is_empty(team, ann):
    made = make(team, ann)
    assert (made["version"], made["model"]["part"], made["model"]["cases"], made["results"]) == (1, None, [], [])


def test_saves_go_one_at_a_time(team, ann, ben):
    made = make(team, ann)
    assert save(team, ann, made, model(), 1).json()["version"] == 2
    refused = save(team, ben, made, model(cases=[]), 1)
    assert (refused.status_code, refused.json()["error"]) == (409, "changed")
    assert "Ann saved Valve body after you opened it" in refused.json()["message"]
    assert opened(team, ben, made)["model"] == model()  # Ann's, as she left it


def test_the_piece_an_analysis_solves_is_kept_as_it_is(team, ann):
    made = make(team, ann)
    for version, symmetry in enumerate([{"type": "sector", "axis": "z", "count": 8, "px": "1 mm"}, None], start=1):
        kept = save(team, ann, made, model(symmetry=symmetry), version)
        assert kept.status_code == 200, kept.text
        assert opened(team, ann, made)["model"]["symmetry"] == symmetry


def test_each_persons_work_is_a_revision_of_its_own(team, ann, ben):
    made = make(team, ann)
    save(team, ann, made, model(), 1)  # hers still: the same revision
    save(team, ben, made, model(cases=[]), 2)
    url = f"{API}/analyses/{made['id']}/revisions"
    assert [(r["number"], r["author"]["name"]) for r in team.client.get(url, headers=ann).json()] == [
        (2, "Ben"),
        (1, "Ann"),
    ]
    assert team.client.get(f"{url}/1", headers=ann).json()["model"] == model()

    back = team.client.post(f"{url}/1/restore", json={"version": 3}, headers=ann)
    assert (back.status_code, back.json()["revision"], back.json()["model"]) == (200, 3, model())
    late = team.client.post(f"{url}/2/restore", json={"version": 3}, headers=ben)
    assert (late.status_code, late.json()["error"]) == (409, "changed")
    missing = team.client.post(f"{url}/9/restore", json={"version": 4}, headers=ben)
    assert missing.status_code == 404
    assert opened(team, ann, made)["version"] == 4


def test_a_named_revision_stays_as_it_is(team, ann):
    made = make(team, ann, model=model())
    url = f"{API}/analyses/{made['id']}/revisions"
    named = team.client.patch(f"{url}/1", json={"note": "As reviewed"}, headers=ann)
    assert named.json()["note"] == "As reviewed"
    save(team, ann, made, model(cases=[]), 1)
    assert team.client.get(f"{url}/1", headers=ann).json()["model"] == model()


@pytest.mark.parametrize(
    ("wrong", "said"),
    [
        ({"format": 2}, "reload the page"),
        ({"loads": "none"}, "loads"),
        ({"part": {"file": "7", "version": 1, "path": "x"}}, "part.file"),
        ({"sheets": [{"id": "s1"}]}, "share the id s1"),
        ({"loads": []}, "isn't one of the model's loads"),
        ({"controls": [{"id": "s1", "name": "Refinement", "type": "refinement"}]}, "share the id s1"),
        ({"controls": {}}, "controls"),
        ({"symmetry": {"type": "half"}}, "symmetry.axis"),
        ({"symmetry": {"type": "half", "axis": "w"}}, "symmetry.axis"),
        ({"deep": eval("[" * 60 + "]" * 60)}, "deep"),
    ],
)
def test_what_isnt_a_model_is_refused(team, ann, wrong, said):
    made = make(team, ann)
    refused = save(team, ann, made, model(**wrong), 1)
    assert (refused.status_code, refused.json()["error"]) == (422, "invalid_model")
    assert said in refused.json()["message"]
    assert opened(team, ann, made)["version"] == 1


def test_what_a_load_case_came_to_is_kept(team, ann, ben):
    made = make(team, ann, model=model())
    url = f"{API}/analyses/{made['id']}/results"
    kept = team.client.put(f"{url}/c1", json=RESULT, headers=ann)
    assert kept.status_code == 200, kept.text
    again = team.client.put(f"{url}/c1", json={**RESULT, "inputs": "def"}, headers=ben).json()
    assert (again["inputs"], again["solved_by"]["name"]) == ("def", "Ben")
    shown = opened(team, ann, made)
    assert [(r["case"], r["inputs"], r["values"]) for r in shown["results"]] == [("c1", "def", RESULT["values"])]
    assert shown["version"] == 1  # so whoever has it open can still save

    assert team.client.put(f"{url}/c9", json=RESULT, headers=ann).status_code == 404


def test_a_copy_has_the_model_and_no_results(team, ann, ben):
    made = make(team, ann, model=model())
    team.client.put(f"{API}/analyses/{made['id']}/results/c1", json=RESULT, headers=ann)
    copy = team.client.post(f"{API}/analyses/{made['id']}/duplicate", headers=ben).json()
    assert (copy["name"], copy["model"], copy["results"]) == ("Valve body copy", model(), [])
    assert copy["created_by"]["name"] == "Ben"


def test_deleting_hides_it_until_its_restored(team, ann):
    made = make(team, ann, model=model())
    url = f"{API}/analyses/{made['id']}"
    assert team.client.patch(url, json={"name": "Body"}, headers=ann).json()["name"] == "Body"
    assert team.client.delete(url, headers=ann).json()["deleted_at"]
    assert team.client.get(f"{API}/analyses", headers=ann).json() == []
    assert [one["id"] for one in team.client.get(f"{API}/analyses?deleted=true", headers=ann).json()] == [made["id"]]
    refused = save(team, ann, made, model(), 1)
    assert (refused.status_code, refused.json()["error"]) == (409, "deleted")
    team.client.post(f"{url}/restore", headers=ann)
    assert save(team, ann, made, model(), 1).status_code == 200


# --- materials ----------------------------------------------------------------------------------------------------


def card(team, who, name: str = "Our 6061", **properties):
    body = {"name": name, "properties": {**CARD, **properties}, "source": "Mill cert"}
    return team.client.post(f"{API}/materials", json=body, headers=who)


def test_the_library_is_in_si_and_makes_sense(team, ann):
    library = team.client.get(f"{API}/materials", headers=ann).json()["library"]
    assert len({one["key"] for one in library}) == len(library)
    for one in library:
        made = card(team, ann, f"{one['name']} (ours)", **one["properties"])
        assert made.status_code == 201, made.text  # each is a card the team could make
        assert made.json()["properties"] == one["properties"]


def test_the_library_is_what_its_sources_say(team, ann):
    """Values read again from the sources by hand, in their own units, rather than from what made the library."""
    library = team.client.get(f"{API}/materials", headers=ann).json()["library"]
    cards = {one["key"]: one["properties"] for one in library}
    ksi, ksi_in_thousands = 6.894757e6, 6.894757e9
    # MIL-HDBK-5G's design tables: E (10³ ksi), then Ftu, Fty, Fcy, and Fsu (ksi), and e (%).
    tables = {
        "al-6061-t6": (9.9, 42, 35, 35, 27, 8),
        "al-7075-t6": (10.3, 76, 67, 66, 43, 6),
        "al-2024-t3": (10.5, 63, 42, 39, 39, 12),
        "al-5052-h32": (10.1, 31, 22, 22, 19, 7),
        "ss-304": (29.0, 73, 26, 23, 50, 40),
        "ss-17-4-h900": (28.5, 190, 170, 170, 123, 10),
        "steel-4130-n": (29.0, 90, 70, 70, 54, 15),
        "in-718": (29.4, 185, 150, 156, 111, 12),
        "ti-6al-4v": (16.0, 130, 120, 124, 79, 10),
    }
    strengths = ("ultimate_strength", "yield_strength", "compressive_yield_strength", "shear_strength")
    for key, (modulus, *rest, elongation) in tables.items():
        assert cards[key]["youngs_modulus"] == pytest.approx(modulus * ksi_in_thousands, rel=3e-3), key
        assert [cards[key][one] for one in strengths] == pytest.approx([one * ksi for one in rest], rel=1e-3), key
        assert cards[key]["elongation"] == pytest.approx(elongation / 100), key
    # The handbook's graphs, as a percentage of room temperature: (°F, %), read by eye, so to 3 points.
    graphs = {
        ("al-6061-t6", "yield_strength"): ((-320, 118), (300, 83.5), (400, 69.5), (500, 44.5)),
        ("al-6061-t6", "ultimate_strength"): ((-300, 126), (300, 80), (400, 64.5), (600, 22)),
        ("al-7075-t6", "ultimate_strength"): ((-300, 117), (300, 75), (400, 45.5), (500, 20)),
        ("al-7075-t6", "youngs_modulus"): ((-320, 112), (400, 81)),
        ("al-2024-t3", "yield_strength"): ((-300, 119), (400, 77)),
        ("ss-304", "yield_strength"): ((-400, 129), (400, 68), (1000, 60)),
        ("ss-304", "ultimate_strength"): ((-400, 226), (400, 70), (1000, 64)),
        ("ss-17-4-h900", "yield_strength"): ((400, 87), (800, 74.5), (1000, 54.5)),
        ("steel-4130-n", "ultimate_strength"): ((400, 95), (800, 77), (1000, 58)),
        ("in-718", "youngs_modulus"): ((600, 93), (1000, 86), (1400, 76.5)),
        ("in-718", "yield_strength"): ((-320, 117), (1000, 89), (1400, 52)),
        ("ti-6al-4v", "yield_strength"): ((-320, 159), (400, 70), (800, 58)),
    }
    for (key, one), points in graphs.items():
        for fahrenheit, percent in points:
            found = materials.at(cards[key], one, (fahrenheit + 459.67) / 1.8)
            assert found / cards[key][one] * 100 == pytest.approx(percent, abs=3), (key, one, fahrenheit)
    # NIST's fits for the cold, worked out from its coefficients: 6061-T6's conductivity, and 304's contraction to 77 K.
    fit = (0.07918, 1.0957, -0.07277, 0.08084, 0.02803, -0.09464, 0.04179, -0.00571)
    for kelvin in (4, 20, 77, 200):
        conductivity = 10 ** sum(a * math.log10(kelvin) ** n for n, a in enumerate(fit))
        assert materials.at(cards["al-6061-t6"], "conductivity", kelvin) == pytest.approx(conductivity, rel=2e-3)
    for key in ("al-6061-t6", "al-7075-t6", "al-2024-t3", "al-5052-h32", "ss-304", "ss-316", "ti-6al-4v"):
        assert materials.at(cards[key], "youngs_modulus", 273.15 - 196), key  # in liquid nitrogen
    shrinks = sum(a * 77**n for n, a in enumerate((-2.9554e2, -3.9811e-1, 9.2683e-3, -2.0261e-5, 1.7127e-8))) * 1e-5
    mean = materials.at(cards["ss-304"], "thermal_expansion", 77)
    assert mean * (77 - 293.15) == pytest.approx(shrinks, rel=5e-3)


def test_the_library_says_where_each_value_is_from(team, ann):
    library = team.client.get(f"{API}/materials", headers=ann).json()["library"]
    for one in library:
        properties = one["properties"]
        known = {key for key in materials.WORDS if properties[key] is not None} | set(properties["tables"])
        assert set(properties["sources"]) == known, one["key"]
        for key, source in properties["sources"].items():
            checked = source.startswith("Not checked against a source")
            assert checked or "p. " in source or "NIST" in source, (one["key"], key)
            assert not (checked and key in properties["tables"]), (one["key"], key)


def test_changing_a_card_keeps_what_it_was(team, ann, ben):
    made = card(team, ann).json()
    url = f"{API}/materials/{made['id']}"
    changed = team.client.patch(
        url, json={"revision": 1, "properties": {**CARD, "yield_strength": 2.4e8}, "note": "Tested"}, headers=ben
    ).json()
    assert (changed["revision"], changed["properties"]["yield_strength"]) == (2, 2.4e8)
    late = team.client.patch(url, json={"revision": 1, "source": "x"}, headers=ann)
    assert (late.status_code, late.json()["error"]) == (409, "changed")
    assert "Ben changed Our 6061" in late.json()["message"]
    history = team.client.get(f"{url}/revisions", headers=ann).json()
    assert [(r["number"], r["note"], r["properties"]["yield_strength"]) for r in history] == [
        (2, "Tested", 2.4e8),
        (1, "", None),
    ]


def test_names_are_each_materials_own(team, ann):
    first = card(team, ann).json()
    for name in ("our 6061", "aluminum 6061-t6"):  # the team's, and the library's
        refused = card(team, ann, name)
        assert (refused.status_code, refused.json()["error"]) == (409, "name_taken")
    assert team.client.delete(f"{API}/materials/{first['id']}", headers=ann).status_code == 204
    assert card(team, ann).status_code == 201  # its name is free again
    cards = team.client.get(f"{API}/materials", headers=ann).json()["cards"]
    assert [bool(one["deleted_at"]) for one in cards] == [True, False]  # an analysis of the first still finds it


@pytest.mark.parametrize(
    ("wrong", "said"),
    [
        ({"poissons_ratio": 0.5}, "Poisson's ratio"),
        ({"youngs_modulus": 0}, "Young's modulus"),
        ({"yield_strength": 3e8, "ultimate_strength": 2e8}, "more than the ultimate"),
        ({"elongation": 0}, "The elongation at break"),
        ({"colour": 1}, "colour"),
    ],
)
def test_a_card_that_cant_be_is_refused(team, ann, wrong, said):
    refused = card(team, ann, **wrong)
    assert (refused.status_code, refused.json()["error"]) == (422, "invalid_material")
    assert said in refused.json()["message"]


COLD = [[77.0, 3.2e8], [293.15, 2.76e8], [373.0, 2.5e8]]


def test_a_card_can_say_how_a_property_goes_with_temperature_and_where_its_from(team, ann):
    of = {"tables": {"yield_strength": COLD}, "sources": {"yield_strength": "Tested, June"}}
    made = card(team, ann, yield_strength=2.76e8, specific_heat=896, **of)
    assert made.status_code == 201
    kept = team.client.get(f"{API}/materials", headers=ann).json()["cards"][0]["properties"]
    assert (kept["tables"], kept["sources"], kept["specific_heat"]) == (of["tables"], of["sources"], 896)
    # A table that doesn't reach 20 °C has nothing there to agree with.
    assert card(team, ann, "Cold only", tables={"yield_strength": COLD[:1] + [[200, 3e8]]}).status_code == 201


@pytest.mark.parametrize(
    ("wrong", "said"),
    [
        ({"tables": {"yield_strength": COLD}}, "make them agree"),
        ({"yield_strength": 2.5e8, "tables": {"yield_strength": COLD}}, "2.76e+08 at 20 °C, and the card says 2.5e+08"),
        ({"yield_strength": 2.76e8, "tables": {"yield_strength": COLD[::-1]}}, "has to go up in temperature"),
        ({"tables": {"poissons_ratio": [[100, 0.3], [200, 0.5]]}}, "Poisson's ratio's table, at -73.15 °C"),
        ({"tables": {"density": [[100, 2710], [200, 2705]]}}, "The density can't have a table"),
        ({"tables": {"colour": [[100, 1], [200, 2]]}}, "colour can't have a table"),
        ({"tables": {"yield_strength": COLD[:1]}}, "tables"),
        ({"tables": {"yield_strength": [[0, 1e8], [200, 1e8]]}}, "tables"),
        ({"sources": {"colour": "The label"}}, "colour isn't a property"),
        (
            {"tables": {"yield_strength": COLD[:1] + [[200, 3e8]], "ultimate_strength": [[70, 3.1e8], [200, 3.1e8]]}},
            "more than the ultimate strength at -196",
        ),
    ],
)
def test_a_table_that_cant_be_is_refused(team, ann, wrong, said):
    refused = card(team, ann, **wrong)
    assert (refused.status_code, refused.json()["error"]) == (422, "invalid_material")
    assert said in refused.json()["message"]


def test_every_material_yansys_comes_with_is_one_a_card_could_be(team, ann):
    for one in team.client.get(f"{API}/materials", headers=ann).json()["library"]:
        made = card(team, ann, f"{one['name']} (team)", **one["properties"])
        assert (made.status_code, one["name"]) == (201, one["name"])


# --- the slides' template -----------------------------------------------------------------------------------------


def pptx(*more: str) -> bytes:
    held = io.BytesIO()
    with zipfile.ZipFile(held, "w") as file:
        for name in ("[Content_Types].xml", "ppt/presentation.xml", *more):
            file.writestr(name, "<x/>")
    return held.getvalue()


def set_template(team, who, data: bytes, name: str = "Team.pptx"):
    return team.client.put(f"{API}/template", params={"name": name}, content=data, headers=who)


def test_the_team_has_one_slide_template(team, ann, ben):
    assert team.client.get(f"{API}/template", headers=ann).json() is None
    missing = team.client.get(f"{API}/template/file", headers=ann)
    assert (missing.status_code, missing.json()["error"]) == (404, "not_found")

    assert set_template(team, ann, pptx()).status_code == 200
    newer = pptx("ppt/theme/theme1.xml")
    made = set_template(team, ben, newer, "Newer.potx")
    assert made.status_code == 200, made.text
    info = team.client.get(f"{API}/template", headers=ann).json()
    assert (info["name"], info["size"], info["updated_by"]["name"]) == ("Newer.potx", len(newer), "Ben")
    file = team.client.get(f"{API}/template/file", headers=ann)
    assert file.content == newer
    assert file.headers["content-disposition"].startswith("attachment")
    assert file.headers["x-content-type-options"] == "nosniff"

    assert team.client.delete(f"{API}/template", headers=ann).status_code == 204
    assert team.client.get(f"{API}/template", headers=ann).json() is None


@pytest.mark.parametrize("data", [b"not a zip", b"", pptx("ppt/slides/slide1.xml"), pptx("ppt/vbaProject.bin")])
def test_a_template_with_a_review_or_a_macro_in_it_is_refused(team, ann, data):
    kept = pptx()
    set_template(team, ann, kept)
    refused = set_template(team, ann, data)
    assert (refused.status_code, refused.json()["error"]) == (422, "invalid_template")
    assert team.client.get(f"{API}/template/file", headers=ann).content == kept


def test_a_template_too_big_is_refused(team, ann, monkeypatch):
    monkeypatch.setattr(templates, "MAX_BYTES", 1 << 20)
    assert set_template(team, ann, bytes((1 << 20) + 1)).status_code == 413
    # And one that doesn't say how big it is.
    chunks = (bytes(1 << 19) for _ in range(3))
    assert team.client.put(f"{API}/template", params={"name": "x"}, content=chunks, headers=ann).status_code == 413


def test_only_admins_change_the_template(team, ann):
    cat = team.member("cat@example.com")
    set_template(team, ann, pptx())
    for refused in (set_template(team, cat, pptx()), team.client.delete(f"{API}/template", headers=cat)):
        assert (refused.status_code, refused.json()["error"]) == (403, "admin_only")
    assert team.client.get(f"{API}/template/file", headers=cat).status_code == 200  # for their slides
