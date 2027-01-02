// Visual learning: AI flowchart / mind-map generation, diagram library and editor host.
import { api } from '../api.js';
import { state } from '../store.js';
import { icon } from '../icons.js';
import {
  esc, qs, qsa, toast, toastError, loadingHtml, confirmDialog, setLoading, showFormError, markFieldError, clearFieldErrors, timeAgo,
} from '../ui.js';
import { sourceHtml, mountSource } from '../components.js';
import { mountEditor } from '../diagram/editor.js';
import { thumbnailSvg } from '../diagram/render.js';

const KIND_META = {
  flowchart: {
    label: 'Flowchart', icon: 'flow', title: 'Flowchart',
    desc: 'Step-by-step processes with decisions, branches and clear arrows.',
    placeholder: 'Explain the process to map out. Include the main steps, decision points and outcomes you want shown.',
    submit: 'Generate flowchart', orb: 'flowchart',
  },
  mindmap: {
    label: 'Mind map', icon: 'mindmap', title: 'Mind map',
    desc: 'A central idea with radiating branches for concepts, causes and examples.',
    placeholder: 'Describe the central idea and the branches you want to explore — key concepts, causes, effects, examples or sub-topics.',
    submit: 'Generate mind map', orb: 'mind map',
  },
};

const memory = { kind: 'flowchart', topic: '', subject: '', content: '' };
let libraryToken = 0;

function basePath() {
  return state.user && state.user.role === 'staff' ? '/staff/visual' : '/student/visual';
}

function aiWarningHtml() {
  if (state.ai && state.ai.configured === false) {
    return `<div class="form-note warn">${icon('alert', 16)}<div><strong>AI is not configured on this server.</strong> Diagram generation needs a <span class="mono">GEMINI_API_KEY</span> in the server's <span class="mono">.env</span> file. You can still fill in the form, but requests will fail until an administrator configures the key.</div></div>`;
  }
  return '';
}

/* ================================================================== */
/* Router entry points                                                */
/* ================================================================== */
export async function visualPage(root, ctx) {
  const isStaff = state.user && state.user.role === 'staff';
  const base = basePath();
  ctx.setTitle('Visual Learning');
  const id = ctx.query.diagram ? Number(ctx.query.diagram) : null;
  if (ctx.query.tab && KIND_META[ctx.query.tab]) memory.kind = ctx.query.tab;

  if (id) {
    const fromSaved = isStaff && ctx.query.from === 'saved';
    const backPath = fromSaved ? '/staff/saved-diagrams' : base;
    const backLabel = fromSaved ? 'Saved Diagrams' : 'Visual Learning';
    const currentFull = `${base}?diagram=${id}${fromSaved ? '&from=saved' : ''}`;
    root.innerHTML = `<div class="page">${loadingHtml('Opening your diagram…')}</div>`;
    const stale = () => !!(ctx.isStale && ctx.isStale());
    let diagram;
    try {
      const data = await api(`/diagrams/${id}`);
      diagram = data.diagram;
    } catch (err) {
      if (stale()) return undefined;
      const notFound = err && err.status === 404;
      root.innerHTML = `<div class="page page-narrow"><div class="card card-pad"><div class="empty">
        <div class="empty-icon">${icon(notFound ? 'search' : 'alert', 26)}</div>
        <h3>${notFound ? 'Diagram not found' : 'Could not open this diagram'}</h3>
        <p>${esc(notFound ? 'This diagram does not exist or was deleted.' : (err.message || 'Please try again.'))}</p>
        <div class="row-tight" style="justify-content:center">
          <a class="btn btn-outline" href="#${esc(backPath)}">${icon('arrowLeft', 16)}<span>${esc(backLabel)}</span></a>
          ${notFound ? '' : `<button type="button" class="btn btn-primary" data-action="retry-open"><span>Try again</span></button>`}
        </div>
      </div></div></div>`;
      const retry = root.querySelector('[data-action="retry-open"]');
      if (retry) retry.addEventListener('click', () => ctx.navigate(currentFull, { replace: true }));
      return undefined;
    }
    if (stale()) return undefined; // user navigated away while the diagram was loading
    ctx.setTitle('Diagram Editor');
    return mountEditor(root, { diagram, backPath, backLabel });
  }

  renderVisualHome(root, ctx, { base, isStaff });
  return undefined;
}

