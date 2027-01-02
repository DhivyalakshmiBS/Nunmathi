"""Phase 7 tests: staff assessment creator, lifecycle and access codes."""
from __future__ import annotations

import re
from datetime import timedelta

import pytest

from backend.extensions import db
from backend.models import Assessment
from backend.utils import to_iso, utcnow
from tests.conftest import bank_config


def mcq_q(**overrides):
    q = {
        "question_type": "mcq", "question_text": "What is 2 + 2?",
        "options": ["3", "4", "5", "6"], "correct_option": 1,
        "explanation": "Adding two and two gives four.", "marks": 1,
        "bloom_level": "Remember", "difficulty": "easy",
    }
    q.update(overrides)
    return q


def short_q(**overrides):
    q = {
        "question_type": "short", "question_text": "Explain in one sentence why 2 + 2 equals 4.",
        "model_answer": "Adding two units to two units gives four units in total.",
        "key_points": ["Two units plus two units", "Total is four"],
        "explanation": "The answer must state both the operation and the result.", "marks": 2,
        "bloom_level": "Understand", "difficulty": "easy",
    }
    q.update(overrides)
    return q


def long_q(**overrides):
    q = {
        "question_type": "long",
        "question_text": "Discuss how the number system evolved and justify its importance.",
        "model_answer": "Introduction\nThe number system began with counting.\n\nBody\nPlace value and zero transformed arithmetic.\n\nConclusion\nIt underpins modern science.",
        "key_points": ["Counting origins", "Place value", "Concept of zero", "Modern applications"],
        "explanation": "Marks are awarded for each developed section.", "marks": 10,
        "bloom_level": "Evaluate", "difficulty": "hard",
    }
    q.update(overrides)
    return q


def assessment_payload(**overrides):
    now = utcnow()
    payload = {
        "title": "Unit Test: Number Basics",
        "subject": "Mathematics",
        "description": "A short quiz on basic arithmetic.",
        "instructions": "Answer all questions. Do not use a calculator.",
        "duration_minutes": 30,
        "start_at": to_iso(now - timedelta(minutes=5)),
        "end_at": to_iso(now + timedelta(hours=3)),
        "show_results": True,
        "allow_multiple_attempts": False,
        "questions": [mcq_q(), short_q(), long_q()],
    }
    payload.update(overrides)
    return payload


def create_draft(staff, **overrides):
    r = staff.post("/api/staff/assessments", json=assessment_payload(**overrides))
    assert r.status_code == 201, r.get_json()
    return r.get_json()["assessment"]


def publish(staff, assessment_id):
    r = staff.post(f"/api/staff/assessments/{assessment_id}/publish")
    assert r.status_code == 200, r.get_json()
    return r.get_json()["assessment"]


def test_ai_questions_endpoint_for_creator(staff):
    r = staff.post("/api/staff/assessments/ai-questions", json=bank_config())
    assert r.status_code == 200
    data = r.get_json()
    assert len(data["questions"]) == 6
    assert data["summary"]["total_marks"] == 17
    assert data["summary"]["verified"] is True
    first = data["questions"][0]
    for key in ("question_type", "question", "options", "correct_index", "answer", "key_points",
                "explanation", "marks", "bloom_level", "difficulty", "number"):
        assert key in first

    # AI questions can be turned into an assessment draft unchanged
    ai_questions = data["questions"]
    converted = [{
        "question_type": q["question_type"], "question_text": q["question"], "options": q["options"],
        "correct_option": q["correct_index"] if q["question_type"] == "mcq" else None,
        "model_answer": q["answer"], "key_points": q["key_points"], "explanation": q["explanation"],
        "marks": q["marks"], "bloom_level": q["bloom_level"], "difficulty": q["difficulty"],
    } for q in ai_questions]
    # mcq entries carry correct_option; subjective entries must not include it as None
    for c in converted:
        if c["question_type"] != "mcq":
            c.pop("correct_option")
    draft = create_draft(staff, title="AI Draft Assessment", questions=converted)
    assert len(draft["questions"]) == 6
    assert draft["total_marks"] == 17
    assert [q["order_index"] for q in draft["questions"]] == list(range(6))
    assert draft["questions"][0]["correct_option"] == ai_questions[0]["correct_index"]


def test_ai_questions_validation(staff):
    r = staff.post("/api/staff/assessments/ai-questions", json=bank_config(categories=[]))
    assert r.status_code == 400


def test_create_draft_computes_totals(staff):
    draft = create_draft(staff)
    assert draft["status"] == "draft"
    assert draft["access_code"] is None
    assert draft["total_marks"] == 13
    assert len(draft["questions"]) == 3
    q0, q1, q2 = draft["questions"]
    assert q0["options"] == ["3", "4", "5", "6"] and q0["correct_option"] == 1
    assert q0["model_answer"] == "4"
    assert q1["key_points"] == ["Two units plus two units", "Total is four"]
    assert q2["marks"] == 10
    assert [q["order_index"] for q in draft["questions"]] == [0, 1, 2]


