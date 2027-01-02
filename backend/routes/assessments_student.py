"""Student assessment participation: code lookup, attempts, autosave, submit, results."""
from __future__ import annotations

from datetime import timedelta

from flask import Blueprint, g, jsonify

from ..config import LIMITS
from ..errors import APIError
from ..extensions import db
from ..models import Assessment, Attempt, AttemptAnswer
from ..security import student_required
from ..serializers import assessment_student_view
from ..services.grading import finalize_attempt, finalize_expired_attempts
from ..utils import json_body, normalize_code, round2, to_iso, utcnow

assessments_student_bp = Blueprint("assessments_student", __name__, url_prefix="/api/student")

GRACE = timedelta(seconds=LIMITS["max_submission_grace_seconds"])
# The browser countdown is computed from whole-second server values, so an automatic submission
# fired when the displayed timer reaches 00:00 can arrive just before the stored deadline.
AUTO_SUBMIT_TOLERANCE = timedelta(seconds=3)
MAX_ANSWER_CHARS = 10000


def _find_by_code(code_raw) -> Assessment:
    code = normalize_code(code_raw)
    invalid = APIError("That assessment code is not valid. Check the code and try again.", 404, "invalid_code")
    if len(code) != 8:
        raise invalid
    assessment = Assessment.query.filter_by(access_code=code).first()
    if assessment is None or assessment.status == "draft":
        raise invalid
    return assessment


def _owned_attempt(attempt_id: int) -> Attempt:
    attempt = Attempt.query.filter_by(id=attempt_id, student_id=g.user.id).first()
    if attempt is None:
        raise APIError("Attempt not found.", 404, "not_found")
    return attempt


def _public_questions(attempt: Attempt) -> list[dict]:
    """Questions as shown during the exam — never includes answers or marking data."""
    return [
        {
            "id": q.id,
            "order_index": q.order_index,
            "question_type": q.question_type,
            "question_text": q.question_text,
            "options": list(q.options or []) if q.question_type == "mcq" else [],
            "marks": q.marks,
        }
        for q in attempt.assessment.questions
    ]


def _attempt_state(attempt: Attempt) -> dict:
    now = utcnow()
    saved: dict[str, dict] = {}
    for ans in AttemptAnswer.query.filter_by(attempt_id=attempt.id).all():
        entry = {}
        if ans.selected_option is not None:
            entry["selected_option"] = ans.selected_option
        if ans.answer_text:
            entry["answer_text"] = ans.answer_text
        if entry:
            saved[str(ans.question_id)] = entry
    return {
        "attempt": {
            "id": attempt.id,
            "started_at": to_iso(attempt.started_at),
            "expires_at": to_iso(attempt.expires_at),
            "server_time": to_iso(now),
            "remaining_seconds": max(0, int((attempt.expires_at - now).total_seconds())),
        },
        "assessment": assessment_student_view(attempt.assessment),
        "questions": _public_questions(attempt),
        "saved_answers": saved,
    }


