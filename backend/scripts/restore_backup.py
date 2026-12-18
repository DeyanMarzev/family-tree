"""
Restore a full backup zip (from Admin Settings → "Download full backup").

Replaces the database and the photo folder named in .env (DB_PATH, PHOTO_DIR).
The current ones are kept next to them as '*.before-restore-<time>', so this
can be undone. Stop the server before running it.

Usage (from the backend/ directory):
    python scripts/restore_backup.py family-tree-backup-20261218-101500.zip

On the Pi:
    sudo systemctl stop family-tree
    sudo -u familytree venv/bin/python scripts/restore_backup.py ~/family-tree-backup-....zip
    sudo systemctl start family-tree
"""
from __future__ import annotations

import argparse
import sys
from pathlib import Path

# Allow imports from the backend root
sys.path.insert(0, str(Path(__file__).parent.parent))

from config import settings
from services.backup_service import RestoreError, read_manifest, restore_backup


def main() -> int:
    parser = argparse.ArgumentParser(description="Restore a family tree backup zip")
    parser.add_argument("zip", type=Path, help="backup zip to restore")
    parser.add_argument("--db-path", type=Path, default=Path(settings.DB_PATH),
                        help=f"database to replace (default from .env: {settings.DB_PATH})")
    parser.add_argument("--photo-dir", type=Path, default=Path(settings.PHOTO_DIR),
                        help=f"photo folder to replace (default from .env: {settings.PHOTO_DIR})")
    parser.add_argument("--yes", action="store_true", help="don't ask for confirmation")
    args = parser.parse_args()

    if not args.zip.is_file():
        print(f"File not found: {args.zip}")
        return 1

    try:
        m = read_manifest(args.zip)
    except RestoreError as exc:
        print(f"Can't restore: {exc}")
        return 1

    print("Backup:")
    print(f"  made        {m.get('createdAt')} by {m.get('createdBy')}")
    print(f"  contains    {m.get('persons')} people, {m.get('relationships')} links, {m.get('photoFiles')} photo files")
    print("This will replace:")
    print(f"  database    {args.db_path}")
    print(f"  photos      {args.photo_dir}")
    print("The current ones are kept as '*.before-restore-<time>'.")
    print("Make sure the server is stopped (sudo systemctl stop family-tree).")

    if not args.yes:
        if input("Restore now? Type 'yes' to continue: ").strip().lower() != "yes":
            print("Cancelled. Nothing was changed.")
            return 1

    try:
        result = restore_backup(args.zip, args.db_path, args.photo_dir)
    except RestoreError as exc:
        print(f"Can't restore: {exc}\nNothing was changed.")
        return 1

    print(f"Restored {result['persons']} people and {result['photoFiles']} photo files.")
    for path in result["keptAside"]:
        print(f"Previous data kept at: {path}")
    print("Start the server again (sudo systemctl start family-tree).")
    return 0


if __name__ == "__main__":
    sys.exit(main())
