"""
Write operations on persons and relationships.

Shared by the REST routers and the batch /changes endpoint. Every function takes
an open connection and raises HTTPException on validation errors; the caller
owns the transaction (get_db commits or rolls back).
"""
from __future__ import annotations

import re
import sqlite3
import uuid
from datetime import datetime, timezone

from fastapi import HTTPException

from services.dates import check_date, sort_key
from services.history_service import record_changes, record_event_change

_ID_RE = re.compile(r"^[0-9a-f]{32}$")

REL_STATUSES = ("current", "past", "unknown")
# How a parent is related to a child. Missing (older rows) means birth.
PARENT_TYPES = ("birth", "adoptive", "step", "foster")
MAX_BIRTH_PARENTS = 2

# API field -> relationships column, for the fields an update may change.
REL_COLUMNS = {
    "status": "status",
    "marriageDate": "marriage_date",
    "divorceDate": "divorce_date",
    "marriagePlace": "marriage_place",
    "parentType": "parent_type",
    "source": "source",
}

EVENT_TYPES = ("moved", "burial", "baptism", "adoption", "military", "education", "work", "other")
# API field -> person_events column
EVENT_COLUMNS = {
    "type": "type",
    "date": "date",
    "place": "place",
    "note": "note",
    "source": "source",
}


# ---- Edit conflicts -------------------------------------------------------------
#
# An update may say what each field looked like when the editor started
# ("base", API field names). If someone else has changed one of those fields
# since, the update is refused with 412 instead of silently overwriting their
# change. Without a base (older clients, scripts) there is no check.

EDIT_CONFLICT = 412

_FIELD_LABELS = {
    "firstName": "first name", "secondName": "middle name", "thirdName": "last name",
    "displayName": "display name", "dob": "date of birth", "dod": "date of death",
    "placeOfBirth": "place of birth", "currentResidence": "place of residence",
    "coordinatesLat": "latitude", "coordinatesLng": "longitude", "photoUrl": "profile photo",
    "gender": "gender", "notes": "notes", "deceased": "deceased",
    "status": "status", "marriageDate": "marriage date", "divorceDate": "end date",
    "placeOfDeath": "place of death", "birthSource": "source for the birth",
    "deathSource": "source for the death", "marriagePlace": "marriage place",
    "parentType": "parent type", "source": "source",
    "type": "type", "date": "date", "place": "place", "note": "note",
}


def _norm(value):
    """Compare stored and sent values loosely: "" = null, true = 1, 1.0 = 1."""
    if value is None or value == "":
        return None
    if isinstance(value, bool):
        return int(value)
    if isinstance(value, (int, float)):
        return float(value)
    return value


def _check_base(current: dict, columns: dict, fields: dict, base: dict | None, what: str) -> None:
    """current: the DB row; columns: API field -> column; fields: the update."""
    if not base:
        return
    changed = [
        f for f in fields
        if f in base and f in columns and _norm(current[columns[f]]) != _norm(base[f])
    ]
    if changed:
        names = ", ".join(_FIELD_LABELS.get(f, f) for f in changed)
        raise HTTPException(
            EDIT_CONFLICT,
            f"Someone else changed {what}'s {names} while you were editing. "
            "Reload to see their version.",
        )


def _person_label(row) -> str:
    name = row["display_name"] or " ".join(filter(None, [row["first_name"], row["third_name"]]))
    return name or "this person"


def _check_status(status) -> None:
    if status is not None and status not in REL_STATUSES:
        raise HTTPException(422, f"status must be one of {', '.join(REL_STATUSES)}")


def _check_order(start, end, message: str) -> None:
    """Refuse an end before a start, unless either is approximate."""
    if not start or not end or start[:1].isalpha() or end[:1].isalpha():
        return
    if sort_key(end) < sort_key(start) and not end.startswith(start[:len(end)]):
        raise HTTPException(422, message)


def _clean_person_dates(values: dict, labels=(("dob", "date of birth"), ("dod", "date of death"))) -> None:
    """Normalize dob/dod in place (values uses whatever keys labels name)."""
    for key, label in labels:
        if key in values:
            values[key] = check_date(values[key], label)


def _birth_parent_count(db, child_id: str, except_rel: str | None = None) -> int:
    return db.execute(
        """
        SELECT COUNT(*) FROM relationships
        WHERE type = 'parent-child' AND person_b = ?
          AND COALESCE(parent_type, 'birth') = 'birth' AND id != COALESCE(?, '')
        """,
        (child_id, except_rel),
    ).fetchone()[0]


