"""
Scheduled (weekly) backup of the family tree (database + photos) to SCHEDULED_BACKUP_DIR.

Run by family-tree-backup.timer on Sundays at 03:30. To run one now on the Pi:
    sudo systemctl start family-tree-backup
    journalctl -u family-tree-backup -n 20

Or directly (from the backend/ directory, as the familytree user):
    venv/bin/python scripts/backup_job.py

Exit code 0 = backup made (and copied off the Pi, if configured); 1 = a step
failed, named in the log. Settings: see the "Weekly backups" part of .env.example.
"""
from __future__ import annotations

import logging
import sys
from pathlib import Path

# Allow imports from the backend root
sys.path.insert(0, str(Path(__file__).parent.parent))

from database import get_raw_connection
from services.scheduled_backup import BackupFailed, ping_healthcheck, run_backup


def _size(n: int) -> str:
    for unit in ("B", "KB", "MB", "GB"):
        if n < 1024 or unit == "GB":
            return f"{n:.0f} {unit}" if unit == "B" else f"{n:.1f} {unit}"
        n /= 1024
    return f"{n} B"


def _count(n: int, one: str, many: str) -> str:
    return f"{n} {one if n == 1 else many}"


def main() -> int:
    logging.basicConfig(level=logging.INFO, format="%(levelname)s %(message)s")
    log = logging.getLogger("family-tree-backup")

    try:
        result = run_backup(get_raw_connection())
    except BackupFailed as exc:
        msg = f"Backup FAILED: {exc}"
        log.error(msg)
        ping_healthcheck(False, msg)
        return 1
    except Exception as exc:                      # anything unexpected still alerts
        msg = f"Backup FAILED unexpectedly: {exc!r}"
        log.exception(msg)
        ping_healthcheck(False, msg)
        return 1

    summary = (f"Backup saved: {result.path} ({_size(result.bytes)}, "
               f"{_count(result.persons, 'person', 'people')}, "
               f"{_count(result.photo_files, 'photo file', 'photo files')})")
    log.info(summary)
    for name in result.deleted:
        log.info("Removed old backup %s", name)

    if result.offsite_error:
        msg = f"{summary}\nBut the off-site copy FAILED: {result.offsite_error}"
        log.error("Off-site copy FAILED: %s", result.offsite_error)
        ping_healthcheck(False, msg)
        return 1
    if result.offsite:
        log.info("Copied to %s", result.offsite)
        summary += f", copied to {result.offsite}"

    ping_healthcheck(True, summary)
    return 0


if __name__ == "__main__":
    sys.exit(main())
