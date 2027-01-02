"""Phase 8 tests: student assessment participation, timer, autosave, grading, results."""
from __future__ import annotations

import json
from datetime import timedelta

from backend.extensions import db
from backend.models import Assessment, Attempt
from backend.utils import to_iso, utcnow
from tests.conftest import Actor
from tests.test_assessments import create_draft, publish

MCQ_CORRECT = 1
SHORT_MODEL = "Adding two units to two units gives four units in total."
LONG_MODEL = ("Introduction\nThe number system began with counting.\n\nBody\nPlace value and zero "
              "transformed arithmetic.\n\nConclusion\nIt underpins modern science.")


def build_published(staff, **overrides):
    draft = create_draft(staff, **overrides)
    return publish(staff, draft["id"])


def start(student, code):
    r = student.post("/api/student/assessments/start", json={"code": code})
    assert r.status_code in (200, 201), r.get_json()
    return r.get_json()


def test_lookup_validation_and_start_payload(student, staff):
    code = build_published(staff)["access_code"]
    # invalid codes
    for bad in ("", "ABC", "ZZZZ-ZZZZ", "1234-5678"):
        r = student.post("/api/student/assessments/lookup", json={"code": bad})
        assert r.status_code == 404, bad
        assert r.get_json()["error"]["code"] == "invalid_code"
    assert student.post("/api/student/assessments/start", json={"code": "ZZZZZZZZ"}).status_code == 404

    # valid code (lowercase, dashes removed) is accepted
    r = student.post("/api/student/assessments/lookup", json={"code": code.lower().replace("-", "")})
    assert r.status_code == 200
    body = r.get_json()
    assert body["eligibility"]["can_start"] is True
    assert body["assessment"]["title"] == "Unit Test: Number Basics"
    assert body["assessment"]["question_count"] == 3
    assert "questions" not in body["assessment"]

    started = start(student, code)
    assert started["state"] == "started"
    att = started["attempt"]
    assert att["remaining_seconds"] > 1700
    assert started["assessment"]["instructions"].startswith("Answer all questions")
    qs = started["questions"]
    assert len(qs) == 3
    assert [q["question_type"] for q in qs] == ["mcq", "short", "long"]
    assert set(qs[0].keys()) == {"id", "order_index", "question_type", "question_text", "options", "marks"}
    assert qs[0]["options"] == ["3", "4", "5", "6"]
    assert qs[1]["options"] == []
    raw = json.dumps(started).lower()
    for secret in ("correct_option", "correct_index", "model_answer", "key_points", "explanation", "answer_text"):
        assert secret not in raw
    assert started["saved_answers"] == {}

    # starting again resumes the same attempt instead of creating a new one
    again = start(student, code)
    assert again["state"] == "started" and again["attempt"]["id"] == att["id"]


