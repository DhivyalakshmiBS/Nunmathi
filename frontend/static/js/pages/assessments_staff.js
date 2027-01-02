// Staff assessments: creator (manual + AI drafting), manage, participation and results.
import { api } from '../api.js';
import { state } from '../store.js';
import { icon } from '../icons.js';
import {
  esc, qs, qsa, toast, toastError, setLoading, loadingHtml, emptyState, confirmDialog, openModal,
  copyText, fmtDate, fmtDateTime, timeAgo, pct, fmtMark, fmtNum, initials, toLocalInput, fromLocalInput,
  showFormError, markFieldError, uid, delegateAction,
} from '../ui.js';
import { statusBadge, typeBadge, bloomBadge, diffBadge, BLOOM, DIFFICULTY, questionCardHtml } from '../components.js';
import { bankConfigHtml, mountBankConfig } from './bankConfig.js';

const MAX_QUESTIONS = 100;
const LETTERS = ['A', 'B', 'C', 'D'];
const TYPE_LABELS = { mcq: 'Multiple choice (MCQ)', short: 'Short answer', long: 'Long answer' };
const DETAIL_FIELDS = ['title', 'subject', 'description', 'instructions', 'duration_minutes', 'start_at', 'end_at'];

/* ================================================================== */
/* Shared helpers                                                      */
/* ================================================================== */
function statCard({ iconName, tone = '', value, label, foot = '' }) {
  return `<div class="stat-card">
    <div class="stat-top"><span class="stat-icon ${tone}">${icon(iconName, 19)}</span></div>
    <div class="stat-value">${value}</div>
    <div class="stat-label">${esc(label)}</div>
    ${foot ? `<div class="stat-foot">${foot}</div>` : ''}
  </div>`;
}

function privacyNote(extra = '') {
  return `<div class="form-note">${icon('shield', 16)}<div><strong>Privacy protected.</strong> Staff can see who attended, attendance status and scores only. Individual submitted answers are never returned by staff endpoints — this restriction is enforced on the server, not just hidden in the interface.${extra ? ` ${extra}` : ''}</div></div>`;
}

function aiNotConfiguredNote() {
  if (state.ai && state.ai.configured === false) {
    return `<div class="form-note warn">${icon('alert', 16)}<div><strong>AI is not configured on this server.</strong> Automatic question drafting needs a <span class="mono">GEMINI_API_KEY</span> in the server's <span class="mono">.env</span> file. You can still write questions manually.</div></div>`;
  }
  return '';
}

function shortText(text, max = 110) {
  const t = String(text || '').replace(/\s+/g, ' ').trim();
  return t.length > max ? `${t.slice(0, max - 1)}…` : t;
}

/** Escape text for a confirmDialog message (which is rendered as HTML). */
function dialogText(text) { return esc(String(text || '')); }

async function copyCode(code) {
  const ok = await copyText(code);
  if (ok) toast(`Access code ${code} copied.`, 'success');
  else toast(`Could not copy automatically. The code is ${code}`, 'info');
}

/** Delegated copy buttons inside a freshly rendered page container. */
function bindCopyCodes(container) {
  delegateAction(container, 'copy-code', (e, el) => { copyCode(el.dataset.code || ''); });
}

/** Publish success modal with the access code. */
function showPublishSuccess(assessment, { doneLabel = 'Done', onDone = null, dismissible = true } = {}) {
  const code = assessment.access_code || '';
  const body = `<div class="publish-success">
    <span class="success-orb">${icon('checkCircle', 30)}</span>
    <h2 style="font-size:1.25rem;letter-spacing:-.02em">${esc(assessment.title)} is live</h2>
    <p class="muted" style="max-width:470px">Share this access code with your students. They enter it on the Assessments page to see the details and start.</p>
    <div class="access-code" data-published-code>${esc(code)}</div>
    <button type="button" class="btn btn-outline btn-sm" data-copy-code data-code="${esc(code)}">${icon('copy', 15)}<span>Copy code</span></button>
    <div class="schedule-grid" style="width:100%;margin-top:14px;text-align:left">
      <div class="schedule-item"><span>${icon('calendar', 13)} Opens</span><strong>${esc(fmtDateTime(assessment.start_at))}</strong></div>
      <div class="schedule-item"><span>${icon('calendar', 13)} Closes</span><strong>${esc(fmtDateTime(assessment.end_at))}</strong></div>
      <div class="schedule-item"><span>${icon('timer', 13)} Time limit</span><strong>${esc(assessment.duration_minutes)} minutes</strong></div>
      <div class="schedule-item"><span>${icon('list', 13)} Paper</span><strong>${esc(assessment.question_count)} questions · ${esc(fmtMark(assessment.total_marks))} marks</strong></div>
    </div>
  </div>`;
  const modal = openModal({
    title: 'Assessment published', size: 'modal-lg', body, dismissible,
    actions: [
      { label: 'Close', variant: 'btn-ghost' },
      {
        label: doneLabel, variant: 'btn-primary', icon: 'arrowRight', id: 'publish-done',
        onClick: ({ close }) => { close(); if (onDone) onDone(); return false; },
      },
    ],
  });
  const copyBtn = modal.body.querySelector('[data-copy-code]');
  if (copyBtn) copyBtn.addEventListener('click', () => { copyCode(code); });
}

/** Assessment overview card (details + schedule + description/instructions) used on read-only & report pages. */
function overviewCardHtml(a, { showCode = true, extraFoot = '' } = {}) {
  const code = a.access_code || '';
  return `<section class="card card-pad">
    <div class="spread" style="align-items:flex-start;margin-bottom:14px">
      <div class="grow" style="min-width:220px">
        <div class="page-eyebrow">Assessment overview</div>
        <h2 style="font-size:1.25rem;letter-spacing:-.02em;margin-top:2px">${esc(a.title)}</h2>
        <div class="row-tight" style="margin-top:10px">
          <span class="badge badge-violet">${esc(a.subject || 'General')}</span>
          ${statusBadge(a.status)}
          <span class="badge badge-slate">${esc(a.question_count)} question${Number(a.question_count) === 1 ? '' : 's'}</span>
          <span class="badge badge-slate">${esc(fmtMark(a.total_marks))} marks</span>
          <span class="badge badge-cyan">${esc(a.duration_minutes)} min</span>
          <span class="badge ${a.show_results ? 'badge-green' : 'badge-amber'}">${a.show_results ? 'Results shared with students' : 'Results hidden from students'}</span>
          ${a.allow_multiple_attempts ? '<span class="badge badge-violet">Multiple attempts allowed</span>' : '<span class="badge badge-slate">Single attempt</span>'}
        </div>
      </div>
      ${showCode && code ? `<div class="stack-sm" style="align-items:flex-end;gap:6px">
        <span class="access-code sm" data-access-code>${esc(code)}</span>
        <button type="button" class="btn btn-ghost btn-sm" data-action="copy-code" data-code="${esc(code)}">${icon('copy', 14)}<span>Copy code</span></button>
      </div>` : ''}
    </div>
    <div class="schedule-grid">
      <div class="schedule-item"><span>${icon('calendar', 13)} Opens</span><strong>${esc(fmtDateTime(a.start_at))}</strong></div>
      <div class="schedule-item"><span>${icon('calendar', 13)} Closes</span><strong>${esc(fmtDateTime(a.end_at))}</strong></div>
      <div class="schedule-item"><span>${icon('timer', 13)} Time limit</span><strong>${esc(a.duration_minutes)} minutes</strong></div>
      <div class="schedule-item"><span>${icon('target', 13)} Total marks</span><strong>${esc(fmtMark(a.total_marks))} marks</strong></div>
    </div>
    ${a.description ? `<p class="muted" style="margin-top:14px;line-height:1.6;max-width:820px">${esc(a.description)}</p>` : ''}
    ${a.instructions ? `<div class="form-note" style="margin-top:14px">${icon('info', 16)}<div><strong>Instructions shown to students</strong><div class="pre" style="margin-top:4px">${esc(a.instructions)}</div></div></div>` : ''}
    ${extraFoot ? `<div class="action-bar" style="margin-top:16px">${extraFoot}</div>` : ''}
  </section>`;
}

function previewCardHtml(q, number) {
  return questionCardHtml({
    question: q.question_text,
    question_type: q.question_type,
    options: q.options || [],
    correct_index: q.correct_option,
    correct_option: q.correct_option,
    model_answer: q.model_answer,
    key_points: q.key_points || [],
    explanation: q.explanation,
    marks: q.marks,
    bloom_level: q.bloom_level,
    difficulty: q.difficulty,
  }, { number });
}

/* ================================================================== */
/* Assessment Creator                                                  */
/* ================================================================== */
function defaultSchedule() {
  const start = new Date();
  start.setSeconds(0, 0);
  start.setMinutes(start.getMinutes() + 60);
  start.setMinutes(Math.ceil(start.getMinutes() / 15) * 15);
  const end = new Date(start.getTime() + 7 * 24 * 3600 * 1000);
  end.setHours(23, 59, 0, 0);
  return { startLocal: toLocalInput(start.toISOString()), endLocal: toLocalInput(end.toISOString()) };
}

function freshDraft() {
  const sched = defaultSchedule();
  return {
    id: null, status: 'draft', access_code: null, published_at: null,
    title: '', subject: '', description: '', instructions: '',
    startLocal: sched.startLocal, endLocal: sched.endLocal, duration: '30',
    showResults: true, allowMultiple: false, questions: [],
  };
}

function newQuestion(type = 'mcq') {
  const marks = type === 'mcq' ? 1 : type === 'short' ? 2 : 5;
  return {
    key: uid('q'), question_type: type, question_text: '',
    options: ['', '', '', ''], correct_option: 0,
    model_answer: '', key_points: [], explanation: '',
    marks, bloom_level: 'Understand', difficulty: 'medium', collapsed: false,
  };
}

function questionFromApi(q) {
  const type = ['mcq', 'short', 'long'].includes(q.question_type) ? q.question_type : 'mcq';
  const options = ['', '', '', ''];
  if (Array.isArray(q.options)) q.options.slice(0, 4).forEach((o, i) => { options[i] = String(o ?? ''); });
  const correct = Number.isInteger(q.correct_option) ? Math.min(3, Math.max(0, q.correct_option)) : 0;
  return {
    key: uid('q'), question_type: type, question_text: q.question_text || '',
    options, correct_option: correct,
    model_answer: q.model_answer || '',
    key_points: Array.isArray(q.key_points) ? q.key_points.map(String) : [],
    explanation: q.explanation || '',
    marks: Number(q.marks) || (type === 'mcq' ? 1 : type === 'short' ? 2 : 5),
    bloom_level: BLOOM.some((b) => b.key === q.bloom_level) ? q.bloom_level : 'Understand',
    difficulty: DIFFICULTY.some((d) => d.key === q.difficulty) ? q.difficulty : 'medium',
    collapsed: false,
  };
}

function questionFromGenerated(g) {
  const type = ['mcq', 'short', 'long'].includes(g.question_type) ? g.question_type : 'mcq';
  const options = ['', '', '', ''];
  if (type === 'mcq' && Array.isArray(g.options)) g.options.slice(0, 4).forEach((o, i) => { options[i] = String(o ?? ''); });
  const correct = type === 'mcq' && Number.isInteger(g.correct_index) ? Math.min(3, Math.max(0, g.correct_index)) : 0;
  return {
    key: uid('q'), question_type: type, question_text: g.question || '',
    options, correct_option: correct,
    model_answer: type === 'mcq' ? '' : (g.answer || ''),
    key_points: type === 'mcq' ? [] : (Array.isArray(g.key_points) ? g.key_points.map(String) : []),
    explanation: g.explanation || '',
    marks: Number(g.marks) || 1,
    bloom_level: BLOOM.some((b) => b.key === g.bloom_level) ? g.bloom_level : 'Understand',
    difficulty: DIFFICULTY.some((d) => d.key === g.difficulty) ? g.difficulty : 'medium',
    collapsed: false,
  };
}

