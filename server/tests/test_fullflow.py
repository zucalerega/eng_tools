"""FullFlow, the app: admins' while it's built."""

from importlib import metadata


def test_fullflow_is_for_admins_while_its_built(team):
    chief = team.member("chief@x.test", admin=True)
    bob = team.member("bob@x.test")
    response = team.client.get("/api/fullflow/about", headers=bob)
    assert (response.status_code, response.json()["error"]) == (403, "fullflow_admins_only")
    response = team.client.get("/api/fullflow/about", headers=chief)
    assert response.status_code == 200
    assert response.json() == {"fullflow": metadata.version("fullflow")}
