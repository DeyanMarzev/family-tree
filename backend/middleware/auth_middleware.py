"""FastAPI dependencies for authentication and role checking."""
from __future__ import annotations

from dataclasses import dataclass
from typing import Callable

from fastapi import Depends, HTTPException, status
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer

from database import get_db
from services.auth_service import decode_token
from services.session_service import user_for_session

_bearer = HTTPBearer(auto_error=False)


@dataclass
class CurrentUser:
    id: str
    username: str
    role: str
    session_id: str


def get_current_user(
    credentials: HTTPAuthorizationCredentials | None = Depends(_bearer),
) -> CurrentUser:
    if not credentials:
        raise HTTPException(status.HTTP_401_UNAUTHORIZED, "Not authenticated")

    payload = decode_token(credentials.credentials, expected_type="access")
    if not payload:
        raise HTTPException(status.HTTP_401_UNAUTHORIZED, "Invalid or expired token")

    # Read the role from the DB, not the token, so demoted users lose rights at
    # once; and the session must still be live, so logging out, a password
    # change or deleting the user ends access at once too.
    with get_db() as db:
        row = user_for_session(db, payload["sub"], payload["sid"])
    if not row:
        raise HTTPException(status.HTTP_401_UNAUTHORIZED, "Session ended. Please log in again.")

    return CurrentUser(id=row["id"], username=row["username"], role=row["role"], session_id=payload["sid"])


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
