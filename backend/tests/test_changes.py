from __future__ import annotations

import uuid


def _id():
    return uuid.uuid4().hex


def _batch(client, headers, operations, positions=None):
    return client.post(
        "/api/changes",
        json={"operations": operations, "positions": positions or {}},
        headers=headers,
    )


def test_batch_creates_people_links_and_positions(client, auth_headers):
    parent, child, rel = _id(), _id(), _id()
    resp = _batch(client, auth_headers, [
        {"op": "createPerson", "id": parent, "data": {"firstName": "Ivan", "gender": "male"}},
        {"op": "createPerson", "id": child, "data": {"firstName": "Ana"}},
        {"op": "createRelationship", "id": rel,
         "data": {"type": "parent-child", "personA": parent, "personB": child}},
        {"op": "updatePerson", "id": child, "data": {"notes": "x"}},
    ], {child: {"x": 10, "y": 20, "dy": 5, "rx": 12, "ry": 0}})
    assert resp.status_code == 200, resp.text

    ana = client.get(f"/api/persons/{child}", headers=auth_headers).json()
    assert ana["firstName"] == "Ana" and ana["notes"] == "x"
    rels = client.get("/api/relationships", headers=auth_headers).json()
    assert [r["id"] for r in rels] == [rel]
    layout = client.get("/api/layouts", headers=auth_headers).json()
    assert layout["positions"][child] == {"x": 10, "y": 20, "dy": 5, "rx": 12, "ry": 0}


def test_failed_operation_rolls_back_everything(client, auth_headers):
    a, b = _id(), _id()
    resp = _batch(client, auth_headers, [
        {"op": "createPerson", "id": a, "data": {"firstName": "Ivan"}},
        {"op": "createPerson", "id": b, "data": {"firstName": "Ana"}},
        {"op": "createRelationship", "id": _id(),
         "data": {"type": "parent-child", "personA": a, "personB": b}},
        # Cycle: Ana can't be Ivan's parent
        {"op": "createRelationship", "id": _id(),
         "data": {"type": "parent-child", "personA": b, "personB": a}},
    ], {a: {"x": 1, "y": 2}})
    assert resp.status_code == 409
    assert resp.json()["detail"].startswith("Change 4 of 4 (link Ana → Ivan)")

    assert client.get("/api/persons", headers=auth_headers).json() == []
    assert client.get("/api/relationships", headers=auth_headers).json() == []
    assert client.get("/api/layouts", headers=auth_headers).json()["positions"] == {}


def test_delete_and_partial_update_existing(client, auth_headers):
    keep = client.post("/api/persons", json={"firstName": "Keep", "gender": "female"}, headers=auth_headers).json()
    gone = client.post("/api/persons", json={"firstName": "Gone"}, headers=auth_headers).json()
    resp = _batch(client, auth_headers, [
        {"op": "updatePerson", "id": keep["id"], "data": {"thirdName": "Petrova"}},
        {"op": "deletePerson", "id": gone["id"]},
    ])
    assert resp.status_code == 200, resp.text
    people = client.get("/api/persons", headers=auth_headers).json()
    assert [(p["firstName"], p["thirdName"], p["gender"]) for p in people] == [("Keep", "Petrova", "female")]


def test_editor_cannot_batch_save(client, make_user):
    _, editor_headers = make_user("ed", "editor")
    resp = _batch(client, editor_headers, [
        {"op": "createPerson", "id": _id(), "data": {"firstName": "X"}},
    ])
    assert resp.status_code == 403


def test_invalid_or_duplicate_client_id_rejected(client, auth_headers):
    resp = _batch(client, auth_headers, [{"op": "createPerson", "id": "not-hex", "data": {"firstName": "X"}}])
    assert resp.status_code == 422

    pid = _id()
    assert _batch(client, auth_headers, [{"op": "createPerson", "id": pid, "data": {"firstName": "X"}}]).status_code == 200
    resp = _batch(client, auth_headers, [{"op": "createPerson", "id": pid, "data": {"firstName": "Y"}}])
    assert resp.status_code == 409