function draftFromApi(a) {
  return {
    id: a.id, status: a.status, access_code: a.access_code || null, published_at: a.published_at || null,
    title: a.title || '', subject: a.subject || '', description: a.description || '', instructions: a.instructions || '',
    startLocal: toLocalInput(a.start_at), endLocal: toLocalInput(a.end_at),
    duration: String(a.duration_minutes ?? 30),
    showResults: !!a.show_results, allowMultiple: !!a.allow_multiple_attempts,
    questions: (a.questions || []).map(questionFromApi),
  };
}

function qSummary(q) {
  const t = String(q.question_text || '').trim();
  return t ? shortText(t, 90) : 'Untitled question';
}

function marksOf(q) {
  const n = Number(q.marks);
  return Number.isFinite(n) && n > 0 ? n : 0;
}

function paperQuestionHtml(q, index, total) {
  const type = q.question_type;
  const options = [0, 1, 2, 3].map((i) => (q.options && q.options[i]) || '');
  let typeFields;
  if (type === 'mcq') {
    typeFields = `<div class="field" data-field="options">
      <label>Options and correct answer</label>
      <div class="stack-sm" data-options>
        ${options.map((opt, i) => `<div class="mcq-opt-row ${q.correct_option === i ? 'correct' : ''}" data-opt-row="${i}">
          <span class="opt-letter">${LETTERS[i]}</span>
          <input class="input input-sm" type="text" maxlength="600" data-opt="${i}" value="${esc(opt)}" placeholder="Option ${LETTERS[i]}" aria-label="Option ${LETTERS[i]}" autocomplete="off" />
          <label class="correct-pick" title="Mark option ${LETTERS[i]} as the correct answer">
            <input type="radio" name="correct-${esc(q.key)}" data-correct-opt="${i}" ${q.correct_option === i ? 'checked' : ''} /><span>Correct</span>
          </label>
        </div>`).join('')}
      </div>
      <div class="hint">Exactly four distinct, non-empty options. Select the radio button next to the correct answer.</div>
      <div class="error-text"></div>
    </div>`;
  } else {
    typeFields = `<div class="field" data-field="model_answer">
        <label for="q-${esc(q.key)}-model">${type === 'short' ? 'Suggested answer / model answer' : 'Model answer'}</label>
        <textarea id="q-${esc(q.key)}-model" class="textarea" rows="${type === 'short' ? 3 : 5}" maxlength="12000" data-qfield="model_answer" placeholder="${type === 'short' ? 'A complete short answer used as the marking guide…' : 'A full model answer used as the marking guide…'}">${esc(q.model_answer)}</textarea>
        <div class="error-text"></div>
      </div>
      <div class="field" data-field="key_points">
        <label for="q-${esc(q.key)}-kp">Key points <span class="optional">(optional, one per line)</span></label>
        <textarea id="q-${esc(q.key)}-kp" class="textarea" rows="3" maxlength="8000" data-qfield="key_points" placeholder="One key point per line…">${esc((q.key_points || []).join('\n'))}</textarea>
        <div class="hint">Up to 15 key points, one per line (500 characters each). They guide AI grading and support the built-in key-point grader when AI is unavailable.</div>
        <div class="error-text"></div>
      </div>`;
  }
  return `<article class="paper-q" data-qkey="${esc(q.key)}">
    <div class="paper-q-head">
      <span class="q-num">${index + 1}</span>
      ${typeBadge(type)}
      <span class="paper-q-summary" data-q-summary>${esc(qSummary(q))}</span>
      <span class="row-tight" style="gap:2px">
        <button type="button" class="icon-btn" data-qact="up" title="Move up" aria-label="Move question ${index + 1} up" ${index === 0 ? 'disabled' : ''}>${icon('arrowUp', 15)}</button>
        <button type="button" class="icon-btn" data-qact="down" title="Move down" aria-label="Move question ${index + 1} down" ${index >= total - 1 ? 'disabled' : ''}>${icon('arrowDown', 15)}</button>
        <button type="button" class="icon-btn" data-qact="duplicate" title="Duplicate question" aria-label="Duplicate question ${index + 1}">${icon('copy', 15)}</button>
        <button type="button" class="icon-btn" data-qact="collapse" title="${q.collapsed ? 'Expand' : 'Collapse'}" aria-label="${q.collapsed ? 'Expand' : 'Collapse'} question ${index + 1}" aria-expanded="${q.collapsed ? 'false' : 'true'}">${icon(q.collapsed ? 'chevronDown' : 'chevronUp', 15)}</button>
        <button type="button" class="icon-btn btn-danger" data-qact="delete" title="Delete question" aria-label="Delete question ${index + 1}">${icon('trash', 15)}</button>
      </span>
    </div>
    <div class="paper-q-body ${q.collapsed ? 'collapsed' : ''}">
      <div class="paper-q-meta">
        <div class="field" data-field="question_type">
          <label for="q-${esc(q.key)}-type">Question type</label>
          <select id="q-${esc(q.key)}-type" class="select select-sm" data-qfield="question_type">
            ${Object.keys(TYPE_LABELS).map((t) => `<option value="${t}" ${type === t ? 'selected' : ''}>${TYPE_LABELS[t]}</option>`).join('')}
          </select>
          <div class="error-text"></div>
        </div>
        <div class="field" data-field="marks">
          <label for="q-${esc(q.key)}-marks">Marks</label>
          <input id="q-${esc(q.key)}-marks" class="input input-sm" type="number" min="1" max="100" step="1" inputmode="numeric" value="${esc(q.marks)}" data-qfield="marks" />
          <div class="error-text"></div>
        </div>
        <div class="field" data-field="bloom_level">
          <label for="q-${esc(q.key)}-bloom">Bloom's level</label>
          <select id="q-${esc(q.key)}-bloom" class="select select-sm" data-qfield="bloom_level">
            ${BLOOM.map((b) => `<option value="${b.key}" ${q.bloom_level === b.key ? 'selected' : ''}>${b.key}</option>`).join('')}
          </select>
          <div class="error-text"></div>
        </div>
        <div class="field" data-field="difficulty">
          <label for="q-${esc(q.key)}-diff">Difficulty</label>
          <select id="q-${esc(q.key)}-diff" class="select select-sm" data-qfield="difficulty">
            ${DIFFICULTY.map((d) => `<option value="${d.key}" ${q.difficulty === d.key ? 'selected' : ''}>${d.key.charAt(0).toUpperCase() + d.key.slice(1)}</option>`).join('')}
          </select>
          <div class="error-text"></div>
        </div>
      </div>
      <div class="field" data-field="question_text">
        <label for="q-${esc(q.key)}-text">Question text</label>
        <textarea id="q-${esc(q.key)}-text" class="textarea" rows="3" maxlength="5000" data-qfield="question_text" placeholder="Write the question exactly as students should see it…">${esc(q.question_text)}</textarea>
        <div class="error-text"></div>
      </div>
      ${typeFields}
      <div class="field" data-field="explanation">
        <label for="q-${esc(q.key)}-exp">Explanation <span class="optional">(optional)</span></label>
        <textarea id="q-${esc(q.key)}-exp" class="textarea" rows="2" maxlength="3000" data-qfield="explanation" placeholder="Explain why the answer is correct — shown to students with their results when results are shared.">${esc(q.explanation)}</textarea>
        <div class="error-text"></div>
      </div>
      <div class="paper-q-error" data-q-error role="alert"></div>
    </div>
  </article>`;
}

export async function creatorPage(root, ctx) {
  const idParam = ctx.params && ctx.params.id ? Number(ctx.params.id) : null;
  if (idParam) {
    ctx.setTitle('Edit Assessment');
    root.innerHTML = `<div class="page">${loadingHtml('Opening assessment…')}</div>`;
    let data;
    try {
      data = await api(`/staff/assessments/${idParam}`);
    } catch (err) {
      if (ctx.isStale && ctx.isStale()) return undefined; // navigated away while opening
      const notFound = err && err.status === 404;
      root.innerHTML = `<div class="page page-narrow"><div class="card card-pad"><div class="empty">
        <div class="empty-icon">${icon(notFound ? 'search' : 'alert', 26)}</div>
        <h3>${notFound ? 'Assessment not found' : 'Could not open this assessment'}</h3>
        <p>${esc(notFound ? 'This assessment does not exist or was deleted.' : (err.message || 'Please try again.'))}</p>
        <div class="row-tight" style="justify-content:center">
          <a class="btn btn-outline" href="#/staff/assessments">${icon('arrowLeft', 16)}<span>Manage assessments</span></a>
          ${notFound ? '' : `<button type="button" class="btn btn-primary" data-action="retry"><span>Try again</span></button>`}
        </div>
      </div></div></div>`;
      const retry = root.querySelector('[data-action="retry"]');
      if (retry) retry.addEventListener('click', () => ctx.navigate(`/staff/creator/${idParam}`, { replace: true }));
      return undefined;
    }
    if (ctx.isStale && ctx.isStale()) return undefined; // navigated away while opening
    const assessment = data.assessment;
    if (assessment.status !== 'draft') {
      renderLockedAssessment(root, ctx, assessment);
      return undefined;
    }
    ctx.setTitle('Edit Assessment');
    mountCreator(root, ctx, draftFromApi(assessment));
    return undefined;
  }
  ctx.setTitle('Assessment Creator');
  mountCreator(root, ctx, null);
  return undefined;
}

/** Read-only view for published / closed assessments (the paper is locked once published). */
function renderLockedAssessment(root, ctx, a) {
  const lockedNote = a.status === 'published'
    ? `This assessment is <strong>published</strong> and locked, so the question paper stays exactly as students see it. To change questions, create a new assessment.`
    : `This assessment is <strong>closed</strong> and locked. You can reopen it from Manage Assessments if its closing date has not passed; the question paper itself cannot be edited.`;
  root.innerHTML = `<div class="page stack-lg">
    <div class="page-head">
      <div>
        <div class="page-eyebrow">${icon('lock', 13)} Assessment Creator · Read-only</div>
        <h1>${esc(a.title)}</h1>
        <p class="page-sub">${lockedNote}</p>
      </div>
      <div class="row-tight">
        <a class="btn btn-outline btn-sm" href="#/staff/assessments">${icon('arrowLeft', 15)}<span>Manage assessments</span></a>
        <a class="btn btn-outline btn-sm" href="#/staff/participation/${a.id}">${icon('users', 15)}<span>Participation</span></a>
        <a class="btn btn-primary btn-sm" href="#/staff/results/${a.id}">${icon('chart', 15)}<span>Results &amp; scores</span></a>
      </div>
    </div>
    ${overviewCardHtml(a)}
    <section>
      <div class="section-title"><h2>Question paper <span class="muted" style="font-weight:600">(${esc(a.question_count)})</span></h2><span class="muted small">Educator view — includes correct answers and marking guides</span></div>
      <div class="stack-sm">${(a.questions || []).map((q, i) => previewCardHtml(q, i + 1)).join('') || '<div class="card card-pad"><p class="muted">This assessment has no questions.</p></div>'}</div>
    </section>
  </div>`;
  bindCopyCodes(qs('.page', root));
}

