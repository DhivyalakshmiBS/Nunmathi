// Student assessments: access-code lookup, timed exam overlay with autosave, attempts and results.
import { api } from '../api.js';
import { icon } from '../icons.js';
import {
  esc, qs, qsa, fmtDate, fmtDateTime, fmtMark, pct, timeAgo, toast, toastError, loadingHtml,
  confirmDialog, setLoading,
} from '../ui.js';
import { typeBadge, statusBadge, gradingMethodNote } from '../components.js';
import { setGuard, clearGuard } from '../router.js';

const LETTERS = ['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H'];

function normalizeCode(raw) {
  return String(raw || '').toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 8);
}
function formatCode(raw) {
  const c = normalizeCode(raw);
  return c.length > 4 ? `${c.slice(0, 4)}-${c.slice(4)}` : c;
}
function formatClock(totalSeconds) {
  const s = Math.max(0, Math.floor(Number(totalSeconds) || 0));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const sec = s % 60;
  const mm = String(m).padStart(2, '0'); const ss = String(sec).padStart(2, '0');
  return h > 0 ? `${h}:${mm}:${ss}` : `${mm}:${ss}`;
}
function ringColor(percentage) {
  const p = Number(percentage) || 0;
  if (p >= 75) return '#34d399';
  if (p >= 50) return '#fbbf24';
  return '#fb7185';
}

