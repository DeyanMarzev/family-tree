"""
Backups of the database and photos.

- snapshot_database(): a safety copy of the database in the backups folder
  (taken before every import).
- build_backup_zip(): a full backup in one zip — database, photo files and
  the JSON export — for the admin's "Download full backup" button.
- restore_backup(): puts a backup zip back (used by scripts/restore_backup.py).

Database copies use SQLite's online backup API, so the server keeps running
while it copies and the copy is consistent even in WAL mode.
"""
from __future__ import annotations

import json
import os
import shutil
import sqlite3
import tempfile
import zipfile
from datetime import datetime, timezone
from pathlib import Path, PurePosixPath

from config import settings

BACKUP_FORMAT = "family-tree-backup"
BACKUP_FORMAT_VERSION = 1

ZIP_DB = "family.db"
ZIP_JSON = "family-tree.json"
ZIP_MANIFEST = "manifest.json"
ZIP_PHOTOS = "photos/"


def backup_dir() -> Path:
    """BACKUP_DIR if set, otherwise a 'backups' folder next to the database."""
    if settings.BACKUP_DIR:
        return Path(settings.BACKUP_DIR)
    return Path(settings.DB_PATH).resolve().parent / "backups"


def _utc_stamp() -> str:
    return datetime.now(timezone.utc).strftime("%Y%m%d-%H%M%S")


def _owner_only(path: Path) -> None:
    # Database copies hold password hashes: readable by the service user only.
    if os.name == "posix":
        path.chmod(0o600)


def copy_database(conn: sqlite3.Connection, dest: Path) -> None:
    """Write a consistent copy of the database behind `conn` to `dest`.

    Call it before making changes in the current transaction: the copy shows
    what is committed. Raises OSError / sqlite3.Error on failure.
    """
    target = sqlite3.connect(str(dest))
    try:
        conn.backup(target)
    except Exception:
        target.close()
        dest.unlink(missing_ok=True)
        raise
    target.close()
    _owner_only(dest)


# ---- Safety copies (before import) ----------------------------------------

def snapshot_database(conn: sqlite3.Connection, prefix: str, keep: int) -> Path:
    """Copy the database to <backup_dir>/<prefix>-<UTC time>.db and keep only
    the newest `keep` copies with that prefix."""
    folder = backup_dir()
    folder.mkdir(parents=True, exist_ok=True)

    stamp = _utc_stamp()
    dest = folder / f"{prefix}-{stamp}.db"
    n = 2
    while dest.exists():                      # two snapshots in the same second
        dest = folder / f"{prefix}-{stamp}-{n}.db"
        n += 1

    copy_database(conn, dest)
    _prune(folder, prefix, keep)
    return dest


def _prune(folder: Path, prefix: str, keep: int) -> None:
    # Oldest first, by the time each copy was written
    copies = sorted(folder.glob(f"{prefix}-*.db"), key=lambda p: (p.stat().st_mtime_ns, p.name))
    for old in copies[:-keep] if keep > 0 else []:
        old.unlink(missing_ok=True)


# ---- Full backup zip ------------------------------------------------------

def backup_filename() -> str:
    return f"family-tree-backup-{_utc_stamp()}.zip"


def build_backup_zip(
    conn: sqlite3.Connection, export_doc: dict, created_by: str, folder: Path | None = None
) -> Path:
    """Write a full backup zip to a temporary file in `folder` (default: the
    backups folder) and return its path.

    The caller renames or deletes the file when done. Contents:
      manifest.json      what is in the zip
      family.db          the whole database (people, links, users, layouts, history)
      family-tree.json   the same data as the app's JSON export, readable anywhere
      photos/...         every photo and thumbnail, as stored on the server
    """
    folder = Path(folder) if folder else backup_dir()
    folder.mkdir(parents=True, exist_ok=True)
    fd, tmp_name = tempfile.mkstemp(prefix=".download-", suffix=".zip", dir=folder)
    os.close(fd)
    zip_path = Path(tmp_name)
    _owner_only(zip_path)

    try:
        db_copy = zip_path.with_suffix(".db")
        try:
            copy_database(conn, db_copy)
            with zipfile.ZipFile(zip_path, "w", zipfile.ZIP_DEFLATED) as zf:
                zf.write(db_copy, ZIP_DB)
                zf.writestr(ZIP_JSON, json.dumps(export_doc, ensure_ascii=False, indent=2))

                photo_count = 0
                photo_root = Path(settings.PHOTO_DIR)
                if photo_root.is_dir():
                    for f in sorted(photo_root.rglob("*")):
                        if not f.is_file() or f.name.startswith("."):
                            continue
                        rel = f.relative_to(photo_root).as_posix()
                        # JPEGs are already compressed — store them as-is
                        zf.write(f, ZIP_PHOTOS + rel, compress_type=zipfile.ZIP_STORED)
                        photo_count += 1

                manifest = {
                    "format": BACKUP_FORMAT,
                    "formatVersion": BACKUP_FORMAT_VERSION,
                    "createdAt": datetime.now(timezone.utc).isoformat(),
                    "createdBy": created_by,
                    "persons": len(export_doc.get("persons", [])),
                    "relationships": len(export_doc.get("relationships", [])),
                    "photoFiles": photo_count,
                }
                zf.writestr(ZIP_MANIFEST, json.dumps(manifest, indent=2))
        finally:
            db_copy.unlink(missing_ok=True)
    except Exception:
        zip_path.unlink(missing_ok=True)
        raise
    return zip_path


