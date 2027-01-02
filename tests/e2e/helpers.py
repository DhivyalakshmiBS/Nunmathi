"""Shared UI helpers for the Playwright end-to-end tests."""
from __future__ import annotations

import itertools
import os
import re
import time

PASSWORD = "Passw0rd123"
STAFF_CODE = "STAFF-CODE-123"

_counter = itertools.count(1)


def unique_email(tag: str) -> str:
    n = next(_counter)
    return f"{tag}.{int(time.time())}.{n}.{os.getpid()}@example.com"


def register(page, base: str, *, role: str = "student", name: str, email: str,
             password: str = PASSWORD, staff_code: str = STAFF_CODE) -> None:
    """Register through the real UI and wait for the role dashboard."""
    page.goto(base + "/#/register")
    page.wait_for_selector("#register-form")
    if role == "staff":
        page.locator('.choice-card:has(input[name="role"][value="staff"])').click()
        page.wait_for_selector("#staff-code-field:not([hidden])")
    page.fill("#reg-name", name)
    page.fill("#reg-email", email)
    page.fill("#reg-password", password)
    page.fill("#reg-confirm", password)
    if role == "staff":
        page.fill("#reg-staff-code", staff_code)
    page.click("#reg-submit")
    if role == "student":
        page.wait_for_url("**/#/student/dashboard", timeout=20000)
    else:
        page.wait_for_url("**/#/staff/dashboard", timeout=20000)
    # Wait for the dashboard's real content (not the loading placeholder), so callers
    # never race the /api/dashboard response.
    page.wait_for_selector("#page-slot .hero-card", timeout=15000)


def login(page, base: str, email: str, password: str = PASSWORD) -> None:
    page.goto(base + "/#/login")
    page.wait_for_selector("#login-form")
    page.fill("#login-email", email)
    page.fill("#login-password", password)
    page.click("#login-submit")


def logout(page) -> None:
    page.click('[data-shell="logout"]')
    page.wait_for_selector(".modal-backdrop")
    page.locator('[data-action="confirm"]').click()
    page.wait_for_url("**/#/login", timeout=10000)
    page.wait_for_selector("#login-form")


def confirm_dialog(page) -> None:
    """Click the confirm button of an open confirmation dialog and wait for it to close."""
    page.wait_for_selector(".modal-backdrop [data-action='confirm']", timeout=6000)
    page.locator(".modal-backdrop [data-action='confirm']").click()
    page.wait_for_selector(".modal-backdrop", state="detached", timeout=8000)


def sidebar_labels(page) -> list[str]:
    return [t.strip() for t in page.locator("#sidebar .nav-item span").all_inner_texts() if t.strip()]


def download_from_menu(page, trigger_selector: str, item_label: str, dest_dir: str, prefix: str):
    """Open a download dropdown, pick a labelled item, save the file; returns (download, path)."""
    page.click(trigger_selector)
    page.wait_for_selector(".menu-item", timeout=5000)
    with page.expect_download(timeout=30000) as di:
        page.locator(".menu-item", has_text=item_label).first.click()
    download = di.value
    path = os.path.join(dest_dir, f"{prefix}_{download.suggested_filename}")
    download.save_as(path)
    page.wait_for_timeout(200)
    return download, path


def assert_no_horizontal_overflow(page, label: str) -> None:
    m = page.evaluate(
        "() => ({sw: document.documentElement.scrollWidth, cw: document.documentElement.clientWidth})"
    )
    assert m["sw"] <= m["cw"] + 1, f"{label}: page is wider than the viewport ({m['sw']} > {m['cw']})"


def shot(page, shots_dir, name: str, *, full_page: bool = False) -> None:
    page.wait_for_timeout(250)
    page.screenshot(path=str(shots_dir / f"{name}.png"), full_page=full_page)


def wait_route(page, pattern: str, timeout: int = 15000) -> None:
    page.wait_for_url(re.compile(pattern), timeout=timeout)
