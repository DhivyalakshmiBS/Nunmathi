// Application chrome: auth layout host, app shell (sidebar, topbar, mobile drawer).
import { state, homeFor } from './store.js';
import { logoSvg, icon } from './icons.js';
import { esc, initials, toast, confirmDialog } from './ui.js';
import { api, setCsrf } from './api.js';
import { navigate, checkGuard, detachPage } from './router.js';

const STUDENT_NAV = [
  { section: 'Overview' },
  { label: 'Dashboard', path: '/student/dashboard', icon: 'dashboard' },
  { section: 'Question Generators' },
  { label: 'MCQ Generator', path: '/student/mcq', icon: 'mcq' },
  { label: 'Short Answer Generator', path: '/student/short', icon: 'short' },
  { label: 'Long Answer Generator', path: '/student/long', icon: 'long' },
  { label: 'Question Bank', path: '/student/bank', icon: 'bank' },
  { section: 'Study' },
  { label: 'Visual Learning', path: '/student/visual', icon: 'visual' },
  { label: 'Assessments', path: '/student/assessments', icon: 'assessments' },
  { section: 'Library' },
  { label: 'My Saved Content', path: '/student/saved', icon: 'saved' },
  { label: 'History', path: '/student/history', icon: 'history', match: ['/student/set'] },
];

const STAFF_NAV = [
  { section: 'Overview' },
  { label: 'Dashboard', path: '/staff/dashboard', icon: 'dashboard' },
  { section: 'Assessments' },
  { label: 'Assessment Creator', path: '/staff/creator', icon: 'sparkles', match: ['/staff/creator'] },
  { label: 'Manage Assessments', path: '/staff/assessments', icon: 'clipboard' },
  { label: 'Student Participation', path: '/staff/participation', icon: 'users', match: ['/staff/participation'] },
  { label: 'Results and Scores', path: '/staff/results', icon: 'chart', match: ['/staff/results'] },
  { section: 'Visual Learning' },
  { label: 'Visual Learning', path: '/staff/visual', icon: 'visual' },
  { label: 'Saved Diagrams', path: '/staff/saved-diagrams', icon: 'saved' },
];

function navHtml(role) {
  const items = role === 'staff' ? STAFF_NAV : STUDENT_NAV;
  return items.map((it) => {
    if (it.section) return `<div class="nav-label">${esc(it.section)}</div>`;
    const match = (it.match || []).join(',');
    return `<a class="nav-item" href="#${it.path}" data-nav="${esc(it.path)}" ${match ? `data-match="${esc(match)}"` : ''}>
      ${icon(it.icon, 18)}<span>${esc(it.label)}</span>
    </a>`;
  }).join('');
}

export function mountAuthChrome(root) {
  root.innerHTML = '<div id="auth-root"></div>';
  return root.querySelector('#auth-root');
}

