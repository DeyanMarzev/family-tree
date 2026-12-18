"""Secret key check, password hashing, login limits and server-side sessions."""
from __future__ import annotations

import logging
from datetime import datetime, timedelta, timezone
from types import SimpleNamespace

import jwt
import pytest


def _login(client, username="admin", password="password", headers=None):
    return client.post("/api/auth/login", json={"username": username, "password": password}, headers=headers or {})


def _bearer(tokens):
    return {"Authorization": f"Bearer {tokens['access_token']}"}


# ---- Secret key -----------------------------------------------------------------

@pytest.mark.parametrize("key", ["", "   ", "change-me-in-production"])
def test_refuses_missing_or_example_key(key):
    from services.auth_service import check_secret_key
    with pytest.raises(RuntimeError, match="SECRET_KEY"):
        check_secret_key(key)


def test_short_key_only_warns(caplog):
    from services.auth_service import check_secret_key
    with caplog.at_level(logging.WARNING):
        check_secret_key("local-dev-secret")
    assert "only 16 characters" in caplog.text


def test_long_key_is_fine(caplog):
    from services.auth_service import check_secret_key
    with caplog.at_level(logging.WARNING):
        check_secret_key("a" * 64)
    assert caplog.text == ""


def test_server_wont_start_with_example_key(monkeypatch):
    from fastapi.testclient import TestClient
    from config import settings
    from main import app
    monkeypatch.setattr(settings, "SECRET_KEY", "change-me-in-production")
    with pytest.raises(RuntimeError, match="SECRET_KEY"):
        with TestClient(app):
            pass


# ---- Passwords ------------------------------------------------------------------

def test_hashes_from_the_old_passlib_code_still_work():
    passlib_hash = pytest.importorskip("passlib.hash")
    from services.auth_service import verify_password
    old = passlib_hash.bcrypt.hash("Grandma's garden 1952")
    assert verify_password("Grandma's garden 1952", old)
    assert not verify_password("wrong", old)


def test_hash_round_trip_and_bad_hash():
    from services.auth_service import hash_password, verify_password
    h = hash_password("пароля-123")
    assert h.startswith("$2b$")
    assert verify_password("пароля-123", h)
    assert not verify_password("пароля-124", h)
    assert not verify_password("x", "not-a-hash")


def test_too_long_password_rejected(client, auth_headers):
    r = client.post("/api/users", json={
        "username": "long", "display_name": "L", "role": "viewer", "password": "я" * 40,  # 80 bytes
    }, headers=auth_headers)
    assert r.status_code == 422
    assert "too long" in r.text


# ---- Login limits -----------------------------------------------------------------

def test_lockout_after_five_failures_even_with_right_password(client, admin_token):
    for _ in range(5):
        assert _login(client, password="wrong").status_code == 401
    r = _login(client)
    assert r.status_code == 429
    assert "Try again in 15 minutes" in r.json()["detail"]
    assert 0 < int(r.headers["Retry-After"]) <= 15 * 60


def test_success_clears_the_count(client, admin_token):
    for _ in range(4):
        _login(client, password="wrong")
    assert _login(client).status_code == 200
    for _ in range(4):
        _login(client, password="wrong")
    assert _login(client).status_code == 200


def test_lockout_is_per_username(client, admin_token, make_user):
    make_user("cousin", "viewer")
    for _ in range(5):
        _login(client, password="wrong")
    assert _login(client).status_code == 429
    assert _login(client, "cousin").status_code == 200


def test_unknown_usernames_count_and_per_address_cap(client, admin_token):
    for i in range(20):
        assert _login(client, f"nobody{i}", "x").status_code == 401
    assert _login(client).status_code == 429


def test_lockout_wears_off(client, admin_token, monkeypatch):
    import time as real_time
    from services import login_limiter
    now = [real_time.monotonic()]
    monkeypatch.setattr(login_limiter.time, "monotonic", lambda: now[0])
    for _ in range(5):
        _login(client, password="wrong")
    assert _login(client).status_code == 429
    now[0] += 15 * 60 + 1
    assert _login(client).status_code == 200


def test_client_ip_trusts_cloudflare_header_only_from_localhost():
    from services.login_limiter import client_ip
    def req(host, cf=None):
        return SimpleNamespace(client=SimpleNamespace(host=host), headers={"cf-connecting-ip": cf} if cf else {})
    assert client_ip(req("127.0.0.1", "203.0.113.7")) == "203.0.113.7"
    assert client_ip(req("::1", "203.0.113.7")) == "203.0.113.7"
    assert client_ip(req("127.0.0.1")) == "127.0.0.1"
    # From anywhere else the header could be made up, so it's ignored
    assert client_ip(req("192.168.1.50", "203.0.113.7")) == "192.168.1.50"


