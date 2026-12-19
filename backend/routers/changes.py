"""
Batch save for admins: apply a list of staged changes in one transaction.

Admins edit the tree in a local draft and press Save; the browser sends every
change here at once. New persons/relationships carry IDs generated in the
browser, so later operations in the same batch can refer to them. Either every
operation is applied or none is.
"""
from __future__ import annotations

from typing import Annotated, Any, Dict, List, Literal, Optional, Union

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Field

from database import get_db
from middleware.auth_middleware import CurrentUser, require_roles
from routers.layouts import PositionEntry, canonical_admin_id, write_positions
from routers.persons import PersonCreate, PersonUpdate
from routers.relationships import RelationshipCreate, RelationshipUpdate
from routers.events import EventCreate, EventUpdate
from services import tree_service
from services.photo_service import delete_all_person_photos

router = APIRouter(prefix="/changes", tags=["changes"])


class CreatePersonOp(BaseModel):
    op: Literal["createPerson"]
    id: str
    data: PersonCreate


class UpdatePersonOp(BaseModel):
    op: Literal["updatePerson"]
    id: str
    data: PersonUpdate          # only the fields being changed
    base: Optional[Dict[str, Any]] = None   # their values when the edit started


class DeletePersonOp(BaseModel):
    op: Literal["deletePerson"]
    id: str


class CreateRelationshipOp(BaseModel):
    op: Literal["createRelationship"]
    id: str
    data: RelationshipCreate


class UpdateRelationshipOp(BaseModel):
    op: Literal["updateRelationship"]
    id: str
    data: RelationshipUpdate    # only the fields being changed
    base: Optional[Dict[str, Any]] = None


class DeleteRelationshipOp(BaseModel):
    op: Literal["deleteRelationship"]
    id: str


class CreateEventOp(BaseModel):
    op: Literal["createEvent"]
    id: str
    data: EventCreate


class UpdateEventOp(BaseModel):
    op: Literal["updateEvent"]
    id: str
    data: EventUpdate
    base: Optional[Dict[str, Any]] = None


class DeleteEventOp(BaseModel):
    op: Literal["deleteEvent"]
    id: str


Operation = Annotated[
    Union[
        CreatePersonOp, UpdatePersonOp, DeletePersonOp,
        CreateRelationshipOp, UpdateRelationshipOp, DeleteRelationshipOp,
        CreateEventOp, UpdateEventOp, DeleteEventOp,
    ],
    Field(discriminator="op"),
]


class ChangeBatch(BaseModel):
    operations: List[Operation] = []
    positions: Dict[str, PositionEntry] = {}   # personId → {x, y, dy}


def _person_name(db, person_id: str) -> str:
    row = db.execute(
        "SELECT first_name, third_name, display_name FROM persons WHERE id = ?", (person_id,)
    ).fetchone()
    if not row:
        return "unknown person"
    name = row["display_name"] or " ".join(filter(None, [row["first_name"], row["third_name"]]))
    return name or "unnamed person"


def _describe(db, op) -> str:
    """Human-readable label for error messages, e.g. "link Ivan → Maria"."""
    if isinstance(op, CreatePersonOp):
        return f"add {op.data.firstName or 'unnamed person'}"
    if isinstance(op, UpdatePersonOp):
        return f"edit {_person_name(db, op.id)}"
    if isinstance(op, DeletePersonOp):
        return f"delete {_person_name(db, op.id)}"
    if isinstance(op, CreateRelationshipOp):
        return f"link {_person_name(db, op.data.personA)} → {_person_name(db, op.data.personB)}"
    if isinstance(op, UpdateRelationshipOp):
        row = db.execute("SELECT person_a, person_b FROM relationships WHERE id = ?", (op.id,)).fetchone()
        if row:
            return f"edit link {_person_name(db, row['person_a'])} – {_person_name(db, row['person_b'])}"
        return "edit link"
    if isinstance(op, CreateEventOp):
        return f"add {op.data.type} for {_person_name(db, op.data.personId)}"
    if isinstance(op, (UpdateEventOp, DeleteEventOp)):
        row = db.execute("SELECT person_id, type FROM person_events WHERE id = ?", (op.id,)).fetchone()
        verb = "edit" if isinstance(op, UpdateEventOp) else "remove"
        if row:
            return f"{verb} {row['type']} for {_person_name(db, row['person_id'])}"
        return f"{verb} event"
    return "remove link"


def _apply(db, user: CurrentUser, op) -> None:
    if isinstance(op, CreatePersonOp):
        tree_service.create_person(db, user.id, op.data.model_dump(), person_id=op.id)
    elif isinstance(op, UpdatePersonOp):
        fields = {f: getattr(op.data, f) for f in op.data.model_fields_set}
        tree_service.update_person(db, user.id, op.id, fields, op.base)
    elif isinstance(op, DeletePersonOp):
        tree_service.delete_person(db, op.id)
    elif isinstance(op, CreateRelationshipOp):
        tree_service.create_relationship(db, user.id, op.data.model_dump(), rel_id=op.id)
    elif isinstance(op, UpdateRelationshipOp):
        fields = {f: getattr(op.data, f) for f in op.data.model_fields_set}
        tree_service.update_relationship(db, op.id, fields, op.base)
    elif isinstance(op, DeleteRelationshipOp):
        tree_service.delete_relationship(db, op.id)
    elif isinstance(op, CreateEventOp):
        data = op.data.model_dump()
        tree_service.create_event(db, user.id, data.pop("personId"), data, event_id=op.id)
    elif isinstance(op, UpdateEventOp):
        fields = {f: getattr(op.data, f) for f in op.data.model_fields_set}
        tree_service.update_event(db, user.id, op.id, fields, op.base)
    elif isinstance(op, DeleteEventOp):
        tree_service.delete_event(db, user.id, op.id)


@router.post("")
def save_changes(body: ChangeBatch, user: CurrentUser = Depends(require_roles("admin"))):
    deleted_persons = []
    total = len(body.operations)
    with get_db() as db:
        for i, op in enumerate(body.operations, start=1):
            label = _describe(db, op)
            try:
                _apply(db, user, op)
            except HTTPException as exc:
                # get_db rolls the whole batch back
                raise HTTPException(exc.status_code, f"Change {i} of {total} ({label}): {exc.detail}") from exc
            if isinstance(op, DeletePersonOp):
                deleted_persons.append(op.id)

        write_positions(db, canonical_admin_id(db) or user.id, body.positions)

    # Photo files are only removed once the deletes are committed
    for person_id in deleted_persons:
        delete_all_person_photos(person_id)

    return {"ok": True, "applied": total}
