"""Validation + normalization of question-generation configuration, and slot building.

A "slot" is one question to generate. Every slot carries its exact question type,
marks, Bloom's level and difficulty. Slots are derived so that the generated set
matches the requested distributions *exactly* (no silent re-balancing).
"""
from __future__ import annotations

import random

from flask import current_app

from ..config import BLOOM_LEVELS, DIFFICULTY_LEVELS, LIMITS, QUESTION_TYPES
from ..errors import APIError
from ..utils import int_value, optional_str, require_str

KINDS = ("mcq", "short", "long", "bank")
KIND_LABELS = {
    "mcq": "MCQ Set",
    "short": "Short Answer Set",
    "long": "Long Answer Set",
    "bank": "Custom Question Bank",
}


def _normalize_distribution(raw, levels: list[str], total: int, label: str, field: str) -> dict:
    if not isinstance(raw, dict):
        raise APIError(
            f"The {label} distribution is required. Provide a count for each level so they add up to {total}.",
            400, "validation_error", {"field": field})
    canonical = {lvl.lower(): lvl for lvl in levels}
    out = {lvl: 0 for lvl in levels}
    for key, value in raw.items():
        if not isinstance(key, str) or key.lower() not in canonical:
            raise APIError(
                f"Unknown {label} level '{key}'. Valid levels are: {', '.join(levels)}.",
                400, "validation_error", {"field": field})
        level = canonical[key.lower()]
        if isinstance(value, bool) or not isinstance(value, int) or value < 0:
            raise APIError(f"'{label}' counts must be whole numbers of 0 or more.", 400,
                           "validation_error", {"field": field})
        out[level] = value
    assigned = sum(out.values())
    if assigned != total:
        raise APIError(
            f"{label} distribution must add up to exactly {total} question(s), but it adds up to {assigned}.",
            400, "distribution_mismatch",
            {"field": field, "expected": total, "actual": assigned})
    return out


def _source_material(data: dict) -> tuple[str, int, bool]:
    raw = optional_str(data, "source_material", "Source study material",
                       max_len=LIMITS["max_source_chars"], strip=True)
    limit = int(current_app.config.get("AI_MAX_SOURCE_CHARS", 16000))
    truncated = len(raw) > limit
    kept = raw[:limit].rstrip() if truncated else raw
    return kept, len(raw), truncated