# ---- Sessions ---------------------------------------------------------------------

def test_logout_ends_the_session_everywhere_it_is_used(client, admin_token):
    tokens = _login(client).json()
    assert client.get("/api/auth/me", headers=_bearer(tokens)).status_code == 200
    assert client.post("/api/auth/logout", json={"refresh_token": tokens["refresh_token"]},
                       headers=_bearer(tokens)).status_code == 204
    assert client.get("/api/auth/me", headers=_bearer(tokens)).status_code == 401
    assert client.post("/api/auth/refresh", json={"refresh_token": tokens["refresh_token"]}).status_code == 401
    assert client.get("/api/photos/abc/def.jpg", params={"t": tokens["photo_token"]}).status_code == 401


def test_logout_with_only_the_refresh_token(client, admin_token):
    tokens = _login(client).json()
    assert client.post("/api/auth/logout", json={"refresh_token": tokens["refresh_token"]}).status_code == 204
    assert client.get("/api/auth/me", headers=_bearer(tokens)).status_code == 401


def test_logout_never_fails(client):
    assert client.post("/api/auth/logout").status_code == 204
    assert client.post("/api/auth/logout", json={"refresh_token": "garbage"}).status_code == 204


def test_logout_leaves_other_browsers_logged_in(client, admin_token):
    phone = _login(client).json()
    laptop = _login(client).json()
    client.post("/api/auth/logout", json={"refresh_token": phone["refresh_token"]})
    assert client.get("/api/auth/me", headers=_bearer(laptop)).status_code == 200


def test_refresh_keeps_the_session_and_extends_it(client, admin_token):
    tokens = _login(client).json()
    new = client.post("/api/auth/refresh", json={"refresh_token": tokens["refresh_token"]}).json()
    sid = lambda t: jwt.decode(t, options={"verify_signature": False})["sid"]
    assert sid(new["access_token"]) == sid(tokens["access_token"])
    assert client.get("/api/auth/me", headers=_bearer(new)).status_code == 200


def test_password_change_logs_that_user_out(client, auth_headers, make_user):
    uid, cousin = make_user("cousin", "viewer")
    assert client.get("/api/auth/me", headers=cousin).status_code == 200
    r = client.put(f"/api/users/{uid}", json={"password": "new-password"}, headers=auth_headers)
    assert r.status_code == 200
    assert client.get("/api/auth/me", headers=cousin).status_code == 401
    assert _login(client, "cousin", "new-password").status_code == 200


def test_other_changes_keep_the_user_logged_in(client, auth_headers, make_user):
    uid, cousin = make_user("cousin", "viewer")
    client.put(f"/api/users/{uid}", json={"display_name": "Cousin"}, headers=auth_headers)
    assert client.get("/api/auth/me", headers=cousin).status_code == 200


def test_admin_changing_own_password_stays_logged_in_here_only(client, auth_headers):
    other_browser = _login(client).json()
    me = client.get("/api/auth/me", headers=auth_headers).json()
    client.put(f"/api/users/{me['id']}", json={"password": "another-password"}, headers=auth_headers)
    assert client.get("/api/auth/me", headers=auth_headers).status_code == 200
    assert client.get("/api/auth/me", headers=_bearer(other_browser)).status_code == 401


def test_deleting_a_user_ends_their_sessions(client, auth_headers, make_user):
    uid, cousin = make_user("cousin", "viewer")
    client.delete(f"/api/users/{uid}", headers=auth_headers)
    assert client.get("/api/auth/me", headers=cousin).status_code == 401


def test_tokens_from_before_sessions_are_refused(client, auth_headers):
    from config import settings
    me = client.get("/api/auth/me", headers=auth_headers).json()
    old = jwt.encode({"sub": me["id"], "username": "admin", "role": "admin", "type": "access",
                      "exp": datetime.now(timezone.utc) + timedelta(hours=1)},
                     settings.SECRET_KEY, algorithm="HS256")
    assert client.get("/api/auth/me", headers={"Authorization": f"Bearer {old}"}).status_code == 401


def test_expired_sessions_are_tidied_up_at_login(client, admin_token):
    import database
    with database.get_db() as db:
        db.execute("UPDATE sessions SET expires_at = '2000-01-01T00:00:00Z'")
    _login(client)
    with database.get_db() as db:
        assert db.execute("SELECT COUNT(*) FROM sessions").fetchone()[0] == 1


def test_frontend_can_read_how_long_to_wait(client, admin_token):
    # The site and the API are on different origins: the browser hides
    # Retry-After unless the server exposes it.
    for _ in range(5):
        _login(client, password="wrong")
    r = _login(client, headers={"Origin": "http://localhost:5173"})
    assert r.status_code == 429
    assert "retry-after" in r.headers["access-control-expose-headers"].lower()
