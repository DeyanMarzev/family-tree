"""FastAPI dependencies for authentication and role checking."""
from __future__ import annotations

from dataclasses import dataclass
from typing import Callable

from fastapi import Depends, HTTPException, status
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer

from database import get_db
from services.auth_service import decode_token

_bearer = HTTPBearer(auto_error=False)


@dataclass
class CurrentUser:
    id: str
    username: str
    role: str


def get_current_user(
    credentials: HTTPAuthorizationCredentials | None = Depends(_bearer),
) -> CurrentUser:
    if not credentials:
        raise HTTPException(status.HTTP_401_UNAUTHORIZED, "Not authenticated")

    payload = decode_token(credentials.credentials, expected_type="access")
    if not payload:
        raise HTTPException(status.HTTP_401_UNAUTHORIZED, "Invalid or expired token")

    # Read the role from the DB, not the token, so demoted or deleted users
    # lose access immediately instead of when the token expires.
    with get_db() as db:
        row = db.execute(
            "SELECT id, username, role FROM users WHERE id = ?", (payload["sub"],)
        ).fetchone()
    if not row:
        raise HTTPException(status.HTTP_401_UNAUTHORIZED, "User no longer exists")

    return CurrentUser(id=row["id"], username=row["username"], role=row["role"])


def require_roles(*roles: str) -> Callable:
    """Return a dependency that enforces the caller has one of the given roles."""
    def dependency(user: CurrentUser = Depends(get_current_user)) -> CurrentUser:
        if user.role not in roles:
            raise HTTPException(status.HTTP_403_FORBIDDEN, "Insufficient permissions")
        return user
    return dependency


# Convenience aliases
require_admin = require_roles("admin")
require_editor_or_admin = require_roles("editor", "admin")
