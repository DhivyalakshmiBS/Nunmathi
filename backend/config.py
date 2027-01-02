"""Application configuration for NUNMATHI.

All secrets come from environment variables (see .env.example).
"""
from __future__ import annotations

import os
import secrets
from pathlib import Path

from dotenv import load_dotenv

PROJECT_ROOT = Path(__file__).resolve().parent.parent
FRONTEND_DIR = PROJECT_ROOT / "frontend"

# Load .env from the project root once, before Config is evaluated.
load_dotenv(PROJECT_ROOT / ".env")


def _env_bool(name: str, default: bool = False) -> bool:
    raw = os.getenv(name)
    if raw is None or raw.strip() == "":
        return default
    return raw.strip().lower() in {"1", "true", "yes", "on"}


def _env_int(name: str, default: int) -> int:
    raw = os.getenv(name)
    if raw is None or raw.strip() == "":
        return default
    try:
        return int(raw.strip())
    except ValueError:
        return default


def default_database_uri() -> str:
    """SQLite file by default; any SQLAlchemy URL via DATABASE_URL."""
    url = (os.getenv("DATABASE_URL") or "").strip()
    if not url:
        instance_dir = PROJECT_ROOT / "instance"
        instance_dir.mkdir(parents=True, exist_ok=True)
        return "sqlite:///" + (instance_dir / "nunmathi.db").as_posix()
    if url.startswith("postgres://"):
        url = "postgresql://" + url[len("postgres://"):]
    return url


class Config:
    # --- Flask ---
    ENV_NAME = os.getenv("NUNMATHI_ENV", "development").strip() or "development"
    DEBUG = ENV_NAME == "development"
    SECRET_KEY = os.getenv("SECRET_KEY") or secrets.token_hex(32)
    MAX_CONTENT_LENGTH = 6 * 1024 * 1024  # 6 MB upload cap
    JSON_SORT_KEYS = False

    # --- Database ---
    SQLALCHEMY_DATABASE_URI = default_database_uri()
    SQLALCHEMY_TRACK_MODIFICATIONS = False

    # --- Gemini (server-side only) ---
    GEMINI_API_KEY = (os.getenv("GEMINI_API_KEY") or "").strip()
    GEMINI_MODEL = (os.getenv("GEMINI_MODEL") or "gemini-2.5-flash").strip()
    GEMINI_TIMEOUT_MS = _env_int("GEMINI_TIMEOUT_MS", 90000)
    GEMINI_MAX_RETRIES = _env_int("GEMINI_MAX_RETRIES", 2)

    # --- Sessions / security ---
    SESSION_TTL_DAYS = _env_int("SESSION_TTL_DAYS", 7)
    SESSION_COOKIE_SECURE = _env_bool("SESSION_COOKIE_SECURE", False)
    STAFF_SIGNUP_CODE = (os.getenv("STAFF_SIGNUP_CODE") or "").strip()

    # --- AI guardrails ---
    AI_RATE_LIMIT_PER_10MIN = _env_int("AI_RATE_LIMIT_PER_10MIN", 40)
    AI_MAX_SOURCE_CHARS = _env_int("AI_MAX_SOURCE_CHARS", 16000)
    TESTING = False


# Domain constants shared across modules
BLOOM_LEVELS = ["Remember", "Understand", "Apply", "Analyze", "Evaluate", "Create"]
DIFFICULTY_LEVELS = ["easy", "medium", "hard"]
QUESTION_TYPES = ["mcq", "short", "long"]

# Limits used by config validation
LIMITS = {
    "standalone_max_questions": 25,   # per single-type generator (MCQ / short / long)
    "bank_max_questions": 50,         # custom question bank
    "max_bank_categories": 8,
    "max_count_per_category": 40,
    "max_marks_per_question": 100,
    "min_marks_per_question": 1,
    "max_total_marks": 1000,
    "max_source_chars": 60000,
    "max_assessment_questions": 100,
    "max_submission_grace_seconds": 25,
}
