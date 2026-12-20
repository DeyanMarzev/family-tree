from __future__ import annotations

from typing import Dict, List, Optional

from fastapi import APIRouter, Depends
from pydantic import BaseModel

from database import get_db, rows_to_list
from middleware.auth_middleware import CurrentUser, get_current_user

router = APIRouter(prefix="/layouts", tags=["layouts"])


class PositionEntry(BaseModel):
    x: float = 0
    y: float = 0
    dy: float = 0   # vertical offset from the birth-year line
    # How far the card was dragged from its place in the automatic Rows
    # layout. Left out (older clients): the stored value is kept.
    rx: Optional[float] = None
    ry: Optional[float] = None


def position_out(row) -> dict:
    """A stored position as sent to the website; the Rows offset only when set."""
    out = {"x": row["position_x"], "y": row["position_y"], "dy": row["offset_y"]}
    if row["row_dx"] or row["row_dy"]:
        out["rx"] = row["row_dx"]
        out["ry"] = row["row_dy"]
    return out


class LayoutBatch(BaseModel):
    positions: Dict[str, PositionEntry] = {}       # personId → {x, y}
    collapsed: Dict[str, List[str]] = {}            # userId → [personId]
    manuallyPositioned: Dict[str, List[str]] = {}  # userId → [personId]
    collapsedCouples: Dict[str, List[str]] = {}    # userId → [coupleKey]


def write_positions(db, canonical_id: str, positions: Dict[str, PositionEntry]) -> None:
    """Upsert X/Y/dy into the canonical admin's rows. Only the position columns
    are touched, so the canonical admin's own collapsed / manually_positioned
    flags are preserved. Persons that no longer exist are skipped."""
    existing = {r["id"] for r in db.execute("SELECT id FROM persons").fetchall()}
    for pid, pos in positions.items():
        if pid not in existing:
            continue
        db.execute(
            """
            INSERT INTO user_layouts
                (user_id, person_id, position_x, position_y, offset_y, has_position)
            VALUES (?,?,?,?,?,1)
            ON CONFLICT (user_id, person_id) DO UPDATE SET
                position_x = excluded.position_x,
                position_y = excluded.position_y,
                offset_y = excluded.offset_y,
                has_position = 1
            """,
            (canonical_id, pid, pos.x, pos.y, pos.dy),
        )
        if pos.rx is not None or pos.ry is not None:
            db.execute(
                "UPDATE user_layouts SET row_dx = COALESCE(?, row_dx), row_dy = COALESCE(?, row_dy)"
                " WHERE user_id = ? AND person_id = ?",
                (pos.rx, pos.ry, canonical_id, pid),
            )


def canonical_admin_id(db) -> str:
    """Return the ID of the first admin user (stable canonical position owner)."""
    row = db.execute(
        "SELECT id FROM users WHERE role = 'admin' ORDER BY created_at ASC LIMIT 1"
    ).fetchone()
    return row["id"] if row else None


def hand_over_positions(db, from_id: str | None, to_id: str | None) -> None:
    """The shared arrangement is stored under the first admin. When that
    changes (the first admin is deleted or stops being an admin), copy the
    positions to the new first admin, or everyone's arrangement would vanish."""
    if not from_id or not to_id or from_id == to_id:
        return
    db.execute(
        """
        INSERT INTO user_layouts
            (user_id, person_id, position_x, position_y, offset_y, row_dx, row_dy, has_position)
        SELECT ?, person_id, position_x, position_y, offset_y, row_dx, row_dy, 1
        FROM user_layouts WHERE user_id = ? AND has_position = 1
        ON CONFLICT(user_id, person_id) DO UPDATE SET
            position_x = excluded.position_x,
            position_y = excluded.position_y,
            offset_y = excluded.offset_y,
            row_dx = excluded.row_dx,
            row_dy = excluded.row_dy,
            has_position = 1
        """,
        (to_id, from_id),
    )


