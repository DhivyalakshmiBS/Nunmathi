// Login + registration pages.
import { api, setCsrf } from '../api.js';
import { state, homeFor, loadMeta } from '../store.js';
import { logoSvg, icon } from '../icons.js';
import { esc, qs, qsa, toast, setLoading, showFormError, markFieldError } from '../ui.js';

function heroHtml(mode) {
  const isLogin = mode === 'login';
  return `<section class="auth-hero" aria-hidden="true">
    <div>
      <a class="brand" href="#/${isLogin ? 'login' : 'register'}" tabindex="-1">
        <span class="brand-mark">${logoSvg(24)}</span>
        <span><span class="brand-name">NUNMATHI</span><span class="brand-tag">AI learning workspace</span></span>
      </a>
      <h1>${isLogin ? 'Learn smarter.<br>Teach better.' : 'Your AI study and<br>assessment workspace.'}</h1>
      <p class="lead">${isLogin
        ? 'One calm workspace for generating exam-ready questions, turning notes into diagrams, and running fair, timed assessments.'
        : 'Create a free student account in seconds, or join with your staff access code to build and run assessments.'}</p>
      <div class="auth-features">
        <div class="auth-feature"><span class="auth-feature-icon">${icon('sparkles', 18)}</span><div><strong>Question generators</strong><span>MCQs, short and long answers, and custom question banks with exact Bloom\'s and difficulty control.</span></div></div>
        <div class="auth-feature"><span class="auth-feature-icon">${icon('visual', 18)}</span><div><strong>Visual learning</strong><span>AI flowcharts and mind maps you can edit, re-arrange, colour and export as SVG, PNG or PDF.</span></div></div>
        <div class="auth-feature"><span class="auth-feature-icon">${icon('assessments', 18)}</span><div><strong>Assessments with integrity</strong><span>Access-code assessments with timers, autosave and instant results — staff only ever see attendance and scores.</span></div></div>
      </div>
    </div>
    <div class="auth-hero-foot">Secure sessions · Role-based access · Privacy-first gradebook</div>
  </section>`;
}

function mobileBrandHtml() {
  return `<div class="auth-mobile-brand">
    <a class="brand" href="#/login"><span class="brand-mark">${logoSvg(24)}</span><span><span class="brand-name">NUNMATHI</span><span class="brand-tag">AI learning workspace</span></span></a>
  </div>`;
}

/** Only allow same-app relative redirects. */
export function safeNext(query, fallback) {
  const next = query && query.next ? String(query.next) : '';
  if (next.startsWith('/') && !next.startsWith('//') && !next.startsWith('/login') && !next.startsWith('/register')) return next;
  return fallback;
}

