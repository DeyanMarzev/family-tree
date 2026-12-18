"""Password hashing (bcrypt) and login tokens (JWT via PyJWT).

Every token carries the id of the login session it belongs to ("sid"). The
session must still exist in the database for the token to work, so logging
out (or a password change) ends it straight away, not when it expires.
"""
from __future__ import annotations

import logging
from datetime import datetime, timedelta, timezone
from typing import Optional

import bcrypt
import jwt

from config import settings

log = logging.getLogger(__name__)

PLACEHOLDER_SECRET = "change-me-in-production"
MIN_SECRET_LENGTH = 32
# bcrypt only looks at the first 72 bytes of a password
MAX_PASSWORD_BYTES = 72


# ---- Secret key ---------------------------------------------------------------

def check_secret_key(key: str | None = None) -> None:
    """Refuse to run with no key or the example key; warn about a short one.

    Anyone who knows the key can make their own login tokens, so the server
    must never start with the one that's written in the code."""
    key = settings.SECRET_KEY if key is None else key
    if not key or not key.strip() or key == PLACEHOLDER_SECRET:
        raise RuntimeError(
            "SECRET_KEY is not set (or is still the example value). Generate one with\n"
            "  python3 -c \"import secrets; print(secrets.token_hex(32))\"\n"
            "and put it in backend/.env as SECRET_KEY=..."
        )
    if len(key) < MIN_SECRET_LENGTH:
        log.warning(
            "SECRET_KEY is only %d characters; use at least %d (e.g. secrets.token_hex(32)).",
            len(key), MIN_SECRET_LENGTH,
        )


# ---- Passwords ------------------------------------------------------------------

def hash_password(password: str) -> str:
    data = password.encode("utf-8")
    if len(data) > MAX_PASSWORD_BYTES:
        raise ValueError(f"Password is too long (at most {MAX_PASSWORD_BYTES} bytes)")
    return bcrypt.hashpw(data, bcrypt.gensalt()).decode("ascii")


def verify_password(plain: str, hashed: str) -> bool:
    """Works with hashes made by the old passlib code too (same bcrypt format)."""
    try:
        return bcrypt.checkpw(plain.encode("utf-8"), hashed.encode("ascii"))
    except (ValueError, TypeError):
        return False


# Checked when the username doesn't exist, so a wrong username takes as long
# as a wrong password and can't be told apart by timing.
_DUMMY_HASH = bcrypt.hashpw(b"no such user", bcrypt.gensalt()).decode("ascii")


def verify_login(plain: str, hashed: str | None) -> bool:
    if hashed is None:
        verify_password(plain, _DUMMY_HASH)
        return False
    return verify_password(plain, hashed)


# ---- Tokens ---------------------------------------------------------------------

def _now() -> datetime:
    return datetime.now(timezone.utc)


def _encode(payload: dict) -> str:
    return jwt.encode(payload, settings.SECRET_KEY, algorithm=settings.ALGORITHM)


def create_access_token(user_id: str, username: str, role: str, session_id: str) -> str:
    return _encode({
        "sub": user_id,
        "sid": session_id,
        "username": username,
        "role": role,
        "type": "access",
        "exp": _now() + timedelta(minutes=settings.ACCESS_TOKEN_EXPIRE_MINUTES),
    })


def create_refresh_token(user_id: str, session_id: str) -> str:
    return _encode({
        "sub": user_id,
        "sid": session_id,
        "type": "refresh",
        "exp": _now() + timedelta(days=settings.REFRESH_TOKEN_EXPIRE_DAYS),
    })


def create_photo_token(user_id: str, session_id: str) -> str:
    """A pass that only opens photos (GET /api/photos/...)."""
    return _encode({
        "sub": user_id,
        "sid": session_id,
        "type": "photo",
        "exp": _now() + timedelta(minutes=settings.PHOTO_TOKEN_EXPIRE_MINUTES),
    })


def decode_token(token: str, expected_type: str = "access") -> Optional[dict]:
    """Check signature, expiry and type. Returns the payload or None.

    Tokens from before sessions existed have no "sid" and are refused, so
    everyone logs in once after this update."""
    try:
        payload = jwt.decode(
            token, settings.SECRET_KEY, algorithms=[settings.ALGORITHM],
            options={"require": ["exp", "sub"]},
        )
    except jwt.PyJWTError:
        return None
    if payload.get("type") != expected_type or not payload.get("sid"):
        return None
    return payload