def test_autosave_resume_and_full_marks(student, staff, app):
    code = build_published(staff)["access_code"]
    started = start(student, code)
    attempt_id = started["attempt"]["id"]
    q_mcq, q_short, q_long = started["questions"]

    # autosave some answers
    r = student.put(f"/api/student/attempts/{attempt_id}/answers", json={"answers": [
        {"question_id": q_mcq["id"], "selected_option": MCQ_CORRECT},
        {"question_id": q_short["id"], "answer_text": "Two units plus two units gives four."},
        {"question_id": q_long["id"], "answer_text": "Some draft notes"},
    ]})
    assert r.status_code == 200
    assert r.get_json()["saved"] == 3 and r.get_json()["finalized"] is False

    # "browser closes": session ends, student logs in fresh and resumes
    student.post("/api/auth/logout")
    r = student.client.post("/api/auth/login", json={"email": student.email, "password": student.password})
    student.csrf = r.get_json()["csrf_token"]
    r = student.get(f"/api/student/attempts/{attempt_id}")
    assert r.status_code == 200
    resumed = r.get_json()
    assert resumed["state"] == "started"
    assert resumed["saved_answers"][str(q_mcq["id"])]["selected_option"] == MCQ_CORRECT
    assert resumed["saved_answers"][str(q_short["id"])]["answer_text"] == "Two units plus two units gives four."
    # resumed via start as well
    again = start(student, code)
    assert again["attempt"]["id"] == attempt_id
    assert again["saved_answers"][str(q_long["id"])]["answer_text"] == "Some draft notes"

    # final submit with complete answers
    r = student.post(f"/api/student/attempts/{attempt_id}/submit", json={"answers": [
        {"question_id": q_mcq["id"], "selected_option": MCQ_CORRECT},
        {"question_id": q_short["id"], "answer_text": SHORT_MODEL},
        {"question_id": q_long["id"], "answer_text": LONG_MODEL},
    ]})
    assert r.status_code == 200
    result = r.get_json()
    assert result["status"] == "submitted"
    assert result["auto_submitted"] is False
    assert result["result_available"] is True
    assert result["score"] == 13.0 and result["total_marks"] == 13.0 and result["percentage"] == 100.0

    # attempt is locked
    assert student.get(f"/api/student/attempts/{attempt_id}").get_json() == {"state": "submitted", "attempt_id": attempt_id}
    r = student.put(f"/api/student/attempts/{attempt_id}/answers", json={"answers": []})
    assert r.status_code == 409 and r.get_json()["error"]["code"] == "already_submitted"
    r = student.post(f"/api/student/attempts/{attempt_id}/submit", json={})
    assert r.status_code == 409
    assert r.get_json()["error"]["details"]["attempt_id"] == attempt_id

    # result review
    r = student.get(f"/api/student/attempts/{attempt_id}/result")
    assert r.status_code == 200
    res = r.get_json()
    assert res["attempt"]["score"] == 13.0
    assert res["attempt"]["grading_method"] == "ai"
    assert res["attempt"]["submission_reason"] == "manual"
    review = res["review"]
    assert len(review) == 3
    assert review[0]["selected_option"] == 1 and review[0]["correct_option"] == 1
    assert review[0]["is_correct"] is True and review[0]["awarded_marks"] == 1.0
    assert review[0]["explanation"] == "Adding two and two gives four."
    assert review[1]["awarded_marks"] == 2.0 and review[1]["model_answer"] == SHORT_MODEL
    assert review[1]["feedback"].startswith("Fake grader")
    assert review[2]["awarded_marks"] == 10.0 and review[2]["answer_text"] == LONG_MODEL

    # attempt shows up in the student's list with score
    listed = student.get("/api/student/attempts").get_json()["items"]
    assert len(listed) == 1
    assert listed[0]["status"] == "submitted" and listed[0]["score"] == 13.0 and listed[0]["percentage"] == 100.0


def test_wrong_and_missing_answers_score_zero(student, staff):
    code = build_published(staff)["access_code"]
    started = start(student, code)
    attempt_id = started["attempt"]["id"]
    q_mcq, q_short, q_long = started["questions"]
    r = student.post(f"/api/student/attempts/{attempt_id}/submit", json={"answers": [
        {"question_id": q_mcq["id"], "selected_option": 0},
        {"question_id": q_short["id"], "answer_text": "zzz qqq xyz"},
        {"question_id": q_long["id"], "answer_text": ""},
    ]})
    assert r.status_code == 200
    assert r.get_json()["score"] == 0.0
    review = student.get(f"/api/student/attempts/{attempt_id}/result").get_json()["review"]
    assert review[0]["is_correct"] is False and review[0]["awarded_marks"] == 0.0
    assert review[0]["feedback"] == "Incorrect answer."
    assert review[1]["awarded_marks"] == 0.0
    assert review[2]["awarded_marks"] == 0.0 and review[2]["feedback"] == "No answer submitted."


