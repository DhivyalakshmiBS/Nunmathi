// Student library: My Saved Content (question sets + diagrams), History, and the set detail route.
import { api } from '../api.js';
import { icon } from '../icons.js';
import {
  esc, fmtDateTime, timeAgo, qs, qsa, toast, toastError, confirmDialog, openMenu, loadingHtml,
  emptyState, debounce, delegateAction, pluralize,
} from '../ui.js';
import { KIND_META, kindIcon, kindBadge, exportMenuItems } from '../components.js';
import { renderSetPage } from './setViewer.js';

const KIND_FILTERS = [
  { key: 'all', label: 'All' }, { key: 'mcq', label: 'MCQ' }, { key: 'short', label: 'Short Answer' },
  { key: 'long', label: 'Long Answer' }, { key: 'bank', label: 'Question Bank' },
];

function errorCard(message, actionLabel = 'Try again') {
  return `<div class="card card-pad"><div class="empty"><div class="empty-icon">${icon('alert', 26)}</div><h3>Could not load this page</h3><p>${esc(message || 'Please try again.')}</p><button type="button" class="btn btn-primary" data-action="retry">${icon('refresh', 15)}<span>${esc(actionLabel)}</span></button></div></div>`;
}

function setRowHtml(q, { origin }) {
  const meta = KIND_META[q.kind] || { label: q.kind };
  return `<div class="list-card" data-set-row="${q.id}">
    ${kindIcon(q.kind, 20)}
    <div class="list-main">
      <a class="list-title" href="#/student/set/${q.id}?from=${esc(origin)}" style="display:inline-block;color:inherit;text-decoration:none">${esc(q.title)}</a>
      <div class="list-sub">
        <span class="badge ${meta.badge}" style="padding:1px 7px">${esc(meta.short || meta.label)}</span>
        <span>${esc(q.subject || 'General')}</span>${q.topic ? `<span>·</span><span>${esc(q.topic)}</span>` : ''}
        <span>·</span><span>${esc(pluralize(q.question_count || 0, 'question'))}</span>
        <span>·</span><span>${esc(q.total_marks ?? '—')} marks</span>
        <span>·</span><span>${esc(timeAgo(q.created_at))}</span>
      </div>
    </div>
    <div class="list-actions">
      <button type="button" class="icon-btn star-btn ${q.is_saved ? 'on' : ''}" data-row-star="${q.id}" aria-label="${q.is_saved ? 'Remove from saved content' : 'Save to My Saved Content'}" title="${q.is_saved ? 'Saved — click to remove' : 'Save for later'}">${icon('saved', 17)}</button>
      <button type="button" class="icon-btn" data-row-download="${q.id}" aria-label="Download ${esc(q.title)}" title="Download">${icon('download', 17)}</button>
      <button type="button" class="icon-btn" data-row-delete="${q.id}" aria-label="Delete ${esc(q.title)}" title="Delete">${icon('trash', 16)}</button>
    </div>
  </div>`;
}

function diagramCardHtml(d, { mode }) {
  return `<div class="diagram-card" data-diagram-card="${d.id}">
    <a class="diagram-thumb" href="#/student/visual?diagram=${d.id}" aria-label="Open ${esc(d.title)}">${icon(d.kind === 'mindmap' ? 'mindmap' : 'flow', 46)}</a>
    <div class="diagram-info">
      <strong>${esc(d.title)}</strong>
      <span>${d.kind === 'mindmap' ? 'Mind map' : 'Flowchart'} · ${esc(d.node_count)} nodes · ${esc(pluralize(d.edge_count || 0, 'link'))} · ${esc(timeAgo(d.updated_at))}</span>
    </div>
    <div class="diagram-foot">
      <a class="btn btn-sm btn-soft" href="#/student/visual?diagram=${d.id}">${icon('edit', 14)}<span>Open</span></a>
      <span class="grow"></span>
      ${d.is_saved ? `<button type="button" class="icon-btn star-btn on" data-diagram-unsave="${d.id}" title="Remove from saved" aria-label="Remove ${esc(d.title)} from saved">${icon('saved', 16)}</button>` : ''}
      <button type="button" class="icon-btn" data-diagram-delete="${d.id}" title="Delete diagram" aria-label="Delete ${esc(d.title)}">${icon('trash', 16)}</button>
    </div>
  </div>`;
}

