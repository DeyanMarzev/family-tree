"""
Scheduled backup job (run by scripts/backup_job.py from family-tree-backup.timer).

1. Checks the backup drive is really mounted (SCHEDULED_BACKUP_REQUIRE_MOUNT).
2. Writes the same zip as the "Download full backup" button to
   SCHEDULED_BACKUP_DIR/family-tree-YYYY-MM-DD.zip and checks it reads back.
3. Keeps the newest KEEP_DAILY days plus the newest zip of each of the last
   KEEP_WEEKLY weeks; older zips are deleted. Other files are never touched.
4. Optionally copies the zip off the Pi with rclone (BACKUP_RCLONE_REMOTE) and
   deletes copies there older than BACKUP_RCLONE_KEEP_DAYS.
5. Optionally pings healthchecks.io (BACKUP_HEALTHCHECK_URL): the URL on
   success, <url>/fail with the reason on failure.
"""
from __future__ import annotations

import logging
import os
import re
import sqlite3
import subprocess
import urllib.request
from dataclasses import dataclass, field
from datetime import date
from pathlib import Path

from config import settings
from services.backup_service import RestoreError, build_backup_zip, read_manifest
from services.export_service import build_export

log = logging.getLogger("family-tree-backup")

_NAME_RE = re.compile(r"^family-tree-(\d{4}-\d{2}-\d{2})\.zip$")


class BackupFailed(Exception):
    """A step failed; the message names it."""


@dataclass
class BackupResult:
    path: Path
    bytes: int
    persons: int
    photo_files: int
    deleted: list[str] = field(default_factory=list)
    offsite: str | None = None          # remote the zip was copied to
    offsite_error: str | None = None    # set if that copy failed (local zip is fine)


def zip_name(day: date) -> str:
    return f"family-tree-{day.isoformat()}.zip"


def files_to_delete(names: list[str], keep_daily: int, keep_weekly: int) -> list[str]:
    """Which backup zips the retention rule drops. Names that aren't ours are ignored."""
    dated = []
    for name in names:
        m = _NAME_RE.match(name)
        if m:
            try:
                dated.append((date.fromisoformat(m.group(1)), name))
            except ValueError:
                continue
    dated.sort(reverse=True)                      # newest first

    keep = {name for _, name in dated[:max(keep_daily, 0)]}
    weeks_seen: list[tuple[int, int]] = []
    for day, name in dated:                       # newest zip of each ISO week
        week = day.isocalendar()[:2]
        if week in weeks_seen:
            continue
        weeks_seen.append(week)
        if len(weeks_seen) > keep_weekly:
            break
        keep.add(name)
    return sorted(name for _, name in dated if name not in keep)


def _check_destination() -> Path:
    if not settings.SCHEDULED_BACKUP_DIR:
        raise BackupFailed("SCHEDULED_BACKUP_DIR is not set in .env")
    mount = settings.SCHEDULED_BACKUP_REQUIRE_MOUNT
    if mount and not os.path.ismount(mount):
        raise BackupFailed(
            f"{mount} is not mounted (is the SSD connected?) — not writing the backup to the SD card"
        )
    dest = Path(settings.SCHEDULED_BACKUP_DIR)
    if mount and Path(mount).resolve() not in (dest.resolve(), *dest.resolve().parents):
        raise BackupFailed(f"SCHEDULED_BACKUP_DIR {dest} is not on {mount}")
    try:
        dest.mkdir(parents=True, exist_ok=True)
    except OSError as exc:
        raise BackupFailed(f"can't create {dest}: {exc}") from exc
    return dest


def _copy_offsite(path: Path) -> str:
    remote = settings.BACKUP_RCLONE_REMOTE
    steps = [
        ["rclone", "copy", str(path), remote],
        ["rclone", "delete", remote, "--min-age", f"{settings.BACKUP_RCLONE_KEEP_DAYS}d",
         "--include", "family-tree-*.zip"],
    ]
    for cmd in steps:
        try:
            done = subprocess.run(cmd, capture_output=True, text=True, timeout=1800)
        except FileNotFoundError as exc:
            raise BackupFailed("copy off the Pi: rclone is not installed") from exc
        except subprocess.TimeoutExpired as exc:
            raise BackupFailed(f"copy off the Pi: '{cmd[1]}' took over 30 minutes") from exc
        if done.returncode != 0:
            detail = (done.stderr or done.stdout).strip().splitlines()[-1:] or ["no output"]
            raise BackupFailed(f"copy to {remote} ('rclone {cmd[1]}'): {detail[0]}")
    return remote


def ping_healthcheck(ok: bool, message: str) -> None:
    """Tell healthchecks.io how it went. Never raises: a failed ping must not
    hide the backup's own result."""
    url = settings.BACKUP_HEALTHCHECK_URL
    if not url:
        return
    if not ok:
        url = url.rstrip("/") + "/fail"
    try:
        req = urllib.request.Request(url, data=message.encode("utf-8")[:10000], method="POST")
        urllib.request.urlopen(req, timeout=10).close()
    except Exception as exc:                       # noqa: BLE001 — logging only
        log.warning("healthcheck ping failed: %s", exc)


def run_backup(conn: sqlite3.Connection, today: date | None = None) -> BackupResult:
    """Make tonight's backup. Raises BackupFailed naming the step that failed;
    an off-site copy failure is reported in result.offsite_error instead,
    because the local backup was still made."""
    today = today or date.today()
    dest = _check_destination()

    try:
        doc = build_export(conn, "nightly backup")
        tmp = build_backup_zip(conn, doc, "nightly backup", folder=dest)
    except (OSError, sqlite3.Error) as exc:
        raise BackupFailed(f"create the zip: {exc}") from exc

    final = dest / zip_name(today)
    try:
        try:
            manifest = read_manifest(tmp)
        except RestoreError as exc:
            raise BackupFailed(f"check the zip: {exc}") from exc
        os.replace(tmp, final)                     # a re-run the same day replaces it
    finally:
        tmp.unlink(missing_ok=True)

    deleted = files_to_delete(
        [p.name for p in dest.iterdir()],
        settings.SCHEDULED_BACKUP_KEEP_DAILY,
        settings.SCHEDULED_BACKUP_KEEP_WEEKLY,
    )
    for name in deleted:
        (dest / name).unlink(missing_ok=True)

    result = BackupResult(
        path=final,
        bytes=final.stat().st_size,
        persons=manifest.get("persons", 0),
        photo_files=manifest.get("photoFiles", 0),
        deleted=deleted,
    )
    if settings.BACKUP_RCLONE_REMOTE:
        try:
            result.offsite = _copy_offsite(final)
        except BackupFailed as exc:
            result.offsite_error = str(exc)
    return result
