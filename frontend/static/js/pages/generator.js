// Student question generators: MCQ, Short Answer, Long Answer and the Custom Question Bank.
import { api } from '../api.js';
import { state } from '../store.js';
import { icon } from '../icons.js';
import { esc, qs, qsa, toast, toastError, setLoading, showFormError, markFieldError, clearFieldErrors } from '../ui.js';
import { distEditorHtml, mountDistEditor, sourceHtml, mountSource } from '../components.js';
import { renderSetPage } from './setViewer.js';
import { bankConfigHtml, mountBankConfig } from './bankConfig.js';

const GEN_META = {
  mcq: {
    title: 'MCQ Generator', label: 'MCQs', iconName: 'mcq', defaultCount: 5, defaultMarks: 1,
    sub: 'Generate exam-ready multiple-choice questions with four options, one marked correct answer and a clear explanation for every option.',
    marksPresets: null, marksHint: 'Marks awarded for each correct answer (1–100).',
    unitPlaceholder: 'e.g. Unit 2',
  },
  short: {
    title: 'Short Answer Generator', label: 'short-answer questions', iconName: 'short', defaultCount: 5, defaultMarks: 2,
    sub: 'Generate short-answer questions with a suggested answer, key points and marking notes — perfect for quick revision or class tests.',
    marksPresets: [2, 3, 5], marksHint: 'Use a preset or type any custom mark value (1–100).',
    unitPlaceholder: 'e.g. Unit 4',
  },
  long: {
    title: 'Long Answer Generator', label: 'long-answer questions', iconName: 'long', defaultCount: 3, defaultMarks: 10,
    sub: 'Generate essay-style long-answer questions with a full model answer, structured key points and marking guidance. Depth scales with the marks you choose.',
    marksPresets: [5, 10, 13], marksHint: 'Use a preset or type any custom mark value (1–100).',
    unitPlaceholder: 'e.g. Unit 5',
  },
};

const LIMITS = { maxCount: 25, minCount: 1, maxMarks: 100, minMarks: 1 };

function defaultMem(kind) {
  const m = GEN_META[kind];
  return { subject: '', topic: '', subtopic: '', unit: '', count: m.defaultCount, marks: m.defaultMarks, source: '' };
}

const memory = {};
const results = {};
let bankMemory = null;
// Which generator page is currently mounted (set by the page entry points / bankPage).
let currentKind = 'mcq';
// Outlet the current generator view renders into; assigned on every page entry so the
// internal showForm()/mountResult() helpers can re-render without a root argument.
let root = null;
// Bumped whenever the router leaves a generator page, so a slow AI response that arrives
// after navigation never overwrites the page the user is now looking at.
let pageToken = 0;

/* ================================================================== */
/* Standalone generators (MCQ / Short / Long)                         */
/* ================================================================== */
export function mcqPage(pageRoot, ctx) { currentKind = 'mcq'; return openGenerator(pageRoot, ctx, 'mcq'); }
export function shortPage(pageRoot, ctx) { currentKind = 'short'; return openGenerator(pageRoot, ctx, 'short'); }
export function longPage(pageRoot, ctx) { currentKind = 'long'; return openGenerator(pageRoot, ctx, 'long'); }

function openGenerator(pageRoot, ctx, kind) {
  root = pageRoot;
  const token = ++pageToken;
  const meta = GEN_META[kind];
  ctx.setTitle(meta.title);
  if (!memory[kind]) memory[kind] = defaultMem(kind);
  if (results[kind]) mountResult(token);
  else showForm(token);
  return () => { pageToken += 1; };
}

function aiWarningHtml() {
  if (state.ai && state.ai.configured === false) {
    return `<div class="form-note warn">${icon('alert', 16)}<div><strong>AI is not configured on this server.</strong> Generation needs a <span class="mono">GEMINI_API_KEY</span> in the server's <span class="mono">.env</span> file. You can still fill in the form, but requests will fail until an administrator configures the key.</div></div>`;
  }
  return '';
}

