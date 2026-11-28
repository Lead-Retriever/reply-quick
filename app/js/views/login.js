// Shared login page. Every account type signs in here.
import { login } from '../store.js';
import { $, esc } from '../ui.js';

const DEMO = [
  { label: 'Admin', email: 'admin@liveservice247.demo' },
  { label: 'Law firm owner', email: 'owner@morganlaw.demo' },
  { label: 'Receptionist', email: 'sarah@liveservice247.demo' },
];

export function mount(root) {
  root.innerHTML = `
  <div class="login-wrap">
    <div class="login-side">
      <div class="brand"><span class="mark" aria-hidden="true"></span>Live Service 24/7</div>
      <div>
        <h2>Every call, answered by a real person.</h2>
        <p><span class="live-dot"></span>Your dashboard for calls, leads and consultations.</p>
      </div>
      <div class="small" style="color:#9c9891">&copy; Live Service 24/7</div>
    </div>
    <div class="login-main">
      <div class="login-card">
        <h2>Sign in</h2>
        <p class="muted" style="margin:6px 0 22px">One login for firms, receptionists and admins.</p>
        <form id="loginForm" class="stack">
          <label class="field"><span>Email</span><input type="email" name="email" required autocomplete="username" /></label>
          <label class="field"><span>Password</span><input type="password" name="password" required autocomplete="current-password" /></label>
          <div id="err" class="error hidden">That email and password don't match an account.</div>
          <button class="btn primary lg" style="width:100%" type="submit">Sign in</button>
        </form>
        <div class="demo-accounts">
          <div class="small muted"><span class="info" tabindex="0" data-tip="Sample accounts with made-up data, for showing the portal. Real accounts are created by an admin.">Demo accounts<i aria-hidden="true">i</i></span></div>
          ${DEMO.map(d => `<button class="btn" data-email="${esc(d.email)}"><span>${esc(d.label)}</span><span class="muted small">${esc(d.email)}</span></button>`).join('')}
        </div>
      </div>
    </div>
  </div>`;

  const form = $('#loginForm', root);
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const btn = form.querySelector('button[type=submit]'); btn.disabled = true; btn.textContent = 'Signing in...';
    const res = await login(form.email.value, form.password.value);
    btn.disabled = false; btn.textContent = 'Sign in';
    if (res.error) { const err = $('#err', root); err.textContent = res.error; err.classList.remove('hidden'); return; }
    location.hash = '#/';
    if (location.hash === '#/') window.dispatchEvent(new HashChangeEvent('hashchange'));
  });
  root.querySelectorAll('[data-email]').forEach(b => b.addEventListener('click', () => {
    form.email.value = b.dataset.email; form.password.value = 'demo'; form.requestSubmit();
  }));
}