def _apply_answers(attempt: Attempt, raw_answers) -> int:
    if raw_answers is None:
        return 0
    if not isinstance(raw_answers, list):
        raise APIError("'answers' must be a list.", 400, "validation_error")
    if len(raw_answers) > 200:
        raise APIError("Too many answers in one request.", 400, "validation_error")
    questions = {q.id: q for q in attempt.assessment.questions}
    existing = {a.question_id: a for a in AttemptAnswer.query.filter_by(attempt_id=attempt.id).all()}
    saved = 0
    for item in raw_answers:
        if not isinstance(item, dict):
            raise APIError("Each answer must be an object.", 400, "validation_error")
        qid = item.get("question_id")
        if isinstance(qid, bool) or not isinstance(qid, int) or qid not in questions:
            raise APIError("An answer refers to a question that is not part of this assessment.", 400,
                           "validation_error")
        q = questions[qid]
        ans = existing.get(qid)
        if ans is None:
            ans = AttemptAnswer(attempt_id=attempt.id, question_id=qid)
            db.session.add(ans)
            existing[qid] = ans
        if q.question_type == "mcq":
            value = item.get("selected_option")
            if value is None:
                ans.selected_option = None
            else:
                option_count = len(q.options or [])
                if isinstance(value, bool) or not isinstance(value, int) or not (0 <= value < option_count):
                    raise APIError("An invalid option was selected for a multiple-choice question.", 400,
                                   "validation_error")
                ans.selected_option = value
            ans.answer_text = None
        else:
            text = item.get("answer_text")
            if text is None:
                text = ""
            if not isinstance(text, str):
                raise APIError("Answer text must be text.", 400, "validation_error")
            if len(text) > MAX_ANSWER_CHARS:
                raise APIError(f"An answer is too long (maximum {MAX_ANSWER_CHARS} characters).", 400,
                               "validation_error")
            text = text.strip()
            ans.selected_option = None
            ans.answer_text = text or None
        saved += 1
    return saved


# --------------------------------------------------------------------------
# Lookup & start
# --------------------------------------------------------------------------
@assessments_student_bp.post("/assessments/lookup")
@student_required
def lookup_assessment():
    data = json_body()
    assessment = _find_by_code(data.get("code"))
    # Finalize abandoned attempts first so eligibility reflects reality.
    finalize_expired_attempts(g.user.id)
    now = utcnow()
    attempts = (Attempt.query.filter_by(assessment_id=assessment.id, student_id=g.user.id)
                .order_by(Attempt.id.desc()).all())
    in_progress = next((a for a in attempts if a.status == "in_progress"), None)
    submitted = [a for a in attempts if a.status == "submitted"]

    eligibility = {
        "can_start": False,
        "can_resume": False,
        "already_submitted": bool(submitted),
        "attempts_submitted": len(submitted),
        "in_progress_attempt_id": None,
        "last_attempt_id": submitted[0].id if submitted else None,
        "message": "",
    }
    if in_progress is not None:
        eligibility.update(
            can_resume=True,
            in_progress_attempt_id=in_progress.id,
            message="You have an attempt in progress. Resume it before the timer runs out.",
        )
    elif submitted and not assessment.allow_multiple_attempts:
        eligibility["message"] = (
            "You have already submitted this assessment. Your result is available in My Assessments."
            if assessment.show_results else
            "You have already submitted this assessment. Results are not shared with students for this assessment.")
    elif assessment.status == "closed":
        eligibility["message"] = "This assessment is closed and is not accepting submissions."
    elif now < assessment.start_at:
        eligibility["message"] = "This assessment is not open yet. Check the schedule below."
    elif now >= assessment.end_at:
        eligibility["message"] = "This assessment's time window has closed."
    else:
        eligibility.update(can_start=True, message="Ready when you are. Read the instructions, then start.")

    return jsonify({"assessment": assessment_student_view(assessment), "eligibility": eligibility})


