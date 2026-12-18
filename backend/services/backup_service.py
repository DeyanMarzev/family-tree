"""
Safety copies of the SQLite database.

snapshot_database() writes a consistent copy of the live database using
SQLite's online backup API, so the server keeps running while it copies.
Copies older than the newest `keep` with the same prefix are deleted.
"""
from __future__ import annotations

import os
import sqlite3
from datetime import datetime, timezone
from pathlib import Path

from config import settings


def backup_dir() -> Path:
    """BACKUP_DIR if set, otherwise a 'backups' folder next to the database."""
    if settings.BACKUP_DIR:
        return Path(settings.BACKUP_DIR)
    return Path(settings.DB_PATH).resolve().parent / "backups"


def snapshot_database(conn: sqlite3.Connection, prefix: str, keep: int) -> Path:
    """Copy the database behind `conn` to <backup_dir>/<prefix>-<UTC time>.db.

    Call it before making changes in the current transaction: the copy shows
    what is committed. Raises OSError / sqlite3.Error if the copy can't be made.
    """
    folder = backup_dir()
    folder.mkdir(parents=True, exist_ok=True)

    stamp = datetime.now(timezone.utc).strftime("%Y%m%d-%H%M%S")
    dest = folder / f"{prefix}-{stamp}.db"
    n = 2
    while dest.exists():                      # two snapshots in the same second
        dest = folder / f"{prefix}-{stamp}-{n}.db"
        n += 1

    target = sqlite3.connect(str(dest))
    try:
        conn.backup(target)
    except Exception:
        target.close()
        dest.unlink(missing_ok=True)
        raise
    target.close()

    # The copy holds password hashes: readable by the service user only.
    if os.name == "posix":
        dest.chmod(0o600)

    _prune(folder, prefix, keep)
    return dest


def _prune(folder: Path, prefix: str, keep: int) -> None:
    # Oldest first, by the time each copy was written
    copies = sorted(folder.glob(f"{prefix}-*.db"), key=lambda p: (p.stat().st_mtime_ns, p.name))
    for old in copies[:-keep] if keep > 0 else []:
        old.unlink(missing_ok=True)