function mountCreator(root, ctx, initial) {
  const draft = initial || freshDraft();
  const questions = draft.questions;
  let busy = false;
  let aiBusy = false;

  root.innerHTML = `<div class="page stack-lg">
    <div class="page-head">
      <div>
        <div class="page-eyebrow">Assessment Creator</div>
        <h1>${draft.id ? 'Edit assessment' : 'Create assessment'}</h1>
        <p class="page-sub">Write questions yourself or let Gemini draft them, set the schedule and marks, then save a draft or publish with a unique access code.</p>
      </div>
      <div class="row-tight">
        <a class="btn btn-outline btn-sm" href="#/staff/assessments">${icon('arrowLeft', 15)}<span>Manage assessments</span></a>
      </div>
    </div>

    <form id="creator-form" novalidate autocomplete="off">
      <div data-error-slot></div>
      <div class="stack-lg">

        <section class="form-section">
          <div class="form-section-head">
            <span class="step-num">1</span>
            <div class="grow"><h3>Assessment details</h3><p>What students see before they start: title, subject, a short description and instructions.</p></div>
          </div>
          <div class="form-grid">
            <div class="field" data-field="title">
              <label for="as-title">Title</label>
              <input id="as-title" name="title" class="input" type="text" maxlength="160" placeholder="e.g. Mid-term Test — Cell Biology" value="${esc(draft.title)}" autocomplete="off" />
              <div class="error-text"></div>
            </div>
            <div class="field" data-field="subject">
              <label for="as-subject">Subject</label>
              <input id="as-subject" name="subject" class="input" type="text" maxlength="100" placeholder="e.g. Biology" value="${esc(draft.subject)}" autocomplete="off" />
              <div class="error-text"></div>
            </div>
            <div class="field full" data-field="description">
              <label for="as-description">Description <span class="optional">(optional)</span></label>
              <textarea id="as-description" name="description" class="textarea" rows="2" maxlength="3000" placeholder="A short summary shown on the assessment details card.">${esc(draft.description)}</textarea>
              <div class="error-text"></div>
            </div>
            <div class="field full" data-field="instructions">
              <label for="as-instructions">Instructions <span class="optional">(optional)</span></label>
              <textarea id="as-instructions" name="instructions" class="textarea" rows="3" maxlength="6000" placeholder="e.g. Answer all questions. The timer starts when you click Start and does not pause.">${esc(draft.instructions)}</textarea>
              <div class="error-text"></div>
            </div>
          </div>
        </section>

        <section class="form-section">
          <div class="form-section-head">
            <span class="step-num">2</span>
            <div class="grow"><h3>Schedule &amp; settings</h3><p>Choose when students can open the assessment, how long they have and how results behave.</p></div>
          </div>
          <div class="schedule-grid" style="margin-bottom:16px">
            <div class="field" data-field="start_at">
              <label for="as-start">Opens (start date &amp; time)</label>
              <input id="as-start" name="start_at" class="input" type="datetime-local" value="${esc(draft.startLocal)}" />
              <div class="error-text"></div>
            </div>
            <div class="field" data-field="end_at">
              <label for="as-end">Closes (end date &amp; time)</label>
              <input id="as-end" name="end_at" class="input" type="datetime-local" value="${esc(draft.endLocal)}" />
              <div class="error-text"></div>
            </div>
            <div class="field" data-field="duration_minutes">
              <label for="as-duration">Time limit (minutes)</label>
              <input id="as-duration" name="duration_minutes" class="input" type="number" min="1" max="600" step="1" inputmode="numeric" value="${esc(draft.duration)}" />
              <div class="error-text"></div>
            </div>
          </div>
          <div class="stack-sm">
            <label class="switch" for="as-show-results" title="When on, students see their score and answer review after submitting">
              <input id="as-show-results" type="checkbox" ${draft.showResults ? 'checked' : ''} />
              <span class="switch-track"></span><span class="switch-text">Share results with students</span>
              <span class="hint">When off, students only see that their submission was received.</span>
            </label>
            <label class="switch" for="as-multiple" title="When on, students may submit more than one attempt while the assessment is open">
              <input id="as-multiple" type="checkbox" ${draft.allowMultiple ? 'checked' : ''} />
              <span class="switch-track"></span><span class="switch-text">Allow multiple attempts</span>
              <span class="hint">When off, each student can submit once. Records show the best submitted score.</span>
            </label>
          </div>
          <div class="hint" style="margin-top:10px">Times use your device's local time zone. A draft can be saved at any point before its closing time; publishing requires a closing time in the future.</div>
        </section>

        <section class="ai-panel" data-ai-panel>
          <div class="ai-panel-head">
            <span class="ai-orb">${icon('sparkles', 19)}</span>
            <div class="grow">
              <h3>Draft questions with Gemini</h3>
              <p>Pick question types, marks, Bloom's levels, difficulty and optional study material. Verified questions are appended to your paper where you can edit, reorder or remove them.</p>
            </div>
          </div>
          ${aiNotConfiguredNote()}
          <div data-ai-msg></div>
          ${bankConfigHtml('ai')}
          <div class="spread">
            <span class="hint">Generated questions count toward the ${MAX_QUESTIONS}-question limit.</span>
            <button type="button" class="btn btn-primary" id="ai-generate" data-action="ai-generate">${icon('sparkles', 16)}<span>Draft questions with AI</span></button>
          </div>
        </section>

        <section class="stack" data-paper-section>
          <div>
            <div class="paper-toolbar">
              <div>
                <h2 style="font-size:1.15rem">Question paper</h2>
                <p class="muted small" style="margin-top:2px">Edit any question before you save or publish. Total marks are calculated automatically.</p>
              </div>
              <div class="paper-totals" data-paper-totals></div>
            </div>
            <div class="row-tight" style="margin-bottom:14px">
              <button type="button" class="btn btn-sm btn-soft" data-add-type="mcq">${icon('plus', 15)}<span>Add MCQ</span></button>
              <button type="button" class="btn btn-sm btn-soft" data-add-type="short">${icon('plus', 15)}<span>Add short answer</span></button>
              <button type="button" class="btn btn-sm btn-soft" data-add-type="long">${icon('plus', 15)}<span>Add long answer</span></button>
              <span class="hint">Up to ${MAX_QUESTIONS} questions · 1–100 marks each</span>
            </div>
            <div class="stack-sm" data-paper-list></div>
          </div>
        </section>

        <div class="action-bar" data-creator-bar style="padding-top:4px">
          ${draft.id
    ? `<button type="button" class="btn btn-danger" data-creator-action="delete">${icon('trash', 16)}<span>Delete draft</span></button>`
    : `<button type="button" class="btn btn-ghost" data-creator-action="reset">${icon('undo', 16)}<span>Reset form</span></button>`}
          <span class="grow"></span>
          <button type="button" class="btn btn-outline" data-creator-action="preview">${icon('eye', 16)}<span>Preview paper</span></button>
          <button type="button" class="btn btn-outline" data-creator-action="save">${icon('save', 16)}<span>Save draft</span></button>
          <button type="button" class="btn btn-primary" data-creator-action="publish">${icon('send', 16)}<span>Save &amp; publish</span></button>
        </div>
      </div>
    </form>
  </div>`;

  const form = qs('#creator-form', root);
  const paperList = qs('[data-paper-list]', root);
  const totalsEl = qs('[data-paper-totals]', root);
  const aiMsgEl = qs('[data-ai-msg]', root);
  const aiBtn = qs('#ai-generate', root);

  const aiCtrl = mountBankConfig(root, 'ai');

  /* ---------------- read + validate ---------------- */
  function readDetails() {
    draft.title = qs('#as-title', root).value.trim();
    draft.subject = qs('#as-subject', root).value.trim();
    draft.description = qs('#as-description', root).value.trim();
    draft.instructions = qs('#as-instructions', root).value.trim();
    draft.duration = qs('#as-duration', root).value.trim();
    draft.startLocal = qs('#as-start', root).value;
    draft.endLocal = qs('#as-end', root).value;
    draft.showResults = qs('#as-show-results', root).checked;
    draft.allowMultiple = qs('#as-multiple', root).checked;
  }

  function validateDetails() {
    const errors = [];
    const push = (field, message) => errors.push({ field, message });
    if (draft.title.length < 3) push('title', 'Title must be at least 3 characters.');
    else if (draft.title.length > 160) push('title', 'Title must be at most 160 characters.');
    if (!draft.subject) push('subject', 'Subject is required.');
    else if (draft.subject.length > 100) push('subject', 'Subject must be at most 100 characters.');
    if (draft.description.length > 3000) push('description', 'Description must be at most 3,000 characters.');
    if (draft.instructions.length > 6000) push('instructions', 'Instructions must be at most 6,000 characters.');
    const duration = Number(draft.duration);
    if (draft.duration === '' || !Number.isInteger(duration) || duration < 1 || duration > 600) {
      push('duration_minutes', 'Duration must be a whole number of minutes from 1 to 600.');
    }
    const start = fromLocalInput(draft.startLocal);
    const end = fromLocalInput(draft.endLocal);
    if (!start) push('start_at', 'Choose a valid start date and time.');
    if (!end) push('end_at', 'Choose a valid end date and time.');
    if (start && end) {
      const s = new Date(start).getTime();
      const e = new Date(end).getTime();
      if (e <= s) push('end_at', 'The end date and time must be after the start date and time.');
      else if (e <= Date.now()) push('end_at', 'The end date and time must be in the future.');
    }
    return errors;
  }

  function validatePaper() {
    const errors = [];
    if (questions.length > MAX_QUESTIONS) {
      errors.push({ key: null, field: 'questions', message: `An assessment can have at most ${MAX_QUESTIONS} questions.` });
    }
    questions.forEach((q) => {
      const push = (field, message) => errors.push({ key: q.key, field, message });
      const type = q.question_type;
      const text = String(q.question_text || '').trim();
      if (text.length < 5) push('question_text', 'Question text must be at least 5 characters.');
      else if (text.length > 5000) push('question_text', 'Question text must be at most 5,000 characters.');
      const marks = Number(q.marks);
      if (q.marks === '' || q.marks === null || q.marks === undefined || !Number.isInteger(marks) || marks < 1 || marks > 100) {
        push('marks', 'Marks must be a whole number from 1 to 100.');
      }
      if (!BLOOM.some((b) => b.key === q.bloom_level)) push('bloom_level', 'Choose a Bloom\'s level.');
      if (!DIFFICULTY.some((d) => d.key === q.difficulty)) push('difficulty', 'Choose a difficulty level.');
      if (String(q.explanation || '').trim().length > 3000) push('explanation', 'Explanation must be at most 3,000 characters.');
      if (type === 'mcq') {
        const opts = [0, 1, 2, 3].map((i) => String((q.options || [])[i] ?? '').trim());
        if (opts.some((o) => !o)) push('options', 'All four options must be filled in.');
        else if (opts.some((o) => o.length > 600)) push('options', 'Each option must be at most 600 characters.');
        else if (new Set(opts.map((o) => o.toLowerCase())).size !== 4) push('options', 'Options must be distinct.');
        if (!Number.isInteger(q.correct_option) || q.correct_option < 0 || q.correct_option > 3) push('options', 'Choose the correct option (A–D).');
      } else {
        const ans = String(q.model_answer || '').trim();
        if (!ans) push('model_answer', type === 'short' ? 'A suggested answer is required.' : 'A model answer is required.');
        else if (ans.length > 12000) push('model_answer', 'The model answer must be at most 12,000 characters.');
        const kps = (Array.isArray(q.key_points) ? q.key_points : []).map((k) => String(k).trim()).filter(Boolean);
        if (kps.length > 15) push('key_points', 'At most 15 key points are allowed.');
        else if (kps.some((k) => k.length > 500)) push('key_points', 'Each key point must be at most 500 characters.');
      }
    });
    return errors;
  }

  function clearDetailErrors() {
    DETAIL_FIELDS.forEach((name) => {
      const input = form.querySelector(`[name="${name}"]`);
      const field = input ? input.closest('.field') : null;
      if (field) {
        field.classList.remove('has-error');
        const err = field.querySelector('.error-text');
        if (err) err.textContent = '';
      }
    });
  }

  function applyDetailErrors(errors) {
    errors.forEach((e) => markFieldError(form, e.field, e.message));
  }

  function clearPaperErrors() {
    qsa('[data-qkey]', paperList).forEach((card) => {
      card.classList.remove('has-error');
      const errEl = qs('[data-q-error]', card);
      if (errEl) errEl.textContent = '';
    });
  }

  function applyPaperErrors(errors) {
    const byKey = new Map();
    errors.forEach((e) => {
      if (!e.key) return;
      if (!byKey.has(e.key)) byKey.set(e.key, []);
      byKey.get(e.key).push(e.message);
    });
    let needsRender = false;
    questions.forEach((q) => { if (byKey.has(q.key) && q.collapsed) { q.collapsed = false; needsRender = true; } });
    if (needsRender) renderPaper();
    qsa('[data-qkey]', paperList).forEach((card) => {
      const msgs = byKey.get(card.dataset.qkey);
      card.classList.toggle('has-error', !!msgs);
      const errEl = qs('[data-q-error]', card);
      if (errEl) errEl.textContent = msgs ? msgs.join(' ') : '';
    });
  }

  function validateAll({ publish = false } = {}) {
    readDetails();
    qsa('.form-error', form).forEach((n) => n.remove());
    clearDetailErrors();
    clearPaperErrors();
    const detailErrors = validateDetails();
    const paperErrors = validatePaper();
    applyDetailErrors(detailErrors);
    applyPaperErrors(paperErrors);
    const msgs = detailErrors.map((e) => e.message);
    paperErrors.forEach((e) => {
      const idx = questions.findIndex((q) => q.key === e.key);
      msgs.push(idx >= 0 ? `Question ${idx + 1}: ${e.message}` : e.message);
    });
    if (publish && !questions.length) msgs.push('Add at least one question before publishing.');
    if (msgs.length) {
      showFormError(form, msgs[0] + (msgs.length > 1 ? ` (${msgs.length - 1} more issue${msgs.length > 2 ? 's' : ''} to fix.)` : ''));
      return false;
    }
    return true;
  }

  function buildPayload() {
    return {
      title: draft.title,
      subject: draft.subject,
      description: draft.description,
      instructions: draft.instructions,
      duration_minutes: Number(draft.duration),
      start_at: fromLocalInput(draft.startLocal),
      end_at: fromLocalInput(draft.endLocal),
      show_results: !!draft.showResults,
      allow_multiple_attempts: !!draft.allowMultiple,
      questions: questions.map((q) => {
        const base = {
          question_type: q.question_type,
          question_text: String(q.question_text || '').trim(),
          marks: Number(q.marks),
          bloom_level: q.bloom_level,
          difficulty: q.difficulty,
          explanation: String(q.explanation || '').trim(),
        };
        if (q.question_type === 'mcq') {
          return {
            ...base,
            options: [0, 1, 2, 3].map((i) => String((q.options && q.options[i]) || '').trim()),
            correct_option: Number(q.correct_option),
          };
        }
        return {
          ...base,
          model_answer: String(q.model_answer || '').trim(),
          key_points: (q.key_points || []).map((k) => String(k).trim()).filter(Boolean),
        };
      }),
    };
  }

  /* ---------------- paper rendering ---------------- */
  function totalsHtml() {
    const totalMarks = questions.reduce((acc, q) => acc + marksOf(q), 0);
    const counts = { mcq: 0, short: 0, long: 0 };
    questions.forEach((q) => { if (counts[q.question_type] !== undefined) counts[q.question_type] += 1; });
    const n = questions.length;
    return `<span class="paper-total-pill ${n ? '' : 'bad'}">${n} question${n === 1 ? '' : 's'}</span>
      <span class="paper-total-pill">${esc(fmtMark(totalMarks))} mark${totalMarks === 1 ? '' : 's'}</span>
      <span class="paper-total-pill">${counts.mcq} MCQ · ${counts.short} short · ${counts.long} long</span>`;
  }

  function refreshTotals() {
    totalsEl.innerHTML = totalsHtml();
  }

  function renderPaper() {
    if (!questions.length) {
      paperList.innerHTML = `<div class="card card-pad" style="border-style:dashed">${emptyState({
        iconName: 'clipboard', title: 'Your paper is empty',
        text: 'Add a question manually with the buttons above, or use <strong>Draft questions with AI</strong> to generate a set you can edit.',
        actionLabel: 'Add an MCQ question', action: 'add-first', actionIcon: 'plus',
      })}</div>`;
    } else {
      paperList.innerHTML = questions.map((q, i) => paperQuestionHtml(q, i, questions.length)).join('');
    }
    refreshTotals();
  }

  function updateCardSummary(card, q) {
    const sum = qs('[data-q-summary]', card);
    if (sum) sum.textContent = qSummary(q);
  }

  function clearCardError(card, field) {
    if (!card) return;
    const fieldEl = field ? qs(`[data-field="${field}"]`, card) : null;
    if (fieldEl) {
      fieldEl.classList.remove('has-error');
      const err = fieldEl.querySelector('.error-text');
      if (err) err.textContent = '';
    }
    const cardErr = qs('[data-q-error]', card);
    if (cardErr) cardErr.textContent = '';
    card.classList.remove('has-error');
  }

  function findQuestion(key) {
    return questions.find((q) => q.key === key) || null;
  }

  function findCard(key) {
    return qsa('[data-qkey]', paperList).find((c) => c.dataset.qkey === key) || null;
  }

  function focusQuestion(key) {
    const card = findCard(key);
    if (!card) return;
    card.scrollIntoView({ block: 'center', behavior: 'smooth' });
    const ta = qs('[data-qfield="question_text"]', card);
    if (ta) ta.focus({ preventScroll: true });
  }

  function addQuestion(type) {
    if (questions.length >= MAX_QUESTIONS) { toast(`An assessment can have at most ${MAX_QUESTIONS} questions.`, 'info'); return; }
    const q = newQuestion(type);
    questions.push(q);
    renderPaper();
    focusQuestion(q.key);
  }

  qsa('[data-add-type]', root).forEach((btn) => {
    btn.addEventListener('click', () => addQuestion(btn.dataset.addType));
  });
  delegateAction(paperList, 'add-first', () => addQuestion('mcq'));

  paperList.addEventListener('input', (e) => {
    const card = e.target.closest('[data-qkey]');
    if (!card) return;
    const q = findQuestion(card.dataset.qkey);
    if (!q) return;
    if (e.target.dataset.opt !== undefined) {
      const i = Number(e.target.dataset.opt);
      if (i >= 0 && i < 4) q.options[i] = e.target.value;
      return;
    }
    const field = e.target.dataset.qfield;
    if (!field || field === 'question_type') return;
    if (field === 'key_points') {
      q.key_points = e.target.value.split('\n').map((s) => s.trim()).filter(Boolean);
    } else if (field === 'marks') {
      q.marks = e.target.value;
      refreshTotals();
    } else {
      q[field] = e.target.value;
    }
    if (field === 'question_text') updateCardSummary(card, q);
    clearCardError(card, field);
  });

  paperList.addEventListener('change', (e) => {
    const card = e.target.closest('[data-qkey]');
    if (!card) return;
    const q = findQuestion(card.dataset.qkey);
    if (!q) return;
    if (e.target.dataset.correctOpt !== undefined) {
      q.correct_option = Number(e.target.dataset.correctOpt);
      qsa('[data-opt-row]', card).forEach((row) => {
        row.classList.toggle('correct', Number(row.dataset.optRow) === q.correct_option);
      });
      clearCardError(card, 'options');
      return;
    }
    const field = e.target.dataset.qfield;
    if (field === 'question_type') {
      const next = e.target.value;
      if (next !== q.question_type && TYPE_LABELS[next]) {
        q.question_type = next;
        q.collapsed = false;
        renderPaper();
        const newCard = findCard(q.key);
        if (newCard) newCard.scrollIntoView({ block: 'center', behavior: 'smooth' });
      }
    } else if (field === 'marks') {
      q.marks = e.target.value;
      refreshTotals();
    } else if (field === 'bloom_level' || field === 'difficulty') {
      q[field] = e.target.value;
    }
  });

  paperList.addEventListener('click', async (e) => {
    const btn = e.target.closest('[data-qact]');
    if (!btn) return;
    const card = btn.closest('[data-qkey]');
    if (!card) return;
    const key = card.dataset.qkey;
    const idx = questions.findIndex((q) => q.key === key);
    if (idx < 0) return;
    const q = questions[idx];
    const act = btn.dataset.qact;
    if (act === 'up' && idx > 0) {
      [questions[idx - 1], questions[idx]] = [questions[idx], questions[idx - 1]];
      renderPaper();
    } else if (act === 'down' && idx < questions.length - 1) {
      [questions[idx + 1], questions[idx]] = [questions[idx], questions[idx + 1]];
      renderPaper();
    } else if (act === 'collapse') {
      q.collapsed = !q.collapsed;
      renderPaper();
    } else if (act === 'duplicate') {
      if (questions.length >= MAX_QUESTIONS) { toast(`An assessment can have at most ${MAX_QUESTIONS} questions.`, 'info'); return; }
      const copy = {
        ...q, key: uid('q'), options: [0, 1, 2, 3].map((i) => (q.options && q.options[i]) || ''),
        key_points: (q.key_points || []).slice(), collapsed: false,
      };
      questions.splice(idx + 1, 0, copy);
      renderPaper();
      focusQuestion(copy.key);
    } else if (act === 'delete') {
      if (String(q.question_text || '').trim()) {
        const ok = await confirmDialog({
          title: 'Delete this question?',
          message: `Question ${idx + 1} will be removed from this paper.`,
          confirmLabel: 'Delete question', danger: true, iconName: 'trash',
        });
        if (!ok) return;
      }
      const at = questions.findIndex((item) => item.key === key);
      if (at < 0) return;
      questions.splice(at, 1);
      renderPaper();
    }
  });

  /* ---------------- details form behaviour ---------------- */
  form.addEventListener('submit', (e) => { e.preventDefault(); });
  form.addEventListener('input', (e) => {
    if (e.target.closest('[data-qkey]') || e.target.closest('[data-bank="ai"]')) return;
    const fieldEl = e.target.closest('.field');
    if (fieldEl && fieldEl.classList.contains('has-error')) {
      fieldEl.classList.remove('has-error');
      const err = fieldEl.querySelector('.error-text');
      if (err) err.textContent = '';
    }
  });

  /* ---------------- AI drafting ---------------- */
  function aiMessage(text, kind = 'error') {
    if (!text) { aiMsgEl.innerHTML = ''; return; }
    if (kind === 'error') {
      aiMsgEl.innerHTML = `<div class="form-error" role="alert">${icon('alert', 17)}<div>${esc(text)}</div></div>`;
    } else {
      aiMsgEl.innerHTML = `<div class="form-note">${icon('info', 16)}<div>${esc(text)}</div></div>`;
    }
  }

  aiBtn.addEventListener('click', async () => {
    if (aiBusy) return;
    aiMessage('');
    const errors = aiCtrl.validate();
    if (errors.length) {
      aiMessage(errors[0] + (errors.length > 1 ? ` (${errors.length - 1} more issue${errors.length > 2 ? 's' : ''} to fix.)` : ''));
      return;
    }
    const payload = aiCtrl.getPayload();
    const meta = aiCtrl.getMeta();
    if (questions.length + meta.totalQuestions > MAX_QUESTIONS) {
      aiMessage(`Your paper already has ${questions.length} question${questions.length === 1 ? '' : 's'}. Generating ${meta.totalQuestions} more would exceed the ${MAX_QUESTIONS}-question limit. Reduce the AI counts or remove questions first.`);
      return;
    }
    aiBusy = true;
    setLoading(aiBtn, true, 'Drafting questions…');
    aiMessage('Gemini is drafting and verifying your questions. This can take 10–40 seconds depending on the count.', 'info');
    try {
      const data = await api('/staff/assessments/ai-questions', { method: 'POST', body: payload });
      const generated = (data.questions || []).map(questionFromGenerated);
      if (!generated.length) {
        aiMessage('Gemini returned no questions. Try again or adjust the configuration.');
        return;
      }
      questions.push(...generated);
      // A blank assessment subject is filled from the AI panel so the two sections stay consistent.
      const subjInput = qs('#as-subject', root);
      if (!subjInput.value.trim() && meta.subject && !draft.id) {
        subjInput.value = meta.subject;
        const subjField = subjInput.closest('.field');
        if (subjField) subjField.classList.remove('has-error');
      }
      renderPaper();
      aiMessage(`Added ${generated.length} verified question${generated.length === 1 ? '' : 's'} to your paper. Review and edit them before saving.`, 'info');
      toast(`Added ${generated.length} question${generated.length === 1 ? '' : 's'} to your paper.`, 'success');
      const first = findCard(generated[0].key);
      if (first) first.scrollIntoView({ block: 'center', behavior: 'smooth' });
    } catch (err) {
      aiMessage(err && err.message ? err.message : 'The questions could not be generated. Please try again.');
      toastError(err);
    } finally {
      aiBusy = false;
      setLoading(aiBtn, false);
    }
  });

  /* ---------------- preview ---------------- */
  function openPreview() {
    readDetails();
    const totalMarks = questions.reduce((acc, q) => acc + marksOf(q), 0);
    const cards = questions.map((q, i) => previewCardHtml({
      question_text: q.question_text, question_type: q.question_type, options: q.options,
      correct_option: q.correct_option, model_answer: q.model_answer, key_points: q.key_points,
      explanation: q.explanation, marks: q.marks, bloom_level: q.bloom_level, difficulty: q.difficulty,
    }, i + 1)).join('');
    const body = `<div class="stack">
      <div class="card card-pad" style="background:rgba(8,10,19,.4)">
        <div class="page-eyebrow">Paper preview · educator view</div>
        <h2 style="font-size:1.25rem;letter-spacing:-.02em;margin-top:2px">${esc(draft.title || 'Untitled assessment')}</h2>
        <div class="row-tight" style="margin-top:10px">
          <span class="badge badge-violet">${esc(draft.subject || 'General')}</span>
          <span class="badge badge-slate">${questions.length} question${questions.length === 1 ? '' : 's'}</span>
          <span class="badge badge-slate">${esc(fmtMark(totalMarks))} marks</span>
          <span class="badge badge-cyan">${esc(draft.duration || '—')} min</span>
          <span class="badge ${draft.showResults ? 'badge-green' : 'badge-amber'}">${draft.showResults ? 'Results shared' : 'Results hidden'}</span>
        </div>
        ${draft.description ? `<p class="muted" style="margin-top:10px;line-height:1.6">${esc(draft.description)}</p>` : ''}
        ${draft.instructions ? `<div class="form-note" style="margin-top:10px">${icon('info', 16)}<div><strong>Instructions</strong><div class="pre" style="margin-top:4px">${esc(draft.instructions)}</div></div></div>` : ''}
        <div class="hint" style="margin-top:10px">Opens ${esc(fmtDateTime(fromLocalInput(draft.startLocal)))} · Closes ${esc(fmtDateTime(fromLocalInput(draft.endLocal)))}</div>
      </div>
      ${cards || '<div class="card card-pad"><p class="muted">No questions yet. Add questions or draft them with AI to preview the paper.</p></div>'}
      ${cards ? '<div class="hint">This preview includes correct answers, model answers, key points and explanations so you can check the paper before publishing.</div>' : ''}
    </div>`;
    openModal({
      title: 'Paper preview', size: 'modal-xl', body,
      actions: [{ label: 'Close preview', variant: 'btn-primary' }],
    });
  }

  /* ---------------- save / publish / delete / reset ---------------- */
  function applyServerError(err) {
    const message = err && err.message ? err.message : 'The assessment could not be saved.';
    showFormError(form, message);
    const field = err && err.details && err.details.field;
    if (field && DETAIL_FIELDS.includes(field)) markFieldError(form, field, message);
  }

  async function persist() {
    const payload = buildPayload();
    try {
      const data = draft.id
        ? await api(`/staff/assessments/${draft.id}`, { method: 'PUT', body: payload })
        : await api('/staff/assessments', { method: 'POST', body: payload });
      const a = data.assessment;
      draft.id = a.id;
      draft.status = a.status;
      draft.access_code = a.access_code || null;
      draft.updated_at = a.updated_at;
      return a;
    } catch (err) {
      if (err && err.status && err.status >= 400 && err.status < 500) {
        applyServerError(err);
        return null;
      }
      toastError(err);
      return null;
    }
  }

  async function withBusy(activeBtn, label, fn) {
    if (busy) return;
    busy = true;
    const btns = qsa('[data-creator-action]', root);
    btns.forEach((b) => { if (b !== activeBtn) b.disabled = true; });
    setLoading(activeBtn, true, label);
    try {
      await fn();
    } finally {
      busy = false;
      setLoading(activeBtn, false);
      btns.forEach((b) => { b.disabled = false; });
    }
  }

  async function saveDraftFlow(btn) {
    if (busy) return;
    if (!validateAll({ publish: false })) return;
    await withBusy(btn, 'Saving…', async () => {
      const wasNew = !draft.id;
      const saved = await persist();
      if (!saved) return;
      toast('Draft saved.', 'success');
      if (wasNew) ctx.navigate(`/staff/creator/${saved.id}`, { replace: true });
    });
  }

  async function publishFlow(btn) {
    if (busy) return;
    if (!validateAll({ publish: true })) return;
    await withBusy(btn, 'Publishing…', async () => {
      const wasNew = !draft.id;
      const saved = await persist();
      if (!saved) return;
      if (wasNew) history.replaceState(null, '', `#/staff/creator/${saved.id}`);
      try {
        const res = await api(`/staff/assessments/${saved.id}/publish`, { method: 'POST' });
        draft.status = 'published';
        draft.access_code = res.assessment.access_code;
        toast('Assessment published.', 'success');
        showPublishSuccess(res.assessment, {
          doneLabel: 'Go to Manage Assessments',
          onDone: () => ctx.navigate('/staff/assessments'),
          dismissible: false,
        });
      } catch (err) {
        if (err && err.status && err.status >= 400 && err.status < 500) {
          applyServerError(err);
        }
        toastError(err);
        if (wasNew) ctx.navigate(`/staff/creator/${saved.id}`, { replace: true });
      }
    });
  }

  async function deleteFlow() {
    if (!draft.id || busy) return;
    const ok = await confirmDialog({
      title: 'Delete this draft?',
      message: `“${dialogText(draft.title || 'Untitled assessment')}” will be permanently deleted. Only draft assessments can be deleted.`,
      confirmLabel: 'Delete draft', danger: true, iconName: 'trash',
    });
    if (!ok) return;
    busy = true;
    try {
      await api(`/staff/assessments/${draft.id}`, { method: 'DELETE' });
      toast('Draft deleted.', 'success');
      ctx.navigate('/staff/assessments');
    } catch (err) {
      toastError(err);
    } finally {
      busy = false;
    }
  }

  async function resetFlow() {
    if (busy) return;
    const ok = await confirmDialog({
      title: 'Reset this form?',
      message: 'Everything you have entered — details, schedule and questions — will be cleared.',
      confirmLabel: 'Reset form', danger: true, iconName: 'undo',
    });
    if (!ok) return;
    ctx.navigate('/staff/creator', { replace: true });
  }

  qsa('[data-creator-action]', root).forEach((btn) => {
    btn.addEventListener('click', () => {
      const act = btn.dataset.creatorAction;
      if (act === 'save') saveDraftFlow(btn);
      else if (act === 'publish') publishFlow(btn);
      else if (act === 'preview') openPreview();
      else if (act === 'delete') deleteFlow();
      else if (act === 'reset') resetFlow();
    });
  });

  renderPaper();
}

