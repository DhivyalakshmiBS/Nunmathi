"""Attempt finalization and scoring.

- MCQ answers are marked automatically.
- Short/long answers are graded by Gemini against the model answer + key points.
- If Gemini is unavailable at submission time, a deterministic keyword-coverage
  heuristic is used instead and the attempt is flagged ``grading_method='heuristic'``
  so the student knows. Either way the attempt is finalized exactly once.
"""
from __future__ import annotations

import re
from datetime import timedelta

from ..ai.service import grade_subjective
from ..config import LIMITS
from ..extensions import db
from ..models import Attempt, AttemptAnswer, AssessmentQuestion
from ..utils import round2, utcnow

_GRACE = timedelta(seconds=LIMITS["max_submission_grace_seconds"])

_STOPWORDS = {
    "the", "and", "for", "with", "that", "this", "from", "are", "was", "were", "its", "into", "their",
    "they", "them", "has", "have", "had", "not", "but", "can", "will", "would", "should", "could",
    "which", "when", "where", "what", "who", "why", "how", "than", "then", "also", "such", "about",
    "over", "under", "between", "through", "each", "more", "most", "some", "any", "all", "one", "two",
    "use", "used", "using", "based", "due", "etc", "eg", "ie", "may", "might", "must", "other", "only",
    "your", "you", "our", "his", "her", "it's", "is", "of", "to", "in", "on", "at", "by", "as", "an",
    "a", "or", "be", "is", "it",
}


def _keywords(text: str) -> set[str]:
    tokens = re.findall(r"[a-z0-9]+", (text or "").lower())
    return {t for t in tokens if len(t) >= 3 and t not in _STOPWORDS}


def round_to_half(value: float) -> float:
    return round(float(value) * 2.0) / 2.0


def heuristic_grade(answer_text: str, model_answer: str, key_points: list[str], max_marks: float) -> tuple[float, str]:
    """Deterministic fallback grader based on coverage of key points."""
    ans_tokens = _keywords(answer_text)
    if not ans_tokens:
        return 0.0, "No assessable content was found in the answer."
    points = [kp for kp in (key_points or []) if _keywords(kp)]
    if points:
        ratios = []
        for kp in points:
            kp_tokens = _keywords(kp)
            ratios.append(len(kp_tokens & ans_tokens) / max(1, len(kp_tokens)))
        coverage = sum(ratios) / len(ratios)
    else:
        model_tokens = _keywords(model_answer)
        coverage = len(model_tokens & ans_tokens) / max(1, len(model_tokens)) if model_tokens else 0.0
    coverage = max(0.0, min(1.0, coverage))
    if coverage < 0.2:
        marks = 0.0
    else:
        # Keyword matching cannot judge depth, so cap the heuristic at 80% of the marks.
        marks = round_to_half(min(float(max_marks), float(max_marks) * coverage * 0.8))
    marks = max(0.0, min(float(max_marks), marks))
    feedback = (f"Automatically evaluated by key-point coverage (AI grader unavailable): the answer covered "
                f"about {int(round(coverage * 100))}% of the expected points.")
    return marks, feedback


def finalize_attempt(attempt: Attempt, reason: str = "manual", now=None) -> Attempt:
    """Grade every answer and lock the attempt. Safe to call on an already-submitted attempt."""
    if attempt.status == "submitted":
        return attempt
    now = now or utcnow()
    assessment = attempt.assessment
    questions: list[AssessmentQuestion] = list(assessment.questions)
    answers = {a.question_id: a for a in AttemptAnswer.query.filter_by(attempt_id=attempt.id).all()}

    subjective_items: list[dict] = []
    subjective_answers: dict[int, AttemptAnswer] = {}
    results: dict[int, dict] = {}

    for q in questions:
        ans = answers.get(q.id)
        if q.question_type == "mcq":
            selected = ans.selected_option if ans is not None else None
            correct = selected is not None and selected == q.correct_option
            awarded = float(q.marks) if correct else 0.0
            feedback = "Correct answer." if correct else ("Incorrect answer." if selected is not None else "No answer selected.")
            results[q.id] = {"awarded_marks": awarded, "is_correct": bool(correct), "feedback": feedback}
        else:
            text = (ans.answer_text or "").strip() if ans is not None else ""
            if not text:
                results[q.id] = {"awarded_marks": 0.0, "is_correct": None, "feedback": "No answer submitted."}
                continue
            if ans is None:
                ans = AttemptAnswer(attempt_id=attempt.id, question_id=q.id)
                db.session.add(ans)
                answers[q.id] = ans
            subjective_answers[q.id] = ans
            subjective_items.append({
                "question_id": q.id,
                "question": q.question_text,
                "model_answer": q.model_answer or "",
                "key_points": q.key_points or [],
                "max_marks": float(q.marks),
                "student_answer": text[:8000],
            })

    method = "auto"
    if subjective_items:
        method = "ai"
        try:
            graded = grade_subjective(subjective_items)
            for qid, res in graded.items():
                results[qid] = {"awarded_marks": res["awarded_marks"], "is_correct": None,
                                "feedback": res["feedback"]}
        except Exception:  # noqa: BLE001 - any AI failure must fall back, never lose answers
            db.session.rollback()  # discard nothing persistent yet; rows are re-created below
            # Re-fetch state after rollback (the session may have been reset)
            attempt = db.session.get(Attempt, attempt.id)
            assessment = attempt.assessment
            answers = {a.question_id: a for a in AttemptAnswer.query.filter_by(attempt_id=attempt.id).all()}
            method = "heuristic"
            for q in assessment.questions:
                if q.question_type == "mcq":
                    continue
                text = ((answers.get(q.id).answer_text if answers.get(q.id) else "") or "").strip()
                if not text:
                    results[q.id] = {"awarded_marks": 0.0, "is_correct": None, "feedback": "No answer submitted."}
                    continue
                marks, feedback = heuristic_grade(text, q.model_answer or "", q.key_points or [], float(q.marks))
                results[q.id] = {"awarded_marks": marks, "is_correct": None, "feedback": feedback}

    total = 0.0
    max_total = 0.0
    for q in assessment.questions:
        res = results.get(q.id, {"awarded_marks": 0.0, "is_correct": None, "feedback": "Not graded."})
        ans = answers.get(q.id)
        if ans is None:
            ans = AttemptAnswer(attempt_id=attempt.id, question_id=q.id)
            db.session.add(ans)
            answers[q.id] = ans
        ans.awarded_marks = float(res["awarded_marks"])
        ans.is_correct = res["is_correct"]
        ans.feedback = res["feedback"]
        total += float(res["awarded_marks"])
        max_total += float(q.marks)

    attempt.score = round2(min(total, max_total))
    attempt.max_score = round2(max_total)
    attempt.status = "submitted"
    attempt.submitted_at = now
    attempt.grading_status = "graded"
    attempt.grading_method = method
    attempt.submission_reason = reason
    db.session.commit()
    return attempt


def finalize_expired_attempts(student_id: int | None = None) -> int:
    """Finalize any in-progress attempts whose time (plus grace) has fully elapsed."""
    now = utcnow()
    query = Attempt.query.filter(Attempt.status == "in_progress",
                                 Attempt.expires_at < now - _GRACE)
    if student_id is not None:
        query = query.filter(Attempt.student_id == student_id)
    count = 0
    for attempt in query.order_by(Attempt.id.asc()).all():
        finalize_attempt(attempt, reason="time_expired", now=now)
        count += 1
    return count
