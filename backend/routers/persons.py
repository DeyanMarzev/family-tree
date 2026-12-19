from __future__ import annotations

from typing import Any, Dict, Optional

from fastapi import APIRouter, Depends, HTTPException, UploadFile, File
from pydantic import BaseModel

from database import get_db, rows_to_list, row_to_dict
from middleware.auth_middleware import CurrentUser, get_current_user, require_roles
from services import dates, tree_service
from services.history_service import person_history
from services.photo_service import (
    delete_all_person_photos,
    delete_person_photo_files,
    save_photo,
)

router = APIRouter(prefix="/persons", tags=["persons"])


class PersonCreate(BaseModel):
    firstName: str
    secondName: Optional[str] = None
    thirdName: Optional[str] = None
    displayName: Optional[str] = None
    dob: Optional[str] = None
    dod: Optional[str] = None
    placeOfBirth: Optional[str] = None
    currentResidence: Optional[str] = None
    coordinatesLat: Optional[float] = None
    coordinatesLng: Optional[float] = None
    photoUrl: Optional[str] = None
    gender: str = "unknown"
    notes: Optional[str] = None
    deceased: bool = False
    placeOfDeath: Optional[str] = None
    birthSource: Optional[str] = None
    deathSource: Optional[str] = None


class PersonUpdate(PersonCreate):
    firstName: Optional[str] = None
    gender: Optional[str] = None
    deceased: Optional[bool] = None


class PersonEdit(PersonUpdate):
    """PUT body: the fields to change, plus optionally what they looked like
    when the edit started (412 if someone else changed them meanwhile)."""
    base: Optional[Dict[str, Any]] = None



def event_to_dict(row) -> dict:
    return {
        "id": row["id"],
        "type": row["type"],
        "date": row["date"],
        "place": row["place"],
        "note": row["note"],
        "source": row["source"],
    }


def _events_for(db, person_id: str) -> list:
    rows = db.execute("SELECT * FROM person_events WHERE person_id = ?", (person_id,)).fetchall()
    return sort_events([event_to_dict(r) for r in rows])


def sort_events(events: list) -> list:
    return sorted(events, key=lambda e: dates.sort_key(e["date"]))


def _row_to_person(row, photos=None, history=None, events=None) -> dict:
    """photos should be a list of dicts: [{"id": ..., "url": ..., "thumb_url": ...}]"""
    d = dict(row)
    return {
        "id": d["id"],
        "firstName": d["first_name"],
        "secondName": d["second_name"],
        "thirdName": d["third_name"],
        "displayName": d["display_name"],
        "dob": d["dob"],
        "dod": d["dod"],
        "placeOfBirth": d["place_of_birth"],
        "currentResidence": d["current_residence"],
        "coordinates": (
            {"lat": d["coordinates_lat"], "lng": d["coordinates_lng"]}
            if d["coordinates_lat"] is not None else None
        ),
        "photoUrl": d["photo_url"],
        "gender": d["gender"],
        "notes": d["notes"],
        "deceased": bool(d["deceased"]),
        "placeOfDeath": d["place_of_death"],
        "birthSource": d["birth_source"],
        "deathSource": d["death_source"],
        "addedBy": d["added_by"],
        "dateAdded": d["date_added"],
        "photos": photos or [],
        "events": events or [],
        "modifiedHistory": history or [],
    }


def _photo_rows_to_list(photos) -> list:
    """Convert person_photos rows to the expected frontend format."""
    return [{"id": p["id"], "url": p["photo_url"], "thumb_url": p["thumb_url"]} for p in photos]


@router.get("")
def list_persons(_: CurrentUser = Depends(get_current_user)):
    with get_db() as db:
        rows = db.execute("SELECT * FROM persons").fetchall()
        photos = db.execute("SELECT * FROM person_photos").fetchall()
        event_rows = db.execute("SELECT * FROM person_events").fetchall()

    photos_by_person: dict[str, list] = {}
    for p in photos:
        photos_by_person.setdefault(p["person_id"], []).append(
            {"id": p["id"], "url": p["photo_url"], "thumb_url": p["thumb_url"]}
        )
    events_by_person: dict[str, list] = {}
    for e in event_rows:
        events_by_person.setdefault(e["person_id"], []).append(event_to_dict(e))

    return [
        _row_to_person(r, photos_by_person.get(r["id"]), events=sort_events(events_by_person.get(r["id"], [])))
        for r in rows
    ]