/* ================================================================== */
/* Manage Assessments                                                  */
/* ================================================================== */
const STATUS_TABS = [
  { key: 'all', label: 'All', iconName: 'list' },
  { key: 'draft', label: 'Draft', iconName: 'edit' },
  { key: 'published', label: 'Published', iconName: 'send' },
  { key: 'closed', label: 'Closed', iconName: 'lock' },
];

function loadErrorHtml(title, message) {
  return `<div class="card card-pad"><div class="empty">
    <div class="empty-icon">${icon('alert', 26)}</div>
    <h3>${esc(title)}</h3>
    <p>${esc(message || 'Please try again.')}</p>
    <button type="button" class="btn btn-primary" data-action="retry">${icon('refresh', 15)}<span>Try again</span></button>
  </div></div>`;
}

function emptyPanelHtml(iconName, title, text, actionHtml = '') {
  return `<div class="card card-pad"><div class="empty">
    <div class="empty-icon">${icon(iconName, 26)}</div>
    <h3>${esc(title)}</h3>
    <p>${text}</p>
    ${actionHtml}
  </div></div>`;
}

function avgBadge(value) {
  if (value === null || value === undefined) return '<span class="badge badge-slate">—</span>';
  const n = Number(value);
  const cls = n >= 75 ? 'badge-green' : n >= 50 ? 'badge-amber' : 'badge-red';
  return `<span class="badge ${cls}">${esc(pct(n, 1))}</span>`;
}