@router.get("")
def get_layout(user: CurrentUser = Depends(get_current_user)):
    with get_db() as db:
        # Positions are global — read from the canonical admin's rows so every
        # user sees the same arrangement.
        position_source = canonical_admin_id(db) or user.id

        position_rows = db.execute(
            "SELECT person_id, position_x, position_y, offset_y, row_dx, row_dy FROM user_layouts"
            " WHERE user_id = ? AND has_position = 1",
            (position_source,),
        ).fetchall()

        # Collapse / manual state is per-user
        user_rows = db.execute(
            "SELECT person_id, collapsed, manually_positioned FROM user_layouts WHERE user_id = ?",
            (user.id,),
        ).fetchall()
        couples = db.execute(
            "SELECT couple_key FROM user_collapsed_couples WHERE user_id = ?", (user.id,)
        ).fetchall()

    # Positions keyed by personId only — no userId prefix, so all users get
    # identical coordinates and the frontend stores them without any per-user namespace.
    positions = {row["person_id"]: position_out(row) for row in position_rows}
    collapsed = [row["person_id"] for row in user_rows if row["collapsed"]]
    manually  = [row["person_id"] for row in user_rows if row["manually_positioned"]]

    return {
        "positions": positions,
        "collapsed": {user.id: collapsed},
        "manuallyPositioned": {user.id: manually},
        "collapsedCouples": {user.id: [r["couple_key"] for r in couples]},
    }


@router.put("")
def save_layout(body: LayoutBatch, user: CurrentUser = Depends(get_current_user)):
    with get_db() as db:
        # Positions are always stored under the canonical admin so every user
        # reads the same arrangement regardless of who moved what.
        canonical_id = canonical_admin_id(db) or user.id

        # Only admins and editors may write X/Y positions to the canonical layout.
        # Viewers saving per-user state (collapsed, etc.) must not overwrite positions.
        can_move = user.role in ("admin", "editor")

        collapsed_set: set[str] = set()
        for uid, ids in body.collapsed.items():
            if uid == user.id:
                collapsed_set.update(ids)

        manual_set: set[str] = set()
        for uid, ids in body.manuallyPositioned.items():
            if uid == user.id:
                manual_set.update(ids)

        # Ignore persons that no longer exist (e.g. deleted by another user while
        # this client still had them in memory) — they would fail the FK check
        # and roll back the whole save.
        existing = {r["id"] for r in db.execute("SELECT id FROM persons").fetchall()}
        collapsed_set &= existing
        manual_set &= existing

        # Write positions to canonical admin's record (admin/editor only).
        if can_move:
            write_positions(db, canonical_id, body.positions)

        # Write per-user collapse / manual state
        if user.id == canonical_id:
            # Canonical rows also carry positions — reset only the flags.
            db.execute(
                "UPDATE user_layouts SET collapsed = 0, manually_positioned = 0 WHERE user_id = ?",
                (user.id,),
            )
            for pid in collapsed_set | manual_set:
                db.execute(
                    """
                    INSERT INTO user_layouts
                        (user_id, person_id, collapsed, manually_positioned, has_position)
                    VALUES (?,?,?,?,0)
                    ON CONFLICT (user_id, person_id) DO UPDATE SET
                        collapsed = excluded.collapsed,
                        manually_positioned = excluded.manually_positioned
                    """,
                    (user.id, pid,
                     1 if pid in collapsed_set else 0,
                     1 if pid in manual_set else 0),
                )
        else:
            db.execute("DELETE FROM user_layouts WHERE user_id = ?", (user.id,))
            for pid in collapsed_set | manual_set:
                db.execute(
                    """
                    INSERT INTO user_layouts
                        (user_id, person_id, position_x, position_y, collapsed,
                         manually_positioned, has_position)
                    VALUES (?,?,0,0,?,?,0)
                    """,
                    (user.id, pid,
                     1 if pid in collapsed_set else 0,
                     1 if pid in manual_set else 0),
                )

        # Collapsed couples (per-user)
        db.execute("DELETE FROM user_collapsed_couples WHERE user_id = ?", (user.id,))
        for uid, keys in body.collapsedCouples.items():
            if uid != user.id:
                continue
            for couple_key in keys:
                db.execute(
                    "INSERT OR IGNORE INTO user_collapsed_couples (user_id, couple_key) VALUES (?,?)",
                    (user.id, couple_key),
                )

    return {"ok": True}
