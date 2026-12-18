"""
Serve photo files to logged-in users only.

<img> tags and canvas images can't send an Authorization header, so the app
adds a photo pass to each link: /api/photos/<person>/<file>?t=<photo token>.
A normal access token in the Authorization header works too (scripts, curl).
"""
from __future__ import annotations

import re
from pathlib import Path

from fastapi import APIRouter, HTTPException, Query, Request, status
from fastapi.responses import FileResponse

from config import settings
from database import get_db
from services.auth_service import decode_token
from services.session_service import user_for_session

router = APIRouter(prefix="/photos", tags=["photos"])

# Folder and file names the server itself creates: <person id>/<photo id>.jpg
# and thumb_<photo id>.jpg. Anything else (.., slashes, dots) is refused.
_PERSON_RE = re.compile(r"^[A-Za-z0-9_-]{1,64}$")
_FILE_RE = re.compile(r"^[A-Za-z0-9_-]{1,80}\.(jpg|jpeg|png|webp)$", re.IGNORECASE)


def _user_from_request(request: Request, t: str | None) -> str | None:
    """User id from the photo pass (?t=) or a Bearer access token, or None."""
    payload = decode_token(t, expected_type="photo") if t else None
    if payload is None:
        auth = request.headers.get("Authorization", "")
        if auth.lower().startswith("bearer "):
            payload = decode_token(auth[7:].strip(), expected_type="access")
    if payload is None:
        return None
    # The session must still be live: after logout, a password change or
    # deleting the user, the pass stops working at once.
    with get_db() as db:
        row = user_for_session(db, payload["sub"], payload["sid"])
    return row["id"] if row else None


@router.get("/{person_id}/{filename}")
def get_photo(person_id: str, filename: str, request: Request, t: str | None = Query(default=None)):
    if not _user_from_request(request, t):
        raise HTTPException(status.HTTP_401_UNAUTHORIZED, "Log in to see photos")

    if not _PERSON_RE.match(person_id) or not _FILE_RE.match(filename):
        raise HTTPException(404, "Photo not found")

    root = Path(settings.PHOTO_DIR).resolve()
    path = (root / person_id / filename).resolve()
    if root not in path.parents or not path.is_file():
        raise HTTPException(404, "Photo not found")

    return FileResponse(
        path,
        # Private: browsers may cache it, shared caches (Cloudflare) must not.
        headers={"Cache-Control": "private, max-age=86400"},
    )
