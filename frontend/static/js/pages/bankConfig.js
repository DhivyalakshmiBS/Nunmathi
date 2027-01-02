// Reusable "question bank configuration" panel: scope, categories, Bloom, difficulty, source.
// Used by the student Question Bank generator and by the staff assessment AI draft panel.
import { icon } from '../icons.js';
import { esc, qs, toast } from '../ui.js';
import { distEditorHtml, mountDistEditor, sourceHtml, mountSource } from '../components.js';

export const BANK_LIMITS = {
  maxQuestions: 50, maxCategories: 8, maxCountPerCategory: 40, maxMarksPerQuestion: 100, maxTotalMarks: 1000,
};

const TYPE_LABELS = { mcq: 'MCQ', short: 'Short answer', long: 'Long answer' };

function defaultCategories() {
  return [
    { question_type: 'mcq', marks_per_question: 1, count: 5 },
    { question_type: 'short', marks_per_question: 2, count: 3 },
    { question_type: 'long', marks_per_question: 10, count: 1 },
  ];
}

export function bankConfigHtml(prefix) {
  return `<div class="stack-lg" data-bank="${prefix}">
    <section class="form-section">
      <div class="form-section-head">
        <div class="grow">
          <h3>Topic &amp; scope</h3>
          <p>Tell NUNMATHI what the questions should be about.</p>
        </div>
      </div>
      <div class="form-grid">
        <div class="field" data-field="subject">
          <label for="${prefix}-subject">Subject</label>
          <input id="${prefix}-subject" name="${prefix}-subject" class="input" type="text" maxlength="100" placeholder="e.g. Chemistry" autocomplete="off" />
          <div class="error-text"></div>
        </div>
        <div class="field" data-field="topic">
          <label for="${prefix}-topic">Topic</label>
          <input id="${prefix}-topic" name="${prefix}-topic" class="input" type="text" maxlength="120" placeholder="e.g. Periodic Trends" autocomplete="off" />
          <div class="error-text"></div>
        </div>
        <div class="field" data-field="unit">
          <label for="${prefix}-unit">Unit <span class="optional">(optional)</span></label>
          <input id="${prefix}-unit" name="${prefix}-unit" class="input" type="text" maxlength="100" placeholder="e.g. Unit 3" autocomplete="off" />
          <div class="error-text"></div>
        </div>
        <div class="field" data-field="subtopic">
          <label for="${prefix}-subtopic">Subtopic <span class="optional">(optional)</span></label>
          <input id="${prefix}-subtopic" name="${prefix}-subtopic" class="input" type="text" maxlength="120" placeholder="e.g. Ionisation energy" autocomplete="off" />
          <div class="error-text"></div>
        </div>
      </div>
    </section>

    <section class="form-section">
      <div class="form-section-head">
        <div class="grow">
          <h3>Question categories</h3>
          <p>Mix question types, marks and counts. Totals update live.</p>
        </div>
      </div>
      <div class="stack-sm">
        <div class="cat-list" data-cat-list></div>
        <div class="spread">
          <button type="button" class="btn btn-sm btn-soft" data-cat-add>${icon('plus', 15)}<span>Add category</span></button>
          <span class="hint" data-cat-note></span>
        </div>
        <div class="cat-totals" data-cat-totals></div>
      </div>
    </section>

    <section class="form-section">
      <div class="form-section-head">
        <div class="grow">
          <h3>Bloom's Taxonomy distribution</h3>
          <p>Choose which thinking levels to target and how many questions each gets.</p>
        </div>
      </div>
      ${distEditorHtml('bloom')}
    </section>

    <section class="form-section">
      <div class="form-section-head">
        <div class="grow">
          <h3>Difficulty distribution</h3>
          <p>Set easy, medium and hard counts independently of Bloom's levels.</p>
        </div>
      </div>
      ${distEditorHtml('difficulty')}
    </section>

    <section class="form-section">
      <div class="form-section-head">
        <div class="grow">
          <h3>Study material <span class="muted" style="font-weight:500">(optional)</span></h3>
          <p>Paste notes or upload a PDF, DOCX, TXT or MD file to ground the questions in your material.</p>
        </div>
      </div>
      ${sourceHtml(prefix)}
    </section>
  </div>`;
}

/**
 * Mount the bank configuration panel inside `root`.
 * Returns a controller with validation + payload helpers.
 */
