// Full-page viewer for a generated question set (generator result, saved content, history, detail route).
import { api } from '../api.js';
import { icon } from '../icons.js';
import { esc, fmtDateTime, toast, toastError, confirmDialog, promptDialog, openMenu, qs, setLoading } from '../ui.js';
import {
  questionCardHtml, summaryBarsHtml, exportMenuItems, kindBadge, KIND_META, BLOOM, DIFFICULTY,
} from '../components.js';

function diffBarsHtml(summary) {
  const dist = (summary && summary.difficulty_distribution) || {};
  const max = Math.max(1, ...Object.values(dist), 1);
  const cls = { easy: 'green', medium: 'amber', hard: 'red' };
  return `<div class="stack-sm">${DIFFICULTY.map((d) => {
    const v = dist[d.key] || 0;
    const label = d.key.charAt(0).toUpperCase() + d.key.slice(1);
    return `<div class="bar-row"><span class="bar-label">${label}</span><span class="bar-track"><span class="bar-fill" style="width:${(v / max) * 100}%;${d.key === 'easy' ? 'background:linear-gradient(90deg,#10b981,#34d399)' : d.key === 'medium' ? 'background:linear-gradient(90deg,#f59e0b,#fbbf24)' : 'background:linear-gradient(90deg,#e11d48,#fb7185)'}"></span></span><span class="bar-val">${v}</span></div>`;
  }).join('')}</div>`;
}

/**
 * Render a question set page into root. Returns an object with { getSet }.
 * opts: { backLabel, onBack, onUpdated, onRegenerated, onDeleted, showAnswers }
 */
