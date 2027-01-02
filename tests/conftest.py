"""Shared pytest fixtures for the NUNMATHI backend test-suite.

Every test gets a fresh SQLite database and a deterministic FakeAI client.
"""
from __future__ import annotations

import itertools
import sys
from pathlib import Path

import pytest

ROOT = Path(__file__).resolve().parent.parent
if str(ROOT) not in sys.path:
    sys.path.insert(0, str(ROOT))

from backend import create_app  # noqa: E402
from backend.extensions import db  # noqa: E402
from backend.security import reset_rate_limits  # noqa: E402
from tests.fakes import FakeAI  # noqa: E402

STAFF_CODE = "STAFF-CODE-123"
_EMAIL_COUNTER = itertools.count(1)


@pytest.fixture()
def fake_ai():
    return FakeAI()


@pytest.fixture()
def app(tmp_path, fake_ai):
    db_uri = "sqlite:///" + (tmp_path / "nunmathi-test.sqlite").as_posix()
    application = create_app(
        {
            "TESTING": True,
            "SQLALCHEMY_DATABASE_URI": db_uri,
            "STAFF_SIGNUP_CODE": STAFF_CODE,
            "AI_RATE_LIMIT_PER_10MIN": 1000,
            "AI_MAX_SOURCE_CHARS": 16000,
            "SESSION_TTL_DAYS": 7,
            "SECRET_KEY": "test-secret",
        },
        ai_client=fake_ai,
    )
    reset_rate_limits()
    yield application
    with application.app_context():
        db.session.remove()
        db.drop_all()
    reset_rate_limits()


@pytest.fixture()
def client(app):
    return app.test_client()


class Actor:
    """A logged-in user with their own cookie jar and CSRF token."""

    def __init__(self, app, role="student", name=None, email=None, password="Password123",
                 staff_code=STAFF_CODE):
        self.app = app
        self.client = app.test_client()
        n = next(_EMAIL_COUNTER)
        self.password = password
        self.email = email or f"{role}{n}@example.com"
        self.name = name or f"{role.title()} {n}"
        payload = {"name": self.name, "email": self.email, "password": password, "role": role}
        if role == "staff":
            payload["staff_code"] = staff_code
        response = self.client.post("/api/auth/register", json=payload)
        assert response.status_code == 201, response.get_json()
        data = response.get_json()
        self.user = data["user"]
        self.csrf = data["csrf_token"]

    def h(self, extra=None):
        headers = {"X-CSRF-Token": self.csrf}
        if extra:
            headers.update(extra)
        return headers

    def post(self, url, json=None, **kwargs):
        return self.client.post(url, json=json if json is not None else {}, headers=self.h(), **kwargs)

    def put(self, url, json=None):
        return self.client.put(url, json=json if json is not None else {}, headers=self.h())

    def patch(self, url, json=None):
        return self.client.patch(url, json=json if json is not None else {}, headers=self.h())

    def delete(self, url):
        return self.client.delete(url, headers=self.h())

    def get(self, url, **kwargs):
        return self.client.get(url, **kwargs)


@pytest.fixture()
def actor_factory(app):
    def make(role="student", **kwargs):
        return Actor(app, role=role, **kwargs)

    return make


@pytest.fixture()
def student(actor_factory):
    return actor_factory("student")


@pytest.fixture()
def staff(actor_factory):
    return actor_factory("staff")


# ---------------------------------------------------------------------------
# Payload builders shared by several test modules
# ---------------------------------------------------------------------------
def mcq_config(**overrides):
    config = {
        "subject": "Biology",
        "topic": "Photosynthesis",
        "subtopic": "Light reactions",
        "count": 4,
        "bloom": {"Remember": 1, "Understand": 1, "Apply": 1, "Analyze": 1},
        "difficulty": {"easy": 2, "medium": 1, "hard": 1},
    }
    config.update(overrides)
    return config


def short_config(**overrides):
    config = {
        "subject": "Physics",
        "topic": "Newton's Laws of Motion",
        "count": 3,
        "marks_per_question": 2,
        "bloom": {"Understand": 1, "Apply": 1, "Analyze": 1},
        "difficulty": {"easy": 1, "medium": 1, "hard": 1},
    }
    config.update(overrides)
    return config


def long_config(**overrides):
    config = {
        "subject": "History",
        "topic": "Industrial Revolution",
        "count": 3,
        "marks_per_question": 10,
        "bloom": {"Analyze": 1, "Evaluate": 1, "Create": 1},
        "difficulty": {"medium": 2, "hard": 1},
    }
    config.update(overrides)
    return config


def bank_config(**overrides):
    config = {
        "subject": "Chemistry",
        "unit": "Periodic Table",
        "topic": "Periodic Trends",
        "categories": [
            {"question_type": "mcq", "marks_per_question": 1, "count": 3},
            {"question_type": "short", "marks_per_question": 2, "count": 2},
            {"question_type": "long", "marks_per_question": 10, "count": 1},
        ],
        "bloom": {"Remember": 1, "Understand": 1, "Apply": 1, "Analyze": 1, "Evaluate": 1, "Create": 1},
        "difficulty": {"easy": 2, "medium": 2, "hard": 2},
    }
    config.update(overrides)
    return config


def make_flowchart_graph():
    return {
        "version": 1,
        "layout": "vertical",
        "nodes": [
            {"id": "n1", "label": "Start", "type": "start", "color": None, "x": None, "y": None},
            {"id": "n2", "label": "Step one", "type": "process", "color": None, "x": None, "y": None},
            {"id": "n3", "label": "Condition?", "type": "decision", "color": None, "x": None, "y": None},
            {"id": "n4", "label": "Step two", "type": "process", "color": None, "x": None, "y": None},
            {"id": "n5", "label": "End", "type": "end", "color": None, "x": None, "y": None},
        ],
        "edges": [
            {"id": "e1", "from": "n1", "to": "n2", "label": ""},
            {"id": "e2", "from": "n2", "to": "n3", "label": ""},
            {"id": "e3", "from": "n3", "to": "n4", "label": "Yes"},
            {"id": "e4", "from": "n3", "to": "n5", "label": "No"},
            {"id": "e5", "from": "n4", "to": "n5", "label": ""},
        ],
    }
