"""Family Tree API — FastAPI application entry point."""
from __future__ import annotations

from pathlib import Path

from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware
from fastapi.staticfiles import StaticFiles

from config import settings
from database import run_migrations
from routers import auth, users, persons, relationships, layouts, search, export_import, changes

app = FastAPI(
    title="Family Tree API",
    version="1.0.0",
    docs_url="/api/docs",
    redoc_url="/api/redoc",
    openapi_url="/api/openapi.json",
)

# CORS — allow the frontend origin(s) defined in config
app.add_middleware(
    CORSMiddleware,
    allow_origins=settings.CORS_ORIGINS,
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

# Mount all routers under /api
PREFIX = "/api"
app.include_router(auth.router,          prefix=PREFIX)
app.include_router(users.router,         prefix=PREFIX)
app.include_router(persons.router,       prefix=PREFIX)
app.include_router(relationships.router, prefix=PREFIX)
app.include_router(layouts.router,       prefix=PREFIX)
app.include_router(search.router,        prefix=PREFIX)
app.include_router(export_import.router, prefix=PREFIX)
app.include_router(changes.router,       prefix=PREFIX)

# Serve uploaded photos as static files
photo_dir = Path(settings.PHOTO_DIR)
photo_dir.mkdir(parents=True, exist_ok=True)
app.mount("/api/photos", StaticFiles(directory=str(photo_dir)), name="photos")


@app.on_event("startup")
def startup():
    run_migrations()
    _verify_photo_dir()


def _verify_photo_dir() -> None:
    photo_dir = Path(settings.PHOTO_DIR)
    photo_dir.mkdir(parents=True, exist_ok=True)
    test_file = photo_dir / ".writable"
    try:
        test_file.touch()
        test_file.unlink()
    except OSError as exc:
        raise RuntimeError(
            f"Photo directory {photo_dir} is not writable: {exc}"
        ) from exc


@app.get("/api/health")
def health():
    return {"status": "ok"}
