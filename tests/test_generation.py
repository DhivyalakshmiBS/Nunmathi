"""Phases 3-5 tests: all four generators, Bloom/difficulty exactness, validation, exports."""
from __future__ import annotations

import io
import json

import pytest

from backend import create_app
from backend.ai.gemini import AIError
from tests.conftest import Actor, bank_config, long_config, mcq_config, short_config


def _assert_exact_distribution(qs: dict, bloom: dict, difficulty: dict):
    questions = qs["content"]["questions"]
    summary = qs["content"]["summary"]
    for level, count in bloom.items():
        actual = sum(1 for q in questions if q["bloom_level"] == level)
        assert actual == count, f"bloom {level}: expected {count}, got {actual}"
        assert summary["bloom_distribution"][level] == count
    for level, count in difficulty.items():
        actual = sum(1 for q in questions if q["difficulty"] == level)
        assert actual == count, f"difficulty {level}: expected {count}, got {actual}"
        assert summary["difficulty_distribution"][level] == count
    assert summary["verified"] is True


# ---------------------------------------------------------------------------
# MCQ
# ---------------------------------------------------------------------------
def test_mcq_generation_exact_and_structured(student):
    r = student.post("/api/generate/mcq", json=mcq_config())
    assert r.status_code == 201
    qs = r.get_json()["question_set"]
    assert qs["kind"] == "mcq"
    questions = qs["content"]["questions"]
    assert len(questions) == 4
    assert [q["number"] for q in questions] == [1, 2, 3, 4]
    for q in questions:
        assert q["question_type"] == "mcq"
        assert len(q["options"]) == 4 and len(set(q["options"])) == 4
        assert q["correct_index"] in (0, 1, 2, 3)
        assert q["answer"] == q["options"][q["correct_index"]]
        assert q["explanation"]
        assert q["marks"] == 1
    assert len({q["question"] for q in questions}) == 4
    _assert_exact_distribution(qs, {"Remember": 1, "Understand": 1, "Apply": 1, "Analyze": 1},
                               {"easy": 2, "medium": 1, "hard": 1})
    assert qs["content"]["summary"]["total_marks"] == 4
    assert all(q["bloom_level"] != "Create" for q in questions)


def test_bloom_and_difficulty_are_independent(student):
    cfg = mcq_config(
        count=3,
        bloom={"Remember": 2, "Evaluate": 1},
        difficulty={"hard": 2, "easy": 1},
    )
    r = student.post("/api/generate/mcq", json=cfg)
    assert r.status_code == 201
    qs = r.get_json()["question_set"]
    _assert_exact_distribution(qs, {"Remember": 2, "Evaluate": 1}, {"hard": 2, "easy": 1})
    combos = {(q["bloom_level"], q["difficulty"]) for q in qs["content"]["questions"]}
    # Remember+hard and Evaluate+easy must be allowed - no fixed Bloom<->difficulty mapping
    assert ("Remember", "hard") in combos
    assert ("Evaluate", "easy") in combos or ("Evaluate", "hard") in combos


def test_single_level_and_single_difficulty_only(student):
    cfg = mcq_config(count=2, bloom={"Apply": 2}, difficulty={"medium": 2})
    r = student.post("/api/generate/mcq", json=cfg)
    assert r.status_code == 201
    for q in r.get_json()["question_set"]["content"]["questions"]:
        assert q["bloom_level"] == "Apply" and q["difficulty"] == "medium"


# ---------------------------------------------------------------------------
# Short answer
# ---------------------------------------------------------------------------
def test_short_answer_generation_with_marks(student):
    r = student.post("/api/generate/short", json=short_config(marks_per_question=2))
    assert r.status_code == 201
    qs = r.get_json()["question_set"]
    questions = qs["content"]["questions"]
    assert len(questions) == 3
    for q in questions:
        assert q["question_type"] == "short"
        assert q["marks"] == 2
        assert q["answer"] and q["explanation"] and q["key_points"]
        assert q["options"] == [] and q["correct_index"] is None
    assert qs["content"]["summary"]["total_marks"] == 6
    _assert_exact_distribution(qs, {"Understand": 1, "Apply": 1, "Analyze": 1},
                               {"easy": 1, "medium": 1, "hard": 1})