/* ================================================================== */
/* My Saved Content                                                    */
/* ================================================================== */
export async function savedContentPage(root, ctx) {
  ctx.setTitle('My Saved Content');
  let tab = ctx.query.tab === 'diagrams' ? 'diagrams' : 'sets';
  let sets = null;
  let diagrams = null;
  let search = '';

  root.innerHTML = `<div class="page">
    <div class="page-head">
      <div>
        <div class="page-eyebrow">Library</div>
        <h1>My Saved Content</h1>
        <p class="page-sub">Everything you starred for later — question sets and visual diagrams stay here until you remove them.</p>
      </div>
      <div class="row-tight">
        <a class="btn btn-outline btn-sm" href="#/student/history">${icon('history', 15)}<span>Full history</span></a>
      </div>
    </div>
    <div class="filter-bar">
      <div class="tabs" role="tablist" aria-label="Saved content type">
        <button type="button" class="tab" role="tab" data-tab="sets">${icon('mcq', 15)}<span>Question sets</span><span class="count" data-tab-count="sets">–</span></button>
        <button type="button" class="tab" role="tab" data-tab="diagrams">${icon('visual', 15)}<span>Diagrams</span><span class="count" data-tab-count="diagrams">–</span></button>
      </div>
      <div class="search-box" id="saved-search-box">${icon('search', 16)}<input class="input" type="search" id="saved-search" placeholder="Search by title, subject or topic…" aria-label="Search saved content" /></div>
    </div>
    <div data-tab-content>${loadingHtml('Loading your saved content…')}</div>
  </div>`;

  const content = qs('[data-tab-content]', root);
  const searchBox = qs('#saved-search-box', root);
  const searchInput = qs('#saved-search', root);

  function refreshTabs() {
    qsa('[data-tab]', root).forEach((t) => {
      const on = t.dataset.tab === tab;
      t.classList.toggle('active', on);
      t.setAttribute('aria-selected', on ? 'true' : 'false');
    });
    searchBox.hidden = tab !== 'sets';
    const cSets = qs('[data-tab-count="sets"]', root);
    const cDiag = qs('[data-tab-count="diagrams"]', root);
    if (cSets) cSets.textContent = sets ? String(sets.length) : '–';
    if (cDiag) cDiag.textContent = diagrams ? String(diagrams.length) : '–';
  }

  function filteredSets() {
    const term = search.trim().toLowerCase();
    if (!term) return sets || [];
    return (sets || []).filter((q) => [q.title, q.subject, q.topic, q.subtopic, q.unit].filter(Boolean).join(' ').toLowerCase().includes(term));
  }

  function paintSetsContent() {
    if (!sets) { content.innerHTML = loadingHtml('Loading saved question sets…'); return; }
    if (!sets.length) {
      content.innerHTML = `<div class="card card-pad">${emptyState({ iconName: 'saved', title: 'No saved question sets yet', text: 'Open any generated set and choose <strong>Save this set</strong> — or star a set from your history — to keep it here.', actionLabel: 'Browse history', action: 'go-history', actionIcon: 'history' })}</div>`;
      return;
    }
    const list = filteredSets();
    if (!list.length) {
      content.innerHTML = `<div class="card card-pad">${emptyState({ iconName: 'search', title: 'No matches', text: `Nothing in your saved sets matches “${esc(search)}”.` })}</div>`;
      return;
    }
    content.innerHTML = `<div class="stack-sm">${list.map((q) => setRowHtml(q, { origin: 'saved' })).join('')}</div>`;
  }

  function paintDiagramsContent() {
    if (!diagrams) { content.innerHTML = loadingHtml('Loading saved diagrams…'); return; }
    if (!diagrams.length) {
      content.innerHTML = `<div class="card card-pad">${emptyState({ iconName: 'visual', title: 'No saved diagrams yet', text: 'Generate a flowchart or mind map in Visual Learning, then press <strong>Save</strong> in the editor to keep it here.', actionLabel: 'Open Visual Learning', action: 'go-visual', actionIcon: 'visual' })}</div>`;
      return;
    }
    content.innerHTML = `<div class="diagram-grid">${diagrams.map((d) => diagramCardHtml(d, { mode: 'saved' })).join('')}</div>`;
  }

  async function loadSets() {
    content.innerHTML = loadingHtml('Loading saved question sets…');
    try {
      const data = await api('/question-sets?saved=1&limit=200');
      sets = data.items || [];
      refreshTabs();
      paintSetsContent();
      prefetchOther();
    } catch (err) {
      if (sets) { paintSetsContent(); return; }
      content.innerHTML = errorCard(err.message);
      bindRetry(loadSets);
    }
  }
  async function loadDiagrams() {
    content.innerHTML = loadingHtml('Loading saved diagrams…');
    try {
      const data = await api('/diagrams?saved=1&limit=200');
      diagrams = data.items || [];
      refreshTabs();
      paintDiagramsContent();
      prefetchOther();
    } catch (err) {
      if (diagrams) { paintDiagramsContent(); return; }
      content.innerHTML = errorCard(err.message);
      bindRetry(loadDiagrams);
    }
  }

  // Quietly load the other tab's list so both tab counters are accurate before the
  // user ever opens that tab. Failures are ignored — opening the tab retries normally.
  let prefetching = false;
  async function prefetchOther() {
    if (prefetching) return;
    prefetching = true;
    try {
      if (tab === 'sets' && !diagrams) {
        const data = await api('/diagrams?saved=1&limit=200');
        if (!diagrams) diagrams = data.items || [];
        refreshTabs();
        if (tab === 'diagrams') paintDiagramsContent();
      } else if (tab === 'diagrams' && !sets) {
        const data = await api('/question-sets?saved=1&limit=200');
        if (!sets) sets = data.items || [];
        refreshTabs();
        if (tab === 'sets') paintSetsContent();
      }
    } catch (e) { /* opening the tab will show the error with a retry button */ } finally {
      prefetching = false;
    }
  }

  function retryCurrent() { if (tab === 'sets') loadSets(); else loadDiagrams(); }
  function bindRetry(fn) {
    const btn = content.querySelector('[data-action="retry"]');
    if (btn) btn.addEventListener('click', fn);
  }

  function switchTab(next) {
    if (tab === next) return;
    tab = next;
    search = '';
    searchInput.value = '';
    refreshTabs();
    if (tab === 'sets') { if (sets) paintSetsContent(); else loadSets(); }
    else { if (diagrams) paintDiagramsContent(); else loadDiagrams(); }
  }

  qsa('[data-tab]', root).forEach((t) => t.addEventListener('click', () => switchTab(t.dataset.tab)));
  searchInput.addEventListener('input', debounce(() => { search = searchInput.value; if (tab === 'sets' && sets) paintSetsContent(); }, 120));

  // Delegated actions inside the tab content.
  content.addEventListener('click', async (e) => {
    const goHistory = e.target.closest('[data-action="go-history"]');
    if (goHistory) { ctx.navigate('/student/history'); return; }
    const goVisual = e.target.closest('[data-action="go-visual"]');
    if (goVisual) { ctx.navigate('/student/visual'); return; }

    const star = e.target.closest('[data-row-star]');
    if (star) {
      const id = Number(star.dataset.rowStar);
      const item = (sets || []).find((q) => q.id === id);
      if (!item) return;
      try {
        await api(`/question-sets/${id}`, { method: 'PATCH', body: { is_saved: !item.is_saved } });
        if (tab === 'sets' && originIsSaved()) {
          sets = sets.filter((q) => q.id !== id);
          toast('Removed from My Saved Content.', 'success');
          if (diagrams) diagrams = diagrams; // no-op
          refreshTabs();
          paintSetsContent();
        } else {
          item.is_saved = !item.is_saved;
          toast(item.is_saved ? 'Saved to My Saved Content.' : 'Removed from My Saved Content.', 'success');
          paintSetsContent();
        }
      } catch (err) { toastError(err); }
      return;
    }
    const dl = e.target.closest('[data-row-download]');
    if (dl) {
      const id = Number(dl.dataset.rowDownload);
      openMenu(dl, exportMenuItems(id), { align: 'right', width: 236 });
      return;
    }
    const del = e.target.closest('[data-row-delete]');
    if (del) {
      const id = Number(del.dataset.rowDelete);
      const item = (sets || []).find((q) => q.id === id);
      if (!item) return;
      const ok = await confirmDialog({ title: 'Delete this question set?', message: `“${esc(item.title)}” will be permanently deleted. This cannot be undone.`, confirmLabel: 'Delete forever', danger: true, iconName: 'trash' });
      if (!ok) return;
      try {
        await api(`/question-sets/${id}`, { method: 'DELETE' });
        sets = sets.filter((q) => q.id !== id);
        toast('Question set deleted.', 'success');
        refreshTabs();
        paintSetsContent();
      } catch (err) { toastError(err); }
      return;
    }
    const unsave = e.target.closest('[data-diagram-unsave]');
    if (unsave) {
      const id = Number(unsave.dataset.diagramUnsave);
      try {
        await api(`/diagrams/${id}`, { method: 'PUT', body: { is_saved: false } });
        diagrams = (diagrams || []).filter((d) => d.id !== id);
        toast('Removed from My Saved Content.', 'success');
        refreshTabs();
        paintDiagramsContent();
      } catch (err) { toastError(err); }
      return;
    }
    const ddel = e.target.closest('[data-diagram-delete]');
    if (ddel) {
      const id = Number(ddel.dataset.diagramDelete);
      const item = (diagrams || []).find((d) => d.id === id);
      if (!item) return;
      const ok = await confirmDialog({ title: 'Delete this diagram?', message: `“${esc(item.title)}” will be permanently deleted. This cannot be undone.`, confirmLabel: 'Delete forever', danger: true, iconName: 'trash' });
      if (!ok) return;
      try {
        await api(`/diagrams/${id}`, { method: 'DELETE' });
        diagrams = (diagrams || []).filter((d) => d.id !== id);
        toast('Diagram deleted.', 'success');
        refreshTabs();
        paintDiagramsContent();
      } catch (err) { toastError(err); }
    }
  });

  function originIsSaved() { return tab === 'sets'; }

  refreshTabs();
  if (tab === 'sets') loadSets(); else { searchBox.hidden = true; loadDiagrams(); }
}

