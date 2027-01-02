"""Browser end-to-end tests for NUNMATHI (real UI, real Flask server, FakeAI).

Run from the project root:

    python -m pytest tests/e2e -q

Requires Google Chrome (Playwright ``channel="chrome"``) and the ``playwright``
Python package. The server subprocess and its temporary database are created by
the fixtures in ``conftest.py``; no Gemini API key is needed.
"""
from __future__ import annotations

import json
import re
from datetime import datetime, timedelta

from playwright.sync_api import expect

from helpers import (
    PASSWORD,
    STAFF_CODE,
    assert_no_horizontal_overflow,
    confirm_dialog,
    download_from_menu,
    login,
    logout,
    register,
    shot,
    sidebar_labels,
    unique_email,
)

STUDENT_NAV = [
    "Dashboard", "MCQ Generator", "Short Answer Generator", "Long Answer Generator",
    "Question Bank", "Visual Learning", "Assessments", "My Saved Content", "History",
    "Profile", "Logout",
]
STAFF_NAV = [
    "Dashboard", "Assessment Creator", "Manage Assessments", "Student Participation",
    "Results and Scores", "Visual Learning", "Saved Diagrams", "Profile", "Logout",
]


def _dt_local(minutes_from_now: int) -> str:
    return (datetime.now() + timedelta(minutes=minutes_from_now)).strftime("%Y-%m-%dT%H:%M")


# ===========================================================================
# 1. Authentication, registration validation, role guards, sidebars
# ===========================================================================
def test_auth_rbac_sidebar_and_validation(desktop, server, shots_dir):
    ctx, page, log = desktop()
    log.allow("POST", r"/api/auth/login$", 401)
    log.allow("POST", r"/api/auth/register$", 403)

    # Anonymous visitors are redirected to the login page with a return path.
    page.goto(server + "/#/student/dashboard")
    page.wait_for_selector("#login-form", timeout=15000)
    assert "#/login?next=" in page.url
    shot(page, shots_dir, "01-login")

    # Client-side validation on the sign-in form.
    page.click("#login-submit")
    assert page.locator("#login-form .field.has-error").count() == 2

    # Registration - client-side validation messages.
    page.goto(server + "/#/register")
    page.wait_for_selector("#register-form")
    shot(page, shots_dir, "02-register")
    page.click("#reg-submit")
    errs = " ".join(page.locator("#register-form .field.has-error .error-text").all_inner_texts())
    assert "full name" in errs and "valid email" in errs and "at least 8 characters" in errs

    # Choosing the staff role reveals the staff access-code field.
    page.locator('.choice-card:has(input[name="role"][value="staff"])').click()
    page.wait_for_selector("#staff-code-field:not([hidden])")
    staff_email = unique_email("ada")
    page.fill("#reg-name", "Ada Lovelace")
    page.fill("#reg-email", staff_email)
    page.fill("#reg-password", PASSWORD)
    page.fill("#reg-confirm", PASSWORD)
    page.click("#reg-submit")
    assert "Enter the staff access code." in page.locator("#staff-code-field .error-text").inner_text()

    # Wrong staff code is rejected by the server and shown inline.
    page.fill("#reg-staff-code", "WRONG-CODE")
    page.click("#reg-submit")
    page.wait_for_selector("#register-form .form-error", timeout=8000)
    assert "staff access code is incorrect" in page.locator("#register-form .form-error").inner_text().lower()
    assert "#/register" in page.url

    # Correct staff code creates the staff account and opens the staff dashboard.
    page.fill("#reg-staff-code", STAFF_CODE)
    page.click("#reg-submit")
    page.wait_for_url("**/#/staff/dashboard", timeout=20000)
    page.wait_for_selector("#page-slot .hero-card")
    assert sidebar_labels(page) == STAFF_NAV
    expect(page.locator('[data-shell="user-name"]')).to_have_text("Ada Lovelace")
    assert "Staff" in page.locator('[data-shell="user-role-id"]').inner_text()
    shot(page, shots_dir, "03-staff-dashboard")

    # Staff cannot open student-only pages.
    page.goto(server + "/#/student/mcq")
    page.wait_for_url("**/#/staff/dashboard", timeout=10000)
    assert page.locator("#page-slot .page").count() == 1

    # Logout asks for confirmation, then returns to the login page.
    logout(page)

    # Wrong password -> clear server error; correct password -> back to dashboard.
    login(page, server, staff_email, "WrongPass123")
    page.wait_for_selector("#login-form .form-error", timeout=8000)
    assert "Incorrect email or password." in page.locator("#login-form .form-error").inner_text()
    page.fill("#login-password", PASSWORD)
    page.click("#login-submit")
    page.wait_for_url("**/#/staff/dashboard", timeout=15000)
    page.wait_for_selector("#page-slot .hero-card")
    log.assert_clean()

    # ---- student context ----
    ctx2, sp, slog = desktop()
    slog.allow("POST", r"/api/auth/login$", 401)
    student_email = unique_email("linus")
    register(sp, server, role="student", name="Linus Learner", email=student_email)
    assert sidebar_labels(sp) == STUDENT_NAV
    assert "Student" in sp.locator('[data-shell="user-role-id"]').inner_text()
    shot(sp, shots_dir, "04-student-dashboard")

    # Students cannot open staff pages.
    sp.goto(server + "/#/staff/assessments")
    sp.wait_for_url("**/#/student/dashboard", timeout=10000)

    # Deep link while logged out -> login -> returned to the requested page.
    logout(sp)
    sp.goto(server + "/#/student/assessments")
    sp.wait_for_selector("#login-form", timeout=15000)
    assert "#/login?next=" in sp.url
    sp.fill("#login-email", student_email)
    sp.fill("#login-password", PASSWORD)
    sp.click("#login-submit")
    sp.wait_for_url("**/#/student/assessments", timeout=15000)
    sp.wait_for_selector("#lookup-form")
    sp.reload()
    sp.wait_for_selector("#lookup-form", timeout=15000)
    expect(sp.locator('[data-shell="user-name"]')).to_have_text("Linus Learner")
    slog.assert_clean()