@pytest.mark.parametrize("marks", [1, 2, 3, 5, 8])
def test_short_answer_custom_marks(student, marks):
    r = student.post("/api/generate/short", json=short_config(
        count=1, marks_per_question=marks, bloom={"Apply": 1}, difficulty={"medium": 1}))
    assert r.status_code == 201
    qs = r.get_json()["question_set"]
    assert qs["content"]["questions"][0]["marks"] == marks
    assert qs["content"]["summary"]["total_marks"] == marks


# ---------------------------------------------------------------------------
# Long answer
# ---------------------------------------------------------------------------
@pytest.mark.parametrize("marks", [5, 10, 13, 7])
def test_long_answer_custom_marks(student, marks):
    cfg = long_config(count=2, marks_per_question=marks,
                      bloom={"Create": 1, "Evaluate": 1}, difficulty={"hard": 2})
    r = student.post("/api/generate/long", json=cfg)
    assert r.status_code == 201
    qs = r.get_json()["question_set"]
    questions = qs["content"]["questions"]
    assert len(questions) == 2
    for q in questions:
        assert q["question_type"] == "long"
        assert q["marks"] == marks
        assert q["answer"] and len(q["key_points"]) >= 3 and q["explanation"]
        assert q["options"] == [] and q["correct_index"] is None
    assert qs["content"]["summary"]["total_marks"] == marks * 2
    _assert_exact_distribution(qs, {"Create": 1, "Evaluate": 1}, {"hard": 2})


# ---------------------------------------------------------------------------
# Custom question bank
# ---------------------------------------------------------------------------
def test_bank_generation_matches_custom_configuration(student):
    r = student.post("/api/generate/bank", json=bank_config())
    assert r.status_code == 201
    qs = r.get_json()["question_set"]
    questions = qs["content"]["questions"]
    assert len(questions) == 6
    assert [q["number"] for q in questions] == [1, 2, 3, 4, 5, 6]
    combo = [(q["question_type"], q["marks"]) for q in questions]
    assert combo == [("mcq", 1)] * 3 + [("short", 2)] * 2 + [("long", 10)] * 1
    summary = qs["content"]["summary"]
    assert summary["total_questions"] == 6
    assert summary["total_marks"] == 3 * 1 + 2 * 2 + 1 * 10
    assert summary["categories"] == [
        {"question_type": "mcq", "marks_per_question": 1, "count": 3, "subtotal_marks": 3},
        {"question_type": "short", "marks_per_question": 2, "count": 2, "subtotal_marks": 4},
        {"question_type": "long", "marks_per_question": 10, "count": 1, "subtotal_marks": 10},
    ]
    _assert_exact_distribution(qs, {lvl: 1 for lvl in ["Remember", "Understand", "Apply", "Analyze", "Evaluate", "Create"]},
                               {"easy": 2, "medium": 2, "hard": 2})
    assert qs["unit"] == "Periodic Table"


def test_bank_changed_numbers_are_honoured_exactly(student):
    cfg = bank_config(
        categories=[
            {"question_type": "mcq", "marks_per_question": 1, "count": 5},
            {"question_type": "short", "marks_per_question": 3, "count": 2},
            {"question_type": "long", "marks_per_question": 13, "count": 2},
        ],
        bloom={"Remember": 3, "Understand": 2, "Apply": 2, "Evaluate": 2},
        difficulty={"easy": 3, "medium": 4, "hard": 2},
    )
    r = student.post("/api/generate/bank", json=cfg)
    assert r.status_code == 201
    qs = r.get_json()["question_set"]
    questions = qs["content"]["questions"]
    assert len(questions) == 9
    assert sum(q["marks"] for q in questions) == 5 + 6 + 26
    assert [q["marks"] for q in questions] == [1] * 5 + [3] * 2 + [13] * 2
    _assert_exact_distribution(qs, {"Remember": 3, "Understand": 2, "Apply": 2, "Evaluate": 2},
                               {"easy": 3, "medium": 4, "hard": 2})


def test_bank_allows_duplicate_categories(student):
    cfg = bank_config(
        categories=[
            {"question_type": "mcq", "marks_per_question": 1, "count": 2},
            {"question_type": "mcq", "marks_per_question": 1, "count": 1},
        ],
        bloom={"Remember": 3}, difficulty={"easy": 3},
    )
    r = student.post("/api/generate/bank", json=cfg)
    assert r.status_code == 201
    questions = r.get_json()["question_set"]["content"]["questions"]
    assert [(q["question_type"], q["marks"]) for q in questions] == [("mcq", 1)] * 3


