"""Shared helpers: time handling, request validation, JSON field checks."""
from __future__ import annotations

import re
from datetime import datetime, timedelta, timezone
from typing import Any

from flask import request

from .errors import APIError

EMAIL_RE = re.compile(r"^[^@\s]+@[^@\s]+\.[^@\s]{2,}$")


# --------------------------------------------------------------------------
# Time helpers — all datetimes are stored as naive UTC
# --------------------------------------------------------------------------
def utcnow() -> datetime:
    return datetime.now(timezone.utc).replace(tzinfo=None)


def to_iso(dt: datetime | None) -> str | None:
    if dt is None:
        return None
    if dt.tzinfo is None:
        dt = dt.replace(tzinfo=timezone.utc)
    return dt.astimezone(timezone.utc).isoformat().replace("+00:00", "Z")


def parse_iso(value: Any, field: str = "datetime") -> datetime:
    """Parse an ISO-8601 string (with Z or offset) into naive UTC."""
    if not isinstance(value, str) or not value.strip():
        raise APIError(f"'{field}' must be an ISO-8601 date-time string.", 400, "validation_error")
    raw = value.strip()
    try:
        dt = datetime.fromisoformat(raw.replace("Z", "+00:00"))
    except ValueError:
        raise APIError(f"'{field}' is not a valid ISO-8601 date-time.", 400, "validation_error")
    if dt.tzinfo is not None:
        dt = dt.astimezone(timezone.utc).replace(tzinfo=None)
    # Values without an offset are interpreted as UTC.
    return dt


def seconds_between(a: datetime, b: datetime) -> float:
    return (b - a).total_seconds()


def round2(value: float) -> float:
    return round(float(value) + 1e-9, 2)


# --------------------------------------------------------------------------
# Request body helpers
# --------------------------------------------------------------------------
def json_body() -> dict:
    data = request.get_json(silent=True)
    if not isinstance(data, dict):
        raise APIError("Request body must be a JSON object.", 400, "invalid_json")
    return data


def require_str(data: dict, key: str, label: str | None = None, *, min_len: int = 1,
                max_len: int = 200, strip: bool = True) -> str:
    label = label or key
    value = data.get(key)
    if not isinstance(value, str):
        raise APIError(f"'{label}' is required and must be text.", 400, "validation_error",
                       {"field": key})
    if strip:
        value = value.strip()
    if len(value) < min_len:
        raise APIError(f"'{label}' must be at least {min_len} character(s).", 400,
                       "validation_error", {"field": key})
    if len(value) > max_len:
        raise APIError(f"'{label}' must be at most {max_len} characters.", 400,
                       "validation_error", {"field": key})
    return value


def optional_str(data: dict, key: str, label: str | None = None, *, max_len: int = 200,
                 strip: bool = True, default: str = "") -> str:
    label = label or key
    value = data.get(key)
    if value is None:
        return default
    if not isinstance(value, str):
        raise APIError(f"'{label}' must be text.", 400, "validation_error", {"field": key})
    if strip:
        value = value.strip()
    if len(value) > max_len:
        raise APIError(f"'{label}' must be at most {max_len} characters.", 400,
                       "validation_error", {"field": key})
    return value


def int_value(data: dict, key: str, label: str | None = None, *, min_value: int | None = None,
              max_value: int | None = None, default: int | None = None) -> int:
    """Strict integer parsing (rejects booleans, floats and numeric strings)."""
    label = label or key
    value = data.get(key, default)
    if value is None:
        raise APIError(f"'{label}' is required.", 400, "validation_error", {"field": key})
    if isinstance(value, bool) or not isinstance(value, int):
        raise APIError(f"'{label}' must be a whole number.", 400, "validation_error", {"field": key})
    if min_value is not None and value < min_value:
        raise APIError(f"'{label}' must be at least {min_value}.", 400, "validation_error",
                       {"field": key})
    if max_value is not None and value > max_value:
        raise APIError(f"'{label}' must be at most {max_value}.", 400, "validation_error",
                       {"field": key})
    return value


def bool_value(data: dict, key: str, default: bool = False) -> bool:
    value = data.get(key, default)
    if isinstance(value, bool):
        return value
    if value in (0, 1):
        return bool(value)
    raise APIError(f"'{key}' must be true or false.", 400, "validation_error", {"field": key})


def normalize_email(value: Any) -> str:
    if not isinstance(value, str):
        raise APIError("A valid email address is required.", 400, "validation_error", {"field": "email"})
    email = value.strip().lower()
    if len(email) > 254 or not EMAIL_RE.match(email):
        raise APIError("Please enter a valid email address.", 400, "validation_error", {"field": "email"})
    return email


def normalize_code(value: Any) -> str:
    """Normalize an assessment access code: uppercase, strip spaces and dashes."""
    if not isinstance(value, str):
        return ""
    return re.sub(r"[^A-Z0-9]", "", value.upper())


def slugify(text: str, fallback: str = "item") -> str:
    slug = re.sub(r"[^a-zA-Z0-9]+", "-", (text or "").lower()).strip("-")
    return slug[:48] or fallback


def clamp_text(text: str, limit: int) -> tuple[str, bool]:
    """Return (possibly truncated text, was_truncated)."""
    if len(text) <= limit:
        return text, False
    return text[:limit].rstrip(), True
