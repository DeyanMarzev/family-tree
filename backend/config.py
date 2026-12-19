from __future__ import annotations

import os
from pathlib import Path
from typing import List

from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    # Must be set in .env: the server refuses to start with this example value
    SECRET_KEY: str = "change-me-in-production"
    ALGORITHM: str = "HS256"
    ACCESS_TOKEN_EXPIRE_MINUTES: int = 1440   # 24 hours
    REFRESH_TOKEN_EXPIRE_DAYS: int = 30
    # Photo pass: sent as ?t=... on photo links (images can't send headers).
    # Only opens photos. Outlives the access token by an hour so photos keep
    # loading until the app's next token refresh hands out a new pass.
    PHOTO_TOKEN_EXPIRE_MINUTES: int = 1440 + 60

    # Failed logins: after this many from one address for one username (or for
    # any usernames), that address waits LOGIN_LOCKOUT_MINUTES.
    LOGIN_MAX_FAILURES: int = 5
    LOGIN_MAX_FAILURES_PER_IP: int = 20
    LOGIN_LOCKOUT_MINUTES: int = 15

    DB_PATH: str = "/data/family-tree/family.db"
    PHOTO_DIR: str = "/data/family-tree/photos"
    MAX_PHOTO_BYTES: int = 10 * 1024 * 1024   # 10 MB
    THUMBNAIL_SIZE: tuple[int, int] = (150, 150)

    # Safety copies of the database. Empty = a "backups" folder next to DB_PATH.
    BACKUP_DIR: str = ""
    PRE_IMPORT_BACKUPS_KEEP: int = 10

    # Weekly backups (scripts/backup_job.py, run by family-tree-backup.timer).
    # Empty SCHEDULED_BACKUP_DIR = scheduled backups are off.
    SCHEDULED_BACKUP_DIR: str = ""
    # If set, this must be a mounted drive (e.g. /mnt/ssd), otherwise the job
    # fails instead of quietly filling the SD card under an empty mount point.
    SCHEDULED_BACKUP_REQUIRE_MOUNT: str = ""
    SCHEDULED_BACKUP_KEEP_DAILY: int = 7
    SCHEDULED_BACKUP_KEEP_WEEKLY: int = 8
    # Optional off-site copy with rclone, e.g. gdrive:family-tree-backups
    BACKUP_RCLONE_REMOTE: str = ""
    BACKUP_RCLONE_KEEP_DAYS: int = 30
    # Optional healthchecks.io ping URL: pinged on success, <url>/fail on failure
    BACKUP_HEALTHCHECK_URL: str = ""

    CORS_ORIGINS: List[str] = ["http://localhost:5173", "https://tree.deyan.uk"]

    model_config = SettingsConfigDict(env_file=".env", env_file_encoding="utf-8")


settings = Settings()
