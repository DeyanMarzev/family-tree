"""Photos are only served to logged-in users (photo pass in ?t= or a Bearer token)."""
from __future__ import annotations

import io
from datetime import datetime, timedelta, timezone

import pytest
import jwt
from PIL import Image


@pytest.fixture()
def photo_dir(tmp_path, monkeypatch):
    from config import settings
    folder = tmp_path / "photos"
    folder.mkdir()
    monkeypatch.setattr(settings, "PHOTO_DIR", str(folder))
    return folder


def _login(client, username="admin", password="password"):
    resp = client.post("/api/auth/login", json={"username": username, "password": password})
    assert resp.status_code == 200, resp.text
    return resp.json()


def _upload(client, headers):
    buf = io.BytesIO()
    Image.new("RGB", (20, 20), (10, 120, 200)).save(buf, "JPEG")
    pid = client.post("/api/persons", json={"firstName": "Ivan"}, headers=headers).json()["id"]
    resp = client.post(
        f"/api/persons/{pid}/photos",
        files={"file": ("p.jpg", buf.getvalue(), "image/jpeg")},
        headers=headers,
    )
    assert resp.status_code == 201, resp.text
    return resp.json()["photo_url"]


def test_login_and_refresh_hand_out_a_photo_pass(client, auth_headers):
    tokens = _login(client)
    assert tokens["photo_token"]
    refreshed = client.post("/api/auth/refresh", json={"refresh_token": tokens["refresh_token"]}).json()
    assert refreshed["photo_token"]
    fresh = client.get("/api/auth/photo-token", headers=auth_headers)
    assert fresh.status_code == 200 and fresh.json()["photo_token"]


def test_photo_needs_a_login(client, auth_headers, photo_dir):
    url = _upload(client, auth_headers)
    resp = client.get(url)
    assert resp.status_code == 401


def test_photo_pass_opens_the_photo(client, auth_headers, photo_dir):
    url = _upload(client, auth_headers)
    token = _login(client)["photo_token"]

    resp = client.get(url, params={"t": token})

    assert resp.status_code == 200
    assert resp.headers["content-type"] == "image/jpeg"
    assert resp.headers["cache-control"] == "private, max-age=86400"
    pid, name = url.split("/")[-2:]
    assert resp.content == (photo_dir / pid / name).read_bytes()


def test_thumbnail_is_protected_too(client, auth_headers, photo_dir):
    url = _upload(client, auth_headers)
    thumb = url.rsplit("/", 1)[0] + "/thumb_" + url.rsplit("/", 1)[1]
    assert client.get(thumb).status_code == 401
    assert client.get(thumb, params={"t": _login(client)["photo_token"]}).status_code == 200


def test_bearer_access_token_also_works(client, auth_headers, photo_dir):
    url = _upload(client, auth_headers)
    assert client.get(url, headers=auth_headers).status_code == 200


@pytest.mark.parametrize("kind", ["garbage", "access token in link", "refresh token", "expired pass", "wrong key"])
def test_bad_passes_are_refused(client, auth_headers, photo_dir, kind):
    from config import settings
    url = _upload(client, auth_headers)
    tokens = _login(client)
    uid = client.get("/api/auth/me", headers=auth_headers).json()["id"]
    past = datetime.now(timezone.utc) - timedelta(minutes=1)
    # A live session id, so these fail for being expired / wrongly signed only
    sid = jwt.decode(tokens["photo_token"], options={"verify_signature": False})["sid"]
    t = {
        "garbage": "not-a-token",
        # Access/refresh tokens must not work as links: those would leak a full login
        "access token in link": tokens["access_token"],
        "refresh token": tokens["refresh_token"],
        "expired pass": jwt.encode({"sub": uid, "sid": sid, "type": "photo", "exp": past}, settings.SECRET_KEY, algorithm="HS256"),
        "wrong key": jwt.encode({"sub": uid, "sid": sid, "type": "photo", "exp": past + timedelta(hours=1)}, "someone-elses-key", algorithm="HS256"),
    }[kind]
    assert client.get(url, params={"t": t}).status_code == 401


def test_deleted_users_pass_stops_working(client, auth_headers, make_user, photo_dir):
    url = _upload(client, auth_headers)
    uid, _ = make_user("cousin", "viewer")
    token = _login(client, "cousin")["photo_token"]
    assert client.get(url, params={"t": token}).status_code == 200

    client.delete(f"/api/users/{uid}", headers=auth_headers)

    assert client.get(url, params={"t": token}).status_code == 401


def test_viewers_can_see_photos(client, auth_headers, make_user, photo_dir):
    url = _upload(client, auth_headers)
    make_user("aunt", "viewer")
    token = _login(client, "aunt")["photo_token"]
    assert client.get(url, params={"t": token}).status_code == 200


@pytest.mark.parametrize("path", [
    "/api/photos/..%2F..%2Fsecret/x.jpg",
    "/api/photos/p1/..%2F..%2Fsecret.jpg",
    "/api/photos/p1/x.db",
    "/api/photos/p1/.hidden.jpg",
    "/api/photos/p.1/x.jpg",
    "/api/photos/p1/missing.jpg",
])
def test_paths_outside_photos_are_refused(client, auth_headers, photo_dir, tmp_path, path):
    (tmp_path / "secret.jpg").write_bytes(b"secret")
    (tmp_path / "secret").mkdir()
    (tmp_path / "secret" / "x.jpg").write_bytes(b"secret")
    (photo_dir / "p1").mkdir()
    (photo_dir / "p1" / "x.db").write_bytes(b"db")
    token = _login(client)["photo_token"]

    resp = client.get(path, params={"t": token})

    assert resp.status_code in (404, 422)
    assert b"secret" not in resp.content
