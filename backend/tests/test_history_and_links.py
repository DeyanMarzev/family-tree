"""Change history endpoint and editing a partner link's status and dates."""
from __future__ import annotations

import uuid


def _person(client, headers, name="Ivan", gender="male"):
    r = client.post("/api/persons", json={"firstName": name, "gender": gender}, headers=headers)
    assert r.status_code == 201, r.text
    return r.json()["id"]


def _partners(client, headers):
    a = _person(client, headers, "Ivan")
    b = _person(client, headers, "Maria", "female")
    r = client.post("/api/relationships", json={"type": "partner", "personA": a, "personB": b}, headers=headers)
    assert r.status_code == 201, r.text
    return r.json()["id"]


def _rel(client, headers, rel_id):
    return next(r for r in client.get("/api/relationships", headers=headers).json() if r["id"] == rel_id)


# ---- History ---------------------------------------------------------------

def test_new_person_history_has_only_created(client, auth_headers):
    pid = _person(client, auth_headers)
    hist = client.get(f"/api/persons/{pid}/history", headers=auth_headers).json()
    assert len(hist) == 1
    assert hist[0]["action"] == "created"
    assert hist[0]["userName"] == "Admin"
    assert hist[0]["timestamp"]


def test_history_lists_changes_newest_first_with_names(client, auth_headers, make_user):
    pid = _person(client, auth_headers)
    client.put(f"/api/persons/{pid}", json={"dob": "1950-01-02"}, headers=auth_headers)
    _, editor = make_user("ed", "editor")
    client.put(f"/api/persons/{pid}", json={"placeOfBirth": "Sofia"}, headers=editor)

    hist = client.get(f"/api/persons/{pid}/history", headers=auth_headers).json()
    assert [h["action"] for h in hist] == ["updated", "updated", "created"]
    newest, older = hist[0], hist[1]
    assert newest["field"] == "place_of_birth"
    assert newest["oldValue"] is None and newest["newValue"] == "Sofia"
    assert newest["userName"] == "ed"
    assert older["field"] == "dob" and older["newValue"] == "1950-01-02"
    assert older["userName"] == "Admin"


def test_history_visible_to_viewers(client, auth_headers, make_user):
    pid = _person(client, auth_headers)
    _, viewer = make_user("vi", "viewer")
    assert client.get(f"/api/persons/{pid}/history", headers=viewer).status_code == 200


def test_history_needs_login_and_existing_person(client, auth_headers):
    pid = _person(client, auth_headers)
    assert client.get(f"/api/persons/{pid}/history").status_code in (401, 403)
    assert client.get(f"/api/persons/{uuid.uuid4().hex}/history", headers=auth_headers).status_code == 404


def test_batch_edits_appear_in_history(client, auth_headers):
    pid = _person(client, auth_headers)
    r = client.post("/api/changes", json={"operations": [
        {"op": "updatePerson", "id": pid, "data": {"notes": "hello"}},
    ]}, headers=auth_headers)
    assert r.status_code == 200, r.text
    hist = client.get(f"/api/persons/{pid}/history", headers=auth_headers).json()
    assert hist[0]["field"] == "notes" and hist[0]["newValue"] == "hello"


def test_get_person_history_uses_same_format(client, auth_headers):
    pid = _person(client, auth_headers)
    client.put(f"/api/persons/{pid}", json={"notes": "x"}, headers=auth_headers)
    person = client.get(f"/api/persons/{pid}", headers=auth_headers).json()
    assert person["modifiedHistory"][0]["newValue"] == "x"
    assert person["modifiedHistory"][-1]["action"] == "created"


# ---- Partner links -----------------------------------------------------------

