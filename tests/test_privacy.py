"""Phase 9 tests: staff results privacy enforced by backend APIs (no submitted answers)."""
from __future__ import annotations

import json

from tests.test_attempts import LONG_MODEL, SHORT_MODEL, build_published, start

SECRET = "SECRET_STUDENT_ANSWER_MARKER_9f3a"
PARTICIPANT_KEYS = {"student_ref", "student_name", "status", "score", "total_marks",
                    "percentage", "attempts", "submitted_at"}
FORBIDDEN_KEYS = {"answer_text", "selected_option", "model_answer", "correct_option", "key_points",
                  "feedback", "awarded_marks", "is_correct", "explanation", "questions", "review",
                  "answer", "answers", "responses", "attempt_answers"}


def _all_keys(obj) -> set[str]:
    keys: set[str] = set()
    if isinstance(obj, dict):
        for k, v in obj.items():
            keys.add(k)
            keys |= _all_keys(v)
    elif isinstance(obj, list):
        for item in obj:
            keys |= _all_keys(item)
    return keys


def _prepare_attempts(staff, student, actor_factory):
    published = build_published(staff)
    code = published["access_code"]
    started = start(student, code)
    attempt_id = started["attempt"]["id"]
    q_mcq, q_short, q_long = started["questions"]
    r = student.post(f"/api/student/attempts/{attempt_id}/submit", json={"answers": [
        {"question_id": q_mcq["id"], "selected_option": 1},
        {"question_id": q_short["id"], "answer_text": f"{SECRET} {SHORT_MODEL}"},
        {"question_id": q_long["id"], "answer_text": f"{SECRET} {LONG_MODEL}"},
    ]})
    assert r.status_code == 200 and r.get_json()["score"] == 13.0

    # a second student starts but does not submit
    second = actor_factory("student")
    start(second, code)
    return published, attempt_id, second


def test_staff_results_contain_only_attendance_and_scores(staff, student, actor_factory):
    published, attempt_id, second = _prepare_attempts(staff, student, actor_factory)
    r = staff.get(f"/api/staff/assessments/{published['id']}/results")
    assert r.status_code == 200
    body = r.get_json()
    assert set(body.keys()) == {"assessment", "stats", "participants"}

    # whitelisted participant fields only
    assert len(body["participants"]) == 2
    for row in body["participants"]:
        assert set(row.keys()) == PARTICIPANT_KEYS
        assert row["student_ref"].startswith("STU-")
    by_name = {row["student_name"]: row for row in body["participants"]}
    attended = [row for row in body["participants"] if row["status"] == "Attended"]
    pending = [row for row in body["participants"] if row["status"] == "In Progress"]
    assert len(attended) == 1 and len(pending) == 1
    assert attended[0]["score"] == 13.0 and attended[0]["percentage"] == 100.0
    assert attended[0]["total_marks"] == 13.0 and attended[0]["attempts"] == 1
    assert pending[0]["score"] is None and pending[0]["percentage"] is None

    # aggregate statistics
    stats = body["stats"]
    assert stats["participants"] == 2
    assert stats["attended"] == 1
    assert stats["in_progress"] == 1
    assert stats["completion_rate"] == 50.0
    assert stats["average_percentage"] == 100.0
    assert stats["highest_percentage"] == 100.0 and stats["lowest_percentage"] == 100.0
    assert stats["total_marks"] == 13.0

    # no answer content or answer-related keys anywhere in the staff payload
    raw = json.dumps(body)
    assert SECRET not in raw
    assert "Adding two units" not in raw  # model answer text
    assert "Counting origins" not in raw
    assert not (FORBIDDEN_KEYS & _all_keys(body)), FORBIDDEN_KEYS & _all_keys(body)


def test_staff_other_endpoints_do_not_leak_answers(staff, student, actor_factory):
    published, attempt_id, _ = _prepare_attempts(staff, student, actor_factory)
    for url in (
        "/api/staff/assessments",
        f"/api/staff/assessments/{published['id']}",
        "/api/dashboard",
    ):
        r = staff.get(url)
        assert r.status_code == 200
        raw = json.dumps(r.get_json())
        assert SECRET not in raw, url
        assert "authoritative" not in raw
    # assessment detail contains the staff-authored paper, but never student responses
    detail = staff.get(f"/api/staff/assessments/{published['id']}").get_json()
    body_keys = _all_keys(detail)
    # the staff-authored question paper is present; student responses are not
    assert "questions" in body_keys
    assert "answer_text" not in body_keys and "selected_option" not in body_keys
    assert "feedback" not in body_keys and "awarded_marks" not in body_keys
    assert not any(isinstance(v, list) and k == "participants" for k, v in detail.items())


def test_no_staff_endpoint_exposes_attempt_answers(staff, student, actor_factory):
    published, attempt_id, _ = _prepare_attempts(staff, student, actor_factory)
    probes = [
        f"/api/staff/assessments/{published['id']}/attempts",
        f"/api/staff/assessments/{published['id']}/attempts/{attempt_id}",
        f"/api/staff/attempts/{attempt_id}",
        f"/api/staff/attempts/{attempt_id}/answers",
        f"/api/staff/assessments/{published['id']}/responses",
        f"/api/staff/assessments/{published['id']}/answers",
        f"/api/assessments/{published['id']}/results",
        f"/api/student/attempts/{attempt_id}/result",
        f"/api/student/attempts/{attempt_id}",
    ]
    for url in probes:
        r = staff.get(url)
        assert r.status_code in (403, 404), (url, r.status_code)
        raw = r.get_data(as_text=True)
        assert SECRET not in raw, url
        assert "model_answer" not in raw, url


def test_student_cannot_read_staff_results_or_other_data(student, staff, actor_factory):
    published, attempt_id, other = _prepare_attempts(staff, student, actor_factory)
    r = student.get(f"/api/staff/assessments/{published['id']}/results")
    assert r.status_code == 403
    r = student.get("/api/staff/assessments")
    assert r.status_code == 403
    # a student can only read their own result — never the other student's attempt
    assert student.get(f"/api/student/attempts/{attempt_id}/result").status_code == 200
    other_attempt = other.post("/api/student/assessments/start", json={"code": published["access_code"]}).get_json()["attempt"]["id"]
    assert student.get(f"/api/student/attempts/{other_attempt}/result").status_code == 404
    assert student.get(f"/api/student/attempts/{other_attempt}").status_code == 404


def test_staff_sees_no_other_staff_participants(staff, student, actor_factory):
    published, _, _ = _prepare_attempts(staff, student, actor_factory)
    other_staff = actor_factory("staff")
    r = other_staff.get(f"/api/staff/assessments/{published['id']}/results")
    assert r.status_code == 404
    listed = other_staff.get("/api/staff/assessments").get_json()
    assert listed["total"] == 0