export function mountShell(root, { onLogout }) {
  const user = state.user;
  const role = user.role;
  const isStaff = role === 'staff';
  root.innerHTML = `
    <div class="shell">
      <aside class="sidebar" id="sidebar" aria-label="Main navigation">
        <a class="brand" href="#${homeFor(user)}" aria-label="NUNMATHI home">
          <span class="brand-mark">${logoSvg(24)}</span>
          <span><span class="brand-name">NUNMATHI</span><span class="brand-tag">${isStaff ? 'Educator workspace' : 'Learner workspace'}</span></span>
        </a>
        <nav class="nav" aria-label="Primary">
          ${navHtml(role)}
        </nav>
        <div class="sidebar-foot">
          <div class="sidebar-user">
            <span class="avatar ${isStaff ? 'staff' : ''}" data-shell="avatar">${esc(initials(user.name))}</span>
            <span class="grow"><strong data-shell="user-name">${esc(user.name)}</strong><span data-shell="user-email">${esc(user.email)}</span></span>
          </div>
          <a class="nav-item" href="#${isStaff ? '/staff/profile' : '/student/profile'}" data-nav="${isStaff ? '/staff/profile' : '/student/profile'}">${icon('profile', 18)}<span>Profile</span></a>
          <button type="button" class="nav-item nav-danger" data-shell="logout">${icon('logout', 18)}<span>Logout</span></button>
        </div>
      </aside>
      <div class="sidebar-backdrop" id="sidebar-backdrop"></div>
      <div class="main">
        <header class="topbar">
          <button type="button" class="icon-btn menu-btn" id="menu-btn" aria-label="Open navigation menu" aria-expanded="false">${icon('menu', 20)}</button>
          <div class="topbar-title" id="topbar-title">Dashboard</div>
          <div class="topbar-spacer"></div>
          <span class="ai-pill" id="ai-pill" title="AI provider status"></span>
          <div class="topbar-user" title="${esc(user.name)} · ${esc(user.email)}">
            <span class="avatar ${isStaff ? 'staff' : ''}" data-shell="avatar-top">${esc(initials(user.name))}</span>
            <div class="topbar-user-meta"><strong data-shell="user-name-top">${esc(user.name)}</strong><span data-shell="user-role-id">${isStaff ? 'Staff' : 'Student'} · ${esc(user.public_id || '')}</span></div>
          </div>
        </header>
        <div id="page-slot"></div>
      </div>
    </div>`;

  const sidebar = root.querySelector('#sidebar');
  const backdrop = root.querySelector('#sidebar-backdrop');
  const menuBtn = root.querySelector('#menu-btn');
  const titleEl = root.querySelector('#topbar-title');
  const pageSlot = root.querySelector('#page-slot');
  const aiPill = root.querySelector('#ai-pill');

  const closeDrawer = () => {
    sidebar.classList.remove('open');
    backdrop.classList.remove('show');
    menuBtn.setAttribute('aria-expanded', 'false');
  };
  const openDrawer = () => {
    sidebar.classList.add('open');
    backdrop.classList.add('show');
    menuBtn.setAttribute('aria-expanded', 'true');
  };
  menuBtn.addEventListener('click', () => { sidebar.classList.contains('open') ? closeDrawer() : openDrawer(); });
  backdrop.addEventListener('click', closeDrawer);
  sidebar.addEventListener('click', (e) => { if (e.target.closest('a.nav-item') || e.target.closest('.brand')) closeDrawer(); });
  const onKey = (e) => { if (e.key === 'Escape') closeDrawer(); };
  document.addEventListener('keydown', onKey);

  function refreshAiPill() {
    const ai = state.ai;
    if (!ai) { aiPill.className = 'ai-pill'; aiPill.innerHTML = '<span class="dot"></span><span class="ai-pill-text">AI status…</span>'; return; }
    const on = !!ai.configured;
    aiPill.className = `ai-pill ${on ? 'on' : 'off'}`;
    const label = on ? esc(ai.model || 'Gemini') : 'AI not configured';
    aiPill.title = on ? `AI provider: ${ai.provider} · model: ${ai.model}` : 'Set GEMINI_API_KEY on the server to enable AI features';
    aiPill.innerHTML = `<span class="dot ${on ? 'green' : 'amber'}"></span><span class="ai-pill-text">${label}</span>`;
  }
  refreshAiPill();

  function setActive(path) {
    const links = Array.from(sidebar.querySelectorAll('a.nav-item[data-nav]'));
    let best = null; let bestLen = -1;
    for (const a of links) {
      const base = a.dataset.nav;
      const candidates = [base, ...(a.dataset.match ? a.dataset.match.split(',') : [])];
      for (const c of candidates) {
        if (path === c || path.startsWith(c + '/')) {
          if (c.length > bestLen) { best = a; bestLen = c.length; }
        }
      }
    }
    links.forEach((a) => a.classList.toggle('active', a === best));
    if (best) best.setAttribute('aria-current', 'page'); else links.forEach((a) => a.removeAttribute('aria-current'));
  }

  function setTitle(title) {
    const t = title || 'Dashboard';
    titleEl.textContent = t;
    document.title = `${t} · NUNMATHI`;
  }

  function refreshUser() {
    const u = state.user;
    if (!u) return;
    root.querySelectorAll('[data-shell="avatar"], [data-shell="avatar-top"]').forEach((el) => { el.textContent = initials(u.name); });
    root.querySelectorAll('[data-shell="user-name"], [data-shell="user-name-top"]').forEach((el) => { el.textContent = u.name; });
    const em = root.querySelector('[data-shell="user-email"]');
    if (em) em.textContent = u.email;
  }

  // Pages (e.g. Profile) can broadcast profile updates so the sidebar/topbar stay in sync.
  const onUserUpdated = (e) => {
    if (!e.detail || !state.user) return;
    state.user = { ...state.user, ...e.detail };
    const meta = root.querySelector('[data-shell="user-role-id"]');
    if (meta) meta.textContent = `${state.user.role === 'staff' ? 'Staff' : 'Student'} · ${state.user.public_id || ''}`;
    refreshUser();
  };
  window.addEventListener('nunmathi:user-updated', onUserUpdated);

  const logoutBtn = root.querySelector('[data-shell="logout"]');
  logoutBtn.addEventListener('click', async () => {
    closeDrawer();
    if (!(await checkGuard())) return;
    const ok = await confirmDialog({
      title: 'Sign out of NUNMATHI?',
      message: 'You will need to enter your email and password again to sign back in.',
      confirmLabel: 'Sign out', iconName: 'logout',
    });
    if (!ok) return;
    try { await api('/auth/logout', { method: 'POST' }); } catch (e) { /* session may already be gone */ }
    setCsrf(null);
    state.user = null; state.ai = null; state.limits = null;
    document.removeEventListener('keydown', onKey);
    detachPage();
    onLogout();
  });

  return {
    outlet: pageSlot,
    setTitle,
    setActive,
    refreshUser,
    refreshAiPill,
    closeDrawer,
    destroy() {
      document.removeEventListener('keydown', onKey);
      window.removeEventListener('nunmathi:user-updated', onUserUpdated);
      closeDrawer();
    },
  };
}
