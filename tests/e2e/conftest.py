"""Fixtures for the Playwright browser end-to-end tests.

The tests boot the real Flask app in a subprocess with FakeAI (see server.py)
and drive the real frontend in headless Google Chrome. No Gemini API key is
needed. Run with:

    python -m pytest tests/e2e -q

Screenshots used in the README are written to docs/screenshots/.
"""
from __future__ import annotations

import os
import re
import socket
import subprocess
import sys
import tempfile
import time
import urllib.error
import urllib.request
from pathlib import Path

import pytest
from playwright.sync_api import sync_playwright

ROOT = Path(__file__).resolve().parents[2]
E2E_DIR = Path(__file__).resolve().parent
SHOTS_DIR = ROOT / "docs" / "screenshots"


def _free_port() -> int:
    with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as s:
        s.bind(("127.0.0.1", 0))
        return s.getsockname()[1]


@pytest.fixture(scope="session")
def shots_dir() -> Path:
    SHOTS_DIR.mkdir(parents=True, exist_ok=True)
    return SHOTS_DIR


@pytest.fixture(scope="session")
def server():
    """Start tests/e2e/server.py on a free port with a throw-away SQLite DB."""
    port = _free_port()
    tmp = Path(tempfile.mkdtemp(prefix="nunmathi-e2e-"))
    db_path = tmp / "e2e.sqlite"
    log_path = tmp / "server.log"
    log_handle = open(log_path, "w", encoding="utf-8")
    proc = subprocess.Popen(
        [sys.executable, str(E2E_DIR / "server.py"), "--port", str(port), "--db", str(db_path)],
        cwd=str(ROOT), stdout=log_handle, stderr=subprocess.STDOUT,
    )
    base = f"http://127.0.0.1:{port}"
    deadline = time.time() + 60
    ready = False
    while time.time() < deadline:
        if proc.poll() is not None:
            break
        try:
            with urllib.request.urlopen(base + "/", timeout=2) as resp:
                if resp.status == 200:
                    ready = True
                    break
        except (urllib.error.URLError, OSError):
            time.sleep(0.25)
    if not ready:
        proc.terminate()
        try:
            out = log_path.read_text(encoding="utf-8", errors="replace")[-4000:]
        except OSError:
            out = ""
        pytest.fail(f"E2E server did not start on {base}. Log:\n{out}")
    yield base
    proc.terminate()
    try:
        proc.wait(timeout=10)
    except subprocess.TimeoutExpired:
        proc.kill()
    log_handle.close()


@pytest.fixture(scope="session")
def playwright_instance():
    with sync_playwright() as p:
        yield p


@pytest.fixture(scope="session")
def browser(playwright_instance):
    try:
        b = playwright_instance.chromium.launch(channel="chrome", headless=True)
    except Exception as exc:  # pragma: no cover - environment problem
        pytest.skip(f"Google Chrome is required for the browser E2E tests: {exc}")
    yield b
    b.close()


class UiLog:
    """Collects unexpected browser-side problems for a page.

    Expected HTTP error responses (for example a wrong access code returning 404)
    must be declared up-front with ``allow(method, url_pattern, status)``.
    Chromium's generic console message "Failed to load resource: ..." is ignored
    because the real HTTP status is already checked via ``response`` events.
    """

    def __init__(self, page):
        self.issues: list[str] = []
        self.allowed: list[tuple[str, str, int]] = [
            ("GET", r"/api/auth/me$", 401),  # anonymous boot: expected
        ]
        page.on("pageerror", lambda err: self.issues.append(f"pageerror: {err}"))
        page.on("console", self._on_console)
        page.on("response", self._on_response)
        page.on("requestfailed", self._on_requestfailed)

    def allow(self, method: str, url_pattern: str, status: int):
        self.allowed.append((method.upper(), url_pattern, status))

    def _is_allowed(self, method: str, url: str, status: int) -> bool:
        for m, pat, st in self.allowed:
            if m == method.upper() and st == status and re.search(pat, url):
                return True
        return False

    def _on_console(self, msg):
        if msg.type != "error":
            return
        text = msg.text or ""
        if text.startswith("Failed to load resource"):
            return  # covered by the response listener
        self.issues.append(f"console.error: {text}")

    def _on_response(self, response):
        if response.status < 400:
            return
        req = response.request
        if self._is_allowed(req.method, response.url, response.status):
            return
        self.issues.append(f"HTTP {response.status}: {req.method} {response.url}")

    def _on_requestfailed(self, request):
        failure = str(request.failure or "")
        if "ERR_ABORTED" in failure or "NS_BINDING_ABORTED" in failure:
            return  # navigation cancelled an in-flight request
        self.issues.append(f"requestfailed: {request.method} {request.url} ({failure})")

    def assert_clean(self):
        assert not self.issues, "Unexpected browser errors:\n  " + "\n  ".join(self.issues)


@pytest.fixture()
def desktop(browser, server, shots_dir):
    """Factory: open a fresh desktop browser context (1440x900) for a test."""
    contexts = []

    def _open(viewport=None):
        ctx = browser.new_context(
            viewport=viewport or {"width": 1440, "height": 900},
            accept_downloads=True,
        )
        ctx.grant_permissions(["clipboard-read", "clipboard-write"], origin=server)
        contexts.append(ctx)
        page = ctx.new_page()
        log = UiLog(page)
        return ctx, page, log

    yield _open
    for ctx in contexts:
        try:
            ctx.close()
        except Exception:
            pass


@pytest.fixture()
def mobile(browser, server):
    """Factory: open a fresh touch-enabled mobile browser context (390x844)."""
    contexts = []

    def _open(viewport=None):
        ctx = browser.new_context(
            viewport=viewport or {"width": 390, "height": 844},
            device_scale_factor=2, is_mobile=True, has_touch=True, accept_downloads=True,
        )
        contexts.append(ctx)
        page = ctx.new_page()
        return ctx, page, UiLog(page)

    yield _open
    for ctx in contexts:
        try:
            ctx.close()
        except Exception:
            pass