/* ================================================================== */
/* History                                                             */
/* ================================================================== */
export async function historyPage(root, ctx) {
  ctx.setTitle('History');
  let all = null;
  let filter = 'all';
  let search = '';

  root.innerHTML = `<div class="page">
    <div class="page-head">
      <div>
        <div class="page-eyebrow">Library</div>
        <h1>Generation History</h1>
        <p class="page-sub">Every question set you have generated, newest first. Star the good ones, regenerate variations, or download them in any format.</p>
      </div>
      <div class="row-tight">
        <button type="button" class="btn btn-primary btn-sm" data-action="new-mcq">${icon('sparkles', 15)}<span>New MCQ set</span></button>
      </div>
    </div>
    <div class="filter-bar">
      <div class="chips" id="history-filters" role="tablist" aria-label="Filter by kind"></div>
      <div class="search-box">${icon('search', 16)}<input class="input" type="search" id="history-search" placeholder="Search title, subject or topic…" aria-label="Search history" /></div>
    </div>
    <div id="history-content">${loadingHtml('Loading your history…')}</div>
  </div>`;

  const content = qs('#history-content', root);
  const filtersEl = qs('#history-filters', root);
  const searchInput = qs('#history-search', root);

  function paintFilters() {
    const counts = { all: (all || []).length };
    KIND_FILTERS.slice(1).forEach((f) => { counts[f.key] = (all || []).filter((q) => q.kind === f.key).length; });
    filtersEl.innerHTML = KIND_FILTERS.map((f) => `<button type="button" class="chip ${filter === f.key ? 'active' : ''}" data-filter="${f.key}" role="tab" aria-selected="${filter === f.key}">${esc(f.label)} <span class="muted" style="font-weight:600">${counts[f.key]}</span></button>`).join('');
    qsa('[data-filter]', filtersEl).forEach((b) => b.addEventListener('click', () => { filter = b.dataset.filter; paintFilters(); paintList(); }));
  }

  function paintList() {
    if (!all) return;
    if (!all.length) {
      content.innerHTML = `<div class="card card-pad">${emptyState({ iconName: 'history', title: 'No generation history yet', text: 'Sets you generate with the MCQ, Short Answer, Long Answer or Question Bank generators appear here automatically.', actionLabel: 'Open MCQ Generator', action: 'go-mcq', actionIcon: 'sparkles' })}</div>`;
      const b = content.querySelector('[data-action="go-mcq"]');
      if (b) b.addEventListener('click', () => ctx.navigate('/student/mcq'));
      return;
    }
    const term = search.trim().toLowerCase();
    const list = all.filter((q) => (filter === 'all' || q.kind === filter) && (!term || [q.title, q.subject, q.topic, q.subtopic, q.unit].filter(Boolean).join(' ').toLowerCase().includes(term)));
    if (!list.length) {
      content.innerHTML = `<div class="card card-pad">${emptyState({ iconName: 'search', title: 'No sets match these filters', text: 'Try a different keyword or switch the question type filter.' })}</div>`;
      return;
    }
    content.innerHTML = `<div class="stack-sm">${list.map((q) => setRowHtml(q, { origin: 'history' })).join('')}</div>`;
  }

  async function load() {
    content.innerHTML = loadingHtml('Loading your history…');
    try {
      const data = await api('/question-sets?limit=200');
      all = data.items || [];
      paintFilters();
      paintList();
    } catch (err) {
      content.innerHTML = errorCard(err.message);
      const btn = content.querySelector('[data-action="retry"]');
      if (btn) btn.addEventListener('click', load);
    }
  }

  searchInput.addEventListener('input', debounce(() => { search = searchInput.value; paintList(); }, 120));

  content.addEventListener('click', async (e) => {
    const star = e.target.closest('[data-row-star]');
    if (star) {
      const id = Number(star.dataset.rowStar);
      const item = (all || []).find((q) => q.id === id);
      if (!item) return;
      try {
        const data = await api(`/question-sets/${id}`, { method: 'PATCH', body: { is_saved: !item.is_saved } });
        Object.assign(item, data.question_set);
        toast(item.is_saved ? 'Saved to My Saved Content.' : 'Removed from My Saved Content.', 'success');
        paintList();
      } catch (err) { toastError(err); }
      return;
    }
    const dl = e.target.closest('[data-row-download]');
    if (dl) { openMenu(dl, exportMenuItems(Number(dl.dataset.rowDownload)), { align: 'right', width: 236 }); return; }
    const del = e.target.closest('[data-row-delete]');
    if (del) {
      const id = Number(del.dataset.rowDelete);
      const item = (all || []).find((q) => q.id === id);
      if (!item) return;
      const ok = await confirmDialog({ title: 'Delete this question set?', message: `“${esc(item.title)}” will be permanently deleted from your history. This cannot be undone.`, confirmLabel: 'Delete forever', danger: true, iconName: 'trash' });
      if (!ok) return;
      try {
        await api(`/question-sets/${id}`, { method: 'DELETE' });
        all = all.filter((q) => q.id !== id);
        toast('Question set deleted.', 'success');
        paintFilters();
        paintList();
      } catch (err) { toastError(err); }
    }
  });

  qs('[data-action="new-mcq"]', root).addEventListener('click', () => ctx.navigate('/student/mcq'));
  load();
}

