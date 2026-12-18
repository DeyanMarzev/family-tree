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
