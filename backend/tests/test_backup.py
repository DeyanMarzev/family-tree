"""Full backup download (GET /api/backup) and restore (services.backup_service.restore_backup)."""
from __future__ import annotations

import io
import json
import sqlite3
import zipfile
from pathlib import Path

import pytest
from PIL import Image

from services.backup_service import RestoreError, read_manifest, restore_backup


@pytest.fixture()
def photo_dir(tmp_path, monkeypatch):
    from config import settings
    folder = tmp_path / "photos"
    folder.mkdir()
    monkeypatch.setattr(settings, "PHOTO_DIR", str(folder))
    return folder


def _jpeg() -> bytes:
    buf = io.BytesIO()
    Image.new("RGB", (40, 30), (200, 80, 40)).save(buf, "JPEG")
    return buf.getvalue()


def _tree_with_photo(client, headers):
    pid = client.post("/api/persons", json={"firstName": "Ivan"}, headers=headers).json()["id"]
    other = client.post("/api/persons", json={"firstName": "Maria"}, headers=headers).json()["id"]
    client.post("/api/relationships", json={"type": "partner", "personA": pid, "personB": other}, headers=headers)
    resp = client.post(
        f"/api/persons/{pid}/photos",
        files={"file": ("p.jpg", _jpeg(), "image/jpeg")},
        headers=headers,
    )
    assert resp.status_code == 201, resp.text
    return pid, resp.json()


def _download(client, headers, tmp_path) -> Path:
    resp = client.get("/api/backup", headers=headers)
    assert resp.status_code == 200, resp.text
    assert resp.headers["content-type"] == "application/zip"
    assert "family-tree-backup-" in resp.headers["content-disposition"]
    path = tmp_path / "download.zip"
    path.write_bytes(resp.content)
    return path


def test_backup_contains_database_json_and_photos(client, auth_headers, photo_dir, tmp_path):
    pid, photo = _tree_with_photo(client, auth_headers)
    zpath = _download(client, auth_headers, tmp_path)

    with zipfile.ZipFile(zpath) as zf:
        names = set(zf.namelist())
        manifest = json.loads(zf.read("manifest.json"))
        doc = json.loads(zf.read("family-tree.json"))
        photo_name = f"photos/{pid}/{photo['id']}.jpg"
        thumb_name = f"photos/{pid}/thumb_{photo['id']}.jpg"
        assert {"manifest.json", "family.db", "family-tree.json", photo_name, thumb_name} <= names
        assert zf.read(photo_name) == (photo_dir / pid / f"{photo['id']}.jpg").read_bytes()
        (tmp_path / "db").mkdir()
        zf.extract("family.db", tmp_path / "db")

    assert manifest["format"] == "family-tree-backup"
    assert (manifest["persons"], manifest["relationships"], manifest["photoFiles"]) == (2, 1, 2)
    assert sorted(p["firstName"] for p in doc["persons"]) == ["Ivan", "Maria"]

    db = sqlite3.connect(tmp_path / "db" / "family.db")
    try:
        assert db.execute("SELECT COUNT(*) FROM persons").fetchone()[0] == 2
        assert db.execute("SELECT COUNT(*) FROM users").fetchone()[0] == 1
    finally:
        db.close()


def test_temporary_zip_is_removed_after_download(client, auth_headers, photo_dir, backup_dir, tmp_path):
    _tree_with_photo(client, auth_headers)
    _download(client, auth_headers, tmp_path)
    assert not [p for p in backup_dir.iterdir() if p.name.startswith(".download-")]


@pytest.mark.parametrize("role", ["editor", "viewer"])
def test_only_admins_can_download_backup(client, make_user, photo_dir, role):
    _, headers = make_user(f"u_{role}", role)
    assert client.get("/api/backup", headers=headers).status_code == 403


def test_backup_requires_login(client):
    assert client.get("/api/backup").status_code == 401


