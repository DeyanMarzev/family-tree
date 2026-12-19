"""Dates, parent link types, sources and life events."""
from __future__ import annotations

import pytest

from services.dates import normalize_date, sort_key


def _person(client, headers, **fields):
    r = client.post("/api/persons", json={"firstName": "Ivan", **fields}, headers=headers)
    assert r.status_code == 201, r.text
    return r.json()["id"]


def _link(client, headers, parent, child, **fields):
    return client.post("/api/relationships", json={
        "type": "parent-child", "personA": parent, "personB": child, **fields}, headers=headers)


def _get(client, headers, pid):
    return client.get(f"/api/persons/{pid}", headers=headers).json()


# ---- Dates -------------------------------------------------------------------------

@pytest.mark.parametrize("value,stored", [
    ("1952", "1952"), ("1952-03", "1952-03"), ("1952-03-14", "1952-03-14"),
    ("ABT 1952", "ABT 1952"), ("abt  1952-03", "ABT 1952-03"), ("BEF 1900", "BEF 1900"),
    ("AFT 2000-02-29", "AFT 2000-02-29"), ("  ", None), (None, None),
])
def test_allowed_dates(value, stored):
    assert normalize_date(value) == stored


@pytest.mark.parametrize("value", [
    "52", "1952-3", "1952-13", "1952-02-30", "1900-02-29", "around 1950", "14.03.1952", "ABT", "0000",
])
def test_rejected_dates(value):
    with pytest.raises(ValueError):
        normalize_date(value)


def test_dates_sort_chronologically():
    values = ["1952-03-14", None, "AFT 1952", "1951", "BEF 1952", "1952", "1952-03"]
    assert sorted(values, key=sort_key) == ["1951", "BEF 1952", "1952", "AFT 1952", "1952-03", "1952-03-14", None]


def test_person_dates_checked_and_tidied(client, auth_headers):
    pid = _person(client, auth_headers, dob="abt 1920")
    assert _get(client, auth_headers, pid)["dob"] == "ABT 1920"
    r = client.put(f"/api/persons/{pid}", json={"dod": "1990-02-30"}, headers=auth_headers)
    assert r.status_code == 422
    assert "date of death" in r.json()["detail"]
    r = client.post("/api/persons", json={"firstName": "X", "dob": "sometime"}, headers=auth_headers)
    assert r.status_code == 422


def test_death_before_birth_refused_unless_approximate(client, auth_headers):
    pid = _person(client, auth_headers, dob="1950-05-01")
    r = client.put(f"/api/persons/{pid}", json={"dod": "1949"}, headers=auth_headers)
    assert r.status_code == 422
    assert "before the date of birth" in r.json()["detail"]
    # Same year, less precise: fine. Approximate: not checked.
    assert client.put(f"/api/persons/{pid}", json={"dod": "1950"}, headers=auth_headers).status_code == 200
    assert client.put(f"/api/persons/{pid}", json={"dod": "ABT 1949"}, headers=auth_headers).status_code == 200


def test_marriage_dates_checked(client, auth_headers):
    a, b = _person(client, auth_headers), _person(client, auth_headers, firstName="Maria")
    r = client.post("/api/relationships", json={"type": "partner", "personA": a, "personB": b,
                                                "marriageDate": "1970-13"}, headers=auth_headers)
    assert r.status_code == 422
    rel = client.post("/api/relationships", json={"type": "partner", "personA": a, "personB": b,
                                                  "marriageDate": "1970"}, headers=auth_headers).json()["id"]
    r = client.put(f"/api/relationships/{rel}", json={"divorceDate": "1969-01-01"}, headers=auth_headers)
    assert r.status_code == 422


# ---- Parent link types ----------------------------------------------------------------

def test_parent_type_defaults_to_birth(client, auth_headers):
    p, c = _person(client, auth_headers), _person(client, auth_headers, firstName="Child")
    assert _link(client, auth_headers, p, c).json()["parentType"] == "birth"


def test_adoptive_parents_beyond_two_birth_parents(client, auth_headers):
    child = _person(client, auth_headers, firstName="Child")
    birth = [_person(client, auth_headers) for _ in range(2)]
    for p in birth:
        assert _link(client, auth_headers, p, child).status_code == 201
    third = _person(client, auth_headers, firstName="Third")
    r = _link(client, auth_headers, third, child)
    assert r.status_code == 409
    assert "birth parents" in r.json()["detail"]
    for kind in ("adoptive", "step", "foster"):
        extra = _person(client, auth_headers, firstName=kind)
        r = _link(client, auth_headers, extra, child, parentType=kind)
        assert r.status_code == 201, r.text
        assert r.json()["parentType"] == kind


