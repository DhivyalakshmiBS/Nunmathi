// Shared UI helpers: escaping, formatting, toasts, modals, menus.
import { icon } from './icons.js';

/* ---------------- text / escaping ---------------- */
export function esc(value) {
  if (value === null || value === undefined) return '';
  return String(value)
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}

/** Escape for use inside a single-quoted JS string in an HTML attribute is never needed:
 *  we bind listeners programmatically and only use data-* attributes for ids. */
export function attr(value) { return esc(value); }

/* ---------------- formatting ---------------- */
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

export function fmtDate(iso, { time = false, year = true } = {}) {
  if (!iso) return '—';
  const d = new Date(iso);
  if (isNaN(d.getTime())) return '—';
  let out = `${String(d.getDate()).padStart(2, '0')} ${MONTHS[d.getMonth()]}`;
  if (year) out += ` ${d.getFullYear()}`;
  if (time) out += `, ${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
  return out;
}

export function fmtDateTime(iso) { return iso ? fmtDate(iso, { time: true }) : '—'; }

export function timeAgo(iso) {
  if (!iso) return '—';
  const d = new Date(iso).getTime();
  if (isNaN(d)) return '—';
  const diff = Date.now() - d;
  if (diff < 45 * 1000) return 'just now';
  if (diff < 3600 * 1000) return `${Math.max(1, Math.round(diff / 60000))} min ago`;
  if (diff < 86400 * 1000) return `${Math.round(diff / 3600000)} h ago`;
  if (diff < 7 * 86400 * 1000) return `${Math.round(diff / 86400000)} d ago`;
  return fmtDate(iso);
}

export function fmtNum(value, digits = 0) {
  if (value === null || value === undefined || isNaN(Number(value))) return '—';
  return Number(value).toLocaleString(undefined, { maximumFractionDigits: digits, minimumFractionDigits: 0 });
}

/** Number without pointless trailing zeros: 7.5, 8, 6.25 */
export function fmtMark(value) {
  if (value === null || value === undefined || isNaN(Number(value))) return '—';
  return String(Math.round(Number(value) * 100) / 100);
}

export function pct(value, digits = 1) {
  if (value === null || value === undefined || isNaN(Number(value))) return '—';
  return `${Number(value).toFixed(digits).replace(/\.0+$/, '')}%`;
}

export function initials(name) {
  const parts = String(name || '').trim().split(/\s+/).filter(Boolean);
  if (!parts.length) return '?';
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return (parts[0][0] + parts[parts.length - 1][0]).toUpperCase();
}

export function slugify(text) {
  return String(text || '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 48) || 'item';
}

export function clamp(n, min, max) { return Math.min(max, Math.max(min, n)); }

export function pluralize(n, one, many) { return `${n} ${n === 1 ? one : (many || one + 's')}`; }

/* ---------------- DOM helpers ---------------- */
export function qs(sel, root = document) { return root.querySelector(sel); }
export function qsa(sel, root = document) { return Array.from(root.querySelectorAll(sel)); }

export function debounce(fn, ms = 300) {
  let t = null;
  const wrapped = (...args) => { clearTimeout(t); t = setTimeout(() => fn(...args), ms); };
  wrapped.cancel = () => clearTimeout(t);
  wrapped.flush = (...args) => { clearTimeout(t); fn(...args); };
  return wrapped;
}

export function uid(prefix = 'id') {
  return `${prefix}-${Math.random().toString(36).slice(2, 9)}`;
}

export function sleep(ms) { return new Promise((r) => setTimeout(r, ms)); }

/* ---------------- date inputs ---------------- */
export function toLocalInput(iso) {
  if (!iso) return '';
  const d = new Date(iso);
  if (isNaN(d.getTime())) return '';
  const pad = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

export function fromLocalInput(value) {
  if (!value) return null;
  const d = new Date(value);
  if (isNaN(d.getTime())) return null;
  return d.toISOString();
}

/* ---------------- toasts ---------------- */
export function toast(message, type = 'success', title = '') {
  const stack = document.getElementById('toasts');
  if (!stack) return;
  const el = document.createElement('div');
  el.className = `toast ${type}`;
  el.setAttribute('role', type === 'error' ? 'alert' : 'status');
  const ic = type === 'success' ? 'checkCircle' : type === 'error' ? 'alert' : 'info';
  el.innerHTML = `<span class="toast-icon">${icon(ic, 19)}</span>
    <div class="grow">${title ? `<strong>${esc(title)}</strong>` : ''}<span>${esc(message)}</span></div>
    <button class="toast-close" type="button" aria-label="Dismiss">${icon('x', 15)}</button>`;
  const remove = () => { el.classList.add('leaving'); setTimeout(() => el.remove(), 220); };
  el.querySelector('.toast-close').addEventListener('click', remove);
  stack.appendChild(el);
  while (stack.children.length > 4) stack.firstElementChild.remove();
  setTimeout(remove, type === 'error' ? 7000 : 4200);
}

export function toastError(err, fallback = 'Something went wrong. Please try again.') {
  const message = err && err.message ? err.message : fallback;
  toast(message, 'error');
}

/* ---------------- modals ---------------- */
function syncBodyLock() {
  const root = document.getElementById('modal-root');
  document.body.classList.toggle('modal-open', !!root && root.children.length > 0);
}

/**
 * openModal({ title, body, actions, size, dismissible, onClose })
 * - body: HTML string or Node
 * - actions: [{ label, variant, icon, onClick: async ({close}) => {}, close: true, id, disabled }]
 * Returns { close, el, body, footer }
 */
export function openModal({ title = '', body = '', actions = [], size = '', dismissible = true, onClose = null, cls = '' } = {}) {
  const root = document.getElementById('modal-root');
  const opener = document.activeElement;
  const backdrop = document.createElement('div');
  backdrop.className = 'modal-backdrop';
  const modal = document.createElement('div');
  modal.className = `modal ${size} ${cls}`.trim();
  modal.setAttribute('role', 'dialog');
  modal.setAttribute('aria-modal', 'true');
  modal.setAttribute('aria-label', title || 'Dialog');
  modal.innerHTML = `
    <div class="modal-head"><h3>${esc(title)}</h3>${dismissible ? `<button type="button" class="icon-btn modal-close" aria-label="Close dialog">${icon('x', 18)}</button>` : ''}</div>
    <div class="modal-body"></div>
    <div class="modal-foot"></div>`;
  const bodyEl = modal.querySelector('.modal-body');
  if (body instanceof Node) bodyEl.appendChild(body); else bodyEl.innerHTML = body || '';
  const foot = modal.querySelector('.modal-foot');
  let closed = false;
  const close = (result) => {
    if (closed) return;
    closed = true;
    document.removeEventListener('keydown', onKey);
    backdrop.remove();
    syncBodyLock();
    if (opener && typeof opener.focus === 'function' && document.contains(opener)) opener.focus({ preventScroll: true });
    if (typeof onClose === 'function') onClose(result);
  };
  const onKey = (e) => {
    if (e.key === 'Escape' && dismissible) { e.stopPropagation(); close(); return; }
    if (e.key === 'Tab') {
      const focusables = qsa('button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])', modal)
        .filter((n) => n.offsetParent !== null);
      if (!focusables.length) return;
      const first = focusables[0]; const last = focusables[focusables.length - 1];
      if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus(); }
      else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
    }
  };
  for (const act of actions) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = `btn ${act.variant || 'btn-outline'}`;
    if (act.id) btn.dataset.action = act.id;
    if (act.disabled) btn.disabled = true;
    btn.innerHTML = `${act.icon ? icon(act.icon, 16) : ''}<span>${esc(act.label)}</span>`;
    btn.addEventListener('click', async () => {
      if (btn.classList.contains('is-loading')) return;
      if (!act.onClick) { if (act.close !== false) close(); return; }
      try {
        if (act.loading !== false) btn.classList.add('is-loading');
        const res = await act.onClick({ close, btn, body: bodyEl, modal });
        if (res !== false && act.close !== false) close(res);
      } catch (err) {
        toastError(err);
      } finally {
        btn.classList.remove('is-loading');
      }
    });
    foot.appendChild(btn);
  }
  if (!actions.length) foot.remove();
  backdrop.appendChild(modal);
  backdrop.addEventListener('mousedown', (e) => { if (e.target === backdrop && dismissible) close(); });
  const closeBtn = modal.querySelector('.modal-close');
  if (closeBtn) closeBtn.addEventListener('click', () => close());
  document.addEventListener('keydown', onKey);
  root.appendChild(backdrop);
  syncBodyLock();
  setTimeout(() => {
    const target = qsa('input:not([type=hidden]):not([disabled]), select:not([disabled]), textarea:not([disabled]), button:not([disabled])', bodyEl)[0] || modal.querySelector('.modal-foot .btn') || modal;
    if (target && typeof target.focus === 'function') {
      if (target === modal) { modal.tabIndex = -1; }
      target.focus({ preventScroll: true });
    }
  }, 30);
  return { close, el: modal, body: bodyEl, footer: foot };
}

export function confirmDialog({ title = 'Are you sure?', message = '', confirmLabel = 'Confirm', cancelLabel = 'Cancel', danger = false, iconName = '' } = {}) {
  return new Promise((resolve) => {
    let settled = false;
    const finish = (val) => { if (!settled) { settled = true; resolve(val); } };
    const body = `
      <div class="row-top">
        ${iconName ? `<span class="stat-icon ${danger ? 'pink' : ''}" style="flex:0 0 auto">${icon(iconName, 19)}</span>` : ''}
        <div class="grow">${message || ''}</div>
      </div>`;
    openModal({
      title, body, dismissible: true,
      onClose: () => finish(false),
      actions: [
        { label: cancelLabel, variant: 'btn-ghost', onClick: ({ close }) => { finish(false); close(); return false; } },
        { label: confirmLabel, variant: danger ? 'btn-danger-solid' : 'btn-primary', id: 'confirm', onClick: ({ close }) => { finish(true); close(); return false; } },
      ],
    });
  });
}

export function promptDialog({ title = 'Rename', label = 'Name', value = '', placeholder = '', confirmLabel = 'Save', maxLength = 160, help = '' } = {}) {
  return new Promise((resolve) => {
    let settled = false;
    const finish = (val) => { if (!settled) { settled = true; resolve(val); } };
    const body = `
      <div class="field">
        <label for="prompt-input">${esc(label)}</label>
        <input id="prompt-input" class="input" type="text" value="${esc(value)}" placeholder="${esc(placeholder)}" maxlength="${maxLength}" autocomplete="off" />
        ${help ? `<div class="hint">${esc(help)}</div>` : ''}
        <div class="error-text" id="prompt-error"></div>
      </div>`;
    const modal = openModal({
      title, body, dismissible: true,
      onClose: () => finish(null),
      actions: [
        { label: 'Cancel', variant: 'btn-ghost', onClick: ({ close }) => { finish(null); close(); return false; } },
        {
          label: confirmLabel, variant: 'btn-primary', id: 'prompt-save',
          onClick: ({ close }) => {
            const input = modal.body.querySelector('#prompt-input');
            const v = input.value.trim();
            if (!v) {
              const field = input.closest('.field');
              field.classList.add('has-error');
              field.querySelector('.error-text').textContent = 'This field cannot be empty.';
              input.focus();
              return false;
            }
            finish(v); close(); return false;
          },
        },
      ],
    });
    const input = modal.body.querySelector('#prompt-input');
    input.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); modal.footer.querySelector('[data-action="prompt-save"]').click(); } });
    input.addEventListener('input', () => { input.closest('.field').classList.remove('has-error'); });
    setTimeout(() => { input.focus(); input.select(); }, 40);
  });
}

export function infoDialog({ title = 'Notice', message = '', confirmLabel = 'Got it', iconName = '' } = {}) {
  return new Promise((resolve) => {
    openModal({
      title, dismissible: true, onClose: () => resolve(true),
      body: `<div class="row-top">${iconName ? `<span class="stat-icon cyan" style="flex:0 0 auto">${icon(iconName, 19)}</span>` : ''}<div class="grow">${message}</div></div>`,
      actions: [{ label: confirmLabel, variant: 'btn-primary', onClick: ({ close }) => { close(); return false; } }],
    });
  });
}

/* ---------------- floating menu (position: fixed) ---------------- */
export function openMenu(anchor, items, { align = 'right', width = 220 } = {}) {
  const existing = document.querySelector('.menu.floating');
  if (existing) existing.remove();
  const menu = document.createElement('div');
  menu.className = 'menu floating';
  menu.style.position = 'fixed';
  menu.style.minWidth = `${width}px`;
  menu.style.zIndex = '1100';
  for (const it of items) {
    if (it.sep) { const s = document.createElement('div'); s.className = 'menu-sep'; menu.appendChild(s); continue; }
    if (it.label && it.header) { const l = document.createElement('div'); l.className = 'menu-label'; l.textContent = it.label; menu.appendChild(l); continue; }
    const b = document.createElement('button');
    b.type = 'button';
    b.className = `menu-item ${it.danger ? 'danger' : ''}`;
    if (it.id) b.dataset.action = it.id;
    if (it.disabled) b.disabled = true;
    b.innerHTML = `${it.icon ? icon(it.icon, 16) : ''}<span class="grow">${esc(it.label)}</span>${it.hint ? `<span class="tiny muted">${esc(it.hint)}</span>` : ''}`;
    b.addEventListener('click', (e) => {
      e.stopPropagation();
      close();
      if (it.onClick) it.onClick(e);
    });
    menu.appendChild(b);
  }
  document.body.appendChild(menu);
  const rect = anchor.getBoundingClientRect();
  const mw = menu.offsetWidth; const mh = menu.offsetHeight;
  let left = align === 'right' ? rect.right - mw : rect.left;
  left = Math.max(8, Math.min(left, window.innerWidth - mw - 8));
  let top = rect.bottom + 6;
  if (top + mh > window.innerHeight - 8) top = Math.max(8, rect.top - mh - 6);
  menu.style.left = `${left}px`;
  menu.style.top = `${top}px`;
  const close = () => {
    menu.remove();
    document.removeEventListener('mousedown', onOutside, true);
    document.removeEventListener('keydown', onKey, true);
    window.removeEventListener('resize', close);
    window.removeEventListener('scroll', onScroll, true);
  };
  function onOutside(e) { if (!menu.contains(e.target) && e.target !== anchor && !anchor.contains(e.target)) close(); }
  function onKey(e) { if (e.key === 'Escape') { close(); anchor.focus && anchor.focus(); } }
  function onScroll(e) { if (!menu.contains(e.target)) close(); }
  setTimeout(() => {
    document.addEventListener('mousedown', onOutside, true);
    document.addEventListener('keydown', onKey, true);
    window.addEventListener('resize', close);
    window.addEventListener('scroll', onScroll, true);
  }, 0);
  return close;
}

/* ---------------- misc ---------------- */
export function setLoading(btn, loading, loadingLabel = '') {
  if (!btn) return;
  const label = btn.querySelector('span');
  if (loading) {
    if (!btn.dataset.originalHtml) btn.dataset.originalHtml = btn.innerHTML;
    btn.classList.add('is-loading');
    btn.disabled = true;
    if (label && loadingLabel) label.textContent = loadingLabel;
    else if (loadingLabel && !label) btn.textContent = loadingLabel;
  } else {
    btn.classList.remove('is-loading');
    btn.disabled = false;
    if (btn.dataset.originalHtml) { btn.innerHTML = btn.dataset.originalHtml; delete btn.dataset.originalHtml; }
  }
}

export async function copyText(text) {
  try {
    if (navigator.clipboard && window.isSecureContext) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch (e) { /* fall through to legacy path */ }
  try {
    const ta = document.createElement('textarea');
    ta.value = text; ta.style.position = 'fixed'; ta.style.opacity = '0';
    document.body.appendChild(ta); ta.select();
    const ok = document.execCommand('copy');
    ta.remove();
    return ok;
  } catch (e) { return false; }
}

export function emptyState({ iconName = 'folder', title = 'Nothing here yet', text = '', actionLabel = '', action = '', actionIcon = '' } = {}) {
  return `<div class="empty">
    <div class="empty-icon">${icon(iconName, 26)}</div>
    <h3>${esc(title)}</h3>
    ${text ? `<p>${text}</p>` : ''}
    ${actionLabel ? `<button type="button" class="btn btn-primary" data-action="${esc(action)}">${actionIcon ? icon(actionIcon, 16) : ''}<span>${esc(actionLabel)}</span></button>` : ''}
  </div>`;
}

export function clearFieldErrors(root) {
  qsa('.field.has-error', root).forEach((f) => f.classList.remove('has-error'));
  qsa('.form-error', root).forEach((f) => { if (f.dataset.dynamic !== '1') f.remove(); });
}

/** Show a form-level error banner at the top of `root` (inside `[data-error-slot]` or prepended). */
export function showFormError(root, message) {
  let slot = root.querySelector('[data-error-slot]');
  if (!slot) {
    slot = document.createElement('div');
    slot.dataset.errorSlot = '';
    root.prepend(slot);
  }
  slot.innerHTML = `<div class="form-error" role="alert" data-dynamic="1">${icon('alert', 17)}<div>${esc(message)}</div></div>`;
  slot.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
}

/** Mark a field invalid given its input name. */
export function markFieldError(root, name, message = 'Please check this field.') {
  const input = root.querySelector(`[name="${name}"]`);
  if (!input) return false;
  const field = input.closest('.field');
  if (field) {
    field.classList.add('has-error');
    const err = field.querySelector('.error-text');
    if (err) err.textContent = message;
  }
  return true;
}

export function fieldWrap(name, label, control, { hint = '', optional = false, full = false } = {}) {
  return `<div class="field ${full ? 'full' : ''}" data-field="${esc(name)}">
    <label for="${esc(name)}">${esc(label)}${optional ? ' <span class="optional">(optional)</span>' : ''}</label>
    ${control}
    ${hint ? `<div class="hint">${esc(hint)}</div>` : ''}
    <div class="error-text"></div>
  </div>`;
}

/** Renders a loading placeholder and returns nothing; caller replaces container later. */
export function loadingHtml(text = 'Loading…') {
  return `<div class="loading-block"><div class="spinner lg"></div><div>${esc(text)}</div></div>`;
}

/** Bind one or more action handlers inside a container by data-action name. */
export function onAction(root, action, handler, event = 'click') {
  qsa(`[data-action="${action}"]`, root).forEach((el) => el.addEventListener(event, (e) => handler(e, el)));
}

/** Delegated action binding for dynamic lists. */
export function delegateAction(root, action, handler, event = 'click') {
  root.addEventListener(event, (e) => {
    const el = e.target.closest(`[data-action="${action}"]`);
    if (el && root.contains(el)) handler(e, el);
  });
}
