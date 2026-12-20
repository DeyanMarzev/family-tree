from __future__ import annotations


def test_get_empty_layout(client, auth_headers):
    resp = client.get("/api/layouts", headers=auth_headers)
    assert resp.status_code == 200
    data = resp.json()
    assert data["positions"] == {}


def test_save_and_retrieve_layout(client, auth_headers):
    # Create a person to reference
    person = client.post(
        "/api/persons", json={"firstName": "Ivan", "gender": "male"}, headers=auth_headers
    ).json()
    pid = person["id"]

    # Get the user id from /auth/me
    me = client.get("/api/auth/me", headers=auth_headers).json()
    uid = me["id"]

    payload = {
        "positions": {pid: {"x": 100, "y": 200}},
        "collapsed": {},
        "manuallyPositioned": {uid: [pid]},
        "collapsedCouples": {},
    }
    resp = client.put("/api/layouts", json=payload, headers=auth_headers)
    assert resp.status_code == 200

    resp = client.get("/api/layouts", headers=auth_headers)
    data = resp.json()
    assert pid in data["positions"]
    pos = data["positions"][pid]
    assert pos["x"] == 100
    assert pos["y"] == 200
    assert pid in data["manuallyPositioned"].get(uid, [])


def _layout(positions=None, collapsed=None, manual=None):
    return {
        "positions": positions or {},
        "collapsed": collapsed or {},
        "manuallyPositioned": manual or {},
        "collapsedCouples": {},
    }


def test_save_ignores_deleted_person(client, auth_headers):
    pid = client.post("/api/persons", json={"firstName": "Ivan"}, headers=auth_headers).json()["id"]
    uid = client.get("/api/auth/me", headers=auth_headers).json()["id"]
    resp = client.put(
        "/api/layouts",
        json=_layout({pid: {"x": 1, "y": 2}, "gone": {"x": 3, "y": 4}}, {uid: ["gone"]}),
        headers=auth_headers,
    )
    assert resp.status_code == 200
    assert client.get("/api/layouts", headers=auth_headers).json()["positions"] == {pid: {"x": 1, "y": 2, "dy": 0}}


def test_editor_save_keeps_admin_flags(client, auth_headers, make_user):
    pid = client.post("/api/persons", json={"firstName": "Ivan"}, headers=auth_headers).json()["id"]
    admin_id = client.get("/api/auth/me", headers=auth_headers).json()["id"]
    client.put(
        "/api/layouts",
        json=_layout({pid: {"x": 1, "y": 2}}, {admin_id: [pid]}, {admin_id: [pid]}),
        headers=auth_headers,
    )

    editor_id, editor_headers = make_user("ed", "editor")
    resp = client.put("/api/layouts", json=_layout({pid: {"x": 50, "y": 60}}), headers=editor_headers)
    assert resp.status_code == 200

    data = client.get("/api/layouts", headers=auth_headers).json()
    assert data["positions"][pid] == {"x": 50, "y": 60, "dy": 0}
    assert data["collapsed"][admin_id] == [pid]
    assert data["manuallyPositioned"][admin_id] == [pid]


def test_admin_collapse_without_position_is_not_a_position(client, auth_headers):
    pid = client.post("/api/persons", json={"firstName": "Ivan"}, headers=auth_headers).json()["id"]
    admin_id = client.get("/api/auth/me", headers=auth_headers).json()["id"]
    client.put("/api/layouts", json=_layout(collapsed={admin_id: [pid]}), headers=auth_headers)
    data = client.get("/api/layouts", headers=auth_headers).json()
    assert data["positions"] == {}
    assert data["collapsed"][admin_id] == [pid]


def test_vertical_offset_round_trips(client, auth_headers):
    pid = client.post("/api/persons", json={"firstName": "Ivan"}, headers=auth_headers).json()["id"]
    client.put("/api/layouts", json=_layout({pid: {"x": 1, "y": 2, "dy": -35.5}}), headers=auth_headers)
    assert client.get("/api/layouts", headers=auth_headers).json()["positions"][pid]["dy"] == -35.5
    # Omitting dy (older clients) resets it to 0
    client.put("/api/layouts", json=_layout({pid: {"x": 1, "y": 2}}), headers=auth_headers)
    assert client.get("/api/layouts", headers=auth_headers).json()["positions"][pid]["dy"] == 0


def test_rows_offset_saved_and_kept_by_older_clients(client, auth_headers):
    pid = client.post("/api/persons", json={"firstName": "Ivan"}, headers=auth_headers).json()["id"]
    put = lambda pos: client.put("/api/layouts", json=_layout({pid: pos}), headers=auth_headers)
    get = lambda: client.get("/api/layouts", headers=auth_headers).json()["positions"][pid]

    assert put({"x": 1, "y": 2, "dy": 0, "rx": 30, "ry": -40}).status_code == 200
    assert get() == {"x": 1, "y": 2, "dy": 0, "rx": 30, "ry": -40}

    # A client that doesn't know about Rows offsets moves the card in the
    # Free layout: the Rows offset stays
    put({"x": 5, "y": 6, "dy": 7})
    assert get() == {"x": 5, "y": 6, "dy": 7, "rx": 30, "ry": -40}

    # Back to the automatic place: no offset is sent back at all
    put({"x": 5, "y": 6, "dy": 7, "rx": 0, "ry": 0})
    assert get() == {"x": 5, "y": 6, "dy": 7}


def test_rows_offset_from_editor_saved_from_viewer_ignored(client, auth_headers, make_user):
    pid = client.post("/api/persons", json={"firstName": "Ivan"}, headers=auth_headers).json()["id"]
    _, viewer = make_user("vw", "viewer")
    _, editor = make_user("ed", "editor")
    client.put("/api/layouts", json=_layout({pid: {"x": 1, "y": 2, "rx": 9}}), headers=viewer)
    assert client.get("/api/layouts", headers=auth_headers).json()["positions"] == {}
    client.put("/api/layouts", json=_layout({pid: {"x": 1, "y": 2, "rx": 9, "ry": 0}}), headers=editor)
    assert client.get("/api/layouts", headers=viewer).json()["positions"][pid]["rx"] == 9