# ===========================================================================
# 2. Student generators, exports, saved content, history, profile
# ===========================================================================
def test_student_generators_exports_and_library(desktop, server, shots_dir, tmp_path):
    ctx, page, log = desktop()
    log.allow("POST", r"/api/extract-text$", 400)
    log.allow("POST", r"/api/auth/change-password$", 400)
    log.allow("POST", r"/api/auth/login$", 401)

    email = unique_email("genna")
    register(page, server, role="student", name="Genna Quest", email=email)

    # ---------------- MCQ generator ----------------
    page.goto(server + "/#/student/mcq")
    page.wait_for_selector("#gen-form")
    page.click("#gen-submit")
    page.wait_for_selector("#gen-form .form-error")
    assert "Subject is required." in page.locator("#gen-form .form-error").inner_text()
    assert page.locator("#gen-form .field.has-error").count() == 2

    # Study material: reject an unsupported file, accept a real TXT upload, then clear.
    bad = tmp_path / "notes.exe"
    bad.write_bytes(b"MZ-not-a-document")
    page.set_input_files('[data-source="mcq"] [data-source-file]', str(bad))
    expect(page.locator('[data-source="mcq"] [data-source-note]')).to_contain_text("Unsupported file type", timeout=10000)
    src = tmp_path / "newton-notes.txt"
    src.write_text("Newton's first law: an object at rest stays at rest unless acted on by a net force.", encoding="utf-8")
    page.set_input_files('[data-source="mcq"] [data-source-file]', str(src))
    expect(page.locator('[data-source="mcq"] [data-source-text]')).to_have_value(
        re.compile("Newton's first law"), timeout=10000)
    assert "characters" in page.locator('[data-source="mcq"] [data-source-meta]').inner_text()
    expect(page.locator('[data-source="mcq"] [data-source-note]')).to_have_text("")
    page.locator('[data-source="mcq"] [data-source-clear]').click()
    assert page.locator('[data-source="mcq"] [data-source-text]').input_value() == ""
    page.fill('[data-source="mcq"] [data-source-text]', "Newton's laws of motion describe the relationship between a body and the forces acting on it.")
    assert page.locator('[data-source="mcq"] [data-source-text]').input_value().startswith("Newton's laws")

    page.fill("#gen-mcq-subject", "Physics")
    page.fill("#gen-mcq-topic", "Newton's laws of motion")
    page.fill("#gen-mcq-count", "3")
    page.locator("#gen-mcq-count").blur()
    expect(page.locator(".summary-tiles")).to_contain_text("3")
    shot(page, shots_dir, "05-mcq-generator-form")
    page.click("#gen-submit")
    page.wait_for_selector("[data-set-title]", timeout=25000)
    expect(page.locator("[data-set-title]")).to_contain_text("Newton")
    expect(page.locator("[data-qcard]")).to_have_count(3)
    expect(page.locator(".q-answer")).to_have_count(3)
    shot(page, shots_dir, "06-question-set-viewer", full_page=True)

    # Answer-key toggle hides and restores answers.
    toggle = page.locator("label.switch:has([data-set-answers])")
    toggle.click()
    expect(page.locator(".q-answer")).to_have_count(0)
    toggle.click()
    expect(page.locator(".q-answer")).to_have_count(3)

    # Rename: empty title is rejected, Enter in the field saves.
    title = "Newton Laws Practice Set A"
    page.click('[data-action="rename"]')
    page.wait_for_selector("#prompt-input")
    page.fill("#prompt-input", "   ")
    page.click('[data-action="prompt-save"]')
    expect(page.locator("#prompt-error")).to_contain_text("cannot be empty")
    page.fill("#prompt-input", title)
    page.press("#prompt-input", "Enter")
    page.wait_for_selector("#prompt-input", state="detached", timeout=8000)
    expect(page.locator("[data-set-title]")).to_have_text(title)

    # Save to "My Saved Content".
    page.click('[data-action="toggle-save"]')
    expect(page.locator('[data-action="toggle-save"]')).to_contain_text("Saved", timeout=8000)
    expect(page.locator(".set-hero .badge-amber")).to_have_count(1)

    # Downloads: PDF, JSON, DOCX, TXT - real files with valid content.
    dl = tmp_path / "downloads"
    dl.mkdir()
    files = {}
    for label, ext in (
        ("PDF — question paper", "pdf"),
        ("JSON data (.json)", "json"),
        ("DOCX — with answer key", "docx"),
        ("Plain text (.txt)", "txt"),
    ):
        _d, files[ext] = download_from_menu(page, '[data-action="download"]', label, str(dl), "set")
    assert open(files["pdf"], "rb").read(5) == b"%PDF-"
    assert open(files["docx"], "rb").read(4) == b"PK\x03\x04"
    data = json.loads(open(files["json"], encoding="utf-8").read())
    assert data["platform"] == "NUNMATHI" and data["kind"] == "mcq" and data["title"] == title
    assert data["subject"] == "Physics"
    assert len(data["content"]["questions"]) == 3
    assert data["content"]["questions"][0]["question"]
    txt = open(files["txt"], encoding="utf-8").read()
    assert "NUNMATHI" in txt and title in txt and "Answer:" in txt
    log.assert_clean()

    # Regenerate -> brand new set from the same settings; stays in history, not saved.
    page.click('[data-action="regenerate"]')
    page.wait_for_selector(".modal-backdrop")
    assert "Regenerate this set?" in page.locator(".modal-backdrop .modal-head h3").inner_text()
    confirm_dialog(page)
    expect(page.locator('[data-action="toggle-save"]')).to_contain_text("Save this set", timeout=25000)
    expect(page.locator("[data-qcard]")).to_have_count(3)
    assert page.locator(".q-answer").count() == 3

    # ---------------- Saved content ----------------
    page.goto(server + "/#/student/saved")
    page.wait_for_selector("[data-tab-content] [data-set-row]", timeout=10000)
    expect(page.locator("[data-tab-content]")).to_contain_text(title)
    expect(page.locator("[data-tab-content] [data-set-row]")).to_have_count(1)
    expect(page.locator('[data-tab-count="sets"]')).to_have_text("1")
    expect(page.locator('[data-tab-count="diagrams"]')).to_have_text("0")
    page.fill("#saved-search", "zzzz")
    expect(page.locator("[data-tab-content]")).to_contain_text("No matches")
    page.fill("#saved-search", "")
    expect(page.locator("[data-tab-content] [data-set-row]")).to_have_count(1)
    page.locator('[data-tab="diagrams"]').click()
    expect(page.locator("[data-tab-content]")).to_contain_text("No saved diagrams yet")
    shot(page, shots_dir, "07-saved-content")

    # ---------------- History ----------------
    page.goto(server + "/#/student/history")
    page.wait_for_selector("#history-content [data-set-row]", timeout=10000)
    rows = page.locator("#history-content [data-set-row]")
    expect(rows).to_have_count(2)  # saved set + regenerated set
    page.locator("#history-filters [data-filter='bank']").click()
    expect(page.locator("#history-content")).to_contain_text("No sets match", timeout=8000)
    page.locator("#history-filters [data-filter='mcq']").click()
    expect(page.locator("#history-content [data-set-row]")).to_have_count(2)
    page.locator("#history-filters [data-filter='all']").click()
    expect(page.locator("#history-content [data-set-row]")).to_have_count(2)

    # Open the newest set (the regenerated one) from history and delete it there.
    rows.first.locator(".list-title").click()
    page.wait_for_url(re.compile(r".*#/student/set/\d+\?from=history$"), timeout=10000)
    page.wait_for_selector("[data-set-title]", timeout=10000)
    expect(page.locator('[data-action="back"]')).to_contain_text("History")
    page.click('[data-action="delete"]')
    page.wait_for_selector(".modal-backdrop")
    assert "Delete this question set?" in page.locator(".modal-backdrop .modal-head h3").inner_text()
    confirm_dialog(page)
    page.wait_for_url("**/#/student/history", timeout=10000)
    expect(page.locator("#history-content [data-set-row]")).to_have_count(1, timeout=10000)
    expect(page.locator("#history-content [data-set-row]")).to_contain_text(title)

    # ---------------- Question Bank ----------------
    page.goto(server + "/#/student/bank")
    page.wait_for_selector("#bank-form")
    page.click("#bank-submit")
    page.wait_for_selector("#bank-form .form-error")
    assert "Subject is required." in page.locator("#bank-form .form-error").inner_text()
    page.fill("#bank-subject", "Chemistry")
    page.fill("#bank-topic", "Periodic trends")
    page.fill("#bank-cat-count-0", "2")
    page.fill("#bank-cat-count-1", "2")
    page.fill("#bank-cat-count-2", "1")
    page.wait_for_timeout(250)
    page.click("#bank-submit")
    page.wait_for_selector("[data-set-title]", timeout=25000)
    expect(page.locator("[data-set-title]")).to_contain_text("Periodic trends")
    expect(page.locator("[data-qcard]")).to_have_count(5)
    expect(page.locator(".set-stats")).to_contain_text("16")
    shot(page, shots_dir, "08-question-bank", full_page=True)

    # ---------------- Short Answer + Long Answer ----------------
    for kind, label in (("short", "Short Answer Set"), ("long", "Long Answer Set")):
        page.goto(server + f"/#/student/{kind}")
        page.wait_for_selector("#gen-form")
        page.fill(f"#gen-{kind}-subject", "Biology")
        page.fill(f"#gen-{kind}-topic", "Cell division")
        page.fill(f"#gen-{kind}-count", "1")
        page.locator(f"#gen-{kind}-count").blur()
        page.wait_for_timeout(250)
        page.click("#gen-submit")
        page.wait_for_selector("[data-set-title]", timeout=25000)
        expect(page.locator("[data-set-title]")).to_contain_text(label)
        expect(page.locator("[data-qcard]")).to_have_count(1)
        assert page.locator(".q-answer").count() >= 1
        page.click('[data-action="back"]')
        page.wait_for_selector("#gen-form")
        assert page.input_value(f"#gen-{kind}-subject") == "Biology"
    log.assert_clean()

    # ---------------- Profile: rename + change password ----------------
    page.goto(server + "/#/student/profile")
    page.wait_for_selector("#profile-form")
    page.wait_for_timeout(400)
    shot(page, shots_dir, "09-profile")
    page.fill("#prof-name", "Genna Q. Learner")
    page.click("#prof-name-save")
    expect(page.locator('[data-shell="user-name"]')).to_have_text("Genna Q. Learner", timeout=8000)
    expect(page.locator('[data-shell="user-name-top"]')).to_have_text("Genna Q. Learner")

    # Wrong current password -> inline error on the password form.
    page.fill("#pw-current", "WrongPass999")
    page.fill("#pw-new", "NewPassw0rd456")
    page.fill("#pw-confirm", "NewPassw0rd456")
    page.click("#pw-save")
    expect(page.locator("#password-form [data-error-slot] .form-error")).to_be_visible(timeout=8000)
    assert "current password is incorrect" in page.locator("#password-form").inner_text().lower()

    # Correct current password -> success, fields cleared.
    page.fill("#pw-current", PASSWORD)
    page.fill("#pw-new", "NewPassw0rd456")
    page.fill("#pw-confirm", "NewPassw0rd456")
    page.click("#pw-save")
    expect(page.locator("#toasts")).to_contain_text("Password updated", timeout=8000)
    expect(page.locator("#pw-current")).to_have_value("")
    expect(page.locator("#pw-new")).to_have_value("")

    # Old password no longer works; the new password does.
    logout(page)
    login(page, server, email, PASSWORD)
    page.wait_for_selector("#login-form .form-error", timeout=8000)
    assert "Incorrect email or password." in page.locator("#login-form .form-error").inner_text()
    page.fill("#login-password", "NewPassw0rd456")
    page.click("#login-submit")
    page.wait_for_url("**/#/student/dashboard", timeout=15000)
    page.wait_for_selector("#page-slot .page")
    log.assert_clean()