export async function manageAssessmentsPage(root, ctx) {
  ctx.setTitle('Manage Assessments');
  let tab = ['draft', 'published', 'closed'].includes(ctx.query.status) ? ctx.query.status : 'all';
  let loadToken = 0;
  let allItems = null;
  let items = [];
  let loaded = false;

  root.innerHTML = `<div class="page stack-lg">
    <div class="page-head">
      <div>
        <div class="page-eyebrow">Assessments</div>
        <h1>Manage Assessments</h1>
        <p class="page-sub">Publish drafts, share access codes, close or reopen assessments, and jump straight to participation and results.</p>
      </div>
      <div class="row-tight">
        <button type="button" class="btn btn-outline btn-sm" data-manage-refresh>${icon('refresh', 15)}<span>Refresh</span></button>
        <a class="btn btn-primary btn-sm" href="#/staff/creator">${icon('sparkles', 15)}<span>Create assessment</span></a>
      </div>
    </div>
    <div class="filter-bar" style="margin-bottom:0">
      <div class="tabs" role="tablist" aria-label="Filter assessments by status" data-manage-tabs>
        ${STATUS_TABS.map((t) => `<button type="button" class="tab" role="tab" data-tab-status="${t.key}" aria-selected="false">${icon(t.iconName, 15)}<span>${t.label}</span><span class="count" data-tab-count="${t.key}">–</span></button>`).join('')}
      </div>
      <span class="hint" data-manage-summary></span>
    </div>
    <div data-manage-content>${loadingHtml('Loading your assessments…')}</div>
  </div>`;

  const page = qs('.page', root);
  const content = qs('[data-manage-content]', root);
  const tabsEl = qs('[data-manage-tabs]', root);
  const summaryEl = qs('[data-manage-summary]', root);
  const refreshBtn = qs('[data-manage-refresh]', root);

  function paintTabs() {
    qsa('[data-tab-status]', tabsEl).forEach((t) => {
      const on = t.dataset.tabStatus === tab;
      t.classList.toggle('active', on);
      t.setAttribute('aria-selected', on ? 'true' : 'false');
    });
    qsa('[data-tab-count]', tabsEl).forEach((el) => {
      if (!allItems) { el.textContent = '–'; return; }
      const key = el.dataset.tabCount;
      el.textContent = String(key === 'all' ? allItems.length : allItems.filter((a) => a.status === key).length);
    });
  }

  function cardHtml(a) {
    const st = a.stats || {};
    const code = a.access_code || '';
    const now = Date.now();
    const startMs = new Date(a.start_at).getTime();
    const endMs = new Date(a.end_at).getTime();
    let windowBadge = '';
    if (a.status === 'published') {
      if (now < startMs) windowBadge = '<span class="badge badge-cyan">Opens later</span>';
      else if (now >= endMs) windowBadge = '<span class="badge badge-red">Closing time passed</span>';
      else windowBadge = '<span class="badge badge-green">Open now</span>';
    }
    const foot = [];
    if (a.status === 'draft') {
      foot.push(`<a class="btn btn-primary btn-sm" href="#/staff/creator/${a.id}">${icon('edit', 15)}<span>Edit draft</span></a>`);
      foot.push(`<button type="button" class="btn btn-success btn-sm" data-act="publish" data-id="${a.id}">${icon('send', 15)}<span>Publish</span></button>`);
      foot.push(`<a class="btn btn-outline btn-sm" href="#/staff/participation/${a.id}">${icon('users', 15)}<span>Participation</span></a>`);
      foot.push(`<button type="button" class="btn btn-danger btn-sm" data-act="delete" data-id="${a.id}">${icon('trash', 15)}<span>Delete</span></button>`);
    } else {
      foot.push(`<a class="btn btn-primary btn-sm" href="#/staff/results/${a.id}">${icon('chart', 15)}<span>Results</span></a>`);
      foot.push(`<a class="btn btn-outline btn-sm" href="#/staff/participation/${a.id}">${icon('users', 15)}<span>Participation</span></a>`);
      if (a.status === 'published') {
        foot.push(`<button type="button" class="btn btn-outline btn-sm" data-act="close" data-id="${a.id}">${icon('lock', 15)}<span>Close</span></button>`);
      } else {
        foot.push(`<button type="button" class="btn btn-outline btn-sm" data-act="reopen" data-id="${a.id}">${icon('refresh', 15)}<span>Reopen</span></button>`);
      }
    }
    const avg = st.average_percentage;
    return `<article class="assessment-card" data-assessment="${a.id}">
      <div class="ac-top">
        <div class="grow" style="min-width:0">
          <h3><a href="#${a.status === 'draft' ? `/staff/creator/${a.id}` : `/staff/results/${a.id}`}" style="color:inherit;text-decoration:none">${esc(a.title)}</a></h3>
          <div class="muted small" style="margin-top:3px">${esc(a.subject || 'General')} · created ${esc(timeAgo(a.created_at))}</div>
        </div>
        <div class="row-tight" style="gap:5px;justify-content:flex-end">${statusBadge(a.status)}${windowBadge}</div>
      </div>
      <div class="ac-meta">
        <span class="badge badge-slate">${esc(a.question_count)} question${Number(a.question_count) === 1 ? '' : 's'}</span>
        <span class="badge badge-slate">${esc(fmtMark(a.total_marks))} marks</span>
        <span class="badge badge-cyan">${esc(a.duration_minutes)} min</span>
        ${a.show_results ? '<span class="badge badge-green">Results shared</span>' : '<span class="badge badge-amber">Results hidden</span>'}
        ${a.allow_multiple_attempts ? '<span class="badge badge-violet">Multiple attempts</span>' : ''}
      </div>
      ${code
    ? `<div class="spread" style="gap:8px"><span class="access-code sm" data-access-code>${esc(code)}</span><button type="button" class="btn btn-ghost btn-sm" data-act="copy" data-code="${esc(code)}">${icon('copy', 14)}<span>Copy code</span></button></div>`
    : `<div class="hint">${icon('key', 13)} The access code is generated automatically when you publish.</div>`}
      <div class="schedule-grid">
        <div class="schedule-item"><span>${icon('calendar', 13)} Opens</span><strong>${esc(fmtDateTime(a.start_at))}</strong></div>
        <div class="schedule-item"><span>${icon('calendar', 13)} Closes</span><strong>${esc(fmtDateTime(a.end_at))}</strong></div>
      </div>
      <div class="ac-stats">
        <div class="ac-stat"><strong>${esc(fmtNum(st.participants ?? 0))}</strong><span>Participants</span></div>
        <div class="ac-stat"><strong>${esc(fmtNum(st.attended ?? 0))}</strong><span>Attended</span></div>
        <div class="ac-stat"><strong>${st.participants ? esc(pct(st.completion_rate ?? 0, 0)) : '—'}</strong><span>Completion</span></div>
        <div class="ac-stat"><strong>${avg === null || avg === undefined ? '—' : esc(pct(avg, 1))}</strong><span>Average</span></div>
      </div>
      <div class="ac-foot">${foot.join('')}</div>
    </article>`;
  }

  function paint() {
    if (!allItems) return;
    summaryEl.textContent = allItems.length
      ? `Showing ${items.length} of ${allItems.length} assessment${allItems.length === 1 ? '' : 's'}`
      : '';
    if (!items.length) {
      if (tab === 'all') {
        content.innerHTML = emptyPanelHtml('clipboard', 'No assessments yet',
          'Create your first assessment: build a question paper with Gemini drafts or write questions yourself, then publish it with a unique access code.',
          `<a class="btn btn-primary" href="#/staff/creator">${icon('sparkles', 16)}<span>Open Assessment Creator</span></a>`);
      } else if (tab === 'draft') {
        content.innerHTML = emptyPanelHtml('edit', 'No draft assessments',
          'Drafts you start appear here until you publish them.',
          `<a class="btn btn-primary" href="#/staff/creator">${icon('sparkles', 16)}<span>Create assessment</span></a>`);
      } else if (tab === 'published') {
        content.innerHTML = emptyPanelHtml('send', 'No published assessments',
          'Publish a draft to generate its access code and start collecting responses.');
      } else {
        content.innerHTML = emptyPanelHtml('lock', 'No closed assessments',
          'Assessments you close stay here so you can review their results or reopen them.');
      }
      return;
    }
    content.innerHTML = `<div class="grid grid-auto">${items.map(cardHtml).join('')}</div>`;
  }

  async function load() {
    const token = ++loadToken;
    if (!loaded) content.innerHTML = loadingHtml('Loading your assessments…');
    try {
      const [allRes, filteredRes] = await Promise.all([
        api('/staff/assessments'),
        tab === 'all' ? Promise.resolve(null) : api(`/staff/assessments?status=${tab}`),
      ]);
      if (token !== loadToken) return;
      allItems = allRes.items || [];
      items = tab === 'all' ? allItems : ((filteredRes && filteredRes.items) || []);
      loaded = true;
      paintTabs();
      paint();
    } catch (err) {
      if (token !== loadToken) return;
      content.innerHTML = loadErrorHtml('Could not load your assessments', err && err.message);
      summaryEl.textContent = '';
      const retry = content.querySelector('[data-action="retry"]');
      if (retry) retry.addEventListener('click', () => { load(); });
    }
  }

  tabsEl.addEventListener('click', (e) => {
    const btn = e.target.closest('[data-tab-status]');
    if (!btn) return;
    const next = btn.dataset.tabStatus;
    if (next === tab) return;
    tab = next;
    history.replaceState(null, '', `#/staff/assessments${tab === 'all' ? '' : `?status=${tab}`}`);
    paintTabs();
    load();
  });

  refreshBtn.addEventListener('click', async () => {
    setLoading(refreshBtn, true, 'Refreshing…');
    await load();
    setLoading(refreshBtn, false);
  });

  content.addEventListener('click', async (e) => {
    const btn = e.target.closest('[data-act]');
    if (!btn) return;
    const act = btn.dataset.act;
    if (act === 'copy') { copyCode(btn.dataset.code || ''); return; }
    const id = Number(btn.dataset.id);
    const item = (allItems || []).find((a) => a.id === id);
    if (!item) return;

    if (act === 'publish') {
      const ok = await confirmDialog({
        title: 'Publish this assessment?',
        message: `<strong>${esc(item.title)}</strong> will become available to students with its access code. The question paper locks once published, so check it is final.<br><br><span class="muted small">${esc(item.question_count)} question${Number(item.question_count) === 1 ? '' : 's'} · ${esc(fmtMark(item.total_marks))} marks · closes ${esc(fmtDateTime(item.end_at))}</span>`,
        confirmLabel: 'Publish now', iconName: 'send',
      });
      if (!ok) return;
      setLoading(btn, true, 'Publishing…');
      try {
        const data = await api(`/staff/assessments/${item.id}/publish`, { method: 'POST' });
        toast('Assessment published.', 'success');
        showPublishSuccess(data.assessment, { doneLabel: 'Done' });
        await load();
      } catch (err) {
        setLoading(btn, false);
        toastError(err);
      }
    } else if (act === 'close') {
      const ok = await confirmDialog({
        title: 'Close this assessment?',
        message: `<strong>${esc(item.title)}</strong> will stop accepting new attempts. Students who are mid-attempt can still submit until their timer ends. You can reopen it later if its closing date has not passed.`,
        confirmLabel: 'Close assessment', danger: true, iconName: 'lock',
      });
      if (!ok) return;
      try {
        await api(`/staff/assessments/${item.id}/close`, { method: 'POST' });
        toast('Assessment closed.', 'success');
        await load();
      } catch (err) { toastError(err); }
    } else if (act === 'reopen') {
      const ok = await confirmDialog({
        title: 'Reopen this assessment?',
        message: `<strong>${esc(item.title)}</strong> will accept students again with its existing access code, provided its closing date has not passed.`,
        confirmLabel: 'Reopen assessment', iconName: 'refresh',
      });
      if (!ok) return;
      try {
        await api(`/staff/assessments/${item.id}/reopen`, { method: 'POST' });
        toast('Assessment reopened.', 'success');
        await load();
      } catch (err) { toastError(err); }
    } else if (act === 'delete') {
      const ok = await confirmDialog({
        title: 'Delete this draft?',
        message: `“${esc(item.title)}” will be permanently deleted. Only draft assessments can be deleted.`,
        confirmLabel: 'Delete draft', danger: true, iconName: 'trash',
      });
      if (!ok) return;
      try {
        await api(`/staff/assessments/${item.id}`, { method: 'DELETE' });
        toast('Draft deleted.', 'success');
        await load();
      } catch (err) { toastError(err); }
    }
  });

  paintTabs();
  await load();
  return undefined;
}

