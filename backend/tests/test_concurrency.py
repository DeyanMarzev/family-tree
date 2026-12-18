"""Two people editing at once: the change counter and edit-conflict checks."""
from __future__ import annotations

import io
import uuid

from PIL import Image


def _rev(client, headers):
    r = client.get("/api/revision", headers=headers)
    assert r.status_code == 200, r.text
    return r.json()["revision"]


def _person(client, headers, **fields):
    r = client.post("/api/persons", json={"firstName": "Ivan", "gender": "male", **fields}, headers=headers)
    assert r.status_code == 201, r.text
    return r.json()["id"]


def _get(client, headers, pid):
    return client.get(f"/api/persons/{pid}", headers=headers).json()


# ---- Change counter ----------------------------------------------------------------

def test_revision_needs_login(client):
    assert client.get("/api/revision").status_code in (401, 403)


def test_revision_moves_on_every_kind_of_change(client, auth_headers, tmp_path, monkeypatch):
    from config import settings
    monkeypatch.setattr(settings, "PHOTO_DIR", str(tmp_path / "photos"))
    seen = [_rev(client, auth_headers)]

    def moved():
        now = _rev(client, auth_headers)
        assert now != seen[-1]
        seen.append(now)

    a = _person(client, auth_headers); moved()
    b = _person(client, auth_headers, firstName="Maria"); moved()
    client.put(f"/api/persons/{a}", json={"notes": "x"}, headers=auth_headers); moved()
    rel = client.post("/api/relationships", json={"type": "partner", "personA": a, "personB": b},
                      headers=auth_headers).json()["id"]; moved()
    client.put(f"/api/relationships/{rel}", json={"status": "past"}, headers=auth_headers); moved()
    buf = io.BytesIO(); Image.new("RGB", (40, 40)).save(buf, "JPEG")
    photo = client.post(f"/api/persons/{a}/photos", files={"file": ("p.jpg", buf.getvalue(), "image/jpeg")},
                        headers=auth_headers).json()["id"]; moved()
    client.delete(f"/api/persons/{a}/photos/{photo}", headers=auth_headers); moved()
    client.delete(f"/api/relationships/{rel}", headers=auth_headers); moved()
    client.post("/api/changes", json={"operations": [
        {"op": "updatePerson", "id": b, "data": {"notes": "batch"}}]}, headers=auth_headers); moved()
    client.delete(f"/api/persons/{a}", headers=auth_headers); moved()


def test_revision_ignores_reads_and_card_moves(client, auth_headers):
    pid = _person(client, auth_headers)
    before = _rev(client, auth_headers)
    client.get("/api/persons", headers=auth_headers)
    client.put("/api/layouts", json={"positions": {pid: {"x": 1, "y": 2, "dy": 0}}}, headers=auth_headers)
    assert _rev(client, auth_headers) == before


# ---- Conflicts on direct edits ---------------------------------------------------------

def test_edit_with_current_base_saves(client, auth_headers):
    pid = _person(client, auth_headers, dob="1950-01-01")
    r = client.put(f"/api/persons/{pid}", json={"dob": "1951-01-01", "base": {"dob": "1950-01-01"}},
                   headers=auth_headers)
    assert r.status_code == 200, r.text
    assert _get(client, auth_headers, pid)["dob"] == "1951-01-01"


def test_edit_over_someone_elses_change_is_refused(client, auth_headers, make_user):
    pid = _person(client, auth_headers, dob="1950-01-01")
    _, editor = make_user("ed", "editor")
    # The editor loaded dob 1950-01-01; meanwhile the admin changed it
    client.put(f"/api/persons/{pid}", json={"dob": "1952-02-02"}, headers=auth_headers)
    r = client.put(f"/api/persons/{pid}", json={"dob": "1951-01-01", "base": {"dob": "1950-01-01"}},
                   headers=editor)
    assert r.status_code == 412
    assert "Someone else changed Ivan's date of birth" in r.json()["detail"]
    assert _get(client, auth_headers, pid)["dob"] == "1952-02-02"


def test_changes_to_other_fields_are_not_conflicts(client, auth_headers):
    pid = _person(client, auth_headers, dob="1950-01-01")
    client.put(f"/api/persons/{pid}", json={"dob": "1952-02-02"}, headers=auth_headers)
    r = client.put(f"/api/persons/{pid}", json={"notes": "hello", "base": {"notes": None}}, headers=auth_headers)
    assert r.status_code == 200
    got = _get(client, auth_headers, pid)
    assert (got["dob"], got["notes"]) == ("1952-02-02", "hello")


def test_base_compares_loosely(client, auth_headers):
    pid = _person(client, auth_headers, coordinatesLat=42.5, coordinatesLng=23.25)
    r = client.put(f"/api/persons/{pid}", json={
        "notes": "x", "deceased": True, "coordinatesLat": 1.0, "displayName": "Vanyo",
        "base": {"notes": "", "deceased": False, "coordinatesLat": 42.5, "displayName": None},
    }, headers=auth_headers)
    assert r.status_code == 200, r.text