function showForm(token = pageToken) {
  const kind = currentKind;
  const meta = GEN_META[kind];
  const mem = memory[kind];
  const prefix = `gen-${kind}`;

  root.innerHTML = `<div class="page stack-lg">
    <div class="page-head">
      <div>
        <div class="page-eyebrow">Question Generators</div>
        <h1>${esc(meta.title)}</h1>
        <p class="page-sub">${esc(meta.sub)}</p>
      </div>
      <div class="row-tight">
        <a class="btn btn-outline btn-sm" href="#/student/saved">${icon('saved', 15)}<span>Saved content</span></a>
        <a class="btn btn-ghost btn-sm" href="#/student/history">${icon('history', 15)}<span>History</span></a>
      </div>
    </div>

    <form id="gen-form" novalidate autocomplete="off">
      <div class="gen-layout">
        <div class="stack-lg">
          <div data-error-slot></div>
          ${aiWarningHtml()}

          <section class="form-section">
            <div class="form-section-head">
              <span class="step-num">1</span>
              <div class="grow"><h3>Topic &amp; scope</h3><p>Tell NUNMATHI exactly what the questions should cover.</p></div>
            </div>
            <div class="form-grid">
              <div class="field" data-field="subject">
                <label for="${prefix}-subject">Subject</label>
                <input id="${prefix}-subject" name="subject" class="input" type="text" maxlength="100" placeholder="e.g. Biology" value="${esc(mem.subject)}" autocomplete="off" />
                <div class="error-text"></div>
              </div>
              <div class="field" data-field="topic">
                <label for="${prefix}-topic">Topic</label>
                <input id="${prefix}-topic" name="topic" class="input" type="text" maxlength="120" placeholder="e.g. Photosynthesis" value="${esc(mem.topic)}" autocomplete="off" />
                <div class="error-text"></div>
              </div>
              <div class="field" data-field="subtopic">
                <label for="${prefix}-subtopic">Subtopic <span class="optional">(optional)</span></label>
                <input id="${prefix}-subtopic" name="subtopic" class="input" type="text" maxlength="120" placeholder="e.g. Light-dependent reactions" value="${esc(mem.subtopic)}" autocomplete="off" />
                <div class="error-text"></div>
              </div>
              <div class="field" data-field="unit">
                <label for="${prefix}-unit">Unit <span class="optional">(optional)</span></label>
                <input id="${prefix}-unit" name="unit" class="input" type="text" maxlength="100" placeholder="${esc(meta.unitPlaceholder)}" value="${esc(mem.unit)}" autocomplete="off" />
                <div class="error-text"></div>
              </div>
            </div>
          </section>

          <section class="form-section">
            <div class="form-section-head">
              <span class="step-num">2</span>
              <div class="grow"><h3>Number of questions &amp; marks</h3><p>Choose how many questions to generate and what each one is worth.</p></div>
            </div>
            <div class="form-grid">
              <div class="field" data-field="count">
                <label for="${prefix}-count">Number of questions</label>
                <input id="${prefix}-count" name="count" class="input" type="number" min="${LIMITS.minCount}" max="${LIMITS.maxCount}" step="1" value="${esc(mem.count)}" inputmode="numeric" />
                <div class="hint">Between ${LIMITS.minCount} and ${LIMITS.maxCount} questions per set.</div>
                <div class="error-text"></div>
              </div>
              <div class="field" data-field="marks">
                <label for="${prefix}-marks">Marks per question</label>
                ${meta.marksPresets ? `<div class="marks-presets" data-marks-presets>
                  <span class="hint">Presets:</span>
                  ${meta.marksPresets.map((p) => `<button type="button" class="chip" data-preset="${p}">${p} marks</button>`).join('')}
                </div>` : ''}
                <div class="custom-marks" style="margin-top:${meta.marksPresets ? '8px' : '0'}">
                  <input id="${prefix}-marks" name="marks" class="input" type="number" min="${LIMITS.minMarks}" max="${LIMITS.maxMarks}" step="1" value="${esc(mem.marks)}" inputmode="numeric" aria-label="Marks per question" />
                  <span class="hint">${esc(meta.marksHint)}</span>
                </div>
                <div class="error-text"></div>
              </div>
            </div>
          </section>

          <section class="form-section">
            <div class="form-section-head">
              <span class="step-num">3</span>
              <div class="grow"><h3>Customize Bloom's Taxonomy</h3><p>Switch levels on or off and set how many questions target each level. Percentages update automatically.</p></div>
            </div>
            ${distEditorHtml('bloom')}
          </section>

          <section class="form-section">
            <div class="form-section-head">
              <span class="step-num">4</span>
              <div class="grow"><h3>Customize difficulty</h3><p>Set easy, medium and hard counts independently — Bloom's levels and difficulty never lock to each other.</p></div>
            </div>
            ${distEditorHtml('difficulty')}
          </section>

          <section class="form-section">
            <div class="form-section-head">
              <span class="step-num">5</span>
              <div class="grow"><h3>Study material <span class="muted" style="font-weight:500">(optional)</span></h3><p>Paste notes or upload a PDF, DOCX, TXT or MD file. When provided, questions are grounded in this material.</p></div>
            </div>
            ${sourceHtml(kind)}
          </section>

          <div class="spread">
            <button type="button" class="btn btn-ghost" id="gen-reset">${icon('undo', 16)}<span>Reset form</span></button>
            <button type="submit" class="btn btn-primary btn-lg" id="gen-submit">${icon('sparkles', 18)}<span>Generate ${esc(meta.label)}</span></button>
          </div>
        </div>

        <aside class="gen-side">
          <div class="card card-pad">
            <div class="card-head" style="margin-bottom:12px"><div><div class="card-title">${icon('list', 16)} Your set at a glance</div></div></div>
            <div class="summary-tiles">
              <div class="summary-tile"><strong data-sum-count>${esc(mem.count)}</strong><span>Questions</span></div>
              <div class="summary-tile"><strong data-sum-marks>${esc(mem.count * mem.marks)}</strong><span>Total marks</span></div>
            </div>
            <div class="divider" style="margin:14px 0"></div>
            <h4 style="font-size:.72rem;letter-spacing:.1em;text-transform:uppercase;color:var(--muted);margin-bottom:8px">Bloom's levels</h4>
            <div class="stack-sm" data-sum-bloom style="gap:6px"></div>
            <div class="divider" style="margin:14px 0"></div>
            <h4 style="font-size:.72rem;letter-spacing:.1em;text-transform:uppercase;color:var(--muted);margin-bottom:8px">Difficulty</h4>
            <div class="stack-sm" data-sum-diff style="gap:6px"></div>
          </div>
          <div class="card card-pad">
            <div class="card-head" style="margin-bottom:10px"><div><div class="card-title">${icon('bulb', 16)} Tips for better questions</div></div></div>
            <ul class="tips-list">
              <li>${icon('check', 15)}<span>Be specific with the topic — “Newton's second law” beats “Physics”.</span></li>
              <li>${icon('check', 15)}<span>Use study material when you want questions grounded in a specific textbook or handout.</span></li>
              <li>${icon('check', 15)}<span>Higher-order Bloom's levels (Analyze, Evaluate, Create) work best with longer marks.</span></li>
              <li>${icon('check', 15)}<span>Generated sets are saved to your history automatically; save the good ones for quick access.</span></li>
            </ul>
          </div>
        </aside>
      </div>
    </form>
  </div>`;

  const form = qs('#gen-form', root);
  const countInput = qs(`#${prefix}-count`, root);
  const marksInput = qs(`#${prefix}-marks`, root);
  const sumCount = qs('[data-sum-count]', root);
  const sumMarks = qs('[data-sum-marks]', root);
  const sumBloom = qs('[data-sum-bloom]', root);
  const sumDiff = qs('[data-sum-diff]', root);
  const presetBtns = qsa('[data-preset]', root);

  // Mounting a distribution editor fires onChange once while the editors are still being
  // created, so keep references assignable and ignore callbacks until both exist.
  let bloom = null;
  let diff = null;
  const source = mountSource(root, kind);
  if (mem.source) source.setText(mem.source);

  function currentCount() {
    const n = parseInt(countInput.value, 10);
    return Number.isInteger(n) && n >= LIMITS.minCount && n <= LIMITS.maxCount ? n : mem.count;
  }
  function currentMarks() {
    const n = parseInt(marksInput.value, 10);
    return Number.isInteger(n) && n >= LIMITS.minMarks && n <= LIMITS.maxMarks ? n : mem.marks;
  }

  function updateSummary() {
    if (!bloom || !diff) return;
    const count = currentCount();
    const marks = currentMarks();
    sumCount.textContent = String(count);
    sumMarks.textContent = String(count * marks);
    const bd = bloom.getDistribution();
    sumBloom.innerHTML = bloom.enabledLevels().map((lvl) => {
      const c = bd[lvl] || 0;
      return `<div class="spread small" style="gap:8px"><span class="muted">${esc(lvl)}</span><span class="strong">${c} · ${Math.round((c / Math.max(1, count)) * 1000) / 10}%</span></div>`;
    }).join('') || '<span class="muted small">No levels enabled</span>';
    const dd = diff.getDistribution();
    sumDiff.innerHTML = diff.enabledLevels().map((lvl) => {
      const c = dd[lvl] || 0;
      const label = lvl.charAt(0).toUpperCase() + lvl.slice(1);
      return `<div class="spread small" style="gap:8px"><span class="muted">${esc(label)}</span><span class="strong">${c} · ${Math.round((c / Math.max(1, count)) * 1000) / 10}%</span></div>`;
    }).join('') || '<span class="muted small">No levels enabled</span>';
    presetBtns.forEach((b) => b.classList.toggle('active', Number(b.dataset.preset) === parseInt(marksInput.value, 10)));
  }

  bloom = mountDistEditor(root, 'bloom', { total: mem.count, onChange: updateSummary });
  diff = mountDistEditor(root, 'difficulty', { total: mem.count, onChange: updateSummary });

  countInput.addEventListener('input', () => {
    const n = parseInt(countInput.value, 10);
    if (Number.isInteger(n) && n >= LIMITS.minCount && n <= LIMITS.maxCount) {
      mem.count = n;
      bloom.setTotal(n);
      diff.setTotal(n);
      updateSummary();
    }
  });
  countInput.addEventListener('change', () => {
    let n = parseInt(countInput.value, 10);
    if (!Number.isInteger(n)) n = mem.count;
    n = Math.min(LIMITS.maxCount, Math.max(LIMITS.minCount, n));
    countInput.value = String(n);
    mem.count = n;
    bloom.setTotal(n);
    diff.setTotal(n);
    updateSummary();
  });
  marksInput.addEventListener('input', updateSummary);
  marksInput.addEventListener('change', () => {
    let n = parseInt(marksInput.value, 10);
    if (!Number.isInteger(n)) n = mem.marks;
    n = Math.min(LIMITS.maxMarks, Math.max(LIMITS.minMarks, n));
    marksInput.value = String(n);
    mem.marks = n;
    updateSummary();
  });
  presetBtns.forEach((btn) => btn.addEventListener('click', () => {
    marksInput.value = btn.dataset.preset;
    mem.marks = Number(btn.dataset.preset);
    updateSummary();
  }));

  qs('#gen-reset', root).addEventListener('click', () => {
    memory[kind] = defaultMem(kind);
    toast('Form reset to defaults.', 'info');
    showForm(token);
  });

  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    clearFieldErrors(form);
    const errors = [];
    const subject = qs(`#${prefix}-subject`, root).value.trim();
    const topic = qs(`#${prefix}-topic`, root).value.trim();
    const subtopic = qs(`#${prefix}-subtopic`, root).value.trim();
    const unit = qs(`#${prefix}-unit`, root).value.trim();
    const count = parseInt(countInput.value, 10);
    const marks = parseInt(marksInput.value, 10);

    if (!subject) { errors.push('Subject is required.'); markFieldError(form, 'subject', 'Subject is required.'); }
    if (!topic) { errors.push('Topic is required.'); markFieldError(form, 'topic', 'Topic is required.'); }
    if (!Number.isInteger(count) || count < LIMITS.minCount || count > LIMITS.maxCount) {
      errors.push(`Number of questions must be a whole number from ${LIMITS.minCount} to ${LIMITS.maxCount}.`);
      markFieldError(form, 'count', `Enter a whole number from ${LIMITS.minCount} to ${LIMITS.maxCount}.`);
    }
    if (!Number.isInteger(marks) || marks < LIMITS.minMarks || marks > LIMITS.maxMarks) {
      errors.push(`Marks per question must be a whole number from ${LIMITS.minMarks} to ${LIMITS.maxMarks}.`);
      markFieldError(form, 'marks', `Enter a whole number from ${LIMITS.minMarks} to ${LIMITS.maxMarks}.`);
    }
    const total = Number.isInteger(count) && count >= 1 ? count : mem.count;
    if (!bloom.isValid()) {
      errors.push(bloom.sum() === total
        ? 'Enable at least one Bloom\'s Taxonomy level.'
        : `Bloom's distribution must add up to exactly ${total} question(s) — it currently adds up to ${bloom.sum()}. Use "Auto-balance" or adjust the counts.`);
    }
    if (!diff.isValid()) {
      errors.push(diff.sum() === total
        ? 'Enable at least one difficulty level.'
        : `Difficulty distribution must add up to exactly ${total} question(s) — it currently adds up to ${diff.sum()}. Use "Auto-balance" or adjust the counts.`);
    }
    if (errors.length) {
      showFormError(form, errors[0] + (errors.length > 1 ? ` (${errors.length - 1} more issue${errors.length > 2 ? 's' : ''} to fix.)` : ''));
      return;
    }

    const payload = {
      subject, topic, subtopic, unit, count,
      marks_per_question: marks,
      bloom: bloom.getDistribution(),
      difficulty: diff.getDistribution(),
      source_material: source.getText(),
    };
    Object.assign(mem, { subject, topic, subtopic, unit, count, marks, source: payload.source_material });

    const btn = qs('#gen-submit', root);
    setLoading(btn, true, 'Generating…');
    showProgress(meta);
    try {
      const data = await api(`/generate/${kind}`, { method: 'POST', body: payload });
      if (token !== pageToken) return; // user navigated away while Gemini was working
      results[kind] = data.question_set;
      toast(`${data.question_set.question_count} ${meta.label} generated and verified.`, 'success');
      mountResult(token);
    } catch (err) {
      if (token !== pageToken) return;
      showForm(token);
      showFormError(qs('#gen-form', root), err.message || 'Generation failed. Please try again.');
      toastError(err);
    }
  });

  updateSummary();
}

