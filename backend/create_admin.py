"""
Bootstrap script — create the initial admin user.

Run once on the server after first deployment:
    python create_admin.py

Prompts for username, display name, and password.
Safe to re-run: exits early if an admin already exists.
"""
from __future__ import annotations

import sys

from database import get_raw_connection, run_migrations
from services.auth_service import hash_password
import uuid
from datetime import datetime, timezone


def main() -> None:
    run_migrations()
    conn = get_raw_connection()

    existing = conn.execute("SELECT id FROM users WHERE role = 'admin'").fetchone()
    if existing:
        print("An admin user already exists. No action taken.")
        sys.exit(0)

    print("=== Create initial admin user ===")
    username = input("Username: ").strip()
    if not username:
        print("Username cannot be empty.")
        sys.exit(1)

    display_name = input("Display name: ").strip() or username

    import getpass
    password = getpass.getpass("Password (min 6 chars): ")
    if len(password) < 6:
        print("Password must be at least 6 characters.")
        sys.exit(1)

    user_id = uuid.uuid4().hex
    conn.execute(
        """
        INSERT INTO users (id, username, display_name, role, password_hash, created_at)
        VALUES (?, ?, ?, 'admin', ?, ?)
        """,
        (user_id, username, display_name, hash_password(password),
         datetime.now(timezone.utc).isoformat()),
    )
    conn.commit()
    print(f"\nAdmin user '{username}' created successfully.")


if __name__ == "__main__":
    main()
