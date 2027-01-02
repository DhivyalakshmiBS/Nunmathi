"""Staff assessment validation and helpers."""
from __future__ import annotations

import secrets
from datetime import timedelta

from ..config import BLOOM_LEVELS, DIFFICULTY_LEVELS, LIMITS, QUESTION_TYPES
from ..errors import APIError
from ..extensions import db
from ..models import Assessment, AssessmentQuestion
from ..utils import (
    bool_value,
    int_value,
    optional_str,
    parse_iso,
    require_str,
    utcnow,
)

CODE_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"  # no 0/O/1/I to avoid confusion
CODE_LENGTH = 8


def format_access_code(code: str | None) -> str | None:
    if not code:
        return None
    return f"{code[:4]}-{code[4:]}" if len(code) == CODE_LENGTH else code


def _canonical_bloom(value) -> str:
    mapping = {lvl.lower(): lvl for lvl in BLOOM_LEVELS}
    if isinstance(value, str) and value.strip().lower() in mapping:
        return mapping[value.strip().lower()]
    raise APIError(f"Bloom's level must be one of: {', '.join(BLOOM_LEVELS)}.", 400, "validation_error")


def _canonical_difficulty(value) -> str:
    if isinstance(value, str) and value.strip().lower() in DIFFICULTY_LEVELS:
        return value.strip().lower()
    raise APIError(f"Difficulty must be one of: {', '.join(DIFFICULTY_LEVELS)}.", 400, "validation_error")


def normalize_question(raw, idx: int) -> dict:
    prefix = f"Question {idx}"
    if not isinstance(raw, dict):
        raise APIError(f"{prefix} is invalid.", 400, "validation_error")
    qtype = raw.get("question_type")
    if qtype not in QUESTION_TYPES:
        raise APIError(f"{prefix}: question type must be mcq, short or long.", 400, "validation_error")
    text = require_str(raw, "question_text", f"{prefix} text", min_len=5, max_len=5000)
    marks = int_value(raw, "marks", f"{prefix} marks", min_value=1, max_value=100)
    try:
        bloom = _canonical_bloom(raw.get("bloom_level"))
    except APIError as err:
        raise APIError(f"{prefix}: {err.message}", 400, "validation_error") from None
    try:
        difficulty = _canonical_difficulty(raw.get("difficulty"))
    except APIError as err:
        raise APIError(f"{prefix}: {err.message}", 400, "validation_error") from None
    explanation = optional_str(raw, "explanation", f"{prefix} explanation", max_len=3000)

    if qtype == "mcq":
        options_raw = raw.get("options")
        if not isinstance(options_raw, list) or len(options_raw) != 4:
            raise APIError(f"{prefix}: a multiple-choice question needs exactly 4 options.", 400,
                           "validation_error")
        options = []
        for j, opt in enumerate(options_raw):
            if not isinstance(opt, str) or not opt.strip():
                raise APIError(f"{prefix}: option {j + 1} must be non-empty text.", 400, "validation_error")
            opt = opt.strip()
            if len(opt) > 600:
                raise APIError(f"{prefix}: option {j + 1} is too long (max 600 characters).", 400,
                               "validation_error")
            options.append(opt)
        if len({o.lower() for o in options}) != 4:
            raise APIError(f"{prefix}: options must be distinct.", 400, "validation_error")
        correct_raw = raw.get("correct_option")
        if isinstance(correct_raw, bool) or not isinstance(correct_raw, int) or not (0 <= correct_raw <= 3):
            raise APIError(f"{prefix}: choose the correct option (A-D).", 400, "validation_error")
        return {
            "question_type": "mcq", "question_text": text, "options": options,
            "correct_option": correct_raw, "model_answer": options[correct_raw], "key_points": [],
            "explanation": explanation, "marks": marks, "bloom_level": bloom, "difficulty": difficulty,
        }

    model_answer = require_str(raw, "model_answer", f"{prefix} model answer", min_len=1, max_len=12000)
    kp_raw = raw.get("key_points") or []
    if not isinstance(kp_raw, list):
        raise APIError(f"{prefix}: key points must be a list of text items.", 400, "validation_error")
    key_points = []
    for item in kp_raw:
        if not isinstance(item, str):
            raise APIError(f"{prefix}: each key point must be text.", 400, "validation_error")
        cleaned = item.strip()
        if not cleaned:
            continue
        if len(cleaned) > 500:
            raise APIError(f"{prefix}: a key point is too long (max 500 characters).", 400, "validation_error")
        key_points.append(cleaned)
    if len(key_points) > 15:
        raise APIError(f"{prefix}: at most 15 key points are allowed.", 400, "validation_error")
    return {
        "question_type": qtype, "question_text": text, "options": None, "correct_option": None,
        "model_answer": model_answer, "key_points": key_points, "explanation": explanation,
        "marks": marks, "bloom_level": bloom, "difficulty": difficulty,
    }


def apply_assessment_payload(assessment: Assessment, data: dict) -> None:
    """Validate the payload and apply it to the assessment (fields + questions)."""
    title = require_str(data, "title", "Title", min_len=3, max_len=160)
    subject = require_str(data, "subject", "Subject", min_len=1, max_len=100)
    description = optional_str(data, "description", "Description", max_len=3000)
    instructions = optional_str(data, "instructions", "Instructions", max_len=6000)
    duration = int_value(data, "duration_minutes", "Duration", min_value=1, max_value=600)
    start_at = parse_iso(data.get("start_at"), "start_at")
    end_at = parse_iso(data.get("end_at"), "end_at")
    now = utcnow()
    if start_at >= end_at:
        raise APIError("The end date and time must be after the start date and time.", 400,
                       "validation_error", {"field": "end_at"})
    if end_at <= now:
        raise APIError("The end date and time must be in the future.", 400, "validation_error",
                       {"field": "end_at"})
    show_results = bool_value(data, "show_results", True)
    allow_multiple = bool_value(data, "allow_multiple_attempts", False)

    raw_questions = data.get("questions")
    if raw_questions is None:
        raw_questions = []
    if not isinstance(raw_questions, list):
        raise APIError("Questions must be a list.", 400, "validation_error", {"field": "questions"})
    if len(raw_questions) > LIMITS["max_assessment_questions"]:
        raise APIError(f"An assessment can have at most {LIMITS['max_assessment_questions']} questions.",
                       400, "validation_error", {"field": "questions"})
    questions = [normalize_question(q, i + 1) for i, q in enumerate(raw_questions)]

    assessment.title = title
    assessment.subject = subject
    assessment.description = description
    assessment.instructions = instructions
    assessment.duration_minutes = duration
    assessment.start_at = start_at
    assessment.end_at = end_at
    assessment.show_results = show_results
    assessment.allow_multiple_attempts = allow_multiple
    assessment.total_marks = float(sum(q["marks"] for q in questions))

    # Replace the question paper (only drafts reach here, so no attempts reference the old rows).
    if assessment.id is not None:
        for old in list(assessment.questions):
            db.session.delete(old)
        db.session.flush()
        assessment.questions.clear()
    for idx, q in enumerate(questions):
        assessment.questions.append(AssessmentQuestion(order_index=idx, **q))


def generate_unique_access_code() -> str:
    from ..models import Assessment

    for _ in range(25):
        code = "".join(secrets.choice(CODE_ALPHABET) for _ in range(CODE_LENGTH))
        if Assessment.query.filter_by(access_code=code).first() is None:
            return code
    raise APIError("Could not generate a unique access code. Please try again.", 500, "code_generation_failed")
