"""Import must save a safety copy first and reject bad files before deleting anything."""
from __future__ import annotations

import sqlite3

import pytest


def _make_tree(client, headers):
    a = client.post("/api/persons", json={"firstName": "Ivan"}, headers=headers).json()["id"]
    b = client.post("/api/persons", json={"firstName": "Maria"}, headers=headers).json()["id"]
    client.post(
        "/api/relationships",
        json={"type": "partner", "personA": a, "personB": b},
        headers=headers,
    )
    return a, b


def _names(client, headers):
    return sorted(p["firstName"] for p in client.get("/api/persons", headers=headers).json())


def _good_doc(name="Georgi"):
    return {
        "version": "1.0",
        "persons": [{"id": "n1", "firstName": name, "gender": "male"}],
        "relationships": [],
    }


def test_import_saves_copy_of_previous_data(client, auth_headers, backup_dir):
    _make_tree(client, auth_headers)

    resp = client.post("/api/import", json=_good_doc(), headers=auth_headers)
    assert resp.status_code == 200, resp.text
    assert _names(client, auth_headers) == ["Georgi"]

    copies = list(backup_dir.glob("pre-import-*.db"))
    assert [c.name for c in copies] == [resp.json()["backup"]]

    # The copy holds the data as it was before the import
    snap = sqlite3.connect(copies[0])
    try:
        names = sorted(r[0] for r in snap.execute("SELECT first_name FROM persons"))
        rels = snap.execute("SELECT COUNT(*) FROM relationships").fetchone()[0]
        users = snap.execute("SELECT COUNT(*) FROM users").fetchone()[0]
    finally:
        snap.close()
    assert names == ["Ivan", "Maria"]
    assert rels == 1
    assert users == 1


def test_only_newest_copies_are_kept(client, auth_headers, backup_dir, monkeypatch):
    from config import settings
    monkeypatch.setattr(settings, "PRE_IMPORT_BACKUPS_KEEP", 2)

    returned = []
    for name in ("A", "B", "C"):
        resp = client.post("/api/import", json=_good_doc(name), headers=auth_headers)
        assert resp.status_code == 200, resp.text
        returned.append(resp.json()["backup"])

    kept = sorted(c.name for c in backup_dir.glob("pre-import-*.db"))
    assert kept == sorted(returned[1:])


def _rel(rid, a, b, rtype="parent-child", **extra):
    return {"id": rid, "type": rtype, "personA": a, "personB": b, **extra}


_P = [{"id": "x"}, {"id": "y"}, {"id": "z"}, {"id": "w"}]

BAD_FILES = {
    "wrong version": {"version": "2.0", "persons": _P, "relationships": []},
    "no people": {"version": "1.0", "persons": [], "relationships": []},
    "persons not a list": {"version": "1.0", "persons": {"x": {}}, "relationships": []},
    "relationships not a list": {"version": "1.0", "persons": _P, "relationships": {}},
    "person without id": {"version": "1.0", "persons": [{"firstName": "No id"}], "relationships": []},
    "duplicate person id": {"version": "1.0", "persons": [{"id": "x"}, {"id": "x"}], "relationships": []},
    "bad gender": {"version": "1.0", "persons": [{"id": "x", "gender": "robot"}], "relationships": []},
    "unknown relationship type": {"version": "1.0", "persons": _P, "relationships": [_rel("r1", "x", "y", "cousin")]},
    "link to missing person": {"version": "1.0", "persons": _P, "relationships": [_rel("r1", "x", "nobody")]},
    "self link": {"version": "1.0", "persons": _P, "relationships": [_rel("r1", "x", "x", "partner")]},
    "duplicate relationship id": {
        "version": "1.0", "persons": _P,
        "relationships": [_rel("r1", "x", "y", "partner"), _rel("r1", "x", "z", "partner")],
    },
    "bad status": {"version": "1.0", "persons": _P, "relationships": [_rel("r1", "x", "y", "partner", status="maybe")]},
    "three parents": {
        "version": "1.0", "persons": _P,
        "relationships": [_rel("r1", "x", "w"), _rel("r2", "y", "w"), _rel("r3", "z", "w")],
    },
}


@pytest.mark.parametrize("case", BAD_FILES)
def test_bad_file_is_rejected_and_nothing_changes(client, auth_headers, backup_dir, case):
    _make_tree(client, auth_headers)

    resp = client.post("/api/import", json=BAD_FILES[case], headers=auth_headers)

    assert resp.status_code == 422, resp.text
    assert _names(client, auth_headers) == ["Ivan", "Maria"]
    assert not list(backup_dir.glob("*.db"))          # rejected before any copy


def test_problems_are_listed_readably(client, auth_headers):
    doc = {"version": "1.0", "persons": [{"id": "x", "firstName": "Ivan"}, {"id": "x"}],
           "relationships": [_rel("r1", "x", "nobody")]}
    detail = client.post("/api/import", json=doc, headers=auth_headers).json()["detail"]
    assert detail.startswith("The file can't be imported:")
    assert "id 'x' is used twice" in detail
    assert "links to a person who is not in the file" in detail


def test_no_copy_means_no_import(client, auth_headers, monkeypatch):
    _make_tree(client, auth_headers)

    def broken_snapshot(*args, **kwargs):
        raise OSError("disk full")
    monkeypatch.setattr("routers.export_import.snapshot_database", broken_snapshot)

    resp = client.post("/api/import", json=_good_doc(), headers=auth_headers)
    assert resp.status_code == 500
    assert "nothing was imported" in resp.json()["detail"]
    assert _names(client, auth_headers) == ["Ivan", "Maria"]


def test_failed_import_rolls_back_but_keeps_copy(client, auth_headers, backup_dir):
    _make_tree(client, auth_headers)
    # Passes the file check but breaks the NOT NULL first_name column mid-import
    doc = _good_doc()
    doc["persons"].append({"id": "n2", "firstName": None})

    resp = client.post("/api/import", json=doc, headers=auth_headers)
    assert resp.status_code == 400
    assert "nothing was changed" in resp.json()["detail"]
    assert _names(client, auth_headers) == ["Ivan", "Maria"]
    assert len(list(backup_dir.glob("pre-import-*.db"))) == 1


@pytest.mark.parametrize("role", ["editor", "viewer"])
def test_only_admins_can_import(client, make_user, backup_dir, role):
    _, headers = make_user(f"u_{role}", role)
    resp = client.post("/api/import", json=_good_doc(), headers=headers)
    assert resp.status_code == 403
    assert not list(backup_dir.glob("*.db"))