/* ================================================================== */
/* Set detail route: /student/set/:id                                  */
/* ================================================================== */
export async function setDetailPage(root, ctx) {
  const id = Number(ctx.params.id);
  const from = ctx.query.from || 'history';
  const backMap = { saved: ['My Saved Content', '/student/saved'], dashboard: ['Dashboard', '/student/dashboard'], history: ['History', '/student/history'] };
  const [backLabel, backTarget] = backMap[from] || backMap.history;
  ctx.setTitle('Question Set');
  root.innerHTML = `<div class="page">${loadingHtml('Loading question set…')}</div>`;
  let data;
  try {
    data = await api(`/question-sets/${id}`);
  } catch (err) {
    if (ctx.isStale && ctx.isStale()) return; // navigated away while loading
    root.innerHTML = `<div class="page"><div class="row" style="margin-bottom:14px"><a class="btn btn-ghost btn-sm" href="#${backTarget}">${icon('arrowLeft', 16)}<span>${esc(backLabel)}</span></a></div>${errorCard(err.status === 404 ? 'This question set does not exist or was deleted.' : err.message, 'Go to history')}</div>`;
    const btn = root.querySelector('[data-action="retry"]');
    if (btn) btn.addEventListener('click', () => ctx.navigate(backTarget));
    return;
  }
  if (ctx.isStale && ctx.isStale()) return; // navigated away while loading

  renderSetPage(root, data.question_set, {
    backLabel,
    onBack: () => ctx.navigate(backTarget),
    onRegenerated: (newSet) => {
      toast('A fresh set has been generated.', 'success');
      ctx.navigate(`/student/set/${newSet.id}?from=history`, { replace: true });
    },
    onDeleted: () => {
      toast('Question set deleted.', 'success');
      ctx.navigate(backTarget);
    },
  });
}