export function renderSetPage(root, initialSet, opts = {}) {
  let set = initialSet;
  let showAnswers = opts.showAnswers === undefined ? true : !!opts.showAnswers;
  const backLabel = opts.backLabel || 'Back';

  function summary() {
    return (set.content && set.content.summary) || {};
  }
  function questions() {
    return (set.content && set.content.questions) || [];
  }

  function pageHtml() {
    const sum = summary();
    const qsList = questions();
    const bloomDist = sum.bloom_distribution || {};
    const levelsUsed = Object.values(bloomDist).filter((v) => v > 0).length;
    const typeCount = Object.keys(sum.type_distribution || {}).length;
    const metaBits = [set.subject, set.topic, set.subtopic, set.unit].filter(Boolean).map(esc).join(' · ');
    const questionsHtml = qsList.map((q, i) => questionCardHtml(q, { number: q.number || i + 1, showAnswers })).join('');
    return `<div class="page">
      <div class="row" style="margin-bottom:14px">
        <button type="button" class="btn btn-ghost btn-sm" data-action="back">${icon('arrowLeft', 16)}<span>${esc(backLabel)}</span></button>
      </div>
      <div class="set-layout">
        <div class="stack-lg">
          <section class="set-hero">
            <div class="row-tight">
              ${kindBadge(set.kind)}
              <span class="badge badge-green">${icon('check', 12)} Distribution verified</span>
              ${set.is_saved ? `<span class="badge badge-amber">${icon('saved', 12)} Saved</span>` : ''}
            </div>
            <h1 data-set-title>${esc(set.title)}</h1>
            <div class="set-hero-meta">${metaBits || 'General'}${metaBits ? ' · ' : ''}Created ${esc(fmtDateTime(set.created_at))}</div>
            <div class="set-stats">
              <div class="set-stat"><strong>${esc(sum.total_questions ?? qsList.length)}</strong><span>Questions</span></div>
              <div class="set-stat"><strong>${esc(sum.total_marks ?? '—')}</strong><span>Total marks</span></div>
              <div class="set-stat"><strong>${esc(levelsUsed)} / 6</strong><span>Bloom levels</span></div>
              <div class="set-stat"><strong>${esc(typeCount)}</strong><span>Question types</span></div>
            </div>
            <div class="action-bar" style="margin-top:18px">
              <button type="button" class="btn ${set.is_saved ? 'btn-soft' : 'btn-primary'}" data-action="toggle-save">${icon('saved', 16)}<span>${set.is_saved ? 'Saved — click to remove' : 'Save this set'}</span></button>
              <button type="button" class="btn btn-outline" data-action="download">${icon('download', 16)}<span>Download</span>${icon('chevronDown', 14)}</button>
              <button type="button" class="btn btn-outline" data-action="regenerate">${icon('refresh', 16)}<span>Regenerate</span></button>
              <button type="button" class="btn btn-outline" data-action="rename">${icon('edit', 16)}<span>Rename</span></button>
              <button type="button" class="btn btn-danger" data-action="delete">${icon('trash', 16)}<span>Delete</span></button>
            </div>
          </section>

          <div class="spread">
            <h2>Questions <span class="muted" style="font-weight:600">(${esc(qsList.length)})</span></h2>
            <label class="switch" title="Show or hide correct answers, model answers and explanations">
              <input type="checkbox" data-set-answers ${showAnswers ? 'checked' : ''} />
              <span class="switch-track"></span><span class="switch-text">Show answer key</span>
            </label>
          </div>
          <div class="stack-sm" data-set-questions>${questionsHtml || '<div class="card card-pad"><p class="muted">This set has no questions.</p></div>'}</div>
        </div>

        <aside class="set-side">
          <div class="side-card">
            <h4>Bloom's coverage</h4>
            ${summaryBarsHtml(sum)}
          </div>
          <div class="side-card">
            <h4>Difficulty mix</h4>
            ${diffBarsHtml(sum)}
          </div>
          <div class="side-card">
            <h4>Details</h4>
            <div class="meta-list">
              <div class="spread"><span class="k">Kind</span><span class="v">${esc((KIND_META[set.kind] || {}).label || set.kind)}</span></div>
              <div class="spread"><span class="k">Subject</span><span class="v">${esc(set.subject || '—')}</span></div>
              <div class="spread"><span class="k">Topic</span><span class="v">${esc(set.topic || '—')}</span></div>
              ${set.subtopic ? `<div class="spread"><span class="k">Subtopic</span><span class="v">${esc(set.subtopic)}</span></div>` : ''}
              ${set.unit ? `<div class="spread"><span class="k">Unit</span><span class="v">${esc(set.unit)}</span></div>` : ''}
              <div class="spread"><span class="k">Created</span><span class="v">${esc(fmtDateTime(set.created_at))}</span></div>
              <div class="spread"><span class="k">Updated</span><span class="v">${esc(fmtDateTime(set.updated_at))}</span></div>
            </div>
          </div>
          <div class="side-card">
            <h4>Good to know</h4>
            <p class="muted small">Regenerate writes a brand-new set from the same configuration and keeps this one in your history. Downloads are available as PDF, DOCX, TXT and JSON — with or without the answer key.</p>
          </div>
        </aside>
      </div>
    </div>`;
  }

  function paint(keepScroll = false) {
    const y = window.scrollY;
    root.innerHTML = pageHtml();
    wire();
    if (keepScroll) window.scrollTo(0, y);
  }

  function setUpdated(newSet) {
    set = newSet;
    if (typeof opts.onUpdated === 'function') opts.onUpdated(set);
  }

  function wire() {
    const q = (sel) => qs(sel, root);
    q('[data-action="back"]').addEventListener('click', () => { if (opts.onBack) opts.onBack(); });
    q('[data-action="toggle-save"]').addEventListener('click', async (e) => {
      const btn = e.currentTarget;
      setLoading(btn, true);
      try {
        const data = await api(`/question-sets/${set.id}`, { method: 'PATCH', body: { is_saved: !set.is_saved } });
        setUpdated(data.question_set);
        toast(set.is_saved ? 'Saved to My Saved Content.' : 'Removed from My Saved Content.', 'success');
        paint(true);
      } catch (err) { setLoading(btn, false); toastError(err); }
    });
    q('[data-action="download"]').addEventListener('click', (e) => {
      openMenu(e.currentTarget, exportMenuItems(set.id), { align: 'right', width: 240 });
    });
    q('[data-action="regenerate"]').addEventListener('click', async (e) => {
      const btn = e.currentTarget;
      const ok = await confirmDialog({
        title: 'Regenerate this set?',
        message: 'Gemini will write a brand-new set with the same topic, question types, marks, Bloom\'s and difficulty settings. This set stays in your history.',
        confirmLabel: 'Regenerate', iconName: 'refresh',
      });
      if (!ok) return;
      setLoading(btn, true, 'Regenerating…');
      try {
        const data = await api(`/question-sets/${set.id}/regenerate`, { method: 'POST', body: {} });
        toast('A fresh set has been generated.', 'success');
        if (opts.onRegenerated) opts.onRegenerated(data.question_set, set);
      } catch (err) { setLoading(btn, false); toastError(err); }
    });
    q('[data-action="rename"]').addEventListener('click', async () => {
      const title = await promptDialog({ title: 'Rename question set', label: 'Title', value: set.title, confirmLabel: 'Save title', maxLength: 160 });
      if (title === null || title === set.title) return;
      try {
        const data = await api(`/question-sets/${set.id}`, { method: 'PATCH', body: { title } });
        setUpdated(data.question_set);
        toast('Title updated.', 'success');
        paint(true);
      } catch (err) { toastError(err); }
    });
    q('[data-action="delete"]').addEventListener('click', async () => {
      const ok = await confirmDialog({
        title: 'Delete this question set?',
        message: `“${esc(set.title)}” will be permanently removed from your history and saved content. This cannot be undone.`,
        confirmLabel: 'Delete forever', danger: true, iconName: 'trash',
      });
      if (!ok) return;
      try {
        await api(`/question-sets/${set.id}`, { method: 'DELETE' });
        toast('Question set deleted.', 'success');
        if (opts.onDeleted) opts.onDeleted(set);
      } catch (err) { toastError(err); }
    });
    q('[data-set-answers]').addEventListener('change', (e) => {
      showAnswers = e.target.checked;
      const list = q('[data-set-questions]');
      const qsList = questions();
      list.innerHTML = qsList.map((item, i) => questionCardHtml(item, { number: item.number || i + 1, showAnswers })).join('');
    });
  }

  paint();
  return { getSet: () => set };
}