# ===========================================================================
# 3. Visual learning: flowchart + mind map, editor tools, exports, library
# ===========================================================================
def test_visual_learning_editor_and_diagram_exports(desktop, server, shots_dir, tmp_path):
    ctx, page, log = desktop()
    register(page, server, role="student", name="Visual Vera", email=unique_email("vera"))

    page.goto(server + "/#/student/visual")
    page.wait_for_selector("#visual-form")
    page.wait_for_timeout(400)
    shot(page, shots_dir, "10-visual-learning")

    # ---- Generate a flowchart -> opens in the editor ----
    page.fill("#vis-subject", "Geography")
    page.fill("#vis-topic", "The water cycle")
    page.fill("#vis-content", "Evaporation, condensation, precipitation, collection")
    page.click("#vis-submit")
    page.wait_for_selector('[data-ed="svg"]', timeout=25000)
    page.wait_for_timeout(900)
    assert "#/student/visual?diagram=" in page.url
    n0 = page.locator(".diagram-node-svg").count()
    e0 = page.locator(".diagram-edge-hit").count()
    assert n0 >= 4 and e0 >= 3
    expect(page.locator('[data-ed="status"]')).to_contain_text("Not saved yet")
    expect(page.locator('[data-ed="counts"]')).to_contain_text(f"{n0} nodes")
    expect(page.locator('[data-ed="counts"]')).to_contain_text(f"{e0} connections")
    shot(page, shots_dir, "11-diagram-editor")

    # Edit a node label via the inspector.
    page.locator(".diagram-node-svg").nth(1).click()
    page.wait_for_selector('[data-insp="label"]')
    page.fill('[data-insp="label"]', "Identify key elements of the water cycle")
    expect(page.locator('[data-ed="status"]')).to_contain_text("Unsaved changes")

    # Adding a node while one is selected creates the node (and a connection from the parent).
    page.click('[data-ed="add-node"]')
    expect(page.locator(".diagram-node-svg")).to_have_count(n0 + 1)
    expect(page.locator(".diagram-edge-hit")).to_have_count(e0 + 1)
    page.fill('[data-insp="label"]', "Human impact on water resources")

    # Connect tool: connect node 1 -> the new node (no existing edge between them).
    new_id = page.locator(".diagram-node-svg").last.get_attribute("data-node-id")
    first_id = page.locator(".diagram-node-svg").first.get_attribute("data-node-id")
    page.click('[data-ed="tool-connect"]')
    page.locator(f'.diagram-node-svg[data-node-id="{first_id}"]').dispatch_event("click")
    page.locator(f'.diagram-node-svg[data-node-id="{new_id}"]').dispatch_event("click")
    expect(page.locator(".diagram-edge-hit")).to_have_count(e0 + 2)
    expect(page.locator('[data-ed="inspector"]')).to_contain_text("Connection")
    # The new connection is selected: change its label, then remove it again.
    page.fill('[data-insp="label"]', "leads to")
    page.locator('[data-insp="delete"]').click()
    expect(page.locator(".diagram-edge-hit")).to_have_count(e0 + 1)

    # Delete the added node via the toolbar delete button -> counts return to the original.
    page.click('[data-ed="tool-select"]')
    page.locator(f'.diagram-node-svg[data-node-id="{new_id}"]').dispatch_event("click")
    page.click('[data-ed="delete"]')
    expect(page.locator(".diagram-node-svg")).to_have_count(n0)
    expect(page.locator(".diagram-edge-hit")).to_have_count(e0)

    # Save -> status reflects the saved state.
    page.click('[data-ed="save"]')
    expect(page.locator('[data-ed="status"]')).to_contain_text("Saved to your library", timeout=10000)
    expect(page.locator("#toasts")).to_contain_text("Diagram saved", timeout=5000)

    # Zoom + layout changes mark the diagram dirty until saved again.
    z0 = page.locator('[data-ed="zoom-label"]').inner_text()
    page.click('[data-ed="zoom-in"]')
    expect(page.locator('[data-ed="zoom-label"]')).not_to_have_text(z0)
    page.select_option('[data-ed="layout"]', "horizontal")
    expect(page.locator('[data-ed="status"]')).to_contain_text("Unsaved changes")
    page.click('[data-ed="fit"]')
    page.click('[data-ed="relayout"]')
    page.click('[data-ed="save"]')
    expect(page.locator('[data-ed="status"]')).to_contain_text("Saved to your library", timeout=10000)

    # Downloads: SVG, PNG, PDF - real files with valid content.
    dl = tmp_path / "downloads"
    dl.mkdir()
    _d, svg_path = download_from_menu(page, '[data-ed="download"]', "SVG", str(dl), "diagram")
    svg_text = open(svg_path, encoding="utf-8").read()
    assert "<svg" in svg_text
    assert "Identify key elements of the water cycle" in svg_text
    assert "The water cycle" in svg_text
    _d, png_path = download_from_menu(page, '[data-ed="download"]', "PNG", str(dl), "diagram")
    png_bytes = open(png_path, "rb").read()
    assert png_bytes[:8] == b"\x89PNG\r\n\x1a\n" and len(png_bytes) > 5000
    _d, pdf_path = download_from_menu(page, '[data-ed="download"]', "PDF", str(dl), "diagram")
    pdf_bytes = open(pdf_path, "rb").read()
    assert pdf_bytes[:5] == b"%PDF-" and len(pdf_bytes) > 5000
    shot(page, shots_dir, "12-diagram-exports")
    log.assert_clean()

    # Back to the library: the saved flowchart is listed with a "Saved" badge.
    page.click('[data-ed="back"]')
    page.wait_for_selector(".diagram-card", timeout=10000)
    expect(page.locator(".diagram-card")).to_have_count(1)
    expect(page.locator(".diagram-card")).to_contain_text("Saved")
    expect(page.locator(".diagram-card")).to_contain_text("The water cycle")
    shot(page, shots_dir, "13-visual-library")

    # Reopen the saved diagram from the library: edits and layout persisted.
    page.locator(".diagram-card .diagram-thumb").first.click()
    page.wait_for_selector('[data-ed="svg"]', timeout=15000)
    page.wait_for_timeout(800)
    expect(page.locator('[data-ed="status"]')).to_contain_text("Saved to your library")
    assert page.locator('[data-ed="layout"]').input_value() == "horizontal"
    assert page.locator(".diagram-node-svg").count() == n0
    page.locator(".diagram-node-svg").nth(1).click()
    assert page.locator('[data-insp="label"]').input_value() == "Identify key elements of the water cycle"
    page.click('[data-ed="back"]')
    page.wait_for_selector("#visual-form", timeout=10000)

    # "My Saved Content" -> Diagrams tab now lists the saved diagram.
    page.goto(server + "/#/student/saved")
    page.wait_for_selector("[data-tab-content]")
    page.locator('[data-tab="diagrams"]').click()
    page.wait_for_selector("[data-tab-content] .diagram-card", timeout=10000)
    expect(page.locator("[data-tab-content] .diagram-card")).to_have_count(1)
    expect(page.locator('[data-tab-count="diagrams"]')).to_have_text("1")
    shot(page, shots_dir, "14-saved-content-diagrams")

    # ---- Mind map generation + unsaved-changes guard ----
    page.goto(server + "/#/student/visual")
    page.wait_for_selector("#visual-form")
    page.locator('[data-kind="mindmap"]').click()
    page.fill("#vis-topic", "Photosynthesis")
    page.click("#vis-submit")
    page.wait_for_selector('[data-ed="svg"]', timeout=25000)
    page.wait_for_timeout(900)
    assert page.locator(".diagram-node-svg").count() >= 6
    layout_labels = [t.strip() for t in page.locator('[data-ed="layout"] option').all_inner_texts()]
    assert layout_labels == ["Radial mind map", "Vertical tree", "Horizontal tree"], layout_labels
    expect(page.locator('[data-ed="status"]')).to_contain_text("Not saved yet")

    page.locator(".diagram-node-svg").first.click()
    page.wait_for_selector('[data-insp="label"]')
    page.locator('[data-insp="label"]').fill("Photosynthesis (edited)")
    expect(page.locator('[data-ed="status"]')).to_contain_text("Unsaved changes")
    page.click('[data-ed="back"]')
    page.wait_for_selector(".modal-backdrop", timeout=5000)
    expect(page.locator(".modal-backdrop")).to_contain_text("unsaved changes")
    confirm_dialog(page)  # discard
    page.wait_for_selector("#visual-form", timeout=10000)
    assert "#/student/visual?diagram=" not in page.url
    # The library lists both diagrams; only the flowchart is saved.
    expect(page.locator(".diagram-card")).to_have_count(2)
    expect(page.locator(".diagram-card", has_text="The water cycle")).to_contain_text("Saved")
    expect(page.locator(".diagram-card", has_text="Photosynthesis")).to_contain_text("Not saved")
    log.assert_clean()


