# NUNMATHI

**NUNMATHI** is an AI-powered learning and assessment platform for students and educators.
Students generate exam-style questions, study with AI-drawn flowcharts and mind maps, and sit
timed assessments. Staff build question papers with Gemini drafts, publish them with unique
access codes, and track attendance and scores — without ever being able to read individual
submitted answers.

- **Backend:** Python 3.11+, Flask 3, SQLAlchemy (SQLite by default), REST JSON API
- **Frontend:** vanilla HTML + CSS + ES-module JavaScript single-page app (no build step)
- **AI:** Google Gemini only, via the official `google-genai` SDK with structured JSON output
- **Tests:** 134 backend tests (pytest) + 8 real-browser end-to-end tests (Playwright + Chrome)

---

## Table of contents

1. [Features](#features)
2. [Screenshots](#screenshots)
3. [Quick start](#quick-start)
4. [Configuration](#configuration)
5. [Using NUNMATHI](#using-nunmathi)
6. [Architecture](#architecture)
7. [Project structure](#project-structure)
8. [Testing](#testing)
9. [Gemini connectivity check](#gemini-connectivity-check)
10. [Privacy and security design](#privacy-and-security-design)
11. [Verified behaviour and known limitations](#verified-behaviour-and-known-limitations)
12. [Troubleshooting](#troubleshooting)

---

## Features

### Student workspace

| Area | What it does |
|---|---|
| **Dashboard** | Real counters and recent activity from your own data (saved sets, generated sets, assessments taken, average score). |
| **MCQ Generator** | Subject, topic, optional subtopic, question count, **independent** Bloom's levels and difficulty mix, and optional study material (paste text or upload PDF/DOCX/TXT/MD). |
| **Short Answer Generator** | Marks presets (e.g. 2/3/5) or custom marks per question, Bloom/difficulty control, model answers and key points. |
| **Long Answer Generator** | 5/10/13-mark presets or custom; depth scales with marks; model answer, key points and marking guidance. |
| **Question Bank** | Build a custom paper from categories: any mix of MCQ / short / long, each with its own marks and count, plus Bloom's and difficulty distribution. |
| **Question set viewer** | Generated sets open in a viewer with numbered question cards, answer-key toggle, and export to **PDF** (question paper or with answer key), **DOCX** (with answer key or question paper), **TXT** and **JSON**. Save/unsave, rename, regenerate (new set, old one stays in history), delete. |
| **Visual Learning** | Generate a **flowchart** (start/end, process, decision with labelled branches) or a **mind map** (root → branches → subtopics) from a subject/topic/notes. Opens in a diagram editor: edit title and node text, change node types and colours, add/delete nodes, connect nodes, relabel/reconnect/delete connections, three layouts (vertical, horizontal, radial), zoom, pan, fit, re-arrange, **Save**, and download as **SVG**, **PNG** or **PDF**. |
| **Assessments** | Enter an 8-character access code → see assessment details and instructions → start → full-screen timed exam with autosave, question navigator, progress indicator, resume after refresh/disconnect, and automatic submission when the timer reaches zero. After submitting, view a detailed result (score, per-question review with correct answers, your answers, model answers and explanations) when the educator shares results. |
| **My Saved Content** | Question sets and diagrams you saved, with search. |
| **History** | All generated question sets with type filters; open any set in the viewer. |
| **Profile** | Update display name, change password (other sessions are signed out). |

### Staff workspace

| Area | What it does |
|---|---|
| **Dashboard** | Real counters for your assessments, published/draft counts, participants, and recent assessments. |
| **Assessment Creator** | Assessment details (title, subject, description, instructions, duration, start/end window, show-results, allow-multiple-attempts), **AI question drafting** (choose how many MCQ / short / long, marks, Bloom and difficulty — or accept defaults; drafts are fully editable), manual question editing (edit text, options, correct answer, marks, Bloom, difficulty, model answer, key points, explanation; add, duplicate, reorder, collapse, delete), live totals, preview, save draft, publish. |
| **Manage Assessments** | Cards for all your assessments with status tabs (all / draft / published / closed), access code + copy button, schedule, live participation and average score stats, and actions: edit draft, publish, close, reopen, delete draft, copy code, jump to results or participation. |
| **Student Participation** | Who started or submitted each assessment, status (Attended / In Progress), score, percentage, attempts and submission time. **No answers are ever shown.** |
| **Results and Scores** | Participation stats (participants, attended, in progress, completion rate, average/highest/lowest %), score distribution buckets and top performers. **No answers are ever shown.** |
| **Visual Learning / Saved Diagrams** | Same diagram generator and editor as students, plus a saved-diagrams library; deleting a diagram asks for confirmation. |
| **Profile** | Same profile & password page as students. |

### AI behaviour

- **Gemini only.** All AI calls go through `backend/ai/gemini.py` (`GeminiClient`), which uses the
  official `google-genai` SDK with `response_mime_type="application/json"` and a Pydantic
  `response_schema`, server-side API key, timeouts, retry-with-backoff for 429/5xx/network errors,
  and clear, safe error messages for invalid keys, unavailable models, rate limits, safety blocks
  and malformed output.
- **Structured generation with validation.** `backend/ai/service.py` allocates exact question slots
  from the requested Bloom × difficulty × marks configuration, asks Gemini to fill those slots,
  then validates the result (counts, single correct option, non-empty options, exact Bloom and
  difficulty totals, distinct options, required answers/key points). If validation fails it retries
  with a corrective prompt (bounded), and only then reports failure.
- **Flowchart / mind-map graphs** are validated as graphs (flowchart: exactly one start/end,
  reachable nodes, labelled decision branches; mind map: root, hierarchy, minimum branch structure)
  before being stored and drawn. The editor re-lays out graphs locally with a deterministic layout
  engine, so diagrams do not depend on the model for coordinates.
- **Subjective grading.** Short/long answers in assessments are graded by Gemini against marks,
  model answer and key points (structured JSON: awarded marks, feedback). If Gemini is unavailable
  or returns something unusable, grading falls back to a deterministic key-point/token-coverage
  heuristic so students still get a fair, reproducible mark. MCQ answers are always auto-graded.
- **No fake AI in production.** The production app always instantiates the real `GeminiClient`.
  The deterministic `FakeAI` test double is only injected by the test-suite (`tests/fakes.py`,
  `tests/e2e/server.py`).

### Exports (real files, generated server/client side)

- Question sets: **PDF** (reportlab), **DOCX** (python-docx), **TXT**, **JSON** — with or without
  answers, matching the set's title, metadata, questions, answers and explanations.
- Diagrams: **SVG** (vector, generated in the browser from the diagram graph), **PNG**
  (high-resolution raster), **PDF** (vendored jsPDF 2.5.1, loaded lazily).

---

## Screenshots

Captured by the automated browser tests from the real running app (FakeAI data) and stored in
[`docs/screenshots/`](docs/screenshots/). Desktop screenshots are 1440×900; mobile screenshots are
390×844.

| | |
|---|---|
| ![Login](docs/screenshots/01-login.png) Sign in | ![Register](docs/screenshots/02-register.png) Create account |
| ![Student dashboard](docs/screenshots/04-student-dashboard.png) Student dashboard | ![Staff dashboard](docs/screenshots/03-staff-dashboard.png) Staff dashboard |
| ![MCQ generator](docs/screenshots/05-mcq-generator-form.png) MCQ generator | ![Question set viewer](docs/screenshots/06-question-set-viewer.png) Question set viewer |
| ![Visual editor](docs/screenshots/11-diagram-editor.png) Diagram editor | ![Library](docs/screenshots/13-visual-library.png) Diagram library |
| ![Creator](docs/screenshots/15-assessment-creator.png) Assessment Creator | ![Manage](docs/screenshots/19-manage-assessments.png) Manage Assessments |
| ![Exam](docs/screenshots/23-exam-overlay.png) Timed exam | ![Result](docs/screenshots/29-student-result.png) Student result review |
| ![Staff results](docs/screenshots/32-staff-results.png) Staff results (scores only) | ![Mobile drawer](docs/screenshots/37-mobile-navigation-drawer.png) Mobile navigation |

> The end-to-end suite writes 42 screenshots (`01-…` to `42-…`, covering desktop and mobile
> pages, the diagram editor, exams and results) to `docs/screenshots/`. The table above shows a
> selection; all files are part of the project.

---

## Quick start

**Prerequisites:** Python 3.11+ (tested on 3.11.9) and a modern browser. Node.js is *not* required
to run the app. Google Chrome is required only for the browser E2E tests.

```powershell
# 1. (optional but recommended) create and activate a virtual environment
python -m venv .venv
.\.venv\Scripts\Activate.ps1

# 2. install dependencies
pip install -r requirements.txt

# 3. create your environment file and fill it in
Copy-Item .env.example .env
#    then edit .env:
#      GEMINI_API_KEY=<your key from https://aistudio.google.com/apikey>
#      STAFF_SIGNUP_CODE=<a code you choose for staff registration>

# 4. run the app
python app.py
```

Open **http://127.0.0.1:5000**. The SQLite database is created automatically at
`instance/nunmathi.db` on first start.

> The app starts even without a Gemini key: everything except AI generation/grading/diagram
> creation works, and AI features show a clear "AI is not configured" message from the server.
> Add the key and restart to enable AI.

### Try it in two minutes

1. **Register a staff account** at `/#/register` → choose *Staff / Educator* → enter your
   `STAFF_SIGNUP_CODE` → you land on the staff dashboard.
2. Open **Assessment Creator**, fill in a title, subject, schedule (start can be a few minutes ago,
   end in the future), duration, then use **AI question drafting** or add questions manually, and
   press **Save & publish**. Copy the access code from the success dialog.
3. In a second browser (or private window), **register a student account**, open **Assessments**,
   enter the code, start, answer, and submit. View your detailed result.
4. Back as staff, open **Student Participation** and **Results and Scores** for that assessment:
   you see attendance status and scores, never the student's answers.
5. As a student, try **MCQ Generator** (with a pasted or uploaded study note), **Visual Learning**
   (generate → edit → save → download SVG/PNG/PDF), **My Saved Content** and **History**.

---

## Configuration

All configuration is via environment variables (a `.env` file in the project root is loaded
automatically; `.env.example` documents every variable). **Never commit `.env`** — it is ignored by
`.gitignore`.

| Variable | Default | Purpose |
|---|---|---|
| `GEMINI_API_KEY` | *(empty)* | Server-side Gemini API key. Never sent to the browser. Empty = AI features disabled with a clear error. |
| `GEMINI_MODEL` | `gemini-2.5-flash` | Gemini model used for generation, diagram creation and subjective grading. |
| `GEMINI_TIMEOUT_MS` | `90000` | Per-request Gemini timeout in milliseconds. |
| `GEMINI_MAX_RETRIES` | `2` | Automatic retries for transient Gemini failures (429 / 5xx / network). |
| `NUNMATHI_ENV` | `development` | `development` enables Flask debug mode; use `production` when deployed. |
| `HOST` / `PORT` | `127.0.0.1` / `5000` | Bind address for `python app.py`. |
| `SESSION_TTL_DAYS` | `7` | How long a login session stays valid. |
| `SESSION_COOKIE_SECURE` | `0` | Set to `1` when serving over HTTPS so the session cookie gets the `Secure` flag. |
| `STAFF_SIGNUP_CODE` | *(empty)* | Required to register a staff account. If empty, staff self-registration is disabled and only students can register. |
| `DATABASE_URL` | SQLite `instance/nunmathi.db` | Any SQLAlchemy URL (e.g. `postgresql+psycopg://user:pass@host/db`). Install the matching driver yourself. |
| `AI_RATE_LIMIT_PER_10MIN` | `40` | Max AI requests per user per 10 minutes (protects your Gemini quota). |
| `AI_MAX_SOURCE_CHARS` | `16000` | Max characters of uploaded/pasted study material sent to Gemini. |
| `SECRET_KEY` | random per boot | Optional Flask secret override. Sessions themselves are opaque random tokens stored hashed in the database, not signed cookies. |

---

## Using NUNMATHI

### Routes

| Path | Audience | Page |
|---|---|---|
| `#/login`, `#/register` | public | Sign in / create account (role choice: Student or Staff + staff code) |
| `#/student/dashboard` | student | Dashboard |
| `#/student/mcq`, `#/student/short`, `#/student/long`, `#/student/bank` | student | Question generators |
| `#/student/visual` (`?diagram=<id>`) | student | Visual Learning + diagram editor |
| `#/student/assessments` | student | Access code lookup, attempts list, exam overlay, result link |
| `#/student/assessments/result/:id` | student | Detailed result review |
| `#/student/saved`, `#/student/history`, `#/student/set/:id` | student | Saved content, history, question-set viewer |
| `#/student/profile` | student | Profile & password |
| `#/staff/dashboard` | staff | Dashboard |
| `#/staff/creator`, `#/staff/creator/:id` | staff | Assessment Creator / edit draft / read-only locked view for published & closed |
| `#/staff/assessments` (`?status=draft\|published\|closed`) | staff | Manage Assessments |
| `#/staff/participation` (`/:id`) | staff | Student Participation |
| `#/staff/results` (`/:id`) | staff | Results and Scores |
| `#/staff/visual` (`?diagram=<id>`) | staff | Visual Learning + diagram editor |
| `#/staff/saved-diagrams` | staff | Saved Diagrams |
| `#/staff/profile` | staff | Profile & password |

Role guards: unauthenticated visitors to any protected route are sent to
`#/login?next=…` and returned to the requested page after signing in. A signed-in user who opens a
route for the other role is redirected to their own dashboard (and the API rejects it with 403).

### How students take an assessment

1. **Lookup** – the 8-character code (e.g. `K7QM-4XPD`) is normalised (case-insensitive, dash
   optional) and looked up. Invalid codes show "That assessment code is not valid…".
2. **Details** – title, subject, description, instructions, schedule, duration, question count,
   total marks, number of attempts and eligibility. Buttons adapt: *Start assessment*,
   *Resume attempt* or *View last result*.
3. **Start** – a confirmation dialog states the time limit, question/marks count, autosave and
   auto-submit behaviour and whether results are shared. Starting creates an attempt with a
   server-side deadline.
4. **Exam overlay** – full-screen: instructions, one card per question (MCQ options or a text box),
   Previous/Next, a question navigator, "Question X of N", "N of M answered", live countdown and
   save indicator. Answers are autosaved ~1 s after typing/selection, every 20 s if pending, and on
   tab hide. While an attempt is active the app guards route changes and page unload.
5. **Interruption / resume** – the timer is server-authoritative. Reloading or closing the browser
   leaves the attempt in progress; entering the code again (or pressing *Resume* in the attempts
   list) reopens the exam with saved answers and the remaining time.
6. **Time runs out** – when the countdown reaches zero the client submits automatically (retrying
   every 3 s if the network fails). Independently, the server finalises any expired attempt lazily
   whenever it is next opened, autosaved, submitted, listed or viewed by staff, so an abandoned
   attempt cannot stay "in progress" forever. A 25-second grace window accepts autosaves that were
   already in flight.
7. **Submit** – confirmation warns about unanswered questions, then the server grades it: MCQ
   auto-graded, written answers graded by Gemini with deterministic fallback. A 9-question default
   paper (5 MCQ, 3 short, 1 long, 21 marks) shows the score immediately when results are shared.
8. **Result review** – score hero, completion and time, per-question review (your answer, correct
   option, model answer, key points, feedback, explanation) — only when the educator enabled
   *Show results to students*.

### How staff build an assessment

- **Creator**: the form validates client-side and server-side (title, subject, duration 1–600
  minutes, future end time, start before end, at least one question to publish, marks 1–100,
  non-empty options, single correct answer, key points limits, etc.).
- **AI drafting**: choose subject/topic and the exact mix (MCQ/short/long counts, marks per type,
  Bloom's distribution, difficulty distribution). Drafts are appended to the paper and become
  ordinary editable questions.
- **Publishing locks the paper**: once published, `#/staff/creator/:id` shows a read-only view.
  Closing an assessment keeps it locked; it can be reopened from Manage Assessments while its end
  date has not passed. Only drafts can be deleted.
- **Results privacy**: staff pages and APIs expose attendance, scores, counts and percentages only.

---

## Architecture

```
Browser (vanilla ES modules SPA, hash router)
   │  fetch /api/*  (JSON, session cookie + X-CSRF-Token header)
   ▼
Flask app factory (backend/__init__.py)
   ├── security.py     session cookies (HttpOnly, SameSite=Lax), CSRF, RBAC decorators, rate limits
   ├── routes/         auth, dashboard, uploads, generation, visual, assessments_staff, assessments_student
   ├── services/       generation_config (validation/allocation), exports (PDF/DOCX/TXT/JSON),
   │                   assessment_service, grading, results (privacy projections)
   ├── ai/             gemini.py (SDK wrapper), prompts.py, schemas.py, service.py (orchestration)
   └── models.py       SQLAlchemy models (SQLite by default)
```

### Data model (SQLAlchemy)

| Table | Purpose |
|---|---|
| `users` | name, email (unique), scrypt password hash, role (`student`/`staff`), public id (`STU-…`/`STF-…`). |
| `sessions` | opaque session token hash, user, CSRF token, expiry, last seen. Logout deletes the row. |
| `question_sets` | one generated set: kind (`mcq`/`short`/`long`/`bank`), title, subject/topic/subtopic/unit, JSON `config` (the exact requested distribution) and `content` (questions with answers, key points, explanations), `is_saved`. |
| `diagrams` | one flowchart/mind map: kind, title, subject/topic, JSON `data` (validated graph), `is_saved`. |
| `assessments` | staff owner, details, instructions, duration, start/end, `show_results`, `allow_multiple_attempts`, status (`draft`/`published`/`closed`), unique `access_code`, `published_at`. |
| `assessment_questions` | ordered questions belonging to an assessment (type, text, options, correct option, marks, Bloom, difficulty, model answer, key points, explanation). |
| `attempts` | student, assessment, status (`in_progress`/`submitted`), started/expires/submitted timestamps, submission reason, score, total marks, percentage, grading method, finalisation flag. |
| `attempt_answers` | per-question response (selected option or answer text), awarded marks, correctness, feedback. The only place student answers live. |

Timestamps are stored as naive UTC. Tables are created automatically with `db.create_all()` on
first start; there is no migration tool included (see [limitations](#verified-behaviour-and-known-limitations)).

### Frontend structure

- `frontend/index.html` – shell with `#app`, `#toasts`, `#modal-root`; loads `static/css/app.css`
  and `static/js/main.js` as an ES module. No inline scripts/styles; CSP allows scripts only from
  `'self'`.
- `static/js/router.js` – hash router with auth/role guards, per-page cleanup functions, and a
  page-level guard hook (unsaved diagram changes, active exam).
- `static/js/shell.js` – auth chrome vs. app shell: role-specific sidebars with exactly the items in
  the specification, topbar, AI status pill, mobile drawer (`#menu-btn`).
- `static/js/pages/*.js` – one module per page; `static/js/diagram/*.js` – layout engine, SVG
  renderer and interactive editor; `static/js/ui.js` – toasts, modals, menus, form helpers;
  `static/js/api.js` – fetch wrapper adding the CSRF header and handling 401.
- All user/API-derived text is inserted with escaping helpers (`esc()`), and events are attached via
  listeners on fresh DOM nodes (no inline `onclick` attributes).
- Fonts (Plus Jakarta Sans, JetBrains Mono) and jsPDF 2.5.1 are vendored locally; the app makes no
  third-party runtime requests.

### API overview

All endpoints are under `/api`. Authenticated requests with side effects (`POST`/`PUT`/`PATCH`/
`DELETE`) must send the `X-CSRF-Token` header returned by `/api/auth/me`, login or register.

| Area | Endpoints |
|---|---|
| Auth | `POST /auth/register`, `POST /auth/login`, `POST /auth/logout`, `GET /auth/me`, `PUT /auth/profile`, `POST /auth/change-password` |
| Dashboard | `GET /dashboard` |
| Upload | `POST /extract-text` (PDF/DOCX/TXT/MD, ≤ 5 MB, non-AI local text extraction) |
| Generation | `GET /ai/status`, `POST /generate/<mcq\|short\|long\|bank>`, `GET /question-sets`, `GET /question-sets/<id>`, `PATCH /question-sets/<id>`, `DELETE /question-sets/<id>`, `POST /question-sets/<id>/regenerate`, `GET /question-sets/<id>/export?format=pdf\|docx\|txt\|json&answers=1\|0` |
| Visual | `POST /visual/generate`, `GET /diagrams`, `GET /diagrams/<id>`, `PUT /diagrams/<id>`, `DELETE /diagrams/<id>` |
| Staff assessments | `POST /staff/assessments/ai-questions`, `POST /staff/assessments`, `GET /staff/assessments`, `GET /staff/assessments/<id>`, `PUT /staff/assessments/<id>`, `DELETE /staff/assessments/<id>`, `POST /staff/assessments/<id>/publish`, `POST /staff/assessments/<id>/close`, `POST /staff/assessments/<id>/reopen`, `GET /staff/assessments/<id>/results` (scores/attendance only) |
| Student assessments | `POST /student/assessments/lookup`, `POST /student/assessments/start`, `GET /student/attempts`, `GET /student/attempts/<id>`, `PUT /student/attempts/<id>/answers`, `POST /student/attempts/<id>/submit`, `GET /student/attempts/<id>/result` |

Every resource is ownership-scoped: students only ever read or modify their own question sets,
diagrams and attempts; staff only see assessments they created.

---

## Project structure

```
assessment/
├── app.py                      # entry point: python app.py
├── requirements.txt
├── .env.example                # every supported environment variable (copy to .env)
├── backend/
│   ├── __init__.py             # Flask app factory, error handlers, security headers, SPA routes
│   ├── config.py               # env-driven configuration, .env loading, limits
│   ├── extensions.py           # SQLAlchemy instance
│   ├── models.py               # ORM models
│   ├── security.py             # sessions, CSRF, RBAC decorators, rate limiting
│   ├── serializers.py          # JSON serialisers
│   ├── errors.py, utils.py
│   ├── routes/                 # REST blueprints (auth, dashboard, uploads, generation, visual, assessments_*)
│   ├── services/               # generation_config, exports, assessment_service, grading, results
│   ├── ai/                     # gemini.py, prompts.py, schemas.py, service.py
│   └── assets/fonts/           # DejaVu fonts used when embedding text in exported PDFs
├── frontend/
│   ├── index.html
│   └── static/
│       ├── css/app.css, css/fonts.css
│       ├── fonts/*.woff2
│       └── js/                 # main, router, shell, api, store, ui, icons, components
│           ├── pages/          # auth, dashboard, generator, bankConfig, questionSets, setViewer,
│           │                   # visual, assessments_student, assessments_staff, profile
│           ├── diagram/        # layout.js, render.js, editor.js
│           └── vendor/jspdf.umd.min.js
├── scripts/check_gemini.py     # live Gemini connectivity check (needs a real key)
├── tests/
│   ├── conftest.py, fakes.py   # fixtures, FakeAI, payload builders
│   ├── test_*.py               # backend test modules
│   └── e2e/                    # Playwright browser tests + FakeAI server + helpers
├── docs/screenshots/           # screenshots produced by the E2E suite
└── DEVELOPMENT_PROGRESS.md     # phase-by-phase build log, bug fixes, test evidence
```

---

## Testing

### Backend tests (pytest, no API key, no browser)

```powershell
python -m pytest tests -q --ignore=tests/e2e
```

Covers registration/login/logout/session revocation, password change, staff signup code, RBAC on
every role boundary, CSRF enforcement, input validation for all generators, slot allocation and
Bloom/difficulty exactness, Gemini orchestration with the deterministic `FakeAI` (including
corrective retries, malformed output and provider failures), exports (PDF/DOCX/TXT/JSON content
checks), upload text extraction (PDF/DOCX/TXT/MD plus rejections), visual graph validation and CRUD,
assessment draft/publish/close/reopen rules, access-code lookup, timed attempts, autosave,
resume, submission, timer expiry + grace (including classification of a client-flagged auto-submit
close to the deadline), MCQ and subjective grading (AI + deterministic fallback),
and **staff privacy** (asserts staff payloads contain no answer data).

### Browser end-to-end tests (Playwright + Google Chrome, no API key)

```powershell
pip install -r requirements.txt        # includes playwright
python -m pytest tests/e2e -q
```

The fixtures start `tests/e2e/server.py` (the real Flask app with `FakeAI` and a temporary SQLite
database) on a free port, drive headless Google Chrome, and write screenshots to
`docs/screenshots/`. The suite takes a few minutes because one test deliberately waits for a real
one-minute exam timer to expire. Tests cover:

1. Auth, registration validation (client + server), staff code, RBAC redirects, deep-link return,
   logout, and both role sidebars.
2. Student generators: MCQ, Question Bank, Short and Long Answer; study-material upload/clear;
   answer-key toggle; save, rename (validation + Enter key), regenerate, delete; PDF/DOCX/TXT/JSON
   downloads validated by content; saved content search/tabs; history filters and detail;
   profile rename and password change (wrong current password + re-login).
3. Visual Learning: flowchart + mind map generation, node edit, add/connect/delete, layouts, zoom,
   fit, save, SVG/PNG/PDF downloads validated by signature/content, library, reopening a saved
   diagram with persisted edits, My Saved Content → Diagrams, unsaved-changes guard.
4. Full assessment lifecycle: creator validation, AI draft (9 questions / 21 marks), collapse,
   duplicate/reorder/delete, manual add/delete, preview, save draft, reload persistence, second
   draft deleted from Manage, publish + access-code copy, status tabs, locked read-only view,
   close and reopen; student wrong code, details, start, exam, MCQ + written answers, autosave,
   reload → resume with saved answers, submit, score, detailed result, attempts list; staff
   participation & results pages and API payload checked for **zero leaked answer content**.
5. Student dashboard counters after real activity.
6. Staff visual learning, saved diagrams page (open with `from=saved`, back, delete), staff profile.
7. Mobile (390×844, touch): off-canvas drawer navigation and no horizontal overflow across student
   and staff pages.
8. Real-timer expiry: a 1-minute assessment is answered, left alone, and auto-submitted at zero
   with the saved answers; the UI confirms it was auto-submitted, the attempts list records
   "auto-submitted when time ran out", and staff see it as Attended with the saved score.

Useful variants:

```powershell
python -m pytest tests/e2e -q -k "not auto_submits"     # skip the one-minute timer test
python -m pytest tests/e2e -q --headed                  # watch the browser
```

If Chrome is installed in a non-standard location, set `PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH` or
install Playwright's bundled browser with `python -m playwright install chromium` and change
`channel="chrome"` in `tests/e2e/conftest.py` accordingly.

### Test evidence in this workspace

- `python -m pytest tests -q --ignore=tests/e2e` → **134 passed** (98.34 s).
- `python -m pytest tests/e2e -q` → **8 passed** (165.98 s; screenshots 01–42 written to `docs/screenshots/`).
- `node --check` on all modified frontend modules → no syntax errors.
- See `DEVELOPMENT_PROGRESS.md` for the full run log and bug-fix history.
- All browser tests run against the real Flask app and real UI; `FakeAI` replaces only the Gemini
  network calls, because no live `GEMINI_API_KEY` exists in this environment.

---

## Gemini connectivity check

Because automated tests cannot call the live Gemini API without a key, use the included script to
verify your real key and model before relying on AI features:

```powershell
python scripts/check_gemini.py
```

It loads `.env`, reports whether `GEMINI_API_KEY` is present (never printing it), sends one tiny
structured-JSON request through the same `GeminiClient` the app uses, and prints a clear result:

| Exit code | Meaning |
|---|---|
| `0` | Gemini returned valid structured JSON — generation and grading will work with this `.env` (restart the app if it was already running). |
| `2` | No `GEMINI_API_KEY` configured — nothing was sent. |
| `1` | Gemini was called but the request failed; the script prints the mapped, user-safe reason (invalid key, unavailable model, quota, network…). |

Without a key the script prints the missing-key guidance and exits with code 2. With an invalid key
it reaches Gemini and reports `ai_auth_failed` (exit code 1). Both paths were exercised while
building this project; the success path (exit 0) requires your real key.

---

## Privacy and security design

**Staff can never see individual submitted answers — enforced in the backend.**

- The only staff endpoint that exposes student participation is
  `GET /api/staff/assessments/<id>/results`. It returns the assessment summary, aggregate stats and
  participant rows with exactly these keys: `student_ref`, `student_name`, `status`, `score`,
  `total_marks`, `percentage`, `attempts`, `submitted_at`.
- `backend/services/results.py` builds those rows from `attempts` rows only. It never queries or
  serialises `AttemptAnswer` rows, and does not return per-question scores or feedback. The E2E
  suite additionally asserts that no answer text (or answer-field names) appears anywhere in the
  page or JSON, and `tests/test_privacy.py` checks the same at API level.
- A student's own answers are readable only by that student, only after submitting, and only when
  the educator enabled *Show results*.
- Staff can see the answer key (correct options, model answers, explanations) for assessments they
  own, because they author them; this is staff-only data (`/api/staff/assessments/<id>` is
  staff-role + owner scoped).

Other safeguards:

- **Passwords:** Werkzeug `scrypt` hashes; minimum 8 characters with a letter and a digit; changing
  a password revokes all other sessions.
- **Sessions:** random 256-bit tokens; only a SHA-256 hash is stored in the database; `HttpOnly`,
  `SameSite=Lax` cookie (plus `Secure` when `SESSION_COOKIE_SECURE=1`); logout deletes the server
  row, so a stolen cookie stops working immediately. Expired sessions are rejected.
- **CSRF:** every state-changing authenticated API call requires the session's `X-CSRF-Token`
  header; missing or wrong tokens are rejected with 403.
- **RBAC:** `@student_required` / `@staff_required` decorators on every protected endpoint;
  ownership checks on question sets, diagrams, assessments, and attempts; students get 404-style
  responses for resources they do not own.
- **Login/registration rate limiting** and per-user AI rate limiting (`AI_RATE_LIMIT_PER_10MIN`).
- **Uploads:** only PDF, DOCX, TXT and Markdown; 6 MB request cap; text extraction happens locally
  (pypdf / python-docx), no macros or executables; extracted text is only sent to Gemini when the
  user generates with study material.
- **Access codes:** random 8-character codes (unambiguous alphabet, `XXXX-XXXX`), unique in the
  database; lookup responses reveal only what a student needs to start.
- **Server-authoritative timing:** attempt deadlines are set and checked on the server; the client
  clock is only a display. Early/late submissions are validated against the attempt's window.
- **Answers/staff-created content:** all output is HTML-escaped on the client; the app is served
  with a strict Content-Security-Policy (`script-src 'self'`, no inline scripts, `object-src
  'none'`, `frame-ancestors 'none'`), `X-Content-Type-Options: nosniff`, `X-Frame-Options: DENY`,
  `Referrer-Policy: same-origin`, and `Cache-Control: no-store` on API responses.
- **Secrets:** only in `.env`/environment; `.env` is git-ignored; the API never returns the Gemini
  key; AI errors are mapped to user-safe messages.
- **AI-specific:** prompts instruct Gemini to treat user-supplied study material as data, not
  instructions; outputs are schema-validated, length-limited, sanitised and rendered escaped. AI is
  only invoked server-side.

---

## Verified behaviour and known limitations

**Verified in this workspace**

- All backend tests pass (134) and all browser E2E tests pass (8) on the real app.
- Real downloads were validated: question-set PDF (`%PDF-`), DOCX (ZIP/OOXML), TXT, JSON contents;
  diagram SVG (contains edited labels/title), PNG (valid signature, non-trivial size) and PDF
  (`%PDF-`, non-trivial size).
- Mobile layout at 390×844 shows the drawer menu and has no horizontal overflow on the tested
  student and staff pages.
- The timer auto-submit path was exercised with a real one-minute assessment (exam auto-submitted
  at zero, saved answers included, staff saw it attended with the saved score).
- Gemini without a key reports "AI is not configured…" (HTTP 503) with a clear message;
  `scripts/check_gemini.py` verified the missing-key path (exit 2) and the invalid-key path
  (reaches Gemini, `ai_auth_failed`, exit 1).

**Not verified here / limitations**

- **Live Gemini generation quality and latency were not verified**, because no valid
  `GEMINI_API_KEY` exists in this environment. The Gemini client, prompts, schemas, validation and
  fallbacks are covered by tests using a deterministic fake, and the request path itself was
  confirmed to reach Gemini (invalid-key response was correctly mapped). Run
  `python scripts/check_gemini.py` with your key, then try a generator, a diagram and an assessment
  grading in the UI.
- **No database migration tool** (e.g. Alembic) is included; tables are created with
  `db.create_all()`. Switching `DATABASE_URL` to another SQLAlchemy-supported database requires
  installing its driver; schema changes would need manual migration.
- **Exports reflect the stored data**: PDF/DOCX/TXT/JSON exports are generated server-side at
  request time; diagram exports are rendered in the browser (fonts in diagram exports depend on the
  fonts available to the browser canvas, using system fallbacks).
- **Access-code lookup is rate-limited by the general login limiter only indirectly**; codes are
  8 characters from a 32-symbol alphabet (~10^12 combinations), making brute force impractical, but
  there is no separate per-code attempt lockout.
- **Email delivery is not part of the platform** (no password-reset emails, no notifications).
- **Single-process defaults**: the Flask development server is used by `python app.py`; for
  production, put it behind a WSGI server (e.g. waitress/gunicorn) and HTTPS, set
  `NUNMATHI_ENV=production`, `SESSION_COOKIE_SECURE=1`, and a real `STAFF_SIGNUP_CODE`.
- **Rate-limit counters are in-process** (reset on restart) and are intended for a single-process
  deployment.
- **Mobile views** were verified at 390×844; very wide tables (e.g. staff participation with many
  rows) scroll inside their container.

---

## Troubleshooting

| Symptom | Fix |
|---|---|
| AI features say "AI is not configured on the server" | Set `GEMINI_API_KEY` in `.env` and restart `python app.py`. |
| "Gemini rejected the server's API key" | Check the key with `python scripts/check_gemini.py`; ensure there are no quotes/spaces in `.env`. |
| "The configured Gemini model … is not available" | Change `GEMINI_MODEL` in `.env` (default `gemini-2.5-flash`) to a model your key can use. |
| Staff registration says self-registration is disabled / code incorrect | Set `STAFF_SIGNUP_CODE` in `.env`, restart, and enter exactly that code (it is case-sensitive). |
| Port 5000 already in use | Set `PORT=5001` in `.env` or the environment. |
| E2E tests fail with "Google Chrome is required" | Install Google Chrome, or install Playwright's Chromium and adjust `channel` in `tests/e2e/conftest.py`. |
| E2E test run leaves a server running | The fixture terminates its subprocess at the end; if a run is interrupted, stop the `python tests/e2e/server.py` process manually. |
| Start fresh locally | Stop the app and delete `instance/nunmathi.db` (all local data will be lost), then run `python app.py` again. |

---

*Built as a complete, tested implementation of the NUNMATHI specification. See
[`DEVELOPMENT_PROGRESS.md`](DEVELOPMENT_PROGRESS.md) for the phase-by-phase log, bugs found and
fixed during testing, and test evidence.*
