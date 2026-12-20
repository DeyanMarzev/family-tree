from __future__ import annotations

import database


def _setup_tree(client, headers):
    pid = client.post(
        "/api/persons", json={"firstName": "Ivan", "displayName": "Vanko"}, headers=headers
    ).json()["id"]
    with database.get_db() as db:
        db.execute(
            "INSERT INTO person_photos (id, person_id, photo_url, thumb_url) VALUES (?,?,?,?)",
            ("ph1", pid, "/api/photos/p/ph1.jpg", "/api/photos/p/thumb_ph1.jpg"),
        )
    uid = client.get("/api/auth/me", headers=headers).json()["id"]
    client.put(
        "/api/layouts",
        json={
            "positions": {pid: {"x": 10, "y": 20, "dy": 15, "rx": 30, "ry": -40}},
            "collapsed": {uid: [pid]},
            "manuallyPositioned": {},
            "collapsedCouples": {},
        },
        headers=headers,
    )
    return pid, uid


def test_export_import_round_trip(client, auth_headers):
    pid, uid = _setup_tree(client, auth_headers)
    doc = client.get("/api/export", headers=auth_headers).json()

    resp = client.post("/api/import", json=doc, headers=auth_headers)
    assert resp.status_code == 200, resp.text

    person = client.get(f"/api/persons/{pid}", headers=auth_headers).json()
    assert person["displayName"] == "Vanko"
    assert person["photos"][0]["url"] == "/api/photos/p/ph1.jpg"
    assert person["photos"][0]["thumb_url"] == "/api/photos/p/thumb_ph1.jpg"

    layout = client.get("/api/layouts", headers=auth_headers).json()
    assert layout["positions"] == {pid: {"x": 10, "y": 20, "dy": 15, "rx": 30, "ry": -40}}
    assert layout["collapsed"][uid] == [pid]


def test_import_legacy_frontend_export(client, auth_headers):
    pid, uid = _setup_tree(client, auth_headers)
    # Shape the old frontend exportData() wrote
    doc = {
        "version": "1.0",
        "persons": [{
            "id": pid, "firstName": "Ivan", "middleName": "Petrov", "gender": "male",
            "photos": [{"id": "ph1", "url": "/api/photos/p/ph1.jpg", "thumbUrl": "/api/photos/p/t.jpg"}],
        }],
        "relationships": [],
        "userLayouts": {
            "positions": {pid: {"x": 5, "y": 6}},
            "collapsed": {uid: [pid]},
        },
    }
    resp = client.post("/api/import", json=doc, headers=auth_headers)
    assert resp.status_code == 200, resp.text

    person = client.get(f"/api/persons/{pid}", headers=auth_headers).json()
    assert person["secondName"] == "Petrov"
    assert person["photos"][0]["thumb_url"] == "/api/photos/p/t.jpg"

    layout = client.get("/api/layouts", headers=auth_headers).json()
    assert layout["positions"] == {pid: {"x": 5, "y": 6, "dy": 0}}
    assert layout["collapsed"][uid] == [pid]