@router.get("/{person_id}")
def get_person(person_id: str, _: CurrentUser = Depends(get_current_user)):
    with get_db() as db:
        row = db.execute("SELECT * FROM persons WHERE id = ?", (person_id,)).fetchone()
        if not row:
            raise HTTPException(404, "Person not found")
        photos = db.execute(
            "SELECT id, photo_url, thumb_url FROM person_photos WHERE person_id = ? ORDER BY sort_order",
            (person_id,),
        ).fetchall()
        history = person_history(db, person_id)
        events = _events_for(db, person_id)

    return _row_to_person(row, _photo_rows_to_list(photos), history, events)


@router.get("/{person_id}/history")
def get_person_history(person_id: str, _: CurrentUser = Depends(get_current_user)):
    with get_db() as db:
        if not db.execute("SELECT 1 FROM persons WHERE id = ?", (person_id,)).fetchone():
            raise HTTPException(404, "Person not found")
        return person_history(db, person_id)


@router.post("", status_code=201)
def create_person(
    body: PersonCreate,
    user: CurrentUser = Depends(require_roles("editor", "admin")),
):
    with get_db() as db:
        person_id = tree_service.create_person(db, user.id, body.model_dump())
        row = db.execute("SELECT * FROM persons WHERE id = ?", (person_id,)).fetchone()
    return _row_to_person(row)


@router.put("/{person_id}")
def update_person(
    person_id: str,
    body: PersonEdit,
    user: CurrentUser = Depends(require_roles("editor", "admin")),
):
    fields = {f: getattr(body, f) for f in body.model_fields_set if f != "base"}
    with get_db() as db:
        tree_service.update_person(db, user.id, person_id, fields, body.base)

        row = db.execute("SELECT * FROM persons WHERE id = ?", (person_id,)).fetchone()
        photos = db.execute(
            "SELECT id, photo_url, thumb_url FROM person_photos WHERE person_id = ? ORDER BY sort_order",
            (person_id,),
        ).fetchall()
        events = _events_for(db, person_id)
    return _row_to_person(row, _photo_rows_to_list(photos), events=events)


@router.delete("/{person_id}", status_code=204)
def delete_person(
    person_id: str,
    _: CurrentUser = Depends(require_roles("admin")),
):
    with get_db() as db:
        tree_service.delete_person(db, person_id)

    delete_all_person_photos(person_id)


@router.post("/{person_id}/profile-photo", status_code=200)
async def upload_profile_photo(
    person_id: str,
    file: UploadFile = File(...),
    user: CurrentUser = Depends(require_roles("editor", "admin")),
):
    """Upload a profile (avatar) photo. Updates persons.photo_url only — not added to gallery."""
    with get_db() as db:
        row = db.execute("SELECT 1 FROM persons WHERE id = ?", (person_id,)).fetchone()
        if not row:
            raise HTTPException(404, "Person not found")

    result = await save_photo(person_id, file)

    with get_db() as db:
        db.execute(
            "UPDATE persons SET photo_url = ? WHERE id = ?",
            (result["photo_url"], person_id),
        )
        row = db.execute("SELECT * FROM persons WHERE id = ?", (person_id,)).fetchone()
        photos = db.execute(
            "SELECT id, photo_url, thumb_url FROM person_photos WHERE person_id = ? ORDER BY sort_order",
            (person_id,),
        ).fetchall()
        events = _events_for(db, person_id)

    return _row_to_person(row, _photo_rows_to_list(photos), events=events)


@router.post("/{person_id}/photos", status_code=201)
async def upload_photo(
    person_id: str,
    file: UploadFile = File(...),
    user: CurrentUser = Depends(require_roles("editor", "admin")),
):
    with get_db() as db:
        row = db.execute("SELECT 1 FROM persons WHERE id = ?", (person_id,)).fetchone()
        if not row:
            raise HTTPException(404, "Person not found")

    result = await save_photo(person_id, file)

    with get_db() as db:
        db.execute(
            "INSERT INTO person_photos (id, person_id, photo_url, thumb_url) VALUES (?,?,?,?)",
            (result["id"], person_id, result["photo_url"], result["thumb_url"]),
        )
    return result


@router.delete("/{person_id}/photos/{photo_id}", status_code=204)
def delete_photo(
    person_id: str,
    photo_id: str,
    _: CurrentUser = Depends(require_roles("editor", "admin")),
):
    with get_db() as db:
        row = db.execute(
            "SELECT 1 FROM person_photos WHERE id = ? AND person_id = ?",
            (photo_id, person_id),
        ).fetchone()
        if not row:
            raise HTTPException(404, "Photo not found")
        db.execute("DELETE FROM person_photos WHERE id = ?", (photo_id,))

    delete_person_photo_files(person_id, photo_id)