function showProgress(meta) {
  root.innerHTML = `<div class="page page-mid">
    <div class="card card-pad" style="margin-top:20px">
      <div class="gen-progress">
        <span class="orb">${icon('sparkles', 28)}</span>
        <h3>Gemini is writing your ${esc(meta.label)}…</h3>
        <p>Questions are generated for each exact Bloom's level, difficulty and mark value you requested, then verified before they appear.</p>
        <div class="row-tight muted small" style="justify-content:center"><span class="spinner"></span><span>This can take 10–40 seconds depending on the number of questions. Please keep this tab open.</span></div>
      </div>
    </div>
  </div>`;
}

function mountResult(token = pageToken) {
  const kind = currentKind;
  const meta = GEN_META[kind];
  const set = results[kind];
  renderSetPage(root, set, {
    backLabel: 'Back to generator form',
    onBack: () => { results[kind] = null; showForm(token); },
    onUpdated: (updated) => { results[kind] = updated; },
    onRegenerated: (newSet) => { results[kind] = newSet; mountResult(token); },
    onDeleted: () => { results[kind] = null; toast('Question set deleted.', 'success'); showForm(token); },
  });
}

/* ================================================================== */
/* Custom Question Bank                                                */
/* ================================================================== */
export function bankPage(pageRoot, ctx) {
  root = pageRoot;
  currentKind = 'bank';
  ctx.setTitle('Question Bank');
  const token = ++pageToken;
  if (results.bank) mountBankResult(token); else showBankForm(token);
  return () => { pageToken += 1; };
}