# ---------------------------------------------------------------------------
# Configuration validation
# ---------------------------------------------------------------------------
@pytest.mark.parametrize("kind,overrides,code", [
    ("mcq", {"bloom": {"Remember": 2}}, "distribution_mismatch"),
    ("mcq", {"difficulty": {"easy": 3, "medium": 2}}, "distribution_mismatch"),
    ("mcq", {"bloom": {"Remember": 1, "Understand": 1, "Apply": 1, "Analyze": 1, "Bogus": 0}}, "validation_error"),
    ("mcq", {"bloom": {"Remember": 1.5, "Understand": 1, "Apply": 1, "Analyze": 0.5}}, "validation_error"),
    ("mcq", {"count": 0, "bloom": {}, "difficulty": {}}, "validation_error"),
    ("mcq", {"count": True}, "validation_error"),
    ("mcq", {"count": 26, "bloom": {"Remember": 26}, "difficulty": {"easy": 26}}, "validation_error"),
    ("short", {"marks_per_question": None}, "validation_error"),
    ("short", {"marks_per_question": 0}, "validation_error"),
    ("short", {"marks_per_question": 101}, "validation_error"),
    ("long", {"marks_per_question": "10"}, "validation_error"),
    ("mcq", {"subject": ""}, "validation_error"),
    ("mcq", {"topic": ""}, "validation_error"),
    ("bank", {"categories": []}, "validation_error"),
    ("bank", {"categories": [{"question_type": "essay", "marks_per_question": 1, "count": 1}]}, "validation_error"),
    ("bank", {"categories": [{"question_type": "mcq", "marks_per_question": 1, "count": 0}]}, "validation_error"),
    ("bank", {"categories": [{"question_type": "mcq", "marks_per_question": 1, "count": 10}] * 6,
              "bloom": {"Remember": 60}, "difficulty": {"easy": 60}}, "validation_error"),
    ("bank", {"bloom": {"Remember": 5}}, "distribution_mismatch"),
    ("bank", {"difficulty": {"easy": 1, "medium": 1, "hard": 1}}, "distribution_mismatch"),
])
def test_invalid_configuration_rejected(student, kind, overrides, code):
    base = {"mcq": mcq_config, "short": short_config, "long": long_config, "bank": bank_config}[kind]()
    cfg = {**base, **overrides}
    r = student.post(f"/api/generate/{kind}", json=cfg)
    assert r.status_code == 400, (kind, overrides, r.status_code, r.get_json())
    assert r.get_json()["error"]["code"] == code


def test_unknown_generator_returns_404(student):
    assert student.post("/api/generate/essay", json={}).status_code == 404


def test_source_material_is_bounded(student):
    long_source = ("Photosynthesis converts light energy. " * 600).strip()  # > 16000 chars
    r = student.post("/api/generate/mcq", json=mcq_config(source_material=long_source))
    assert r.status_code == 201
    config = r.get_json()["question_set"]["config"]
    assert len(config["source_material"]) == 16000
    assert config["source_truncated"] is True
    assert config["source_chars"] == len(long_source)


# ---------------------------------------------------------------------------
# Regenerate / save / rename / list / delete
# ---------------------------------------------------------------------------
def test_regenerate_creates_new_set_with_same_config(student, fake_ai):
    r = student.post("/api/generate/short", json=short_config())
    original = r.get_json()["question_set"]
    r = student.post(f"/api/question-sets/{original['id']}/regenerate")
    assert r.status_code == 201
    fresh = r.get_json()["question_set"]
    assert fresh["id"] != original["id"]
    assert fresh["config"] == original["config"]
    assert fresh["content"]["summary"]["bloom_distribution"] == original["content"]["summary"]["bloom_distribution"]
    assert fresh["content"]["summary"]["difficulty_distribution"] == original["content"]["summary"]["difficulty_distribution"]
    assert fresh["content"]["questions"][0]["question"] != original["content"]["questions"][0]["question"]
    assert student.get("/api/question-sets").get_json()["total"] == 2