def test_changing_parent_type(client, auth_headers):
    child = _person(client, auth_headers, firstName="Child")
    links = [_link(client, auth_headers, _person(client, auth_headers), child).json()["id"] for _ in range(2)]
    step = _link(client, auth_headers, _person(client, auth_headers), child, parentType="step").json()["id"]
    # A third birth parent is refused, but swapping types is fine
    assert client.put(f"/api/relationships/{step}", json={"parentType": "birth"},
                      headers=auth_headers).status_code == 409
    assert client.put(f"/api/relationships/{links[0]}", json={"parentType": "adoptive"},
                      headers=auth_headers).status_code == 200
    assert client.put(f"/api/relationships/{step}", json={"parentType": "birth"},
                      headers=auth_headers).status_code == 200


def test_bad_parent_type(client, auth_headers):
    p, c = _person(client, auth_headers), _person(client, auth_headers)
    assert _link(client, auth_headers, p, c, parentType="godparent").status_code == 422
    q = _person(client, auth_headers)
    r = client.post("/api/relationships", json={"type": "partner", "personA": p, "personB": q,
                                                "parentType": "step"}, headers=auth_headers)
    assert r.status_code == 422


# ---- Sources and places -------------------------------------------------------------

def test_sources_and_places_saved_and_in_history(client, auth_headers):
    pid = _person(client, auth_headers, birthSource="Birth certificate")
    client.put(f"/api/persons/{pid}", json={
        "deceased": True, "placeOfDeath": "Sofia", "deathSource": "Grandma, 2024"}, headers=auth_headers)
    got = _get(client, auth_headers, pid)
    assert (got["birthSource"], got["placeOfDeath"], got["deathSource"]) == (
        "Birth certificate", "Sofia", "Grandma, 2024")
    fields = {h["field"] for h in got["modifiedHistory"]}
    assert {"place_of_death", "death_source"} <= fields


def test_marriage_place_and_source(client, auth_headers):
    a, b = _person(client, auth_headers), _person(client, auth_headers, firstName="Maria")
    rel = client.post("/api/relationships", json={
        "type": "partner", "personA": a, "personB": b,
        "marriagePlace": "Plovdiv", "source": "Marriage record"}, headers=auth_headers).json()
    assert (rel["marriagePlace"], rel["source"], rel["parentType"]) == ("Plovdiv", "Marriage record", None)
    r = client.put(f"/api/relationships/{rel['id']}", json={"marriagePlace": None}, headers=auth_headers)
    assert r.json()["marriagePlace"] is None


# ---- Events ----------------------------------------------------------------------

def test_event_lifecycle_and_history(client, auth_headers, make_user):
    pid = _person(client, auth_headers)
    _, editor = make_user("ed", "editor")
    r = client.post("/api/events", json={"personId": pid, "type": "burial", "date": "abt 1990",
                                         "place": "Sofia", "source": "Gravestone"}, headers=editor)
    assert r.status_code == 201, r.text
    event = r.json()
    assert event["date"] == "ABT 1990"
    client.post("/api/events", json={"personId": pid, "type": "moved", "date": "1965",
                                     "place": "Sofia"}, headers=editor)
    got = _get(client, auth_headers, pid)
    assert [e["type"] for e in got["events"]] == ["moved", "burial"]   # in date order
    listed = next(p for p in client.get("/api/persons", headers=auth_headers).json() if p["id"] == pid)
    assert len(listed["events"]) == 2

    r = client.put(f"/api/events/{event['id']}", json={"place": "Plovdiv"}, headers=editor)
    assert r.json()["place"] == "Plovdiv"
    assert client.delete(f"/api/events/{event['id']}", headers=editor).status_code == 204
    history = [h for h in _get(client, auth_headers, pid)["modifiedHistory"] if h["field"] == "event"]
    assert [(h["oldValue"], h["newValue"]) for h in history] == [
        ("burial · ABT 1990 · Plovdiv", None),
        ("burial · ABT 1990 · Sofia", "burial · ABT 1990 · Plovdiv"),
        (None, "moved · 1965 · Sofia"),
        (None, "burial · ABT 1990 · Sofia"),
    ]


