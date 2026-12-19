"""Family-tree dates: full, partial and approximate.

Allowed forms (the same as GEDCOM uses, so an export to other family-tree
programs later is straightforward):

    1952            year only
    1952-03         year and month
    1952-03-14      full date
    ABT 1952        about (any of the above after the prefix)
    BEF 1952-03     before
    AFT 1952-03-14  after
"""
from __future__ import annotations

import re
from datetime import date

from fastapi import HTTPException

QUALIFIERS = ("ABT", "BEF", "AFT")
_DATE_RE = re.compile(r"^(?:(ABT|BEF|AFT) )?(\d{4})(?:-(\d{2})(?:-(\d{2}))?)?$")

DATE_HELP = "Use 1952, 1952-03 or 1952-03-14, optionally starting with ABT, BEF or AFT"


def normalize_date(value):
    """Return the stored form of a date (tidied), None for empty, or raise
    ValueError with a readable reason."""
    if value is None:
        return None
    if not isinstance(value, str):
        raise ValueError("not text")
    text = " ".join(value.strip().split())
    if not text:
        return None
    text = text[:3].upper() + text[3:] if text[:3].upper() in QUALIFIERS else text
    m = _DATE_RE.match(text)
    if not m:
        raise ValueError(f"'{value}' is not a date. {DATE_HELP}")
    _, year, month, day = m.groups()
    y = int(year)
    if y < 1:
        raise ValueError(f"'{value}': the year must be 0001 or later")
    if month and not 1 <= int(month) <= 12:
        raise ValueError(f"'{value}': there is no month {month}")
    if day:
        try:
            date(y, int(month), int(day))
        except ValueError:
            raise ValueError(f"'{value}': there is no day {day} in that month") from None
    return text


def check_date(value, label: str):
    """normalize_date for request handlers: 422 with the field's name."""
    try:
        return normalize_date(value)
    except ValueError as exc:
        raise HTTPException(422, f"{label}: {exc}") from None


def sort_key(value) -> tuple:
    """Order dates chronologically; missing dates sort last, BEF just before
    and AFT just after the same date."""
    try:
        text = normalize_date(value)
    except ValueError:
        text = None
    if not text:
        return (1, 0, 0, 0, 0)
    m = _DATE_RE.match(text)
    qual, year, month, day = m.groups()
    q = {"BEF": -1, "AFT": 1}.get(qual, 0)
    return (0, int(year), int(month or 0), int(day or 0), q)