/* ================================================================== */
/* Student assessments page                                            */
/* ================================================================== */
export async function studentAssessmentsPage(root, ctx) {
  ctx.setTitle('Assessments');
  let examHandle = null;
  let destroyed = false;
  let attemptsToken = 0;
  let found = null;
  let busyStart = false;

  root.innerHTML = `<div class="page stack-lg">
    <div class="page-head">
      <div>
        <div class="page-eyebrow">Assessments</div>
        <h1>Assessments</h1>
        <p class="page-sub">Enter the access code from your educator to open a timed assessment. Your answers autosave while you work, and anything you start or submit appears below.</p>
      </div>
      <div class="row-tight">
        <button type="button" class="btn btn-outline btn-sm" id="attempts-refresh">${icon('refresh', 15)}<span>Refresh</span></button>
      </div>
    </div>

    <section class="join-card">
      <div class="join-grid">
        <div>
          <div class="row-tight" style="margin-bottom:10px">
            <span class="stat-icon cyan">${icon('key', 19)}</span>
            <span class="badge badge-cyan">Access code required</span>
          </div>
          <h2 style="font-size:1.35rem;letter-spacing:-.02em">Have an assessment code?</h2>
          <p class="muted" style="margin-top:8px;line-height:1.6;max-width:520px">Your educator will share an 8-character code such as <span class="mono">ABCD-2345</span>. Enter it to see the assessment details, instructions and schedule before you start.</p>
        </div>
        <form id="lookup-form" novalidate autocomplete="off">
          <div class="field" data-field="code">
            <label for="lookup-code" style="text-align:left">Assessment access code</label>
            <input id="lookup-code" name="code" class="input code-input" type="text" inputmode="text" maxlength="9" placeholder="XXXX-XXXX" autocomplete="off" autocapitalize="characters" spellcheck="false" aria-describedby="lookup-error" />
            <div class="error-text" id="lookup-error" role="alert"></div>
          </div>
          <button type="submit" class="btn btn-primary btn-lg" id="lookup-submit" style="width:100%;margin-top:12px">${icon('search', 18)}<span>Find assessment</span></button>
          <div class="hint" style="text-align:center;margin-top:10px">Codes are not case-sensitive. Dashes are added for you.</div>
        </form>
      </div>
    </section>

    <div id="found-slot"></div>

    <section class="stack-md">
      <div class="spread">
        <div>
          <h2>Your attempts</h2>
          <p class="muted small" style="margin-top:2px">Resume an assessment that is still in progress or open a submitted result.</p>
        </div>
        <span class="muted small" id="attempts-summary"></span>
      </div>
      <div id="attempts-list">${loadingHtml('Loading your attempts…')}</div>
    </section>
  </div>`;

  const form = qs('#lookup-form', root);
  const codeInput = qs('#lookup-code', root);
  const joinField = codeInput.closest('.field');
  const joinError = qs('#lookup-error', root);
  const foundSlot = qs('#found-slot', root);
  const attemptsList = qs('#attempts-list', root);
  const attemptsSummary = qs('#attempts-summary', root);
  const refreshBtn = qs('#attempts-refresh', root);

  function setJoinError(msg) {
    joinError.textContent = msg || '';
    joinField.classList.toggle('has-error', !!msg);
  }
  codeInput.addEventListener('input', () => {
    const formatted = formatCode(codeInput.value);
    if (codeInput.value !== formatted) codeInput.value = formatted;
    if (joinError.textContent) setJoinError('');
  });
  codeInput.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') { e.preventDefault(); form.requestSubmit(); }
  });

  /* ---------------- found assessment panel ---------------- */
  function renderFound() {
    if (!found) { foundSlot.innerHTML = ''; return; }
    const a = found.assessment; const el = found.eligibility;
    const windowState = Date.now() < new Date(a.start_at).getTime() ? 'not-open' : (Date.now() >= new Date(a.end_at).getTime() ? 'closed' : 'open');
    const primary = el.can_resume
      ? `<button type="button" class="btn btn-primary btn-lg" data-found-action="resume">${icon('play', 17)}<span>Resume attempt</span></button>`
      : el.can_start
        ? `<button type="button" class="btn btn-primary btn-lg" data-found-action="start">${icon('play', 17)}<span>Start assessment</span></button>`
        : '';
    const viewLink = el.last_attempt_id && a.show_results
      ? `<button type="button" class="btn btn-outline" data-found-action="view-result">${icon('eye', 16)}<span>View last result</span></button>`
      : '';
    foundSlot.innerHTML = `<section class="card card-pad card-accent" data-found-card>
      <div class="spread" style="align-items:flex-start">
        <div class="grow" style="min-width:220px">
          <div class="page-eyebrow">Assessment found</div>
          <h2 style="font-size:1.35rem;letter-spacing:-.02em">${esc(a.title)}</h2>
          <div class="row-tight" style="margin-top:8px">
            <span class="badge badge-violet">${esc(a.subject || 'General')}</span>
            <span class="badge badge-slate">${esc(a.question_count)} question${Number(a.question_count) === 1 ? '' : 's'}</span>
            <span class="badge badge-slate">${esc(fmtMark(a.total_marks))} marks</span>
            <span class="badge badge-cyan">${esc(a.duration_minutes)} min</span>
            <span class="badge ${a.show_results ? 'badge-green' : 'badge-amber'}">${a.show_results ? 'Results shared' : 'Results not shared'}</span>
            ${a.allow_multiple_attempts ? '<span class="badge badge-violet">Multiple attempts allowed</span>' : ''}
          </div>
        </div>
        <button type="button" class="icon-btn" data-found-action="dismiss" aria-label="Close assessment details" title="Close">${icon('x', 18)}</button>
      </div>
      ${a.description ? `<p class="muted" style="margin-top:14px;line-height:1.6;max-width:760px">${esc(a.description)}</p>` : ''}
      <div class="schedule-grid" style="margin-top:16px">
        <div class="schedule-item"><span>${icon('calendar', 13)} Opens</span><strong>${esc(fmtDateTime(a.start_at))}</strong></div>
        <div class="schedule-item"><span>${icon('calendar', 13)} Closes</span><strong>${esc(fmtDateTime(a.end_at))}</strong></div>
        <div class="schedule-item"><span>${icon('timer', 13)} Time limit</span><strong>${esc(a.duration_minutes)} minutes</strong></div>
        <div class="schedule-item"><span>${icon('target', 13)} Total marks</span><strong>${esc(fmtMark(a.total_marks))} marks</strong></div>
      </div>
      ${a.instructions ? `<div class="form-note" style="margin-top:14px">${icon('info', 16)}<div><strong>Instructions</strong><div class="pre" style="margin-top:4px">${esc(a.instructions)}</div></div></div>` : ''}
      <div class="form-note ${el.can_start || el.can_resume ? '' : 'warn'}" style="margin-top:14px">${icon(el.can_start || el.can_resume ? 'info' : 'alert', 16)}<div>${esc(el.message || '')}</div></div>
      <div class="action-bar" style="margin-top:16px">
        ${primary}${viewLink}
        <button type="button" class="btn btn-ghost" data-found-action="dismiss"><span>Close</span></button>
        ${windowState === 'not-open' ? `<span class="hint">Opens ${esc(fmtDateTime(a.start_at))}</span>` : ''}
      </div>
    </section>`;
  }

  async function openStartWith(data) {
    if (destroyed) return;
    found = null;
    renderFound();
    examHandle = openExam(data, {
      onViewResult: (attemptId) => { examHandle = null; ctx.navigate(`/student/assessments/result/${attemptId}`); },
      onBack: () => { examHandle = null; ctx.navigate('/student/assessments', { replace: true }); },
    });
  }

  async function startAttempt(code, { resume = false } = {}) {
    if (busyStart) return;
    busyStart = true;
    const btn = foundSlot.querySelector('[data-found-action="start"], [data-found-action="resume"]');
    if (btn) setLoading(btn, true, resume ? 'Resuming…' : 'Starting…');
    try {
      const data = await api('/student/assessments/start', { method: 'POST', body: { code: formatCode(code) } });
      if (destroyed) return;
      busyStart = false;
      if (btn && btn.isConnected) setLoading(btn, false);
      if (data.state === 'started') await openStartWith(data);
      else { toast('This attempt could not be started. Please refresh and try again.', 'error'); await loadAttempts(); }
    } catch (err) {
      busyStart = false;
      if (destroyed) return;
      if (btn && btn.isConnected) setLoading(btn, false);
      toastError(err);
      if (err && err.code === 'already_submitted' && err.details && err.details.attempt_id && found && found.assessment.show_results) {
        ctx.navigate(`/student/assessments/result/${err.details.attempt_id}`);
        return;
      }
      await loadAttempts();
    }
  }

  async function confirmAndStart() {
    if (!found) return;
    const a = found.assessment;
    const el = found.eligibility;
    if (el.can_resume) { await startAttempt(found.code, { resume: true }); return; }
    if (!el.can_start) return;
    const multi = a.allow_multiple_attempts && el.attempts_submitted > 0;
    const ok = await confirmDialog({
      title: 'Start this assessment?',
      message: `<p style="line-height:1.6">You are about to start <strong>${esc(a.title)}</strong>.</p>
        <ul style="margin:10px 0 0 18px;padding:0;line-height:1.7;color:var(--text-2)">
          <li><strong>${esc(a.duration_minutes)} minutes</strong> on the clock — the timer starts immediately and cannot be paused.</li>
          <li><strong>${esc(a.question_count)} question${Number(a.question_count) === 1 ? '' : 's'}</strong> worth <strong>${esc(fmtMark(a.total_marks))} marks</strong>.</li>
          <li>Your answers autosave as you go. When time runs out, saved answers are submitted automatically.</li>
          <li>${a.show_results ? 'Your score and answer review will be available after you submit.' : 'Your score and answers will not be shown to you after submitting.'}</li>
          ${multi ? '<li>You have attempted this assessment before; this will be an additional attempt.</li>' : `<li>${a.allow_multiple_attempts ? '' : 'You can submit this assessment only once.'}</li>`}
        </ul>`,
      confirmLabel: 'Start assessment', cancelLabel: 'Not yet', iconName: 'timer',
    });
    if (!ok) return;
    await startAttempt(found.code);
  }

  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    setJoinError('');
    const raw = normalizeCode(codeInput.value);
    if (raw.length !== 8) {
      setJoinError('Enter the full 8-character access code, for example ABCD-2345.');
      codeInput.focus();
      return;
    }
    const btn = qs('#lookup-submit', root);
    setLoading(btn, true, 'Looking up…');
    try {
      const data = await api('/student/assessments/lookup', { method: 'POST', body: { code: formatCode(raw) } });
      if (destroyed) return;
      found = { ...data, code: formatCode(raw) };
      renderFound();
      if (foundSlot.scrollIntoView) foundSlot.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
      await loadAttempts();
    } catch (err) {
      if (destroyed) return;
      setJoinError(err && err.message ? err.message : 'That assessment could not be found.');
      codeInput.focus();
    } finally {
      if (!destroyed && btn.isConnected) setLoading(btn, false);
    }
  });

  foundSlot.addEventListener('click', (e) => {
    const btn = e.target.closest('[data-found-action]');
    if (!btn) return;
    const action = btn.dataset.foundAction;
    if (action === 'dismiss') { found = null; renderFound(); return; }
    if (action === 'start' || action === 'resume') { confirmAndStart(); return; }
    if (action === 'view-result' && found && found.eligibility.last_attempt_id) {
      ctx.navigate(`/student/assessments/result/${found.eligibility.last_attempt_id}`);
    }
  });

  /* ---------------- attempts list ---------------- */
  function attemptCard(a) {
    const inProgress = a.status === 'in_progress';
    const submitted = a.status === 'submitted';
    const started = new Date(a.started_at);
    const expired = inProgress && new Date(a.expires_at).getTime() <= Date.now();
    const statusLine = inProgress
      ? (expired ? 'Time expired — opening or finalizing this attempt will submit it' : `In progress · closes ${fmtDateTime(a.expires_at)}`)
      : `Submitted ${fmtDateTime(a.submitted_at)}${a.submission_reason === 'time_expired' ? ' · auto-submitted when time ran out' : ''}`;
    const scoreBits = submitted
      ? (a.show_results && a.score !== null && a.score !== undefined
        ? `<span class="badge badge-green">${esc(fmtMark(a.score))} / ${esc(fmtMark(a.total_marks))} · ${esc(pct(a.percentage))}</span>`
        : `<span class="badge badge-slate">${a.show_results ? 'Result pending' : 'Results not shared'}</span>`)
      : '';
    const actions = inProgress
      ? `<button type="button" class="btn btn-primary btn-sm" data-attempt-action="resume" data-attempt-id="${a.id}">${icon('play', 14)}<span>Resume</span></button>`
      : (submitted && a.show_results
        ? `<button type="button" class="btn btn-outline btn-sm" data-attempt-action="result" data-attempt-id="${a.id}">${icon('eye', 14)}<span>View result</span></button>`
        : '');
    return `<div class="list-card" data-attempt-row="${a.id}">
      <span class="list-icon ${inProgress ? 'amber' : 'green'}">${icon('assessments', 20)}</span>
      <div class="list-main">
        <div class="list-title" style="cursor:default">${esc(a.assessment_title)}</div>
        <div class="list-sub">
          ${statusBadge(a.status)}
          <span>${esc(a.subject || 'General')}</span>
          <span>·</span>
          <span>${esc(statusLine)}</span>
          ${scoreBits}
        </div>
      </div>
      <div class="list-actions">${actions}</div>
    </div>`;
  }

  async function loadAttempts() {
    const token = ++attemptsToken;
    if (!attemptsList.isConnected) return;
    attemptsList.innerHTML = loadingHtml('Loading your attempts…');
    let data;
    try {
      data = await api('/student/attempts');
    } catch (err) {
      if (destroyed || token !== attemptsToken) return;
      attemptsList.innerHTML = `<div class="card card-pad"><div class="empty">
        <div class="empty-icon">${icon('alert', 26)}</div>
        <h3>Could not load your attempts</h3>
        <p>${esc(err.message || 'Please try again.')}</p>
        <button type="button" class="btn btn-primary" data-attempt-action="refresh"><span>Try again</span></button>
      </div></div>`;
      attemptsSummary.textContent = '';
      return;
    }
    if (destroyed || token !== attemptsToken) return;
    const items = data.items || [];
    const inProgress = items.filter((a) => a.status === 'in_progress').length;
    attemptsSummary.textContent = items.length
      ? `${items.length} attempt${items.length === 1 ? '' : 's'}${inProgress ? ` · ${inProgress} in progress` : ''}`
      : '';
    attemptsList.innerHTML = items.length
      ? `<div class="stack-sm">${items.map(attemptCard).join('')}</div>`
      : `<div class="card card-pad">${emptyAttemptsHtml()}</div>`;
  }

  function emptyAttemptsHtml() {
    return `<div class="empty">
      <div class="empty-icon">${icon('assessments', 26)}</div>
      <h3>No attempts yet</h3>
      <p>When your educator publishes an assessment, enter its access code in the card above to see the details and start. Attempts you begin will be listed here so you can resume or check your results.</p>
    </div>`;
  }

  async function resumeAttempt(attemptId, btn) {
    if (busyStart) return;
    busyStart = true;
    setLoading(btn, true, 'Opening…');
    try {
      const data = await api(`/student/attempts/${attemptId}`);
      if (destroyed) return;
      busyStart = false;
      if (btn.isConnected) setLoading(btn, false);
      if (data.state === 'started') {
        await openStartWith(data);
      } else {
        toast(data.state === 'finalized'
          ? 'Time ran out for this attempt. It has been submitted automatically.'
          : 'This attempt has already been submitted.', 'info');
        await loadAttempts();
      }
    } catch (err) {
      busyStart = false;
      if (destroyed) return;
      if (btn.isConnected) setLoading(btn, false);
      toastError(err);
      await loadAttempts();
    }
  }

  attemptsList.addEventListener('click', (e) => {
    const btn = e.target.closest('[data-attempt-action]');
    if (!btn) return;
    const action = btn.dataset.attemptAction;
    if (action === 'refresh') { loadAttempts(); return; }
    const id = Number(btn.dataset.attemptId);
    if (!id) return;
    if (action === 'resume') { resumeAttempt(id, btn); return; }
    if (action === 'result') { ctx.navigate(`/student/assessments/result/${id}`); }
  });

  refreshBtn.addEventListener('click', async () => {
    setLoading(refreshBtn, true, 'Refreshing…');
    const activeId = found ? found.assessment.id : null;
    if (found && found.code) {
      try {
        const data = await api('/student/assessments/lookup', { method: 'POST', body: { code: found.code } });
        if (!destroyed && activeId) { found = { ...data, code: found.code }; renderFound(); }
      } catch (err) { /* keep the existing panel; the attempts list will surface connection problems */ }
    }
    await loadAttempts();
    if (!destroyed) setLoading(refreshBtn, false);
  });

  loadAttempts();

  return function cleanup() {
    destroyed = true;
    attemptsToken += 1;
    if (examHandle) {
      const h = examHandle;
      examHandle = null;
      h.destroy();
    }
  };
}

