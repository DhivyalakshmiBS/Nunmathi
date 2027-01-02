"""Staff-facing results and participation projections.

PRIVACY RULE (spec §11): staff may only see WHO attended, attendance status and SCORES.
This module is the only place that reads attempt data for staff, and it deliberately
queries only columns from ``attempts`` and ``users`` — it never touches
``AttemptAnswer`` rows, so submitted answers cannot leak through staff endpoints.
"""
from __future__ import annotations

from ..extensions import db
from ..models import Attempt, Assessment, User
from ..utils import round2, to_iso


def _aggregate_attempts(rows) -> dict:
    """rows: iterable of (student_id, status, score, submitted_at)."""
    by_student: dict[int, dict] = {}
    for student_id, status, score, submitted_at in rows:
        entry = by_student.setdefault(student_id, {
            "submitted": 0, "in_progress": 0, "best_score": None, "last_submitted_at": None,
        })
        if status == "submitted":
            entry["submitted"] += 1
            if score is not None and (entry["best_score"] is None or score > entry["best_score"]):
                entry["best_score"] = score
            if submitted_at is not None and (entry["last_submitted_at"] is None or submitted_at > entry["last_submitted_at"]):
                entry["last_submitted_at"] = submitted_at
        else:
            entry["in_progress"] += 1
    return by_student


def assessment_stats(assessment: Assessment) -> dict:
    """Aggregate participation statistics for one assessment (no per-student data)."""
    rows = (
        db.session.query(Attempt.student_id, Attempt.status, Attempt.score, Attempt.submitted_at)
        .filter(Attempt.assessment_id == assessment.id)
        .all()
    )
    by_student = _aggregate_attempts(rows)
    participants = len(by_student)
    attended = sum(1 for e in by_student.values() if e["submitted"] > 0)
    in_progress = participants - attended

    total_marks = float(assessment.total_marks or 0)
    percentages: list[float] = []
    if total_marks > 0:
        for e in by_student.values():
            if e["submitted"] > 0 and e["best_score"] is not None:
                percentages.append(round2(min(100.0, max(0.0, e["best_score"] / total_marks * 100.0))))

    average_percentage = round2(sum(percentages) / len(percentages)) if percentages else None
    return {
        "participants": participants,
        "attended": attended,
        "in_progress": in_progress,
        "completion_rate": round2(attended / participants * 100.0) if participants else 0.0,
        "average_percentage": average_percentage,
        "highest_percentage": round2(max(percentages)) if percentages else None,
        "lowest_percentage": round2(min(percentages)) if percentages else None,
        "total_marks": total_marks,
    }


def staff_participant_rows(assessment: Assessment) -> list[dict]:
    """Privacy-safe participant table for staff: name, id, status, score — nothing else."""
    rows = (
        db.session.query(Attempt.student_id, Attempt.status, Attempt.score, Attempt.submitted_at)
        .filter(Attempt.assessment_id == assessment.id)
        .all()
    )
    by_student = _aggregate_attempts(rows)
    if not by_student:
        return []
    # Only the columns needed for display are selected from users.
    users = (
        db.session.query(User.id, User.name, User.role)
        .filter(User.id.in_(list(by_student.keys())))
        .all()
    )
    total_marks = float(assessment.total_marks or 0)
    result = []
    for user_id, name, role in users:
        entry = by_student.get(user_id)
        if entry is None:
            continue
        attended = entry["submitted"] > 0
        best = entry["best_score"] if attended else None
        percentage = None
        if attended and best is not None and total_marks > 0:
            percentage = round2(min(100.0, max(0.0, best / total_marks * 100.0)))
        prefix = "STU" if role == "student" else "STF"
        result.append({
            "student_ref": f"{prefix}-{user_id:05d}",
            "student_name": name,
            "status": "Attended" if attended else "In Progress",
            "score": round2(best) if best is not None else None,
            "total_marks": total_marks,
            "percentage": percentage,
            "attempts": entry["submitted"],
            "submitted_at": to_iso(entry["last_submitted_at"]) if attended else None,
        })
    result.sort(key=lambda r: (r["status"] != "Attended", -(r["percentage"] if r["percentage"] is not None else -1), r["student_name"].lower()))
    return result
