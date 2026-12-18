from __future__ import annotations

import logging
import sqlite3

from fastapi import APIRouter, Depends, HTTPException
from fastapi.responses import JSONResponse

from config import settings
from database import get_db
from middleware.auth_middleware import CurrentUser, get_current_user, require_roles
from services.backup_service import snapshot_database
from services.export_service import apply_import, build_export, validate_import

router = APIRouter(tags=["export/import"])
log = logging.getLogger(__name__)


@router.get("/export")
def export_tree(user: CurrentUser = Depends(get_current_user)):
    with get_db() as db:
        doc = build_export(db, user.username)
    return JSONResponse(content=doc)


@router.post("/import", status_code=200)
def import_tree(
    doc: dict,
    user: CurrentUser = Depends(require_roles("admin")),
):
    # 1. Check the whole file first: a bad file must not delete anything.
    problems = validate_import(doc)
    if problems:
        raise HTTPException(422, "The file can't be imported: " + " ".join(problems))

    with get_db() as db:
        # 2. Save a copy of the current data. No copy, no import.
        try:
            backup = snapshot_database(db, "pre-import", settings.PRE_IMPORT_BACKUPS_KEEP)
        except (OSError, sqlite3.Error) as exc:
            log.exception("Pre-import safety copy failed")
            raise HTTPException(
                500, f"Could not save a safety copy of the current data, so nothing was imported: {exc}"
            ) from exc

        # 3. Replace the data. Any error rolls the whole import back.
        try:
            apply_import(db, doc, user.id)
        except Exception as exc:
            raise HTTPException(400, f"Import failed, nothing was changed: {exc}") from exc

    log.info("Import by %s; previous data saved to %s", user.username, backup)
    return {"ok": True, "message": "Import successful", "backup": backup.name}
