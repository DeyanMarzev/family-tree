from __future__ import annotations

import uuid
from datetime import datetime, timezone
from typing import Optional

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Field, field_validator

from database import get_db, rows_to_list, row_to_dict
from middleware.auth_middleware import CurrentUser, get_current_user, require_roles
from services.auth_service import MAX_PASSWORD_BYTES, hash_password
from services.session_service import end_user_sessions
from routers.layouts import canonical_admin_id, hand_over_positions

router = APIRouter(prefix="/users", tags=["users"])

_admin = Depends(require_roles("admin"))


def _password_fits(value):
    if value is not None and len(value.encode("utf-8")) > MAX_PASSWORD_BYTES:
        raise ValueError(f"Password is too long (at most {MAX_PASSWORD_BYTES} bytes)")
    return value


class UserCreate(BaseModel):
    username: str
    display_name: str
    role: str = Field(pattern="^(admin|editor|viewer)$")
    password: str = Field(min_length=6)

    _check_password = field_validator("password")(_password_fits)


class UserUpdate(BaseModel):
    display_name: Optional[str] = None
    role: Optional[str] = Field(default=None, pattern="^(admin|editor|viewer)$")
    password: Optional[str] = Field(default=None, min_length=6)

    _check_password = field_validator("password")(_password_fits)


@router.get("")
def list_users(_: CurrentUser = _admin):
    with get_db() as db:
        rows = db.execute(
            "SELECT id, username, display_name, role, created_at FROM users"
        ).fetchall()
    return rows_to_list(rows)


@router.post("", status_code=201)
def create_user(body: UserCreate, _: CurrentUser = _admin):
    with get_db() as db:
        exists = db.execute(
            "SELECT 1 FROM users WHERE username = ?", (body.username,)
        ).fetchone()
        if exists:
            raise HTTPException(409, "Username already taken")

        user_id = uuid.uuid4().hex
        db.execute(
            """
            INSERT INTO users (id, username, display_name, role, password_hash, created_at)
            VALUES (?, ?, ?, ?, ?, ?)
            """,
            (
                user_id, body.username, body.display_name, body.role,
                hash_password(body.password),
                datetime.now(timezone.utc).isoformat(),
            ),
        )
        row = db.execute(
            "SELECT id, username, display_name, role, created_at FROM users WHERE id = ?",
            (user_id,),
        ).fetchone()
    return row_to_dict(row)


@router.put("/{user_id}")
def update_user(user_id: str, body: UserUpdate, current: CurrentUser = _admin):
    with get_db() as db:
        row = db.execute("SELECT * FROM users WHERE id = ?", (user_id,)).fetchone()
        if not row:
            raise HTTPException(404, "User not found")

        updates: dict = {}
        if body.display_name is not None:
            updates["display_name"] = body.display_name
        if body.role is not None:
            updates["role"] = body.role
        if body.password is not None:
            updates["password_hash"] = hash_password(body.password)

        owner_before = canonical_admin_id(db)
        if updates:
            set_clause = ", ".join(f"{k} = ?" for k in updates)
            db.execute(
                f"UPDATE users SET {set_clause} WHERE id = ?",
                (*updates.values(), user_id),
            )
        # Demoting the first admin moves the shared card arrangement along
        hand_over_positions(db, owner_before, canonical_admin_id(db))
        # A new password logs that user out everywhere (an admin changing
        # their own password stays logged in on this browser)
        if body.password is not None:
            end_user_sessions(db, user_id, keep=current.session_id if user_id == current.id else None)

        row = db.execute(
            "SELECT id, username, display_name, role, created_at FROM users WHERE id = ?",
            (user_id,),
        ).fetchone()
    return row_to_dict(row)


@router.delete("/{user_id}", status_code=204)
def delete_user(user_id: str, current: CurrentUser = _admin):
    if user_id == current.id:
        raise HTTPException(400, "Cannot delete your own account")

    with get_db() as db:
        row = db.execute("SELECT 1 FROM users WHERE id = ?", (user_id,)).fetchone()
        if not row:
            raise HTTPException(404, "User not found")
        # The shared card arrangement is stored under the first admin: hand it
        # to the next one before this user's rows are deleted with them
        owner_before = canonical_admin_id(db)
        if owner_before == user_id:
            next_owner = db.execute(
                "SELECT id FROM users WHERE role = 'admin' AND id != ? ORDER BY created_at ASC LIMIT 1",
                (user_id,),
            ).fetchone()
            hand_over_positions(db, user_id, next_owner["id"] if next_owner else None)
        # persons, relationships and history reference users(id) without
        # ON DELETE, so hand the user's records to the admin doing the delete.
        db.execute("UPDATE persons SET added_by = ? WHERE added_by = ?", (current.id, user_id))
        db.execute("UPDATE relationships SET added_by = ? WHERE added_by = ?", (current.id, user_id))
        db.execute("UPDATE person_events SET added_by = ? WHERE added_by = ?", (current.id, user_id))
        db.execute("UPDATE modification_history SET user_id = ? WHERE user_id = ?", (current.id, user_id))
        db.execute("DELETE FROM users WHERE id = ?", (user_id,))