/* ================================================================== */
/* Student Participation                                               */
/* ================================================================== */
export async function participationPage(root, ctx) {
  ctx.setTitle('Student Participation');
  const id = ctx.params && ctx.params.id ? Number(ctx.params.id) : null;

  if (!id) {
    root.innerHTML = `<div class="page">${loadingHtml('Choosing an assessment…')}</div>`;
    let list;
    try {
      list = await api('/staff/assessments');
    } catch (err) {
      if (ctx.isStale && ctx.isStale()) return undefined;
      root.innerHTML = `<div class="page">${loadErrorHtml('Could not load assessments', err && err.message)}</div>`;
      const retry = root.querySelector('[data-action="retry"]');
      if (retry) retry.addEventListener('click', () => ctx.navigate('/staff/participation', { replace: true }));
      return undefined;
    }
    if (ctx.isStale && ctx.isStale()) return undefined; // navigated away while loading
    const items = list.items || [];
    const preferred = items.find((a) => a.status === 'published') || items[0];
    if (preferred) {
      ctx.navigate(`/staff/participation/${preferred.id}`, { replace: true });
      return undefined;
    }
    root.innerHTML = `<div class="page stack-lg">
      <div class="page-head">
        <div>
          <div class="page-eyebrow">Assessments</div>
          <h1>Student Participation</h1>
          <p class="page-sub">See who has started or submitted an assessment, their attendance status and their score.</p>
        </div>
        <div class="row-tight">
          <a class="btn btn-primary btn-sm" href="#/staff/creator">${icon('sparkles', 15)}<span>Create assessment</span></a>
        </div>
      </div>
      ${privacyNote()}
      ${emptyPanelHtml('users', 'No assessments yet',
    'Create and publish an assessment first. Once students start it with the access code, their participation and scores appear here.',
    `<a class="btn btn-primary" href="#/staff/creator">${icon('sparkles', 16)}<span>Open Assessment Creator</span></a>`)}
    </div>`;
    return undefined;
  }

  root.innerHTML = `<div class="page">${loadingHtml('Loading participation…')}</div>`;
  let data;
  let list;
  try {
    [data, list] = await Promise.all([
      api(`/staff/assessments/${id}/results`),
      api('/staff/assessments'),
    ]);
  } catch (err) {
    if (ctx.isStale && ctx.isStale()) return undefined; // navigated away while loading
    const notFound = err && err.status === 404;
    root.innerHTML = `<div class="page page-narrow"><div class="card card-pad"><div class="empty">
      <div class="empty-icon">${icon(notFound ? 'search' : 'alert', 26)}</div>
      <h3>${notFound ? 'Assessment not found' : 'Could not load participation'}</h3>
      <p>${esc(notFound ? 'This assessment does not exist or was deleted.' : ((err && err.message) || 'Please try again.'))}</p>
      <div class="row-tight" style="justify-content:center">
        <a class="btn btn-outline" href="#/staff/participation">${icon('arrowLeft', 16)}<span>Choose another assessment</span></a>
        ${notFound ? '' : '<button type="button" class="btn btn-primary" data-action="retry"><span>Try again</span></button>'}
      </div>
    </div></div></div>`;
    const retry = root.querySelector('[data-action="retry"]');
    if (retry) retry.addEventListener('click', () => ctx.navigate(`/staff/participation/${id}`, { replace: true }));
    return undefined;
  }
  if (ctx.isStale && ctx.isStale()) return undefined; // navigated away while loading

  const a = data.assessment;
  const stats = data.stats || {};
  const rows = data.participants || [];
  const allItems = list.items || [];
  const nAttended = rows.filter((r) => r.status === 'Attended').length;
  const nInProgress = rows.length - nAttended;
  let search = '';
  let statusFilter = 'all';
  const refreshPath = `/staff/participation/${id}`;

  root.innerHTML = `<div class="page stack-lg">
    <div class="page-head">
      <div>
        <div class="page-eyebrow">Assessments · Student Participation</div>
        <h1>Student Participation</h1>
        <p class="page-sub">See who has started or submitted this assessment, their status and their score. Individual submitted answers are never shown to staff.</p>
      </div>
      <div class="row-tight">
        <a class="btn btn-outline btn-sm" href="#/staff/assessments">${icon('arrowLeft', 15)}<span>Manage assessments</span></a>
        <button type="button" class="btn btn-outline btn-sm" data-page-refresh>${icon('refresh', 15)}<span>Refresh</span></button>
      </div>
    </div>

    <div class="filter-bar" style="margin-bottom:0">
      <div class="field" style="flex:1 1 280px;max-width:480px;margin:0">
        <label for="part-switch" style="text-align:left">Assessment</label>
        <select id="part-switch" class="select" data-assessment-switch>
          ${allItems.map((item) => `<option value="${item.id}" ${item.id === id ? 'selected' : ''}>${esc(item.title)} — ${esc(item.status)}</option>`).join('')}
        </select>
      </div>
      <div class="row-tight" style="margin-top:18px">
        <a class="btn btn-primary btn-sm" href="#/staff/results/${id}">${icon('chart', 15)}<span>Results &amp; scores</span></a>
        ${a.status === 'draft' ? `<a class="btn btn-outline btn-sm" href="#/staff/creator/${id}">${icon('edit', 15)}<span>Edit draft</span></a>` : ''}
      </div>
    </div>

    ${a.status === 'draft' ? `<div class="form-note warn">${icon('info', 16)}<div><strong>This assessment is still a draft.</strong> Students cannot see or start it until you publish it. <a href="#/staff/creator/${id}">Continue editing</a>.</div></div>` : ''}

    ${overviewCardHtml(a)}

    <section class="grid grid-4">
      ${statCard({ iconName: 'users', tone: '', value: esc(fmtNum(stats.participants ?? rows.length)), label: 'Participants', foot: `${icon('timer', 13)} ${esc(stats.in_progress ?? nInProgress)} in progress` })}
      ${statCard({ iconName: 'checkCircle', tone: 'green', value: esc(fmtNum(stats.attended ?? nAttended)), label: 'Attended', foot: `${icon('target', 13)} ${esc(pct(stats.completion_rate ?? 0, 1))} completion rate` })}
      ${statCard({ iconName: 'target', tone: 'cyan', value: stats.average_percentage === null || stats.average_percentage === undefined ? '—' : esc(pct(stats.average_percentage, 1)), label: 'Average score', foot: 'Best submitted score per student' })}
      ${statCard({ iconName: 'award', tone: 'amber', value: stats.highest_percentage === null || stats.highest_percentage === undefined ? '—' : esc(pct(stats.highest_percentage, 1)), label: 'Highest score', foot: stats.lowest_percentage === null || stats.lowest_percentage === undefined ? 'No submitted attempts yet' : `Lowest ${esc(pct(stats.lowest_percentage, 1))}` })}
    </section>

    ${privacyNote('The table below contains only names, student IDs, status, attempts and scores.')}

    <section class="card card-pad">
      <div class="spread" style="margin-bottom:12px">
        <div>
          <h2 style="font-size:1.05rem">Participants</h2>
          <p class="muted small" style="margin-top:2px" data-part-summary></p>
        </div>
      </div>
      <div class="filter-bar" style="margin-bottom:14px">
        <div class="tabs" role="tablist" aria-label="Filter participants by status" data-part-tabs>
          <button type="button" class="tab active" role="tab" aria-selected="true" data-pstatus="all">${icon('list', 15)}<span>All</span><span class="count">${rows.length}</span></button>
          <button type="button" class="tab" role="tab" aria-selected="false" data-pstatus="Attended">${icon('checkCircle', 15)}<span>Attended</span><span class="count">${nAttended}</span></button>
          <button type="button" class="tab" role="tab" aria-selected="false" data-pstatus="In Progress">${icon('timer', 15)}<span>In Progress</span><span class="count">${nInProgress}</span></button>
        </div>
        <div class="search-box">${icon('search', 16)}<input class="input" type="search" data-part-search placeholder="Search by name or student ID…" aria-label="Search participants" /></div>
      </div>
      <div data-part-table></div>
    </section>
  </div>`;

  const page = qs('.page', root);
  const tableEl = qs('[data-part-table]', root);
  const summaryEl = qs('[data-part-summary]', root);
  const searchInput = qs('[data-part-search]', root);
  const tabsEl = qs('[data-part-tabs]', root);
  const switcher = qs('[data-assessment-switch]', root);

  function rowHtml(r) {
    const attended = r.status === 'Attended';
    const scoreHtml = attended && r.score !== null && r.score !== undefined
      ? `${esc(fmtMark(r.score))} <span class="muted">/ ${esc(fmtMark(r.total_marks))}</span>`
      : '<span class="muted">—</span>';
    return `<tr data-student-ref="${esc(r.student_ref)}">
      <td><div class="person"><span class="avatar">${esc(initials(r.student_name))}</span><span><strong style="display:block">${esc(r.student_name)}</strong><span class="muted tiny mono">${esc(r.student_ref)}</span></span></div></td>
      <td>${statusBadge(r.status)}</td>
      <td class="num">${scoreHtml}</td>
      <td class="num">${avgBadge(r.percentage)}</td>
      <td class="num">${esc(r.attempts ?? 0)}</td>
      <td class="nowrap">${r.submitted_at ? esc(fmtDateTime(r.submitted_at)) : '<span class="muted">—</span>'}</td>
    </tr>`;
  }

  function filteredRows() {
    const term = search.trim().toLowerCase();
    return rows.filter((r) => {
      if (statusFilter !== 'all' && r.status !== statusFilter) return false;
      if (!term) return true;
      return `${r.student_name || ''} ${r.student_ref || ''}`.toLowerCase().includes(term);
    });
  }

  function paintTable() {
    const list = filteredRows();
    summaryEl.textContent = rows.length
      ? `Showing ${list.length} of ${rows.length} participant${rows.length === 1 ? '' : 's'}`
      : 'No participants yet';
    if (!rows.length) {
      tableEl.innerHTML = `<div class="empty">
        <div class="empty-icon">${icon('users', 26)}</div>
        <h3>No participation yet</h3>
        <p>${a.status === 'published'
    ? 'Share the access code with your students. Anyone who starts the assessment appears here with their status and score.'
    : 'Publish the assessment and share its access code to start collecting responses.'}</p>
      </div>`;
      return;
    }
    if (!list.length) {
      tableEl.innerHTML = `<div class="empty">
        <div class="empty-icon">${icon('search', 26)}</div>
        <h3>No matches</h3>
        <p>No participants match the current search or status filter.</p>
      </div>`;
      return;
    }
    tableEl.innerHTML = `<div class="table-wrap"><table class="table">
      <thead><tr>
        <th>Student</th>
        <th>Status</th>
        <th class="num">Best score</th>
        <th class="num">Percentage</th>
        <th class="num">Attempts</th>
        <th>Submitted</th>
      </tr></thead>
      <tbody>${list.map(rowHtml).join('')}</tbody>
    </table></div>`;
  }

  tabsEl.addEventListener('click', (e) => {
    const btn = e.target.closest('[data-pstatus]');
    if (!btn) return;
    statusFilter = btn.dataset.pstatus;
    qsa('[data-pstatus]', tabsEl).forEach((t) => {
      const on = t === btn;
      t.classList.toggle('active', on);
      t.setAttribute('aria-selected', on ? 'true' : 'false');
    });
    paintTable();
  });

  searchInput.addEventListener('input', () => { search = searchInput.value; paintTable(); });

  switcher.addEventListener('change', () => {
    const next = Number(switcher.value);
    if (next && next !== id) ctx.navigate(`/staff/participation/${next}`);
    else switcher.value = String(id);
  });

  qs('[data-page-refresh]', page).addEventListener('click', () => ctx.navigate(refreshPath, { replace: true }));

  paintTable();
  return undefined;
}