def normalize_config(kind: str, data: dict) -> dict:
    """Validate a generation request and return the canonical config stored in the DB."""
    if kind not in KINDS:
        raise APIError("Unknown generator type.", 404, "not_found")
    if not isinstance(data, dict):
        raise APIError("Generation settings must be an object.", 400, "validation_error")

    subject = require_str(data, "subject", "Subject", min_len=1, max_len=100)
    topic = require_str(data, "topic", "Topic", min_len=1, max_len=120)

    subtopic = ""
    unit = ""
    marks_per_question = None

    if kind == "bank":
        raw_categories = data.get("categories")
        if not isinstance(raw_categories, list) or not raw_categories:
            raise APIError("Add at least one question category to your question bank.", 400,
                           "validation_error", {"field": "categories"})
        if len(raw_categories) > LIMITS["max_bank_categories"]:
            raise APIError(f"A question bank can have at most {LIMITS['max_bank_categories']} categories.",
                           400, "validation_error", {"field": "categories"})
        categories = []
        for i, cat in enumerate(raw_categories):
            n = i + 1
            if not isinstance(cat, dict):
                raise APIError(f"Category {n} is invalid.", 400, "validation_error", {"field": "categories"})
            qtype = cat.get("question_type")
            if qtype not in QUESTION_TYPES:
                raise APIError(
                    f"Category {n}: question type must be one of mcq, short or long.", 400,
                    "validation_error", {"field": "categories"})
            marks = int_value(cat, "marks_per_question", f"Category {n} marks per question",
                              min_value=LIMITS["min_marks_per_question"],
                              max_value=LIMITS["max_marks_per_question"])
            count = int_value(cat, "count", f"Category {n} number of questions", min_value=1,
                              max_value=LIMITS["max_count_per_category"])
            categories.append({"question_type": qtype, "marks_per_question": marks, "count": count})
        total_questions = sum(c["count"] for c in categories)
        if total_questions > LIMITS["bank_max_questions"]:
            raise APIError(
                f"A question bank can contain at most {LIMITS['bank_max_questions']} questions "
                f"(your categories add up to {total_questions}).", 400, "validation_error",
                {"field": "categories"})
        total_marks = sum(c["marks_per_question"] * c["count"] for c in categories)
        if total_marks > LIMITS["max_total_marks"]:
            raise APIError(f"Total marks cannot exceed {LIMITS['max_total_marks']}.", 400,
                           "validation_error", {"field": "categories"})
        unit = optional_str(data, "unit", "Unit", max_len=100)
        subtopic = optional_str(data, "subtopic", "Subtopic", max_len=120)
    else:
        count = int_value(data, "count", "Number of questions", min_value=1,
                          max_value=LIMITS["standalone_max_questions"])
        default_marks = 1 if kind == "mcq" else None
        marks = int_value(data, "marks_per_question", "Marks per question",
                          min_value=LIMITS["min_marks_per_question"],
                          max_value=LIMITS["max_marks_per_question"], default=default_marks)
        subtopic = optional_str(data, "subtopic", "Subtopic", max_len=120)
        unit = optional_str(data, "unit", "Unit", max_len=100)
        categories = [{"question_type": kind, "marks_per_question": marks, "count": count}]
        total_questions = count
        total_marks = marks * count
        marks_per_question = marks

    bloom = _normalize_distribution(data.get("bloom"), BLOOM_LEVELS, total_questions,
                                    "Bloom's Taxonomy", "bloom")
    difficulty = _normalize_distribution(data.get("difficulty"), DIFFICULTY_LEVELS, total_questions,
                                         "Difficulty", "difficulty")
    source_material, source_chars, source_truncated = _source_material(data)

    return {
        "kind": kind,
        "subject": subject,
        "topic": topic,
        "subtopic": subtopic,
        "unit": unit,
        "categories": categories,
        "count": total_questions,
        "total_questions": total_questions,
        "total_marks": total_marks,
        "marks_per_question": marks_per_question,
        "bloom": bloom,
        "difficulty": difficulty,
        "source_material": source_material,
        "source_chars": source_chars,
        "source_truncated": source_truncated,
    }


def build_slots(config: dict, rng: random.Random | None = None) -> list[dict]:
    """Expand a config into per-question slots with exact marginal distributions.

    Bloom's levels and difficulties are shuffled independently across the question
    list, so both requested distributions hold exactly without coupling the two.
    """
    rng = rng or random.Random()
    items: list[dict] = []
    for cat in config["categories"]:
        for _ in range(cat["count"]):
            items.append({"question_type": cat["question_type"], "marks": cat["marks_per_question"]})

    blooms = [lvl for lvl in BLOOM_LEVELS for _ in range(int(config["bloom"].get(lvl, 0)))]
    diffs = [d for d in DIFFICULTY_LEVELS for _ in range(int(config["difficulty"].get(d, 0)))]
    if len(blooms) != len(items) or len(diffs) != len(items):
        raise APIError("The generation configuration is inconsistent. Please regenerate the settings.",
                       400, "validation_error")
    rng.shuffle(blooms)
    rng.shuffle(diffs)

    slots = []
    for i, item in enumerate(items):
        slots.append({
            "index": i + 1,
            "question_type": item["question_type"],
            "marks": item["marks"],
            "bloom_level": blooms[i],
            "difficulty": diffs[i],
        })
    return slots


def build_title(config: dict) -> str:
    title = f"{config['topic']} — {KIND_LABELS[config['kind']]}"
    return title[:157] + "…" if len(title) > 160 else title
