# NUNMATHI — Development Progress

> Single source of truth for what is built, tested, and remaining.
> Last updated: 2026-01-02 (final verification pass).

---

## 0. Existing Project Inspection (Phase 0)

**Inspection date:** 2026-01-01

### Findings
| Check | Result |
|---|---|
| Workspace contents | `C:\Users\KiTE\OneDrive\Desktop\assessment` was **completely empty** (0 files, 0 folders, no hidden files, not a git repo) |
| Existing frontend | None |
| Existing backend | None |
| Existing database config | None |
| Existing packages / lockfiles | None |
| Existing docs | None |
| Secrets in environment | No `GEMINI_API_KEY` / `GOOGLE_API_KEY` present in the environment |

### Environment capabilities verified
- Python **3.11.9**, pip 24.0
- Node **24.21.0**, npm 11.19.0 (used only for `node --check` syntax checks — the app itself is Python + vanilla JS, no build step)
- Pre-installed: Flask 3.1.0, Flask-SQLAlchemy 3.1.1, Flask-Cors 5.0.0, google-genai 2.17.0, pydantic 2.13.4, python-docx 1.1.2, pypdf 7.4.2, pytest 8.3.4, PyMuPDF 1.25.1, pillow
- Installed for this project: `reportlab 5.2.0` (server-side PDF export), `playwright 1.66.1` (browser E2E testing only)
- System browsers: Google Chrome + Microsoft Edge available (used by Playwright via `channel="chrome"`)
- Network: Gemini API endpoint reachable (probe with invalid key returned `400 INVALID_ARGUMENT / API_KEY_INVALID` — error mapping implemented accordingly); PyPI reachable

### Decisions (no existing architecture to preserve)
| Area | Decision | Rationale |
|---|---|---|
| Backend | **Python + Flask 3** REST API (app factory) | Spec preference: Python backend, REST; Flask is lightweight |
| Frontend | **Vanilla HTML + CSS + ES-module JavaScript** SPA served by Flask | Spec preference: HTML/CSS/JS; no build step; no unrelated framework introduced |
| Database | **SQLite** via SQLAlchemy ORM (`DATABASE_URL` env override) | No existing DB; SQLite for initial development, ORM keeps the layer upgradeable to PostgreSQL/MySQL |
| AI | **Google Gemini** via official `google-genai` SDK, structured JSON output (Pydantic schemas) | Spec requires Gemini; key only on server (`GEMINI_API_KEY`) |
| Auth | Server-side sessions (hashed token in DB) in `HttpOnly` cookie + CSRF token header + Werkzeug `scrypt` password hashing | Secure session management, real logout/revocation, no JWT in localStorage |
| Exports | PDF via reportlab (server), DOCX via python-docx (server), TXT/JSON; diagrams: SVG + PNG (canvas) + PDF (vendored jsPDF, client-side) | Real downloadable files |
| Vendor assets | jsPDF 2.5.1 UMD, Plus Jakarta Sans + JetBrains Mono woff2 vendored locally | No runtime CDN dependency |
| Test AI | Deterministic `FakeAI` injected only by `tests/` and `tests/e2e/server.py`; production always builds the real `GeminiClient` | No fake AI in production; no live key exists in this environment |

---

## 1. Development Checklist (from specification)

### Phase 1 — Foundation, DB, Auth, Roles
- [x] Project skeleton (backend / frontend / tests / scripts), requirements.txt, .env.example, .gitignore
- [x] Flask app factory, config, error handling, SPA serving
- [x] SQLAlchemy models + SQLite (FK enforcement) + relationships
- [x] Registration / login / logout / session management / password hashing
- [x] Student & Staff roles, staff signup access code, RBAC decorators, CSRF protection
- [x] Profile & change password

### Phase 2 — Dashboards, Navigation, Responsive UI
- [x] Design system (dark theme, tokens, typography, components)
- [x] Auth pages (login / register) with role selection
- [x] App shell: role-specific sidebars (exact items from spec), topbar, mobile drawer
- [x] Student dashboard + Staff dashboard (real stats from DB)
- [x] Hash router with protected routes & role guards
- [x] Profile page, logout

