"""
SQLite connection management.

One connection per thread (threading.local) with WAL mode and FK enforcement.
Migrations in migrations/*.sql are applied in filename order on startup.
"""
from __future__ import annotations

import sqlite3
import threading
from contextlib import contextmanager
from pathlib import Path

from config import settings

_local = threading.local()


def _new_connection() -> sqlite3.Connection:
    db_path = Path(settings.DB_PATH)
    db_path.parent.mkdir(parents=True, exist_ok=True)

    conn = sqlite3.connect(str(db_path), check_same_thread=False)
    conn.row_factory = sqlite3.Row
    conn.execute("PRAGMA journal_mode=WAL")
    conn.execute("PRAGMA foreign_keys=ON")
    return conn


def get_raw_connection() -> sqlite3.Connection:
    """Return the per-thread SQLite connection, creating it if needed."""
    if not getattr(_local, "conn", None):
        _local.conn = _new_connection()
    return _local.conn


@contextmanager
def get_db():
    """Yield a connection; commit on success, rollback on error."""
    conn = get_raw_connection()
    try:
        yield conn
        conn.commit()
    except Exception:
        conn.rollback()
        raise


def run_migrations() -> None:
    """Apply all migration .sql files in order."""
    migrations_dir = Path(__file__).parent / "migrations"
    sql_files = sorted(migrations_dir.glob("*.sql"))

    conn = get_raw_connection()
    for sql_file in sql_files:
        sql = sql_file.read_text(encoding="utf-8")
        conn.executescript(sql)
    _apply_column_upgrades(conn)
    conn.commit()


# Columns added after the initial schema. Migration files are re-run on every
# startup, so ALTER TABLE can't live there — add each column only if missing.
_COLUMN_UPGRADES = (
    ("persons", "display_name", "TEXT"),
    # 1 = row holds a real X/Y. Rows that only carry per-user collapse/manual
    # flags have 0 so they are never served as positions.
    ("user_layouts", "has_position", "INTEGER NOT NULL DEFAULT 1"),
    # Vertical offset from the birth-year line, set by dragging a card.
    ("user_layouts", "offset_y", "REAL NOT NULL DEFAULT 0"),
    # How far a card was dragged from its place in the automatic Rows layout
    ("user_layouts", "row_dx", "REAL NOT NULL DEFAULT 0"),
    ("user_layouts", "row_dy", "REAL NOT NULL DEFAULT 0"),
    # Where someone died, and where each fact came from
    ("persons", "place_of_death", "TEXT"),
    ("persons", "birth_source", "TEXT"),
    ("persons", "death_source", "TEXT"),
    # Parent links: birth / adoptive / step / foster (NULL = birth)
    ("relationships", "parent_type", "TEXT"),
    ("relationships", "marriage_place", "TEXT"),
    ("relationships", "source", "TEXT"),
)


def _apply_column_upgrades(conn: sqlite3.Connection) -> None:
    for table, column, decl in _COLUMN_UPGRADES:
        existing = {row[1] for row in conn.execute(f"PRAGMA table_info({table})")}
        if column not in existing:
            conn.execute(f"ALTER TABLE {table} ADD COLUMN {column} {decl}")


def row_to_dict(row: sqlite3.Row) -> dict:
    return dict(row)


def rows_to_list(rows) -> list[dict]:
    return [row_to_dict(r) for r in rows]