# ===========================================================================
# 4. Staff assessment lifecycle + student exam + privacy
# ===========================================================================
def test_staff_assessment_lifecycle_student_exam_and_privacy(desktop, server, shots_dir):
    sctx, sp, slog = desktop()
    staff_email = unique_email("grace")
    register(sp, server, role="staff", name="Grace Hopper", email=staff_email)

    # ---------------- Creator: validation, AI draft, editing ----------------
    sp.goto(server + "/#/staff/creator")
    sp.wait_for_selector("#creator-form")
    sp.click('[data-creator-action="publish"]')
    sp.wait_for_selector("#creator-form .form-error")
    assert sp.locator("#creator-form .field.has-error").count() >= 1

    sp.fill("#as-title", "Cell Biology Quiz")
    sp.fill("#as-subject", "Biology")
    sp.fill("#as-description", "Short quiz on cell structure.")
    sp.fill("#as-instructions", "Answer all questions before the timer runs out.")
    sp.fill("#as-start", _dt_local(-10))
    sp.fill("#as-end", _dt_local(60 * 48))
    sp.fill("#as-duration", "30")
    sp.fill("#ai-subject", "Biology")
    sp.fill("#ai-topic", "Cell structure")
    sp.click("#ai-generate")
    sp.wait_for_selector("[data-qkey]", timeout=25000)
    expect(sp.locator("[data-qkey]")).to_have_count(9)
    totals = sp.locator("[data-paper-totals]").inner_text()
    assert "9" in totals and "21" in totals, totals
    assert sp.input_value("#as-subject") == "Biology"
    shot(sp, shots_dir, "15-assessment-creator")

    # Collapse / expand the first question.
    q1 = sp.locator("[data-qkey]").first
    q1.locator('[data-qact="collapse"]').click()
    expect(q1.locator('[data-qact="collapse"]')).to_have_attribute("aria-expanded", "false")
    q1.locator('[data-qact="collapse"]').click()
    expect(q1.locator('[data-qact="collapse"]')).to_have_attribute("aria-expanded", "true")

    # Edit the first question's text (persisted and shown to students later).
    q1.locator('[data-qfield="question_text"]').fill("EDITED BY STAFF: which statement about cell structure is correct?")
    expect(q1.locator("[data-q-summary]")).to_contain_text("EDITED BY STAFF")

    # Duplicate -> move down -> delete the copy (with confirmation dialog).
    q1.locator('[data-qact="duplicate"]').click()
    expect(sp.locator("[data-qkey]")).to_have_count(10)
    sp.locator("[data-qkey]").nth(1).locator('[data-qact="down"]').click()
    expect(sp.locator("[data-qkey]").nth(2).locator('[data-qfield="question_text"]')).to_have_value(
        "EDITED BY STAFF: which statement about cell structure is correct?")
    sp.locator("[data-qkey]").nth(2).locator('[data-qact="delete"]').click()
    sp.wait_for_selector(".modal-backdrop")
    assert "Delete this question?" in sp.locator(".modal-backdrop .modal-head h3").inner_text()
    confirm_dialog(sp)
    expect(sp.locator("[data-qkey]")).to_have_count(9)

    # Add a blank manual MCQ, then delete it (empty questions delete without a dialog).
    sp.locator('[data-add-type="mcq"]').click()
    expect(sp.locator("[data-qkey]")).to_have_count(10)
    sp.locator("[data-qkey]").last.locator('[data-qact="delete"]').click()
    expect(sp.locator("[data-qkey]")).to_have_count(9)
    totals = sp.locator("[data-paper-totals]").inner_text()
    assert "9" in totals and "21" in totals, totals

    # Preview before saving: 9 questions + the edited text.
    sp.click('[data-creator-action="preview"]')
    sp.wait_for_selector(".modal-backdrop .modal-xl", timeout=6000)
    expect(sp.locator(".modal-xl .q-card")).to_have_count(9)
    expect(sp.locator(".modal-xl")).to_contain_text("EDITED BY STAFF")
    shot(sp, shots_dir, "16-assessment-preview")
    sp.locator(".modal-xl .modal-foot .btn").click()
    sp.wait_for_selector(".modal-backdrop", state="detached")

    # Save draft -> URL carries the draft id; data survives a full page reload.
    sp.click('[data-creator-action="save"]')
    sp.wait_for_url(re.compile(r".*#/staff/creator/\d+$"), timeout=20000)
    aid = int(re.search(r"/creator/(\d+)$", sp.url).group(1))
    sp.wait_for_selector("[data-qkey]", timeout=15000)
    expect(sp.locator("[data-qkey]")).to_have_count(9)
    assert sp.locator('[data-creator-action="delete"]').count() == 1
    assert sp.input_value("#as-title") == "Cell Biology Quiz"
    sp.reload()
    sp.wait_for_selector("[data-qkey]", timeout=15000)
    expect(sp.locator("[data-qkey]")).to_have_count(9)
    assert "EDITED BY STAFF" in sp.locator("[data-qkey]").first.locator('[data-qfield="question_text"]').input_value()
    assert sp.input_value("#as-duration") == "30"
    shot(sp, shots_dir, "17-creator-draft-editing")

    # ---------------- Second draft -> deleted from Manage Assessments ----------------
    sp.goto(server + "/#/staff/creator")
    sp.wait_for_selector("#creator-form")
    sp.fill("#as-title", "Draft To Delete")
    sp.fill("#as-subject", "Chemistry")
    sp.fill("#as-start", _dt_local(-5))
    sp.fill("#as-end", _dt_local(60 * 24))
    sp.fill("#as-duration", "15")
    sp.fill("#ai-subject", "Chemistry")
    sp.fill("#ai-topic", "Atomic structure")
    sp.click("#ai-generate")
    sp.wait_for_selector("[data-qkey]", timeout=25000)
    expect(sp.locator("[data-qkey]")).to_have_count(9)
    sp.click('[data-creator-action="save"]')
    sp.wait_for_url(re.compile(r".*#/staff/creator/\d+$"), timeout=20000)
    sp.wait_for_selector("[data-qkey]")

    sp.goto(server + "/#/staff/assessments")
    sp.wait_for_selector(".assessment-card", timeout=10000)
    expect(sp.locator(".assessment-card")).to_have_count(2)
    draft2 = sp.locator(".assessment-card", has_text="Draft To Delete")
    draft2.locator('[data-act="delete"]').click()
    sp.wait_for_selector(".modal-backdrop")
    assert "Delete this draft?" in sp.locator(".modal-backdrop .modal-head h3").inner_text()
    confirm_dialog(sp)
    expect(sp.locator(".assessment-card")).to_have_count(1, timeout=10000)
    expect(sp.locator("#toasts")).to_contain_text("Draft deleted")

    # ---------------- Publish the first draft from the editor ----------------
    sp.locator(".assessment-card", has_text="Cell Biology Quiz").locator("a", has_text="Edit draft").click()
    sp.wait_for_url(re.compile(rf".*#/staff/creator/{aid}$"), timeout=10000)
    sp.wait_for_selector("[data-qkey]")
    expect(sp.locator("[data-qkey]")).to_have_count(9)
    sp.click('[data-creator-action="publish"]')
    sp.wait_for_selector("[data-published-code]", timeout=20000)
    code = sp.locator("[data-published-code]").inner_text().strip()
    assert re.fullmatch(r"[A-Z0-9]{4}-[A-Z0-9]{4}", code), code
    shot(sp, shots_dir, "18-publish-success")
    sp.locator("[data-copy-code]").click()
    sp.wait_for_timeout(400)
    assert sp.evaluate("navigator.clipboard.readText()") == code
    sp.click('[data-action="publish-done"]')
    sp.wait_for_url("**/#/staff/assessments", timeout=10000)
    sp.wait_for_selector(".assessment-card", timeout=10000)
    log_card = sp.locator(".assessment-card", has_text="Cell Biology Quiz")
    expect(log_card.locator(".ac-top .badge").first).to_have_text("Published")
    expect(log_card.locator("[data-access-code]")).to_have_text(code)
    expect(log_card).to_contain_text("Open now")
    expect(log_card).to_contain_text("9 questions")
    expect(log_card).to_contain_text("21 marks")
    shot(sp, shots_dir, "19-manage-assessments")

    # Status tabs filter the cards and update the URL.
    sp.locator('[data-tab-status="draft"]').click()
    expect(sp.locator("#page-slot")).to_contain_text("No draft assessments", timeout=8000)
    assert "status=draft" in sp.url
    sp.locator('[data-tab-status="published"]').click()
    expect(sp.locator(".assessment-card")).to_have_count(1, timeout=8000)
    assert "status=published" in sp.url
    sp.locator('[data-tab-status="closed"]').click()
    expect(sp.locator("#page-slot")).to_contain_text("No closed assessments", timeout=8000)
    sp.locator('[data-tab-status="all"]').click()
    expect(sp.locator(".assessment-card")).to_have_count(1, timeout=8000)

    # ---------------- Locked (read-only) view, close and reopen ----------------
    sp.goto(server + f"/#/staff/creator/{aid}")
    sp.wait_for_selector("#page-slot h1", timeout=10000)
    expect(sp.locator("#page-slot h1")).to_have_text("Cell Biology Quiz")
    expect(sp.locator("#page-slot")).to_contain_text("published")
    expect(sp.locator("#page-slot")).to_contain_text("locked")
    assert sp.locator("#creator-form").count() == 0
    assert sp.locator('[data-creator-action="publish"]').count() == 0
    shot(sp, shots_dir, "20-locked-assessment")

    sp.goto(server + "/#/staff/assessments")
    sp.wait_for_selector(".assessment-card", timeout=10000)
    card = sp.locator(".assessment-card", has_text="Cell Biology Quiz")
    card.locator('[data-act="close"]').click()
    sp.wait_for_selector(".modal-backdrop")
    assert "Close this assessment?" in sp.locator(".modal-backdrop .modal-head h3").inner_text()
    confirm_dialog(sp)
    expect(sp.locator(".assessment-card", has_text="Cell Biology Quiz").locator(".ac-top .badge").first).to_have_text("Closed", timeout=10000)
    expect(sp.locator("#toasts")).to_contain_text("Assessment closed")
    card = sp.locator(".assessment-card", has_text="Cell Biology Quiz")
    expect(card.locator('[data-act="reopen"]')).to_be_visible()
    shot(sp, shots_dir, "21-manage-closed")

    sp.goto(server + f"/#/staff/creator/{aid}")
    sp.wait_for_selector("#page-slot h1", timeout=10000)
    expect(sp.locator("#page-slot")).to_contain_text("closed")
    expect(sp.locator("#page-slot")).to_contain_text("locked")
    assert sp.locator("#creator-form").count() == 0

    sp.goto(server + "/#/staff/assessments")
    sp.wait_for_selector(".assessment-card", timeout=10000)
    sp.locator(".assessment-card", has_text="Cell Biology Quiz").locator('[data-act="reopen"]').click()
    sp.wait_for_selector(".modal-backdrop")
    assert "Reopen this assessment?" in sp.locator(".modal-backdrop .modal-head h3").inner_text()
    confirm_dialog(sp)
    expect(sp.locator(".assessment-card", has_text="Cell Biology Quiz").locator(".ac-top .badge").first).to_have_text("Published", timeout=10000)
    slog.assert_clean()

    # ---------------- Student: wrong code, details, start, exam ----------------
    tctx, tp, tlog = desktop()
    tlog.allow("POST", r"/api/student/assessments/lookup$", 404)
    student_email = unique_email("linus")
    register(tp, server, role="student", name="Linus Learner", email=student_email)

    tp.goto(server + "/#/student/assessments")
    tp.wait_for_selector("#lookup-form")
    expect(tp.locator("#attempts-list")).to_contain_text("No attempts yet", timeout=10000)

    tp.fill("#lookup-code", "ZZZZ-9999")
    tp.click("#lookup-submit")
    expect(tp.locator("#lookup-error")).to_contain_text("not valid", timeout=8000)
    assert tp.locator("[data-found-card]").count() == 0

    tp.fill("#lookup-code", code)
    tp.click("#lookup-submit")
    tp.wait_for_selector("[data-found-card]", timeout=10000)
    expect(tp.locator("[data-found-card] h2")).to_have_text("Cell Biology Quiz")
    expect(tp.locator("[data-found-card]")).to_contain_text("30 minutes")
    shot(tp, shots_dir, "22-student-assessment-found")

    tp.locator('[data-found-action="start"]').click()
    tp.wait_for_selector(".modal-backdrop")
    expect(tp.locator(".modal-backdrop")).to_contain_text("Start this assessment?")
    expect(tp.locator(".modal-backdrop")).to_contain_text("30 minutes")
    expect(tp.locator(".modal-backdrop")).to_contain_text("9 questions")
    confirm_dialog(tp)
    tp.wait_for_selector(".exam-root", timeout=15000)
    tp.wait_for_timeout(600)

    expect(tp.locator(".exam-title strong")).to_have_text("Cell Biology Quiz")
    expect(tp.locator(".exam-root .exam-q")).to_have_count(9)
    timer_text = tp.locator('[data-exam="timer-text"]').inner_text()
    assert re.fullmatch(r"(30:00|29:5\d)", timer_text), timer_text
    expect(tp.locator(".exam-root")).to_contain_text("EDITED BY STAFF")
    expect(tp.locator(".exam-root")).to_contain_text("Answer all questions before the timer runs out.")
    shot(tp, shots_dir, "23-exam-overlay")

    # The staff API (legitimately) exposes the answer key to staff only; use it to answer MCQs correctly.
    staff_api = sctx.request.get(server + f"/api/staff/assessments/{aid}")
    assert staff_api.ok, staff_api.text()
    full = staff_api.json()["assessment"]
    correct = {q["id"]: q["correct_option"] for q in full["questions"] if q["question_type"] == "mcq"}
    assert len(correct) == 5

    for qid, ci in correct.items():
        tp.locator(f"#exam-q-{qid} .exam-opt[data-opt='{ci}']").click()
    expect(tp.locator('[data-exam="answered-count"]')).to_have_text("5 of 9 answered")
    expect(tp.locator('[data-exam="save-state"]')).to_contain_text("All answers saved", timeout=10000)

    # Footer progress follows focus: moving into the last text box updates "Question X of 9".
    text_inputs = tp.locator("[data-text-input]")
    expect(text_inputs).to_have_count(4)
    tp.locator("[data-nav-q]").first.click()
    expect(tp.locator('[data-exam="qpos"]')).to_have_text("Question 1 of 9")
    last_input = text_inputs.nth(3)
    last_input.scroll_into_view_if_needed()
    last_input.focus()
    expect(tp.locator('[data-exam="qpos"]')).to_have_text("Question 9 of 9")
    expect(last_input).to_be_focused()
    shot(tp, shots_dir, "24-exam-answered")

    # ---------------- Reload mid-exam -> resume from the attempts list ----------------
    tp.reload()
    tp.wait_for_selector("#lookup-form", timeout=15000)
    expect(tp.locator("#attempts-list")).to_contain_text("Cell Biology Quiz", timeout=10000)
    resume_btn = tp.locator('[data-attempt-action="resume"]').first
    expect(resume_btn).to_be_visible(timeout=10000)
    shot(tp, shots_dir, "25-student-attempts-in-progress")
    resume_btn.click()
    tp.wait_for_selector(".exam-root", timeout=15000)
    tp.wait_for_timeout(600)
    expect(tp.locator(".exam-root .exam-q")).to_have_count(9)
    expect(tp.locator(".exam-opt.selected")).to_have_count(5)
    expect(tp.locator('[data-exam="answered-count"]')).to_have_text("5 of 9 answered")

    # Answer the four written questions and wait for autosave.
    sample = ("Key point one for cell structure. Key point two for cell structure. "
              "Introduction, core principle, example and conclusion.")
    text_inputs = tp.locator("[data-text-input]")
    for i in range(text_inputs.count()):
        box = text_inputs.nth(i)
        box.scroll_into_view_if_needed()
        box.fill(sample)
    expect(tp.locator('[data-exam="answered-count"]')).to_have_text("9 of 9 answered")
    expect(tp.locator('[data-exam="save-state"]')).to_contain_text("All answers saved", timeout=10000)
    shot(tp, shots_dir, "26-exam-all-answered")

    # Submit -> confirm -> score -> detailed result.
    tp.locator('[data-exam="submit-top"]').click()
    tp.wait_for_selector(".modal-backdrop")
    expect(tp.locator(".modal-backdrop .modal-body")).to_contain_text("All 9 questions have an answer")
    shot(tp, shots_dir, "27-submit-confirm")
    confirm_dialog(tp)
    tp.wait_for_selector(".exam-root .publish-success", timeout=25000)
    done = tp.locator(".exam-root .publish-success")
    expect(done).to_contain_text("Assessment submitted")
    expect(done).to_contain_text("13 / 21 marks", timeout=15000)
    expect(done).to_contain_text("61.9%")
    shot(tp, shots_dir, "28-exam-submitted")

    done.locator('[data-done="view"]').click()
    tp.wait_for_url(re.compile(r".*#/student/assessments/result/\d+$"), timeout=10000)
    tp.wait_for_selector("[data-review-list]", timeout=15000)
    tp.wait_for_timeout(400)
    expect(tp.locator(".score-hero")).to_contain_text("61.9%")
    expect(tp.locator("[data-review-q]")).to_have_count(9)
    expect(tp.locator(".score-hero")).to_contain_text("5 of 9 full credit")
    expect(tp.locator("[data-review-list]")).to_contain_text("Key point one for cell structure")
    expect(tp.locator("[data-review-list]")).to_contain_text("Model answer")
    shot(tp, shots_dir, "29-student-result", full_page=True)

    tp.locator('#page-slot a:has-text("Back to assessments")').last.click()
    tp.wait_for_selector("#lookup-form", timeout=10000)
    attempt_row = tp.locator("[data-attempt-row]").first
    expect(attempt_row).to_contain_text("Cell Biology Quiz", timeout=10000)
    expect(attempt_row).to_contain_text("13 / 21")
    expect(attempt_row).to_contain_text("61.9%")
    expect(attempt_row.locator('[data-attempt-action="result"]')).to_be_visible()
    shot(tp, shots_dir, "30-student-attempts-submitted")
    tlog.assert_clean()

    # ---------------- Staff participation & results: scores only, never answers ----------------
    sp.goto(server + f"/#/staff/participation/{aid}")
    sp.wait_for_selector("#page-slot table tbody tr", timeout=15000)
    part_body = sp.locator("#page-slot").inner_text()
    assert "Linus Learner" in part_body
    assert "Attended" in part_body
    assert "13 / 21" in part_body or "61.9%" in part_body
    for secret in ("Key point one for cell structure", "example and conclusion", "Introduction, core principle"):
        assert secret not in part_body, "participation page leaked student answer text"
    shot(sp, shots_dir, "31-staff-participation", full_page=True)

    sp.goto(server + f"/#/staff/results/{aid}")
    sp.wait_for_selector("#page-slot .page", timeout=15000)
    sp.wait_for_timeout(1000)
    res_body = sp.locator("#page-slot").inner_text()
    assert "61.9%" in res_body, res_body[:600]
    assert "Linus Learner" in res_body
    for needle in ("Key point one for cell structure", "example and conclusion", "Introduction, core principle",
                   "Your answer", "Model answer", "Suggested answer"):
        assert needle not in res_body, f"staff results page leaked student answer content: {needle!r}"
    shot(sp, shots_dir, "32-staff-results", full_page=True)

    # API-level privacy check: the staff-facing payload is a projection with no answer content.
    api_res = sctx.request.get(server + f"/api/staff/assessments/{aid}/results")
    assert api_res.ok, api_res.text()
    payload = api_res.json()
    raw = json.dumps(payload)
    for needle in ("Key point one for cell structure", "example and conclusion", "answer_text",
                   "selected_option", "Key point one"):
        assert needle not in raw, f"staff results API leaked {needle!r}"
    row = next(p for p in payload["participants"] if p["student_name"] == "Linus Learner")
    assert set(row.keys()) == {"student_ref", "student_name", "status", "score", "total_marks",
                               "percentage", "attempts", "submitted_at"}, row.keys()
    assert row["status"] == "Attended"
    assert row["score"] == 13 and row["total_marks"] == 21 and row["percentage"] == 61.9
    slog.assert_clean()
    tlog.assert_clean()


