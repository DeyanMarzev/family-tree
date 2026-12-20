"""Build and parse the full-tree JSON export document."""
from __future__ import annotations

import sqlite3
import uuid
from datetime import datetime, timezone

from database import rows_to_list, row_to_dict
from services.dates import normalize_date, sort_key


# ---- Export ----------------------------------------------------------------

def build_export(conn: sqlite3.Connection, exported_by: str) -> dict:
    persons = rows_to_list(conn.execute("SELECT * FROM persons").fetchall())
    relationships = rows_to_list(conn.execute("SELECT * FROM relationships").fetchall())
    photos = rows_to_list(conn.execute("SELECT * FROM person_photos").fetchall())
    history = rows_to_list(conn.execute("SELECT * FROM modification_history").fetchall())
    layouts = rows_to_list(conn.execute("SELECT * FROM user_layouts").fetchall())
    couples = rows_to_list(conn.execute("SELECT * FROM user_collapsed_couples").fetchall())
    events = rows_to_list(conn.execute("SELECT * FROM person_events").fetchall())

    events_by_person: dict[str, list] = {}
    for e in sorted(events, key=lambda e: sort_key(e["date"])):
        events_by_person.setdefault(e["person_id"], []).append({
            "id": e["id"], "type": e["type"], "date": e["date"], "place": e["place"],
            "note": e["note"], "source": e["source"],
            "addedBy": e["added_by"], "dateAdded": e["date_added"],
        })

    # Attach photos and history to persons
    photos_by_person: dict[str, list] = {}
    for p in photos:
        photos_by_person.setdefault(p["person_id"], []).append(
            {"url": p["photo_url"], "thumbUrl": p["thumb_url"]}
        )

    history_by_person: dict[str, list] = {}
    for h in history:
        history_by_person.setdefault(h["person_id"], []).append({
            "userId": h["user_id"],
            "timestamp": h["timestamp"],
            "field": h["field"],
            "oldValue": h["old_value"],
            "newValue": h["new_value"],
        })

    persons_out = []
    for p in persons:
        persons_out.append({
            "id": p["id"],
            "firstName": p["first_name"],
            "secondName": p["second_name"],
            "thirdName": p["third_name"],
            "displayName": p["display_name"],
            "dob": p["dob"],
            "dod": p["dod"],
            "placeOfBirth": p["place_of_birth"],
            "currentResidence": p["current_residence"],
            "coordinates": (
                {"lat": p["coordinates_lat"], "lng": p["coordinates_lng"]}
                if p["coordinates_lat"] is not None else None
            ),
            "photoUrl": p["photo_url"],
            "photos": photos_by_person.get(p["id"], []),
            "gender": p["gender"],
            "notes": p["notes"],
            "deceased": bool(p["deceased"]),
            "placeOfDeath": p["place_of_death"],
            "birthSource": p["birth_source"],
            "deathSource": p["death_source"],
            "events": events_by_person.get(p["id"], []),
            "addedBy": p["added_by"],
            "dateAdded": p["date_added"],
            "modifiedHistory": history_by_person.get(p["id"], []),
        })

    rels_out = []
    for r in relationships:
        rels_out.append({
            "id": r["id"],
            "type": r["type"],
            "personA": r["person_a"],
            "personB": r["person_b"],
            "status": r["status"],
            "marriageDate": r["marriage_date"],
            "divorceDate": r["divorce_date"],
            "marriagePlace": r["marriage_place"],
            "parentType": r["parent_type"],
            "source": r["source"],
            "addedBy": r["added_by"],
            "dateAdded": r["date_added"],
        })

    # Build userLayouts in the same shape as the frontend's export
    user_layouts_out: dict[str, dict] = {}
    for row in layouts:
        uid = row["user_id"]
        pid = row["person_id"]
        if uid not in user_layouts_out:
            user_layouts_out[uid] = {
                "positions": {},
                "collapsed": [],
                "manuallyPositioned": [],
            }
        if row["has_position"]:
            key = f"{uid}:{pid}"
            user_layouts_out[uid]["positions"][key] = {
                "x": row["position_x"],
                "y": row["position_y"],
                "dy": row["offset_y"],
            }
            if row["row_dx"] or row["row_dy"]:
                user_layouts_out[uid]["positions"][key].update(rx=row["row_dx"], ry=row["row_dy"])
        if row["collapsed"]:
            user_layouts_out[uid]["collapsed"].append(pid)
        if row["manually_positioned"]:
            user_layouts_out[uid]["manuallyPositioned"].append(pid)

    # Collapsed couples per user
    for row in couples:
        uid = row["user_id"]
        if uid not in user_layouts_out:
            user_layouts_out[uid] = {"positions": {}, "collapsed": [], "manuallyPositioned": [], "collapsedCouples": []}
        user_layouts_out[uid].setdefault("collapsedCouples", []).append(row["couple_key"])

    return {
        "version": "1.0",
        "exportedAt": datetime.now(timezone.utc).isoformat(),
        "exportedBy": exported_by,
        "persons": persons_out,
        "relationships": rels_out,
        "userLayouts": user_layouts_out,
    }


