"""Phase 1 tests: registration, login, sessions, CSRF, password handling."""
from __future__ import annotations

from datetime import timedelta

from backend.extensions import db
from backend.models import User, UserSession
from backend.utils import utcnow
from tests.conftest import STAFF_CODE


def test_register_student_and_staff(client):
    r = client.post("/api/auth/register", json={
        "name": "Asha Student", "email": "Asha@Example.com", "password": "Password123", "role": "student"})
    assert r.status_code == 201
    body = r.get_json()
    assert body["user"]["role"] == "student"
    assert body["user"]["email"] == "asha@example.com"
    assert body["user"]["public_id"].startswith("STU-")
    assert body["csrf_token"]
    assert "password" not in str(body).lower() or "password_hash" not in body["user"]
    set_cookie = r.headers.get("Set-Cookie", "")
    assert "nunmathi_session=" in set_cookie
    assert "HttpOnly" in set_cookie
    assert "SameSite=Lax" in set_cookie

    # registering another account uses a separate (signed-out) browser session
    r2 = client.application.test_client().post("/api/auth/register", json={
        "name": "Ravi Staff", "email": "ravi@example.com", "password": "Password123", "role": "staff",
        "staff_code": STAFF_CODE})
    assert r2.status_code == 201
    assert r2.get_json()["user"]["role"] == "staff"
    assert r2.get_json()["user"]["public_id"].startswith("STF-")


def test_password_is_hashed_not_stored_plain(app, client):
    client.post("/api/auth/register", json={
        "name": "Hash Test", "email": "hash@example.com", "password": "Password123", "role": "student"})
    with app.app_context():
        user = User.query.filter_by(email="hash@example.com").one()
        assert user.password_hash != "Password123"
        assert "Password123" not in user.password_hash
        assert len(user.password_hash) > 40


def test_register_validation(client):
    base = {"name": "Valid Name", "email": "valid@example.com", "password": "Password123", "role": "student"}
    cases = [
        ({**base, "name": "A"}, 400),
        ({**base, "email": "not-an-email"}, 400),
        ({**base, "password": "short1"}, 400),
        ({**base, "password": "alllettersonly"}, 400),
        ({**base, "password": "12345678"}, 400),
        ({**base, "role": "admin"}, 400),
        ({k: v for k, v in base.items() if k != "role"}, 400),
    ]
    for payload, status in cases:
        r = client.post("/api/auth/register", json=payload)
        assert r.status_code == status, payload
        assert r.get_json()["error"]["code"] in ("validation_error",)


def test_duplicate_email_rejected(client):
    payload = {"name": "First User", "email": "dup@example.com", "password": "Password123", "role": "student"}
    assert client.post("/api/auth/register", json=payload).status_code == 201
    client.post("/api/auth/logout", headers={"X-CSRF-Token": client.get("/api/auth/me").get_json()["csrf_token"]})
    r = client.post("/api/auth/register", json=payload)
    assert r.status_code == 409
    assert r.get_json()["error"]["code"] == "email_taken"


def test_staff_registration_requires_correct_code(client):
    payload = {"name": "Bad Staff", "email": "badstaff@example.com", "password": "Password123", "role": "staff"}
    r = client.post("/api/auth/register", json=payload)
    assert r.status_code == 403 and r.get_json()["error"]["code"] == "invalid_staff_code"
    r = client.post("/api/auth/register", json={**payload, "staff_code": "WRONG"})
    assert r.status_code == 403 and r.get_json()["error"]["code"] == "invalid_staff_code"


def test_staff_registration_disabled_without_server_code(app, fake_ai):
    from backend import create_app

    other = create_app({
        "TESTING": True,
        "SQLALCHEMY_DATABASE_URI": app.config["SQLALCHEMY_DATABASE_URI"].replace("nunmathi-test", "nunmathi-nostaff"),
        "STAFF_SIGNUP_CODE": "",
    }, ai_client=fake_ai)
    r = other.test_client().post("/api/auth/register", json={
        "name": "No Staff", "email": "nostaff@example.com", "password": "Password123", "role": "staff",
        "staff_code": "anything"})
    assert r.status_code == 403
    assert r.get_json()["error"]["code"] == "staff_registration_disabled"