def _check_parent_type(value) -> str:
    value = value or "birth"
    if value not in PARENT_TYPES:
        raise HTTPException(422, f"parentType must be one of {', '.join(PARENT_TYPES)}")
    return value

# API field -> persons column. Updates write only the fields present; an
# explicit null clears the column.
PERSON_COLUMNS = {
    "firstName": "first_name",
    "secondName": "second_name",
    "thirdName": "third_name",
    "displayName": "display_name",
    "dob": "dob",
    "dod": "dod",
    "placeOfBirth": "place_of_birth",
    "currentResidence": "current_residence",
    "coordinatesLat": "coordinates_lat",
    "coordinatesLng": "coordinates_lng",
    "photoUrl": "photo_url",
    "gender": "gender",
    "notes": "notes",
    "deceased": "deceased",
    "placeOfDeath": "place_of_death",
    "birthSource": "birth_source",
    "deathSource": "death_source",
}


def _new_id(db: sqlite3.Connection, table: str, client_id: str | None) -> str:
    """Use the client's ID (batch saves create IDs in the browser) or make one."""
    if client_id is None:
        return uuid.uuid4().hex
    if not _ID_RE.match(client_id):
        raise HTTPException(422, f"Invalid id '{client_id}'")
    if db.execute(f"SELECT 1 FROM {table} WHERE id = ?", (client_id,)).fetchone():
        raise HTTPException(409, f"Id '{client_id}' already exists")
    return client_id


def _now() -> str:
    return datetime.now(timezone.utc).isoformat()


# ---- Persons ---------------------------------------------------------------

def create_person(db: sqlite3.Connection, user_id: str, data: dict, person_id: str | None = None) -> str:
    """data uses API field names (firstName, ...). Returns the new person's id."""
    person_id = _new_id(db, "persons", person_id)
    data = dict(data)
    _clean_person_dates(data)
    _check_order(data.get("dob"), data.get("dod"), "The date of death is before the date of birth")
    db.execute(
        """
        INSERT INTO persons (
            id, first_name, second_name, third_name, display_name, dob, dod,
            place_of_birth, current_residence,
            coordinates_lat, coordinates_lng,
            photo_url, gender, notes, deceased, added_by, date_added,
            place_of_death, birth_source, death_source
        ) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)
        """,
        (
            person_id, data.get("firstName") or "", data.get("secondName"), data.get("thirdName"),
            data.get("displayName"), data.get("dob"), data.get("dod"),
            data.get("placeOfBirth"), data.get("currentResidence"),
            data.get("coordinatesLat"), data.get("coordinatesLng"),
            data.get("photoUrl"), data.get("gender") or "unknown", data.get("notes"),
            1 if data.get("deceased") else 0,
            user_id, _now(),
            data.get("placeOfDeath"), data.get("birthSource"), data.get("deathSource"),
        ),
    )
    return person_id


def update_person(
    db: sqlite3.Connection, user_id: str, person_id: str, fields: dict, base: dict | None = None,
) -> None:
    """fields: only the API fields being changed (an explicit None clears).
    base: what those fields looked like when the edit started (see above)."""
    old_row = db.execute("SELECT * FROM persons WHERE id = ?", (person_id,)).fetchone()
    if not old_row:
        raise HTTPException(404, "Person not found")
    _check_base(old_row, PERSON_COLUMNS, fields, base, _person_label(old_row))

    updates = {PERSON_COLUMNS[f]: v for f, v in fields.items() if f in PERSON_COLUMNS}
    _clean_person_dates(updates)
    _check_order(
        updates.get("dob", old_row["dob"]), updates.get("dod", old_row["dod"]),
        "The date of death is before the date of birth",
    )

    # NOT NULL columns: null means "reset", not "store NULL"
    if "first_name" in updates and updates["first_name"] is None:
        updates["first_name"] = ""
    if "gender" in updates and updates["gender"] is None:
        updates["gender"] = "unknown"
    if "deceased" in updates:
        updates["deceased"] = 1 if updates["deceased"] else 0

    if not updates:
        return
    old = dict(old_row)
    set_clause = ", ".join(f"{k} = ?" for k in updates)
    db.execute(f"UPDATE persons SET {set_clause} WHERE id = ?", (*updates.values(), person_id))
    record_changes(db, person_id, user_id, old, {**old, **updates})