def test_partial_credit_and_heuristic_fallback(student, staff, actor_factory, fake_ai):
    code = build_published(staff)["access_code"]
    # Student 1: Gemini grading unavailable -> heuristic fallback keeps the attempt gradable
    fake_ai.fail_tasks.add("grading")
    started = start(student, code)
    attempt_id = started["attempt"]["id"]
    q_mcq, q_short, q_long = started["questions"]
    r = student.post(f"/api/student/attempts/{attempt_id}/submit", json={"answers": [
        {"question_id": q_mcq["id"], "selected_option": MCQ_CORRECT},
        {"question_id": q_short["id"], "answer_text": "Two units plus two units; the total is four."},
        {"question_id": q_long["id"], "answer_text":
            "Counting origins, place value, concept of zero and modern applications."},
    ]})
    assert r.status_code == 200
    assert r.get_json()["score"] == 1.0 + 1.5 + 8.0
    res = student.get(f"/api/student/attempts/{attempt_id}/result").get_json()
    assert res["attempt"]["grading_method"] == "heuristic"
    assert res["review"][1]["awarded_marks"] == 1.5
    assert "key-point coverage" in res["review"][1]["feedback"]
    assert res["review"][2]["awarded_marks"] == 8.0

    # Student 2: AI grading works -> AI method used
    fake_ai.fail_tasks.discard("grading")
    other = actor_factory("student")
    started2 = start(other, code)
    attempt2 = started2["attempt"]["id"]
    qs = started2["questions"]
    r = other.post(f"/api/student/attempts/{attempt2}/submit", json={"answers": [
        {"question_id": qs[0]["id"], "selected_option": MCQ_CORRECT},
        {"question_id": qs[1]["id"], "answer_text": SHORT_MODEL},
        {"question_id": qs[2]["id"], "answer_text": LONG_MODEL},
    ]})
    assert r.status_code == 200 and r.get_json()["score"] == 13.0
    res2 = other.get(f"/api/student/attempts/{attempt2}/result").get_json()
    assert res2["attempt"]["grading_method"] == "ai"


def test_show_results_false_hides_scores_from_student_but_not_staff(student, staff):
    code = build_published(staff, show_results=False)["access_code"]
    started = start(student, code)
    attempt_id = started["attempt"]["id"]
    q_mcq = started["questions"][0]
    r = student.post(f"/api/student/attempts/{attempt_id}/submit", json={"answers": [
        {"question_id": q_mcq["id"], "selected_option": MCQ_CORRECT}]})
    assert r.status_code == 200
    body = r.get_json()
    assert body["result_available"] is False
    assert "score" not in body

    r = student.get(f"/api/student/attempts/{attempt_id}/result")
    assert r.status_code == 403 and r.get_json()["error"]["code"] == "results_hidden"

    listed = student.get("/api/student/attempts").get_json()["items"][0]
    assert listed["score"] is None and listed["percentage"] is None and listed["show_results"] is False

    dash = student.get("/api/dashboard").get_json()
    assert dash["stats"]["assessments_submitted"] == 1
    assert dash["stats"]["average_score"] is None
    assert dash["recent_attempts"][0]["score"] is None

    # staff still sees the score in the privacy-safe results view
    assessment_id = listed["assessment_id"]
    results = staff.get(f"/api/staff/assessments/{assessment_id}/results").get_json()
    assert results["participants"][0]["score"] == 1.0
    assert results["stats"]["attended"] == 1


