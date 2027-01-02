// Account profile: display name, password change, AI status and account facts.
import { api } from '../api.js';
import { state, loadMeta } from '../store.js';
import { icon } from '../icons.js';
import {
  esc, qs, qsa, fmtDate, initials, toast, toastError, setLoading, showFormError, markFieldError, clearFieldErrors,
} from '../ui.js';

export async function profilePage(root, ctx) {
  const isStaff = state.user.role === 'staff';
  const stale = () => !!(ctx.isStale && ctx.isStale());
  ctx.setTitle('Profile');

  function draw() {
    if (stale()) return; // navigated away while an async refresh was in flight
    const u = state.user;
    const ai = state.ai;
    const limits = state.limits;
    const configured = !!(ai && ai.configured);
    const roleLabel = isStaff ? 'Staff / Educator' : 'Student';
    const memberSince = fmtDate(u.created_at);

    root.innerHTML = `<div class="page stack-lg">
      <div class="page-head">
        <div>
          <div class="page-eyebrow">Account</div>
          <h1>Profile</h1>
          <p class="page-sub">Manage your account details and password, and check the AI connection for your workspace.</p>
        </div>
      </div>

      <div class="dash-grid">
        <div class="stack-lg">
          <section class="card card-pad">
            <div class="profile-head">
              <span class="avatar lg ${isStaff ? 'staff' : ''}" data-prof="avatar">${esc(initials(u.name))}</span>
              <div class="grow">
                <div class="row-tight" style="margin-bottom:6px">
                  <h2 data-prof="name">${esc(u.name)}</h2>
                  <span class="badge ${isStaff ? 'badge-cyan' : 'badge-violet'}">${esc(roleLabel)}</span>
                </div>
                <div class="muted small">${esc(u.email)}</div>
              </div>
            </div>
            <div class="divider" style="margin:18px 0"></div>
            <dl class="kv">
              <dt>Email address</dt><dd>${esc(u.email)}</dd>
              <dt>Account type</dt><dd>${esc(roleLabel)}</dd>
              <dt>${isStaff ? 'Staff ID' : 'Student ID'}</dt><dd class="mono">${esc(u.public_id || '—')}</dd>
              <dt>Member since</dt><dd>${esc(memberSince)}</dd>
            </dl>
          </section>

          <section class="card card-pad">
            <div class="card-head" style="margin-bottom:14px">
              <div>
                <div class="card-title">${icon('profile', 17)} Display name</div>
                <p class="muted small" style="margin-top:3px">This name appears on your dashboard, in the sidebar and — for students — in staff participation lists and results.</p>
              </div>
            </div>
            <form id="profile-form" novalidate autocomplete="off">
              <div data-error-slot></div>
              <div class="field" data-field="name" style="max-width:420px">
                <label for="prof-name">Full name</label>
                <input id="prof-name" name="name" class="input" type="text" maxlength="80" value="${esc(u.name)}" autocomplete="name" required />
                <div class="hint">Between 2 and 80 characters.</div>
                <div class="error-text"></div>
              </div>
              <div class="row-tight" style="margin-top:14px">
                <button type="submit" class="btn btn-primary" id="prof-name-save">${icon('save', 16)}<span>Save name</span></button>
              </div>
            </form>
          </section>

          <section class="card card-pad">
            <div class="card-head" style="margin-bottom:14px">
              <div>
                <div class="card-title">${icon('lock', 17)} Change password</div>
                <p class="muted small" style="margin-top:3px">Changing your password signs out every other device using your account.</p>
              </div>
            </div>
            <form id="password-form" novalidate autocomplete="off">
              <div data-error-slot></div>
              <div class="stack-sm" style="max-width:440px">
                <div class="field" data-field="current_password">
                  <label for="pw-current">Current password</label>
                  <input id="pw-current" name="current_password" class="input" type="password" autocomplete="current-password" placeholder="Enter your current password" maxlength="128" required />
                  <div class="error-text"></div>
                </div>
                <div class="field" data-field="new_password">
                  <label for="pw-new">New password</label>
                  <input id="pw-new" name="new_password" class="input" type="password" autocomplete="new-password" placeholder="At least 8 characters" maxlength="128" required />
                  <div class="hint">Use 8+ characters with at least one letter and one number.</div>
                  <div class="error-text"></div>
                </div>
                <div class="field" data-field="confirm_password">
                  <label for="pw-confirm">Confirm new password</label>
                  <input id="pw-confirm" name="confirm_password" class="input" type="password" autocomplete="new-password" placeholder="Repeat your new password" maxlength="128" required />
                  <div class="error-text"></div>
                </div>
              </div>
              <div class="row-tight" style="margin-top:14px">
                <button type="submit" class="btn btn-primary" id="pw-save">${icon('shield', 16)}<span>Update password</span></button>
              </div>
            </form>
          </section>
        </div>

        <aside class="stack-lg">
          <section class="card card-pad">
            <div class="card-head" style="margin-bottom:12px">
              <div>
                <div class="card-title">${icon('sparkles', 17)} AI connection</div>
                <p class="muted small" style="margin-top:3px">Question generators, visual learning and written-answer grading all use Google Gemini on the server.</p>
              </div>
            </div>
            <div class="stack-sm">
              <div class="spread"><span class="muted small">Provider</span><span class="strong small">${esc((ai && ai.provider) || 'Google Gemini')}</span></div>
              <div class="spread"><span class="muted small">Model</span><span class="strong small mono" style="font-size:.8rem">${esc((ai && ai.model) || '—')}</span></div>
              <div class="spread"><span class="muted small">Status</span><span class="badge ${configured ? 'badge-green' : 'badge-amber'}">${configured ? 'Configured' : 'Not configured'}</span></div>
              ${limits ? `<div class="spread"><span class="muted small">AI requests limit</span><span class="strong small">${esc(limits.rate_limit_per_10min)} / 10 min</span></div>
              <div class="spread"><span class="muted small">Study material sent</span><span class="strong small">up to ${Number(limits.max_source_chars).toLocaleString()} chars</span></div>` : ''}
            </div>
            ${configured
    ? `<div class="form-note" style="margin-top:14px">${icon('checkCircle', 16)}<div>Gemini is ready. AI features will work while the server can reach Google's API.</div></div>`
    : `<div class="form-note warn" style="margin-top:14px">${icon('alert', 16)}<div><strong>GEMINI_API_KEY is not set on the server.</strong> Generators, diagram generation and AI grading are unavailable until an administrator adds the key to the server's <span class="mono">.env</span> file and restarts NUNMATHI.</div></div>`}
            <div class="row-tight" style="margin-top:12px">
              <button type="button" class="btn btn-outline btn-sm" id="ai-refresh">${icon('refresh', 15)}<span>Refresh status</span></button>
            </div>
          </section>

          <section class="card card-pad">
            <div class="card-head" style="margin-bottom:10px"><div><div class="card-title">${icon('shield', 17)} Your privacy</div></div></div>
            <ul class="tips-list">
              <li>${icon('check', 15)}<span>Your password is stored as a salted scrypt hash — never in plain text.</span></li>
              <li>${icon('check', 15)}<span>Sessions use an HttpOnly cookie and are signed out automatically when they expire.</span></li>
              <li>${icon('check', 15)}<span>${isStaff ? 'You can see attendance status and scores for assessments you created, but never individual submitted answers.' : 'Only you can open your generated questions, diagrams, attempts and results.'}</span></li>
            </ul>
          </section>
        </aside>
      </div>
    </div>`;

    bind();
  }

  function bind() {
    const profileForm = qs('#profile-form', root);
    qs('#prof-name-save', root).classList.remove('is-loading');
    profileForm.addEventListener('submit', async (e) => {
      e.preventDefault();
      clearFieldErrors(profileForm);
      const input = qs('#prof-name', profileForm);
      const name = input.value.trim().replace(/\s+/g, ' ');
      if (name.length < 2) { markFieldError(profileForm, 'name', 'Enter your full name (at least 2 characters).'); input.focus(); return; }
      if (name.length > 80) { markFieldError(profileForm, 'name', 'Keep your name to 80 characters or fewer.'); input.focus(); return; }
      const btn = qs('#prof-name-save', profileForm);
      setLoading(btn, true, 'Saving…');
      try {
        const data = await api('/auth/profile', { method: 'PUT', body: { name } });
        state.user = data.user;
        window.dispatchEvent(new CustomEvent('nunmathi:user-updated', { detail: data.user }));
        toast('Your display name has been updated.', 'success');
        draw();
      } catch (err) {
        setLoading(btn, false);
        showFormError(profileForm, err.message || 'Your profile could not be updated.');
        if (err.details && err.details.field === 'name') markFieldError(profileForm, 'name', err.message);
      }
    });

    const pwForm = qs('#password-form', root);
    pwForm.addEventListener('submit', async (e) => {
      e.preventDefault();
      clearFieldErrors(pwForm);
      const current = qs('#pw-current', pwForm).value;
      const next = qs('#pw-new', pwForm).value;
      const confirm = qs('#pw-confirm', pwForm).value;
      let bad = false;
      if (!current) { markFieldError(pwForm, 'current_password', 'Enter your current password.'); bad = true; }
      if (next.length < 8) { markFieldError(pwForm, 'new_password', 'Your new password must be at least 8 characters long.'); bad = true; }
      else if (!/[A-Za-z]/.test(next) || !/\d/.test(next)) { markFieldError(pwForm, 'new_password', 'Use at least one letter and one number.'); bad = true; }
      else if (next === current) { markFieldError(pwForm, 'new_password', 'Choose a password that is different from your current one.'); bad = true; }
      if (confirm !== next) { markFieldError(pwForm, 'confirm_password', 'The passwords do not match.'); bad = true; }
      if (bad) { showFormError(pwForm, 'Please fix the highlighted fields.'); return; }
      const btn = qs('#pw-save', pwForm);
      setLoading(btn, true, 'Updating…');
      try {
        const data = await api('/auth/change-password', { method: 'POST', body: { current_password: current, new_password: next } });
        qs('#pw-current', pwForm).value = ''; qs('#pw-new', pwForm).value = ''; qs('#pw-confirm', pwForm).value = '';
        setLoading(btn, false);
        toast(data.message || 'Password updated. Other sessions were signed out.', 'success');
      } catch (err) {
        setLoading(btn, false);
        showFormError(pwForm, err.message || 'Your password could not be updated.');
        const field = err.details && err.details.field;
        if (field === 'current_password') markFieldError(pwForm, 'current_password', err.message);
        else if (field === 'new_password' || field === 'password') markFieldError(pwForm, 'new_password', err.message);
      }
    });

    const refreshBtn = qs('#ai-refresh', root);
    if (refreshBtn) refreshBtn.addEventListener('click', async () => {
      setLoading(refreshBtn, true, 'Checking…');
      await loadMeta();
      if (stale()) return;
      setLoading(refreshBtn, false);
      toast(state.ai && state.ai.configured ? 'Gemini is configured and ready.' : 'Gemini is not configured on this server.', state.ai && state.ai.configured ? 'success' : 'info');
      draw();
    });
  }

  if (!state.ai) {
    await loadMeta();
    if (stale()) return;
  }
  draw();
}
