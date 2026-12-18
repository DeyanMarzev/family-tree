from __future__ import annotations

from typing import Optional

from fastapi import APIRouter, Depends, HTTPException, Request, Response, status
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer
from pydantic import BaseModel

from database import get_db
from middleware.auth_middleware import CurrentUser, get_current_user
from services.auth_service import (
    create_access_token,
    create_photo_token,
    create_refresh_token,
    decode_token,
    verify_login,
)
from services.login_limiter import client_ip, limiter
from services.session_service import (
    create_session,
    end_session,
    extend_session,
    user_for_session,
)

router = APIRouter(prefix="/auth", tags=["auth"])
_bearer = HTTPBearer(auto_error=False)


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


class LogoutRequest(BaseModel):
    refresh_token: Optional[str] = None


def _tokens(user_id: str, username: str, role: str, session_id: str) -> TokenResponse:
    return TokenResponse(
        access_token=create_access_token(user_id, username, role, session_id),
        refresh_token=create_refresh_token(user_id, session_id),
        photo_token=create_photo_token(user_id, session_id),
    )


def _too_many(seconds: int) -> HTTPException:
    minutes = max(1, (seconds + 59) // 60)
    return HTTPException(
        status.HTTP_429_TOO_MANY_REQUESTS,
        f"Too many failed login attempts. Try again in {minutes} minute{'s' if minutes != 1 else ''}.",
        headers={"Retry-After": str(seconds)},
    )


@router.post("/login", response_model=TokenResponse)
def login(body: LoginRequest, request: Request):
    ip = client_ip(request)
    wait = limiter.retry_after(ip, body.username)
    if wait:
        raise _too_many(wait)

    with get_db() as db:
        row = db.execute(
            "SELECT id, username, role, password_hash FROM users WHERE username = ?",
            (body.username,),
        ).fetchone()

    if not verify_login(body.password, row["password_hash"] if row else None):
        limiter.record_failure(ip, body.username)
        raise HTTPException(status.HTTP_401_UNAUTHORIZED, "Invalid credentials")

    limiter.record_success(ip, body.username)
    with get_db() as db:
        session_id = create_session(db, row["id"])
    return _tokens(row["id"], row["username"], row["role"], session_id)


@router.post("/refresh", response_model=TokenResponse)
def refresh(body: RefreshRequest):
    payload = decode_token(body.refresh_token, expected_type="refresh")
    if not payload:
        raise HTTPException(status.HTTP_401_UNAUTHORIZED, "Invalid or expired refresh token")

    with get_db() as db:
        row = user_for_session(db, payload["sub"], payload["sid"])
        if not row:
            raise HTTPException(status.HTTP_401_UNAUTHORIZED, "Session ended. Please log in again.")
        extend_session(db, payload["sid"])

    return _tokens(row["id"], row["username"], row["role"], payload["sid"])


@router.post("/logout", status_code=204)
def logout(
    body: LogoutRequest | None = None,
    credentials: HTTPAuthorizationCredentials | None = Depends(_bearer),
):
    """End this browser's session. Works even if the access token has already
    expired (the refresh token is enough), and never fails: logging out of a
    session that's already gone is fine."""
    session_ids = set()
    if body and body.refresh_token:
        payload = decode_token(body.refresh_token, expected_type="refresh")
        if payload:
            session_ids.add(payload["sid"])
    if credentials:
        payload = decode_token(credentials.credentials, expected_type="access")
        if payload:
            session_ids.add(payload["sid"])
    with get_db() as db:
        for sid in session_ids:
            end_session(db, sid)
    return Response(status_code=204)


@router.get("/photo-token")
def photo_token(user: CurrentUser = Depends(get_current_user)):
    """A fresh photo pass, e.g. for a session that started before passes existed."""
    return {"photo_token": create_photo_token(user.id, user.session_id)}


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
