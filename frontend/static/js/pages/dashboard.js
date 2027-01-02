// Student + staff dashboards (all data computed by /api/dashboard).
import { api } from '../api.js';
import { state } from '../store.js';
import { icon } from '../icons.js';
import { esc, fmtDate, fmtNum, timeAgo, loadingHtml, toast, pct, emptyState, delegateAction } from '../ui.js';
import { BLOOM, KIND_META, kindIcon, bloomBadge, statusBadge } from '../components.js';

function barRow(label, value, max) {
  const w = max > 0 ? Math.round((value / max) * 100) : 0;
  return `<div class="bar-row"><span class="bar-label">${esc(label)}</span><span class="bar-track"><span class="bar-fill" style="width:${w}%"></span></span><span class="bar-val">${value}</span></div>`;
}

function statCard({ iconName, tone = '', value, label, foot = '' }) {
  return `<div class="stat-card">
    <div class="stat-top"><span class="stat-icon ${tone}">${icon(iconName, 19)}</span></div>
    <div class="stat-value">${value}</div>
    <div class="stat-label">${esc(label)}</div>
    ${foot ? `<div class="stat-foot">${foot}</div>` : ''}
  </div>`;
}

function quickCard({ href, iconName, title, sub }) {
  return `<a class="quick-card" href="#${href}"><span class="quick-icon">${icon(iconName, 18)}</span><span><strong>${esc(title)}</strong><span>${esc(sub)}</span></span></a>`;
}

function errorPanel(message) {
  return `<div class="card card-pad"><div class="empty"><div class="empty-icon">${icon('alert', 26)}</div><h3>Could not load the dashboard</h3><p>${esc(message || 'Please try again.')}</p><button type="button" class="btn btn-primary" data-action="retry"><span>Try again</span></button></div></div>`;
}

