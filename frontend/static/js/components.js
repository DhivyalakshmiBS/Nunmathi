// Shared domain UI: badges, distribution editors, source-material input, question cards.
import { api, apiDownload } from './api.js';
import { state } from './store.js';
import { icon } from './icons.js';
import { esc, qs, qsa, toast, toastError, setLoading } from './ui.js';

/* ---------------- domain constants ---------------- */
export const BLOOM = [
  { key: 'Remember', desc: 'Recall facts & terms', cls: 'badge-slate' },
  { key: 'Understand', desc: 'Explain ideas & concepts', cls: 'badge-cyan' },
  { key: 'Apply', desc: 'Use knowledge in new situations', cls: 'badge-green' },
  { key: 'Analyze', desc: 'Draw connections & compare', cls: 'badge-amber' },
  { key: 'Evaluate', desc: 'Justify a stand or decision', cls: 'badge-pink' },
  { key: 'Create', desc: 'Produce original work', cls: 'badge-violet' },
];
export const DIFFICULTY = [
  { key: 'easy', desc: 'Foundation recall and basic understanding', cls: 'badge-green' },
  { key: 'medium', desc: 'Application and multi-step reasoning', cls: 'badge-amber' },
  { key: 'hard', desc: 'Analysis, evaluation and creative problem solving', cls: 'badge-red' },
];
export const KINDS = ['mcq', 'short', 'long', 'bank'];
export const KIND_META = {
  mcq: { label: 'MCQ Set', short: 'MCQ', icon: 'mcq', tone: '', badge: 'badge-violet', route: '/student/mcq' },
  short: { label: 'Short Answer Set', short: 'Short', icon: 'short', tone: 'cyan', badge: 'badge-cyan', route: '/student/short' },
  long: { label: 'Long Answer Set', short: 'Long', icon: 'long', tone: 'amber', badge: 'badge-amber', route: '/student/long' },
  bank: { label: 'Custom Question Bank', short: 'Question Bank', icon: 'bank', tone: 'blue', badge: 'badge-blue', route: '/student/bank' },
};
export const TYPE_META = {
  mcq: { label: 'MCQ', badge: 'badge-violet' },
  short: { label: 'Short Answer', badge: 'badge-cyan' },
  long: { label: 'Long Answer', badge: 'badge-amber' },
};
const BLOOM_CLS = Object.fromEntries(BLOOM.map((b) => [b.key, b.cls]));
const DIFF_CLS = Object.fromEntries(DIFFICULTY.map((d) => [d.key, d.cls]));
const LETTERS = ['A', 'B', 'C', 'D', 'E', 'F'];

export function bloomBadge(level) { return `<span class="badge ${BLOOM_CLS[level] || 'badge-slate'}">${esc(level || '—')}</span>`; }
export function diffBadge(level) {
  const label = level ? level.charAt(0).toUpperCase() + level.slice(1) : '—';
  return `<span class="badge ${DIFF_CLS[level] || 'badge-slate'}">${esc(label)}</span>`;
}
export function typeBadge(type) {
  const meta = TYPE_META[type] || { label: type, badge: 'badge-slate' };
  return `<span class="badge ${meta.badge}">${esc(meta.label)}</span>`;
}
export function kindBadge(kind) {
  const meta = KIND_META[kind] || { label: kind, badge: 'badge-slate' };
  return `<span class="badge ${meta.badge}">${esc(meta.label)}</span>`;
}
export function kindIcon(kind, size = 20) {
  const meta = KIND_META[kind] || { icon: 'file', tone: '' };
  return `<span class="list-icon ${meta.tone}">${icon(meta.icon, size)}</span>`;
}
export function statusBadge(status) {
  const map = {
    draft: ['badge-slate', 'Draft'], published: ['badge-green', 'Published'], closed: ['badge-red', 'Closed'],
    in_progress: ['badge-amber', 'In progress'], submitted: ['badge-green', 'Submitted'],
    Attended: ['badge-green', 'Attended'], 'In Progress': ['badge-amber', 'In Progress'],
  };
  const [cls, label] = map[status] || ['badge-slate', status];
  return `<span class="badge ${cls}">${esc(label)}</span>`;
}
export function gradingMethodNote(method) {
  if (method === 'heuristic') return 'Some written answers were evaluated by the built-in key-point grader because the AI grader was unavailable at submission time.';
  if (method === 'ai' || method === 'mixed') return 'Written answers were evaluated by Gemini against the model answer and key points, then combined with automatic MCQ marking.';
  return 'All questions were multiple-choice and marked automatically.';
}