def test_editor_sets_status_and_dates(client, auth_headers, make_user):
    rel = _partners(client, auth_headers)
    _, editor = make_user("ed", "editor")
    r = client.put(f"/api/relationships/{rel}", json={
        "status": "past", "marriageDate": "1975-06-01", "divorceDate": "1990-01-01",
    }, headers=editor)
    assert r.status_code == 200, r.text
    got = _rel(client, auth_headers, rel)
    assert (got["status"], got["marriageDate"], got["divorceDate"]) == ("past", "1975-06-01", "1990-01-01")


def test_update_only_touches_sent_fields_and_null_clears(client, auth_headers):
    rel = _partners(client, auth_headers)
    client.put(f"/api/relationships/{rel}", json={"status": "past", "marriageDate": "1975-06-01", "divorceDate": "1990-01-01"}, headers=auth_headers)

    client.put(f"/api/relationships/{rel}", json={"status": "current"}, headers=auth_headers)
    got = _rel(client, auth_headers, rel)
    assert (got["status"], got["marriageDate"], got["divorceDate"]) == ("current", "1975-06-01", "1990-01-01")

    client.put(f"/api/relationships/{rel}", json={"divorceDate": None, "marriageDate": ""}, headers=auth_headers)
    got = _rel(client, auth_headers, rel)
    assert (got["status"], got["marriageDate"], got["divorceDate"]) == ("current", None, None)


def test_bad_status_rejected_not_500(client, auth_headers):
    rel = _partners(client, auth_headers)
    r = client.put(f"/api/relationships/{rel}", json={"status": "married"}, headers=auth_headers)
    assert r.status_code == 422
    a = _person(client, auth_headers, "X")
    b = _person(client, auth_headers, "Y")
    r = client.post("/api/relationships", json={"type": "partner", "personA": a, "personB": b, "status": "married"}, headers=auth_headers)
    assert r.status_code == 422


def test_viewer_cannot_edit_link(client, auth_headers, make_user):
    rel = _partners(client, auth_headers)
    _, viewer = make_user("vi", "viewer")
    assert client.put(f"/api/relationships/{rel}", json={"status": "past"}, headers=viewer).status_code == 403


def test_update_missing_link_404(client, auth_headers):
    r = client.put(f"/api/relationships/{uuid.uuid4().hex}", json={"status": "past"}, headers=auth_headers)
    assert r.status_code == 404


def test_batch_update_relationship(client, auth_headers):
    rel = _partners(client, auth_headers)
    r = client.post("/api/changes", json={"operations": [
        {"op": "updateRelationship", "id": rel, "data": {"status": "past", "divorceDate": "1990-01-01"}},
    ]}, headers=auth_headers)
    assert r.status_code == 200, r.text
    got = _rel(client, auth_headers, rel)
    assert (got["status"], got["divorceDate"]) == ("past", "1990-01-01")


def test_batch_update_new_relationship_in_same_batch(client, auth_headers):
    a = _person(client, auth_headers, "A")
    b = _person(client, auth_headers, "B")
    rel = uuid.uuid4().hex
    r = client.post("/api/changes", json={"operations": [
        {"op": "createRelationship", "id": rel, "data": {"type": "partner", "personA": a, "personB": b}},
        {"op": "updateRelationship", "id": rel, "data": {"marriageDate": "2000-05-05"}},
    ]}, headers=auth_headers)
    assert r.status_code == 200, r.text
    assert _rel(client, auth_headers, rel)["marriageDate"] == "2000-05-05"


def test_batch_bad_update_rolls_back_everything(client, auth_headers):
    rel = _partners(client, auth_headers)
    pid = _person(client, auth_headers, "Z")
    r = client.post("/api/changes", json={"operations": [
        {"op": "updatePerson", "id": pid, "data": {"notes": "should not stay"}},
        {"op": "updateRelationship", "id": rel, "data": {"status": "married"}},
    ]}, headers=auth_headers)
    assert r.status_code == 422
    assert "Change 2 of 2 (edit link Ivan – Maria)" in r.json()["detail"]
    assert client.get(f"/api/persons/{pid}", headers=auth_headers).json()["notes"] is None