/* ------------------------------------------------------------------ */
/* Student dashboard                                                   */
/* ------------------------------------------------------------------ */
export async function studentDashboardPage(root, ctx) {
  ctx.setTitle('Dashboard');
  root.innerHTML = `<div class="page">${loadingHtml('Loading your dashboard…')}</div>`;
  let data;
  try { data = await api('/dashboard'); }
  catch (err) {
    if (ctx.isStale && ctx.isStale()) return;
    root.innerHTML = `<div class="page">${errorPanel(err.message)}</div>`; bindRetry(root, ctx); return;
  }
  // The user may have navigated away while the dashboard was loading.
  if (ctx.isStale && ctx.isStale()) return;

  const s = data.stats;
  const first = (state.user && state.user.name ? state.user.name.split(' ')[0] : 'there');
  const kinds = data.kind_breakdown || {};
  const bloom = data.bloom_breakdown || {};
  const maxBloom = Math.max(1, ...BLOOM.map((b) => bloom[b.key] || 0));
  const kindTotal = Object.values(kinds).reduce((a, b) => a + b, 0);

  const setsHtml = (data.recent_sets || []).length ? `<div class="stack-sm">${data.recent_sets.map((q) => `
    <div class="list-card">
      ${kindIcon(q.kind, 20)}
      <div class="list-main">
        <a class="list-title" href="#/student/set/${q.id}" style="display:block;color:inherit;text-decoration:none">${esc(q.title)}</a>
        <div class="list-sub"><span>${esc(q.subject || 'General')}</span>${q.topic ? `<span>·</span><span>${esc(q.topic)}</span>` : ''}<span>·</span><span>${esc(q.question_count)} questions</span><span>·</span><span>${esc(q.total_marks)} marks</span><span>·</span><span>${esc(timeAgo(q.created_at))}</span></div>
      </div>
      <span class="badge ${q.is_saved ? 'badge-amber' : 'badge-slate'}">${q.is_saved ? 'Saved' : KIND_META[q.kind]?.short || q.kind}</span>
    </div>`).join('')}</div>`
    : emptyState({ iconName: 'sparkles', title: 'No question sets yet', text: 'Generate your first MCQ, short answer, long answer or custom question bank set with Gemini.', actionLabel: 'Open MCQ Generator', action: 'go-mcq', actionIcon: 'mcq' });

  const diagramsHtml = (data.recent_diagrams || []).length ? `<div class="diagram-grid">${data.recent_diagrams.map((d) => `
    <div class="diagram-card">
      <a class="diagram-thumb" href="#/student/visual?diagram=${d.id}" aria-label="Open ${esc(d.title)}">${icon(d.kind === 'mindmap' ? 'mindmap' : 'flow', 46)}</a>
      <div class="diagram-info"><strong>${esc(d.title)}</strong><span>${d.kind === 'mindmap' ? 'Mind map' : 'Flowchart'} · ${esc(d.node_count)} nodes · ${esc(timeAgo(d.updated_at))}</span></div>
      <div class="diagram-foot"><span class="badge ${d.is_saved ? 'badge-amber' : 'badge-slate'}">${d.is_saved ? 'Saved' : 'Draft'}</span></div>
    </div>`).join('')}</div>`
    : emptyState({ iconName: 'visual', title: 'No diagrams yet', text: 'Turn a topic or your study notes into an editable flowchart or mind map.', actionLabel: 'Open Visual Learning', action: 'go-visual', actionIcon: 'visual' });

  const attemptsHtml = (data.recent_attempts || []).length ? `<div class="stack-sm">${data.recent_attempts.map((a) => {
    let scoreHtml = '<span class="muted small">—</span>';
    if (a.status === 'in_progress') scoreHtml = '<span class="badge badge-amber">In progress</span>';
    else if (a.score !== null && a.percentage !== null) scoreHtml = `<span class="badge badge-green">${esc(pct(a.percentage, 1))}</span>`;
    else if (a.status === 'submitted') scoreHtml = '<span class="badge badge-slate">Result not shared</span>';
    return `<div class="list-card">
      <span class="list-icon cyan">${icon('assessments', 19)}</span>
      <div class="list-main"><div class="list-title" style="cursor:default">${esc(a.assessment_title || 'Assessment')}</div>
        <div class="list-sub"><span>${esc(a.subject || '')}</span><span>·</span><span>${esc(a.status === 'in_progress' ? 'Started ' + timeAgo(a.started_at) : 'Submitted ' + timeAgo(a.submitted_at))}</span></div></div>
      ${scoreHtml}
    </div>`;
  }).join('')}</div>`
    : emptyState({ iconName: 'assessments', title: 'No assessments yet', text: 'Enter the access code your teacher shared to take an assessment.', actionLabel: 'Enter an access code', action: 'go-assessments', actionIcon: 'assessments' });

  root.innerHTML = `<div class="page stack-lg">
    <section class="hero-card">
      <div class="page-eyebrow">Student dashboard</div>
      <h1>Welcome back, ${esc(first)}</h1>
      <p>You have ${esc(s.question_sets)} question ${s.question_sets === 1 ? 'set' : 'sets'}, ${esc(s.diagrams)} ${s.diagrams === 1 ? 'diagram' : 'diagrams'} and ${esc(s.assessments_submitted)} submitted ${s.assessments_submitted === 1 ? 'assessment' : 'assessments'}${s.assessments_in_progress ? `, with ${esc(s.assessments_in_progress)} still in progress` : ''}.</p>
      <div class="hero-actions">
        <a class="btn btn-primary" href="#/student/mcq">${icon('sparkles', 16)}<span>Generate questions</span></a>
        <a class="btn btn-outline" href="#/student/visual">${icon('visual', 16)}<span>Open Visual Learning</span></a>
        <a class="btn btn-outline" href="#/student/assessments">${icon('assessments', 16)}<span>Join an assessment</span></a>
      </div>
    </section>

    <section class="grid grid-4">
      ${statCard({ iconName: 'layers', tone: '', value: fmtNum(s.question_sets), label: 'Question sets generated', foot: `${icon('saved', 13)} ${esc(s.saved_questions)} saved for later` })}
      ${statCard({ iconName: 'visual', tone: 'cyan', value: fmtNum(s.diagrams), label: 'Visual diagrams', foot: `${icon('saved', 13)} ${esc(s.saved_diagrams)} saved` })}
      ${statCard({ iconName: 'assessments', tone: 'green', value: fmtNum(s.assessments_submitted), label: 'Assessments submitted', foot: s.assessments_in_progress ? `${icon('timer', 13)} ${esc(s.assessments_in_progress)} in progress` : 'All caught up' })}
      ${statCard({ iconName: 'target', tone: 'amber', value: s.average_score === null ? '—' : `${esc(pct(s.average_score, 1))}`, label: 'Average score', foot: 'Across assessments with shared results' })}
    </section>

    <section>
      <div class="section-title"><h2>Quick actions</h2></div>
      <div class="quick-grid">
        ${quickCard({ href: '/student/mcq', iconName: 'mcq', title: 'MCQ Generator', sub: 'Multiple-choice practice' })}
        ${quickCard({ href: '/student/short', iconName: 'short', title: 'Short Answer Generator', sub: '2, 3, 5 or custom marks' })}
        ${quickCard({ href: '/student/long', iconName: 'long', title: 'Long Answer Generator', sub: '5, 10, 13 or custom marks' })}
        ${quickCard({ href: '/student/bank', iconName: 'bank', title: 'Question Bank', sub: 'Mix types in one paper' })}
        ${quickCard({ href: '/student/visual', iconName: 'visual', title: 'Visual Learning', sub: 'Flowcharts & mind maps' })}
        ${quickCard({ href: '/student/assessments', iconName: 'assessments', title: 'Assessments', sub: 'Join with a code' })}
      </div>
    </section>

    <div class="dash-grid">
      <div class="stack-lg">
        <section>
          <div class="section-title"><h2>Recent question sets</h2><a class="link" href="#/student/history">View history</a></div>
          ${setsHtml}
        </section>
        <section>
          <div class="section-title"><h2>Recent diagrams</h2><a class="link" href="#/student/saved">My saved content</a></div>
          ${diagramsHtml}
        </section>
      </div>
      <div class="stack-lg">
        <section class="card card-pad">
          <div class="card-head"><div><div class="card-title">${icon('target', 17)} Bloom's coverage</div><div class="card-sub">Across your latest 30 generated sets</div></div></div>
          <div class="stack-sm">${BLOOM.map((b) => barRow(b.key, bloom[b.key] || 0, maxBloom)).join('')}</div>
        </section>
        <section class="card card-pad">
          <div class="card-head"><div><div class="card-title">${icon('layers', 17)} Question mix</div><div class="card-sub">All sets you have generated</div></div></div>
          ${kindTotal ? `<div class="stack-sm">${Object.keys(KIND_META).map((k) => barRow(KIND_META[k].short, kinds[k] || 0, Math.max(1, ...Object.values(kinds)))).join('')}</div>`
            : '<p class="muted small">Generate a set to see your mix of question types.</p>'}
        </section>
        <section>
          <div class="section-title"><h2>Recent assessments</h2><a class="link" href="#/student/assessments">All assessments</a></div>
          ${attemptsHtml}
        </section>
      </div>
    </div>
  </div>`;

  delegateAction(root, 'go-mcq', () => ctx.navigate('/student/mcq'));
  delegateAction(root, 'go-visual', () => ctx.navigate('/student/visual'));
  delegateAction(root, 'go-assessments', () => ctx.navigate('/student/assessments'));
}