export function distEditorHtml(kind) {
  return `<div class="dist-editor" data-dist="${kind}">
    <div class="dist-top">
      <strong>${kind === 'bloom' ? 'Bloom\'s Taxonomy distribution' : 'Difficulty distribution'}</strong>
      <span class="dist-summary" data-dist-summary></span>
    </div>
    <div class="dist-rows" data-dist-rows></div>
    <div class="dist-foot">
      <div class="hint" data-dist-hint></div>
      <button type="button" class="btn btn-sm btn-soft" data-dist-balance>${icon('sparkles', 14)}<span>Auto-balance</span></button>
    </div>
  </div>`;
}

/**
 * Mount a distribution editor inside `root` (which must contain [data-dist="<kind>"]).
 * Returns a controller: { setTotal, getTotal, rebalance, getDistribution, isValid, sum, enabledCount, refresh }
 */
export function mountDistEditor(root, kind, { total = 1, onChange = () => {} } = {}) {
  const box = qs(`[data-dist="${kind}"]`, root);
  const rowsEl = qs('[data-dist-rows]', box);
  const summaryEl = qs('[data-dist-summary]', box);
  const hintEl = qs('[data-dist-hint]', box);
  const balanceBtn = qs('[data-dist-balance]', box);
  const levels = kind === 'bloom' ? BLOOM : DIFFICULTY;
  const order = kind === 'bloom'
    ? ['Create', 'Evaluate', 'Analyze', 'Apply', 'Understand', 'Remember']
    : ['medium', 'hard', 'easy'];
  const enabled = {}; const counts = {};
  levels.forEach((l) => { enabled[l.key] = true; counts[l.key] = 0; });
  let totalCount = Math.max(1, Number(total) || 1);

  rowsEl.innerHTML = levels.map((l) => `
    <label class="dist-row" data-level="${l.key}">
      <input type="checkbox" data-dist-toggle="${l.key}" checked aria-label="Include ${esc(l.key)}" />
      <span class="dist-name">${esc(l.key)} <small>${esc(l.desc)}</small></span>
      <input type="number" class="dist-count" data-dist-count="${l.key}" min="0" max="${totalCount}" step="1" value="0" inputmode="numeric" aria-label="${esc(l.key)} question count" />
      <span class="dist-pct" data-dist-pct="${l.key}">0%</span>
    </label>`).join('');

  const enabledList = () => order.filter((k) => enabled[k]);

  function sum() { return levels.reduce((acc, l) => acc + (enabled[l.key] ? counts[l.key] : 0), 0); }

  function refreshRow(key) {
    const row = qs(`[data-level="${key}"]`, rowsEl);
    const input = qs(`[data-dist-count="${key}"]`, rowsEl);
    const pctEl = qs(`[data-dist-pct="${key}"]`, rowsEl);
    row.classList.toggle('off', !enabled[key]);
    input.disabled = !enabled[key];
    input.max = String(totalCount);
    const share = totalCount > 0 ? (enabled[key] ? counts[key] : 0) / totalCount * 100 : 0;
    pctEl.textContent = `${Math.round(share * 10) / 10}%`;
  }

  function refreshSummary() {
    const s = sum();
    const diff = totalCount - s;
    const nEnabled = enabledList().length;
    summaryEl.classList.remove('bad', 'over');
    if (!nEnabled) {
      summaryEl.classList.add('over');
      summaryEl.textContent = 'Enable at least one level';
    } else if (diff === 0) {
      summaryEl.textContent = `${s} of ${totalCount} assigned`;
    } else if (diff > 0) {
      summaryEl.classList.add('bad');
      summaryEl.textContent = `${s} of ${totalCount} — ${diff} unassigned`;
    } else {
      summaryEl.classList.add('over');
      summaryEl.textContent = `${s} of ${totalCount} — over by ${-diff}`;
    }
    hintEl.textContent = kind === 'bloom'
      ? 'Counts must add up to the total number of questions. Every question is generated for its assigned Bloom level.'
      : 'Easy, medium and hard are set independently of Bloom\'s levels. Counts must add up to the total number of questions.';
    levels.forEach((l) => refreshRow(l.key));
  }

  function rebalance() {
    const active = enabledList();
    if (!active.length) { refreshSummary(); onChange(); return; }
    const base = Math.floor(totalCount / active.length);
    let rem = totalCount - base * active.length;
    active.forEach((k) => { counts[k] = base; });
    for (const k of active) { if (rem > 0) { counts[k] += 1; rem -= 1; } }
    levels.forEach((l) => {
      if (!enabled[l.key]) counts[l.key] = 0;
      qs(`[data-dist-count="${l.key}"]`, rowsEl).value = String(counts[l.key]);
    });
    refreshSummary();
    onChange();
  }

  rowsEl.addEventListener('change', (e) => {
    const t = e.target;
    if (t.matches('[data-dist-toggle]')) {
      const key = t.dataset.distToggle;
      enabled[key] = t.checked;
      refreshSummary();
      onChange();
    }
  });
  rowsEl.addEventListener('input', (e) => {
    const t = e.target;
    if (t.matches('[data-dist-count]')) {
      const key = t.dataset.distCount;
      if (!enabled[key]) { t.value = '0'; return; }
      let v = parseInt(t.value, 10);
      if (isNaN(v) || v < 0) v = 0;
      counts[key] = v;
      refreshSummary();
      onChange();
    }
  });
  balanceBtn.addEventListener('click', () => rebalance());

  function stateDistribution() {
    const out = {};
    for (const l of levels) out[l.key] = enabled[l.key] ? counts[l.key] : 0;
    return out;
  }
  function isValid() { return enabledList().length > 0 && sum() === totalCount; }

  rebalance();

  return {
    setTotal(n) {
      const next = Math.max(1, Number(n) || 1);
      if (next === totalCount) return;
      totalCount = next;
      rebalance();
    },
    getTotal: () => totalCount,
    rebalance,
    refresh: refreshSummary,
    getDistribution: stateDistribution,
    enabledLevels: () => enabledList().slice().sort((a, b) => levels.findIndex((l) => l.key === a) - levels.findIndex((l) => l.key === b)),
    sum,
    isValid,
  };
}

