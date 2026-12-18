from __future__ import annotations

from typing import Optional

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, model_validator

from database import get_db, rows_to_list, row_to_dict
from middleware.auth_middleware import CurrentUser, get_current_user, require_roles
from services import tree_service

router = APIRouter(prefix="/relationships", tags=["relationships"])


class RelationshipCreate(BaseModel):
    type: str
    personA: str
    personB: str
    status: Optional[str] = None
    marriageDate: Optional[str] = None
    divorceDate: Optional[str] = None

    @model_validator(mode="after")
    def validate_not_self(self):
        if self.personA == self.personB:
            raise ValueError("personA and personB must be different")
        if self.type not in ("partner", "parent-child"):
            raise ValueError("type must be 'partner' or 'parent-child'")
        return self


class RelationshipUpdate(BaseModel):
    status: Optional[str] = None
    marriageDate: Optional[str] = None
    divorceDate: Optional[str] = None


def _rel_to_dict(row) -> dict:
    d = dict(row)
    return {
        "id": d["id"],
        "type": d["type"],
        "personA": d["person_a"],
        "personB": d["person_b"],
        "status": d["status"],
        "marriageDate": d["marriage_date"],
        "divorceDate": d["divorce_date"],
        "addedBy": d["added_by"],
        "dateAdded": d["date_added"],
    }


@router.get("")
def list_relationships(_: CurrentUser = Depends(get_current_user)):
    with get_db() as db:
        rows = db.execute("SELECT * FROM relationships").fetchall()
    return [_rel_to_dict(r) for r in rows]


@router.post("", status_code=201)
def create_relationship(
    body: RelationshipCreate,
    user: CurrentUser = Depends(require_roles("editor", "admin")),
):
    with get_db() as db:
        rel_id = tree_service.create_relationship(db, user.id, body.model_dump())
        row = db.execute("SELECT * FROM relationships WHERE id = ?", (rel_id,)).fetchone()
    return _rel_to_dict(row)


@router.put("/{rel_id}")
def update_relationship(
    rel_id: str,
    body: RelationshipUpdate,
    _: CurrentUser = Depends(require_roles("editor", "admin")),
):
    with get_db() as db:
        row = db.execute("SELECT * FROM relationships WHERE id = ?", (rel_id,)).fetchone()
        if not row:
            raise HTTPException(404, "Relationship not found")

        updates = {}
        if body.status is not None:
            updates["status"] = body.status
        if body.marriageDate is not None:
            updates["marriage_date"] = body.marriageDate
        if body.divorceDate is not None:
            updates["divorce_date"] = body.divorceDate

        if updates:
            set_clause = ", ".join(f"{k} = ?" for k in updates)
            db.execute(
                f"UPDATE relationships SET {set_clause} WHERE id = ?",
                (*updates.values(), rel_id),
            )
        row = db.execute("SELECT * FROM relationships WHERE id = ?", (rel_id,)).fetchone()
    return _rel_to_dict(row)


@router.delete("/{rel_id}", status_code=204)
def delete_relationship(
    rel_id: str,
    _: CurrentUser = Depends(require_roles("admin")),
):
    with get_db() as db:
        tree_service.delete_relationship(db, rel_id)

