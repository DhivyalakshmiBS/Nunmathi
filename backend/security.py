"""Authentication primitives: password hashing, server-side sessions, CSRF, RBAC, rate limiting."""
from __future__ import annotations

import hashlib
import hmac
import secrets
import time
from collections import defaultdict, deque
from datetime import timedelta
from functools import wraps

from flask import current_app, g, request
from werkzeug.security import check_password_hash, generate_password_hash

from .errors import APIError
from .extensions import db
from .models import UserSession
from .utils import utcnow

SESSION_COOKIE_NAME = "nunmathi_session"


# --------------------------------------------------------------------------
# Passwords
# --------------------------------------------------------------------------
def hash_password(password: str) -> str:
    return generate_password_hash(password, method="scrypt")


def verify_password(password_hash: str, password: str) -> bool:
    try:
        return check_password_hash(password_hash, password)
    except (ValueError, TypeError):
        return False


def validate_password_strength(password) -> str:
    if not isinstance(password, str):
        raise APIError("Password is required.", 400, "validation_error", {"field": "password"})
    if len(password) < 8:
        raise APIError("Password must be at least 8 characters long.", 400, "validation_error",
                       {"field": "password"})
    if len(password) > 128:
        raise APIError("Password must be at most 128 characters long.", 400, "validation_error",
                       {"field": "password"})
    if not any(ch.isalpha() for ch in password) or not any(ch.isdigit() for ch in password):
        raise APIError("Password must contain at least one letter and one number.", 400,
                       "validation_error", {"field": "password"})
    return password


# --------------------------------------------------------------------------
# Sessions
# --------------------------------------------------------------------------
def _hash_token(token: str) -> str:
    return hashlib.sha256(token.encode("utf-8")).hexdigest()


def create_session(user) -> tuple[str, str]:
    """Create a server-side session row. Returns (raw_token, csrf_token)."""
    cfg = current_app.config
    ttl = timedelta(days=cfg["SESSION_TTL_DAYS"])
    now = utcnow()
    token = secrets.token_urlsafe(32)
    csrf = secrets.token_urlsafe(24)
    row = UserSession(
        user_id=user.id,
        token_hash=_hash_token(token),
        csrf_token=csrf,
        ip_address=(request.remote_addr or "")[:64],
        user_agent=(request.headers.get("User-Agent") or "")[:255],
        created_at=now,
        last_seen_at=now,
        expires_at=now + ttl,
    )
    db.session.add(row)
    # Housekeeping: drop long-expired sessions belonging to this user.
    UserSession.query.filter(
        UserSession.user_id == user.id,
        UserSession.expires_at < now - timedelta(days=1),
    ).delete(synchronize_session=False)
    db.session.commit()
    return token, csrf


def set_session_cookie(response, token: str):
    ttl = int(current_app.config["SESSION_TTL_DAYS"] * 24 * 3600)
    response.set_cookie(
        SESSION_COOKIE_NAME,
        token,
        max_age=ttl,
        httponly=True,
        samesite="Lax",
        secure=bool(current_app.config["SESSION_COOKIE_SECURE"]),
        path="/",
    )
    return response


def clear_session_cookie(response):
    response.delete_cookie(SESSION_COOKIE_NAME, path="/")
    return response


def load_auth_state():
    """before_request hook: resolve the session cookie into g.user / g.session_row."""
    g.user = None
    g.session_row = None
    g.csrf_token = None
    token = request.cookies.get(SESSION_COOKIE_NAME)
    if not token:
        return
    row = UserSession.query.filter_by(token_hash=_hash_token(token)).first()
    now = utcnow()
    if row is None or row.revoked_at is not None or row.expires_at <= now:
        return
    from .models import User  # local import avoids a circular import at module load

    user = db.session.get(User, row.user_id)
    if user is None or not user.is_active:
        return
    ttl = timedelta(days=current_app.config["SESSION_TTL_DAYS"])
    changed = False
    if row.expires_at - now < ttl / 2:
        row.expires_at = now + ttl  # sliding expiry
        changed = True
    if (now - row.last_seen_at).total_seconds() > 300:
        row.last_seen_at = now
        changed = True
    if changed:
        db.session.commit()
    g.user = user
    g.session_row = row
    g.csrf_token = row.csrf_token


def enforce_csrf():
    """before_request hook: all authenticated state-changing API calls need X-CSRF-Token."""
    if request.method in ("GET", "HEAD", "OPTIONS"):
        return
    if not request.path.startswith("/api/"):
        return
    if g.get("session_row") is None:
        return  # unauthenticated endpoints (login/register) do not need CSRF
    header = request.headers.get("X-CSRF-Token", "")
    if not header or not hmac.compare_digest(header, g.session_row.csrf_token):
        raise APIError("Your session token is missing or invalid. Refresh the page and try again.",
                       403, "csrf_failed")


def revoke_session(row) -> None:
    if row is not None and row.revoked_at is None:
        row.revoked_at = utcnow()
        db.session.commit()


def revoke_other_sessions(user_id: int, keep_session_id: int | None) -> None:
    now = utcnow()
    query = UserSession.query.filter(UserSession.user_id == user_id, UserSession.revoked_at.is_(None))
    if keep_session_id is not None:
        query = query.filter(UserSession.id != keep_session_id)
    query.update({UserSession.revoked_at: now}, synchronize_session=False)
    db.session.commit()


# --------------------------------------------------------------------------
# Route decorators
# --------------------------------------------------------------------------
def auth_required(fn):
    @wraps(fn)
    def wrapper(*args, **kwargs):
        if getattr(g, "user", None) is None:
            raise APIError("Please sign in to continue.", 401, "unauthenticated")
        return fn(*args, **kwargs)

    return wrapper


def role_required(*roles: str):
    def decorator(fn):
        @wraps(fn)
        def wrapper(*args, **kwargs):
            if getattr(g, "user", None) is None:
                raise APIError("Please sign in to continue.", 401, "unauthenticated")
            if g.user.role not in roles:
                raise APIError("You do not have permission to access this resource.", 403, "forbidden")
            return fn(*args, **kwargs)

        return wrapper

    return decorator


student_required = role_required("student")
staff_required = role_required("staff")


# --------------------------------------------------------------------------
# Simple in-process sliding-window rate limiter (per user + bucket)
# --------------------------------------------------------------------------
_windows: dict[tuple, deque] = defaultdict(deque)


def check_rate_limit(bucket: str, limit: int, window_seconds: int = 600) -> None:
    if limit <= 0:
        return
    identity = getattr(g, "user", None)
    key = (bucket, identity.id if identity else (request.remote_addr or "anon"))
    now = time.monotonic()
    q = _windows[key]
    while q and now - q[0] > window_seconds:
        q.popleft()
    if len(q) >= limit:
        retry = max(1, int(window_seconds - (now - q[0])) + 1)
        raise APIError(
            f"Too many AI requests. Please wait about {retry} seconds and try again.",
            429, "rate_limited", headers={"Retry-After": str(retry)},
        )
    q.append(now)
    # opportunistic pruning of stale keys
    if len(_windows) > 2000:
        for k in [k for k, v in list(_windows.items()) if not v]:
            _windows.pop(k, None)


def reset_rate_limits() -> None:
    """Used by tests."""
    _windows.clear()