@assessments_student_bp.post("/assessments/start")
@student_required
def start_attempt():
    data = json_body()
    assessment = _find_by_code(data.get("code"))
    finalize_expired_attempts(g.user.id)
    now = utcnow()

    attempts = (Attempt.query.filter_by(assessment_id=assessment.id, student_id=g.user.id)
                .order_by(Attempt.id.desc()).all())
    in_progress = next((a for a in attempts if a.status == "in_progress"), None)
    if in_progress is not None:
        if now > in_progress.expires_at + GRACE:
            finalize_attempt(in_progress, reason="time_expired", now=now)
            attempts = (Attempt.query.filter_by(assessment_id=assessment.id, student_id=g.user.id)
                        .order_by(Attempt.id.desc()).all())
        else:
            return jsonify({"state": "started", **_attempt_state(in_progress)})

    submitted = [a for a in attempts if a.status == "submitted"]
    if submitted and not assessment.allow_multiple_attempts:
        raise APIError("You have already submitted this assessment. Only one attempt is allowed.",
                       409, "already_submitted", {"attempt_id": submitted[0].id})
    if assessment.status == "closed":
        raise APIError("This assessment is closed and is not accepting new attempts.", 409, "assessment_closed")
    if now < assessment.start_at:
        raise APIError("This assessment has not opened yet.", 409, "not_started",
                       {"start_at": to_iso(assessment.start_at)})
    if now >= assessment.end_at:
        raise APIError("This assessment's time window has closed.", 409, "window_closed",
                       {"end_at": to_iso(assessment.end_at)})

    expires_at = min(now + timedelta(minutes=assessment.duration_minutes), assessment.end_at)
    attempt = Attempt(
        assessment_id=assessment.id,
        student_id=g.user.id,
        status="in_progress",
        started_at=now,
        expires_at=expires_at,
        max_score=float(assessment.total_marks),
        grading_status="pending",
    )
    db.session.add(attempt)
    db.session.commit()
    return jsonify({"state": "started", **_attempt_state(attempt)}), 201


# --------------------------------------------------------------------------
# Attempt lifecycle
# --------------------------------------------------------------------------
@assessments_student_bp.get("/attempts")
@student_required
def list_attempts():
    finalize_expired_attempts(g.user.id)
    rows = (
        db.session.query(Attempt, Assessment)
        .join(Assessment, Attempt.assessment_id == Assessment.id)
        .filter(Attempt.student_id == g.user.id)
        .order_by(Attempt.started_at.desc(), Attempt.id.desc())
        .all()
    )
    items = []
    for attempt, assessment in rows:
        submitted = attempt.status == "submitted"
        visible = submitted and assessment.show_results
        items.append({
            "id": attempt.id,
            "assessment_id": assessment.id,
            "assessment_title": assessment.title,
            "subject": assessment.subject,
            "status": attempt.status,
            "show_results": bool(assessment.show_results),
            "score": attempt.score if visible else None,
            "total_marks": attempt.max_score,
            "percentage": (round2(min(100.0, attempt.score / attempt.max_score * 100.0))
                           if visible and attempt.score is not None and attempt.max_score else None),
            "started_at": to_iso(attempt.started_at),
            "expires_at": to_iso(attempt.expires_at),
            "submitted_at": to_iso(attempt.submitted_at),
            "submission_reason": attempt.submission_reason,
            "grading_method": attempt.grading_method,
        })
    return jsonify({"items": items, "total": len(items)})


@assessments_student_bp.get("/attempts/<int:attempt_id>")
@student_required
def get_attempt(attempt_id: int):
    attempt = _owned_attempt(attempt_id)
    if attempt.status == "submitted":
        return jsonify({"state": "submitted", "attempt_id": attempt.id})
    now = utcnow()
    if now > attempt.expires_at + GRACE:
        finalize_attempt(attempt, reason="time_expired", now=now)
        return jsonify({"state": "finalized", "attempt_id": attempt.id})
    return jsonify({"state": "started", **_attempt_state(attempt)})


@assessments_student_bp.put("/attempts/<int:attempt_id>/answers")
@student_required
def save_answers(attempt_id: int):
    attempt = _owned_attempt(attempt_id)
    if attempt.status == "submitted":
        raise APIError("This attempt has already been submitted.", 409, "already_submitted",
                       {"attempt_id": attempt.id})
    data = json_body()
    now = utcnow()
    if now > attempt.expires_at + GRACE:
        finalize_attempt(attempt, reason="time_expired", now=now)
        return jsonify({"finalized": True, "attempt_id": attempt.id, "server_time": to_iso(now)})
    saved = _apply_answers(attempt, data.get("answers"))
    db.session.commit()
    return jsonify({
        "finalized": False,
        "saved": saved,
        "server_time": to_iso(now),
        "expires_at": to_iso(attempt.expires_at),
        "remaining_seconds": max(0, int((attempt.expires_at - now).total_seconds())),
    })