def test_event_checks(client, auth_headers, make_user):
    pid = _person(client, auth_headers)
    _, viewer_headers = make_user("viewer1", "viewer")
    assert client.post("/api/events", json={"personId": pid, "type": "party"}, headers=auth_headers).status_code == 422
    assert client.post("/api/events", json={"personId": pid, "type": "work", "date": "1999-99"},
                       headers=auth_headers).status_code == 422
    assert client.post("/api/events", json={"personId": "nope", "type": "work"}, headers=auth_headers).status_code == 404
    assert client.post("/api/events", json={"personId": pid, "type": "work"}, headers=viewer_headers).status_code == 403


def test_event_edit_conflict(client, auth_headers):
    pid = _person(client, auth_headers)
    eid = client.post("/api/events", json={"personId": pid, "type": "work", "place": "Varna"},
                      headers=auth_headers).json()["id"]
    client.put(f"/api/events/{eid}", json={"place": "Burgas"}, headers=auth_headers)
    r = client.put(f"/api/events/{eid}", json={"place": "Ruse", "base": {"place": "Varna"}}, headers=auth_headers)
    assert r.status_code == 412


def test_events_go_with_the_person(client, auth_headers):
    pid = _person(client, auth_headers)
    eid = client.post("/api/events", json={"personId": pid, "type": "work"}, headers=auth_headers).json()["id"]
    client.delete(f"/api/persons/{pid}", headers=auth_headers)
    assert client.put(f"/api/events/{eid}", json={"place": "x"}, headers=auth_headers).status_code == 404


def test_events_in_batch_save(client, auth_headers):
    pid = "a" * 32
    eid = "b" * 32
    r = client.post("/api/changes", json={"operations": [
        {"op": "createPerson", "id": pid, "data": {"firstName": "New"}},
        {"op": "createEvent", "id": eid, "data": {"personId": pid, "type": "baptism", "date": "1930"}},
        {"op": "updateEvent", "id": eid, "data": {"place": "Church"}, "base": {"place": None}},
    ]}, headers=auth_headers)
    assert r.status_code == 200, r.text
    assert _get(client, auth_headers, pid)["events"][0]["place"] == "Church"
    r = client.post("/api/changes", json={"operations": [
        {"op": "deleteEvent", "id": eid},
        {"op": "createEvent", "id": "c" * 32, "data": {"personId": pid, "type": "bad"}},
    ]}, headers=auth_headers)
    assert r.status_code == 422
    assert "Change 2 of 2 (add bad for New)" in r.json()["detail"]
    assert len(_get(client, auth_headers, pid)["events"]) == 1   # rolled back


def test_events_bump_revision(client, auth_headers):
    pid = _person(client, auth_headers)
    before = client.get("/api/revision", headers=auth_headers).json()["revision"]
    client.post("/api/events", json={"personId": pid, "type": "work"}, headers=auth_headers)
    assert client.get("/api/revision", headers=auth_headers).json()["revision"] != before


# ---- Export / import round trip --------------------------------------------------------

def test_export_import_keeps_new_records(client, auth_headers):
    child = _person(client, auth_headers, firstName="Child", dob="BEF 1930", birthSource="Church book")
    parent = _person(client, auth_headers, firstName="Parent")
    _link(client, auth_headers, parent, child, parentType="adoptive", source="Adoption papers")
    client.post("/api/events", json={"personId": child, "type": "adoption", "date": "1932"}, headers=auth_headers)

    doc = client.get("/api/export", headers=auth_headers).json()
    r = client.post("/api/import", json=doc, headers=auth_headers)
    assert r.status_code == 200, r.text

    got = _get(client, auth_headers, child)
    assert (got["dob"], got["birthSource"]) == ("BEF 1930", "Church book")
    assert got["events"][0]["type"] == "adoption"
    rel = next(r for r in client.get("/api/relationships", headers=auth_headers).json() if r["personB"] == child)
    assert (rel["parentType"], rel["source"]) == ("adoptive", "Adoption papers")


def test_import_rejects_bad_dates_and_types(client, auth_headers):
    pid = _person(client, auth_headers)
    doc = client.get("/api/export", headers=auth_headers).json()
    doc["persons"][0]["dob"] = "around 1950"
    doc["persons"][0]["events"] = [{"type": "party"}]
    r = client.post("/api/import", json=doc, headers=auth_headers)
    assert r.status_code == 422
    text = str(r.json())
    assert "date of birth" in text and "unknown type 'party'" in text
    assert _get(client, auth_headers, pid)["firstName"] == "Ivan"   # nothing replaced