def delete_person(db: sqlite3.Connection, person_id: str) -> None:
    """Delete a person and their relationships. The caller removes photo files
    (services.photo_service.delete_all_person_photos) after the commit."""
    if not db.execute("SELECT 1 FROM persons WHERE id = ?", (person_id,)).fetchone():
        raise HTTPException(404, "Person not found")
    db.execute("DELETE FROM relationships WHERE person_a = ? OR person_b = ?", (person_id, person_id))
    db.execute("DELETE FROM persons WHERE id = ?", (person_id,))


# ---- Relationships ---------------------------------------------------------

def create_relationship(db: sqlite3.Connection, user_id: str, data: dict, rel_id: str | None = None) -> str:
    """data: {type, personA, personB, status?, marriageDate?, divorceDate?,
    marriagePlace?, parentType?, source?}."""
    rel_type, a, b = data["type"], data["personA"], data["personB"]
    _check_status(data.get("status"))
    marriage_date = check_date(data.get("marriageDate"), "marriage date")
    divorce_date = check_date(data.get("divorceDate"), "end date")
    _check_order(marriage_date, divorce_date, "The end date is before the marriage date")
    parent_type = None
    if rel_type == "parent-child":
        parent_type = _check_parent_type(data.get("parentType"))
    elif data.get("parentType"):
        raise HTTPException(422, "parentType is only for parent links")

    for pid in (a, b):
        if not db.execute("SELECT 1 FROM persons WHERE id = ?", (pid,)).fetchone():
            raise HTTPException(404, f"Person {pid} not found")

    if rel_type == "partner":
        dup = db.execute(
            """
            SELECT 1 FROM relationships
            WHERE type = 'partner'
              AND ((person_a = ? AND person_b = ?) OR (person_a = ? AND person_b = ?))
            """,
            (a, b, b, a),
        ).fetchone()
        if dup:
            raise HTTPException(409, "Partner relationship already exists")

    if rel_type == "parent-child":
        dup = db.execute(
            """
            SELECT 1 FROM relationships
            WHERE type = 'parent-child' AND person_a = ? AND person_b = ?
            """,
            (a, b),
        ).fetchone()
        if dup:
            raise HTTPException(409, "Parent-child relationship already exists")

        if parent_type == "birth" and _birth_parent_count(db, b) >= MAX_BIRTH_PARENTS:
            raise HTTPException(
                409, "Person already has 2 birth parents (choose adoptive, step or foster)"
            )

        if is_ancestor(db, b, a):
            raise HTTPException(409, "This relationship would create a cycle")

    rel_id = _new_id(db, "relationships", rel_id)
    db.execute(
        """
        INSERT INTO relationships
            (id, type, person_a, person_b, status, marriage_date, divorce_date,
             added_by, date_added, marriage_place, parent_type, source)
        VALUES (?,?,?,?,?,?,?,?,?,?,?,?)
        """,
        (
            rel_id, rel_type, a, b,
            data.get("status"), marriage_date, divorce_date,
            user_id, _now(),
            data.get("marriagePlace") or None, parent_type, data.get("source") or None,
        ),
    )
    return rel_id


def update_relationship(
    db: sqlite3.Connection, rel_id: str, fields: dict, base: dict | None = None,
) -> None:
    """fields: only the API fields being changed (see REL_COLUMNS); an
    explicit None or "" clears the field."""
    row = db.execute("SELECT * FROM relationships WHERE id = ?", (rel_id,)).fetchone()
    if not row:
        raise HTTPException(404, "Relationship not found")
    _check_base(row, REL_COLUMNS, fields, base, "this link")
    updates = {REL_COLUMNS[f]: (v or None) for f, v in fields.items() if f in REL_COLUMNS}
    _check_status(updates.get("status"))
    if "marriage_date" in updates:
        updates["marriage_date"] = check_date(updates["marriage_date"], "marriage date")
    if "divorce_date" in updates:
        updates["divorce_date"] = check_date(updates["divorce_date"], "end date")
    _check_order(
        updates.get("marriage_date", row["marriage_date"]), updates.get("divorce_date", row["divorce_date"]),
        "The end date is before the marriage date",
    )
    if "parent_type" in updates:
        if row["type"] != "parent-child":
            if updates["parent_type"]:
                raise HTTPException(422, "parentType is only for parent links")
        else:
            updates["parent_type"] = _check_parent_type(updates["parent_type"])
            if (
                updates["parent_type"] == "birth"
                and (row["parent_type"] or "birth") != "birth"
                and _birth_parent_count(db, row["person_b"], except_rel=rel_id) >= MAX_BIRTH_PARENTS
            ):
                raise HTTPException(409, "Person already has 2 birth parents")
    if not updates:
        return
    set_clause = ", ".join(f"{k} = ?" for k in updates)
    db.execute(f"UPDATE relationships SET {set_clause} WHERE id = ?", (*updates.values(), rel_id))