/* ================================================================== */
/* Full-screen exam overlay                                            */
/* ================================================================== */
function openExam(data, { onViewResult, onBack }) {
  const assessment = data.assessment;
  const attemptId = data.attempt.id;
  const questions = [...(data.questions || [])].sort((a, b) => a.order_index - b.order_index);
  const qById = new Map(questions.map((q) => [q.id, q]));
  const N = questions.length;

  const answers = new Map();
  for (const q of questions) {
    const saved = data.saved_answers && data.saved_answers[String(q.id)];
    if (q.question_type === 'mcq') {
      answers.set(q.id, { selected_option: saved && Number.isInteger(saved.selected_option) ? saved.selected_option : null });
    } else {
      answers.set(q.id, { answer_text: saved && typeof saved.answer_text === 'string' ? saved.answer_text : '' });
    }
  }

  let current = 0;
  let finished = false;
  let submitting = false;
  let destroyed = false;
  let exited = false;
  let autoSubmitTriggered = false;
  let autoRetryAt = 0;
  let deadline = performance.now();
  let remainingSeconds = Math.max(0, Math.ceil(Number(data.attempt.remaining_seconds) || 0));
  let lastShownSecond = null;
  let tickerId = null;
  let periodicId = null;
  let saveTimer = null;
  let inFlight = null;
  let saveQueued = false;
  let retryToastShown = false;
  const pending = new Map();       // qid -> revision
  const revisions = new Map();     // qid -> latest revision
  let revCounter = 0;

  function questionHtml(q, i) {
    const a = answers.get(q.id);
    let inputHtml = '';
    if (q.question_type === 'mcq') {
      const opts = Array.isArray(q.options) ? q.options : [];
      inputHtml = `<div class="exam-opts" role="radiogroup" aria-label="Options for question ${i + 1}">
        ${opts.map((opt, oi) => `<label class="exam-opt${a.selected_option === oi ? ' selected' : ''}" data-opt="${oi}">
          <input type="radio" name="exam-q-${q.id}" value="${oi}" data-mcq-input data-qid="${q.id}" ${a.selected_option === oi ? 'checked' : ''} />
          <span class="opt-letter">${LETTERS[oi] || oi + 1}</span>
          <span class="grow wrap">${esc(opt)}</span>
        </label>`).join('')}
      </div>`;
    } else {
      const long = q.question_type === 'long';
      inputHtml = `<textarea class="textarea exam-text${long ? ' long' : ''}" data-text-input data-qid="${q.id}" maxlength="10000" placeholder="Type your ${long ? 'answer' : 'answer'} here…" aria-label="Your answer for question ${i + 1}">${esc(a.answer_text || '')}</textarea>
        <div class="exam-q-foot"><span class="hint" data-char-count="${q.id}">${(a.answer_text || '').length.toLocaleString()} / 10,000 characters</span><span class="hint">${long ? 'Structure your answer with an introduction, key points and a conclusion.' : 'Be clear and include the key terms your answer depends on.'}</span></div>`;
    }
    return `<section class="card card-pad exam-q" id="exam-q-${q.id}" data-q="${q.id}" tabindex="-1" aria-label="Question ${i + 1}">
      <div class="exam-q-head">
        <span class="q-num">${i + 1}</span>
        ${typeBadge(q.question_type)}
        <span class="q-marks">${esc(fmtMark(q.marks))} ${Number(q.marks) === 1 ? 'mark' : 'marks'}</span>
      </div>
      <div class="q-text">${esc(q.question_text)}</div>
      ${inputHtml}
    </section>`;
  }

  const overlay = document.createElement('div');
  overlay.className = 'exam-root';
  overlay.setAttribute('role', 'dialog');
  overlay.setAttribute('aria-modal', 'true');
  overlay.setAttribute('aria-label', `Assessment: ${assessment.title}`);
  overlay.dataset.attemptId = String(attemptId);
  overlay.innerHTML = `<div class="exam-top">
      <div class="exam-title">
        <strong>${esc(assessment.title)}</strong>
        <span>${esc(assessment.subject || 'Assessment')} · ${N} question${N === 1 ? '' : 's'} · ${esc(fmtMark(assessment.total_marks))} marks</span>
      </div>
      <div class="exam-save-state" data-exam="save-state" aria-live="polite"></div>
      <div class="exam-timer" data-exam="timer" role="timer" aria-label="Time remaining">${icon('timer', 17)}<span data-exam="timer-text">${formatClock(remainingSeconds)}</span></div>
      <button type="button" class="btn btn-primary" data-exam="submit-top">${icon('send', 15)}<span>Submit assessment</span></button>
    </div>
    <div class="exam-body">
      <div class="exam-grid">
        <div class="exam-main">
          ${assessment.instructions ? `<div class="form-note">${icon('info', 16)}<div><strong>Instructions</strong><div class="pre" style="margin-top:4px">${esc(assessment.instructions)}</div></div></div>` : ''}
          ${questions.map(questionHtml).join('')}
          <div class="spread" style="padding-bottom:14px">
            <button type="button" class="btn btn-outline" data-exam="prev">${icon('arrowLeft', 16)}<span>Previous</span></button>
            <span class="muted small" data-exam="qpos" aria-live="polite"></span>
            <button type="button" class="btn btn-outline" data-exam="next"><span>Next</span>${icon('arrowRight', 16)}</button>
          </div>
        </div>
        <aside class="exam-nav" aria-label="Question navigator">
          <h4>Questions</h4>
          <div class="exam-nav-grid">
            ${questions.map((q, i) => `<button type="button" class="exam-nav-btn" data-nav-q="${q.id}" data-nav-index="${i}" aria-label="Go to question ${i + 1}">${i + 1}</button>`).join('')}
          </div>
          <div class="exam-legend" aria-hidden="true">
            <span><i class="dot" style="background:rgba(52,211,153,.75);width:9px;height:9px"></i> Answered</span>
            <span><i class="dot" style="background:rgba(148,163,219,.35);width:9px;height:9px"></i> Not answered yet</span>
            <span><i class="dot" style="background:transparent;box-shadow:0 0 0 2px rgba(124,107,255,.9);width:9px;height:9px"></i> Current question</span>
          </div>
          <div class="tiny muted" data-exam="answered-count" aria-live="polite"></div>
          <button type="button" class="btn btn-primary" data-exam="submit-side">${icon('send', 15)}<span>Submit assessment</span></button>
          <div class="hint" style="line-height:1.5">Answers save automatically every few seconds. Do not close this window until you submit.</div>
        </aside>
      </div>
    </div>`;

  const timerEl = qs('[data-exam="timer"]', overlay);
  const timerText = qs('[data-exam="timer-text"]', overlay);
  const saveStateEl = qs('[data-exam="save-state"]', overlay);
  const answeredCountEl = qs('[data-exam="answered-count"]', overlay);
  const qposEl = qs('[data-exam="qpos"]', overlay);
  const prevBtn = qs('[data-exam="prev"]', overlay);
  const nextBtn = qs('[data-exam="next"]', overlay);
  const submitBtns = qsa('[data-exam="submit-top"], [data-exam="submit-side"]', overlay);

  document.body.appendChild(overlay);

  /* ---------------- helpers ---------------- */
  function isAnswered(q) {
    const a = answers.get(q.id);
    if (!a) return false;
    if (q.question_type === 'mcq') return Number.isInteger(a.selected_option);
    return String(a.answer_text || '').trim().length > 0;
  }
  function answeredCount() { return questions.reduce((n, q) => n + (isAnswered(q) ? 1 : 0), 0); }

  function answerPayload(qid) {
    const q = qById.get(qid); const a = answers.get(qid);
    if (q.question_type === 'mcq') return { question_id: qid, selected_option: Number.isInteger(a.selected_option) ? a.selected_option : null };
    return { question_id: qid, answer_text: a.answer_text || '' };
  }
  function allAnswersPayload() { return questions.map((q) => answerPayload(q.id)); }

  function setSaveState(kind, customText = '') {
    const meta = {
      saved: ['checkCircle', 'All answers saved', true],
      dirty: ['edit', 'Unsaved changes', false],
      saving: ['refresh', 'Saving…', false],
      error: ['alert', customText || 'Save failed — retrying…', false],
      submitting: ['send', 'Submitting your answers…', false],
    }[kind] || ['info', customText || '', false];
    saveStateEl.className = `exam-save-state${meta[2] ? ' ok' : ''}`;
    saveStateEl.innerHTML = `${icon(meta[0], 14)}<span>${esc(customText || meta[1])}</span>`;
  }

  function updateProgress() {
    let count = 0;
    questions.forEach((q, i) => {
      const on = isAnswered(q);
      if (on) count += 1;
      const nav = overlay.querySelector(`[data-nav-q="${q.id}"]`);
      if (nav) {
        nav.classList.toggle('answered', on);
        nav.classList.toggle('current', i === current);
      }
    });
    answeredCountEl.textContent = `${count} of ${N} answered`;
    qposEl.textContent = `Question ${current + 1} of ${N}`;
    prevBtn.disabled = current <= 0;
    nextBtn.disabled = current >= N - 1;
  }

  function goTo(index, { scroll = true, focus = false } = {}) {
    if (finished) return;
    current = Math.max(0, Math.min(N - 1, index));
    updateProgress();
    if (scroll) {
      const sec = overlay.querySelector(`[data-q="${questions[current].id}"]`);
      if (sec) {
        const reduce = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
        sec.scrollIntoView({ behavior: reduce ? 'auto' : 'smooth', block: 'start' });
        if (focus) sec.focus({ preventScroll: true });
      }
    }
  }

  function updateTimerUi(rem) {
    timerText.textContent = formatClock(rem);
    timerEl.classList.toggle('warn', rem <= 300 && rem > 60);
    timerEl.classList.toggle('danger', rem <= 60);
    timerEl.setAttribute('aria-label', `Time remaining: ${formatClock(rem)}`);
  }

  function currentRemaining() {
    return Math.max(0, Math.ceil((deadline - performance.now()) / 1000));
  }

  function syncTimer(remaining) {
    const r = Number(remaining);
    if (!Number.isFinite(r)) return;
    remainingSeconds = Math.max(0, Math.ceil(r));
    deadline = performance.now() + remainingSeconds * 1000;
    lastShownSecond = remainingSeconds;
    updateTimerUi(remainingSeconds);
  }

  function tick() {
    if (finished || submitting) return;
    const rem = currentRemaining();
    if (rem !== lastShownSecond) {
      lastShownSecond = rem;
      remainingSeconds = rem;
      updateTimerUi(rem);
    }
    if (rem <= 0 && !autoSubmitTriggered && performance.now() >= autoRetryAt) {
      autoSubmitTriggered = true;
      submitAttempt(true);
    }
  }

  function stopTimers() {
    if (tickerId) { clearInterval(tickerId); tickerId = null; }
    if (periodicId) { clearInterval(periodicId); periodicId = null; }
    if (saveTimer) { clearTimeout(saveTimer); saveTimer = null; }
  }

  function scheduleSave(delay = 900) {
    if (finished) return;
    if (saveTimer) clearTimeout(saveTimer);
    saveTimer = setTimeout(() => { saveTimer = null; if (!finished && pending.size) saveNow(); }, delay);
  }

  function queueSave(qid) {
    revCounter += 1;
    const rev = revCounter;
    revisions.set(qid, rev);
    pending.set(qid, rev);
    setSaveState('dirty');
    if (!submitting) scheduleSave(900);
  }

  async function saveNow() {
    if (finished || submitting || destroyed) return false;
    if (inFlight) { saveQueued = true; return inFlight; }
    if (!pending.size) return true;
    const batch = Array.from(pending.entries()).map(([qid, rev]) => ({ qid, rev, payload: answerPayload(qid) }));
    for (const b of batch) pending.delete(b.qid);
    setSaveState('saving');
    inFlight = (async () => {
      try {
        const res = await api(`/student/attempts/${attemptId}/answers`, { method: 'PUT', body: { answers: batch.map((b) => b.payload) } });
        if (res.finalized) { handleServerFinalized(); return false; }
        syncTimer(res.remaining_seconds);
        if (pending.size) { setSaveState('dirty'); scheduleSave(80); }
        else if (!submitting) setSaveState('saved');
        return true;
      } catch (err) {
        // Re-queue failed answers unless a newer edit has already superseded them.
        for (const b of batch) {
          if ((revisions.get(b.qid) || 0) === b.rev && !pending.has(b.qid)) pending.set(b.qid, b.rev);
        }
        if (finished || destroyed) return false;
        if (err && err.code === 'already_submitted') { handleAlreadySubmitted(err); return false; }
        if (err && err.code === 'unauthenticated') return false;
        setSaveState('error', 'Save failed — retrying…');
        if (!retryToastShown) {
          retryToastShown = true;
          toast(err && err.message ? err.message : 'Your answers could not be saved. Retrying automatically…', 'error');
        }
        if (!submitting) scheduleSave(3000);
        return false;
      } finally {
        inFlight = null;
        if (saveQueued && pending.size && !finished && !submitting && !destroyed) scheduleSave(60);
        saveQueued = false;
      }
    })();
    return inFlight;
  }

  function handleServerFinalized() {
    if (finished || destroyed) return;
    finished = true; submitting = false; autoSubmitTriggered = true;
    stopTimers();
    showDone({ attemptId, finalized: true, auto: true, resultAvailable: !!assessment.show_results, already: false });
  }

  function handleAlreadySubmitted(err) {
    if (finished || destroyed) return;
    finished = true; submitting = false; autoSubmitTriggered = true;
    stopTimers();
    const aid = err && err.details && err.details.attempt_id ? err.details.attempt_id : attemptId;
    showDone({ attemptId: aid, already: true, resultAvailable: !!assessment.show_results });
  }

  function setSubmittingUi(on) {
    submitBtns.forEach((b) => { b.disabled = on; });
    overlay.querySelectorAll('[data-mcq-input], [data-text-input]').forEach((el) => { el.disabled = on; });
  }

  function showDone(info) {
    const hasScore = typeof info.score === 'number' && typeof info.total_marks === 'number' && info.total_marks > 0;
    const p = Number(info.percentage) || 0;
    const msg = info.already
      ? 'This attempt has already been submitted, so no new submission was made.'
      : info.auto
        ? 'Time ran out, so your saved answers were submitted automatically. Any answers saved before the timer reached zero are included.'
        : 'Your answers were submitted successfully. You can no longer change them.';
    overlay.innerHTML = `<div class="exam-top">
        <div class="exam-title"><strong>${esc(assessment.title)}</strong><span>${esc(assessment.subject || 'Assessment')} · ${N} question${N === 1 ? '' : 's'} · ${esc(fmtMark(assessment.total_marks))} marks</span></div>
        <span class="badge badge-green">${icon('checkCircle', 13)} Submitted</span>
      </div>
      <div class="exam-body">
        <div style="max-width:660px;margin:24px auto 0">
          <div class="card card-pad">
            <div class="publish-success">
              <span class="success-orb">${icon('check', 28)}</span>
              <h2 style="font-size:1.3rem;letter-spacing:-.02em">${info.already ? 'Attempt already submitted' : 'Assessment submitted'}</h2>
              <p class="muted" style="max-width:470px;line-height:1.6">${esc(msg)}</p>
              ${info.resultAvailable
    ? (hasScore
      ? `<div class="score-ring" style="--p:${Math.max(0, Math.min(100, p))};--ring:${ringColor(p)};width:116px;height:116px;margin-top:6px"><div class="score-ring-inner" style="width:92px;height:92px"><strong style="font-size:1.45rem">${esc(pct(p))}</strong><span>Score</span></div></div>
                  <div class="strong">${esc(fmtMark(info.score))} / ${esc(fmtMark(info.total_marks))} marks</div>`
      : `<div class="form-note" style="margin-top:6px">${icon('info', 16)}<div>Your result is available to view.</div></div>`)
    : `<div class="form-note warn" style="margin-top:6px;text-align:left">${icon('lock', 16)}<div><strong>Results are not shared for this assessment.</strong> Your response was submitted successfully; staff can see only your attendance status and score.</div></div>`}
              <div class="row-tight" style="justify-content:center;margin-top:14px">
                ${info.resultAvailable ? `<button type="button" class="btn btn-primary" data-done="view" data-attempt-id="${info.attemptId}">${icon('eye', 16)}<span>View detailed result</span></button>` : ''}
                <button type="button" class="btn btn-outline" data-done="back">${icon('arrowLeft', 16)}<span>Back to assessments</span></button>
              </div>
            </div>
          </div>
        </div>
      </div>`;
  }

  async function submitAttempt(auto = false) {
    if (finished || submitting || destroyed) return;
    submitting = true;
    if (auto) autoSubmitTriggered = true;
    if (saveTimer) { clearTimeout(saveTimer); saveTimer = null; }
    setSaveState('submitting');
    // Grey out inputs/buttons while the request is in flight.
    overlay.querySelectorAll('[data-mcq-input], [data-text-input]').forEach((el) => { el.disabled = true; });
    submitBtns.forEach((b) => { b.disabled = true; });
    try { if (inFlight) { try { await inFlight; } catch (e) { /* handled by saveNow */ } } } catch (e) { /* ignore */ }
    if (finished || destroyed) { submitting = false; return; }
    try {
      const res = await api(`/student/attempts/${attemptId}/submit`, { method: 'POST', body: { answers: allAnswersPayload(), auto: !!auto } });
      if (destroyed) return;
      finished = true; submitting = false;
      stopTimers();
      showDone({
        attemptId: res.attempt_id || attemptId,
        auto: !!res.auto_submitted,
        resultAvailable: !!res.result_available,
        score: res.score, total_marks: res.total_marks, percentage: res.percentage,
      });
    } catch (err) {
      if (destroyed) return;
      submitting = false;
      if (err && err.code === 'already_submitted') { handleAlreadySubmitted(err); return; }
      // Restore the exam UI so the student can retry.
      overlay.querySelectorAll('[data-mcq-input], [data-text-input]').forEach((el) => { if (!finished) el.disabled = false; });
      submitBtns.forEach((b) => { if (b.isConnected) b.disabled = false; });
      setSaveState('error', auto ? 'Submission failed — retrying…' : 'Submission failed — please try again');
      toastError(err, auto ? 'Automatic submission failed. Retrying…' : 'Your assessment could not be submitted. Please try again.');
      if (pending.size) scheduleSave(600);
      if (auto) {
        autoSubmitTriggered = false;
        autoRetryAt = performance.now() + 3000;
      }
    }
  }

  async function requestSubmit() {
    if (finished || submitting) return;
    if (currentRemaining() <= 0) { if (!autoSubmitTriggered) { autoSubmitTriggered = true; submitAttempt(true); } return; }
    const answered = answeredCount();
    const unanswered = N - answered;
    const msg = unanswered > 0
      ? `<p style="line-height:1.6">You have answered <strong>${answered} of ${N}</strong> questions. <strong style="color:var(--amber)">${unanswered} question${unanswered === 1 ? ' is' : 's are'} still unanswered.</strong></p><p class="muted" style="margin-top:8px;line-height:1.6">Once you submit you cannot change your answers${unanswered > 0 ? ', and unanswered questions score zero' : ''}.</p>`
      : `<p style="line-height:1.6">All <strong>${N}</strong> questions have an answer. Once you submit you cannot change your answers.</p>`;
    const ok = await confirmDialog({
      title: 'Submit this assessment?', message: msg,
      confirmLabel: 'Submit assessment', cancelLabel: 'Keep working', iconName: 'send',
    });
    if (!ok || finished || submitting) return;
    await submitAttempt(false);
  }

  /* ---------------- events ---------------- */
  function onOverlayClick(e) {
    const done = e.target.closest('[data-done]');
    if (done) {
      e.preventDefault();
      const action = done.dataset.done;
      if (action === 'view') leave(true, Number(done.dataset.attemptId) || attemptId);
      else leave(false);
      return;
    }
    if (finished || submitting) return;
    const navBtn = e.target.closest('[data-nav-q]');
    if (navBtn) { goTo(Number(navBtn.dataset.navIndex), { scroll: true, focus: true }); return; }
    const examBtn = e.target.closest('[data-exam]');
    if (examBtn) {
      const act = examBtn.dataset.exam;
      if (act === 'prev') goTo(current - 1);
      else if (act === 'next') goTo(current + 1);
      else if (act === 'submit-top' || act === 'submit-side') requestSubmit();
      return;
    }
    const opt = e.target.closest('.exam-opt');
    if (opt && !finished) {
      const sec = opt.closest('[data-q]');
      if (sec) {
        const qid = Number(sec.dataset.q);
        const radio = opt.querySelector('input[type="radio"]');
        if (radio) { radio.checked = true; setMcq(qid, Number(opt.dataset.opt)); }
      }
    }
  }

  function onOverlayChange(e) {
    const t = e.target;
    if (!t || !t.matches) return;
    if (t.matches('[data-mcq-input]')) {
      t.checked = true;
      setMcq(Number(t.dataset.qid), Number(t.value));
    }
  }

  function onOverlayInput(e) {
    const t = e.target;
    if (!t || !t.matches) return;
    if (t.matches('[data-text-input]')) setText(Number(t.dataset.qid), t.value);
  }

  // Moving focus into a question (typing, tabbing) keeps the "Question X of N" indicator in sync.
  function onOverlayFocusIn(e) {
    if (finished || submitting || destroyed) return;
    const sec = e.target && e.target.closest ? e.target.closest('.exam-q') : null;
    if (!sec) return;
    const idx = questions.findIndex((q) => q.id === Number(sec.dataset.q));
    if (idx >= 0 && idx !== current) { current = idx; updateProgress(); }
  }

  function setMcq(qid, value) {
    if (finished || submitting || destroyed) return;
    const q = qById.get(qid); const a = answers.get(qid);
    if (!q || !a || !Number.isInteger(value) || value < 0 || value >= (q.options || []).length) return;
    if (a.selected_option === value) return;
    a.selected_option = value;
    const sec = overlay.querySelector(`[data-q="${qid}"]`);
    if (sec) qsa('.exam-opt', sec).forEach((el) => el.classList.toggle('selected', Number(el.dataset.opt) === value));
    queueSave(qid);
    updateProgress();
  }

  function setText(qid, value) {
    if (finished || submitting || destroyed) return;
    const q = qById.get(qid); const a = answers.get(qid);
    if (!q || !a) return;
    if (a.answer_text === value) return;
    a.answer_text = value;
    const cc = overlay.querySelector(`[data-char-count="${qid}"]`);
    if (cc) cc.textContent = `${value.length.toLocaleString()} / 10,000 characters`;
    queueSave(qid);
    updateProgress();
  }

  function cleanupDom() {
    if (tickerId) { clearInterval(tickerId); tickerId = null; }
    if (periodicId) { clearInterval(periodicId); periodicId = null; }
    if (saveTimer) { clearTimeout(saveTimer); saveTimer = null; }
    overlay.removeEventListener('click', onOverlayClick);
    overlay.removeEventListener('change', onOverlayChange);
    overlay.removeEventListener('input', onOverlayInput);
    overlay.removeEventListener('focusin', onOverlayFocusIn);
    window.removeEventListener('keydown', onKeyDown);
    window.removeEventListener('beforeunload', onBeforeUnload);
    document.removeEventListener('visibilitychange', onVisibility);
    if (overlay.isConnected) overlay.remove();
    clearGuard();
  }

  function leave(viewResult, aid) {
    if (exited) return;
    exited = true; finished = true; stopTimers();
    destroyed = true;
    cleanupDom();
    if (viewResult && typeof onViewResult === 'function') onViewResult(aid);
    else if (typeof onBack === 'function') onBack();
  }

  function destroy() {
    if (destroyed) return;
    destroyed = true; finished = true; exited = true;
    stopTimers();
    cleanupDom();
  }

  function onVisibility() {
    if (finished || destroyed) return;
    if (document.visibilityState === 'hidden') { if (pending.size) saveNow(); }
    else if (pending.size) saveNow();
  }

  function onKeyDown(e) {
    if (finished || destroyed) return;
    const modalRoot = document.getElementById('modal-root');
    if (modalRoot && modalRoot.children.length) return;
    if ((e.ctrlKey || e.metaKey) && String(e.key).toLowerCase() === 's') { e.preventDefault(); saveNow(); }
  }

  function onBeforeUnload(e) {
    if (finished || destroyed) return;
    e.preventDefault();
    e.returnValue = '';
    return '';
  }

  overlay.addEventListener('click', onOverlayClick);
  overlay.addEventListener('change', onOverlayChange);
  overlay.addEventListener('input', onOverlayInput);
  overlay.addEventListener('focusin', onOverlayFocusIn);
  window.addEventListener('keydown', onKeyDown);
  window.addEventListener('beforeunload', onBeforeUnload);
  document.addEventListener('visibilitychange', onVisibility);

  setGuard(async () => {
    if (finished || destroyed) return true;
    if (pending.size) saveNow();
    return await confirmDialog({
      title: 'Leave this assessment?',
      message: `<p style="line-height:1.6">The timer keeps running while you are away. Answers already saved stay saved, and you can resume from <strong>Assessments</strong> before time runs out.</p><p class="muted" style="margin-top:8px;line-height:1.6">If the timer reaches zero while you are away, your saved answers are submitted automatically.</p>`,
      confirmLabel: 'Leave assessment', cancelLabel: 'Stay', danger: true, iconName: 'alert',
    });
  });

  // Initial paint and timers.
  syncTimer(remainingSeconds);
  setSaveState('saved', 'Autosave on — answers save as you work');
  updateProgress();
  tickerId = setInterval(tick, 250);
  periodicId = setInterval(() => { if (!finished && !submitting && pending.size) saveNow(); }, 20000);
  // If a resumed attempt has no time left, submit it immediately.
  setTimeout(tick, 30);

  return { destroy, attemptId, overlay };
}