/* ------------------------------------------------------------------ */
/* Staff dashboard                                                     */
/* ------------------------------------------------------------------ */
export async function staffDashboardPage(root, ctx) {
  ctx.setTitle('Dashboard');
  root.innerHTML = `<div class="page">${loadingHtml('Loading your dashboard…')}</div>`;
  let data;
  try { data = await api('/dashboard'); }
  catch (err) {
    if (ctx.isStale && ctx.isStale()) return;
    root.innerHTML = `<div class="page">${errorPanel(err.message)}</div>`; bindRetry(root, ctx); return;
  }
  // The user may have navigated away while the dashboard was loading.
  if (ctx.isStale && ctx.isStale()) return;

  const s = data.stats;
  const first = (state.user && state.user.name ? state.user.name.split(' ')[0] : 'there');
  const maxStatus = Math.max(1, s.assessments_draft, s.assessments_published, s.assessments_closed);
  const recent = data.recent_assessments || [];

  const recentHtml = recent.length ? `<div class="stack-sm">${recent.map((a) => {
    const st = a.stats || {};
    const target = a.status === 'draft' ? `/staff/creator/${a.id}` : `/staff/results/${a.id}`;
    return `<div class="list-card">
      <span class="list-icon ${a.status === 'published' ? 'green' : a.status === 'closed' ? 'amber' : ''}">${icon('clipboard', 19)}</span>
      <div class="list-main">
        <a class="list-title" href="#${target}" style="display:block;color:inherit;text-decoration:none">${esc(a.title)}</a>
        <div class="list-sub"><span>${esc(a.subject)}</span><span>·</span><span>${esc(a.question_count)} questions</span><span>·</span><span>${esc(a.total_marks)} marks</span><span>·</span><span>${esc(st.attended ?? 0)} attended</span>${st.average_percentage !== null && st.average_percentage !== undefined ? `<span>·</span><span>avg ${esc(pct(st.average_percentage, 1))}</span>` : ''}</div>
      </div>
      <div class="row-tight">${a.status === 'published' && a.access_code ? `<span class="access-code sm" title="Access code">${esc(a.access_code)}</span>` : ''}${statusBadge(a.status)}</div>
    </div>`;
  }).join('')}</div>`
    : emptyState({ iconName: 'sparkles', title: 'Create your first assessment', text: 'Build a question paper with Gemini drafts or write questions yourself, then publish it with a unique access code.', actionLabel: 'Open Assessment Creator', action: 'go-creator', actionIcon: 'sparkles' });

  const diagramsHtml = (data.recent_diagrams || []).length ? `<div class="diagram-grid">${data.recent_diagrams.map((d) => `
    <div class="diagram-card">
      <a class="diagram-thumb" href="#/staff/visual?diagram=${d.id}" aria-label="Open ${esc(d.title)}">${icon(d.kind === 'mindmap' ? 'mindmap' : 'flow', 46)}</a>
      <div class="diagram-info"><strong>${esc(d.title)}</strong><span>${d.kind === 'mindmap' ? 'Mind map' : 'Flowchart'} · ${esc(d.node_count)} nodes · ${esc(timeAgo(d.updated_at))}</span></div>
      <div class="diagram-foot"><span class="badge ${d.is_saved ? 'badge-amber' : 'badge-slate'}">${d.is_saved ? 'Saved' : 'Draft'}</span></div>
    </div>`).join('')}</div>`
    : emptyState({ iconName: 'visual', title: 'No diagrams yet', text: 'Create an editable flowchart or mind map to explain a concept visually.', actionLabel: 'Open Visual Learning', action: 'go-visual', actionIcon: 'visual' });

  root.innerHTML = `<div class="page stack-lg">
    <section class="hero-card">
      <div class="page-eyebrow">Staff dashboard</div>
      <h1>Welcome back, ${esc(first)}</h1>
      <p>You have ${esc(s.assessments_total)} ${s.assessments_total === 1 ? 'assessment' : 'assessments'} (${esc(s.assessments_published)} published, ${esc(s.assessments_draft)} draft, ${esc(s.assessments_closed)} closed) and ${esc(s.unique_students)} ${s.unique_students === 1 ? 'student has' : 'students have'} submitted so far.</p>
      <div class="hero-actions">
        <a class="btn btn-primary" href="#/staff/creator">${icon('sparkles', 16)}<span>Create assessment</span></a>
        <a class="btn btn-outline" href="#/staff/assessments">${icon('clipboard', 16)}<span>Manage assessments</span></a>
        <a class="btn btn-outline" href="#/staff/results">${icon('chart', 16)}<span>Results and scores</span></a>
      </div>
    </section>

    <section class="grid grid-4">
      ${statCard({ iconName: 'clipboard', tone: '', value: fmtNum(s.assessments_total), label: 'Assessments created', foot: `${icon('checkCircle', 13)} ${esc(s.assessments_published)} published · ${esc(s.assessments_draft)} draft` })}
      ${statCard({ iconName: 'users', tone: 'cyan', value: fmtNum(s.total_attended), label: 'Submitted attempts', foot: `${icon('user', 13)} ${esc(s.unique_students)} unique students attended` })}
      ${statCard({ iconName: 'target', tone: 'green', value: s.average_percentage === null ? '—' : esc(pct(s.average_percentage, 1)), label: 'Average score', foot: 'Mean of assessment averages' })}
      ${statCard({ iconName: 'visual', tone: 'amber', value: fmtNum(s.diagrams), label: 'Visual diagrams', foot: `${icon('saved', 13)} ${esc(s.saved_diagrams)} saved` })}
    </section>

    <section>
      <div class="section-title"><h2>Quick actions</h2></div>
      <div class="quick-grid">
        ${quickCard({ href: '/staff/creator', iconName: 'sparkles', title: 'Assessment Creator', sub: 'Draft with AI or manually' })}
        ${quickCard({ href: '/staff/assessments', iconName: 'clipboard', title: 'Manage Assessments', sub: 'Publish, close, codes' })}
        ${quickCard({ href: '/staff/participation', iconName: 'users', title: 'Student Participation', sub: 'Who attended & scores' })}
        ${quickCard({ href: '/staff/results', iconName: 'chart', title: 'Results and Scores', sub: 'Completion & averages' })}
        ${quickCard({ href: '/staff/visual', iconName: 'visual', title: 'Visual Learning', sub: 'Flowcharts & mind maps' })}
        ${quickCard({ href: '/staff/saved-diagrams', iconName: 'saved', title: 'Saved Diagrams', sub: 'Your saved visuals' })}
      </div>
    </section>

    <div class="dash-grid">
      <div class="stack-lg">
        <section>
          <div class="section-title"><h2>Recent assessments</h2><a class="link" href="#/staff/assessments">Manage all</a></div>
          ${recentHtml}
        </section>
        <section>
          <div class="section-title"><h2>Recent diagrams</h2><a class="link" href="#/staff/saved-diagrams">Saved diagrams</a></div>
          ${diagramsHtml}
        </section>
      </div>
      <div class="stack-lg">
        <section class="card card-pad">
          <div class="card-head"><div><div class="card-title">${icon('chart', 17)} Assessment status</div><div class="card-sub">Your assessments by lifecycle stage</div></div></div>
          <div class="stack-sm">
            ${barRow('Draft', s.assessments_draft, maxStatus)}
            ${barRow('Published', s.assessments_published, maxStatus)}
            ${barRow('Closed', s.assessments_closed, maxStatus)}
          </div>
        </section>
        <section class="card card-pad">
          <div class="card-head"><div><div class="card-title">${icon('shield', 17)} Privacy by design</div></div></div>
          <p class="muted small">NUNMATHI never shows you individual submitted answers. Staff reports include only who attended, attendance status and scores — enforced by the server, not just hidden in the interface.</p>
        </section>
      </div>
    </div>
  </div>`;

  delegateAction(root, 'go-creator', () => ctx.navigate('/staff/creator'));
  delegateAction(root, 'go-visual', () => ctx.navigate('/staff/visual'));
}

function bindRetry(root, ctx) {
  const btn = root.querySelector('[data-action="retry"]');
  if (btn) btn.addEventListener('click', () => {
    if (state.user && state.user.role === 'staff') staffDashboardPage(root, ctx); else studentDashboardPage(root, ctx);
  });
}