### Phase 3 — Gemini AI Layer
- [x] `GeminiClient` wrapper (structured JSON, timeouts, retries, error mapping)
- [x] AI service layer with prompt builders & Pydantic schemas
- [x] Rate limiting, clear error messages, output validation + corrective retries

### Phase 4 — Question Generators
- [x] MCQ Generator (subject, topic, subtopic, count, difficulty, Bloom, source material)
- [x] Short Answer Generator (marks presets + custom)
- [x] Long Answer Generator (5/10/13 + custom, depth scales with marks)
- [x] Custom Question Bank Generator (dynamic categories, exact configuration)
- [x] Regenerate, save, history, download (PDF / DOCX / TXT / JSON)

### Phase 5 — Bloom & Difficulty Customization
- [x] Independent Bloom editor (enable/disable levels, counts, % auto-calculated)
- [x] Independent Difficulty editor (easy/medium/hard counts, mixed)
- [x] Server-side validation that generated distribution == requested distribution
- [x] No hardcoded Bloom↔difficulty coupling

### Phase 6 — Visual Learning (Students + Staff)
- [x] Flowchart generation (start/end/process/decision, validated graph)
- [x] Mind map generation (root, branches, subtopics, hierarchy)
- [x] Diagram editor: edit text, add/delete nodes, connect/reconnect, colors, layouts, zoom, pan, fit
- [x] PNG / PDF / SVG downloads (real diagram, verified)
- [x] Save, list, reopen, edit, download again (ownership-scoped)

### Phase 7 — Staff Assessment Creator
- [x] Assessment form (title, subject, description, instructions, duration, window, settings)
- [x] Question paper builder: AI draft generation (types/marks/Bloom/difficulty) + manual question editor
- [x] Live totals, preview before publishing, validation
- [x] Save draft, publish → unique access code, manage (close/reopen/delete draft)

### Phase 8 — Student Assessment Participation
- [x] Enter code → validate → show instructions → start → timer
- [x] Autosave, resume after interruption, server-enforced timer & auto-finalize
- [x] Submit once (unless staff allows multiple attempts), score calculation (MCQ auto + AI-graded subjective with deterministic fallback)
- [x] Student results view honoring `show_results`

### Phase 9 — Staff Attendance & Results (privacy enforced)
- [x] Student Participation page (who attended, status, score)
- [x] Results & Scores page (total participants, average, completion stats)
- [x] Backend privacy: staff responses never include answers; dedicated projection queries; tests