# ---- Restore --------------------------------------------------------------

class RestoreError(Exception):
    """The zip is not a usable backup. Nothing was changed."""


def read_manifest(zip_path: Path) -> dict:
    """Open and check a backup zip; return its manifest. Raises RestoreError."""
    try:
        with zipfile.ZipFile(zip_path) as zf:
            names = set(zf.namelist())
            if ZIP_MANIFEST not in names or ZIP_DB not in names:
                raise RestoreError("This is not a family tree backup (manifest.json or family.db is missing).")
            manifest = json.loads(zf.read(ZIP_MANIFEST))
            bad = zf.testzip()
            if bad:
                raise RestoreError(f"The backup is damaged ({bad} failed its checksum).")
            for name in names:
                if not _safe_member(name):
                    raise RestoreError(f"The backup contains an unsafe path: {name}")
    except zipfile.BadZipFile as exc:
        raise RestoreError("The file is not a valid zip.") from exc
    if manifest.get("format") != BACKUP_FORMAT:
        raise RestoreError("This is not a family tree backup (unknown format).")
    if manifest.get("formatVersion", 0) > BACKUP_FORMAT_VERSION:
        raise RestoreError("This backup was made by a newer version of the app.")
    return manifest


def _safe_member(name: str) -> bool:
    """Reject absolute paths and '..' so a zip can't write outside its target."""
    p = PurePosixPath(name)
    return not p.is_absolute() and ".." not in p.parts and "\\" not in name and ":" not in name


def _aside_name(path: Path, stamp: str) -> Path:
    aside = path.with_name(f"{path.name}.before-restore-{stamp}")
    n = 2
    while aside.exists():
        aside = path.with_name(f"{path.name}.before-restore-{stamp}-{n}")
        n += 1
    return aside


def restore_backup(zip_path: Path, db_path: Path, photo_dir: Path) -> dict:
    """Replace the database and photos with the contents of a backup zip.

    The server must be stopped first. The current database and photo folder are
    kept next to them as '<name>.before-restore-<UTC time>' so a restore can
    itself be undone. Returns a summary dict. Raises RestoreError if the zip is
    unusable — in that case nothing has been changed.
    """
    manifest = read_manifest(zip_path)
    stamp = _utc_stamp()
    db_path.parent.mkdir(parents=True, exist_ok=True)

    # Unpack and check everything in a staging folder first.
    staging = Path(tempfile.mkdtemp(prefix=".restore-", dir=db_path.parent))
    try:
        with zipfile.ZipFile(zip_path) as zf:
            zf.extractall(staging)
        staged_db = staging / ZIP_DB
        try:
            check = sqlite3.connect(str(staged_db))
            try:
                ok = check.execute("PRAGMA integrity_check").fetchone()[0]
                persons = check.execute("SELECT COUNT(*) FROM persons").fetchone()[0]
            finally:
                check.close()
        except sqlite3.Error as exc:
            raise RestoreError(f"The database in the backup can't be read: {exc}") from exc
        if ok != "ok":
            raise RestoreError(f"The database in the backup is damaged: {ok}")

        # Move the current data aside (nothing is deleted).
        kept = []
        if db_path.exists():
            aside = _aside_name(db_path, stamp)
            db_path.rename(aside)
            kept.append(aside)
        for suffix in ("-wal", "-shm"):
            Path(f"{db_path}{suffix}").unlink(missing_ok=True)
        if photo_dir.exists():
            aside = _aside_name(photo_dir, stamp)
            photo_dir.rename(aside)
            kept.append(aside)

        # Put the backup in place.
        shutil.move(str(staged_db), str(db_path))
        _owner_only(db_path)
        staged_photos = staging / ZIP_PHOTOS.rstrip("/")
        if staged_photos.is_dir():
            shutil.move(str(staged_photos), str(photo_dir))
        else:
            photo_dir.mkdir(parents=True, exist_ok=True)
    finally:
        shutil.rmtree(staging, ignore_errors=True)

    return {
        "manifest": manifest,
        "persons": persons,
        "photoFiles": sum(1 for f in photo_dir.rglob("*") if f.is_file()),
        "keptAside": [str(k) for k in kept],
    }
