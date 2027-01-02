"""API error type and JSON error helpers."""
from __future__ import annotations

from typing import Any


class APIError(Exception):
    """Error that maps directly to a JSON API response."""

    def __init__(self, message: str, status: int = 400, code: str = "bad_request",
                 details: Any = None, headers: dict | None = None):
        super().__init__(message)
        self.message = message
        self.status = status
        self.code = code
        self.details = details
        self.headers = headers or {}

    def to_response_body(self) -> dict:
        body: dict = {"error": {"code": self.code, "message": self.message}}
        if self.details not in (None, [], {}):
            body["error"]["details"] = self.details
        return body