/* ================================================================== */
/* Result page: /student/assessments/result/:id                        */
/* ================================================================== */
function reviewCardHtml(r, index) {
  const marks = Number(r.marks) || 0;
  const awarded = Number(r.awarded_marks) || 0;
  const isMcq = r.question_type === 'mcq';
  let cls = 'review-card';
  if (isMcq) cls += r.is_correct ? ' correct' : ' incorrect';
  else if (awarded >= marks - 1e-9 && marks > 0) cls += ' correct';
  else if (awarded > 0) cls += ' partial';
  else cls += ' incorrect';

  let body = '';
  if (isMcq) {
    const opts = Array.isArray(r.options) ? r.options : [];
    body += `<div class="stack-sm" style="gap:7px;margin-top:12px">${opts.map((opt, oi) => {
      const isCorrect = oi === r.correct_option;
      const isYours = oi === r.selected_option;
      const tag = isCorrect
        ? `<span class="badge badge-green">${icon('check', 12)} Correct answer</span>`
        : (isYours ? `<span class="badge badge-red">Your answer</span>` : '');
      return `<div class="mcq-opt-row${isCorrect ? ' correct' : ''}">
        <span class="opt-letter">${LETTERS[oi] || oi + 1}</span>
        <span class="wrap">${esc(opt)}</span>
        <span>${tag}</span>
      </div>`;
    }).join('')}</div>`;
    if (r.selected_option === null || r.selected_option === undefined) {
      body += `<div class="hint" style="margin-top:10px">${icon('info', 14)} You did not select an answer for this question.</div>`;
    }
  } else {
    const yours = String(r.answer_text || '').trim();
    const kp = Array.isArray(r.key_points) ? r.key_points : [];
    body += `<div class="review-answer-grid">
      <div class="review-answer yours">
        <h5>Your answer</h5>
        ${yours ? `<div class="pre">${esc(yours)}</div>` : '<span class="muted">No answer was submitted for this question.</span>'}
      </div>
      <div class="review-answer expected">
        <h5>Model answer</h5>
        ${r.model_answer ? `<div class="pre">${esc(r.model_answer)}</div>` : '<span class="muted">—</span>'}
        ${kp.length ? `<div style="margin-top:10px"><h5 style="margin-bottom:4px">Key points</h5><ul class="q-kp">${kp.map((k) => `<li><span class="wrap">${esc(k)}</span></li>`).join('')}</ul></div>` : ''}
      </div>
    </div>`;
    if (r.feedback) {
      body += `<div class="form-note" style="margin-top:12px">${icon('sparkles', 15)}<div><strong>Feedback:</strong> ${esc(r.feedback)}</div></div>`;
    }
  }
  if (r.explanation) {
    body += `<div class="q-answer explain" style="margin-top:14px"><h5>Explanation</h5><div class="pre">${esc(r.explanation)}</div></div>`;
  }
  return `<article class="${cls}" data-review-q="${r.question_id}">
    <div class="exam-q-head" style="margin-bottom:8px">
      <span class="q-num">${index + 1}</span>
      ${typeBadge(r.question_type)}
      ${r.bloom_level ? `<span class="badge badge-slate">${esc(r.bloom_level)}</span>` : ''}
      ${r.difficulty ? `<span class="badge badge-slate">${esc(String(r.difficulty).charAt(0).toUpperCase() + String(r.difficulty).slice(1))}</span>` : ''}
      <span class="review-score">${esc(fmtMark(awarded))} / ${esc(fmtMark(marks))} marks</span>
    </div>
    <div class="q-text" style="margin-bottom:0">${esc(r.question_text)}</div>
    ${body}
  </article>`;
}

