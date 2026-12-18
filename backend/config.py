from __future__ import annotations

import os
from pathlib import Path
from typing import List

from pydantic_settings import BaseSettings


class Settings(BaseSettings):
    SECRET_KEY: str = "change-me-in-production"
    ALGORITHM: str = "HS256"
    ACCESS_TOKEN_EXPIRE_MINUTES: int = 1440   # 24 hours
    REFRESH_TOKEN_EXPIRE_DAYS: int = 30
    # Photo pass: sent as ?t=... on photo links (images can't send headers).
    # Only opens photos. Outlives the access token by an hour so photos keep
    # loading until the app's next token refresh hands out a new pass.
    PHOTO_TOKEN_EXPIRE_MINUTES: int = 1440 + 60

    DB_PATH: str = "/data/family-tree/family.db"
    PHOTO_DIR: str = "/data/family-tree/photos"
    MAX_PHOTO_BYTES: int = 10 * 1024 * 1024   # 10 MB
    THUMBNAIL_SIZE: tuple[int, int] = (150, 150)

    # Safety copies of the database. Empty = a "backups" folder next to DB_PATH.
    BACKUP_DIR: str = ""
    PRE_IMPORT_BACKUPS_KEEP: int = 10

    CORS_ORIGINS: List[str] = ["http://localhost:5173", "https://tree.deyan.uk"]

    class Config:
        env_file = ".env"
        env_file_encoding = "utf-8"


settings = Settings()
