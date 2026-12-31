"""Yansys on the server: analyses saved one version at a time, with their history and what their load cases came to, and
the materials. It's for admins while it's being built."""

import io
import zipfile

import pytest

from yjsp_server.yansys import templates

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


def test_only_admins_use_it_while_its_built(team):
    cat = team.member("cat@example.com")
    for path in ("/analyses", "/materials"):
        refused = team.client.get(f"{API}{path}", headers=cat)
        assert (refused.status_code, refused.json()["error"]) == (403, "yansys_admins_only")
        assert team.client.get(f"{API}{path}").status_code == 401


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
    aluminum = next(one for one in library if one["key"] == "al-6061-t6")
    assert aluminum["properties"]["youngs_modulus"] == 68.9e9
    assert len({one["key"] for one in library}) == len(library)
    for one in library:
        made = card(team, ann, f"{one['name']} (ours)", **one["properties"])
        assert made.status_code == 201, made.text  # each is a card the team could make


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


def test_the_template_is_for_whoever_uses_yansys(team):
    cat = team.member("cat@example.com")
    for refused in (
        team.client.get(f"{API}/template", headers=cat),
        team.client.get(f"{API}/template/file", headers=cat),
        set_template(team, cat, pptx()),
        team.client.delete(f"{API}/template", headers=cat),
    ):
        assert (refused.status_code, refused.json()["error"]) == (403, "yansys_admins_only")
