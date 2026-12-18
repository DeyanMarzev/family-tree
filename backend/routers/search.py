from __future__ import annotations

from fastapi import APIRouter, Depends, Query

from database import get_db
from middleware.auth_middleware import CurrentUser, get_current_user

router = APIRouter(prefix="/search", tags=["search"])


@router.get("")
def search(
    q: str = Query(min_length=1),
    _: CurrentUser = Depends(get_current_user),
):
    # Escape LIKE wildcards so "%" and "_" in the query match literally
    escaped = q.replace("\\", "\\\\").replace("%", "\\%").replace("_", "\\_")
    pattern = f"%{escaped}%"
    with get_db() as db:
        rows = db.execute(
            """
            SELECT id, first_name, second_name, third_name, display_name,
                   dob, gender, photo_url, deceased
            FROM persons
            WHERE first_name   LIKE ? ESCAPE '\\'
               OR second_name  LIKE ? ESCAPE '\\'
               OR third_name   LIKE ? ESCAPE '\\'
               OR display_name LIKE ? ESCAPE '\\'
            LIMIT 10
            """,
            (pattern, pattern, pattern, pattern),
        ).fetchall()

    return [
        {
            "id": r["id"],
            "firstName": r["first_name"],
            "secondName": r["second_name"],
            "thirdName": r["third_name"],
            "displayName": r["display_name"],
            "dob": r["dob"],
            "gender": r["gender"],
            "photoUrl": r["photo_url"],
            "deceased": bool(r["deceased"]),
        }
        for r in rows
    ]