export async function studentResultPage(root, ctx) {
  const id = Number(ctx.params.id);
  ctx.setTitle('Assessment Result');
  root.innerHTML = `<div class="page">${loadingHtml('Loading your result…')}</div>`;
  let data;
  try {
    data = await api(`/student/attempts/${id}/result`);
  } catch (err) {
    if (ctx.isStale && ctx.isStale()) return; // navigated away while loading
    const code = err && err.code;
    const hidden = code === 'results_hidden';
    const pending = code === 'not_submitted';
    const missing = err && err.status === 404;
    const title = hidden ? 'Results are not shared' : pending ? 'Attempt not submitted yet' : missing ? 'Result not found' : 'Could not load your result';
    const msg = hidden
      ? (err.message || 'Your response was submitted successfully. Results for this assessment are not shared with students.')
      : pending
        ? 'This attempt has not been submitted yet. Open the Assessments page to resume it before the timer runs out.'
        : missing
          ? 'This attempt does not exist or does not belong to your account.'
          : (err && err.message) || 'Something went wrong while loading your result. Please try again.';
    const iconName = hidden ? 'lock' : pending ? 'timer' : missing ? 'search' : 'alert';
    root.innerHTML = `<div class="page page-narrow"><div class="card card-pad" style="margin-top:20px"><div class="empty">
        <div class="empty-icon">${icon(iconName, 26)}</div>
        <h3>${esc(title)}</h3>
        <p>${esc(msg)}</p>
        <div class="row-tight" style="justify-content:center;margin-top:8px">
          <a class="btn btn-primary" href="#/student/assessments">${icon('arrowLeft', 16)}<span>Back to assessments</span></a>
          ${(!hidden && !pending && !missing) ? `<button type="button" class="btn btn-outline" id="result-retry"><span>Try again</span></button>` : ''}
        </div>
      </div></div></div>`;
    const retry = qs('#result-retry', root);
    if (retry) retry.addEventListener('click', () => ctx.navigate(`/student/assessments/result/${id}`, { replace: true }));
    return;
  }
  if (ctx.isStale && ctx.isStale()) return; // navigated away while loading

  const a = data.attempt || {};
  const review = data.review || [];
  const percentage = Math.max(0, Math.min(100, Number(a.percentage) || 0));
  const total = Number(a.total_marks) || 0;
  const score = Number(a.score) || 0;
  const submitted = a.submitted_at ? fmtDateTime(a.submitted_at) : '—';
  const auto = a.submission_reason === 'time_expired';
  const correctCount = review.filter((r) => {
    if (r.question_type === 'mcq') return r.is_correct;
    const m = Number(r.marks) || 0;
    return m > 0 && (Number(r.awarded_marks) || 0) >= m - 1e-9;
  }).length;
  ctx.setTitle('Assessment Result');

  root.innerHTML = `<div class="page stack-lg">
    <div class="row" style="margin-bottom:-6px">
      <a class="btn btn-ghost btn-sm" href="#/student/assessments">${icon('arrowLeft', 16)}<span>Back to assessments</span></a>
    </div>

    <section class="score-hero">
      <div class="score-ring" style="--p:${percentage};--ring:${ringColor(percentage)}">
        <div class="score-ring-inner"><strong>${esc(pct(percentage, 0))}</strong><span>Score</span></div>
      </div>
      <div class="grow" style="min-width:240px">
        <div class="page-eyebrow">Assessment result</div>
        <h1 style="font-size:clamp(1.35rem,2.4vw,1.8rem);letter-spacing:-.025em">${esc(a.assessment_title || 'Assessment')}</h1>
        <p class="muted" style="margin-top:6px">${esc(a.subject || 'General')} · Submitted ${esc(submitted)}${auto ? ' · auto-submitted when time ran out' : ''}</p>
        <div class="action-bar" style="margin-top:14px">
          <span class="badge badge-violet">${icon('award', 13)} ${esc(fmtMark(score))} / ${esc(fmtMark(total))} marks</span>
          <span class="badge badge-green">${esc(pct(percentage))}</span>
          <span class="badge badge-slate">${esc(correctCount)} of ${review.length} full credit</span>
          ${a.grading_method === 'heuristic' ? '<span class="badge badge-amber">Key-point grading used</span>' : ''}
        </div>
      </div>
    </section>

    <div class="form-note">${icon('sparkles', 16)}<div><strong>How this was marked:</strong> ${esc(gradingMethodNote(a.grading_method))}</div></div>

    <div class="spread">
      <div>
        <h2>Review your answers</h2>
        <p class="muted small" style="margin-top:2px">Every question is shown with the correct answer, your response and feedback.</p>
      </div>
      <span class="muted small">${esc(review.length)} question${review.length === 1 ? '' : 's'}</span>
    </div>

    <div class="stack-sm" data-review-list>
      ${review.length ? review.map(reviewCardHtml).join('') : '<div class="card card-pad"><p class="muted">This assessment had no questions to review.</p></div>'}
    </div>

    <div class="row-tight" style="padding-bottom:20px">
      <a class="btn btn-outline" href="#/student/assessments">${icon('arrowLeft', 16)}<span>Back to assessments</span></a>
      <a class="btn btn-ghost" href="#/student/dashboard">${icon('dashboard', 16)}<span>Go to dashboard</span></a>
    </div>
  </div>`;
}