export async function savedDiagramsPage(root, ctx) {
  ctx.setTitle('Saved Diagrams');
  const base = basePath();
  root.innerHTML = `<div class="page stack-lg">
    <div class="page-head">
      <div>
        <div class="page-eyebrow">Visual Learning</div>
        <h1>Saved Diagrams</h1>
        <p class="page-sub">Flowcharts and mind maps you have saved. Open one to edit it, re-export it, or remove it from your library.</p>
      </div>
      <div class="row-tight">
        <a class="btn btn-primary btn-sm" href="#${base}">${icon('sparkles', 15)}<span>Generate a diagram</span></a>
      </div>
    </div>
    <div data-library></div>
  </div>`;
  const libEl = qs('[data-library]', root);
  await loadLibraryInto(libEl, { savedOnly: true, base, fromSaved: true, emptyTitle: 'No saved diagrams yet', emptyText: 'Generate a flowchart or mind map, then press <strong>Save diagram</strong> in the editor to keep it here.', emptyAction: true });
}

/* ================================================================== */
/* Visual learning home (generate + library)                           */
/* ================================================================== */
function renderVisualHome(root, ctx, { base, isStaff }) {
  const kind = KIND_META[memory.kind] ? memory.kind : 'flowchart';
  const meta = KIND_META[kind];
  const libraryLimit = 12;

  root.innerHTML = `<div class="page stack-lg">
    <div class="page-head">
      <div>
        <div class="page-eyebrow">Visual Learning</div>
        <h1>Visual Learning</h1>
        <p class="page-sub">Turn a topic or your own notes into a clear flowchart or mind map with Gemini, then fine-tune the layout, colours and wording in the editor before exporting.</p>
      </div>
      <div class="row-tight">
        ${isStaff ? `<a class="btn btn-outline btn-sm" href="#/staff/saved-diagrams">${icon('saved', 15)}<span>Saved diagrams</span></a>` : `<a class="btn btn-outline btn-sm" href="#/student/saved">${icon('saved', 15)}<span>My saved content</span></a>`}
      </div>
    </div>

    <div class="gen-layout">
      <div class="stack-lg">
        <form id="visual-form" class="stack-lg" novalidate autocomplete="off">
          <div data-error-slot></div>
          ${aiWarningHtml()}

          <section class="form-section">
            <div class="form-section-head">
              <span class="step-num">1</span>
              <div class="grow"><h3>What would you like to create?</h3><p>Choose a flowchart for processes and decisions, or a mind map for ideas and relationships.</p></div>
            </div>
            <div class="kind-row" role="radiogroup" aria-label="Diagram type">
              ${Object.entries(KIND_META).map(([key, km]) => `
                <button type="button" class="kind-card${key === kind ? ' active' : ''}" data-kind="${key}" role="radio" aria-checked="${key === kind ? 'true' : 'false'}">
                  <span class="kind-icon">${icon(km.icon, 21)}</span>
                  <span><strong>${esc(km.label)}</strong><small>${esc(km.desc)}</small></span>
                </button>`).join('')}
            </div>
          </section>

          <section class="form-section">
            <div class="form-section-head">
              <span class="step-num">2</span>
              <div class="grow"><h3>Topic &amp; focus</h3><p>Tell NUNMATHI what the diagram should explain.</p></div>
            </div>
            <div class="form-grid">
              <div class="field" data-field="subject">
                <label for="vis-subject">Subject <span class="optional">(optional)</span></label>
                <input id="vis-subject" name="subject" class="input" type="text" maxlength="100" placeholder="e.g. Biology" value="${esc(memory.subject)}" autocomplete="off" />
                <div class="error-text"></div>
              </div>
              <div class="field" data-field="topic">
                <label for="vis-topic">Topic</label>
                <input id="vis-topic" name="topic" class="input" type="text" maxlength="150" placeholder="e.g. The water cycle" value="${esc(memory.topic)}" autocomplete="off" />
                <div class="error-text"></div>
              </div>
              <div class="field full" data-field="content">
                <label for="vis-content">Description or notes <span class="optional">(optional)</span></label>
                <textarea id="vis-content" name="content" class="textarea" rows="3" maxlength="8000" placeholder="${esc(MIND_PLACEHOLDERS[kind] || meta.placeholder)}">${esc(memory.content)}</textarea>
                <div class="hint">Add the key points, steps, examples or branch names you want included. Leave empty to let Gemini structure the topic for you.</div>
                <div class="error-text"></div>
              </div>
            </div>
          </section>

          <section class="form-section">
            <div class="form-section-head">
              <span class="step-num">3</span>
              <div class="grow"><h3>Study material <span class="muted" style="font-weight:500">(optional)</span></h3><p>Paste notes or upload a PDF, DOCX, TXT or MD file. When provided, the diagram is grounded in this material.</p></div>
            </div>
            ${sourceHtml('vis')}
          </section>

          <div class="spread">
            <button type="button" class="btn btn-ghost" id="vis-reset">${icon('undo', 16)}<span>Reset form</span></button>
            <button type="submit" class="btn btn-primary btn-lg" id="vis-submit">${icon('sparkles', 18)}<span data-submit-label>${esc(meta.submit)}</span></button>
          </div>
        </form>

        <section class="stack-md" data-library-section>
          <div class="spread">
            <div>
              <h2>Your diagrams</h2>
              <p class="muted small" style="margin-top:2px">Recently updated flowcharts and mind maps. Open one to keep editing.</p>
            </div>
            ${isStaff ? `<a class="btn btn-ghost btn-sm" href="#/staff/saved-diagrams">${icon('saved', 15)}<span>Saved only</span></a>` : ''}
          </div>
          <div data-library></div>
        </section>
      </div>

      <aside class="gen-side">
        <div class="card card-pad">
          <div class="card-head" style="margin-bottom:12px"><div><div class="card-title">${icon('visual', 16)} What you get</div></div></div>
          <ul class="tips-list">
            <li>${icon('check', 15)}<span>A structured <strong>${esc(meta.label.toLowerCase())}</strong> generated from your topic and notes.</span></li>
            <li>${icon('check', 15)}<span>An interactive editor to rename nodes, change shapes and colours, drag nodes and reconnect arrows.</span></li>
            <li>${icon('check', 15)}<span>One-click downloads as <strong>SVG</strong>, <strong>PNG</strong> or <strong>PDF</strong> for slides, handouts and revision.</span></li>
          </ul>
        </div>
        <div class="card card-pad">
          <div class="card-head" style="margin-bottom:10px"><div><div class="card-title">${icon('bulb', 16)} Tips for better diagrams</div></div></div>
          <ul class="tips-list">
            <li>${icon('check', 15)}<span><strong>Flowcharts:</strong> describe the start, the main steps, any yes/no decisions and the end result.</span></li>
            <li>${icon('check', 15)}<span><strong>Mind maps:</strong> name the central idea and 3–6 branches you want explored.</span></li>
            <li>${icon('check', 15)}<span>Upload your class notes when you want the diagram to match what you are being taught.</span></li>
            <li>${icon('check', 15)}<span>Generated diagrams appear in your library automatically; press <strong>Save diagram</strong> in the editor to mark the final version as saved.</span></li>
          </ul>
        </div>
        <div class="card card-pad">
          <div class="card-head" style="margin-bottom:10px"><div><div class="card-title">${icon('shield', 16)} Private by default</div></div></div>
          <p class="muted small" style="line-height:1.55;margin:0">Your diagrams belong to your account only. ${isStaff ? 'Staff diagrams are kept separate from assessment results and student data.' : 'No other student or staff member can open, edit or download them.'}</p>
        </div>
      </aside>
    </div>
  </div>`;

  const form = qs('#visual-form', root);
  const topicInput = qs('#vis-topic', root);
  const subjectInput = qs('#vis-subject', root);
  const contentInput = qs('#vis-content', root);
  const submitLabel = qs('[data-submit-label]', root);
  const submitBtn = qs('#vis-submit', root);
  const kindBtns = qsa('[data-kind]', root);
  const source = mountSource(root, 'vis');

  let currentKind = kind;
  function setKind(next) {
    if (!KIND_META[next]) return;
    currentKind = next;
    memory.kind = next;
    kindBtns.forEach((b) => {
      const on = b.dataset.kind === next;
      b.classList.toggle('active', on);
      b.setAttribute('aria-checked', on ? 'true' : 'false');
    });
    const km = KIND_META[next];
    submitLabel.textContent = km.submit;
    contentInput.placeholder = MIND_PLACEHOLDERS[next] || km.placeholder;
  }
  kindBtns.forEach((b) => b.addEventListener('click', () => setKind(b.dataset.kind)));
  setKind(kind);

  qs('#vis-reset', root).addEventListener('click', () => {
    Object.assign(memory, { topic: '', subject: '', content: '' });
    topicInput.value = ''; subjectInput.value = ''; contentInput.value = '';
    topicInput.value = ''; source.clear();
    clearFieldErrors(form);
    const slot = form.querySelector('[data-error-slot]');
    if (slot) slot.innerHTML = '';
    toast('Form reset to defaults.', 'info');
  });

  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    clearFieldErrors(form);
    const slot = form.querySelector('[data-error-slot]');
    if (slot) slot.innerHTML = '';
    const topic = topicInput.value.trim();
    const subject = subjectInput.value.trim();
    const content = contentInput.value.trim();
    const sourceText = source.getText();
    let bad = false;
    if (topic.length < 2) { markFieldError(form, 'topic', 'Enter a topic (at least 2 characters).'); bad = true; }
    else if (topic.length > 150) { markFieldError(form, 'topic', 'Keep the topic to 150 characters or fewer.'); bad = true; }
    if (subject.length > 100) { markFieldError(form, 'subject', 'Keep the subject to 100 characters or fewer.'); bad = true; }
    if (content.length > 8000) { markFieldError(form, 'content', 'Keep the description to 8,000 characters or fewer.'); bad = true; }
    if (bad) {
      showFormError(form, 'Please fix the highlighted fields before generating.');
      return;
    }
    Object.assign(memory, { kind: currentKind, topic, subject, content });
    const km = KIND_META[currentKind];
    setLoading(submitBtn, true, 'Generating…');
    // Show a focused progress state; the form is rebuilt from memory if the request fails.
    const pageEl = qs('.gen-layout .stack-lg', root);
    const priorHtml = pageEl.innerHTML;
    pageEl.innerHTML = `<div class="card card-pad" style="margin-top:4px">
      <div class="gen-progress">
        <span class="orb">${icon('sparkles', 28)}</span>
        <h3>Gemini is building your ${esc(km.orb)}…</h3>
        <p>It is organising the concepts and connections for “${esc(topic)}”, then saving the diagram to your library.</p>
        <div class="row-tight muted small" style="justify-content:center"><span class="spinner"></span><span>This can take 10–40 seconds. Please keep this tab open.</span></div>
      </div>
    </div>`;
    const stale = () => !!(ctx.isStale && ctx.isStale());
    try {
      const data = await api('/visual/generate', {
        method: 'POST',
        body: { kind: currentKind, topic, subject, content, source_material: sourceText },
      });
      if (stale()) return; // the user left this page while Gemini was working
      const diagram = data.diagram;
      toast(`Your ${km.label.toLowerCase()} is ready to edit.`, 'success');
      ctx.navigate(`${base}?diagram=${diagram.id}`);
    } catch (err) {
      if (stale()) return;
      // Restore the form markup but keep the user's typed values.
      pageEl.innerHTML = priorHtml;
      restoreVisualForm(root, { currentKind, topic, subject, content, sourceText, ctx, base, isStaff });
      const newForm = qs('#visual-form', root);
      if (newForm) showFormError(newForm, err && err.message ? err.message : 'Diagram generation failed. Please try again.');
      toastError(err);
    }
  });

  const libEl = qs('[data-library]', root);
  loadLibraryInto(libEl, { savedOnly: false, base, fromSaved: false, limit: libraryLimit }).catch(() => {});
}