@assessments_student_bp.post("/attempts/<int:attempt_id>/submit")
@student_required
def submit_attempt(attempt_id: int):
    attempt = _owned_attempt(attempt_id)
    if attempt.status == "submitted":
        raise APIError("This attempt has already been submitted. Duplicate submissions are not allowed.",
                       409, "already_submitted", {"attempt_id": attempt.id})
    data = json_body()
    now = utcnow()
    within_grace = now <= attempt.expires_at + GRACE
    if within_grace and data.get("answers") is not None:
        # Persist the final answers first so they survive even if grading has to be retried later.
        _apply_answers(attempt, data.get("answers"))
        db.session.commit()
    # `auto` is set by the browser when its countdown reaches zero. Combined with a short
    # tolerance around the stored deadline it lets a genuine auto-submit be recorded as
    # time_expired even when the request lands a fraction of a second early. A manual submit
    # is only reclassified once the deadline has actually passed.
    auto = data.get("auto") is True
    expired = now > attempt.expires_at or (auto and now >= attempt.expires_at - AUTO_SUBMIT_TOLERANCE)
    reason = "time_expired" if expired else "manual"
    attempt = finalize_attempt(attempt, reason=reason, now=now)
    assessment = attempt.assessment
    payload = {
        "attempt_id": attempt.id,
        "status": "submitted",
        "auto_submitted": reason == "time_expired",
        "result_available": bool(assessment.show_results),
    }
    if assessment.show_results:
        payload.update({
            "score": attempt.score,
            "total_marks": attempt.max_score,
            "percentage": (round2(min(100.0, attempt.score / attempt.max_score * 100.0))
                           if attempt.max_score else 0.0),
        })
    return jsonify(payload)


@assessments_student_bp.get("/attempts/<int:attempt_id>/result")
@student_required
def attempt_result(attempt_id: int):
    attempt = _owned_attempt(attempt_id)
    now = utcnow()
    if attempt.status == "in_progress":
        if now > attempt.expires_at:
            finalize_attempt(attempt, reason="time_expired", now=now)
        else:
            raise APIError("This attempt has not been submitted yet.", 409, "not_submitted")
    assessment = attempt.assessment
    if not assessment.show_results:
        raise APIError("Your response was submitted successfully. Results for this assessment are not "
                       "shared with students.", 403, "results_hidden")

    answers = {a.question_id: a for a in AttemptAnswer.query.filter_by(attempt_id=attempt.id).all()}
    review = []
    for q in assessment.questions:
        ans = answers.get(q.id)
        review.append({
            "question_id": q.id,
            "order_index": q.order_index,
            "question_type": q.question_type,
            "question_text": q.question_text,
            "options": list(q.options or []),
            "marks": q.marks,
            "bloom_level": q.bloom_level,
            "difficulty": q.difficulty,
            "selected_option": ans.selected_option if ans else None,
            "answer_text": ans.answer_text if ans else None,
            "correct_option": q.correct_option,
            "model_answer": q.model_answer or "",
            "key_points": q.key_points or [],
            "explanation": q.explanation or "",
            "awarded_marks": ans.awarded_marks if ans else 0.0,
            "is_correct": ans.is_correct if ans else None,
            "feedback": ans.feedback or "",
        })
    return jsonify({
        "attempt": {
            "id": attempt.id,
            "assessment_id": assessment.id,
            "assessment_title": assessment.title,
            "subject": assessment.subject,
            "score": attempt.score,
            "total_marks": attempt.max_score,
            "percentage": (round2(min(100.0, attempt.score / attempt.max_score * 100.0))
                           if attempt.max_score else 0.0),
            "started_at": to_iso(attempt.started_at),
            "submitted_at": to_iso(attempt.submitted_at),
            "submission_reason": attempt.submission_reason,
            "grading_method": attempt.grading_method,
        },
        "review": review,
    })