def test_single_attempt_by_default_and_multiple_when_allowed(student, staff, actor_factory):
    code = build_published(staff)["access_code"]
    started = start(student, code)
    attempt_id = started["attempt"]["id"]
    q_mcq = started["questions"][0]
    assert student.post(f"/api/student/attempts/{attempt_id}/submit", json={"answers": [
        {"question_id": q_mcq["id"], "selected_option": MCQ_CORRECT}]}).status_code == 200

    r = student.post("/api/student/assessments/start", json={"code": code})
    assert r.status_code == 409 and r.get_json()["error"]["code"] == "already_submitted"
    assert r.get_json()["error"]["details"]["attempt_id"] == attempt_id
    lookup = student.post("/api/student/assessments/lookup", json={"code": code}).get_json()
    assert lookup["eligibility"]["can_start"] is False
    assert lookup["eligibility"]["already_submitted"] is True
    assert lookup["eligibility"]["last_attempt_id"] == attempt_id

    # Staff enables multiple attempts
    multi = build_published(staff, title="Retake Allowed", allow_multiple_attempts=True)
    mcode = multi["access_code"]
    other = actor_factory("student")
    first = start(other, mcode)
    q1 = first["questions"][0]
    assert other.post(f"/api/student/attempts/{first['attempt']['id']}/submit", json={"answers": [
        {"question_id": q1["id"], "selected_option": 0}]}).get_json()["score"] == 0.0

    second = start(other, mcode)
    assert second["attempt"]["id"] != first["attempt"]["id"]
    q2 = second["questions"][0]
    assert other.post(f"/api/student/attempts/{second['attempt']['id']}/submit", json={"answers": [
        {"question_id": q2["id"], "selected_option": MCQ_CORRECT}]}).get_json()["score"] == 1.0

    results = staff.get(f"/api/staff/assessments/{multi['id']}/results").get_json()
    assert len(results["participants"]) == 1  # one row per student (best score)
    row = results["participants"][0]
    assert row["score"] == 1.0 and row["attempts"] == 2 and row["status"] == "Attended"
    assert results["stats"]["participants"] == 1 and results["stats"]["attended"] == 1


def test_expired_attempt_is_auto_submitted_with_saved_answers(student, staff, app):
    code = build_published(staff)["access_code"]
    started = start(student, code)
    attempt_id = started["attempt"]["id"]
    q_mcq, q_short, _ = started["questions"]
    assert student.put(f"/api/student/attempts/{attempt_id}/answers", json={"answers": [
        {"question_id": q_mcq["id"], "selected_option": MCQ_CORRECT}]}).status_code == 200

    with app.app_context():
        attempt = db.session.get(Attempt, attempt_id)
        attempt.expires_at = utcnow() - timedelta(seconds=60)
        db.session.commit()

    # Submitting late: saved answers are graded, late answers are ignored
    r = student.post(f"/api/student/attempts/{attempt_id}/submit", json={"answers": [
        {"question_id": q_short["id"], "answer_text": SHORT_MODEL}]})
    assert r.status_code == 200
    body = r.get_json()
    assert body["auto_submitted"] is True
    assert body["score"] == 1.0  # only the previously saved MCQ counted

    res = student.get(f"/api/student/attempts/{attempt_id}/result").get_json()
    assert res["attempt"]["submission_reason"] == "time_expired"
    assert res["review"][1]["answer_text"] is None  # late answer was not saved

    # second student: expiry is detected by autosave -> finalize immediately
    other = Actor(student.app, role="student")
    s2 = start(other, code)
    a2 = s2["attempt"]["id"]
    q2 = s2["questions"]
    other.put(f"/api/student/attempts/{a2}/answers", json={"answers": [
        {"question_id": q2[0]["id"], "selected_option": MCQ_CORRECT},
        {"question_id": q2[1]["id"], "answer_text": SHORT_MODEL}]})
    with app.app_context():
        attempt = db.session.get(Attempt, a2)
        attempt.expires_at = utcnow() - timedelta(seconds=60)
        db.session.commit()
    r = other.put(f"/api/student/attempts/{a2}/answers", json={"answers": []})
    assert r.status_code == 200 and r.get_json()["finalized"] is True
    assert other.get(f"/api/student/attempts/{a2}").get_json()["state"] == "submitted"
    res2 = other.get(f"/api/student/attempts/{a2}/result").get_json()
    assert res2["attempt"]["score"] == 3.0 and res2["attempt"]["submission_reason"] == "time_expired"

    # third student: expiry is finalized lazily during lookup
    third = Actor(student.app, role="student")
    s3 = start(third, code)
    a3 = s3["attempt"]["id"]
    with app.app_context():
        attempt = db.session.get(Attempt, a3)
        attempt.expires_at = utcnow() - timedelta(seconds=60)
        db.session.commit()
    lookup = third.post("/api/student/assessments/lookup", json={"code": code}).get_json()
    assert lookup["eligibility"]["already_submitted"] is True
    assert lookup["eligibility"]["in_progress_attempt_id"] is None
    assert lookup["eligibility"]["last_attempt_id"] == a3


