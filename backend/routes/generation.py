"""Question generation, saved question sets, history and downloads."""
from __future__ import annotations

import io

from flask import Blueprint, current_app, g, jsonify, request, send_file

from ..ai.service import build_content, generate_questions
from ..errors import APIError
from ..extensions import db
from ..models import QuestionSet
from ..security import auth_required, check_rate_limit, student_required
from ..serializers import question_set_full, question_set_summary
from ..services.exports import render_question_set
from ..services.generation_config import (
    KINDS,
    build_title,
    normalize_config,
)
from ..utils import bool_value, int_value, json_body, optional_str, require_str, slugify

generation_bp = Blueprint("generation", __name__, url_prefix="/api")


@generation_bp.get("/ai/status")
@auth_required
def ai_status():
    ai = current_app.extensions["ai"]
    return jsonify({
        "ai": ai.describe(),
        "max_source_chars": current_app.config["AI_MAX_SOURCE_CHARS"],
        "rate_limit_per_10min": current_app.config["AI_RATE_LIMIT_PER_10MIN"],
    })


def _get_owned_set(set_id: int) -> QuestionSet:
    qs = QuestionSet.query.filter_by(id=set_id, user_id=g.user.id).first()
    if qs is None:
        raise APIError("Question set not found.", 404, "not_found")
    return qs


def _create_set(config: dict, questions: list[dict]) -> QuestionSet:
    qs = QuestionSet(
        user_id=g.user.id,
        kind=config["kind"],
        title=build_title(config),
        subject=config["subject"],
        topic=config["topic"],
        subtopic=config.get("subtopic") or "",
        unit=config.get("unit") or "",
        config=config,
        content=build_content(config, questions),
        is_saved=False,
    )
    db.session.add(qs)
    db.session.commit()
    return qs


@generation_bp.post("/generate/<kind>")
@student_required
def generate(kind: str):
    if kind not in KINDS:
        raise APIError("Unknown generator type.", 404, "not_found")
    config = normalize_config(kind, json_body())
    check_rate_limit("ai", int(current_app.config["AI_RATE_LIMIT_PER_10MIN"]))
    questions = generate_questions(config)
    qs = _create_set(config, questions)
    return jsonify({"question_set": question_set_full(qs)}), 201


@generation_bp.get("/question-sets")
@student_required
def list_question_sets():
    query = QuestionSet.query.filter_by(user_id=g.user.id)
    kind = request.args.get("kind")
    if kind:
        if kind not in KINDS:
            raise APIError("Unknown generator type.", 400, "validation_error")
        query = query.filter(QuestionSet.kind == kind)
    saved = request.args.get("saved")
    if saved in ("0", "1"):
        query = query.filter(QuestionSet.is_saved.is_(saved == "1"))
    limit = max(1, min(200, int(request.args.get("limit", 100) or 100)))
    offset = max(0, int(request.args.get("offset", 0) or 0))
    total = query.count()
    items = query.order_by(QuestionSet.created_at.desc(), QuestionSet.id.desc()).offset(offset).limit(limit).all()
    return jsonify({"items": [question_set_summary(q, include_config=True) for q in items], "total": total})


@generation_bp.get("/question-sets/<int:set_id>")
@student_required
def get_question_set(set_id: int):
    return jsonify({"question_set": question_set_full(_get_owned_set(set_id))})


@generation_bp.patch("/question-sets/<int:set_id>")
@student_required
def update_question_set(set_id: int):
    qs = _get_owned_set(set_id)
    data = json_body()
    changed = False
    if "is_saved" in data:
        qs.is_saved = bool_value(data, "is_saved")
        changed = True
    if "title" in data:
        qs.title = require_str(data, "title", "Title", min_len=1, max_len=160)
        changed = True
    if not changed:
        raise APIError("Nothing to update. Provide 'is_saved' and/or 'title'.", 400, "validation_error")
    db.session.commit()
    return jsonify({"question_set": question_set_full(qs)})


@generation_bp.delete("/question-sets/<int:set_id>")
@student_required
def delete_question_set(set_id: int):
    qs = _get_owned_set(set_id)
    db.session.delete(qs)
    db.session.commit()
    return jsonify({"ok": True})


@generation_bp.post("/question-sets/<int:set_id>/regenerate")
@student_required
def regenerate_question_set(set_id: int):
    old = _get_owned_set(set_id)
    # Re-validate the stored configuration so regenerated sets honour it exactly.
    config = normalize_config(old.kind, old.config or {})
    check_rate_limit("ai", int(current_app.config["AI_RATE_LIMIT_PER_10MIN"]))
    questions = generate_questions(config)
    qs = _create_set(config, questions)
    if old.title and old.title != build_title(config):
        qs.title = old.title
        db.session.commit()
    return jsonify({"question_set": question_set_full(qs)}), 201


@generation_bp.get("/question-sets/<int:set_id>/export")
@student_required
def export_question_set(set_id: int):
    qs = _get_owned_set(set_id)
    fmt = (request.args.get("format") or "pdf").lower()
    if fmt not in ("pdf", "docx", "txt", "json"):
        raise APIError("Unsupported export format. Choose pdf, docx, txt or json.", 400, "validation_error")
    include_answers = request.args.get("answers", "1") != "0"
    try:
        data, mimetype, ext = render_question_set(qs, fmt, include_answers)
    except Exception as exc:  # pragma: no cover - defensive
        current_app.logger.exception("Export failed for set %s: %s", set_id, exc)
        raise APIError("The download could not be generated. Please try again.", 500, "export_failed")
    filename = f"nunmathi-{qs.kind}-{slugify(qs.topic, 'set')}-{qs.id}.{ext}"
    return send_file(io.BytesIO(data), mimetype=mimetype, as_attachment=True, download_name=filename)