# ---- Import ----------------------------------------------------------------

_GENDERS = {"male", "female", "unknown"}
_REL_TYPES = {"partner", "parent-child"}
_REL_STATUSES = {"current", "past", "unknown"}
_PARENT_TYPES = {"birth", "adoptive", "step", "foster"}
_EVENT_TYPES = {"moved", "burial", "baptism", "adoption", "military", "education", "work", "other"}


def _date_problem(value) -> str | None:
    try:
        normalize_date(value)
        return None
    except ValueError as exc:
        return str(exc)
_MAX_ERRORS = 10


def validate_import(doc) -> list[str]:
    """Check an import document before anything is deleted.

    Returns readable problems (at most _MAX_ERRORS); an empty list means the
    file can be imported. Accepts the same shapes apply_import does, including
    exports from the old frontend.
    """
    if not isinstance(doc, dict):
        return ["The file is not a family tree export."]
    if doc.get("version") != "1.0":
        return ["Unsupported export version (expected 1.0)."]

    errors: list[str] = []

    def add(msg: str) -> bool:
        errors.append(msg)
        return len(errors) >= _MAX_ERRORS

    persons = doc.get("persons")
    rels = doc.get("relationships", [])
    if not isinstance(persons, list):
        return ["'persons' must be a list."]
    if not persons:
        return ["The file has no people in it, so importing it would empty the tree."]
    if not isinstance(rels, list):
        return ["'relationships' must be a list."]
    layouts = doc.get("userLayouts")
    if layouts is not None and not isinstance(layouts, dict):
        return ["'userLayouts' must be an object."]

    person_ids: set[str] = set()
    event_ids: set[str] = set()
    for i, p in enumerate(persons, start=1):
        if not isinstance(p, dict):
            if add(f"Person {i} is not an object."):
                return errors
            continue
        pid = p.get("id")
        label = f"Person {i} ({p.get('firstName') or 'no name'})"
        if not isinstance(pid, str) or not pid.strip():
            if add(f"{label} has no id."):
                return errors
            continue
        if pid in person_ids and add(f"{label}: id '{pid}' is used twice."):
            return errors
        person_ids.add(pid)
        if p.get("gender") not in (None, *_GENDERS) and add(
            f"{label}: unknown gender '{p.get('gender')}'."
        ):
            return errors
        for field in ("photos", "modifiedHistory"):
            if p.get(field) is not None and not isinstance(p.get(field), list):
                if add(f"{label}: '{field}' must be a list."):
                    return errors
        if p.get("coordinates") is not None and not isinstance(p.get("coordinates"), dict):
            if add(f"{label}: 'coordinates' must be an object."):
                return errors
        for field, name in (("dob", "date of birth"), ("dod", "date of death")):
            problem = _date_problem(p.get(field))
            if problem and add(f"{label}: {name}: {problem}."):
                return errors
        events = p.get("events")
        if events is not None and not isinstance(events, list):
            if add(f"{label}: 'events' must be a list."):
                return errors
            continue
        for j, e in enumerate(events or [], start=1):
            if not isinstance(e, dict) or e.get("type") not in _EVENT_TYPES:
                kind = e.get("type") if isinstance(e, dict) else None
                if add(f"{label}: event {j} has an unknown type '{kind}'."):
                    return errors
                continue
            problem = _date_problem(e.get("date"))
            if problem and add(f"{label}: event {j}: {problem}."):
                return errors
            if e.get("id"):
                if e["id"] in event_ids and add(f"{label}: event {j}: id '{e['id']}' is used twice."):
                    return errors
                event_ids.add(e["id"])

    rel_ids: set[str] = set()
    parent_count: dict[str, int] = {}
    for i, r in enumerate(rels, start=1):
        if not isinstance(r, dict):
            if add(f"Relationship {i} is not an object."):
                return errors
            continue
        rid, rtype, a, b = r.get("id"), r.get("type"), r.get("personA"), r.get("personB")
        label = f"Relationship {i}"
        problem = None
        if not isinstance(rid, str) or not rid.strip():
            problem = "has no id"
        elif rid in rel_ids:
            problem = f"id '{rid}' is used twice"
        elif rtype not in _REL_TYPES:
            problem = f"unknown type '{rtype}'"
        elif a not in person_ids or b not in person_ids:
            problem = "links to a person who is not in the file"
        elif a == b:
            problem = "links a person to themselves"
        elif r.get("status") not in (None, *_REL_STATUSES):
            problem = f"unknown status '{r.get('status')}'"
        elif _date_problem(r.get("marriageDate") or r.get("startDate")):
            problem = "marriage date: " + _date_problem(r.get("marriageDate") or r.get("startDate"))
        elif _date_problem(r.get("divorceDate") or r.get("endDate")):
            problem = "end date: " + _date_problem(r.get("divorceDate") or r.get("endDate"))
        elif rtype == "parent-child" and r.get("parentType") not in (None, *_PARENT_TYPES):
            problem = f"unknown parent type '{r.get('parentType')}'"
        elif rtype == "parent-child" and (r.get("parentType") or "birth") == "birth":
            parent_count[b] = parent_count.get(b, 0) + 1
            if parent_count[b] == 3:
                problem = f"gives person '{b}' more than 2 birth parents"
        if isinstance(rid, str):
            rel_ids.add(rid)
        if problem and add(f"{label} {problem}."):
            return errors

    return errors


