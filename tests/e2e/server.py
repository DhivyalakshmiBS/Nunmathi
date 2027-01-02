"""Standalone server used by the browser end-to-end tests and for local UI smoke checks.

It boots the real Flask application with a deterministic FakeAI client and a
temporary SQLite database, so no Gemini API key is needed for automated UI tests.
Production runs (``python app.py``) always use the real GeminiClient.
"""
from __future__ import annotations

import argparse
import sys
import tempfile
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
if str(ROOT) not in sys.path:
    sys.path.insert(0, str(ROOT))

STAFF_CODE = "STAFF-CODE-123"


def build_app(db_path: str | None = None):
    from backend import create_app
    from tests.fakes import FakeAI

    if db_path is None:
        db_path = str(Path(tempfile.mkdtemp(prefix="nunmathi-e2e-")) / "e2e.sqlite")
    app = create_app(
        {
            "TESTING": False,
            "DEBUG": False,
            "SQLALCHEMY_DATABASE_URI": "sqlite:///" + Path(db_path).as_posix(),
            "STAFF_SIGNUP_CODE": STAFF_CODE,
            "AI_RATE_LIMIT_PER_10MIN": 1000,
            "AI_MAX_SOURCE_CHARS": 16000,
            "SESSION_TTL_DAYS": 7,
            "SECRET_KEY": "e2e-secret",
        },
        ai_client=FakeAI(),
    )
    return app


def main() -> None:
    parser = argparse.ArgumentParser(description="Run NUNMATHI with FakeAI for E2E tests")
    parser.add_argument("--port", type=int, default=5055)
    parser.add_argument("--host", default="127.0.0.1")
    parser.add_argument("--db", default=None)
    args = parser.parse_args()
    app = build_app(args.db)
    print(f"NUNMATHI E2E server on http://{args.host}:{args.port}", flush=True)
    app.run(host=args.host, port=args.port, debug=False, threaded=True, use_reloader=False)


if __name__ == "__main__":
    main()