def test_login_logout_and_session_revocation(app, actor_factory):
    actor = actor_factory("student", email="login@example.com", password="Password123")
    client = actor.client
    # logout
    r = client.post("/api/auth/logout", headers=actor.h())
    assert r.status_code == 200
    assert client.get("/api/auth/me").status_code == 401
    # old cookie token is revoked in the database
    with app.app_context():
        assert UserSession.query.filter(UserSession.revoked_at.isnot(None)).count() == 1
    # login again with wrong and right credentials
    assert client.post("/api/auth/login", json={"email": "login@example.com", "password": "Wrong123"}).status_code == 401
    r = client.post("/api/auth/login", json={"email": "LOGIN@example.com", "password": "Password123"})
    assert r.status_code == 200
    assert r.get_json()["user"]["email"] == "login@example.com"
    assert client.get("/api/auth/me").status_code == 200


def test_api_requires_authentication(client):
    assert client.get("/api/auth/me").status_code == 401
    assert client.get("/api/dashboard").status_code == 401
    assert client.get("/api/question-sets").status_code == 401
    body = client.get("/api/dashboard").get_json()
    assert body["error"]["code"] == "unauthenticated"


def test_csrf_token_required_for_state_changes(student):
    # missing token
    r = student.client.post("/api/auth/profile", json={"name": "Hacked"})
    assert r.status_code == 403 and r.get_json()["error"]["code"] == "csrf_failed"
    # wrong token
    r = student.client.post("/api/auth/profile", json={"name": "Hacked"},
                            headers={"X-CSRF-Token": "wrong"})
    assert r.status_code == 403
    # correct token succeeds
    r = student.put("/api/auth/profile", json={"name": "Updated Name"})
    assert r.status_code == 200 and r.get_json()["user"]["name"] == "Updated Name"


def test_session_expiry_enforced(app, student):
    with app.app_context():
        row = UserSession.query.order_by(UserSession.id.desc()).first()
        row.expires_at = utcnow() - timedelta(seconds=5)
        db.session.commit()
    assert student.get("/api/auth/me").status_code == 401


def test_deactivated_user_session_rejected(app, student):
    with app.app_context():
        user = db.session.get(User, student.user["id"])
        user.is_active = False
        db.session.commit()
    assert student.get("/api/auth/me").status_code == 401


def test_change_password_revokes_other_sessions(app, actor_factory):
    actor = actor_factory("student", email="pw@example.com", password="Password123")
    other_client = app.test_client()
    r = other_client.post("/api/auth/login", json={"email": "pw@example.com", "password": "Password123"})
    assert r.status_code == 200

    # wrong current password
    r = actor.post("/api/auth/change-password", json={
        "current_password": "WrongPass1", "new_password": "NewPassword456"})
    assert r.status_code == 400 and r.get_json()["error"]["code"] == "invalid_current_password"

    # weak new password
    r = actor.post("/api/auth/change-password", json={
        "current_password": "Password123", "new_password": "weak"})
    assert r.status_code == 400

    r = actor.post("/api/auth/change-password", json={
        "current_password": "Password123", "new_password": "NewPassword456"})
    assert r.status_code == 200
    # current session survives, other session is revoked
    assert actor.get("/api/auth/me").status_code == 200
    assert other_client.get("/api/auth/me").status_code == 401
    # old password fails, new password works
    fresh = app.test_client()
    assert fresh.post("/api/auth/login", json={"email": "pw@example.com", "password": "Password123"}).status_code == 401
    assert fresh.post("/api/auth/login", json={"email": "pw@example.com", "password": "NewPassword456"}).status_code == 200


def test_invalid_json_and_unknown_api_route(client):
    r = client.post("/api/auth/login", data="not json", content_type="application/json")
    assert r.status_code == 400
    r = client.get("/api/does-not-exist")
    assert r.status_code == 404
    assert r.get_json()["error"]["code"] == "not_found"


def test_security_headers_and_spa(client):
    r = client.get("/")
    assert r.status_code == 200
    assert "text/html" in r.content_type
    assert r.headers.get("X-Content-Type-Options") == "nosniff"
    assert r.headers.get("X-Frame-Options") == "DENY"
    assert "default-src 'self'" in r.headers.get("Content-Security-Policy", "")