def test_save_rename_filter_and_delete(student):
    r = student.post("/api/generate/mcq", json=mcq_config())
    sid = r.get_json()["question_set"]["id"]
    assert r.get_json()["question_set"]["is_saved"] is False

    r = student.patch(f"/api/question-sets/{sid}", json={"is_saved": True})
    assert r.status_code == 200 and r.get_json()["question_set"]["is_saved"] is True
    r = student.patch(f"/api/question-sets/{sid}", json={"title": "My Biology Drill"})
    assert r.status_code == 200 and r.get_json()["question_set"]["title"] == "My Biology Drill"
    r = student.patch(f"/api/question-sets/{sid}", json={"title": "   "})
    assert r.status_code == 400

    saved_list = student.get("/api/question-sets?saved=1").get_json()
    assert saved_list["total"] == 1 and saved_list["items"][0]["title"] == "My Biology Drill"
    assert student.get("/api/question-sets?saved=0").get_json()["total"] == 0
    assert student.get("/api/question-sets?kind=mcq").get_json()["total"] == 1
    assert student.get("/api/question-sets?kind=long").get_json()["total"] == 0

    assert student.delete(f"/api/question-sets/{sid}").status_code == 200
    assert student.get(f"/api/question-sets/{sid}").status_code == 404
    assert student.get("/api/question-sets").get_json()["total"] == 0


# ---------------------------------------------------------------------------
# Downloads
# ---------------------------------------------------------------------------
def test_exports_pdf_docx_txt_json(student):
    r = student.post("/api/generate/bank", json=bank_config())
    qs = r.get_json()["question_set"]
    sid = qs["id"]

    pdf = student.get(f"/api/question-sets/{sid}/export?format=pdf")
    assert pdf.status_code == 200
    assert pdf.data[:5] == b"%PDF-"
    assert len(pdf.data) > 8000
    assert "attachment" in pdf.headers["Content-Disposition"]
    assert ".pdf" in pdf.headers["Content-Disposition"]

    docx = student.get(f"/api/question-sets/{sid}/export?format=docx")
    assert docx.status_code == 200
    assert docx.data[:2] == b"PK"
    assert len(docx.data) > 8000

    txt = student.get(f"/api/question-sets/{sid}/export?format=txt&answers=1")
    assert txt.status_code == 200
    text = txt.data.decode("utf-8")
    assert "NUNMATHI" in text
    assert qs["content"]["questions"][0]["question"] in text
    assert "Answer:" in text and "Explanation:" in text

    txt_no_answers = student.get(f"/api/question-sets/{sid}/export?format=txt&answers=0")
    text_no = txt_no_answers.data.decode("utf-8")
    assert "Answer:" not in text_no and "Explanation:" not in text_no
    assert qs["content"]["questions"][0]["question"] in text_no

    js = student.get(f"/api/question-sets/{sid}/export?format=json")
    parsed = json.loads(js.data)
    assert parsed["kind"] == "bank"
    assert parsed["content"]["summary"]["total_marks"] == 17
    assert len(parsed["content"]["questions"]) == 6

    assert student.get(f"/api/question-sets/{sid}/export?format=exe").status_code == 400


# ---------------------------------------------------------------------------
# AI failures and corrective retries
# ---------------------------------------------------------------------------
def test_ai_failure_returns_clear_error_and_stores_nothing(student, fake_ai):
    fake_ai.fail_tasks.add("questions:mcq")
    r = student.post("/api/generate/mcq", json=mcq_config())
    assert r.status_code == 503
    body = r.get_json()
    assert body["error"]["code"] == "ai_unavailable"
    assert "Simulated AI failure" in body["error"]["message"]
    assert student.get("/api/question-sets").get_json()["total"] == 0

    fake_ai.fail_tasks_exc["questions:mcq"] = AIError("Rate limited by provider.", "ai_rate_limited", 429)
    r = student.post("/api/generate/mcq", json=mcq_config())
    assert r.status_code == 429 and r.get_json()["error"]["code"] == "ai_rate_limited"


def test_invalid_ai_output_is_retried_with_feedback(student, fake_ai):
    # first response is malformed JSON -> retried -> second response valid
    fake_ai.invalid_tasks["questions:short"] = 1
    r = student.post("/api/generate/short", json=short_config(count=1, bloom={"Apply": 1}, difficulty={"easy": 1}))
    assert r.status_code == 201
    assert fake_ai.calls.count("questions:short") == 2