def test_grace_period_accepts_slightly_late_submission(student, staff, app):
    code = build_published(staff)["access_code"]
    started = start(student, code)
    attempt_id = started["attempt"]["id"]
    q_mcq = started["questions"][0]
    with app.app_context():
        attempt = db.session.get(Attempt, attempt_id)
        attempt.expires_at = utcnow() - timedelta(seconds=5)  # within the 25s grace window
        db.session.commit()
    r = student.post(f"/api/student/attempts/{attempt_id}/submit", json={"answers": [
        {"question_id": q_mcq["id"], "selected_option": MCQ_CORRECT}]})
    assert r.status_code == 200
    body = r.get_json()
    assert body["auto_submitted"] is True  # past the deadline, but saved within grace
    assert body["score"] == 1.0


def test_client_auto_submit_just_before_deadline_is_recorded_as_time_expired(student, staff, app):
    code = build_published(staff)["access_code"]
    started = start(student, code)
    attempt_id = started["attempt"]["id"]
    q_mcq = started["questions"][0]
    with app.app_context():
        attempt = db.session.get(Attempt, attempt_id)
        # The browser countdown reaches 00:00 up to a second before the stored deadline.
        attempt.expires_at = utcnow() + timedelta(seconds=1)
        db.session.commit()
    r = student.post(f"/api/student/attempts/{attempt_id}/submit", json={
        "answers": [{"question_id": q_mcq["id"], "selected_option": MCQ_CORRECT}], "auto": True})
    assert r.status_code == 200
    body = r.get_json()
    assert body["auto_submitted"] is True and body["score"] == 1.0
    res = student.get(f"/api/student/attempts/{attempt_id}/result").get_json()
    assert res["attempt"]["submission_reason"] == "time_expired"

    # Claiming "auto" well before the deadline must not be classified as a timeout.
    other = Actor(student.app, role="student")
    started2 = start(other, code)
    attempt_id2 = started2["attempt"]["id"]
    with app.app_context():
        attempt = db.session.get(Attempt, attempt_id2)
        attempt.expires_at = utcnow() + timedelta(minutes=10)
        db.session.commit()
    r2 = other.post(f"/api/student/attempts/{attempt_id2}/submit", json={"answers": [], "auto": True})
    assert r2.status_code == 200 and r2.get_json()["auto_submitted"] is False
    res2 = other.get(f"/api/student/attempts/{attempt_id2}/result").get_json()
    assert res2["attempt"]["submission_reason"] == "manual"


def test_window_and_closed_state_guards(student, staff, app):
    # Not yet open
    future = build_published(staff, title="Future Quiz",
                             start_at=to_iso(utcnow() + timedelta(hours=2)),
                             end_at=to_iso(utcnow() + timedelta(hours=4)))
    lookup = student.post("/api/student/assessments/lookup", json={"code": future["access_code"]}).get_json()
    assert lookup["eligibility"]["can_start"] is False
    assert "not open yet" in lookup["eligibility"]["message"]
    r = student.post("/api/student/assessments/start", json={"code": future["access_code"]})
    assert r.status_code == 409 and r.get_json()["error"]["code"] == "not_started"

    # Window closed (end time passed)
    past = build_published(staff, title="Past Quiz")
    with app.app_context():
        assessment = db.session.get(Assessment, past["id"])
        assessment.start_at = utcnow() - timedelta(hours=3)
        assessment.end_at = utcnow() - timedelta(hours=1)
        db.session.commit()
    lookup = student.post("/api/student/assessments/lookup", json={"code": past["access_code"]}).get_json()
    assert lookup["eligibility"]["can_start"] is False
    r = student.post("/api/student/assessments/start", json={"code": past["access_code"]})
    assert r.status_code == 409 and r.get_json()["error"]["code"] == "window_closed"

    # Closed by staff: new attempts blocked, existing in-progress attempts can still resume
    closed = build_published(staff, title="Closed Quiz")
    code = closed["access_code"]
    assert staff.post(f"/api/staff/assessments/{closed['id']}/close").status_code == 200
    lookup = student.post("/api/student/assessments/lookup", json={"code": code}).get_json()
    assert lookup["eligibility"]["can_start"] is False
    assert "closed" in lookup["eligibility"]["message"].lower()
    r = student.post("/api/student/assessments/start", json={"code": code})
    assert r.status_code == 409 and r.get_json()["error"]["code"] == "assessment_closed"

    # resume path: start while open, then staff closes, student can resume
    inprog_assessment = build_published(staff, title="In Progress Quiz")
    icode = inprog_assessment["access_code"]
    started = start(student, icode)
    assert staff.post(f"/api/staff/assessments/{inprog_assessment['id']}/close").status_code == 200
    resumed = start(student, icode)
    assert resumed["state"] == "started" and resumed["attempt"]["id"] == started["attempt"]["id"]


