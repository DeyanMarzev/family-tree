"""
One-time script to create the first admin user.

Usage (from the backend/ directory):
    python scripts/seed_admin.py --username deyan --password <secret> --display-name "Деян"
"""
from __future__ import annotations

import argparse
import sys
import uuid
from datetime import datetime, timezone
from pathlib import Path

# Allow imports from the backend root
sys.path.insert(0, str(Path(__file__).parent.parent))

from database import get_raw_connection, run_migrations
from services.auth_service import hash_password


def main():
    parser = argparse.ArgumentParser(description="Seed the first admin user")
    parser.add_argument("--username", required=True)
    parser.add_argument("--password", required=True)
    parser.add_argument("--display-name", required=True)
    args = parser.parse_args()

    run_migrations()
    conn = get_raw_connection()

    existing = conn.execute(
        "SELECT 1 FROM users WHERE username = ?", (args.username,)
    ).fetchone()
    if existing:
        print(f"User '{args.username}' already exists. Aborting.")
        sys.exit(1)

    user_id = uuid.uuid4().hex
    conn.execute(
        """
        INSERT INTO users (id, username, display_name, role, password_hash, created_at)
        VALUES (?, ?, ?, 'admin', ?, ?)
        """,
        (
            user_id,
            args.username,
            args.display_name,
            hash_password(args.password),
            datetime.now(timezone.utc).isoformat(),
        ),
    )
    conn.commit()
    print(f"Admin user '{args.username}' created with id {user_id}.")


if __name__ == "__main__":
    main()