/* ================================================================== */
/* Results and Scores                                                  */
/* ================================================================== */
export async function resultsPage(root, ctx) {
  ctx.setTitle('Results and Scores');
  const id = ctx.params && ctx.params.id ? Number(ctx.params.id) : null;
  if (!id) {
    await renderResultsOverview(root, ctx);
    return undefined;
  }
  await renderAssessmentResults(root, ctx, id);
  return undefined;
}

async function renderResultsOverview(root, ctx) {
  ctx.setTitle('Results and Scores');
  root.innerHTML = `<div class="page">${loadingHtml('Loading results…')}</div>`;
  let list;
  let dash;
  try {
    [list, dash] = await Promise.all([api('/staff/assessments'), api('/dashboard')]);
  } catch (err) {
    if (ctx.isStale && ctx.isStale()) return; // navigated away while loading
    root.innerHTML = `<div class="page">${loadErrorHtml('Could not load results', err && err.message)}</div>`;
    const retry = root.querySelector('[data-action="retry"]');
    if (retry) retry.addEventListener('click', () => ctx.navigate('/staff/results', { replace: true }));
    return;
  }
  if (ctx.isStale && ctx.isStale()) return; // navigated away while loading
  const items = list.items || [];
  const ds = (dash && dash.stats) || {};

  const cardsHtml = items.length
    ? `<div class="grid grid-auto">${items.map((a) => {
      const st = a.stats || {};
      const avg = st.average_percentage;
      return `<article class="assessment-card">
        <div class="ac-top">
          <div class="grow" style="min-width:0">
            <h3><a href="#/staff/results/${a.id}" style="color:inherit;text-decoration:none">${esc(a.title)}</a></h3>
            <div class="muted small" style="margin-top:3px">${esc(a.subject || 'General')} · ${esc(a.question_count)} questions · ${esc(fmtMark(a.total_marks))} marks</div>
          </div>
          ${statusBadge(a.status)}
        </div>
        <div class="schedule-grid">
          <div class="schedule-item"><span>${icon('calendar', 13)} Window</span><strong style="font-size:.8rem">${esc(fmtDate(a.start_at))} → ${esc(fmtDate(a.end_at))}</strong></div>
          <div class="schedule-item"><span>${icon('timer', 13)} Duration</span><strong>${esc(a.duration_minutes)} min</strong></div>
        </div>
        <div class="ac-stats">
          <div class="ac-stat"><strong>${esc(fmtNum(st.participants ?? 0))}</strong><span>Participants</span></div>
          <div class="ac-stat"><strong>${esc(fmtNum(st.attended ?? 0))}</strong><span>Attended</span></div>
          <div class="ac-stat"><strong>${st.participants ? esc(pct(st.completion_rate ?? 0, 0)) : '—'}</strong><span>Completion</span></div>
          <div class="ac-stat"><strong>${avg === null || avg === undefined ? '—' : esc(pct(avg, 1))}</strong><span>Average</span></div>
        </div>
        <div class="ac-foot">
          <a class="btn btn-primary btn-sm" href="#/staff/results/${a.id}">${icon('chart', 15)}<span>View results</span></a>
          <a class="btn btn-outline btn-sm" href="#/staff/participation/${a.id}">${icon('users', 15)}<span>Participation</span></a>
          ${a.status === 'draft' ? `<a class="btn btn-ghost btn-sm" href="#/staff/creator/${a.id}">${icon('edit', 15)}<span>Continue draft</span></a>` : ''}
        </div>
      </article>`;
    }).join('')}</div>`
    : emptyPanelHtml('chart', 'No results to show yet',
      'Create and publish an assessment, then share its access code. Completion rates, averages and score distributions appear here as students submit.',
      `<a class="btn btn-primary" href="#/staff/creator">${icon('sparkles', 16)}<span>Open Assessment Creator</span></a>`);

  root.innerHTML = `<div class="page stack-lg">
    <div class="page-head">
      <div>
        <div class="page-eyebrow">Assessments · Reports</div>
        <h1>Results and Scores</h1>
        <p class="page-sub">Completion rates, averages and score distributions for every assessment you have created. Staff reports never include individual submitted answers.</p>
      </div>
      <div class="row-tight">
        <button type="button" class="btn btn-outline btn-sm" data-page-refresh>${icon('refresh', 15)}<span>Refresh</span></button>
        <a class="btn btn-outline btn-sm" href="#/staff/participation">${icon('users', 15)}<span>Student participation</span></a>
      </div>
    </div>

    <section class="grid grid-4">
      ${statCard({ iconName: 'clipboard', tone: '', value: esc(fmtNum(ds.assessments_total ?? items.length)), label: 'Assessments created', foot: `${icon('checkCircle', 13)} ${esc(fmtNum(ds.assessments_published ?? 0))} published · ${esc(fmtNum(ds.assessments_draft ?? 0))} draft` })}
      ${statCard({ iconName: 'users', tone: 'cyan', value: esc(fmtNum(ds.total_attended ?? 0)), label: 'Submitted attempts', foot: `${icon('user', 13)} ${esc(fmtNum(ds.unique_students ?? 0))} unique students attended` })}
      ${statCard({ iconName: 'target', tone: 'green', value: ds.average_percentage === null || ds.average_percentage === undefined ? '—' : esc(pct(ds.average_percentage, 1)), label: 'Average score', foot: 'Mean of assessment averages' })}
      ${statCard({ iconName: 'chart', tone: 'amber', value: esc(fmtNum(ds.assessments_closed ?? 0)), label: 'Closed assessments', foot: 'Still available for review and reports' })}
    </section>

    ${privacyNote()}

    <section>
      <div class="section-title"><h2>Scores by assessment</h2><span class="muted small">Open an assessment for its distribution and top performers</span></div>
      ${cardsHtml}
    </section>
  </div>`;

  const page = qs('.page', root);
  qs('[data-page-refresh]', page).addEventListener('click', () => ctx.navigate('/staff/results', { replace: true }));
}

