"""Staff assessment creator, management, and privacy-safe results endpoints."""
from __future__ import annotations

from datetime import timedelta

from flask import Blueprint, current_app, g, jsonify, request

from ..ai.service import build_summary, generate_questions
from ..errors import APIError
from ..extensions import db
from ..models import Assessment
from ..security import check_rate_limit, staff_required
from ..serializers import assessment_full, assessment_summary
from ..services.assessment_service import (
    apply_assessment_payload,
    generate_unique_access_code,
)
from ..services.generation_config import normalize_config
from ..services.results import assessment_stats, staff_participant_rows
from ..utils import json_body, utcnow

assessments_staff_bp = Blueprint("assessments_staff", __name__, url_prefix="/api/staff")

VALID_STATUSES = ("draft", "published", "closed")


def _get_owned_assessment(assessment_id: int) -> Assessment:
    assessment = Assessment.query.filter_by(id=assessment_id, staff_id=g.user.id).first()
    if assessment is None:
        raise APIError("Assessment not found.", 404, "not_found")
    return assessment


# --------------------------------------------------------------------------
# AI draft questions for the assessment creator
# --------------------------------------------------------------------------
@assessments_staff_bp.post("/assessments/ai-questions")
@staff_required
def generate_assessment_questions():
    data = json_body()
    config = normalize_config("bank", data)
    check_rate_limit("ai", int(current_app.config["AI_RATE_LIMIT_PER_10MIN"]))
    questions = generate_questions(config)
    return jsonify({"questions": questions, "summary": build_summary(config, questions)})


# --------------------------------------------------------------------------
# CRUD
# --------------------------------------------------------------------------
@assessments_staff_bp.post("/assessments")
@staff_required
def create_assessment():
    data = json_body()
    now = utcnow()
    assessment = Assessment(
        staff_id=g.user.id, title="", subject="", description="", instructions="",
        duration_minutes=1, start_at=now, end_at=now + timedelta(hours=1), total_marks=0.0,
        status="draft", show_results=True, allow_multiple_attempts=False,
    )
    db.session.add(assessment)
    apply_assessment_payload(assessment, data)
    db.session.commit()
    return jsonify({"assessment": assessment_full(assessment, assessment_stats(assessment))}), 201


@assessments_staff_bp.get("/assessments")
@staff_required
def list_assessments():
    query = Assessment.query.filter_by(staff_id=g.user.id)
    status = request.args.get("status")
    if status:
        if status not in VALID_STATUSES:
            raise APIError("Unknown status filter.", 400, "validation_error")
        query = query.filter(Assessment.status == status)
    items = query.order_by(Assessment.created_at.desc(), Assessment.id.desc()).all()
    return jsonify({
        "items": [assessment_summary(a, assessment_stats(a)) for a in items],
        "total": len(items),
    })


@assessments_staff_bp.get("/assessments/<int:assessment_id>")
@staff_required
def get_assessment(assessment_id: int):
    assessment = _get_owned_assessment(assessment_id)
    return jsonify({
        "assessment": assessment_full(assessment, assessment_stats(assessment)),
        "stats": assessment_stats(assessment),
    })


@assessments_staff_bp.put("/assessments/<int:assessment_id>")
@staff_required
def update_assessment(assessment_id: int):
    assessment = _get_owned_assessment(assessment_id)
    if assessment.status != "draft":
        raise APIError(
            "Only draft assessments can be edited. Published assessments keep their question paper "
            "unchanged so student results stay valid.", 409, "invalid_state")
    apply_assessment_payload(assessment, json_body())
    db.session.commit()
    return jsonify({"assessment": assessment_full(assessment, assessment_stats(assessment))})


@assessments_staff_bp.delete("/assessments/<int:assessment_id>")
@staff_required
def delete_assessment(assessment_id: int):
    assessment = _get_owned_assessment(assessment_id)
    if assessment.status != "draft":
        raise APIError("Published assessments cannot be deleted because students may have attempted them. "
                       "Close the assessment instead.", 409, "invalid_state")
    db.session.delete(assessment)
    db.session.commit()
    return jsonify({"ok": True})


# --------------------------------------------------------------------------
# Lifecycle
# --------------------------------------------------------------------------
@assessments_staff_bp.post("/assessments/<int:assessment_id>/publish")
@staff_required
def publish_assessment(assessment_id: int):
    assessment = _get_owned_assessment(assessment_id)
    if assessment.status != "draft":
        raise APIError("This assessment has already been published.", 409, "invalid_state")
    if not assessment.questions:
        raise APIError("Add at least one question before publishing.", 400, "validation_error")
    now = utcnow()
    if assessment.end_at <= now:
        raise APIError("The end date and time have already passed. Update the schedule and save the draft "
                       "before publishing.", 400, "validation_error")
    if assessment.start_at >= assessment.end_at:
        raise APIError("The end date and time must be after the start date and time.", 400, "validation_error")
    assessment.total_marks = float(sum(q.marks for q in assessment.questions))
    assessment.access_code = generate_unique_access_code()
    assessment.status = "published"
    assessment.published_at = now
    db.session.commit()
    assessment = _get_owned_assessment(assessment_id)
    return jsonify({"assessment": assessment_full(assessment, assessment_stats(assessment))})


@assessments_staff_bp.post("/assessments/<int:assessment_id>/close")
@staff_required
def close_assessment(assessment_id: int):
    assessment = _get_owned_assessment(assessment_id)
    if assessment.status == "draft":
        raise APIError("A draft assessment is not published yet.", 409, "invalid_state")
    if assessment.status == "published":
        assessment.status = "closed"
        db.session.commit()
    return jsonify({"assessment": assessment_full(assessment, assessment_stats(assessment))})


@assessments_staff_bp.post("/assessments/<int:assessment_id>/reopen")
@staff_required
def reopen_assessment(assessment_id: int):
    assessment = _get_owned_assessment(assessment_id)
    if assessment.status == "draft":
        raise APIError("Publish the assessment first.", 409, "invalid_state")
    if assessment.status == "published":
        return jsonify({"assessment": assessment_full(assessment, assessment_stats(assessment))})
    if assessment.end_at <= utcnow():
        raise APIError("This assessment's end date has passed, so it cannot be reopened. Create a new "
                       "assessment with a new schedule instead.", 409, "window_closed")
    assessment.status = "published"
    db.session.commit()
    return jsonify({"assessment": assessment_full(assessment, assessment_stats(assessment))})


# --------------------------------------------------------------------------
# Results — PRIVACY: only attendance status and scores, never submitted answers
# --------------------------------------------------------------------------
@assessments_staff_bp.get("/assessments/<int:assessment_id>/results")
@staff_required
def assessment_results(assessment_id: int):
    assessment = _get_owned_assessment(assessment_id)
    return jsonify({
        "assessment": assessment_summary(assessment),
        "stats": assessment_stats(assessment),
        "participants": staff_participant_rows(assessment),
    })