### Phase 10 — QA, Security, Documentation
- [x] Pytest suite (auth, RBAC, generation, validation, diagrams, assessments, privacy, exports)
- [x] Playwright browser E2E (real UI flows, downloads, screenshots desktop+mobile)
- [x] Bug fixes from testing
- [x] README.md, .env.example, DEVELOPMENT_PROGRESS.md finalization
- [x] `scripts/check_gemini.py` live connectivity check (requires the user's key; missing-key and invalid-key paths verified, success path needs a real key)

---

## 2. Phase Log

### Backend milestone — Phases 1, 3, 4, 5 (backend) + 6–9 (backend APIs) — DONE & TESTED
- **Phase 1:** app factory, config, SQLite + SQLAlchemy models (users, sessions, question sets, diagrams, assessments, questions, attempts, attempt answers), scrypt password hashing, server-side sessions in HttpOnly cookies, CSRF protection, RBAC decorators, staff signup access code.
- **Phase 3:** `GeminiClient` (google-genai, structured JSON via Pydantic schemas, retries with backoff, mapped errors for invalid key / 429 / 5xx / timeouts / safety blocks), prompts, orchestration + strict validation layer with corrective retries.
- **Phase 4/5:** MCQ, short, long, custom bank generators; exact slot-based allocation so Bloom × difficulty × marks × type match the request; validation before generation; regenerate/save/rename/delete; PDF/DOCX/TXT/JSON exports; rate limiting.
- **Phase 6 (API):** flowchart & mind map generation with graph validation (single start, reachable nodes, labelled decision branches, mind-map hierarchy), diagram CRUD/sanitize.
- **Phase 7/8/9 (API):** assessment drafts, publish with unique codes, close/reopen, student lookup/start/autosave/submit/result, server-enforced timer + grace, MCQ auto-grading + Gemini subjective grading with deterministic fallback, staff results projection that never touches answer rows.
- **Backend tests:** `python -m pytest tests -q --ignore=tests/e2e` → **134 passed** (98.34 s).

### Frontend milestone — Phase 2 + all UI for Phases 4–9 — DONE & TESTED
- **Design system:** dark premium theme (`app.css` tokens, typography with vendored Plus Jakarta Sans / JetBrains Mono, cards, badges, modals, toasts, dropdown menus, tabs, empty states, form helpers, focus-visible rings, reduced-motion support).
- **Auth UI:** login + register with client validation, role choice, staff access-code field, server errors inline, deep-link `next` handling.
- **Shell:** student and staff sidebars with exactly the spec'd items, topbar with AI status pill and user identity, mobile off-canvas drawer (`#menu-btn`), logout confirmation.
- **Dashboards:** real `/api/dashboard` stats, recent sets/diagrams/assessments/attempts, Bloom & question-mix bars, quick actions, empty states.
- **Generators:** MCQ / Short / Long / Custom Question Bank forms with subject/topic/subtopic/unit, count & marks (presets + custom), independent Bloom and difficulty distribution editors with auto percentages, study-material paste/upload (PDF/DOCX/TXT/MD) via `/api/extract-text`, summary tiles, validation, progress state, result viewer with answer-key toggle, rename/regenerate/save/delete, export menus.
- **Question set viewer:** numbered cards, answer key toggle, stats, PDF/DOCX/TXT/JSON downloads, save/unsave, rename, regenerate (keeps old set in history), delete.
- **Library:** My Saved Content (sets + diagrams tabs with live counts, search, unsave/delete), History (type filters, search, star, download, delete, open set).
- **Visual Learning:** flowchart/mind map form (kind cards, topic/subject/notes, study material), AI generate → editor; diagram library with thumbnails, save star, delete; Saved Diagrams page for staff; My Saved Content → Diagrams tab for students.
- **Diagram editor:** SVG canvas with pan/zoom/fit, select/move nodes (pointer events), node inspector (label, type, colour), edge inspector (label, colour, reconnect from/to, delete), add node (auto-connects from selection), connect tool, delete, three layouts (flowchart vertical/horizontal; mindmap radial/vertical/horizontal), re-arrange, dirty tracking, Save (PUT), unsaved-changes navigation guard, downloads SVG/PNG/PDF, back navigation.
- **Staff Assessment Creator:** details + schedule + duration + settings; AI draft panel (types, counts, marks, Bloom/difficulty via `bankConfig`); manual question editor (edit text, options, correct answer, marks, Bloom, difficulty, model answer, key points, explanation; add/duplicate/up/down/collapse/delete); live paper totals; preview; save draft; publish with access-code dialog + copy; delete draft; read-only locked view for published/closed; validation client + server.
- **Manage Assessments:** status tabs (all/draft/published/closed, URL `?status=`), cards with code + copy, windows, stats, edit/publish/close/reopen/delete/jump actions, empty states.
- **Student Participation & Results and Scores:** per-assessment selector, privacy note, stats cards, participation table (search, status filter, sorting where implemented), score distribution buckets, top performers; strictly attendance/scores only — no answer text rendered anywhere.
- **Student Assessments:** access-code lookup (normalised input), found card with details/eligibility actions, confirmation dialog, full-screen exam overlay (instructions, question cards, navigator, timer, save indicator, answered count, focus-synced position, autosave, submit with warning, auto-submit at zero with retries), resume from attempts list, result page with score ring, per-question review (only when `show_results`), attempts list; navigation + `beforeunload` guards while an attempt is active.
- **Profile:** rename (propagates to sidebar/topbar), change password (signs out other sessions), AI status refresh, account facts.
- Earlier UI work was exercised with throw-away browser smoke scripts during development; the permanent coverage is the Playwright suite in `tests/e2e/`.

### Browser E2E + fixes — Phase 10 — DONE & TESTED
- `tests/e2e/conftest.py`: session fixtures start `tests/e2e/server.py` (real Flask app + FakeAI + temp SQLite) on a free port; desktop contexts 1440×900 with clipboard permissions; mobile contexts 390×844 touch; `UiLog` fails a test on any page error, unexpected console error, unexpected HTTP ≥ 400 or non-aborted failed request.
- `tests/e2e/helpers.py`: registration/login/logout through the real UI, confirm dialog, sidebar labels, download helper, horizontal-overflow assertion, screenshots.
- `tests/e2e/test_e2e.py` — 8 tests, all eight passing together in the final run (see §4):
  1. Auth, registration validation, staff code, RBAC redirects, deep-link return, sidebars.
  2. Student generators (MCQ, Bank, Short, Long), upload/clear study material, answer-key toggle, rename (validation + Enter), regenerate, save, real PDF/DOCX/TXT/JSON downloads, saved content, history, profile rename + password change + re-login.
  3. Visual Learning: flowchart + mind map generation, editor edits, add/connect/delete, layout/zoom/fit, save, real SVG/PNG/PDF downloads, library, reopen persisted diagram, saved-content diagrams tab, unsaved-changes guard.
  4. Staff assessment lifecycle (creator validation, AI draft 9 Q / 21 marks, collapse/edit/duplicate/move/delete/add, preview, save draft, reload persistence, second draft deleted from Manage, publish + clipboard code, status tabs, locked views, close/reopen) + student wrong code → found → start → exam → autosave → reload/resume → submit → score `13 / 21` / `61.9%` → review + attempts + staff participation/results privacy (page + API payload).
  5. Student dashboard reflects real activity after generating/saving.
  6. Staff visual learning, saved diagrams page (open with `from=saved`, back, delete), staff profile rename.
  7. Mobile responsive: drawer toggle, no horizontal overflow across student and staff pages.
  8. Real one-minute timer expiry: saved answers auto-submitted at zero (`5 / 21`, `23.8%`), success panel confirms the automatic submission, staff see Attended with saved score, attempts list marks "auto-submitted when time ran out".
- Screenshots from these runs are written to `docs/screenshots/` (42 files: `01-…` to `42-…`) and referenced in the README.

---

## 3. Bugs found and fixed during testing

| # | Area | Bug | Root cause | Fix |
|---|---|---|---|---|
| 1 | Router/pages | After registering (dashboard loading), navigating to another page (e.g. MCQ) showed the new URL/topbar but the page body still showed the old dashboard, or the late dashboard response overwrote the new page. | Router awaited `route.page(...)` before registering cleanup; async pages wrote `root.innerHTML` after `await` with no way to know the user had left. | Added navigation generations in `router.js` (`navSeq`, `renderReqSeq`): concurrent renders supersede earlier ones, `ctx.isStale()` tells a page it has been superseded, `detachPage()` invalidates in-flight pages, and a stale page's cleanup is never registered. Guarded async writes with `ctx.isStale()` in `dashboard.js` (both roles), `profile.js`, `visual.js` (open + generate), `questionSets.js` (set detail), `assessments_staff.js` (creator, participation, results overview + detail) and `assessments_student.js` (result page). `generator.js` already used its `pageToken` pattern. |
| 2 | Generators | Study-material upload/clear selectors (`[data-source="mcq"] …`) found no element; the source box was rendered as `data-source="gen-mcq"`. | The generator passed its form-id prefix (`gen-${kind}`) to `sourceHtml()`/`mountSource()` instead of the kind key. | Pass `kind` (`mcq`/`short`/`long`) to `sourceHtml`/`mountSource`, matching the bank (`bank`) and visual (`vis`) pages. |
| 3 | My Saved Content | The other tab's counter stayed `–` until that tab was opened; the search box was still shown on the Diagrams tab (where it does nothing). | Each tab loaded independently on first open; `searchBox.hidden` had a leftover `&& false`. | Background prefetch of the other list after the first load (with a non-clobbering guard for concurrent/error cases) so both counters are accurate immediately; `searchBox.hidden = tab !== 'sets'`. |
| 4 | Diagram exports | Downloaded SVG did not contain the edited node label or the diagram title as text. | Node labels are wrapped into several `<tspan>` lines, so the full phrase was split; the title was only in `aria-label`; exported PNG/PDF also had no title. | Exported SVG/PNG/PDF now draw the diagram title as a visible header and include a document `<title>`; every node group carries `<title>` with its full label (tooltip + accessibility + searchable text). Thumbnails stay compact (no title band). |
| 5 | Dialogs | Pressing Enter in the rename prompt did not save. | `ui.js` looked for `#prompt-save`, but `openModal` exposes button actions as `data-action`. | Query `[data-action="prompt-save"]`. |
| 6 | Diagram editor | Node clicks were lost after pointer capture; nodes could not be selected with a click following a drag/pan. | Pointer capture retargets the follow-up `click` to the `<svg>` element. | Handle selection in the pointer handlers / on the SVG using coordinates (`handleConnectClick` etc.) as implemented in `editor.js`; E2E exercises select, add, connect, relabel, delete via real events. |
| 7 | Generators | Screen state could leak between pages / TDZ errors when generator state was refactored to a shared module. | Shared module-level `root` not reset on entry; `pageToken` declared after use in a prior iteration. | Entry points set `root`, bump `pageToken`, return a cleanup that bumps it again; helpers are function-scoped. |
| 8 | Exam overlay | Footer "Question X of N" did not follow focus moving into a question's text box; `[data-nav-q]` clicks worked. | Only explicit navigation updated the indicator. | A `focusin` listener on the overlay updates position/active question whenever focus enters a `.exam-q` (typing/tabbbing included); verified by E2E test 4. |
| 9 | Exam auto-submit | Auto-submit path needed verification with a real timer, not a mocked clock. | — | E2E test 8 uses the minimum 1-minute duration: answers are autosaved, the client submits at zero, the server accepts it, and the result/staff views show the saved score. |
| 10 | Toasts | Toast stack could overlap or sit under the mobile drawer/nav. | Fixed positioning offsets. | Toast container placed above overlays with safe-area offsets; E2E asserts toast text appears. |
| 11 | Timed exams | An automatic submit fired when the countdown reached `00:00` was recorded as a manual submission (`submission_reason = "manual"`), so the result and attempts list did not say it was auto-submitted. | The countdown is computed from whole-second server values, so the client can submit up to ~1 s before the stored deadline; the server classified `now > expires_at` only. | The client now sends `auto: true` with a countdown-zero submit. The server records `time_expired` when the request is actually past the deadline **or** when it is flagged auto and lands within a 3-second tolerance of the deadline (a manual submit is unchanged, and a false `auto` claim far from the deadline is still `manual`). Covered by a new backend test in `tests/test_attempts.py` and browser E2E test 8. |

---

## 4. Test evidence (this workspace, final pass)

Environment: Windows, Python 3.11.9, Playwright 1.66.1, Google Chrome (headless via `channel="chrome"`), no `GEMINI_API_KEY`.

| Command | Result |
|---|---|
| `python -m pytest tests -q --ignore=tests/e2e` | **134 passed** (98.34 s), including `tests/test_attempts.py` (13 passed) |
| `node --check` on changed JS files (`router.js`, `dashboard.js`, `profile.js`, `visual.js`, `questionSets.js`, `assessments_staff.js`, `assessments_student.js`, `generator.js`, `diagram/render.js`, `diagram/editor.js`) | OK (no syntax errors) |
| `python scripts/check_gemini.py` (no key) | exit 2 — missing-key guidance, nothing sent |
| `GEMINI_API_KEY=invalid… python scripts/check_gemini.py` | exit 1 — request reached Gemini and mapped to `ai_auth_failed` |
| `python -m pytest tests/e2e/test_e2e.py -q -k "visual_learning"` | 1 passed |
| `python -m pytest tests/e2e/test_e2e.py -q -k "lifecycle"` | 1 passed |
| `python -m pytest tests/e2e/test_e2e.py -q -k "dashboard_shows or staff_visual or mobile_responsive"` | 3 passed |
| `python -m pytest tests/e2e/test_e2e.py -q -k "auto_submits"` | 1 passed (77.08 s) after the auto-submit classification and test-flow fixes |
| **Final full suite:** `python -m pytest tests/e2e -q` | **8 passed in 165.98 s** (see §4.1) |

(Earlier in development, `test_auth_rbac_sidebar_and_validation` and `test_student_generators_exports_and_library` were also each run and passed individually; the final full-suite run above is the authoritative result for all eight together.)

### 4.1 Final full browser suite

`python -m pytest tests/e2e -q` → **8 passed in 165.98 s (0:02:45)** — all desktop + mobile flows, including the real 1-minute timer auto-submit. The run regenerated all 42 screenshots (`docs/screenshots/01-…` to `42-…`; 42 files verified on disk).

### What the tests actually assert
- **Backend (134):** registration/login/logout/session revocation, password change, staff signup code, RBAC on every role boundary, CSRF enforcement, validation for every generator, exact Bloom/difficulty allocation, Gemini orchestration with deterministic `FakeAI` (corrective retries, malformed output, provider failures), exports (PDF/DOCX/TXT/JSON content), upload text extraction (PDF/DOCX/TXT/MD + rejections), visual graph validation/CRUD, assessment draft/publish/close/reopen rules, access-code lookup, timed attempts, autosave, resume, submission, timer expiry + grace (including client-flagged auto-submit classification near the deadline), MCQ + subjective grading (AI and deterministic fallback), and staff privacy (no answer fields/content in staff payloads).
- **Browser (8):** the real UI in headless Chrome against the real Flask server; real downloads validated by file signature/content (question-set PDF `%PDF-`, DOCX `PK`, TXT, JSON; diagram SVG content, PNG signature, PDF header); desktop 1440×900 and mobile 390×844 layouts; zero unexpected console/page/network errors via `UiLog`.

---

## 5. Verified vs not verified in this environment

**Verified**
- All 134 backend tests and all 8 browser E2E tests pass on the real app (see §4).
- Real file downloads: question-set PDF, DOCX, TXT, JSON; diagram SVG (contains title + edited label), PNG, PDF.
- Mobile drawer + no horizontal overflow on tested student and staff pages.
- Real one-minute timer auto-submit with saved answers, score `5 / 21` (`23.8%`): the success panel says "Time ran out, so your saved answers were submitted automatically…", the student's attempts list shows "auto-submitted when time ran out", and staff see Attended with the saved score.
- Staff privacy end-to-end: participation/results pages and API payload contain scores/attendance only; answer text and answer field names absent; participant row keys exactly `student_ref, student_name, status, score, total_marks, percentage, attempts, submitted_at`.
- Gemini error paths: missing key → HTTP 503 "AI is not configured…" and `check_gemini.py` exit 2; invalid key reaches Gemini → mapped `ai_auth_failed` (exit 1).

**Not verified here (requires the owner's setup)**
- Live Gemini success path: real generation quality, grading accuracy and latency with a valid `GEMINI_API_KEY` (exit 0 of `scripts/check_gemini.py`). The request path was proven to reach Google; everything downstream is covered against the deterministic fake.
- Production deployment behind a real WSGI server/HTTPS (defaults are dev-server oriented; see README limitations).
- Browsers other than Chrome (the UI uses standard DOM APIs and was not cross-browser tested).
- Database engines other than SQLite (SQLAlchemy URLs work in config, but only SQLite was exercised).

---

## 6. Remaining work / hand-off notes
- No specification feature is known to be unimplemented. The only unverified area is live Gemini behaviour, which cannot be exercised without a real key.
- Before first real use: copy `.env.example` → `.env`, set `GEMINI_API_KEY` and a real `STAFF_SIGNUP_CODE`, run `python scripts/check_gemini.py`, then `python app.py`.
- If dependencies change: `pip install -r requirements.txt`; for browser tests only, Chrome must be installed (or switch `channel="chrome"` to Playwright's bundled Chromium after `python -m playwright install chromium`).