# ===========================================================================
# 5. Student Dashboard reflects real activity after the flows above
# ===========================================================================
def test_student_dashboard_shows_real_activity(desktop, server, shots_dir):
    ctx, page, log = desktop()
    email = unique_email("dash")
    register(page, server, role="student", name="Della Dashboard", email=email)
    page.wait_for_selector("#page-slot .hero-card")
    # Fresh account: empty states, no fabricated numbers.
    body = page.locator("#page-slot").inner_text()
    assert "Della" in body or "Welcome" in body
    shot(page, shots_dir, "33-student-dashboard-empty")

    # Generate a quiz and save it, then check the dashboard counters update.
    page.goto(server + "/#/student/mcq")
    page.wait_for_selector("#gen-form")
    page.fill("#gen-mcq-subject", "Mathematics")
    page.fill("#gen-mcq-topic", "Fractions")
    page.fill("#gen-mcq-count", "2")
    page.locator("#gen-mcq-count").blur()
    page.click("#gen-submit")
    page.wait_for_selector("[data-set-title]", timeout=25000)
    page.click('[data-action="toggle-save"]')
    expect(page.locator('[data-action="toggle-save"]')).to_contain_text("Saved", timeout=8000)

    page.goto(server + "/#/student/dashboard")
    page.wait_for_selector("#page-slot .hero-card")
    page.wait_for_timeout(300)
    dash = page.locator("#page-slot").inner_text()
    assert "Fractions" in dash
    shot(page, shots_dir, "34-student-dashboard-active")
    log.assert_clean()