function scoreBuckets(rows) {
  const buckets = [
    { label: '85–100%', count: 0, cls: 'green' },
    { label: '70–84%', count: 0, cls: 'green' },
    { label: '55–69%', count: 0, cls: '' },
    { label: '40–54%', count: 0, cls: 'amber' },
    { label: '0–39%', count: 0, cls: 'amber' },
  ];
  rows.forEach((r) => {
    if (r.status !== 'Attended' || r.percentage === null || r.percentage === undefined) return;
    const p = Math.max(0, Math.min(100, Number(r.percentage)));
    let idx;
    if (p >= 85) idx = 0;
    else if (p >= 70) idx = 1;
    else if (p >= 55) idx = 2;
    else if (p >= 40) idx = 3;
    else idx = 4;
    buckets[idx].count += 1;
  });
  return buckets;
}

async function renderAssessmentResults(root, ctx, id) {
  ctx.setTitle('Results and Scores');
  root.innerHTML = `<div class="page">${loadingHtml('Loading results…')}</div>`;
  let data;
  let list;
  try {
    [data, list] = await Promise.all([
      api(`/staff/assessments/${id}/results`),
      api('/staff/assessments'),
    ]);
  } catch (err) {
    if (ctx.isStale && ctx.isStale()) return; // navigated away while loading
    const notFound = err && err.status === 404;
    root.innerHTML = `<div class="page page-narrow"><div class="card card-pad"><div class="empty">
      <div class="empty-icon">${icon(notFound ? 'search' : 'alert', 26)}</div>
      <h3>${notFound ? 'Assessment not found' : 'Could not load results'}</h3>
      <p>${esc(notFound ? 'This assessment does not exist or was deleted.' : ((err && err.message) || 'Please try again.'))}</p>
      <div class="row-tight" style="justify-content:center">
        <a class="btn btn-outline" href="#/staff/results">${icon('arrowLeft', 16)}<span>All results</span></a>
        ${notFound ? '' : '<button type="button" class="btn btn-primary" data-action="retry"><span>Try again</span></button>'}
      </div>
    </div></div></div>`;
    const retry = root.querySelector('[data-action="retry"]');
    if (retry) retry.addEventListener('click', () => ctx.navigate(`/staff/results/${id}`, { replace: true }));
    return;
  }
  if (ctx.isStale && ctx.isStale()) return; // navigated away while loading

  const a = data.assessment;
  const st = data.stats || {};
  const rows = data.participants || [];
  const allItems = list.items || [];
  const attended = rows.filter((r) => r.status === 'Attended');
  const buckets = scoreBuckets(rows);
  const maxBucket = Math.max(1, ...buckets.map((b) => b.count));
  const top = attended
    .filter((r) => r.percentage !== null && r.percentage !== undefined)
    .slice()
    .sort((x, y) => (Number(y.percentage) - Number(x.percentage)) || String(x.student_name).localeCompare(String(y.student_name)))
    .slice(0, 5);
  const hasAvg = st.average_percentage !== null && st.average_percentage !== undefined;
  const hasHigh = st.highest_percentage !== null && st.highest_percentage !== undefined;
  const hasLow = st.lowest_percentage !== null && st.lowest_percentage !== undefined;

  const bucketsHtml = attended.length
    ? `<div class="stack-sm">${buckets.map((b) => `<div class="bar-row" data-bucket="${esc(b.label)}">
        <span class="bar-label">${esc(b.label)}</span>
        <span class="bar-track"><span class="bar-fill" style="width:${Math.round((b.count / maxBucket) * 100)}%"></span></span>
        <span class="bar-val">${b.count}</span>
      </div>`).join('')}</div>
      <div class="hint" style="margin-top:12px">Best submitted score per student, grouped by percentage of total marks (${esc(fmtMark(st.total_marks))}).</div>`
    : `<p class="muted small">No submitted attempts yet — the score distribution appears here once students submit.</p>`;

  const topHtml = top.length
    ? `<div class="stack-sm">${top.map((r, i) => `<div class="list-card" data-top-ref="${esc(r.student_ref)}">
        <span class="q-num">${i + 1}</span>
        <span class="avatar">${esc(initials(r.student_name))}</span>
        <div class="list-main">
          <div class="list-title" style="cursor:default">${esc(r.student_name)}</div>
          <div class="list-sub"><span class="mono">${esc(r.student_ref)}</span><span>·</span><span>${esc(fmtMark(r.score))} / ${esc(fmtMark(r.total_marks))} marks</span></div>
        </div>
        ${avgBadge(r.percentage)}
      </div>`).join('')}</div>`
    : `<p class="muted small">Top performers appear here once students submit the assessment.</p>`;

  root.innerHTML = `<div class="page stack-lg">
    <div class="page-head">
      <div>
        <div class="page-eyebrow">Assessments · Reports</div>
        <h1>${esc(a.title)}</h1>
        <p class="page-sub">Completion, averages and score distribution for this assessment. Only attendance status and scores are shown — never individual submitted answers.</p>
      </div>
      <div class="row-tight">
        <a class="btn btn-outline btn-sm" href="#/staff/results">${icon('arrowLeft', 15)}<span>All results</span></a>
        <a class="btn btn-outline btn-sm" href="#/staff/participation/${id}">${icon('users', 15)}<span>Participation table</span></a>
        <button type="button" class="btn btn-outline btn-sm" data-page-refresh>${icon('refresh', 15)}<span>Refresh</span></button>
      </div>
    </div>

    <div class="filter-bar" style="margin-bottom:0">
      <div class="field" style="flex:1 1 280px;max-width:480px;margin:0">
        <label for="results-switch" style="text-align:left">Assessment</label>
        <select id="results-switch" class="select" data-assessment-switch>
          ${allItems.map((item) => `<option value="${item.id}" ${item.id === id ? 'selected' : ''}>${esc(item.title)} — ${esc(item.status)}</option>`).join('')}
        </select>
      </div>
      <div class="row-tight" style="margin-top:18px">
        <span class="muted small">${esc(a.subject || 'General')} · created ${esc(timeAgo(a.created_at))}</span>
      </div>
    </div>

    ${overviewCardHtml(a)}

    <section class="grid grid-4">
      ${statCard({ iconName: 'users', tone: '', value: esc(fmtNum(st.participants ?? rows.length)), label: 'Participants', foot: `${icon('checkCircle', 13)} ${esc(pct(st.completion_rate ?? 0, 1))} completion rate` })}
      ${statCard({ iconName: 'checkCircle', tone: 'green', value: esc(fmtNum(st.attended ?? attended.length)), label: 'Attended', foot: `${icon('timer', 13)} ${esc(fmtNum(st.in_progress ?? 0))} in progress` })}
      ${statCard({ iconName: 'target', tone: 'cyan', value: hasAvg ? esc(pct(st.average_percentage, 1)) : '—', label: 'Average score', foot: hasAvg ? `Across ${esc(fmtNum(attended.length))} submitted student${attended.length === 1 ? '' : 's'}` : 'No submitted attempts yet' })}
      ${statCard({ iconName: 'award', tone: 'amber', value: hasHigh ? esc(pct(st.highest_percentage, 1)) : '—', label: 'Highest score', foot: hasLow ? `Lowest ${esc(pct(st.lowest_percentage, 1))}` : 'No submitted attempts yet' })}
    </section>

    ${privacyNote()}

    <div class="dash-grid">
      <div class="stack-lg">
        <section class="card card-pad">
          <div class="card-head"><div><div class="card-title">${icon('chart', 17)} Score distribution</div><div class="card-sub">Best submitted score per student, grouped by percentage</div></div></div>
          ${bucketsHtml}
        </section>
        <section class="card card-pad">
          <div class="card-head"><div><div class="card-title">${icon('award', 17)} Top performers</div><div class="card-sub">Highest percentages among submitted students</div></div></div>
          ${topHtml}
        </section>
      </div>
      <div class="stack-lg">
        <section class="card card-pad">
          <div class="card-head"><div><div class="card-title">${icon('clipboard', 17)} Report summary</div><div class="card-sub">At a glance</div></div></div>
          <div class="meta-list">
            <div class="spread"><span class="k">Status</span><span class="v">${statusBadge(a.status)}</span></div>
            <div class="spread"><span class="k">Access code</span><span class="v mono">${esc(a.access_code || '—')}</span></div>
            <div class="spread"><span class="k">Questions</span><span class="v">${esc(a.question_count)}</span></div>
            <div class="spread"><span class="k">Total marks</span><span class="v">${esc(fmtMark(a.total_marks))}</span></div>
            <div class="spread"><span class="k">Time limit</span><span class="v">${esc(a.duration_minutes)} minutes</span></div>
            <div class="spread"><span class="k">Window</span><span class="v" style="text-align:right">${esc(fmtDate(a.start_at))} → ${esc(fmtDate(a.end_at))}</span></div>
            <div class="spread"><span class="k">Results shared</span><span class="v">${a.show_results ? 'Yes, with students' : 'No'}</span></div>
            <div class="spread"><span class="k">Multiple attempts</span><span class="v">${a.allow_multiple_attempts ? 'Allowed' : 'Not allowed'}</span></div>
          </div>
        </section>
        <section class="card card-pad">
          <div class="card-head"><div><div class="card-title">${icon('shield', 17)} Privacy by design</div></div></div>
          <p class="muted small" style="line-height:1.6">This report is computed on the server from attendance status and scores only. Staff endpoints never return students' submitted answers, so individual responses cannot be viewed here even by inspecting network requests.</p>
          <div class="action-bar" style="margin-top:12px">
            <a class="btn btn-outline btn-sm" href="#/staff/participation/${id}">${icon('users', 15)}<span>Full participation table</span></a>
          </div>
        </section>
      </div>
    </div>
  </div>`;

  const page = qs('.page', root);
  qs('[data-page-refresh]', page).addEventListener('click', () => ctx.navigate(`/staff/results/${id}`, { replace: true }));
  const switcher = qs('[data-assessment-switch]', page);
  switcher.addEventListener('change', () => {
    const next = Number(switcher.value);
    if (next && next !== id) ctx.navigate(`/staff/results/${next}`);
    else switcher.value = String(id);
  });
}
