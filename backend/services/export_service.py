"""Build and parse the full-tree JSON export document."""
from __future__ import annotations

import sqlite3
import uuid
from datetime import datetime, timezone

from database import rows_to_list, row_to_dict


# ---- Export ----------------------------------------------------------------

def build_export(conn: sqlite3.Connection, exported_by: str) -> dict:
    persons = rows_to_list(conn.execute("SELECT * FROM persons").fetchall())
    relationships = rows_to_list(conn.execute("SELECT * FROM relationships").fetchall())
    photos = rows_to_list(conn.execute("SELECT * FROM person_photos").fetchall())
    history = rows_to_list(conn.execute("SELECT * FROM modification_history").fetchall())
    layouts = rows_to_list(conn.execute("SELECT * FROM user_layouts").fetchall())
    couples = rows_to_list(conn.execute("SELECT * FROM user_collapsed_couples").fetchall())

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
                photo_url, gender, notes, deceased, added_by, date_added
            ) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)
            """,
            (
                p["id"], p.get("firstName", ""), second_name,
                third_name, p.get("displayName") or None, p.get("dob"), p.get("dod"),
                p.get("placeOfBirth"), current_residence,
                coords.get("lat"), coords.get("lng"),
                p.get("photoUrl"), p.get("gender", "unknown"),
                p.get("notes"), 1 if p.get("deceased") else 0,
                added_by, p.get("dateAdded", datetime.now(timezone.utc).isoformat()),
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
                 added_by, date_added)
            VALUES (?,?,?,?,?,?,?,?,?)
            """,
            (
                r["id"], r["type"], r["personA"], r["personB"],
                r.get("status"), marriage_date, divorce_date,
                added_by, r.get("dateAdded", datetime.now(timezone.utc).isoformat()),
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
                    (user_id, person_id, position_x, position_y, offset_y, collapsed,
                     manually_positioned, has_position)
                VALUES (?,?,?,?,?,?,?,?)
                """,
                (
                    uid, pid,
                    pos.get("x", 0) if pos else 0, pos.get("y", 0) if pos else 0,
                    pos.get("dy", 0) if pos else 0,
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
