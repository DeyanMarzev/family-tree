"""Life events for a person: burial, moves, baptism, adoption, and so on."""
from __future__ import annotations

from typing import Any, Dict, Optional

from fastapi import APIRouter, Depends
from pydantic import BaseModel

from database import get_db
from middleware.auth_middleware import CurrentUser, require_roles
from routers.persons import event_to_dict
from services import tree_service

router = APIRouter(prefix="/events", tags=["events"])


class EventCreate(BaseModel):
    personId: str
    type: str
    date: Optional[str] = None
    place: Optional[str] = None
    note: Optional[str] = None
    source: Optional[str] = None


class EventUpdate(BaseModel):
    type: Optional[str] = None
    date: Optional[str] = None
    place: Optional[str] = None
    note: Optional[str] = None
    source: Optional[str] = None


class EventEdit(EventUpdate):
    """PUT body: the fields to change, plus optionally their values when the
    edit started (412 if someone else changed them meanwhile)."""
    base: Optional[Dict[str, Any]] = None


def _get(db, event_id: str) -> dict:
    row = db.execute("SELECT * FROM person_events WHERE id = ?", (event_id,)).fetchone()
    return {**event_to_dict(row), "personId": row["person_id"]}


@router.post("", status_code=201)
def create_event(body: EventCreate, user: CurrentUser = Depends(require_roles("editor", "admin"))):
    data = body.model_dump()
    with get_db() as db:
        event_id = tree_service.create_event(db, user.id, data.pop("personId"), data)
        return _get(db, event_id)


@router.put("/{event_id}")
def update_event(event_id: str, body: EventEdit, user: CurrentUser = Depends(require_roles("editor", "admin"))):
    fields = {f: getattr(body, f) for f in body.model_fields_set if f != "base"}
    with get_db() as db:
        tree_service.update_event(db, user.id, event_id, fields, body.base)
        return _get(db, event_id)


@router.delete("/{event_id}", status_code=204)
def delete_event(event_id: str, user: CurrentUser = Depends(require_roles("editor", "admin"))):
    with get_db() as db:
        tree_service.delete_event(db, user.id, event_id)
