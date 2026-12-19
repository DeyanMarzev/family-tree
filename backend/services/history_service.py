"""Record field-level changes to modification_history."""
from __future__ import annotations

import sqlite3
import uuid
from datetime import datetime, timezone


def record_changes(
    conn: sqlite3.Connection,
    person_id: str,
    user_id: str,
    old: dict,
    new: dict,
) -> None:
    """Diff old vs new person dicts and write a row per changed field."""
    tracked = (
        "first_name", "second_name", "third_name", "display_name", "dob", "dod",
        "place_of_birth", "current_residence", "coordinates_lat",
        "coordinates_lng", "photo_url", "gender", "notes", "deceased",
        "place_of_death", "birth_source", "death_source",
    )
    now = datetime.now(timezone.utc).isoformat()
    for field in tracked:
        old_val = str(old.get(field)) if old.get(field) is not None else None
        new_val = str(new.get(field)) if new.get(field) is not None else None
        if old_val != new_val:
            conn.execute(
                """
                INSERT INTO modification_history
                    (id, person_id, user_id, timestamp, field, old_value, new_value)
                VALUES (?, ?, ?, ?, ?, ?, ?)
                """,
                (uuid.uuid4().hex, person_id, user_id, now, field, old_val, new_val),
            )


def record_event_change(
    conn: sqlite3.Connection, person_id: str, user_id: str, old: str | None, new: str | None,
) -> None:
    """An event was added (old None), changed, or removed (new None)."""
    conn.execute(
        """
        INSERT INTO modification_history
            (id, person_id, user_id, timestamp, field, old_value, new_value)
        VALUES (?, ?, ?, ?, 'event', ?, ?)
        """,
        (uuid.uuid4().hex, person_id, user_id, datetime.now(timezone.utc).isoformat(), old, new),
    )


def person_history(conn: sqlite3.Connection, person_id: str) -> list[dict]:
    """A person's change history, newest first, with the name of who made each
    change. Ends with a "created" entry for when the person was added."""
    rows = conn.execute(
        """
        SELECT h.field, h.old_value, h.new_value, h.user_id, h.timestamp,
               u.display_name AS user_name
        FROM modification_history h
        LEFT JOIN users u ON u.id = h.user_id
        WHERE h.person_id = ?
        ORDER BY h.timestamp DESC, h.rowid DESC
        """,
        (person_id,),
    ).fetchall()
    entries = [
        {
            "action": "updated",
            "field": r["field"],
            "oldValue": r["old_value"],
            "newValue": r["new_value"],
            "userId": r["user_id"],
            "userName": r["user_name"],
            "timestamp": r["timestamp"],
        }
        for r in rows
    ]
    created = conn.execute(
        """
        SELECT p.added_by, p.date_added, u.display_name AS user_name
        FROM persons p LEFT JOIN users u ON u.id = p.added_by
        WHERE p.id = ?
        """,
        (person_id,),
    ).fetchone()
    if created:
        entries.append({
            "action": "created",
            "field": None,
            "oldValue": None,
            "newValue": None,
            "userId": created["added_by"],
            "userName": created["user_name"],
            "timestamp": created["date_added"],
        })
    return entries