# ===========================================================================
# 6. Staff visual learning, saved diagrams, profile
# ===========================================================================
def test_staff_visual_saved_diagrams_and_profile(desktop, server, shots_dir):
    ctx, page, log = desktop()
    email = unique_email("staffvis")
    register(page, server, role="staff", name="Prof. Diagram", email=email)

    page.goto(server + "/#/staff/visual")
    page.wait_for_selector("#visual-form")
    page.fill("#vis-subject", "Computing")
    page.fill("#vis-topic", "Enrollment funnel")
    page.fill("#vis-content", "Awareness, Application, Review, Enrolment")
    page.click("#vis-submit")
    page.wait_for_selector('[data-ed="svg"]', timeout=25000)
    page.wait_for_timeout(900)
    assert "#/staff/visual?diagram=" in page.url
    nodes = page.locator(".diagram-node-svg").count()
    page.fill('[data-ed="title"]', "Student Enrollment Funnel")
    page.click('[data-ed="save"]')
    expect(page.locator('[data-ed="status"]')).to_contain_text("Saved to your library", timeout=10000)

    # Back returns to staff Visual Learning; the saved-diagrams page lists it.
    page.click('[data-ed="back"]')
    page.wait_for_selector("#visual-form", timeout=10000)
    page.goto(server + "/#/staff/saved-diagrams")
    page.wait_for_selector(".diagram-card", timeout=10000)
    expect(page.locator(".diagram-card")).to_have_count(1)
    expect(page.locator(".diagram-card")).to_contain_text("Student Enrollment Funnel")
    expect(page.locator(".diagram-card")).to_contain_text("Saved")
    shot(page, shots_dir, "35-staff-saved-diagrams")

    # Open from Saved Diagrams: the editor's back button returns here.
    page.locator(".diagram-card .diagram-thumb").click()
    page.wait_for_selector('[data-ed="svg"]', timeout=15000)
    page.wait_for_timeout(700)
    assert "from=saved" in page.url
    expect(page.locator('[data-ed="back"]')).to_contain_text("Saved Diagrams")
    assert page.locator(".diagram-node-svg").count() == nodes
    page.click('[data-ed="back"]')
    page.wait_for_url("**/#/staff/saved-diagrams", timeout=10000)

    # Delete the diagram from the library (confirmation -> empty state).
    page.locator('.diagram-card [data-lib="delete"]').click()
    page.wait_for_selector(".modal-backdrop")
    assert "Delete this diagram?" in page.locator(".modal-backdrop .modal-head h3").inner_text()
    confirm_dialog(page)
    expect(page.locator(".diagram-card")).to_have_count(0, timeout=10000)
    expect(page.locator("#page-slot")).to_contain_text("No saved diagrams yet")

    # Staff profile: rename propagates to the sidebar/topbar.
    page.goto(server + "/#/staff/profile")
    page.wait_for_selector("#profile-form")
    page.wait_for_timeout(400)
    assert "Staff" in page.locator("#page-slot").inner_text()
    page.fill("#prof-name", "Prof. Ada Diagram")
    page.click("#prof-name-save")
    expect(page.locator('[data-shell="user-name"]')).to_have_text("Prof. Ada Diagram", timeout=8000)
    expect(page.locator('[data-shell="user-name-top"]')).to_have_text("Prof. Ada Diagram")
    log.assert_clean()


