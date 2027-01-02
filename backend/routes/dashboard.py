"""Role-aware dashboard statistics (all figures are computed from the database)."""
from __future__ import annotations

from collections import Counter

from flask import Blueprint, g, jsonify

from ..config import BLOOM_LEVELS
from ..extensions import db
from ..models import Assessment, Attempt, Diagram, QuestionSet, User
from ..security import auth_required
from ..serializers import (
    assessment_summary,
    diagram_summary,
    question_set_summary,
)
from ..utils import round2, to_iso

dashboard_bp = Blueprint("dashboard", __name__, url_prefix="/api")


def _student_dashboard(user: User) -> dict:
    from ..services.grading import finalize_expired_attempts

    # Abandoned attempts past their deadline are finalized so statistics stay accurate.
    finalize_expired_attempts(user.id)
    sets_total = QuestionSet.query.filter_by(user_id=user.id).count()
    saved_questions = QuestionSet.query.filter_by(user_id=user.id, is_saved=True).count()
    diagrams_total = Diagram.query.filter_by(user_id=user.id).count()
    diagrams_saved = Diagram.query.filter_by(user_id=user.id, is_saved=True).count()

    attempts = (
        db.session.query(Attempt, Assessment)
        .join(Assessment, Attempt.assessment_id == Assessment.id)
        .filter(Attempt.student_id == user.id)
        .order_by(Attempt.started_at.desc())
        .all()
    )
    submitted = [(a, s) for a, s in attempts if a.status == "submitted"]
    visible_scores = [
        min(100.0, (a.score or 0) / s.total_marks * 100.0)
        for a, s in submitted
        if s.show_results and s.total_marks and a.score is not None
    ]
    average = round2(sum(visible_scores) / len(visible_scores)) if visible_scores else None

    recent_sets = (
        QuestionSet.query.filter_by(user_id=user.id)
        .order_by(QuestionSet.created_at.desc()).limit(6).all()
    )
    recent_diagrams = (
        Diagram.query.filter_by(user_id=user.id)
        .order_by(Diagram.created_at.desc()).limit(4).all()
    )

    kind_rows = (
        db.session.query(QuestionSet.kind, db.func.count(QuestionSet.id))
        .filter(QuestionSet.user_id == user.id).group_by(QuestionSet.kind).all()
    )
    kinds = {k: c for k, c in kind_rows}

    # Bloom coverage across the user's most recent 30 generated sets
    bloom_counter: Counter = Counter()
    recent_for_bloom = (
        QuestionSet.query.filter_by(user_id=user.id)
        .order_by(QuestionSet.created_at.desc()).limit(30).all()
    )
    for qs in recent_for_bloom:
        for q in (qs.content or {}).get("questions", []):
            level = q.get("bloom_level")
            if level in BLOOM_LEVELS:
                bloom_counter[level] += 1

    attempts_out = []
    for a, s in attempts[:6]:
        can_see = s.show_results or a.status != "submitted"
        attempts_out.append({
            "id": a.id,
            "assessment_id": s.id,
            "assessment_title": s.title,
            "subject": s.subject,
            "status": a.status,
            "score": a.score if can_see else None,
            "total_marks": s.total_marks,
            "percentage": round2(a.score / s.total_marks * 100.0) if (can_see and a.score is not None and s.total_marks) else None,
            "show_results": bool(s.show_results),
            "submitted_at": to_iso(a.submitted_at),
            "started_at": to_iso(a.started_at),
        })

    return {
        "role": "student",
        "stats": {
            "question_sets": sets_total,
            "saved_questions": saved_questions,
            "diagrams": diagrams_total,
            "saved_diagrams": diagrams_saved,
            "assessments_submitted": len(submitted),
            "assessments_in_progress": sum(1 for a, _ in attempts if a.status == "in_progress"),
            "average_score": average,
        },
        "kind_breakdown": kinds,
        "bloom_breakdown": {level: bloom_counter.get(level, 0) for level in BLOOM_LEVELS},
        "recent_sets": [question_set_summary(q) for q in recent_sets],
        "recent_diagrams": [diagram_summary(d) for d in recent_diagrams],
        "recent_attempts": attempts_out,
    }


def _staff_dashboard(user: User) -> dict:
    assessments = (
        Assessment.query.filter_by(staff_id=user.id).order_by(Assessment.created_at.desc()).all()
    )
    status_counts = Counter(a.status for a in assessments)

    from ..services.results import assessment_stats

    attended_students: set[int] = set()
    total_attended = 0
    percentages: list[float] = []
    recent_out = []
    for a in assessments:
        stats = assessment_stats(a)
        total_attended += stats["attended"]
        if stats["average_percentage"] is not None:
            percentages.append(stats["average_percentage"])
            for (sid,) in (
                db.session.query(Attempt.student_id)
                .filter(Attempt.assessment_id == a.id, Attempt.status == "submitted")
                .distinct().all()
            ):
                attended_students.add(sid)
    for a in assessments[:5]:
        recent_out.append(assessment_summary(a, assessment_stats(a)))

    diagrams_total = Diagram.query.filter_by(user_id=user.id).count()
    diagrams_saved = Diagram.query.filter_by(user_id=user.id, is_saved=True).count()
    recent_diagrams = (
        Diagram.query.filter_by(user_id=user.id).order_by(Diagram.created_at.desc()).limit(4).all()
    )

    return {
        "role": "staff",
        "stats": {
            "assessments_total": len(assessments),
            "assessments_published": status_counts.get("published", 0),
            "assessments_draft": status_counts.get("draft", 0),
            "assessments_closed": status_counts.get("closed", 0),
            "total_attended": total_attended,
            "unique_students": len(attended_students),
            "average_percentage": round2(sum(percentages) / len(percentages)) if percentages else None,
            "diagrams": diagrams_total,
            "saved_diagrams": diagrams_saved,
        },
        "recent_assessments": recent_out,
        "recent_diagrams": [diagram_summary(d) for d in recent_diagrams],
    }


@dashboard_bp.get("/dashboard")
@auth_required
def dashboard():
    if g.user.role == "staff":
        return jsonify(_staff_dashboard(g.user))
    return jsonify(_student_dashboard(g.user))