export async function loginPage(root, ctx) {
  ctx.setTitle('Sign in');
  document.title = 'Sign in · NUNMATHI';
  root.innerHTML = `<div class="auth-wrap">
    ${heroHtml('login')}
    <section class="auth-panel">
      <div class="auth-card">
        ${mobileBrandHtml()}
        <h2>Welcome back</h2>
        <p class="sub">Sign in to continue to your NUNMATHI workspace.</p>
        <form id="login-form" novalidate autocomplete="on">
          <div data-error-slot></div>
          <div class="stack-sm" style="margin-top:12px">
            <div class="field" data-field="email">
              <label for="login-email">Email address</label>
              <input id="login-email" name="email" class="input" type="email" autocomplete="email" placeholder="you@example.com" required />
              <div class="error-text"></div>
            </div>
            <div class="field" data-field="password">
              <label for="login-password">Password</label>
              <div style="position:relative">
                <input id="login-password" name="password" class="input" type="password" autocomplete="current-password" placeholder="Enter your password" required style="padding-right:46px" />
                <button type="button" class="icon-btn" id="toggle-password" aria-label="Show password" style="position:absolute;right:4px;top:50%;transform:translateY(-50%);width:36px;height:36px">${icon('eye', 17)}</button>
              </div>
              <div class="error-text"></div>
            </div>
            <button type="submit" class="btn btn-primary btn-lg" id="login-submit" style="width:100%;margin-top:8px"><span>Sign in</span>${icon('arrowRight', 17)}</button>
          </div>
        </form>
        <div class="auth-alt">New to NUNMATHI? <a href="#/register">Create an account</a></div>
        <div class="demo-note">${icon('info', 14)} Students can register instantly. Staff registration needs the access code configured by your administrator.</div>
      </div>
    </section>
  </div>`;

  const form = qs('#login-form', root);
  const pw = qs('#login-password', root);
  const toggle = qs('#toggle-password', root);
  toggle.addEventListener('click', () => {
    const show = pw.type === 'password';
    pw.type = show ? 'text' : 'password';
    toggle.innerHTML = icon(show ? 'eyeOff' : 'eye', 17);
    toggle.setAttribute('aria-label', show ? 'Hide password' : 'Show password');
  });

  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    qsa('.field.has-error', form).forEach((f) => f.classList.remove('has-error'));
    form.querySelector('[data-error-slot]').innerHTML = '';
    const email = qs('#login-email', form).value.trim();
    const password = pw.value;
    let bad = false;
    if (!email || !/^[^@\s]+@[^@\s]+\.[^@\s]{2,}$/.test(email)) { markFieldError(form, 'email', 'Enter a valid email address.'); bad = true; }
    if (!password) { markFieldError(form, 'password', 'Enter your password.'); bad = true; }
    if (bad) return;
    const btn = qs('#login-submit', form);
    setLoading(btn, true, 'Signing in…');
    try {
      const data = await api('/auth/login', { method: 'POST', body: { email, password } });
      setCsrf(data.csrf_token);
      state.user = data.user;
      await loadMeta();
      toast(`Welcome back, ${data.user.name.split(' ')[0]}!`, 'success');
      ctx.navigate(safeNext(ctx.query, homeFor(data.user)), { replace: true });
    } catch (err) {
      setLoading(btn, false);
      showFormError(form, err.message || 'Sign in failed.');
      if (err.details && err.details.field === 'password') markFieldError(form, 'password', err.message);
      if (err.details && err.details.field === 'email') markFieldError(form, 'email', err.message);
    }
  });
  const first = qs('#login-email', root);
  if (first) setTimeout(() => first.focus(), 60);
}