@pytest.mark.parametrize("overrides", [
    {"title": "ab"},
    {"subject": ""},
    {"duration_minutes": 0},
    {"duration_minutes": 601},
    {"start_at": to_iso(utcnow() + timedelta(hours=2)), "end_at": to_iso(utcnow() + timedelta(hours=1))},
    {"end_at": to_iso(utcnow() - timedelta(minutes=1))},
    {"start_at": "not-a-date"},
    {"show_results": "yes"},
    {"questions": [mcq_q(options=["a", "b", "c"])]},
    {"questions": [mcq_q(options=["same", "same", "x", "y"])]},
    {"questions": [mcq_q(correct_option=4)]},
    {"questions": [mcq_q(correct_option=None)]},
    {"questions": [mcq_q(options=["a", "", "c", "d"])]},
    {"questions": [mcq_q(question_text="Hi")]},
    {"questions": [mcq_q(bloom_level="Imagining")]},
    {"questions": [mcq_q(difficulty="extreme")]},
    {"questions": [mcq_q(marks=0)]},
    {"questions": [short_q(model_answer="")]},
    {"questions": [short_q(key_points="not a list")]},
    {"questions": [short_q(question_type="essay")]},
    {"questions": "not a list"},
])
def test_create_validation(staff, overrides):
    r = staff.post("/api/staff/assessments", json=assessment_payload(**overrides))
    assert r.status_code == 400, (overrides, r.get_json())
    assert r.get_json()["error"]["code"] == "validation_error"


def test_draft_can_be_saved_without_questions(staff):
    draft = create_draft(staff, questions=[])
    assert draft["questions"] == [] and draft["total_marks"] == 0


def test_update_draft_replaces_questions_and_totals(staff):
    draft = create_draft(staff)
    payload = assessment_payload(title="Updated Title", questions=[mcq_q(marks=4)])
    r = staff.put(f"/api/staff/assessments/{draft['id']}", json=payload)
    assert r.status_code == 200
    updated = r.get_json()["assessment"]
    assert updated["title"] == "Updated Title"
    assert len(updated["questions"]) == 1
    assert updated["questions"][0]["order_index"] == 0
    assert updated["total_marks"] == 4
    assert updated["questions"][0]["marks"] == 4


def test_publish_generates_unique_formatted_codes(staff):
    a1 = create_draft(staff, title="Assessment One")
    a2 = create_draft(staff, title="Assessment Two")
    p1 = publish(staff, a1["id"])
    p2 = publish(staff, a2["id"])
    pattern = re.compile(r"^[A-HJ-NP-Z2-9]{4}-[A-HJ-NP-Z2-9]{4}$")
    assert p1["status"] == "published"
    assert pattern.match(p1["access_code"]), p1["access_code"]
    assert pattern.match(p2["access_code"])
    assert p1["access_code"] != p2["access_code"]
    assert p1["published_at"] is not None


def test_publish_requires_questions_and_valid_window(staff, app):
    empty = create_draft(staff, questions=[])
    r = staff.post(f"/api/staff/assessments/{empty['id']}/publish")
    assert r.status_code == 400 and "at least one question" in r.get_json()["error"]["message"]

    draft = create_draft(staff)
    with app.app_context():
        assessment = db.session.get(Assessment, draft["id"])
        assessment.end_at = utcnow() - timedelta(minutes=1)
        db.session.commit()
    r = staff.post(f"/api/staff/assessments/{draft['id']}/publish")
    assert r.status_code == 400
    assert "end" in r.get_json()["error"]["message"].lower()


def test_published_assessment_is_locked(staff):
    draft = create_draft(staff)
    published = publish(staff, draft["id"])
    assert published["access_code"]
    # editing and deleting are forbidden once published
    r = staff.put(f"/api/staff/assessments/{draft['id']}", json=assessment_payload(title="Changed"))
    assert r.status_code == 409 and r.get_json()["error"]["code"] == "invalid_state"
    r = staff.delete(f"/api/staff/assessments/{draft['id']}")
    assert r.status_code == 409
    # publishing twice is rejected
    r = staff.post(f"/api/staff/assessments/{draft['id']}/publish")
    assert r.status_code == 409
    # the paper is unchanged
    check = staff.get(f"/api/staff/assessments/{draft['id']}").get_json()["assessment"]
    assert check["title"] == "Unit Test: Number Basics" and len(check["questions"]) == 3


def test_close_and_reopen_lifecycle(staff, app):
    draft = create_draft(staff)
    assert staff.post(f"/api/staff/assessments/{draft['id']}/close").status_code == 409
    publish(staff, draft["id"])
    r = staff.post(f"/api/staff/assessments/{draft['id']}/close")
    assert r.status_code == 200 and r.get_json()["assessment"]["status"] == "closed"
    r = staff.post(f"/api/staff/assessments/{draft['id']}/reopen")
    assert r.status_code == 200 and r.get_json()["assessment"]["status"] == "published"

    # cannot reopen after the end time has passed
    staff.post(f"/api/staff/assessments/{draft['id']}/close")
    with app.app_context():
        assessment = db.session.get(Assessment, draft["id"])
        assessment.end_at = utcnow() - timedelta(minutes=1)
        db.session.commit()
    r = staff.post(f"/api/staff/assessments/{draft['id']}/reopen")
    assert r.status_code == 409 and r.get_json()["error"]["code"] == "window_closed"


def test_delete_draft_only(staff):
    draft = create_draft(staff)
    assert staff.delete(f"/api/staff/assessments/{draft['id']}").status_code == 200
    assert staff.get(f"/api/staff/assessments/{draft['id']}").status_code == 404
    assert staff.get("/api/staff/assessments").get_json()["total"] == 0


def test_staff_list_includes_stats(staff):
    a1 = create_draft(staff, title="First Quiz")
    publish(staff, a1["id"])
    create_draft(staff, title="Second Draft")
    listed = staff.get("/api/staff/assessments").get_json()
    assert listed["total"] == 2
    by_title = {a["title"]: a for a in listed["items"]}
    assert by_title["First Quiz"]["status"] == "published"
    assert by_title["First Quiz"]["stats"]["participants"] == 0
    assert by_title["Second Draft"]["status"] == "draft"
    assert by_title["Second Draft"]["access_code"] is None
    only_drafts = staff.get("/api/staff/assessments?status=draft").get_json()
    assert only_drafts["total"] == 1
    assert staff.get("/api/staff/assessments?status=bogus").status_code == 400
