"""What Caliper estimates mass properties with where SolidWorks gave none: the materials and densities SolidWorks parts
keep (solidworks.read_materials), and those picked for files that name none (tests/fixtures/solidworks/README.md has
what SolidWorks' Mass Properties gives for each block)."""

from pathlib import Path

FIXTURES = Path(__file__).parent / "fixtures" / "solidworks"
BLOCKS = ["Block-6061", "Block-PTFE", "Block-two-materials", "Block-mass-override", "Block-custom-material"]


def checked_in(team, who, names: list[str], extra: dict[str, bytes] | None = None) -> dict[str, dict]:
    files = {f"Blocks/{name}.SLDPRT": (FIXTURES / f"{name}.SLDPRT").read_bytes() for name in names}
    response = team.checkin(who, {**files, **(extra or {})})
    assert response.status_code == 200, response.text
    return {entry["file"]["name"]: entry["file"] for entry in response.json()["files"]}


def materials(client, who, *wanted: tuple[dict, str]) -> list[dict]:
    body = {"models": [{"file_id": f["id"], "version": f["version"], "configuration": c} for f, c in wanted]}
    response = client.post("/api/caliper/materials", json=body, headers=who)
    assert response.status_code == 200, response.text
    return response.json()["materials"]


def test_parts_keep_their_materials_and_densities(team, client):
    chief = team.member("chief@x.test", admin=True)
    files = checked_in(team, chief, [*BLOCKS, "Embout"])
    got = materials(client, chief, *((files[f"{name}.SLDPRT"], "Default") for name in [*BLOCKS, "Embout"]))
    by_name = {files_name: m for files_name, m in zip([*BLOCKS, "Embout"], got, strict=True)}

    def rest(name: str) -> tuple:
        m = by_name[name]
        return m["material"], m["density"], m["source"]

    assert rest("Block-6061") == ("6061-T6 (SS)", 2700.0, "file")
    assert rest("Block-PTFE") == ("PTFE (general)", 2320.0, "file")
    assert rest("Block-mass-override") == ("6061-T6 (SS)", 2700.0, "file")
    # A material defined in the part, not a library's: its density all the same, past the library's placeholder.
    assert rest("Block-custom-material") == ("Custom Material 1", 1e6, "file")
    # No material: SolidWorks takes water's density.
    assert rest("Embout") == (None, 1000.0, "none")
    # Two bodies of two materials: each its own, and none for the rest.
    two = by_name["Block-two-materials"]
    assert two["bodies"] == {
        "Split1[1]": {"material": "PTFE (general)", "density": 2320.0},
        "Split1[2]": {"material": "6061-T6 (SS)", "density": 2700.0},
    }
    assert rest("Block-two-materials") == (None, None, None)
    assert all(m["bodies"] == {} for name, m in by_name.items() if name != "Block-two-materials")
    assert all(m["can_pick"] and m["picked"] is None for m in got)


def test_a_material_is_picked_where_the_file_names_none(team, client):
    chief = team.member("chief@x.test", admin=True)
    viewer = team.member("viewer@x.test")
    files = checked_in(team, chief, ["Block-6061"], {"Blocks/Bracket.STEP": b"ISO-10303-21;", "Blocks/Notes.txt": b"x"})
    team.grant(chief, "", None, "viewer")
    step, block = files["Bracket.STEP"], files["Block-6061.SLDPRT"]

    [nothing] = materials(client, viewer, (step, ""))
    assert (nothing["material"], nothing["density"], nothing["source"], nothing["can_pick"]) == (
        None,
        None,
        None,
        False,
    )
    assert materials(client, viewer, (files["Notes.txt"], "")) == []  # neither a part nor a STEP file

    def pick(who, file: dict, configuration: str = "", **body):
        body = {"version": file["version"], "configuration": configuration, **body}
        return client.put(f"/api/files/{file['id']}/caliper/material", json=body, headers=who)

    refused = pick(viewer, step, material="6061-T6 (SS)", density=2700)
    assert refused.status_code == 403
    picked = pick(chief, step, material="6061-T6 (SS)", density=2700)
    assert picked.status_code == 200, picked.text
    assert (picked.json()["material"], picked.json()["density"], picked.json()["source"]) == (
        "6061-T6 (SS)",
        2700,
        "picked",
    )
    [seen] = materials(client, viewer, (step, ""))
    assert (seen["source"], seen["picked"]["created_by"]["email"]) == ("picked", "chief@x.test")

    # Where the file names its own, that stands, and what's picked is only listed.
    over = pick(chief, block, "Default", material="PTFE (general)", density=2320).json()
    assert (over["material"], over["source"], over["picked"]["material"]) == ("6061-T6 (SS)", "file", "PTFE (general)")

    # Taken away.
    assert pick(chief, step, material=None).json()["source"] is None
    assert pick(chief, step, material="Rock", density=-1).status_code == 422
    assert pick(chief, files["Notes.txt"], material="Rock", density=2000).json()["error"] == "bad_model"
