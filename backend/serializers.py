"""Serializers that shape DB rows into API payloads (explicit field whitelists)."""
from __future__ import annotations

from .utils import to_iso


def question_set_summary(qs, include_config: bool = False) -> dict:
    questions = (qs.content or {}).get("questions", [])
    summary = (qs.content or {}).get("summary", {})
    data = {
        "id": qs.id,
        "kind": qs.kind,
        "title": qs.title,
        "subject": qs.subject,
        "topic": qs.topic,
        "subtopic": qs.subtopic,
        "unit": qs.unit,
        "is_saved": bool(qs.is_saved),
        "question_count": summary.get("total_questions", len(questions)),
        "total_marks": summary.get("total_marks"),
        "created_at": to_iso(qs.created_at),
        "updated_at": to_iso(qs.updated_at),
    }
    if include_config:
        data["config"] = qs.config
        data["summary"] = summary
    return data


def question_set_full(qs) -> dict:
    data = question_set_summary(qs, include_config=True)
    data["content"] = qs.content
    return data


def diagram_summary(d) -> dict:
    nodes = (d.data or {}).get("nodes", [])
    edges = (d.data or {}).get("edges", [])
    return {
        "id": d.id,
        "kind": d.kind,
        "title": d.title,
        "subject": d.subject,
        "topic": d.topic,
        "is_saved": bool(d.is_saved),
        "node_count": len(nodes),
        "edge_count": len(edges),
        "layout": (d.data or {}).get("layout"),
        "created_at": to_iso(d.created_at),
        "updated_at": to_iso(d.updated_at),
    }


def diagram_full(d) -> dict:
    data = diagram_summary(d)
    data["data"] = d.data
    data["source_excerpt"] = (d.source_excerpt or "")[:300]
    return data


def assessment_question_dict(q, include_answer: bool = True) -> dict:
    data = {
        "id": q.id,
        "order_index": q.order_index,
        "question_type": q.question_type,
        "question_text": q.question_text,
        "options": q.options or [],
        "marks": q.marks,
        "bloom_level": q.bloom_level,
        "difficulty": q.difficulty,
    }
    if include_answer:
        data.update({
            "correct_option": q.correct_option,
            "model_answer": q.model_answer or "",
            "key_points": q.key_points or [],
            "explanation": q.explanation or "",
        })
    return data


def _format_code(code):
    return f"{code[:4]}-{code[4:]}" if code and len(code) == 8 else code


def assessment_summary(a, stats: dict | None = None) -> dict:
    data = {
        "id": a.id,
        "title": a.title,
        "subject": a.subject,
        "status": a.status,
        "access_code": _format_code(a.access_code),
        "duration_minutes": a.duration_minutes,
        "total_marks": a.total_marks,
        "question_count": len(a.questions),
        "start_at": to_iso(a.start_at),
        "end_at": to_iso(a.end_at),
        "show_results": bool(a.show_results),
        "allow_multiple_attempts": bool(a.allow_multiple_attempts),
        "created_at": to_iso(a.created_at),
        "published_at": to_iso(a.published_at),
    }
    if stats is not None:
        data["stats"] = stats
    return data


def assessment_full(a, stats: dict | None = None, include_questions: bool = True) -> dict:
    data = assessment_summary(a, stats)
    data.update({
        "description": a.description,
        "instructions": a.instructions,
        "updated_at": to_iso(a.updated_at),
    })
    if include_questions:
        data["questions"] = [assessment_question_dict(q) for q in a.questions]
    return data


def assessment_student_view(a) -> dict:
    """What a student may see before starting (never includes questions or answers)."""
    return {
        "id": a.id,
        "title": a.title,
        "subject": a.subject,
        "description": a.description,
        "instructions": a.instructions,
        "duration_minutes": a.duration_minutes,
        "total_marks": a.total_marks,
        "question_count": len(a.questions),
        "start_at": to_iso(a.start_at),
        "end_at": to_iso(a.end_at),
        "show_results": bool(a.show_results),
        "allow_multiple_attempts": bool(a.allow_multiple_attempts),
    }