def test_wrong_bloom_echo_is_retried_and_finally_rejected(student, fake_ai):
    fake_ai.mismatch_tasks["questions:mcq"] = 1
    r = student.post("/api/generate/mcq", json=mcq_config(count=1, bloom={"Analyze": 1}, difficulty={"hard": 1}))
    assert r.status_code == 201
    assert r.get_json()["question_set"]["content"]["questions"][0]["bloom_level"] == "Analyze"
    assert fake_ai.calls.count("questions:mcq") == 2

    fake_ai.mismatch_tasks["questions:mcq"] = 10  # always wrong
    r = student.post("/api/generate/mcq", json=mcq_config(count=1, bloom={"Analyze": 1}, difficulty={"hard": 1}))
    assert r.status_code == 502
    assert r.get_json()["error"]["code"] == "ai_invalid_response"
    # original 2 calls + 3 attempts for the failing request
    assert fake_ai.calls.count("questions:mcq") == 5


def test_ai_rate_limit_enforced(tmp_path, fake_ai):
    limited = create_app({
        "TESTING": True,
        "SQLALCHEMY_DATABASE_URI": "sqlite:///" + (tmp_path / "limited.sqlite").as_posix(),
        "STAFF_SIGNUP_CODE": "X",
        "AI_RATE_LIMIT_PER_10MIN": 2,
    }, ai_client=fake_ai)
    actor = Actor(limited, role="student")
    cfg = mcq_config(count=1, bloom={"Remember": 1}, difficulty={"easy": 1})
    assert actor.post("/api/generate/mcq", json=cfg).status_code == 201
    assert actor.post("/api/generate/mcq", json=cfg).status_code == 201
    r = actor.post("/api/generate/mcq", json=cfg)
    assert r.status_code == 429
    assert r.get_json()["error"]["code"] == "rate_limited"
    assert "Retry-After" in r.headers


def test_ai_status_endpoint(student):
    r = student.get("/api/ai/status")
    assert r.status_code == 200
    data = r.get_json()
    assert data["ai"]["configured"] is True
    assert data["ai"]["provider"] == "fake"
    assert data["max_source_chars"] == 16000


# ---------------------------------------------------------------------------
# Unit tests for the batch validator
# ---------------------------------------------------------------------------
def test_validate_batch_rejects_bad_structures():
    from backend.ai.service import _validate_batch

    slots = [{"index": 1, "question_type": "mcq", "marks": 1, "bloom_level": "Apply", "difficulty": "easy"}]
    base = {
        "question": "Which statement correctly applies the rule?",
        "options": ["A one", "B two", "C three", "D four"],
        "correct_index": 2,
        "explanation": "Option C correctly applies the rule in this context.",
        "bloom_level": "Apply",
        "difficulty": "easy",
    }
    ok, errors = _validate_batch("mcq", {"questions": [base]}, slots, set())
    assert not errors and ok[0]["answer"] == "C three"

    cases = [
        {**base, "options": ["A one", "B two", "C three"]},
        {**base, "options": ["same", "same", "x", "y"]},
        {**base, "options": ["All of the above", "x1", "x2", "x3"]},
        {**base, "correct_index": 4},
        {**base, "bloom_level": "Remember"},
        {**base, "difficulty": "hard"},
        {**base, "explanation": ""},
        {**base, "question": "Short?"},
    ]
    for bad in cases:
        ok, errors = _validate_batch("mcq", {"questions": [bad]}, slots, set())
        assert errors and not ok, bad

    # count mismatch
    ok, errors = _validate_batch("mcq", {"questions": []}, slots, set())
    assert errors and "Expected exactly 1" in errors[0]

    # duplicates against existing questions
    ok, errors = _validate_batch("mcq", {"questions": [base]}, slots, {"which statement correctly applies the rule"})
    assert errors and "duplicates" in errors[0]

    # short answer needs key points
    short_slot = [{"index": 1, "question_type": "short", "marks": 2, "bloom_level": "Understand", "difficulty": "medium"}]
    short_item = {"question": "Explain the process in your own words.", "suggested_answer": "A complete explanation.",
                  "key_points": ["   "], "explanation": "Because it explains the process.", "bloom_level": "Understand",
                  "difficulty": "medium"}
    ok, errors = _validate_batch("short", {"questions": [short_item]}, short_slot, set())
    assert errors and any("key points" in e for e in errors)
