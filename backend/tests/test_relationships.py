from __future__ import annotations


def _person(client, headers, name="Ivan", gender="male"):
    r = client.post("/api/persons", json={"firstName": name, "gender": gender}, headers=headers)
    return r.json()["id"]


def _rel(client, headers, **kwargs):
    return client.post("/api/relationships", json=kwargs, headers=headers)


def test_create_partner(client, auth_headers):
    a = _person(client, auth_headers, "Ivan")
    b = _person(client, auth_headers, "Maria", "female")
    resp = _rel(client, auth_headers, type="partner", personA=a, personB=b)
    assert resp.status_code == 201


def test_duplicate_partner_rejected(client, auth_headers):
    a = _person(client, auth_headers)
    b = _person(client, auth_headers, "Maria", "female")
    _rel(client, auth_headers, type="partner", personA=a, personB=b)
    resp = _rel(client, auth_headers, type="partner", personA=a, personB=b)
    assert resp.status_code == 409


def test_parent_child(client, auth_headers):
    parent = _person(client, auth_headers)
    child = _person(client, auth_headers, "Child")
    resp = _rel(client, auth_headers, type="parent-child", personA=parent, personB=child)
    assert resp.status_code == 201


def test_max_two_parents(client, auth_headers):
    p1 = _person(client, auth_headers, "Father")
    p2 = _person(client, auth_headers, "Mother", "female")
    p3 = _person(client, auth_headers, "StepDad")
    child = _person(client, auth_headers, "Child")
    _rel(client, auth_headers, type="parent-child", personA=p1, personB=child)
    _rel(client, auth_headers, type="parent-child", personA=p2, personB=child)
    resp = _rel(client, auth_headers, type="parent-child", personA=p3, personB=child)
    assert resp.status_code == 409


def test_self_relationship_rejected(client, auth_headers):
    a = _person(client, auth_headers)
    resp = _rel(client, auth_headers, type="partner", personA=a, personB=a)
    assert resp.status_code == 422


def test_cycle_rejected(client, auth_headers):
    a = _person(client, auth_headers, "A")
    b = _person(client, auth_headers, "B")
    _rel(client, auth_headers, type="parent-child", personA=a, personB=b)
    # Making A a child of B would create a cycle
    resp = _rel(client, auth_headers, type="parent-child", personA=b, personB=a)
    assert resp.status_code == 409


def test_delete_relationship(client, auth_headers):
    a = _person(client, auth_headers)
    b = _person(client, auth_headers, "B")
    rel_id = _rel(client, auth_headers, type="partner", personA=a, personB=b).json()["id"]
    resp = client.delete(f"/api/relationships/{rel_id}", headers=auth_headers)
    assert resp.status_code == 204


def test_duplicate_parent_rejected(client, auth_headers):
    parent = _person(client, auth_headers)
    child = _person(client, auth_headers, "Child")
    assert _rel(client, auth_headers, type="parent-child", personA=parent, personB=child).status_code == 201
    resp = _rel(client, auth_headers, type="parent-child", personA=parent, personB=child)
    assert resp.status_code == 409
