"""Unit tests for scoring helpers and the fallback grader."""
from __future__ import annotations

from backend.services.grading import heuristic_grade, round_to_half


def test_round_to_half():
    assert round_to_half(1.2) == 1.0
    assert round_to_half(1.26) == 1.5
    assert round_to_half(2.75) == 3.0
    assert round_to_half(0.0) == 0.0


def test_heuristic_grade_cases():
    key_points = ["Place value system", "Concept of zero", "Modern applications"]
    model = "Place value and zero are key ideas with modern applications."

    marks, feedback = heuristic_grade("", model, key_points, 10)
    assert marks == 0.0 and "No assessable content" in feedback

    marks, _ = heuristic_grade("zzz qqq", model, key_points, 10)
    assert marks == 0.0

    full = "The place value system, the concept of zero and modern applications are all important."
    marks, feedback = heuristic_grade(full, model, key_points, 10)
    assert marks == 8.0  # 100% coverage capped at 80% for keyword matching
    assert "100%" in feedback

    partial = "Place value system matters, and the concept of zero too."
    marks, _ = heuristic_grade(partial, model, key_points, 10)
    assert 0.0 < marks < 8.0

    # never exceeds max marks, works without key points
    marks, _ = heuristic_grade("Place value and zero with modern applications", "", [], 2)
    assert 0.0 <= marks <= 2.0
    marks, _ = heuristic_grade("anything at all here", "", [], 5)
    assert marks == 0.0
