"""Verify that the server's Gemini configuration actually works.

Usage (from the project root, with your real key in .env or the environment):

    python scripts/check_gemini.py

What it does:
  1. Loads ``.env`` from the project root (same as the app) and reports whether
     ``GEMINI_API_KEY`` is present (never prints the key itself).
  2. Sends one tiny structured-JSON request through the same ``GeminiClient``
     wrapper the application uses (same model, timeout and error mapping).
  3. Prints a clear PASS / FAIL summary.

Exit codes:
  0  Gemini responded with valid structured JSON
  2  No GEMINI_API_KEY configured (nothing was sent)
  1  Gemini was called but the request failed (invalid key, quota, model, network, ...)

This script does not create or modify the database and sends no student data.
"""
from __future__ import annotations

import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
if str(ROOT) not in sys.path:
    sys.path.insert(0, str(ROOT))


def main() -> int:
    # Importing the config module loads .env and exposes the project root.
    from backend.ai.gemini import AIError, GeminiClient
    from backend.config import PROJECT_ROOT
    from pydantic import BaseModel, Field

    env_file = PROJECT_ROOT / ".env"
    print(f"Project root : {PROJECT_ROOT}")
    print(f".env file    : {'found' if env_file.exists() else 'not found (using environment variables only)'}")

    # Re-read the same configuration keys the app uses, so this check reflects
    # exactly what `python app.py` would see. `load_dotenv` (called by
    # backend.config) does not override variables already set in the shell.
    import os
    from dotenv import load_dotenv
    load_dotenv(env_file)

    api_key = (os.getenv("GEMINI_API_KEY") or "").strip()
    model = (os.getenv("GEMINI_MODEL") or "gemini-2.5-flash").strip()
    timeout_ms = int(os.getenv("GEMINI_TIMEOUT_MS") or "90000")
    max_retries = int(os.getenv("GEMINI_MAX_RETRIES") or "2")

    print(f"Model        : {model}")
    print(f"Timeout      : {timeout_ms} ms, retries: {max_retries}")

    if not api_key:
        print("API key      : MISSING")
        print()
        print("FAIL: GEMINI_API_KEY is not set.")
        print("  1. Copy .env.example to .env in the project root.")
        print("  2. Set GEMINI_API_KEY=<your key from https://aistudio.google.com/apikey>")
        print("  3. Run this script again.")
        print("  (The web app still starts without a key, but AI generation will report")
        print("   that AI is not configured until the key is added and the server restarted.)")
        return 2

    print(f"API key      : present (hidden, {len(api_key)} characters)")
    print()

    class Ping(BaseModel):
        reply: str = Field(description="A short friendly greeting that starts with the word NUNMATHI")
        ok: bool = Field(description="True when the model understood the request")

    client = GeminiClient(api_key=api_key, model=model, timeout_ms=min(timeout_ms, 60000),
                          max_retries=min(max_retries, 1))

    print("Sending a tiny structured-JSON test request to Gemini ...")
    try:
        data = client.generate_json(
            task="connectivity_check",
            system="You are a connectivity check. Reply with valid JSON matching the schema. "
                   "Keep it short. Start the reply with the word NUNMATHI.",
            user="Reply with the word NUNMATHI followed by a two-word friendly greeting, "
                 "and set ok to true.",
            schema=Ping,
            temperature=0.0,
        )
    except AIError as err:
        print()
        print(f"FAIL: Gemini request failed [{err.code}]")
        print(f"  {err.message}")
        if err.code == "ai_auth_failed":
            print("  -> Check that GEMINI_API_KEY is a valid key from https://aistudio.google.com/apikey")
        elif err.code == "ai_model_unavailable":
            print(f"  -> Check that GEMINI_MODEL ('{model}') is available for this key.")
        elif err.code in ("ai_rate_limited",):
            print("  -> Wait a minute and run the check again.")
        print()
        print("No other part of the app was changed or tested by this script.")
        return 1
    except Exception as err:  # pragma: no cover - defensive (unexpected SDK issue)
        print()
        print(f"FAIL: unexpected error while contacting Gemini: {type(err).__name__}: {err}")
        return 1

    print()
    print("PASS: Gemini returned valid structured JSON.")
    print(f"  reply : {data.get('reply')!r}")
    print(f"  ok    : {data.get('ok')!r}")
    print()
    print("AI generation and grading should work in the running app with this .env.")
    print("If the app was already running before you added the key, restart it so it picks up .env.")
    return 0


if __name__ == "__main__":
    sys.exit(main())