def test_restore_round_trip(client, auth_headers, photo_dir, tmp_path):
    pid, photo = _tree_with_photo(client, auth_headers)
    zpath = _download(client, auth_headers, tmp_path)

    # A server whose data has since changed
    target_db = tmp_path / "server" / "family.db"
    target_photos = tmp_path / "server" / "photos"
    target_db.parent.mkdir()
    sqlite3.connect(target_db).close()
    target_photos.mkdir()
    (target_photos / "newer.jpg").write_bytes(b"newer")
    Path(f"{target_db}-wal").write_bytes(b"stale wal")

    result = restore_backup(zpath, target_db, target_photos)

    db = sqlite3.connect(target_db)
    try:
        names = sorted(r[0] for r in db.execute("SELECT first_name FROM persons"))
    finally:
        db.close()
    assert names == ["Ivan", "Maria"]
    assert result["persons"] == 2
    assert (target_photos / pid / f"{photo['id']}.jpg").is_file()
    assert not Path(f"{target_db}-wal").exists()

    # The data that was replaced is kept, not deleted
    kept = [Path(p) for p in result["keptAside"]]
    assert len(kept) == 2
    assert any((k / "newer.jpg").is_file() for k in kept if k.is_dir())
    assert any(k.name.startswith("family.db.before-restore-") for k in kept)


def _zip(tmp_path, entries: dict, name="bad.zip") -> Path:
    path = tmp_path / name
    with zipfile.ZipFile(path, "w") as zf:
        for arcname, data in entries.items():
            zf.writestr(arcname, data)
    return path


GOOD_MANIFEST = json.dumps({"format": "family-tree-backup", "formatVersion": 1})


@pytest.mark.parametrize("entries, message", [
    ({"family.db": b"x"}, "not a family tree backup"),
    ({"manifest.json": json.dumps({"format": "other"}), "family.db": b"x"}, "unknown format"),
    ({"manifest.json": json.dumps({"format": "family-tree-backup", "formatVersion": 99}),
      "family.db": b"x"}, "newer version"),
    ({"manifest.json": GOOD_MANIFEST, "family.db": b"x", "../escape.txt": b"x"}, "unsafe path"),
    ({"manifest.json": GOOD_MANIFEST, "family.db": b"x", "/etc/passwd": b"x"}, "unsafe path"),
    ({"manifest.json": GOOD_MANIFEST, "family.db": b"not a database"}, "can't be read"),
])
def test_bad_backup_is_refused_and_nothing_changes(tmp_path, entries, message):
    zpath = _zip(tmp_path, entries)
    target_db = tmp_path / "server" / "family.db"
    target_db.parent.mkdir()
    target_db.write_bytes(b"current data")
    photos = tmp_path / "server" / "photos"
    photos.mkdir()

    with pytest.raises(RestoreError, match=message):
        restore_backup(zpath, target_db, photos)

    assert target_db.read_bytes() == b"current data"
    assert photos.is_dir()
    assert sorted(p.name for p in target_db.parent.iterdir()) == ["family.db", "photos"]


def test_not_a_zip_is_refused(tmp_path):
    path = tmp_path / "x.zip"
    path.write_bytes(b"hello")
    with pytest.raises(RestoreError, match="not a valid zip"):
        read_manifest(path)


def test_two_restores_in_a_row_keep_both_previous_versions(client, auth_headers, photo_dir, tmp_path):
    _tree_with_photo(client, auth_headers)
    zpath = _download(client, auth_headers, tmp_path)
    target_db = tmp_path / "server" / "family.db"
    target_photos = tmp_path / "server" / "photos"

    restore_backup(zpath, target_db, target_photos)
    restore_backup(zpath, target_db, target_photos)
    third = restore_backup(zpath, target_db, target_photos)

    assert len(third["keptAside"]) == 2
    kept = [p.name for p in target_db.parent.iterdir() if ".before-restore-" in p.name]
    assert len(kept) == 4          # 2 restores that replaced something x (db + photos)


def test_frontend_can_read_the_backup_file_name(client, auth_headers, photo_dir):
    # The site and the API are on different origins, so the browser hides
    # Content-Disposition unless the server exposes it.
    resp = client.get("/api/backup", headers={**auth_headers, "Origin": "http://localhost:5173"})
    assert resp.status_code == 200
    assert "content-disposition" in resp.headers["access-control-expose-headers"].lower()