def test_answer_payload_validation(student, staff):
    code = build_published(staff)["access_code"]
    started = start(student, code)
    attempt_id = started["attempt"]["id"]
    q_mcq, q_short, q_long = started["questions"]

    def put(answers):
        return student.put(f"/api/student/attempts/{attempt_id}/answers", json={"answers": answers})

    assert put([{"question_id": 999999, "selected_option": 0}]).status_code == 400
    assert put([{"question_id": q_mcq["id"], "selected_option": 4}]).status_code == 400
    assert put([{"question_id": q_mcq["id"], "selected_option": True}]).status_code == 400
    assert put([{"question_id": q_mcq["id"], "selected_option": "1"}]).status_code == 400
    assert put([{"question_id": q_short["id"], "answer_text": "x" * 10001}]).status_code == 400
    assert put([{"question_id": q_short["id"], "answer_text": 123}]).status_code == 400
    assert student.client.put(f"/api/student/attempts/{attempt_id}/answers", json={"answers": []},
                              headers=student.h()).status_code == 200
    assert student.client.put(f"/api/student/attempts/{attempt_id}/answers", json={},
                              headers=student.h()).status_code == 200  # missing list = no answers

    # setting then clearing an answer removes it from saved state
    assert put([{"question_id": q_mcq["id"], "selected_option": 2},
                {"question_id": q_short["id"], "answer_text": "draft"}]).status_code == 200
    saved = student.get(f"/api/student/attempts/{attempt_id}").get_json()["saved_answers"]
    assert saved[str(q_mcq["id"])]["selected_option"] == 2
    assert put([{"question_id": q_mcq["id"], "selected_option": None},
                {"question_id": q_short["id"], "answer_text": "   "}]).status_code == 200
    saved = student.get(f"/api/student/attempts/{attempt_id}").get_json()["saved_answers"]
    assert saved == {}


def test_students_cannot_access_other_students_attempts(student, staff, actor_factory):
    code = build_published(staff)["access_code"]
    started = start(student, code)
    attempt_id = started["attempt"]["id"]
    q_mcq = started["questions"][0]
    other = actor_factory("student")
    assert other.get(f"/api/student/attempts/{attempt_id}").status_code == 404
    assert other.put(f"/api/student/attempts/{attempt_id}/answers", json={"answers": [
        {"question_id": q_mcq["id"], "selected_option": 1}]}).status_code == 404
    assert other.post(f"/api/student/attempts/{attempt_id}/submit", json={}).status_code == 404
    assert other.get(f"/api/student/attempts/{attempt_id}/result").status_code == 404
    assert other.get("/api/student/attempts").get_json()["total"] == 0


def test_result_before_submission_rejected(student, staff):
    code = build_published(staff)["access_code"]
    started = start(student, code)
    r = student.get(f"/api/student/attempts/{started['attempt']['id']}/result")
    assert r.status_code == 409 and r.get_json()["error"]["code"] == "not_submitted"