# ===========================================================================
# 7. Mobile responsive layout: drawer navigation + no horizontal overflow
# ===========================================================================
def test_mobile_responsive_student_and_staff(mobile, server, shots_dir):
    ctx, page, log = mobile()
    register(page, server, role="student", name="Mia Mobile", email=unique_email("mobile"))
    assert page.locator("#menu-btn").is_visible()
    # The sidebar is off-canvas until the menu button opens the drawer.
    assert not page.locator("#sidebar").evaluate("el => el.classList.contains('open')")
    shot(page, shots_dir, "36-mobile-student-dashboard")
    assert_no_horizontal_overflow(page, "mobile student dashboard")

    page.click("#menu-btn")
    expect(page.locator("#sidebar")).to_have_class(re.compile(r"\bopen\b"))
    assert page.locator("#menu-btn").get_attribute("aria-expanded") == "true"
    shot(page, shots_dir, "37-mobile-navigation-drawer")
    page.locator('#sidebar a.nav-item[data-nav="/student/mcq"]').click()
    page.wait_for_url("**/#/student/mcq", timeout=10000)
    expect(page.locator("#sidebar")).not_to_have_class(re.compile(r"\bopen\b"))
    page.wait_for_selector("#gen-form")
    assert_no_horizontal_overflow(page, "mobile MCQ generator")
    shot(page, shots_dir, "38-mobile-mcq-generator")

    for route, ready, label in (
        ("/student/assessments", "#lookup-form", "assessments"),
        ("/student/visual", "#visual-form", "visual learning"),
        ("/student/saved", "[data-tab-content]", "saved content"),
        ("/student/history", "#history-filters", "history"),
        ("/student/profile", "#profile-form", "profile"),
        ("/student/short", "#gen-form", "short answer generator"),
        ("/student/long", "#gen-form", "long answer generator"),
        ("/student/bank", "#bank-form", "question bank"),
    ):
        page.goto(server + "/#" + route)
        page.wait_for_selector(ready, timeout=10000)
        page.wait_for_timeout(350)
        assert_no_horizontal_overflow(page, f"mobile {label}")
    log.assert_clean()

    # ---- staff on mobile ----
    sctx, sp, slog = mobile()
    register(sp, server, role="staff", name="Sami Staff", email=unique_email("mobilestaff"))
    assert_no_horizontal_overflow(sp, "mobile staff dashboard")
    sp.click("#menu-btn")
    expect(sp.locator("#sidebar")).to_have_class(re.compile(r"\bopen\b"))
    sp.locator('#sidebar a.nav-item[data-nav="/staff/creator"]').click()
    sp.wait_for_url("**/#/staff/creator", timeout=10000)
    sp.wait_for_selector("#creator-form")
    assert_no_horizontal_overflow(sp, "mobile assessment creator")
    shot(sp, shots_dir, "39-mobile-staff-creator")
    for route, ready, label in (
        ("/staff/assessments", "#page-slot .page", "manage assessments"),
        ("/staff/results", "#page-slot .page", "results and scores"),
        ("/staff/visual", "#visual-form", "staff visual learning"),
        ("/staff/saved-diagrams", "#page-slot .page", "saved diagrams"),
        ("/staff/profile", "#profile-form", "staff profile"),
    ):
        sp.goto(server + "/#" + route)
        sp.wait_for_selector(ready, timeout=10000)
        sp.wait_for_timeout(350)
        assert_no_horizontal_overflow(sp, f"mobile {label}")
    slog.assert_clean()

    for c in (ctx, sctx):
        c.close()