/* ---------------- source study material ---------------- */
export function sourceHtml(prefix) {
  const maxChars = (state.limits && state.limits.max_source_chars) || 16000;
  return `<div class="source-box" data-source="${prefix}">
    <textarea class="textarea" data-source-text rows="5" maxlength="60000" placeholder="Paste notes, a textbook excerpt or a chapter summary. NUNMATHI will base the questions on this material (optional)." aria-label="Study material"></textarea>
    <input type="file" class="upload-input" data-source-file accept=".pdf,.docx,.txt,.md,.markdown,.text" />
    <div class="source-actions">
      <button type="button" class="btn btn-sm btn-outline" data-source-upload>${icon('upload', 15)}<span>Upload PDF, DOCX, TXT or MD</span></button>
      <button type="button" class="btn btn-sm btn-ghost" data-source-clear hidden>${icon('x', 14)}<span>Clear</span></button>
      <span class="source-meta" data-source-meta>0 / 60,000 characters</span>
    </div>
    <div class="hint" data-source-note></div>
  </div>`;
}

export function mountSource(root, prefix) {
  const box = qs(`[data-source="${prefix}"]`, root);
  const ta = qs('[data-source-text]', box);
  const fileInput = qs('[data-source-file]', box);
  const uploadBtn = qs('[data-source-upload]', box);
  const clearBtn = qs('[data-source-clear]', box);
  const meta = qs('[data-source-meta]', box);
  const note = qs('[data-source-note]', box);
  const maxChars = (state.limits && state.limits.max_source_chars) || 16000;

  function refresh() {
    const len = ta.value.length;
    meta.textContent = `${len.toLocaleString()} / 60,000 characters`;
    meta.classList.toggle('warn', len > maxChars);
    clearBtn.hidden = len === 0;
    if (len > maxChars) {
      note.textContent = `Study material is longer than the AI limit — only the first ${maxChars.toLocaleString()} characters will be sent to Gemini.`;
      note.style.color = 'var(--amber)';
    } else {
      note.textContent = '';
      note.style.color = '';
    }
  }
  ta.addEventListener('input', refresh);
  clearBtn.addEventListener('click', () => { ta.value = ''; refresh(); ta.focus(); });
  uploadBtn.addEventListener('click', () => fileInput.click());
  fileInput.addEventListener('change', async () => {
    const file = fileInput.files && fileInput.files[0];
    fileInput.value = '';
    if (!file) return;
    if (file.size > 5 * 1024 * 1024) { toast('The file is too large. The maximum size is 5 MB.', 'error'); return; }
    const fd = new FormData();
    fd.append('file', file);
    setLoading(uploadBtn, true, 'Reading file…');
    note.style.color = '';
    note.textContent = '';
    try {
      const data = await api('/extract-text', { method: 'POST', form: fd });
      ta.value = data.text;
      refresh();
      toast(`Extracted ${Number(data.chars).toLocaleString()} characters from ${data.filename}`, 'success');
      if (data.truncated) {
        note.style.color = 'var(--amber)';
        note.textContent = 'The file contained more text than the 60,000 character limit; the remainder was trimmed.';
      }
    } catch (err) {
      toastError(err);
      note.style.color = 'var(--red)';
      note.textContent = err && err.message ? err.message : 'The file could not be read.';
    } finally {
      setLoading(uploadBtn, false);
      if (!uploadBtn.dataset.originalHtml) {
        // setLoading restores the original markup; keep label text consistent after an error state.
      }
    }
  });
  refresh();
  return {
    getText: () => ta.value.trim(),
    setText(v) { ta.value = v || ''; refresh(); },
    clear() { ta.value = ''; refresh(); },
  };
}

