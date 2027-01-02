"""Authentication and profile routes."""
from __future__ import annotations

import hmac

from flask import Blueprint, current_app, g, jsonify

from ..errors import APIError
from ..extensions import db
from ..models import User
from ..security import (
    auth_required,
    clear_session_cookie,
    create_session,
    hash_password,
    revoke_other_sessions,
    revoke_session,
    set_session_cookie,
    validate_password_strength,
    verify_password,
)
from ..utils import json_body, normalize_email, optional_str, require_str

auth_bp = Blueprint("auth", __name__, url_prefix="/api/auth")


def _auth_payload(user, csrf_token: str, status: int = 200):
    response = jsonify({"user": user.to_dict(), "csrf_token": csrf_token})
    response.status_code = status
    return response


@auth_bp.post("/register")
def register():
    data = json_body()
    name = require_str(data, "name", "Full name", min_len=2, max_len=80)
    email = normalize_email(data.get("email"))
    password = validate_password_strength(data.get("password"))
    role = data.get("role")
    if role not in ("student", "staff"):
        raise APIError("Please choose a valid account type (student or staff).", 400,
                       "validation_error", {"field": "role"})

    if role == "staff":
        expected = current_app.config.get("STAFF_SIGNUP_CODE") or ""
        if not expected:
            raise APIError(
                "Staff self-registration is disabled. Ask an administrator to configure "
                "STAFF_SIGNUP_CODE on the server.", 403, "staff_registration_disabled")
        provided = data.get("staff_code")
        if not isinstance(provided, str) or not hmac.compare_digest(provided.strip(), expected):
            raise APIError("The staff access code is incorrect.", 403, "invalid_staff_code",
                           {"field": "staff_code"})

    if User.query.filter_by(email=email).first() is not None:
        raise APIError("An account with this email already exists. Try signing in instead.",
                       409, "email_taken", {"field": "email"})

    user = User(name=name, email=email, password_hash=hash_password(password), role=role)
    db.session.add(user)
    db.session.commit()

    token, csrf = create_session(user)
    response = _auth_payload(user, csrf, status=201)
    set_session_cookie(response, token)
    return response


@auth_bp.post("/login")
def login():
    data = json_body()
    email = normalize_email(data.get("email"))
    password = data.get("password")
    if not isinstance(password, str) or not password:
        raise APIError("Password is required.", 400, "validation_error", {"field": "password"})

    user = User.query.filter_by(email=email).first()
    if user is None or not verify_password(user.password_hash, password):
        raise APIError("Incorrect email or password.", 401, "invalid_credentials")
    if not user.is_active:
        raise APIError("This account has been deactivated. Contact your administrator.", 403,
                       "account_disabled")

    token, csrf = create_session(user)
    response = _auth_payload(user, csrf)
    set_session_cookie(response, token)
    return response


@auth_bp.post("/logout")
def logout():
    row = getattr(g, "session_row", None)
    revoke_session(row)
    response = jsonify({"ok": True})
    clear_session_cookie(response)
    return response


@auth_bp.get("/me")
@auth_required
def me():
    return jsonify({"user": g.user.to_dict(), "csrf_token": g.csrf_token})


@auth_bp.put("/profile")
@auth_required
def update_profile():
    data = json_body()
    name = require_str(data, "name", "Full name", min_len=2, max_len=80)
    g.user.name = name
    db.session.commit()
    return jsonify({"user": g.user.to_dict()})


@auth_bp.post("/change-password")
@auth_required
def change_password():
    data = json_body()
    current = data.get("current_password")
    if not isinstance(current, str) or not current:
        raise APIError("Your current password is required.", 400, "validation_error",
                       {"field": "current_password"})
    if not verify_password(g.user.password_hash, current):
        raise APIError("Your current password is incorrect.", 400, "invalid_current_password",
                       {"field": "current_password"})
    new_password = validate_password_strength(data.get("new_password"))
    if new_password == current:
        raise APIError("The new password must be different from your current password.", 400,
                       "validation_error", {"field": "new_password"})
    g.user.password_hash = hash_password(new_password)
    db.session.commit()
    revoke_other_sessions(g.user.id, keep_session_id=g.session_row.id)
    return jsonify({"ok": True, "message": "Password updated. Other sessions were signed out."})
