"""
Pytest fixtures: in-memory SQLite test database and a seeded test client.
"""
from __future__ import annotations

import sys
from pathlib import Path

import pytest
from fastapi.testclient import TestClient

# Put backend root on path
sys.path.insert(0, str(Path(__file__).parent.parent))

# Use an in-memory DB for tests
import os
os.environ.setdefault("DB_PATH", ":memory:")
os.environ.setdefault("PHOTO_DIR", "/tmp/family-tree-test-photos")
os.environ.setdefault("SECRET_KEY", "test-secret-key-only-for-the-test-suite-0123456789")
os.environ.setdefault("CORS_ORIGINS", '["http://localhost:5173"]')

import database
import threading

# Patch _new_connection to use :memory: per test
_original_new = database._new_connection

@pytest.fixture(autouse=True)
def reset_db():
    """Give each test a fresh in-memory database."""
    import sqlite3
    conn = sqlite3.connect(":memory:", check_same_thread=False)
    conn.row_factory = sqlite3.Row
    conn.execute("PRAGMA foreign_keys=ON")
    database._local.conn = conn
    # Sync endpoints run in worker threads, which would otherwise each open
    # their own (empty) :memory: database via the thread-local.
    original_get_raw = database.get_raw_connection
    database.get_raw_connection = lambda: conn

    # Run migrations (SQL files + column upgrades) on the test connection
    database.run_migrations()

    yield

    database.get_raw_connection = original_get_raw
    conn.close()
    database._local.conn = None


@pytest.fixture(autouse=True)
def reset_login_limiter():
    from services.login_limiter import limiter
    limiter.reset()
    yield
    limiter.reset()


@pytest.fixture(autouse=True)
def backup_dir(tmp_path, monkeypatch):
    """Safety copies go to a per-test temp folder, never into the repo."""
    from config import settings
    folder = tmp_path / "backups"
    monkeypatch.setattr(settings, "BACKUP_DIR", str(folder))
    return folder


@pytest.fixture()
def client():
    from main import app
    with TestClient(app) as c:
        yield c


@pytest.fixture()
def admin_token(client):
    from services.auth_service import hash_password
    import uuid
    from datetime import datetime, timezone
    with database.get_db() as db:
        db.execute(
            "INSERT INTO users (id, username, display_name, role, password_hash, created_at) VALUES (?,?,?,?,?,?)",
            (uuid.uuid4().hex, "admin", "Admin", "admin", hash_password("password"), datetime.now(timezone.utc).isoformat()),
        )
    resp = client.post("/api/auth/login", json={"username": "admin", "password": "password"})
    return resp.json()["access_token"]


@pytest.fixture()
def auth_headers(admin_token):
    return {"Authorization": f"Bearer {admin_token}"}


@pytest.fixture()
def make_user(client, auth_headers):
    """Create a user with the given role via the admin API; return (id, headers)."""
    def _make(username, role):
        resp = client.post(
            "/api/users",
            json={"username": username, "display_name": username, "role": role, "password": "password"},
            headers=auth_headers,
        )
        assert resp.status_code == 201, resp.text
        token = client.post(
            "/api/auth/login", json={"username": username, "password": "password"}
        ).json()["access_token"]
        return resp.json()["id"], {"Authorization": f"Bearer {token}"}
    return _make