def apply_import(conn: sqlite3.Connection, doc: dict, importing_user_id: str) -> None:
    """
    Replace all data (except users) with the import document.
    Runs inside a transaction — caller must commit/rollback.
    """
    # Clear existing data (FK cascade handles child rows)
    conn.execute("DELETE FROM user_collapsed_couples")
    conn.execute("DELETE FROM user_layouts")
    conn.execute("DELETE FROM modification_history")
    conn.execute("DELETE FROM relationships")
    conn.execute("DELETE FROM person_photos")
    conn.execute("DELETE FROM person_events")
    conn.execute("DELETE FROM persons")

    valid_users = {
        row["id"]
        for row in conn.execute("SELECT id FROM users").fetchall()
    }

    # Insert persons
    for p in doc.get("persons", []):
        added_by = p.get("addedBy")
        if added_by not in valid_users:
            added_by = importing_user_id
        coords = p.get("coordinates") or {}
        # Accept both backend field names (secondName/thirdName/currentResidence)
        # and frontend field names (middleName/lastName/placeOfResidence)
        second_name      = p.get("secondName") or p.get("middleName")
        third_name       = p.get("thirdName")  or p.get("lastName")
        current_residence = p.get("currentResidence") or p.get("placeOfResidence")
        conn.execute(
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
                p["id"], p.get("firstName", ""), second_name,
                third_name, p.get("displayName") or None,
                normalize_date(p.get("dob")), normalize_date(p.get("dod")),
                p.get("placeOfBirth"), current_residence,
                coords.get("lat"), coords.get("lng"),
                p.get("photoUrl"), p.get("gender", "unknown"),
                p.get("notes"), 1 if p.get("deceased") else 0,
                added_by, p.get("dateAdded", datetime.now(timezone.utc).isoformat()),
                p.get("placeOfDeath"), p.get("birthSource"), p.get("deathSource"),
            ),
        )
        for e in p.get("events") or []:
            event_by = e.get("addedBy") if e.get("addedBy") in valid_users else importing_user_id
            conn.execute(
                """
                INSERT INTO person_events (id, person_id, type, date, place, note, source, added_by, date_added)
                VALUES (?,?,?,?,?,?,?,?,?)
                """,
                (
                    e.get("id") or uuid.uuid4().hex, p["id"], e["type"], normalize_date(e.get("date")),
                    e.get("place"), e.get("note"), e.get("source"), event_by,
                    e.get("dateAdded", datetime.now(timezone.utc).isoformat()),
                ),
            )
        # Photos — bare URL strings (old exports) or {url, thumbUrl|thumb_url}
        for order, photo in enumerate(p.get("photos", [])):
            if isinstance(photo, dict):
                url = photo.get("url")
                thumb = photo.get("thumbUrl") or photo.get("thumb_url")
            else:
                url, thumb = photo, None
            if not url:
                continue
            conn.execute(
                "INSERT INTO person_photos (id, person_id, photo_url, thumb_url, sort_order) VALUES (?,?,?,?,?)",
                (uuid.uuid4().hex, p["id"], url, thumb, order),
            )
        # History
        for h in p.get("modifiedHistory", []):
            user_id = h.get("userId")
            if user_id not in valid_users:
                user_id = importing_user_id
            conn.execute(
                """
                INSERT INTO modification_history
                    (id, person_id, user_id, timestamp, field, old_value, new_value)
                VALUES (?,?,?,?,?,?,?)
                """,
                (
                    uuid.uuid4().hex, p["id"], user_id,
                    h.get("timestamp", datetime.now(timezone.utc).isoformat()),
                    h.get("field", ""), h.get("oldValue"), h.get("newValue"),
                ),
            )

    # Insert relationships
    for r in doc.get("relationships", []):
        added_by = r.get("addedBy")
        if added_by not in valid_users:
            added_by = importing_user_id
        # Accept both backend (marriageDate/divorceDate) and frontend (startDate/endDate)
        marriage_date = r.get("marriageDate") or r.get("startDate")
        divorce_date  = r.get("divorceDate")  or r.get("endDate")
        conn.execute(
            """
            INSERT INTO relationships
                (id, type, person_a, person_b, status, marriage_date, divorce_date,
                 added_by, date_added, marriage_place, parent_type, source)
            VALUES (?,?,?,?,?,?,?,?,?,?,?,?)
            """,
            (
                r["id"], r["type"], r["personA"], r["personB"],
                r.get("status"), normalize_date(marriage_date), normalize_date(divorce_date),
                added_by, r.get("dateAdded", datetime.now(timezone.utc).isoformat()),
                r.get("marriagePlace"),
                (r.get("parentType") or "birth") if r["type"] == "parent-child" else None,
                r.get("source"),
            ),
        )

    # Layouts
    person_ids = {
        row["id"] for row in conn.execute("SELECT id FROM persons").fetchall()
    }
    for uid, layout in _normalise_user_layouts(conn, doc.get("userLayouts") or {}).items():
        if uid not in valid_users:
            continue
        collapsed = set(layout.get("collapsed", []))
        manual = set(layout.get("manuallyPositioned", []))
        positions = {}
        for key, pos in layout.get("positions", {}).items():
            positions[key.split(":")[-1]] = pos
        for pid in (positions.keys() | collapsed | manual) & person_ids:
            pos = positions.get(pid)
            conn.execute(
                """
                INSERT OR REPLACE INTO user_layouts
                    (user_id, person_id, position_x, position_y, offset_y, row_dx, row_dy,
                     collapsed, manually_positioned, has_position)
                VALUES (?,?,?,?,?,?,?,?,?,?)
                """,
                (
                    uid, pid,
                    pos.get("x", 0) if pos else 0, pos.get("y", 0) if pos else 0,
                    pos.get("dy", 0) if pos else 0,
                    (pos.get("rx") or 0) if pos else 0, (pos.get("ry") or 0) if pos else 0,
                    int(pid in collapsed), int(pid in manual), int(pos is not None),
                ),
            )
        for couple_key in layout.get("collapsedCouples", []):
            conn.execute(
                "INSERT OR IGNORE INTO user_collapsed_couples (user_id, couple_key) VALUES (?,?)",
                (uid, couple_key),
            )


def _normalise_user_layouts(conn: sqlite3.Connection, user_layouts: dict) -> dict:
    """
    Return userLayouts as {userId: {positions, collapsed, manuallyPositioned,
    collapsedCouples}} (the shape build_export writes).

    Older frontend exports used {positions: {personId: {x, y}},
    collapsed: {userId: [...]}, ...} instead; positions there are global, so
    they go to the canonical (first) admin, like PUT /layouts does.
    """
    # User IDs are hex UUIDs, so these keys only appear in the old shape.
    if "positions" not in user_layouts and "collapsed" not in user_layouts:
        return user_layouts

    out: dict[str, dict] = {}
    admin = conn.execute(
        "SELECT id FROM users WHERE role = 'admin' ORDER BY created_at ASC LIMIT 1"
    ).fetchone()
    if admin:
        out[admin["id"]] = {"positions": dict(user_layouts.get("positions", {}))}
    for field in ("collapsed", "manuallyPositioned", "collapsedCouples"):
        for uid, ids in (user_layouts.get(field) or {}).items():
            out.setdefault(uid, {"positions": {}})[field] = list(ids)
    return out