const MIND_PLACEHOLDERS = {
  flowchart: 'Explain the process to map out. Include the main steps, decision points and outcomes you want shown.',
  mindmap: 'Describe the central idea and the branches you want to explore — key concepts, causes, effects, examples or sub-topics.',
};

/**
 * After a failed generation we rebuild the page from memory (so every listener works)
 * and then inject the server error + any source text into the fresh form.
 */
function restoreVisualForm(root, { currentKind, topic, subject, content, sourceText, ctx, base, isStaff }) {
  Object.assign(memory, { kind: currentKind, topic, subject, content });
  renderVisualHome(root, ctx, { base, isStaff });
  const src = qs('[data-source="vis"] [data-source-text]', root);
  if (src && sourceText) {
    src.value = sourceText;
    src.dispatchEvent(new Event('input', { bubbles: true }));
  }
}

/* ================================================================== */
/* Diagram library                                                     */
/* ================================================================== */
async function loadLibraryInto(container, { savedOnly, base, fromSaved, limit = 24, emptyTitle = 'No diagrams yet', emptyText = '', emptyAction = false }) {
  const token = ++libraryToken;
  container.innerHTML = loadingHtml('Loading diagrams…');
  const params = new URLSearchParams();
  if (savedOnly) params.set('saved', '1');
  params.set('limit', String(limit));
  let items = [];
  try {
    const list = await api(`/diagrams?${params.toString()}`);
    if (token !== libraryToken) return;
    const summaries = list.items || [];
    const detailed = await Promise.all(summaries.map((s) => api(`/diagrams/${s.id}`).then((r) => r.diagram).catch(() => null)));
    if (token !== libraryToken) return;
    items = detailed.filter(Boolean);
  } catch (err) {
    if (token !== libraryToken) return;
    container.innerHTML = `<div class="card card-pad"><div class="empty">
      <div class="empty-icon">${icon('alert', 26)}</div>
      <h3>Could not load your diagrams</h3>
      <p>${esc(err && err.message ? err.message : 'Please try again.')}</p>
      <button type="button" class="btn btn-primary" data-lib-retry><span>Try again</span></button>
    </div></div>`;
    const retry = container.querySelector('[data-lib-retry]');
    if (retry) retry.addEventListener('click', () => loadLibraryInto(container, { savedOnly, base, fromSaved, limit, emptyTitle, emptyText, emptyAction }));
    return;
  }

  function emptyHtml() {
    return `<div class="card card-pad"><div class="empty">
      <div class="empty-icon">${icon('visual', 26)}</div>
      <h3>${esc(emptyTitle)}</h3>
      ${emptyText ? `<p>${emptyText}</p>` : ''}
      ${emptyAction ? `<a class="btn btn-primary" href="#${esc(base)}">${icon('sparkles', 16)}<span>Generate a diagram</span></a>` : ''}
    </div></div>`;
  }

  function paint() {
    if (!items.length) { container.innerHTML = emptyHtml(); return; }
    const count = items.length;
    container.innerHTML = `<div class="diagram-grid">${items.map((d) => {
      let thumb = '';
      try { thumb = thumbnailSvg(d.data, d.kind); } catch (err) { thumb = icon(d.kind === 'mindmap' ? 'mindmap' : 'flow', 46); }
      const link = fromSaved ? `${base}?diagram=${d.id}&from=saved` : `${base}?diagram=${d.id}`;
      const meta = [d.kind === 'mindmap' ? 'Mind map' : 'Flowchart', d.subject || 'General', timeAgo(d.updated_at)].join(' · ');
      return `<article class="diagram-card" data-card-id="${d.id}">
        <a class="diagram-thumb" href="#${esc(link)}" aria-label="Open ${esc(d.title)}">${thumb}</a>
        <div class="diagram-info">
          <strong title="${esc(d.title)}">${esc(d.title)}</strong>
          <span>${esc(meta)}</span>
        </div>
        <div class="diagram-foot">
          <span class="badge ${d.is_saved ? 'badge-amber' : 'badge-slate'}">${d.is_saved ? 'Saved' : 'Not saved'}</span>
          <span class="grow"></span>
          <button type="button" class="icon-btn" data-lib="star" data-id="${d.id}" aria-label="${d.is_saved ? 'Remove from saved' : 'Save diagram'}" aria-pressed="${d.is_saved ? 'true' : 'false'}" title="${d.is_saved ? 'Remove from saved' : 'Save diagram'}"><span style="${d.is_saved ? 'color:#fbbf24' : ''};display:inline-flex">${icon('star', 16)}</span></button>
          <button type="button" class="icon-btn" data-lib="delete" data-id="${d.id}" aria-label="Delete ${esc(d.title)}" title="Delete diagram"><span style="display:inline-flex">${icon('trash', 16)}</span></button>
        </div>
      </article>`;
    }).join('')}</div>
    ${count >= limit ? `<p class="muted small" style="margin-top:12px">Showing your ${count} most recently updated diagrams.</p>` : ''}`;
  }

  // Bind once per container load; painting only swaps innerHTML.
  container.onclick = async (e) => {
    const btn = e.target.closest('[data-lib]');
    if (!btn) return;
    const id = Number(btn.dataset.id);
    const item = items.find((d) => d.id === id);
    if (!item) return;
    if (btn.dataset.lib === 'star') {
      if (btn.disabled) return;
      btn.disabled = true;
      try {
        const data = await api(`/diagrams/${id}`, { method: 'PUT', body: { is_saved: !item.is_saved } });
        item.is_saved = !!data.diagram.is_saved;
        if (savedOnly && !item.is_saved) items = items.filter((d) => d.id !== id);
        toast(item.is_saved ? 'Diagram saved to your library.' : 'Diagram removed from saved.', 'success');
        paint();
      } catch (err) {
        btn.disabled = false;
        toastError(err);
      }
    } else if (btn.dataset.lib === 'delete') {
      const ok = await confirmDialog({
        title: 'Delete this diagram?',
        message: `“${esc(item.title)}” will be permanently deleted. This cannot be undone.`,
        confirmLabel: 'Delete diagram', danger: true, iconName: 'trash',
      });
      if (!ok) return;
      try {
        await api(`/diagrams/${id}`, { method: 'DELETE' });
        items = items.filter((d) => d.id !== id);
        toast('Diagram deleted.', 'success');
        paint();
      } catch (err) {
        toastError(err);
      }
    }
  };

  paint();
}
