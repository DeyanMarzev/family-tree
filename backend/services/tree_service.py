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

from services.history_service import record_changes

_ID_RE = re.compile(r"^[0-9a-f]{32}$")

REL_STATUSES = ("current", "past", "unknown")

# API field -> relationships column, for the fields an update may change.
REL_COLUMNS = {
    "status": "status",
    "marriageDate": "marriage_date",
    "divorceDate": "divorce_date",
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
    db.execute(
        """
        INSERT INTO persons (
            id, first_name, second_name, third_name, display_name, dob, dod,
            place_of_birth, current_residence,
            coordinates_lat, coordinates_lng,
            photo_url, gender, notes, deceased, added_by, date_added
        ) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)
        """,
        (
            person_id, data.get("firstName") or "", data.get("secondName"), data.get("thirdName"),
            data.get("displayName"), data.get("dob"), data.get("dod"),
            data.get("placeOfBirth"), data.get("currentResidence"),
            data.get("coordinatesLat"), data.get("coordinatesLng"),
            data.get("photoUrl"), data.get("gender") or "unknown", data.get("notes"),
            1 if data.get("deceased") else 0,
            user_id, _now(),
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
    """data: {type, personA, personB, status?, marriageDate?, divorceDate?}."""
    rel_type, a, b = data["type"], data["personA"], data["personB"]
    _check_status(data.get("status"))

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

        count = db.execute(
            "SELECT COUNT(*) FROM relationships WHERE type = 'parent-child' AND person_b = ?",
            (b,),
        ).fetchone()[0]
        if count >= 2:
            raise HTTPException(409, "Person already has 2 parents")

        if is_ancestor(db, b, a):
            raise HTTPException(409, "This relationship would create a cycle")

    rel_id = _new_id(db, "relationships", rel_id)
    db.execute(
        """
        INSERT INTO relationships
            (id, type, person_a, person_b, status, marriage_date, divorce_date,
             added_by, date_added)
        VALUES (?,?,?,?,?,?,?,?,?)
        """,
        (
            rel_id, rel_type, a, b,
            data.get("status"), data.get("marriageDate"), data.get("divorceDate"),
            user_id, _now(),
        ),
    )
    return rel_id


def update_relationship(
    db: sqlite3.Connection, rel_id: str, fields: dict, base: dict | None = None,
) -> None:
    """fields: only the API fields being changed (status, marriageDate,
    divorceDate); an explicit None or "" clears the field."""
    row = db.execute("SELECT * FROM relationships WHERE id = ?", (rel_id,)).fetchone()
    if not row:
        raise HTTPException(404, "Relationship not found")
    _check_base(row, REL_COLUMNS, fields, base, "this link")
    updates = {REL_COLUMNS[f]: (v or None) for f, v in fields.items() if f in REL_COLUMNS}
    _check_status(updates.get("status"))
    if not updates:
        return
    set_clause = ", ".join(f"{k} = ?" for k in updates)
    db.execute(f"UPDATE relationships SET {set_clause} WHERE id = ?", (*updates.values(), rel_id))


def delete_relationship(db: sqlite3.Connection, rel_id: str) -> None:
    if not db.execute("SELECT 1 FROM relationships WHERE id = ?", (rel_id,)).fetchone():
        raise HTTPException(404, "Relationship not found")
    db.execute("DELETE FROM relationships WHERE id = ?", (rel_id,))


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
