"""GET /api/revision: a number that changes whenever people, links or photos
change (database triggers, migrations/003_revision.sql). Browsers check it
every few seconds and reload the tree when it moves."""
from __future__ import annotations

from fastapi import APIRouter, Depends

from database import get_db
from middleware.auth_middleware import CurrentUser, get_current_user

router = APIRouter(tags=["revision"])


@router.get("/revision")
def get_revision(_: CurrentUser = Depends(get_current_user)):
    with get_db() as db:
        row = db.execute("SELECT value FROM meta WHERE key = 'revision'").fetchone()
    return {"revision": row["value"] if row else 0}
