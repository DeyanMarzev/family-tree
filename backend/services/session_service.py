"""Login sessions: one row per logged-in browser.

Times are stored as UTC "YYYY-MM-DDTHH:MM:SSZ" so they compare as text.
"""
from __future__ import annotations

import sqlite3
import uuid
from datetime import datetime, timedelta, timezone

from config import settings


def _stamp(dt: datetime) -> str:
    return dt.astimezone(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")


def _now() -> datetime:
    return datetime.now(timezone.utc)


def _expiry() -> str:
    return _stamp(_now() + timedelta(days=settings.REFRESH_TOKEN_EXPIRE_DAYS))


def create_session(db: sqlite3.Connection, user_id: str) -> str:
    now = _stamp(_now())
    # Tidy up: sessions nobody refreshed before they ran out
    db.execute("DELETE FROM sessions WHERE expires_at <= ?", (now,))
    session_id = uuid.uuid4().hex
    db.execute(
        "INSERT INTO sessions (id, user_id, created_at, last_used_at, expires_at) VALUES (?,?,?,?,?)",
        (session_id, user_id, now, now, _expiry()),
    )
    return session_id


def user_for_session(db: sqlite3.Connection, user_id: str, session_id: str):
    """The user row (id, username, role) if the session is live, else None."""
    return db.execute(
        """
        SELECT u.id, u.username, u.role
        FROM sessions s JOIN users u ON u.id = s.user_id
        WHERE s.id = ? AND s.user_id = ? AND s.expires_at > ?
        """,
        (session_id, user_id, _stamp(_now())),
    ).fetchone()


def extend_session(db: sqlite3.Connection, session_id: str) -> None:
    """On token refresh: a session in use keeps going."""
    db.execute(
        "UPDATE sessions SET last_used_at = ?, expires_at = ? WHERE id = ?",
        (_stamp(_now()), _expiry(), session_id),
    )


def end_session(db: sqlite3.Connection, session_id: str) -> None:
    db.execute("DELETE FROM sessions WHERE id = ?", (session_id,))


def end_user_sessions(db: sqlite3.Connection, user_id: str, keep: str | None = None) -> None:
    """Log a user out everywhere (except the session `keep`, if given)."""
    db.execute("DELETE FROM sessions WHERE user_id = ? AND id IS NOT ?", (user_id, keep))