def delete_relationship(db: sqlite3.Connection, rel_id: str) -> None:
    if not db.execute("SELECT 1 FROM relationships WHERE id = ?", (rel_id,)).fetchone():
        raise HTTPException(404, "Relationship not found")
    db.execute("DELETE FROM relationships WHERE id = ?", (rel_id,))


# ---- Events (burial, moves, ...) ---------------------------------------------

def _clean_event(fields: dict) -> dict:
    """API fields -> columns, checked. Only the keys present are returned."""
    cols = {EVENT_COLUMNS[f]: v for f, v in fields.items() if f in EVENT_COLUMNS}
    for key in ("place", "note", "source"):
        if key in cols:
            cols[key] = (cols[key] or "").strip() or None
    if "type" in cols and cols["type"] not in EVENT_TYPES:
        raise HTTPException(422, f"type must be one of {', '.join(EVENT_TYPES)}")
    if "date" in cols:
        cols["date"] = check_date(cols["date"], "event date")
    return cols


def event_summary(row) -> str:
    """One line for the change history, e.g. "burial · 1990 · Sofia"."""
    return " · ".join(filter(None, [row["type"], row["date"], row["place"]]))


def create_event(
    db: sqlite3.Connection, user_id: str, person_id: str, data: dict, event_id: str | None = None,
) -> str:
    if not db.execute("SELECT 1 FROM persons WHERE id = ?", (person_id,)).fetchone():
        raise HTTPException(404, "Person not found")
    cols = _clean_event(data)
    if not cols.get("type"):
        raise HTTPException(422, f"type must be one of {', '.join(EVENT_TYPES)}")
    event_id = _new_id(db, "person_events", event_id)
    db.execute(
        """
        INSERT INTO person_events (id, person_id, type, date, place, note, source, added_by, date_added)
        VALUES (?,?,?,?,?,?,?,?,?)
        """,
        (event_id, person_id, cols["type"], cols.get("date"), cols.get("place"),
         cols.get("note"), cols.get("source"), user_id, _now()),
    )
    row = db.execute("SELECT * FROM person_events WHERE id = ?", (event_id,)).fetchone()
    record_event_change(db, person_id, user_id, None, event_summary(row))
    return event_id


def update_event(
    db: sqlite3.Connection, user_id: str, event_id: str, fields: dict, base: dict | None = None,
) -> None:
    row = db.execute("SELECT * FROM person_events WHERE id = ?", (event_id,)).fetchone()
    if not row:
        raise HTTPException(404, "Event not found")
    _check_base(row, EVENT_COLUMNS, fields, base, "this event")
    cols = _clean_event(fields)
    if "type" in cols and not cols["type"]:
        raise HTTPException(422, "An event needs a type")
    if not cols:
        return
    set_clause = ", ".join(f"{k} = ?" for k in cols)
    db.execute(f"UPDATE person_events SET {set_clause} WHERE id = ?", (*cols.values(), event_id))
    new_row = db.execute("SELECT * FROM person_events WHERE id = ?", (event_id,)).fetchone()
    if dict(new_row) != dict(row):
        record_event_change(db, row["person_id"], user_id, event_summary(row), event_summary(new_row))


def delete_event(db: sqlite3.Connection, user_id: str, event_id: str) -> None:
    row = db.execute("SELECT * FROM person_events WHERE id = ?", (event_id,)).fetchone()
    if not row:
        raise HTTPException(404, "Event not found")
    db.execute("DELETE FROM person_events WHERE id = ?", (event_id,))
    record_event_change(db, row["person_id"], user_id, event_summary(row), None)


def is_ancestor(db: sqlite3.Connection, potential_ancestor: str, potential_descendant: str) -> bool:
    """Return True if potential_ancestor appears anywhere in the ancestor chain of potential_descendant."""
    visited = set()
    queue = [potential_descendant]
    while queue:
        current = queue.pop()
        if current in visited:
            continue
        visited.add(current)
        parents = db.execute(
            "SELECT person_a FROM relationships WHERE type='parent-child' AND person_b = ?",
            (current,),
        ).fetchall()
        for p in parents:
            pid = p["person_a"]
            if pid == potential_ancestor:
                return True
            queue.append(pid)
    return False