export function mountBankConfig(root, prefix, { initial = {}, compact = false } = {}) {
  const panel = qs(`[data-bank="${prefix}"]`, root);
  const listEl = qs('[data-cat-list]', panel);
  const totalsEl = qs('[data-cat-totals]', panel);
  const addBtn = qs('[data-cat-add]', panel);
  const noteEl = qs('[data-cat-note]', panel);

  let categories = (Array.isArray(initial.categories) && initial.categories.length
    ? initial.categories.map((c) => ({ question_type: c.question_type || 'mcq', marks_per_question: Number(c.marks_per_question) || 1, count: Number(c.count) || 1 }))
    : defaultCategories()).slice(0, BANK_LIMITS.maxCategories);

  const field = (name) => qs(`[name="${prefix}-${name}"]`, panel);
  field('subject').value = initial.subject || '';
  field('topic').value = initial.topic || '';
  field('unit').value = initial.unit || '';
  field('subtopic').value = initial.subtopic || '';

  const bloom = mountDistEditor(panel, 'bloom', { total: totalQuestions() });
  const diff = mountDistEditor(panel, 'difficulty', { total: totalQuestions() });
  const source = mountSource(panel, prefix);
  if (initial.source_material) source.setText(initial.source_material);

  function totalQuestions() { return categories.reduce((acc, c) => acc + (Number(c.count) || 0), 0); }
  function totalMarks() { return categories.reduce((acc, c) => acc + (Number(c.count) || 0) * (Number(c.marks_per_question) || 0), 0); }

  function rowHtml(c, i) {
    return `<div class="cat-row" data-cat-row="${i}">
      <span class="cat-idx">${i + 1}</span>
      <div class="field cat-field-type" data-field="cat-type">
        <label for="${prefix}-cat-type-${i}">Question type</label>
        <select id="${prefix}-cat-type-${i}" class="select select-sm" data-cat="${i}" data-prop="question_type" aria-label="Category ${i + 1} question type">
          ${Object.keys(TYPE_LABELS).map((t) => `<option value="${t}" ${c.question_type === t ? 'selected' : ''}>${TYPE_LABELS[t]}</option>`).join('')}
        </select>
      </div>
      <div class="field cat-field-marks">
        <label for="${prefix}-cat-marks-${i}">Marks each</label>
        <input id="${prefix}-cat-marks-${i}" class="input input-sm" type="number" min="1" max="${BANK_LIMITS.maxMarksPerQuestion}" step="1" value="${esc(c.marks_per_question)}" data-cat="${i}" data-prop="marks_per_question" inputmode="numeric" />
      </div>
      <div class="field cat-field-count">
        <label for="${prefix}-cat-count-${i}">Questions</label>
        <input id="${prefix}-cat-count-${i}" class="input input-sm" type="number" min="1" max="${BANK_LIMITS.maxCountPerCategory}" step="1" value="${esc(c.count)}" data-cat="${i}" data-prop="count" inputmode="numeric" />
      </div>
      <span class="cat-subtotal" data-cat-subtotal="${i}">${esc((Number(c.count) || 0) * (Number(c.marks_per_question) || 0))} marks</span>
      <button type="button" class="icon-btn btn-danger cat-remove" data-cat-remove="${i}" aria-label="Remove category ${i + 1}" title="Remove category" ${categories.length <= 1 ? 'disabled' : ''}>${icon('trash', 16)}</button>
    </div>`;
  }

  function renderCats() {
    listEl.innerHTML = categories.map(rowHtml).join('');
    addBtn.disabled = categories.length >= BANK_LIMITS.maxCategories;
    noteEl.textContent = `Up to ${BANK_LIMITS.maxCategories} categories · ${BANK_LIMITS.maxCountPerCategory} questions per category · ${BANK_LIMITS.maxQuestions} questions and ${BANK_LIMITS.maxTotalMarks} marks in total.`;
  }

  function refreshTotals(syncEditors = false) {
    const tq = totalQuestions();
    const tm = totalMarks();
    if (syncEditors) { bloom.setTotal(Math.max(1, tq)); diff.setTotal(Math.max(1, tq)); }
    categories.forEach((c, i) => {
      const sub = qs(`[data-cat-subtotal="${i}"]`, listEl);
      if (sub) sub.textContent = `${(Number(c.count) || 0) * (Number(c.marks_per_question) || 0)} marks`;
    });
    const overQ = tq > BANK_LIMITS.maxQuestions;
    const overM = tm > BANK_LIMITS.maxTotalMarks;
    totalsEl.innerHTML = `
      <span class="${overQ ? 'over' : ''}">Questions <strong>${tq}</strong> / ${BANK_LIMITS.maxQuestions}</span>
      <span class="${overM ? 'over' : ''}">Total marks <strong>${tm}</strong> / ${BANK_LIMITS.maxTotalMarks}</span>
      <span>Categories <strong>${categories.length}</strong> / ${BANK_LIMITS.maxCategories}</span>`;
  }

  listEl.addEventListener('input', (e) => {
    const t = e.target;
    if (!t.dataset || t.dataset.cat === undefined) return;
    const i = Number(t.dataset.cat);
    const prop = t.dataset.prop;
    if (!categories[i]) return;
    if (prop === 'question_type') { categories[i].question_type = t.value; return; }
    let v = parseInt(t.value, 10);
    if (isNaN(v)) v = 0;
    categories[i][prop] = v;
    refreshTotals(prop === 'count');
  });
  listEl.addEventListener('change', (e) => {
    const t = e.target;
    if (t.dataset && t.dataset.prop === 'question_type' && categories[Number(t.dataset.cat)]) {
      categories[Number(t.dataset.cat)].question_type = t.value;
    }
  });
  listEl.addEventListener('click', (e) => {
    const btn = e.target.closest('[data-cat-remove]');
    if (!btn) return;
    const i = Number(btn.dataset.catRemove);
    if (categories.length <= 1) { toast('A question bank needs at least one category.', 'info'); return; }
    categories.splice(i, 1);
    renderCats();
    refreshTotals(true);
  });
  addBtn.addEventListener('click', () => {
    if (categories.length >= BANK_LIMITS.maxCategories) { toast(`A question bank can have at most ${BANK_LIMITS.maxCategories} categories.`, 'info'); return; }
    const last = categories[categories.length - 1];
    categories.push({ question_type: last ? last.question_type : 'mcq', marks_per_question: last ? last.marks_per_question : 1, count: 1 });
    renderCats();
    refreshTotals(true);
  });

  renderCats();
  refreshTotals();

  function getPayload() {
    return {
      subject: field('subject').value.trim(),
      topic: field('topic').value.trim(),
      unit: field('unit').value.trim(),
      subtopic: field('subtopic').value.trim(),
      categories: categories.map((c) => ({
        question_type: c.question_type,
        marks_per_question: Number(c.marks_per_question),
        count: Number(c.count),
      })),
      bloom: bloom.getDistribution(),
      difficulty: diff.getDistribution(),
      source_material: source.getText(),
    };
  }

  /** Client-side validation mirroring the server's rules. Returns an array of messages. */
  function validate() {
    const errors = [];
    const subject = field('subject').value.trim();
    const topic = field('topic').value.trim();
    if (!subject) errors.push('Subject is required.');
    else if (subject.length > 100) errors.push('Subject must be at most 100 characters.');
    if (!topic) errors.push('Topic is required.');
    else if (topic.length > 120) errors.push('Topic must be at most 120 characters.');
    if (field('unit').value.trim().length > 100) errors.push('Unit must be at most 100 characters.');
    if (field('subtopic').value.trim().length > 120) errors.push('Subtopic must be at most 120 characters.');
    if (!categories.length) errors.push('Add at least one question category.');
    if (categories.length > BANK_LIMITS.maxCategories) errors.push(`A question bank can have at most ${BANK_LIMITS.maxCategories} categories.`);
    categories.forEach((c, i) => {
      const n = i + 1;
      if (!['mcq', 'short', 'long'].includes(c.question_type)) errors.push(`Category ${n}: choose a valid question type.`);
      if (!Number.isInteger(c.marks_per_question) || c.marks_per_question < 1 || c.marks_per_question > 100) errors.push(`Category ${n}: marks per question must be a whole number from 1 to 100.`);
      if (!Number.isInteger(c.count) || c.count < 1 || c.count > BANK_LIMITS.maxCountPerCategory) errors.push(`Category ${n}: number of questions must be a whole number from 1 to ${BANK_LIMITS.maxCountPerCategory}.`);
    });
    const tq = totalQuestions();
    if (tq < 1) errors.push('Add at least one question.');
    if (tq > BANK_LIMITS.maxQuestions) errors.push(`A question bank can contain at most ${BANK_LIMITS.maxQuestions} questions (your categories add up to ${tq}).`);
    if (totalMarks() > BANK_LIMITS.maxTotalMarks) errors.push(`Total marks cannot exceed ${BANK_LIMITS.maxTotalMarks} (currently ${totalMarks()}).`);
    if (!bloom.isValid()) {
      errors.push(bloom.sum() === tq
        ? 'Enable at least one Bloom\'s level.'
        : `Bloom's distribution must add up to exactly ${tq} question(s) — it currently adds up to ${bloom.sum()}. Use "Auto-balance" or adjust the counts.`);
    }
    if (!diff.isValid()) {
      errors.push(diff.sum() === tq
        ? 'Enable at least one difficulty level.'
        : `Difficulty distribution must add up to exactly ${tq} question(s) — it currently adds up to ${diff.sum()}. Use "Auto-balance" or adjust the counts.`);
    }
    return errors;
  }

  return {
    getPayload,
    validate,
    getMeta: () => ({ subject: field('subject').value.trim(), topic: field('topic').value.trim(), totalQuestions: totalQuestions(), totalMarks: totalMarks() }),
    refreshTotals,
  };
}
