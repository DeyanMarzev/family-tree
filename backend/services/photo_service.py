"""Photo upload, thumbnail generation, and cleanup."""
from __future__ import annotations

import shutil
import uuid
from io import BytesIO
from pathlib import Path

from fastapi import HTTPException, UploadFile
from PIL import Image, UnidentifiedImageError

from config import settings

# Accepted MIME types checked against file magic bytes
_MAGIC = {
    b"\xff\xd8\xff": "image/jpeg",
    b"\x89PNG":       "image/png",
}
ALLOWED_TYPES = {"image/jpeg", "image/png", "image/webp"}


def _detect_mime(header: bytes) -> str | None:
    for magic, mime in _MAGIC.items():
        if header.startswith(magic):
            return mime
    # WebP has RIFF at 0 and WEBP at 8
    if header[:4] == b"RIFF" and header[8:12] == b"WEBP":
        return "image/webp"
    return None


async def save_photo(person_id: str, file: UploadFile) -> dict:
    """
    Validate, save, and thumbnail a photo for a person.
    Returns {"id": str, "photo_url": str, "thumb_url": str}.
    """
    contents = await file.read()

    if len(contents) > settings.MAX_PHOTO_BYTES:
        raise HTTPException(413, f"Photo exceeds {settings.MAX_PHOTO_BYTES // (1024*1024)} MB limit.")

    mime = _detect_mime(contents[:512])
    if mime not in ALLOWED_TYPES:
        raise HTTPException(400, "Unsupported image format. Use JPEG, PNG, or WebP.")

    photo_id = uuid.uuid4().hex
    person_dir = Path(settings.PHOTO_DIR) / person_id
    person_dir.mkdir(parents=True, exist_ok=True)

    # Always save as JPEG for normalisation
    filename = f"{photo_id}.jpg"
    thumb_filename = f"thumb_{photo_id}.jpg"
    dest = person_dir / filename
    thumb_dest = person_dir / thumb_filename

    try:
        img = Image.open(BytesIO(contents))
        img = img.convert("RGB")
    except (UnidentifiedImageError, OSError, ValueError) as exc:
        raise HTTPException(400, "The image file is corrupt or unreadable.") from exc
    img.save(dest, "JPEG", quality=88)

    # Thumbnail
    thumb = img.copy()
    thumb.thumbnail(settings.THUMBNAIL_SIZE, Image.LANCZOS)
    thumb.save(thumb_dest, "JPEG", quality=85)

    base = f"/api/photos/{person_id}"
    return {
        "id": photo_id,
        "photo_url": f"{base}/{filename}",
        "thumb_url": f"{base}/{thumb_filename}",
    }


def delete_person_photo_files(person_id: str, photo_id: str) -> None:
    person_dir = Path(settings.PHOTO_DIR) / person_id
    for stem in (photo_id, f"thumb_{photo_id}"):
        f = person_dir / f"{stem}.jpg"
        f.unlink(missing_ok=True)


def delete_all_person_photos(person_id: str) -> None:
    person_dir = Path(settings.PHOTO_DIR) / person_id
    if person_dir.exists():
        shutil.rmtree(person_dir)
