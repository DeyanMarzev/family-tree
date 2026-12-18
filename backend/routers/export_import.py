from __future__ import annotations

from fastapi import APIRouter, Depends, HTTPException
from fastapi.responses import JSONResponse

from database import get_db
from middleware.auth_middleware import CurrentUser, get_current_user, require_roles
from services.export_service import apply_import, build_export

router = APIRouter(tags=["export/import"])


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
    if doc.get("version") != "1.0":
        raise HTTPException(422, "Unsupported export version")

    try:
        with get_db() as db:
            apply_import(db, doc, user.id)
    except Exception as exc:
        raise HTTPException(400, f"Import failed: {exc}") from exc

    return {"ok": True, "message": "Import successful"}