function showBankForm(token = pageToken) {
  const initial = bankMemory || {};
  root.innerHTML = `<div class="page stack-lg">
    <div class="page-head">
      <div>
        <div class="page-eyebrow">Question Generators</div>
        <h1>Custom Question Bank</h1>
        <p class="page-sub">Build one paper from your own mix of question types, marks and counts — up to 50 questions across 8 categories, with exact Bloom's and difficulty control.</p>
      </div>
      <div class="row-tight">
        <a class="btn btn-outline btn-sm" href="#/student/saved">${icon('saved', 15)}<span>Saved content</span></a>
        <a class="btn btn-ghost btn-sm" href="#/student/history">${icon('history', 15)}<span>History</span></a>
      </div>
    </div>

    <form id="bank-form" novalidate autocomplete="off">
      <div class="gen-layout">
        <div class="stack-lg">
          <div data-error-slot></div>
          ${aiWarningHtml()}
          ${bankConfigHtml('bank')}
          <div class="spread">
            <button type="button" class="btn btn-ghost" id="bank-reset">${icon('undo', 16)}<span>Reset form</span></button>
            <button type="submit" class="btn btn-primary btn-lg" id="bank-submit">${icon('sparkles', 18)}<span>Generate question bank</span></button>
          </div>
        </div>

        <aside class="gen-side">
          <div class="card card-pad">
            <div class="card-head" style="margin-bottom:12px"><div><div class="card-title">${icon('list', 16)} Paper at a glance</div></div></div>
            <div class="summary-tiles">
              <div class="summary-tile"><strong data-bank-sum-q>0</strong><span>Questions</span></div>
              <div class="summary-tile"><strong data-bank-sum-m>0</strong><span>Total marks</span></div>
              <div class="summary-tile"><strong data-bank-sum-c>0</strong><span>Categories</span></div>
              <div class="summary-tile"><strong>${esc((state.limits && state.limits.rate_limit_per_10min) || 40)}</strong><span>AI calls / 10 min</span></div>
            </div>
            <div class="hint" style="margin-top:12px">Every category is generated with its exact question type, marks per question and count. Bloom's levels and difficulty are distributed across all questions.</div>
          </div>
          <div class="card card-pad">
            <div class="card-head" style="margin-bottom:10px"><div><div class="card-title">${icon('bulb', 16)} Tips</div></div></div>
            <ul class="tips-list">
              <li>${icon('check', 15)}<span>Mix MCQ, short and long questions in a single bank for a complete mock paper.</span></li>
              <li>${icon('check', 15)}<span>The totals bar warns you before you exceed 50 questions or 1,000 marks.</span></li>
              <li>${icon('check', 15)}<span>Bloom's distribution resets automatically when you add or remove questions; fine-tune it afterwards.</span></li>
            </ul>
          </div>
        </aside>
      </div>
    </form>
  </div>`;

  const form = qs('#bank-form', root);
  const controller = mountBankConfig(root, 'bank', { initial });
  const sumQ = qs('[data-bank-sum-q]', root);
  const sumM = qs('[data-bank-sum-m]', root);
  const sumC = qs('[data-bank-sum-c]', root);

  function refreshSummary() {
    const meta = controller.getMeta();
    sumQ.textContent = String(meta.totalQuestions);
    sumM.textContent = String(meta.totalMarks);
    const payload = controller.getPayload();
    sumC.textContent = String(payload.categories.length);
  }
  // Any input inside the form may change the totals; refresh the side summary on the capture phase.
  form.addEventListener('input', () => { controller.refreshTotals(); refreshSummary(); });
  form.addEventListener('change', () => { refreshSummary(); });
  form.addEventListener('click', (e) => { if (e.target.closest('[data-cat-add],[data-cat-remove],[data-dist-balance]')) setTimeout(refreshSummary, 0); });
  refreshSummary();

  qs('#bank-reset', root).addEventListener('click', () => {
    bankMemory = null;
    toast('Form reset to defaults.', 'info');
    showBankForm(token);
  });

  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const errors = controller.validate();
    if (errors.length) {
      showFormError(form, errors[0] + (errors.length > 1 ? ` (${errors.length - 1} more issue${errors.length > 2 ? 's' : ''} to fix.)` : ''));
      toast('Please fix the highlighted settings before generating.', 'error');
      return;
    }
    const payload = controller.getPayload();
    bankMemory = payload;
    const btn = qs('#bank-submit', root);
    setLoading(btn, true, 'Generating…');
    showProgress({ label: 'question bank' });
    try {
      const data = await api('/generate/bank', { method: 'POST', body: payload });
      if (token !== pageToken) return; // user navigated away while Gemini was working
      results.bank = data.question_set;
      toast(`${data.question_set.question_count} questions generated and verified.`, 'success');
      mountBankResult(token);
    } catch (err) {
      if (token !== pageToken) return;
      showBankForm(token);
      showFormError(qs('#bank-form', root), err.message || 'Generation failed. Please try again.');
      toastError(err);
    }
  });
}

function mountBankResult(token = pageToken) {
  renderSetPage(root, results.bank, {
    backLabel: 'Back to generator form',
    onBack: () => { results.bank = null; showBankForm(token); },
    onUpdated: (updated) => { results.bank = updated; },
    onRegenerated: (newSet) => { results.bank = newSet; mountBankResult(token); },
    onDeleted: () => { results.bank = null; toast('Question set deleted.', 'success'); showBankForm(token); },
  });
}
