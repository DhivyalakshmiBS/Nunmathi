"""Google Gemini client wrapper.

Responsibilities:
- keep the API key server-side only
- request structured JSON output (Pydantic schema)
- retry transient failures (429 / 5xx / network) with backoff
- map provider failures into clear, user-safe AIError messages
"""
from __future__ import annotations

import json
import logging
import random
import re
import time

log = logging.getLogger("nunmathi.ai")


class AIError(Exception):
    def __init__(self, message: str, code: str = "ai_error", status: int = 502, retryable: bool = False):
        super().__init__(message)
        self.message = message
        self.code = code
        self.status = status
        self.retryable = retryable


def _strip_code_fences(text: str) -> str:
    text = text.strip()
    match = re.match(r"^```(?:json)?\s*(.*?)\s*```$", text, flags=re.DOTALL | re.IGNORECASE)
    return match.group(1) if match else text


class GeminiClient:
    """Thin wrapper around the official google-genai SDK."""

    provider = "gemini"

    def __init__(self, api_key: str, model: str = "gemini-2.5-flash", timeout_ms: int = 90000,
                 max_retries: int = 2):
        self.api_key = (api_key or "").strip()
        self.model = model or "gemini-2.5-flash"
        self.timeout_ms = int(timeout_ms or 90000)
        self.max_retries = max(0, int(max_retries))

    # ------------------------------------------------------------------
    def is_configured(self) -> bool:
        return bool(self.api_key)

    def describe(self) -> dict:
        return {"provider": "gemini", "model": self.model, "configured": self.is_configured()}

    # ------------------------------------------------------------------
    def generate_json(self, *, task: str, system: str, user: str, schema, temperature: float = 0.7) -> dict:
        if not self.api_key:
            raise AIError(
                "AI is not configured on the server. Ask the administrator to set GEMINI_API_KEY "
                "in the .env file and restart NUNMATHI.",
                "ai_not_configured", 503)
        config = self._build_config(system, schema, temperature)
        last_error: AIError | None = None
        for attempt in range(self.max_retries + 1):
            try:
                data = self._call_once(task, user, config, schema)
                return data
            except AIError as err:
                last_error = err
                if not err.retryable or attempt >= self.max_retries:
                    raise
                delay = (1.5 * (2 ** attempt)) + random.uniform(0, 0.6)
                log.warning("Gemini %s attempt %s failed (%s); retrying in %.1fs", task, attempt + 1,
                            err.code, delay)
                time.sleep(delay)
        raise last_error or AIError("Gemini request failed.", "ai_error", 502)

    # ------------------------------------------------------------------
    def _build_config(self, system: str, schema, temperature: float):
        from google.genai import types

        return types.GenerateContentConfig(
            system_instruction=system,
            response_mime_type="application/json",
            response_schema=schema,
            temperature=float(temperature),
        )

    def _call_once(self, task: str, user: str, config, schema) -> dict:
        import httpx
        from google import genai
        from google.genai import errors, types

        client = genai.Client(api_key=self.api_key,
                              http_options=types.HttpOptions(timeout=self.timeout_ms))
        try:
            response = client.models.generate_content(model=self.model, contents=user, config=config)
        except errors.APIError as err:
            raise self._map_api_error(err) from None
        except (httpx.TimeoutException, TimeoutError):
            raise AIError("Gemini took too long to respond. Please try again.", "ai_timeout", 504,
                          retryable=True) from None
        except (httpx.HTTPError, ConnectionError, OSError) as err:
            log.warning("Gemini network error on %s: %s", task, err)
            raise AIError("Could not reach Gemini. Check the server's internet connection and try again.",
                          "ai_unavailable", 503, retryable=True) from None
        return self._extract_json(response, schema)

    # ------------------------------------------------------------------
    def _map_api_error(self, err) -> AIError:
        code = getattr(err, "code", None) or 500
        raw = str(err)
        lowered = raw.lower()
        if code in (401, 403) or "api_key_invalid" in lowered or "api key not valid" in lowered \
                or "api key expired" in lowered:
            return AIError(
                "Gemini rejected the server's API key. Check that GEMINI_API_KEY in the .env file is valid.",
                "ai_auth_failed", 503)
        if code == 404:
            return AIError(
                f"The configured Gemini model '{self.model}' is not available for this API key. "
                "Check GEMINI_MODEL in the .env file.", "ai_model_unavailable", 503)
        if code == 429:
            return AIError("Gemini's rate limit was reached. Please wait a minute and try again.",
                           "ai_rate_limited", 429, retryable=True)
        if code in (408, 500, 502, 503, 504):
            return AIError("Gemini is temporarily unavailable. Please try again in a moment.",
                           "ai_unavailable", 503, retryable=True)
        detail = raw
        # keep the message short and free of request internals
        detail = re.sub(r"\s+", " ", detail)[:180]
        return AIError(f"Gemini could not process the request ({detail}).", "ai_bad_request", 502)

    # ------------------------------------------------------------------
    def _extract_json(self, response, schema) -> dict:
        # Safety / blocked prompt
        feedback = getattr(response, "prompt_feedback", None)
        block_reason = getattr(feedback, "block_reason", None) if feedback is not None else None
        if block_reason:
            raise AIError("The request was blocked by Gemini's safety filters. Try rephrasing the topic.",
                          "ai_blocked", 422)

        parsed = None
        try:
            parsed = getattr(response, "parsed", None)
        except Exception:  # pragma: no cover - SDK-specific
            parsed = None
        if isinstance(parsed, schema):
            return parsed.model_dump()
        if isinstance(parsed, dict):
            return schema.model_validate(parsed).model_dump()

        text = None
        try:
            text = getattr(response, "text", None)
        except Exception:
            text = None
        if not text:
            raise AIError("Gemini returned an empty response. Please try again.", "ai_empty_response", 502)

        try:
            data = json.loads(_strip_code_fences(text))
        except (ValueError, TypeError):
            raise AIError("Gemini returned a response that was not valid JSON. Please try again.",
                          "ai_invalid_json", 502) from None
        try:
            return schema.model_validate(data).model_dump()
        except Exception as exc:
            log.warning("Gemini output failed schema validation: %s", str(exc)[:400])
            raise AIError("Gemini returned data in an unexpected format. Please try again.",
                          "ai_invalid_response", 502) from None
