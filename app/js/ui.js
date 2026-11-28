// Small UI helpers shared by every dashboard.
import { logout, currentUser, resetDemo, changePassword, isLive } from './store.js';

export const esc = (s) => String(s == null ? '' : s)
  .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
  .replace(/"/g, '&quot;').replace(/'/g, '&#39;');

export const $ = (sel, root = document) => root.querySelector(sel);
export const $$ = (sel, root = document) => Array.from(root.querySelectorAll(sel));

export function toast(msg) {
  document.querySelectorAll('.toast').forEach(x => x.remove());
  const t = document.createElement('div');
  t.className = 'toast'; t.textContent = msg;
  document.body.appendChild(t);
  setTimeout(() => t.remove(), 2600);
}

// Opens a right-side drawer (or centered modal) and returns { el, close }.
export function openPanel(innerHtml, { center = false } = {}) {
  const ov = document.createElement('div');
  ov.className = 'overlay' + (center ? ' center' : '');
  ov.innerHTML = '<div class="' + (center ? 'modal' : 'drawer') + '">' + innerHtml + '</div>';
  const onKey = (e) => { if (e.key === 'Escape') close(); };
  const close = () => { ov.remove(); document.removeEventListener('keydown', onKey); };
  document.addEventListener('keydown', onKey);
  ov.addEventListener('click', (e) => { if (e.target === ov || e.target.closest('[data-close]')) close(); });
  document.body.appendChild(ov);
  return { el: ov.firstElementChild, close };
}

export const STATUS_LABEL = {
  available: 'Available', ringing: 'Ringing', on_call: 'On call',
  after_call: 'After-call work', break: 'Break', offline: 'Offline',
};
const STATUS_PILL = { available: 'success', ringing: 'info', on_call: 'danger', after_call: 'warning', break: '', offline: '' };
export const statusPill = (s) => '<span class="pill ' + (STATUS_PILL[s] || '') + '">' + esc(STATUS_LABEL[s] || s) + '</span>';

const OUTCOME_PILL = {
  'Consultation booked': 'dark', 'Intake complete': 'info', 'Transferred': 'accent', 'Callback requested': 'warning',
  'Message taken': '', 'Abandoned': 'danger', 'Missed': 'danger',
};
export const outcomePill = (o) => '<span class="pill ' + (OUTCOME_PILL[o] || '') + '">' + esc(o) + '</span>';

// Sidebar layout used by Admin and Firm dashboards.
export function shell({ nav, active, title, subtitle, body, actions = '' }) {
  const u = currentUser();
  return `
  <div class="shell">
    <aside class="sidebar">
      <div class="brand"><span class="mark" aria-hidden="true"></span>Live Service 24/7</div>
      <nav class="nav">
        ${nav.map(n => n.label ? `<div class="side-label">${esc(n.label)}</div>` :
          `<a href="${n.href}" class="${n.href === active ? 'active' : ''}">${esc(n.text)}</a>`).join('')}
      </nav>
      <div class="side-foot">
        <div><b>${esc(u ? u.name : '')}</b></div>
        <div style="opacity:.7">${esc(u ? u.email : '')}</div>
        <button class="link-btn" data-action="password">Change password</button>
        <button class="btn ghost sm" data-action="logout">Log out</button>
      </div>
    </aside>
    <main class="main">
      <div class="page-head">
        <div><h1>${esc(title)}</h1>${subtitle ? `<p class="muted">${esc(subtitle)}</p>` : ''}</div>
        <div class="btn-row">${actions}</div>
      </div>
      ${body}
    </main>
  </div>`;
}

// Global click handlers for logout and demo reset.
document.addEventListener('click', (e) => {
  const a = e.target.closest('[data-action]');
  if (!a) return;
  if (a.dataset.action === 'logout') { logout(); location.hash = '#/login'; }
  if (a.dataset.action === 'password') passwordDialog();
  if (a.dataset.action === 'reset-demo') {
    if (confirm('Reset all demo data back to the starting state?')) { resetDemo(); toast('Demo data reset'); }
  }
});

export function passwordDialog() {
  if (!isLive()) { toast('Demo accounts use the password "demo".'); return; }
  const { el, close } = openPanel(`
    <div class="card-head"><h2>Change password</h2><button class="btn sm" data-close>Close</button></div>
    <form class="stack" id="pwForm">
      <label class="field"><span>Current password</span><input type="password" name="cur" required autocomplete="current-password" /></label>
      <label class="field"><span>New password (8+ characters)</span><input type="password" name="next" required minlength="8" autocomplete="new-password" /></label>
      <div class="error hidden" id="pwErr"></div>
      <button class="btn primary" type="submit">Save</button>
    </form>`, { center: true });
  el.querySelector('#pwForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    const r = await changePassword(e.target.cur.value, e.target.next.value);
    if (r.error) { const x = el.querySelector('#pwErr'); x.textContent = r.error; x.classList.remove('hidden'); return; }
    close(); toast('Password changed');
  });
}
