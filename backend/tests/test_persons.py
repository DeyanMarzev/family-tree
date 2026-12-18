from __future__ import annotations


def _create_person(client, headers, **kwargs):
    payload = {"firstName": "Ivan", "gender": "male", **kwargs}
    resp = client.post("/api/persons", json=payload, headers=headers)
    assert resp.status_code == 201, resp.text
    return resp.json()


def test_create_and_get(client, auth_headers):
    person = _create_person(client, auth_headers, firstName="Maria", gender="female")
    assert person["firstName"] == "Maria"

    resp = client.get(f"/api/persons/{person['id']}", headers=auth_headers)
    assert resp.status_code == 200
    assert resp.json()["firstName"] == "Maria"


def test_list_persons(client, auth_headers):
    _create_person(client, auth_headers)
    _create_person(client, auth_headers, firstName="Petar")
    resp = client.get("/api/persons", headers=auth_headers)
    assert resp.status_code == 200
    assert len(resp.json()) == 2


def test_update_person(client, auth_headers):
    person = _create_person(client, auth_headers)
    resp = client.put(
        f"/api/persons/{person['id']}",
        json={"firstName": "Updated", "gender": "male"},
        headers=auth_headers,
    )
    assert resp.status_code == 200
    assert resp.json()["firstName"] == "Updated"


def test_delete_person(client, auth_headers):
    person = _create_person(client, auth_headers)
    resp = client.delete(f"/api/persons/{person['id']}", headers=auth_headers)
    assert resp.status_code == 204

    resp = client.get(f"/api/persons/{person['id']}", headers=auth_headers)
    assert resp.status_code == 404


def test_get_nonexistent(client, auth_headers):
    resp = client.get("/api/persons/doesnotexist", headers=auth_headers)
    assert resp.status_code == 404


def test_unauthenticated(client):
    resp = client.get("/api/persons")
    assert resp.status_code == 401


def test_partial_update_keeps_other_fields(client, auth_headers):
    person = _create_person(client, auth_headers, deceased=True, dod="2000-01-01")
    resp = client.put(f"/api/persons/{person['id']}", json={"notes": "x"}, headers=auth_headers)
    assert resp.status_code == 200
    body = resp.json()
    assert body["notes"] == "x"
    assert body["deceased"] is True
    assert body["gender"] == "male"
    assert body["dod"] == "2000-01-01"


def test_update_null_clears_field(client, auth_headers):
    person = _create_person(client, auth_headers, secondName="Petrov", deceased=True, dod="2000-01-01")
    resp = client.put(
        f"/api/persons/{person['id']}",
        json={"secondName": None, "deceased": False, "dod": None},
        headers=auth_headers,
    )
    body = resp.json()
    assert body["secondName"] is None
    assert body["deceased"] is False
    assert body["dod"] is None


def test_display_name_persists_and_is_searchable(client, auth_headers):
    person = _create_person(client, auth_headers, displayName="Baba Mara")
    assert person["displayName"] == "Baba Mara"
    resp = client.put(f"/api/persons/{person['id']}", json={"displayName": "Mara"}, headers=auth_headers)
    assert resp.json()["displayName"] == "Mara"
    hits = client.get("/api/search", params={"q": "Mara"}, headers=auth_headers).json()
    assert [h["id"] for h in hits] == [person["id"]]


def test_search_treats_wildcards_literally(client, auth_headers):
    _create_person(client, auth_headers, firstName="Ivan")
    assert client.get("/api/search", params={"q": "%"}, headers=auth_headers).json() == []
    assert client.get("/api/search", params={"q": "_"}, headers=auth_headers).json() == []


def test_delete_user_with_records(client, auth_headers, make_user):
    editor_id, editor_headers = make_user("ed", "editor")
    person = _create_person(client, editor_headers)
    client.put(f"/api/persons/{person['id']}", json={"notes": "x"}, headers=editor_headers)

    resp = client.delete(f"/api/users/{editor_id}", headers=auth_headers)
    assert resp.status_code == 204
    admin_id = client.get("/api/auth/me", headers=auth_headers).json()["id"]
    assert client.get(f"/api/persons/{person['id']}", headers=auth_headers).json()["addedBy"] == admin_id
    # The deleted user's token stops working immediately
    assert client.get("/api/persons", headers=editor_headers).status_code == 401


def test_demoted_user_loses_permissions(client, auth_headers, make_user):
    editor_id, editor_headers = make_user("ed", "editor")
    client.put(f"/api/users/{editor_id}", json={"role": "viewer"}, headers=auth_headers)
    resp = client.post("/api/persons", json={"firstName": "X"}, headers=editor_headers)
    assert resp.status_code == 403


def test_non_webp_riff_rejected(client, auth_headers):
    person = _create_person(client, auth_headers)
    wav = b"RIFF\x24\x00\x00\x00WAVEfmt " + b"\x00" * 64
    resp = client.post(
        f"/api/persons/{person['id']}/photos",
        files={"file": ("a.webp", wav, "image/webp")},
        headers=auth_headers,
    )
    assert resp.status_code == 400


def test_corrupt_image_rejected(client, auth_headers):
    person = _create_person(client, auth_headers)
    resp = client.post(
        f"/api/persons/{person['id']}/photos",
        files={"file": ("a.jpg", b"\xff\xd8\xff" + b"garbage" * 20, "image/jpeg")},
        headers=auth_headers,
    )
    assert resp.status_code == 400
