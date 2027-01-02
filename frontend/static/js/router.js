// Hash-based SPA router with auth / role guards and page-level navigation guards.
import { state, homeFor } from './store.js';
import { icon } from './icons.js';
import { esc } from './ui.js';

let routes = [];
let chrome = null;          // { ensure(route, path) -> outlet, setTitle(title) }
let currentCleanup = null;
let activePath = null;
let guardFn = null;
let ignoreNextHash = false;
// Navigation bookkeeping. Async pages receive ctx.isStale() and must stop touching the
// shared outlet once a newer navigation has committed (or the page was detached), so a
// slow response from a page the user already left can never overwrite the current page.
let navSeq = 0;             // bumped every time a navigation commits
let renderReqSeq = 0;       // bumped every time a render is requested (supersedes pending renders)

export function configureRouter(c) { chrome = c; }
export function defineRoutes(list) { routes = list; }

/** Page-level guard: return true (or resolve true) to allow navigation away. */
export function setGuard(fn) { guardFn = fn; }
export function clearGuard() { guardFn = null; }
export async function checkGuard() {
  if (!guardFn) return true;
  try { return (await guardFn()) !== false; } catch (e) { console.error(e); return false; }
}
export function hasGuard() { return !!guardFn; }

function splitHash() {
  const raw = location.hash.startsWith('#') ? location.hash.slice(1) : '';
  const qIndex = raw.indexOf('?');
  const pathPart = qIndex >= 0 ? raw.slice(0, qIndex) : raw;
  const queryPart = qIndex >= 0 ? raw.slice(qIndex + 1) : '';
  const query = {};
  new URLSearchParams(queryPart).forEach((v, k) => { query[k] = v; });
  let path = pathPart || '/';
  if (!path.startsWith('/')) path = '/' + path;
  if (path.length > 1 && path.endsWith('/')) path = path.slice(0, -1);
  return { path, query, raw, full: raw || '/' };
}

export function currentLocation() { return splitHash(); }

export function navigate(path, { replace = false } = {}) {
  const clean = path.startsWith('/') ? path : '/' + path;
  const target = '#' + clean;
  if (location.hash === target) { render(); return; }
  if (replace) {
    history.replaceState(null, '', target);
    render(true);
  } else {
    location.hash = target;
  }
}

function matchRoute(path) {
  for (const r of routes) {
    if (r.path === path) return { route: r, params: {} };
    if (!r.path.includes(':')) continue;
    const keys = [];
    const pattern = r.path.replace(/:[^/]+/g, (m) => { keys.push(m.slice(1)); return '([^/]+)'; });
    const m = new RegExp('^' + pattern + '$').exec(path);
    if (m) {
      const params = {};
      keys.forEach((k, i) => { try { params[k] = decodeURIComponent(m[i + 1]); } catch (e) { params[k] = m[i + 1]; } });
      return { route: r, params };
    }
  }
  return null;
}

function replaceTo(path) { history.replaceState(null, '', '#' + path); }

function notFoundHtml() {
  return `<div class="page page-narrow"><div class="card card-pad">
    <div class="empty">
      <div class="empty-icon">${icon('search', 26)}</div>
      <h3>Page not found</h3>
      <p>The page you are looking for does not exist or may have moved.</p>
      <button type="button" class="btn btn-primary" data-action="go-home"><span>Back to dashboard</span></button>
    </div>
  </div></div>`;
}

async function render(force = false) {
  if (!chrome) return;
  const reqId = ++renderReqSeq;
  if (!force && guardFn) {
    const ok = await checkGuard();
    // A newer navigation was requested while the guard was open; let that one win.
    if (reqId !== renderReqSeq) return;
    if (!ok) {
      ignoreNextHash = true;
      const restore = '#' + (activePath || (state.user ? homeFor(state.user) : '/login'));
      if (location.hash !== restore) location.hash = restore;
      return;
    }
  }
  if (reqId !== renderReqSeq) return;
  guardFn = null;

  for (let hops = 0; hops < 6; hops++) {
    const loc = splitHash();
    const match = loc.path === '/' ? null : matchRoute(loc.path);
    let target = null;

    if (loc.path === '/') {
      target = state.user ? homeFor(state.user) : '/login';
    } else if (!match) {
      if (!state.user) target = '/login';
    } else if (match.route.public && state.user) {
      target = homeFor(state.user);
    } else if (!match.route.public && !state.user) {
      const next = encodeURIComponent(loc.full);
      target = `/login?next=${next}`;
    } else if (match.route.role && state.user.role !== match.route.role) {
      target = homeFor(state.user);
    }

    if (target) { replaceTo(target); continue; }

    // Commit the navigation.
    if (currentCleanup) {
      try { currentCleanup(); } catch (e) { console.error('Cleanup failed', e); }
      currentCleanup = null;
    }
    guardFn = null;
    activePath = loc.path;

    const route = match ? match.route : null;
    const outlet = chrome.ensure(route, loc.path);
    if (!outlet) return;
    window.scrollTo(0, 0);

    if (!route) {
      outlet.innerHTML = notFoundHtml();
      chrome.setTitle('Page not found');
      const btn = outlet.querySelector('[data-action="go-home"]');
      if (btn) btn.addEventListener('click', () => navigate(homeFor(state.user)));
      return;
    }

    const navId = ++navSeq;
    const ctx = {
      params: match ? match.params : {},
      query: loc.query,
      setTitle: (t) => { if (navId === navSeq) chrome.setTitle(t); },
      navigate,
      isStale: () => navId !== navSeq,
    };
    chrome.setTitle(route.title || '');
    try {
      const cleanup = await route.page(outlet, ctx);
      // Only the page that is still current owns the outlet's cleanup slot.
      if (navId === navSeq) currentCleanup = typeof cleanup === 'function' ? cleanup : null;
    } catch (err) {
      if (navId !== navSeq) return;
      console.error('Page failed to render:', err);
      outlet.innerHTML = `<div class="page page-narrow"><div class="card card-pad"><div class="empty">
        <div class="empty-icon">${icon('alert', 26)}</div>
        <h3>Something went wrong</h3>
        <p>${esc(err && err.message ? err.message : 'This page could not be loaded.')}</p>
        <button type="button" class="btn btn-primary" data-action="retry-page"><span>Try again</span></button>
      </div></div></div>`;
      const btn = outlet.querySelector('[data-action="retry-page"]');
      if (btn) btn.addEventListener('click', () => render(true));
    }
    return;
  }
  replaceTo(state.user ? homeFor(state.user) : '/login');
}

function onHashChange() {
  if (ignoreNextHash) { ignoreNextHash = false; return; }
  render();
}

export function startRouter() {
  window.addEventListener('hashchange', onHashChange);
  render(true);
}

/** Clear the mounted page (call before swapping chrome after login/logout). */
export function detachPage() {
  guardFn = null;
  activePath = null;
  // Invalidate in-flight pages and pending renders: the outlet is about to be replaced.
  navSeq += 1;
  renderReqSeq += 1;
  if (currentCleanup) {
    try { currentCleanup(); } catch (e) { console.error(e); }
    currentCleanup = null;
  }
}