# ===========================================================================
# 8. Exam auto-submit when the timer reaches zero (real one-minute timer)
# ===========================================================================
def test_exam_auto_submits_saved_answers_when_timer_reaches_zero(desktop, server, shots_dir):
    """Uses the minimum duration (1 minute) so the real timer actually expires."""
    sctx, sp, slog = desktop()
    register(sp, server, role="staff", name="Tina Timer", email=unique_email("timerstaff"))

    sp.goto(server + "/#/staff/creator")
    sp.wait_for_selector("#creator-form")
    sp.fill("#as-title", "One Minute Sprint")
    sp.fill("#as-subject", "Physics")
    sp.fill("#as-start", _dt_local(-5))
    sp.fill("#as-end", _dt_local(60 * 24))
    sp.fill("#as-duration", "1")
    sp.fill("#ai-subject", "Physics")
    sp.fill("#ai-topic", "Forces")
    sp.click("#ai-generate")
    sp.wait_for_selector("[data-qkey]", timeout=25000)
    expect(sp.locator("[data-qkey]")).to_have_count(9)
    sp.click('[data-creator-action="publish"]')
    sp.wait_for_selector("[data-published-code]", timeout=20000)
    code = sp.locator("[data-published-code]").inner_text().strip()
    sp.click('[data-action="publish-done"]')
    sp.wait_for_url("**/#/staff/assessments", timeout=10000)

    sctx2, tp, tlog = desktop()
    register(tp, server, role="student", name="Tommy Timed", email=unique_email("timerstudent"))
    tp.goto(server + "/#/student/assessments")
    tp.wait_for_selector("#lookup-form")
    tp.fill("#lookup-code", code)
    tp.click("#lookup-submit")
    tp.wait_for_selector("[data-found-card]", timeout=10000)
    tp.locator('[data-found-action="start"]').click()
    tp.wait_for_selector(".modal-backdrop")
    expect(tp.locator(".modal-backdrop")).to_contain_text("1 minutes")
    confirm_dialog(tp)
    tp.wait_for_selector(".exam-root", timeout=15000)
    tp.wait_for_timeout(500)
    timer_text = tp.locator('[data-exam="timer-text"]').inner_text()
    assert re.fullmatch(r"(01:00|00:5\d)", timer_text), timer_text
    expect(tp.locator(".exam-root .exam-q")).to_have_count(9)

    # Answer the five MCQs (correctly) and one written question; wait for autosave.
    staff_api = sctx.request.get(server + "/api/staff/assessments")
    aid = next(a["id"] for a in staff_api.json()["items"] if a["title"] == "One Minute Sprint")
    full = sctx.request.get(server + f"/api/staff/assessments/{aid}").json()["assessment"]
    correct = {q["id"]: q["correct_option"] for q in full["questions"] if q["question_type"] == "mcq"}
    for qid, ci in correct.items():
        tp.locator(f"#exam-q-{qid} .exam-opt[data-opt='{ci}']").click()
    first_text = tp.locator("[data-text-input]").first
    first_text.scroll_into_view_if_needed()
    first_text.fill("Key point one for forces. Key point two for forces.")
    expect(tp.locator('[data-exam="answered-count"]')).to_have_text("6 of 9 answered")
    expect(tp.locator('[data-exam="save-state"]')).to_contain_text("All answers saved", timeout=10000)
    shot(tp, shots_dir, "40-exam-one-minute-timer")

    # Do not click Submit: wait for the timer to hit zero and the app to submit by itself.
    tp.wait_for_selector(".exam-root .publish-success", timeout=90000)
    done = tp.locator(".exam-root .publish-success")
    expect(done).to_contain_text("Assessment submitted")
    expect(done).to_contain_text("Time ran out, so your saved answers were submitted automatically.", timeout=10000)
    expect(done).to_contain_text("5 / 21 marks", timeout=15000)
    expect(done).to_contain_text("23.8%")
    shot(tp, shots_dir, "41-exam-auto-submitted")

    # The auto-submitted attempt is visible to staff as Attended with the saved score.
    sp.goto(server + f"/#/staff/participation/{aid}")
    sp.wait_for_selector("#page-slot table tbody tr", timeout=15000)
    part_body = sp.locator("#page-slot").inner_text()
    assert "Tommy Timed" in part_body and "Attended" in part_body
    assert "Key point one for forces" not in part_body
    expect(sp.locator("#page-slot tbody tr").first).to_contain_text("5 / 21")

    # Student returns to the assessments page; the attempts list shows the auto-submitted attempt.
    tp.locator('.exam-root [data-done="back"]').click()
    tp.wait_for_selector("[data-attempt-row]", timeout=10000)
    expect(tp.locator("[data-attempt-row]").first).to_contain_text("auto-submitted when time ran out")
    expect(tp.locator("[data-attempt-row]").first).to_contain_text("5 / 21")
    shot(tp, shots_dir, "42-student-attempts-auto-submitted")
    slog.assert_clean()
    tlog.assert_clean()