def test_no_base_means_no_check(client, auth_headers):
    pid = _person(client, auth_headers, dob="1950-01-01")
    client.put(f"/api/persons/{pid}", json={"dob": "1952-02-02"}, headers=auth_headers)
    assert client.put(f"/api/persons/{pid}", json={"dob": "1951-01-01"}, headers=auth_headers).status_code == 200


def test_link_edit_conflict(client, auth_headers):
    a = _person(client, auth_headers)
    b = _person(client, auth_headers, firstName="Maria")
    rel = client.post("/api/relationships", json={"type": "partner", "personA": a, "personB": b},
                      headers=auth_headers).json()["id"]
    client.put(f"/api/relationships/{rel}", json={"status": "past"}, headers=auth_headers)
    r = client.put(f"/api/relationships/{rel}", json={"status": "current", "base": {"status": None}},
                   headers=auth_headers)
    assert r.status_code == 412
    assert "this link's status" in r.json()["detail"]
    ok = client.put(f"/api/relationships/{rel}", json={"status": "current", "base": {"status": "past"}},
                    headers=auth_headers)
    assert ok.status_code == 200


# ---- Conflicts in an admin's batch save -------------------------------------------------

def test_batch_conflict_rolls_back_everything(client, auth_headers):
    pid = _person(client, auth_headers, dob="1950-01-01")
    other = _person(client, auth_headers, firstName="Petar")
    client.put(f"/api/persons/{pid}", json={"dob": "1952-02-02"}, headers=auth_headers)
    r = client.post("/api/changes", json={"operations": [
        {"op": "updatePerson", "id": other, "data": {"notes": "kept?"}, "base": {"notes": None}},
        {"op": "updatePerson", "id": pid, "data": {"dob": "1951-01-01"}, "base": {"dob": "1950-01-01"}},
    ]}, headers=auth_headers)
    assert r.status_code == 412
    assert r.json()["detail"].startswith("Change 2 of 2 (edit Ivan): Someone else changed")
    assert _get(client, auth_headers, other)["notes"] is None


def test_batch_with_current_base_saves(client, auth_headers):
    pid = _person(client, auth_headers, dob="1950-01-01")
    r = client.post("/api/changes", json={"operations": [
        {"op": "updatePerson", "id": pid, "data": {"dob": "1951-01-01"}, "base": {"dob": "1950-01-01"}},
    ]}, headers=auth_headers)
    assert r.status_code == 200, r.text
    assert _get(client, auth_headers, pid)["dob"] == "1951-01-01"


def test_batch_link_conflict(client, auth_headers):
    a = _person(client, auth_headers)
    b = _person(client, auth_headers, firstName="Maria")
    rel = client.post("/api/relationships", json={"type": "partner", "personA": a, "personB": b,
                                                  "marriageDate": "1970-01-01"}, headers=auth_headers).json()["id"]
    client.put(f"/api/relationships/{rel}", json={"marriageDate": "1971-01-01"}, headers=auth_headers)
    r = client.post("/api/changes", json={"operations": [
        {"op": "updateRelationship", "id": rel, "data": {"marriageDate": "1972-01-01"},
         "base": {"marriageDate": "1970-01-01"}},
    ]}, headers=auth_headers)
    assert r.status_code == 412
    assert "marriage date" in r.json()["detail"]


# ---- The shared card arrangement survives admin changes ------------------------------------

def _positions(client, headers):
    return client.get("/api/layouts", headers=headers).json()["positions"]


def test_arrangement_survives_deleting_the_first_admin(client, auth_headers, make_user):
    pid = _person(client, auth_headers)
    client.put("/api/layouts", json={"positions": {pid: {"x": 11, "y": 22, "dy": 3}}}, headers=auth_headers)
    me = client.get("/api/auth/me", headers=auth_headers).json()["id"]
    _, second_admin = make_user("admin2", "admin")
    # The second admin deletes the first one, who owns the shared arrangement
    assert client.delete(f"/api/users/{me}", headers=second_admin).status_code == 204
    pos = _positions(client, second_admin)[pid]
    assert (pos["x"], pos["dy"]) == (11, 3)


def test_arrangement_survives_demoting_the_first_admin(client, auth_headers, make_user):
    pid = _person(client, auth_headers)
    client.put("/api/layouts", json={"positions": {pid: {"x": 5, "y": 6, "dy": 0}}}, headers=auth_headers)
    me = client.get("/api/auth/me", headers=auth_headers).json()["id"]
    _, second_admin = make_user("admin2", "admin")
    assert client.put(f"/api/users/{me}", json={"role": "editor"}, headers=second_admin).status_code == 200
    assert _positions(client, second_admin)[pid]["x"] == 5
