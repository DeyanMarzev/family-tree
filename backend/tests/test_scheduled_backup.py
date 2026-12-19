"""Scheduled backup job: destination checks, retention, rclone copy, health pings."""
from __future__ import annotations

import importlib.util
import subprocess
from datetime import date, timedelta
from pathlib import Path

import pytest

import database
from services import scheduled_backup
from services.backup_service import read_manifest
from services.scheduled_backup import BackupFailed, files_to_delete, run_backup, zip_name


@pytest.fixture()
def dest(tmp_path, monkeypatch):
    from config import settings
    folder = tmp_path / "ssd" / "family-tree" / "backups"
    monkeypatch.setattr(settings, "SCHEDULED_BACKUP_DIR", str(folder))
    monkeypatch.setattr(settings, "SCHEDULED_BACKUP_REQUIRE_MOUNT", "")
    monkeypatch.setattr(settings, "PHOTO_DIR", str(tmp_path / "photos"))
    monkeypatch.setattr(settings, "BACKUP_RCLONE_REMOTE", "")
    monkeypatch.setattr(settings, "BACKUP_HEALTHCHECK_URL", "")
    return folder


@pytest.fixture()
def tree(client, auth_headers):
    client.post("/api/persons", json={"firstName": "Ivan"}, headers=auth_headers)
    client.post("/api/persons", json={"firstName": "Maria"}, headers=auth_headers)


def _conn():
    return database.get_raw_connection()


# ---- retention -------------------------------------------------------------

def _names(days):
    return [zip_name(d) for d in days]


def test_retention_keeps_last_days_and_one_per_week():
    today = date(2026, 12, 18)                       # a Friday
    days = [today - timedelta(days=i) for i in range(70)]
    doomed = set(files_to_delete(_names(days), keep_daily=7, keep_weekly=8))
    kept = sorted(set(_names(days)) - doomed, reverse=True)

    assert kept[:7] == _names(days[:7])              # the last 7 nights
    weeks = {date.fromisoformat(n[12:22]).isocalendar()[:2] for n in kept}
    assert len(weeks) == 8                           # one zip for each of the last 8 weeks
    assert len(kept) == 7 + 6                        # weeks 1-2 are already covered by the dailies


def test_retention_never_touches_other_files():
    names = ["notes.txt", "family-tree-backup-20261201-101010.zip", "family-tree-2026-13-45.zip",
             *_names([date(2026, 1, 1)])]
    assert files_to_delete(names, keep_daily=0, keep_weekly=0) == ["family-tree-2026-01-01.zip"]


def test_few_backups_are_all_kept():
    assert files_to_delete(_names([date(2026, 12, 18), date(2026, 12, 17)]), 7, 8) == []


# ---- run_backup ------------------------------------------------------------

def test_backup_is_written_and_readable(tree, dest):
    result = run_backup(_conn(), today=date(2026, 12, 18))

    assert result.path == dest / "family-tree-2026-12-18.zip"
    assert read_manifest(result.path)["persons"] == 2
    assert result.persons == 2
    assert not [p for p in dest.iterdir() if p.name.startswith(".")]   # no temp files left


def test_rerun_same_day_replaces_the_zip(tree, dest):
    run_backup(_conn(), today=date(2026, 12, 18))
    run_backup(_conn(), today=date(2026, 12, 18))
    assert [p.name for p in dest.iterdir()] == ["family-tree-2026-12-18.zip"]


def test_old_backups_are_pruned(tree, dest, monkeypatch):
    from config import settings
    monkeypatch.setattr(settings, "SCHEDULED_BACKUP_KEEP_DAILY", 2)
    monkeypatch.setattr(settings, "SCHEDULED_BACKUP_KEEP_WEEKLY", 0)
    dest.mkdir(parents=True)
    for d in ("2026-12-15", "2026-12-16", "2026-12-17"):
        (dest / f"family-tree-{d}.zip").write_bytes(b"old")
    (dest / "keep-me.txt").write_text("not ours")

    result = run_backup(_conn(), today=date(2026, 12, 18))

    assert sorted(result.deleted) == ["family-tree-2026-12-15.zip", "family-tree-2026-12-16.zip"]
    assert sorted(p.name for p in dest.iterdir()) == [
        "family-tree-2026-12-17.zip", "family-tree-2026-12-18.zip", "keep-me.txt"]


def test_unmounted_drive_fails_and_writes_nothing(tree, dest, tmp_path, monkeypatch):
    from config import settings
    mount = tmp_path / "ssd"                         # a plain folder, not a mount point
    mount.mkdir()
    monkeypatch.setattr(settings, "SCHEDULED_BACKUP_REQUIRE_MOUNT", str(mount))

    with pytest.raises(BackupFailed, match="not mounted"):
        run_backup(_conn(), today=date(2026, 12, 18))
    assert not dest.exists()


