from __future__ import annotations

from fastapi import APIRouter, Depends, HTTPException, status
from pydantic import BaseModel

from database import get_db
from middleware.auth_middleware import CurrentUser, get_current_user
from services.auth_service import (
    create_access_token,
    create_photo_token,
    create_refresh_token,
    decode_token,
    verify_password,
)

router = APIRouter(prefix="/auth", tags=["auth"])


class LoginRequest(BaseModel):
    username: str
    password: str


class TokenResponse(BaseModel):
    access_token: str
    refresh_token: str
    photo_token: str
    token_type: str = "bearer"


class RefreshRequest(BaseModel):
    refresh_token: str


@router.post("/login", response_model=TokenResponse)
def login(body: LoginRequest):
    with get_db() as db:
        row = db.execute(
            "SELECT id, username, role, password_hash FROM users WHERE username = ?",
            (body.username,),
        ).fetchone()

    if not row or not verify_password(body.password, row["password_hash"]):
        raise HTTPException(status.HTTP_401_UNAUTHORIZED, "Invalid credentials")

    return TokenResponse(
        access_token=create_access_token(row["id"], row["username"], row["role"]),
        refresh_token=create_refresh_token(row["id"]),
        photo_token=create_photo_token(row["id"]),
    )


@router.post("/refresh", response_model=TokenResponse)
def refresh(body: RefreshRequest):
    payload = decode_token(body.refresh_token, expected_type="refresh")
    if not payload:
        raise HTTPException(status.HTTP_401_UNAUTHORIZED, "Invalid or expired refresh token")

    with get_db() as db:
        row = db.execute(
            "SELECT id, username, role FROM users WHERE id = ?",
            (payload["sub"],),
        ).fetchone()

    if not row:
        raise HTTPException(status.HTTP_401_UNAUTHORIZED, "User not found")

    return TokenResponse(
        access_token=create_access_token(row["id"], row["username"], row["role"]),
        refresh_token=create_refresh_token(row["id"]),
        photo_token=create_photo_token(row["id"]),
    )


@router.get("/photo-token")
def photo_token(user: CurrentUser = Depends(get_current_user)):
    """A fresh photo pass, e.g. for a session that started before passes existed."""
    return {"photo_token": create_photo_token(user.id)}


@router.get("/me")
def me(user: CurrentUser = Depends(get_current_user)):
    with get_db() as db:
        row = db.execute(
            "SELECT id, username, display_name, role, created_at FROM users WHERE id = ?",
            (user.id,),
        ).fetchone()
    if not row:
        raise HTTPException(404, "User not found")
    return dict(row)
