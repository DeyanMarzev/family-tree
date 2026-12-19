from __future__ import annotations

from typing import Any, Dict, Optional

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
    marriagePlace: Optional[str] = None
    parentType: Optional[str] = None     # parent links: birth/adoptive/step/foster
    source: Optional[str] = None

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
    marriagePlace: Optional[str] = None
    parentType: Optional[str] = None
    source: Optional[str] = None


class RelationshipEdit(RelationshipUpdate):
    """PUT body: the fields to change, plus optionally what they looked like
    when the edit started (412 if someone else changed them meanwhile)."""
    base: Optional[Dict[str, Any]] = None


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
        "marriagePlace": d["marriage_place"],
        "parentType": (d["parent_type"] or "birth") if d["type"] == "parent-child" else None,
        "source": d["source"],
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
    body: RelationshipEdit,
    _: CurrentUser = Depends(require_roles("editor", "admin")),
):
    """Send only the fields to change; null clears one."""
    fields = {f: getattr(body, f) for f in body.model_fields_set if f != "base"}
    with get_db() as db:
        tree_service.update_relationship(db, rel_id, fields, body.base)
        row = db.execute("SELECT * FROM relationships WHERE id = ?", (rel_id,)).fetchone()
    return _rel_to_dict(row)


@router.delete("/{rel_id}", status_code=204)
def delete_relationship(
    rel_id: str,
    _: CurrentUser = Depends(require_roles("admin")),
):
    with get_db() as db:
        tree_service.delete_relationship(db, rel_id)