export async function registerPage(root, ctx) {
  ctx.setTitle('Create account');
  document.title = 'Create account · NUNMATHI';
  root.innerHTML = `<div class="auth-wrap">
    ${heroHtml('register')}
    <section class="auth-panel">
      <div class="auth-card">
        ${mobileBrandHtml()}
        <h2>Create your account</h2>
        <p class="sub">Pick your role, then tell us who you are.</p>
        <form id="register-form" novalidate autocomplete="on">
          <div data-error-slot></div>
          <div class="stack-sm" style="margin-top:12px">
            <div class="field">
              <span class="field-label">I am joining as</span>
              <div class="choice-row" role="radiogroup" aria-label="Account type">
                <label class="choice-card">
                  <input type="radio" name="role" value="student" checked />
                  <span class="choice-icon">${icon('book', 18)}</span>
                  <span><strong>Student</strong><small>Generate questions, study visually and take assessments</small></span>
                </label>
                <label class="choice-card">
                  <input type="radio" name="role" value="staff" />
                  <span class="choice-icon">${icon('users', 18)}</span>
                  <span><strong>Staff / Educator</strong><small>Create assessments and track attendance &amp; scores</small></span>
                </label>
              </div>
            </div>
            <div class="field" data-field="name">
              <label for="reg-name">Full name</label>
              <input id="reg-name" name="name" class="input" type="text" autocomplete="name" placeholder="e.g. Amina Okafor" maxlength="80" required />
              <div class="error-text"></div>
            </div>
            <div class="field" data-field="email">
              <label for="reg-email">Email address</label>
              <input id="reg-email" name="email" class="input" type="email" autocomplete="email" placeholder="you@example.com" maxlength="254" required />
              <div class="error-text"></div>
            </div>
            <div class="form-grid" style="gap:12px">
              <div class="field" data-field="password">
                <label for="reg-password">Password</label>
                <input id="reg-password" name="password" class="input" type="password" autocomplete="new-password" placeholder="At least 8 characters" maxlength="128" required />
                <div class="error-text"></div>
              </div>
              <div class="field" data-field="confirm">
                <label for="reg-confirm">Confirm password</label>
                <input id="reg-confirm" name="confirm" class="input" type="password" autocomplete="new-password" placeholder="Repeat password" maxlength="128" required />
                <div class="error-text"></div>
              </div>
            </div>
            <div class="hint" style="margin-top:-4px">Use 8+ characters with at least one letter and one number.</div>
            <div class="field" id="staff-code-field" hidden>
              <label for="reg-staff-code">Staff access code</label>
              <input id="reg-staff-code" name="staff_code" class="input" type="text" autocomplete="off" placeholder="Provided by your administrator" maxlength="128" />
              <div class="hint">Staff accounts can create assessments and view attendance and scores. Students never see other students\' data.</div>
              <div class="error-text"></div>
            </div>
            <button type="submit" class="btn btn-primary btn-lg" id="reg-submit" style="width:100%;margin-top:8px"><span>Create account</span>${icon('arrowRight', 17)}</button>
          </div>
        </form>
        <div class="auth-alt">Already have an account? <a href="#/login">Sign in</a></div>
      </div>
    </section>
  </div>`;

  const form = qs('#register-form', root);
  const staffField = qs('#staff-code-field', form);
  const staffInput = qs('#reg-staff-code', form);
  const pw = qs('#reg-password', form);

  qsa('input[name="role"]', form).forEach((r) => r.addEventListener('change', () => {
    const isStaff = qs('input[name="role"]:checked', form).value === 'staff';
    staffField.hidden = !isStaff;
    staffInput.required = isStaff;
    if (!isStaff) { staffField.classList.remove('has-error'); staffInput.value = ''; }
  }));

  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    qsa('.field.has-error', form).forEach((f) => f.classList.remove('has-error'));
    form.querySelector('[data-error-slot]').innerHTML = '';
    const role = qs('input[name="role"]:checked', form).value;
    const name = qs('#reg-name', form).value.trim();
    const email = qs('#reg-email', form).value.trim();
    const password = pw.value;
    const confirm = qs('#reg-confirm', form).value;
    const staffCode = staffInput.value.trim();
    let bad = false;
    if (name.length < 2) { markFieldError(form, 'name', 'Enter your full name (at least 2 characters).'); bad = true; }
    if (!/^[^@\s]+@[^@\s]+\.[^@\s]{2,}$/.test(email)) { markFieldError(form, 'email', 'Enter a valid email address.'); bad = true; }
    if (password.length < 8) { markFieldError(form, 'password', 'Password must be at least 8 characters long.'); bad = true; }
    else if (!/[A-Za-z]/.test(password) || !/\d/.test(password)) { markFieldError(form, 'password', 'Password must contain at least one letter and one number.'); bad = true; }
    if (confirm !== password) { markFieldError(form, 'confirm', 'Passwords do not match.'); bad = true; }
    if (role === 'staff' && !staffCode) { markFieldError(form, 'staff_code', 'Enter the staff access code.'); bad = true; }
    if (bad) return;

    const btn = qs('#reg-submit', form);
    setLoading(btn, true, 'Creating account…');
    const body = { name, email, password, role };
    if (role === 'staff') body.staff_code = staffCode;
    try {
      const data = await api('/auth/register', { method: 'POST', body });
      setCsrf(data.csrf_token);
      state.user = data.user;
      await loadMeta();
      toast(`Welcome to NUNMATHI, ${data.user.name.split(' ')[0]}!`, 'success');
      ctx.navigate(homeFor(data.user), { replace: true });
    } catch (err) {
      setLoading(btn, false);
      showFormError(form, err.message || 'Registration failed.');
      const field = err.details && err.details.field;
      if (field === 'staff_code') { staffField.hidden = false; markFieldError(form, 'staff_code', err.message); }
      else if (field === 'confirm' || field === 'password' || field === 'email' || field === 'name') markFieldError(form, field, err.message);
      else if (err.code === 'invalid_staff_code' || err.code === 'staff_registration_disabled') {
        staffField.hidden = false;
        markFieldError(form, 'staff_code', err.message);
      }
    }
  });
}