/* ---------------- question cards ---------------- */
export function questionCardHtml(q, { number = null, showAnswers = true, actionsHtml = '', exam = false } = {}) {
  const n = number !== null ? number : (q.number || '');
  const type = q.question_type || 'mcq';
  const options = Array.isArray(q.options) ? q.options : [];
  const correctIndex = q.correct_index !== undefined && q.correct_index !== null ? q.correct_index : q.correct_option;
  const answer = q.answer || q.model_answer || '';
  const keyPoints = Array.isArray(q.key_points) ? q.key_points : [];
  const marks = q.marks;
  let body = '';
  if (type === 'mcq') {
    body += `<div class="q-options">${options.map((opt, i) => {
      const isCorrect = showAnswers && i === correctIndex;
      return `<div class="q-option ${isCorrect ? 'correct' : ''}">
        <span class="opt-letter">${LETTERS[i] || i + 1}</span>
        <span class="grow wrap">${esc(opt)}</span>
        ${isCorrect ? `<span class="opt-check text-green">${icon('check', 16)}</span>` : ''}
      </div>`;
    }).join('')}</div>`;
  }
  if (showAnswers) {
    if (type !== 'mcq' && answer) {
      body += `<div class="q-answer"><h5>${type === 'short' ? 'Suggested answer' : 'Model answer'}</h5><div class="pre">${esc(answer)}</div></div>`;
    }
    if (type !== 'mcq' && keyPoints.length) {
      body += `<div class="q-answer"><h5>Key points</h5><ul class="q-kp">${keyPoints.map((k) => `<li><span class="wrap">${esc(k)}</span></li>`).join('')}</ul></div>`;
    }
    if (q.explanation) {
      body += `<div class="q-answer explain"><h5>Explanation</h5><div class="pre">${esc(q.explanation)}</div></div>`;
    }
  }
  return `<article class="q-card" data-qcard="${esc(n)}">
    <div class="q-head">
      <span class="q-num">${esc(n)}</span>
      ${typeBadge(type)}
      ${q.bloom_level ? bloomBadge(q.bloom_level) : ''}
      ${q.difficulty ? diffBadge(q.difficulty) : ''}
      ${marks !== undefined && marks !== null ? `<span class="q-marks">${esc(marks)} ${Number(marks) === 1 ? 'mark' : 'marks'}</span>` : ''}
      ${actionsHtml}
    </div>
    <div class="q-text">${esc(q.question || q.question_text || '')}</div>
    ${body}
  </article>`;
}

export function summaryBarsHtml(summary) {
  const bloom = (summary && summary.bloom_distribution) || {};
  const maxB = Math.max(1, ...Object.values(bloom));
  return `<div class="stack-sm">${BLOOM.map((b) => {
    const v = bloom[b.key] || 0;
    return `<div class="bar-row"><span class="bar-label">${esc(b.key)}</span><span class="bar-track"><span class="bar-fill" style="width:${(v / maxB) * 100}%"></span></span><span class="bar-val">${v}</span></div>`;
  }).join('')}</div>`;
}

/* ---------------- exports ---------------- */
export async function downloadQuestionSet(setId, fmt, includeAnswers = true) {
  const fallback = `nunmathi-set-${setId}.${fmt}`;
  const name = await apiDownload(`/question-sets/${setId}/export?format=${encodeURIComponent(fmt)}&answers=${includeAnswers ? 1 : 0}`, fallback);
  toast(`Downloaded ${name}`, 'success');
  return name;
}

export function exportMenuItems(setId, includeAnswers = true) {
  return [
    { label: 'PDF — question paper', icon: 'file', id: 'export-pdf-paper', hint: '', onClick: () => downloadQuestionSet(setId, 'pdf', false).catch(toastError) },
    { label: 'PDF — with answer key', icon: 'file', onClick: () => downloadQuestionSet(setId, 'pdf', true).catch(toastError) },
    { label: 'DOCX — with answer key', icon: 'file', onClick: () => downloadQuestionSet(setId, 'docx', true).catch(toastError) },
    { label: 'DOCX — question paper', icon: 'file', onClick: () => downloadQuestionSet(setId, 'docx', false).catch(toastError) },
    { label: 'Plain text (.txt)', icon: 'file', onClick: () => downloadQuestionSet(setId, 'txt', true).catch(toastError) },
    { label: 'JSON data (.json)', icon: 'file', onClick: () => downloadQuestionSet(setId, 'json', true).catch(toastError) },
  ];
}