def test_destination_must_be_on_the_mounted_drive(tree, tmp_path, monkeypatch):
    from config import settings
    monkeypatch.setattr(settings, "SCHEDULED_BACKUP_REQUIRE_MOUNT", "/proc")   # always a mount on Linux
    monkeypatch.setattr(settings, "SCHEDULED_BACKUP_DIR", str(tmp_path / "elsewhere"))
    with pytest.raises(BackupFailed, match="is not on /proc"):
        run_backup(_conn())


def test_mounted_drive_is_accepted(tree, dest, monkeypatch):
    from config import settings
    monkeypatch.setattr(settings, "SCHEDULED_BACKUP_REQUIRE_MOUNT", "/")      # dest is under /
    assert run_backup(_conn(), today=date(2026, 12, 18)).path.is_file()


def test_backups_off_when_no_folder_is_set(tree, dest, monkeypatch):
    from config import settings
    monkeypatch.setattr(settings, "SCHEDULED_BACKUP_DIR", "")
    with pytest.raises(BackupFailed, match="SCHEDULED_BACKUP_DIR is not set"):
        run_backup(_conn())


# ---- off-site copy -----------------------------------------------------------

def _fake_rclone(monkeypatch, returncode=0, stderr=""):
    calls = []

    def fake_run(cmd, **kwargs):
        calls.append(cmd)
        return subprocess.CompletedProcess(cmd, returncode, stdout="", stderr=stderr)
    monkeypatch.setattr(scheduled_backup.subprocess, "run", fake_run)
    return calls


def test_rclone_copies_and_prunes_remote(tree, dest, monkeypatch):
    from config import settings
    monkeypatch.setattr(settings, "BACKUP_RCLONE_REMOTE", "gdrive:family-tree-backups")
    calls = _fake_rclone(monkeypatch)

    result = run_backup(_conn(), today=date(2026, 12, 18))

    assert result.offsite == "gdrive:family-tree-backups" and result.offsite_error is None
    assert calls[0] == ["rclone", "copy", str(dest / "family-tree-2026-12-18.zip"), "gdrive:family-tree-backups"]
    assert calls[1][:3] == ["rclone", "delete", "gdrive:family-tree-backups"]
    assert "30d" in calls[1] and "family-tree-*.zip" in calls[1]


def test_rclone_failure_keeps_local_backup(tree, dest, monkeypatch):
    from config import settings
    monkeypatch.setattr(settings, "BACKUP_RCLONE_REMOTE", "gdrive:x")
    _fake_rclone(monkeypatch, returncode=1, stderr="ERROR : token expired")

    result = run_backup(_conn(), today=date(2026, 12, 18))

    assert result.path.is_file()
    assert "token expired" in result.offsite_error


# ---- health pings and the script -----------------------------------------------

def _fake_pings(monkeypatch, fail=False):
    urls = []

    class _Resp:
        def close(self):
            pass

    def fake_urlopen(req, timeout):
        urls.append(req.full_url)
        if fail:
            raise OSError("no internet")
        return _Resp()
    monkeypatch.setattr(scheduled_backup.urllib.request, "urlopen", fake_urlopen)
    return urls


def _script():
    path = Path(__file__).parent.parent / "scripts" / "backup_job.py"
    spec = importlib.util.spec_from_file_location("backup_job", path)
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)
    return mod


def test_script_success_pings_ok(tree, dest, monkeypatch):
    from config import settings
    monkeypatch.setattr(settings, "BACKUP_HEALTHCHECK_URL", "https://hc-ping.com/abc")
    urls = _fake_pings(monkeypatch)
    assert _script().main() == 0
    assert urls == ["https://hc-ping.com/abc"]
    assert len(list(dest.glob("family-tree-*.zip"))) == 1


def test_script_failure_pings_fail_and_exits_1(tree, dest, monkeypatch):
    from config import settings
    monkeypatch.setattr(settings, "SCHEDULED_BACKUP_DIR", "")
    monkeypatch.setattr(settings, "BACKUP_HEALTHCHECK_URL", "https://hc-ping.com/abc/")
    urls = _fake_pings(monkeypatch)
    assert _script().main() == 1
    assert urls == ["https://hc-ping.com/abc/fail"]


def test_offsite_failure_exits_1(tree, dest, monkeypatch):
    from config import settings
    monkeypatch.setattr(settings, "BACKUP_RCLONE_REMOTE", "gdrive:x")
    monkeypatch.setattr(settings, "BACKUP_HEALTHCHECK_URL", "https://hc-ping.com/abc")
    _fake_rclone(monkeypatch, returncode=1, stderr="boom")
    urls = _fake_pings(monkeypatch)
    assert _script().main() == 1
    assert urls == ["https://hc-ping.com/abc/fail"]


def test_failed_ping_does_not_break_the_backup(tree, dest, monkeypatch):
    from config import settings
    monkeypatch.setattr(settings, "BACKUP_HEALTHCHECK_URL", "https://hc-ping.com/abc")
    _fake_pings(monkeypatch, fail=True)
    assert _script().main() == 0
