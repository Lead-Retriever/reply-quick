// ============================================================
// Outbound: receptionists doing business development for Live Service 24/7.
// Leads list + account page (timeline, calls, notes, appointment, callback),
// callbacks list with reminders, and CSV import.
// ============================================================
import * as S from '../store.js';
import { esc, toast, openPanel } from '../ui.js';

const STATUS = Object.fromEntries(S.LEAD_STATUSES);
const OUTCOME = Object.fromEntries(S.CALL_OUTCOMES);
const STATUS_PILL = { new: '', contacted: 'info', interested: 'warning', appointment: 'dark', not_interested: 'danger', won: 'success' };
const INDUSTRIES = ['Law firm', 'Home services', 'Other'];

const FIELDS = [
  ['company', 'Company'], ['contactName', 'Contact name'], ['title', 'Title'], ['phone', 'Phone'], ['email', 'Email'],
  ['website', 'Website'], ['industry', 'Industry'], ['city', 'City'], ['state', 'State'],
];
// Column names we recognize automatically in a CSV header
const SYNONYMS = {
  company: ['company', 'company name', 'business', 'business name', 'firm', 'firm name', 'organization', 'account', 'account name'],
  contactName: ['name', 'contact', 'contact name', 'full name', 'owner', 'owner name', 'person'],
  firstName: ['first name', 'firstname', 'first'],
  lastName: ['last name', 'lastname', 'last', 'surname'],
  title: ['title', 'job title', 'position', 'role'],
  phone: ['phone', 'phone number', 'mobile', 'cell', 'telephone', 'tel', 'number', 'direct phone', 'office phone'],
  email: ['email', 'e-mail', 'email address', 'mail'],
  website: ['website', 'url', 'site', 'web', 'domain'],
  industry: ['industry', 'category', 'niche', 'type', 'vertical'],
  city: ['city', 'town'],
  state: ['state', 'st', 'region', 'province'],
};

const toLocalInput = (ms) => { if (!ms) return ''; const d = new Date(ms); const p = (n) => String(n).padStart(2, '0'); return d.getFullYear() + '-' + p(d.getMonth() + 1) + '-' + p(d.getDate()) + 'T' + p(d.getHours()) + ':' + p(d.getMinutes()); };
const fromLocalInput = (v) => v ? new Date(v).getTime() : null;
const when = (ms) => ms ? S.fmtDay(ms) + ' ' + S.fmtTime(ms) : '';
const statusPill = (s) => `<span class="pill ${STATUS_PILL[s] || ''}">${esc(STATUS[s] || s)}</span>`;

export function createOutbound(agent, rerender) {
  const ui = {
    section: 'leads', selected: null, search: '', status: '', owner: 'mine', cbScope: 'mine',
    logging: false, log: { outcome: '', note: '', callbackAt: '', appointmentAt: '' },
    noting: false, note: '',
    csv: null, // { headers, rows, map, fileName }
  };
  const notified = new Set();

  const mine = (l) => l.ownerId === agent.id;
  const visibleLeads = () => S.getLeads().filter(l =>
    (ui.owner === 'all' || mine(l)) &&
    (!ui.status || l.status === ui.status) &&
    (!ui.search || (l.company + ' ' + l.contactName + ' ' + l.phone + ' ' + l.email + ' ' + l.city).toLowerCase().includes(ui.search.toLowerCase())));
  const callbacks = (scope) => S.getLeads().filter(l => l.callbackAt && (scope === 'all' || mine(l))).sort((a, b) => a.callbackAt - b.callbackAt);
  const dueCount = () => callbacks('mine').filter(l => l.callbackAt <= Date.now()).length;

  function open(id) { ui.selected = id; ui.logging = false; ui.noting = false; ui.log = { outcome: '', note: '', callbackAt: '', appointmentAt: '' }; ui.section = 'leads'; }

  // ---------- Subheader (tabs under the top bar) ----------
  function subbar() {
    const due = dueCount();
    return `
      <div class="seg"><button data-ob="sec" data-sec="leads" class="${ui.section === 'leads' ? 'active' : ''}">Leads</button><button data-ob="sec" data-sec="callbacks" class="${ui.section === 'callbacks' ? 'active' : ''}">Callbacks${due ? ' <span class="count">' + due + '</span>' : ''}</button><button data-ob="sec" data-sec="import" class="${ui.section === 'import' ? 'active' : ''}">Import CSV</button></div>
      <div class="spacer"></div>
      <button class="btn primary sm" data-ob="new">New lead</button>`;
  }

  // ---------- Main area ----------
  function html() {
    if (ui.section === 'callbacks') return callbacksView();
    if (ui.section === 'import') return importView();
    return leadsView();
  }

  function leadsView() {
    const list = visibleLeads().sort((a, b) => (b.callbackAt && b.callbackAt <= Date.now()) - (a.callbackAt && a.callbackAt <= Date.now()) || b.updatedAt - a.updatedAt);
    if (ui.selected && !S.getLead(ui.selected)) ui.selected = null;
    if (!ui.selected && list.length) ui.selected = list[0].id;
    const l = ui.selected ? S.getLead(ui.selected) : null;
    return `
    <div class="ob">
      <div class="card ob-list">
        <input type="text" data-obi="search" placeholder="Search leads" value="${esc(ui.search)}" />
        <div class="btn-row" style="margin:8px 0 10px;flex-wrap:nowrap">
          <select data-obi="status"><option value="">All statuses</option>${S.LEAD_STATUSES.map(([k, v]) => `<option value="${k}" ${ui.status === k ? 'selected' : ''}>${v}</option>`).join('')}</select>
          <select data-obi="owner" style="max-width:120px"><option value="mine" ${ui.owner === 'mine' ? 'selected' : ''}>Mine</option><option value="all" ${ui.owner === 'all' ? 'selected' : ''}>Everyone</option></select>
        </div>
        <div class="small muted" style="margin-bottom:6px">${list.length} lead${list.length === 1 ? '' : 's'}</div>
        <div class="conv-scroll">
          ${list.length ? list.map(x => {
            const due = x.callbackAt && x.callbackAt <= Date.now();
            return `<button class="conv ${x.id === ui.selected ? 'active' : ''}" data-ob="open" data-id="${x.id}">
              <div class="conv-top"><b>${esc(x.company || x.contactName || 'Untitled lead')}</b>${due ? '<span class="unread-dot" title="Callback due"></span>' : ''}<span class="small muted">${esc(STATUS[x.status] || '')}</span></div>
              <div class="small muted">${esc([x.contactName, x.phone ? S.fmtPhone(x.phone) : ''].filter(Boolean).join(' · '))}</div>
            </button>`;
          }).join('') : `<div class="empty">No leads yet.<br><br><button class="btn sm" data-ob="new">New lead</button> <button class="btn sm" data-ob="sec" data-sec="import">Import CSV</button></div>`}
        </div>
      </div>
      <div class="card ob-detail">${l ? leadDetail(l) : '<div class="empty">Pick a lead.</div>'}</div>
    </div>`;
  }

  function leadDetail(l) {
    const acts = (l.activities || []).slice().sort((a, b) => b.at - a.at);
    const calls = acts.filter(a => a.type === 'call').length;
    const due = l.callbackAt && l.callbackAt <= Date.now();
    return `
      <div class="lead-head">
        <div>
          <h2>${esc(l.company || 'Untitled lead')}</h2>
          <div class="muted">${esc([l.contactName, l.title].filter(Boolean).join(', '))}</div>
          <div class="lead-contact">
            ${l.phone ? `<a href="tel:${esc(l.phone)}" data-ob="dial">${esc(S.fmtPhone(l.phone))}</a>` : ''}
            ${l.email ? `<a href="mailto:${esc(l.email)}">${esc(l.email)}</a>` : ''}
            ${l.website ? `<a href="${esc(/^https?:/.test(l.website) ? l.website : 'https://' + l.website)}" target="_blank" rel="noopener">${esc(l.website.replace(/^https?:\/\//, ''))}</a>` : ''}
          </div>
        </div>
        <div class="lead-status">
          <select data-obi="leadStatus">${S.LEAD_STATUSES.map(([k, v]) => `<option value="${k}" ${l.status === k ? 'selected' : ''}>${v}</option>`).join('')}</select>
          <div class="small muted" style="margin-top:6px">Owner: ${esc(l.ownerName || 'Unassigned')}${l.ownerId !== agent.id ? ` · <a href="#" data-ob="claim">Take it</a>` : ''}</div>
        </div>
      </div>

      <div class="btn-row" style="margin:16px 0">
        ${l.phone ? `<a class="btn primary" href="tel:${esc(l.phone)}" data-ob="dial">Call</a>` : ''}
        <button class="btn ${ui.logging ? 'on' : ''}" data-ob="log">Log call</button>
        <button class="btn ${ui.noting ? 'on' : ''}" data-ob="note">Add note</button>
        <button class="btn" data-ob="edit">Edit</button>
      </div>

      ${ui.logging ? logForm() : ''}
      ${ui.noting ? `<div class="ob-form"><textarea data-obi="note" placeholder="Note">${esc(ui.note)}</textarea><div class="btn-row" style="margin-top:8px"><button class="btn primary sm" data-ob="saveNote">Save note</button><button class="btn sm" data-ob="cancel">Cancel</button></div></div>` : ''}

      <div class="lead-facts">
        <div class="${due ? 'due' : ''}"><div class="small muted">Callback</div>
          <input type="datetime-local" data-obi="callbackAt" value="${toLocalInput(l.callbackAt)}" />
          ${l.callbackAt ? '<button class="link" data-ob="clearCb">Clear</button>' : ''}</div>
        <div><div class="small muted">Appointment</div>
          <input type="datetime-local" data-obi="appointmentAt" value="${toLocalInput(l.appointmentAt)}" />
          ${l.appointmentAt ? '<button class="link" data-ob="clearAppt">Clear</button>' : ''}</div>
        <div><div class="small muted">Calls</div><b class="num">${calls}</b></div>
        <div><div class="small muted">Industry</div><b>${esc(l.industry || '·')}</b></div>
        <div><div class="small muted">Location</div><b>${esc([l.city, l.state].filter(Boolean).join(', ') || '·')}</b></div>
        <div><div class="small muted">Source</div><b>${l.source === 'csv' ? 'CSV import' : 'Added by hand'}</b></div>
      </div>

      <h3 style="margin:22px 0 8px">Timeline</h3>
      <div class="timeline">
        ${acts.map(a => `<div class="tl-row tl-${esc(a.type)}">
          <div class="tl-dot"></div>
          <div class="tl-body">
            <div><b>${esc(actTitle(a))}</b> <span class="small muted">${esc(when(a.at))}${a.by ? ' · ' + esc(a.by) : ''}</span></div>
            ${a.text && a.type !== 'created' && a.type !== 'import' ? `<div class="tl-text">${esc(a.text).replace(/\n/g, '<br>')}</div>` : ''}
          </div></div>`).join('') || '<div class="muted small">Nothing yet.</div>'}
      </div>`;
  }

  function actTitle(a) {
    if (a.type === 'call') return 'Call: ' + (OUTCOME[a.outcome] || 'logged');
    if (a.type === 'note') return 'Note';
    if (a.type === 'status') return 'Status changed';
    if (a.type === 'appointment') return 'Appointment';
    if (a.type === 'callback') return 'Callback';
    if (a.type === 'import') return 'Imported from CSV';
    if (a.type === 'created') return 'Lead created';
    return a.type;
  }

  function logForm() {
    const f = ui.log;
    return `<div class="ob-form">
      <div class="small muted" style="margin-bottom:6px">Outcome</div>
      <div class="btn-row">${S.CALL_OUTCOMES.map(([k, v]) => `<button class="btn sm ${f.outcome === k ? 'primary' : ''}" data-ob="outcome" data-o="${k}">${v}</button>`).join('')}</div>
      ${f.outcome === 'appointment' ? `<label class="field" style="margin-top:12px"><span>Appointment date and time</span><input type="datetime-local" data-obi="logAppt" value="${esc(f.appointmentAt)}" /></label>` : ''}
      <label class="field" style="margin-top:12px"><span>Notes</span><textarea data-obi="logNote" placeholder="What happened?">${esc(f.note)}</textarea></label>
      <label class="field" style="margin-top:12px"><span>Call back (optional)</span><input type="datetime-local" data-obi="logCb" value="${esc(f.callbackAt)}" /></label>
      <div class="btn-row" style="margin-top:12px"><button class="btn primary sm" data-ob="saveLog">Save call</button><button class="btn sm" data-ob="cancel">Cancel</button></div>
    </div>`;
  }

  function callbacksView() {
    const list = callbacks(ui.cbScope);
    const now = Date.now(), endToday = new Date(); endToday.setHours(23, 59, 59, 999);
    const groups = [
      ['Overdue', list.filter(l => l.callbackAt < now)],
      ['Today', list.filter(l => l.callbackAt >= now && l.callbackAt <= endToday.getTime())],
      ['Upcoming', list.filter(l => l.callbackAt > endToday.getTime())],
    ];
    return `<div class="card">
      <div class="card-head"><h3>Callbacks</h3>
        <select data-obi="cbScope" style="width:auto"><option value="mine" ${ui.cbScope === 'mine' ? 'selected' : ''}>Mine</option><option value="all" ${ui.cbScope === 'all' ? 'selected' : ''}>Everyone</option></select></div>
      ${list.length ? groups.filter(g => g[1].length).map(([name, rows]) => `
        <h4 class="cs-h" style="margin:14px 0 4px;${name === 'Overdue' ? 'color:var(--rq-danger)' : ''}">${name}</h4>
        ${rows.map(l => {
          const last = (l.activities || []).filter(a => a.text && (a.type === 'call' || a.type === 'note')).slice(-1)[0];
          return `<div class="list-item"><div><b>${esc(l.company || l.contactName)}</b> <span class="small muted">${esc(l.contactName && l.company ? l.contactName : '')}</span>
            <div class="small muted">${esc(when(l.callbackAt))}${l.phone ? ' · ' + esc(S.fmtPhone(l.phone)) : ''}${ui.cbScope === 'all' ? ' · ' + esc(l.ownerName) : ''}</div>
            ${last ? `<div class="small" style="margin-top:2px">${esc(last.text.slice(0, 140))}</div>` : ''}</div>
            <div class="btn-row" style="flex-wrap:nowrap">${l.phone ? `<a class="btn sm" href="tel:${esc(l.phone)}">Call</a>` : ''}<button class="btn sm primary" data-ob="open" data-id="${l.id}">Open</button></div></div>`;
        }).join('')}`).join('') : '<div class="empty">No callbacks scheduled.</div>'}
    </div>`;
  }

  // ---------- CSV import ----------
  function importView() {
    const c = ui.csv;
    if (!c) {
      return `<div class="card">
        <div class="card-head"><h3>Import leads from a CSV</h3><span class="info small" tabindex="0" data-tip="Export a spreadsheet as CSV. One lead per row, with a header row (Company, Name, Phone, Email and so on). Leads with a phone number already in the system are skipped.">How it works<i aria-hidden="true">i</i></span></div>
        <label class="drop" id="dropZone"><input type="file" accept=".csv,text/csv" data-obi="file" hidden /><b>Choose a CSV file</b><span class="small muted">or drag it here</span></label>
      </div>`;
    }
    const preview = buildRows(c).slice(0, 5);
    const all = buildRows(c);
    const existing = new Set(S.getLeads().map(l => digits(l.phone)).filter(Boolean));
    const seen = new Set();
    const fresh = all.filter(r => !r.phone || (!existing.has(digits(r.phone)) && !seen.has(digits(r.phone)) && seen.add(digits(r.phone))));
    const dupes = all.length - fresh.length;
    const usable = fresh.filter(r => r.company || r.contactName || r.phone);
    return `<div class="card">
      <div class="card-head"><h3>${esc(c.fileName)}</h3><button class="btn sm" data-ob="csvReset">Choose another file</button></div>
      <p class="small muted" style="margin-top:0">${c.rows.length} rows found. Match each field to a column.</p>
      <div class="map-grid">${FIELDS.map(([k, label]) => `<label class="field"><span>${label}</span><select data-obi="map" data-f="${k}"><option value="">Skip</option>${c.headers.map((h, i) => `<option value="${i}" ${String(c.map[k]) === String(i) ? 'selected' : ''}>${esc(h)}</option>`).join('')}</select></label>`).join('')}</div>
      <h4 class="cs-h" style="margin:18px 0 6px">Preview</h4>
      <div class="table-wrap"><table><thead><tr><th>Company</th><th>Contact</th><th>Phone</th><th>Email</th><th>City</th></tr></thead>
        <tbody>${preview.map(r => `<tr><td>${esc(r.company)}</td><td>${esc(r.contactName)}</td><td>${esc(r.phone ? S.fmtPhone(r.phone) : '')}</td><td>${esc(r.email)}</td><td>${esc([r.city, r.state].filter(Boolean).join(', '))}</td></tr>`).join('')}</tbody></table></div>
      <div class="btn-row" style="margin-top:16px;align-items:center">
        <button class="btn primary" data-ob="csvImport" ${usable.length ? '' : 'disabled'}>Import ${usable.length} lead${usable.length === 1 ? '' : 's'}</button>
        ${dupes ? `<span class="small muted">${dupes} duplicate${dupes === 1 ? '' : 's'} skipped</span>` : ''}
      </div>
    </div>`;
  }

  const digits = (p) => String(p || '').replace(/\D/g, '').replace(/^1(?=\d{10}$)/, '');
  function buildRows(c) {
    const get = (row, k) => c.map[k] === '' || c.map[k] == null ? '' : String(row[Number(c.map[k])] || '').trim();
    return c.rows.map(row => {
      const r = {};
      FIELDS.forEach(([k]) => { r[k] = get(row, k); });
      if (!r.contactName && (c.map.firstName != null || c.map.lastName != null)) {
        r.contactName = [c.map.firstName != null ? String(row[c.map.firstName] || '').trim() : '', c.map.lastName != null ? String(row[c.map.lastName] || '').trim() : ''].filter(Boolean).join(' ');
      }
      r.phone = S.toE164(r.phone) || r.phone;
      return r;
    }).filter(r => Object.values(r).some(Boolean));
  }

  function parseCsv(text) {
    const rows = []; let row = [], field = '', q = false;
    text = text.replace(/^﻿/, '');
    for (let i = 0; i < text.length; i++) {
      const ch = text[i];
      if (q) {
        if (ch === '"') { if (text[i + 1] === '"') { field += '"'; i++; } else q = false; }
        else field += ch;
      } else if (ch === '"') q = true;
      else if (ch === ',') { row.push(field); field = ''; }
      else if (ch === '\n' || ch === '\r') {
        if (ch === '\r' && text[i + 1] === '\n') i++;
        row.push(field); field = ''; if (row.some(x => x.trim() !== '')) rows.push(row); row = [];
      } else field += ch;
    }
    row.push(field); if (row.some(x => x.trim() !== '')) rows.push(row);
    return rows;
  }

  function loadFile(file) {
    if (!file) return;
    if (file.size > 5 * 1024 * 1024) { toast('That file is over 5 MB. Split it into smaller files.'); return; }
    const reader = new FileReader();
    reader.onload = () => {
      const rows = parseCsv(String(reader.result));
      if (rows.length < 2) { toast('No rows found. The first row should be column names.'); return; }
      const headers = rows[0].map(h => h.trim());
      const lower = headers.map(h => h.toLowerCase());
      const map = {};
      Object.entries(SYNONYMS).forEach(([k, names]) => { const i = lower.findIndex(h => names.includes(h)); if (i >= 0) map[k] = i; });
      if (map.contactName == null && map.firstName == null && map.lastName == null) { /* leave blank */ }
      ui.csv = { fileName: file.name, headers, rows: rows.slice(1, 5001), map };
      if (rows.length > 5001) toast('Only the first 5,000 rows will be imported.');
      rerender();
    };
    reader.readAsText(file);
  }

  async function doImport() {
    const c = ui.csv;
    const existing = new Set(S.getLeads().map(l => digits(l.phone)).filter(Boolean));
    const seen = new Set();
    const rows = buildRows(c).filter(r => (r.company || r.contactName || r.phone) && (!r.phone || (!existing.has(digits(r.phone)) && !seen.has(digits(r.phone)) && seen.add(digits(r.phone)))));
    rows.forEach(r => { if (r.industry && !INDUSTRIES.includes(r.industry)) r.industry = r.industry.slice(0, 60); });
    S.importLeads(rows);
    toast(rows.length + ' leads imported');
    ui.csv = null; ui.section = 'leads'; ui.owner = 'mine'; ui.selected = null;
    rerender();
  }

  // ---------- Lead form (new / edit) ----------
  function leadForm(l) {
    const v = l || { industry: '' };
    const { el, close } = openPanel(`
      <div class="card-head"><h2>${l ? 'Edit lead' : 'New lead'}</h2><button class="btn sm" data-close>Close</button></div>
      <form id="leadForm" class="form-grid">
        <label class="field full"><span>Company</span><input type="text" name="company" value="${esc(v.company || '')}" /></label>
        <label class="field"><span>Contact name</span><input type="text" name="contactName" value="${esc(v.contactName || '')}" /></label>
        <label class="field"><span>Title</span><input type="text" name="title" value="${esc(v.title || '')}" placeholder="Owner, office manager" /></label>
        <label class="field"><span>Phone</span><input type="tel" name="phone" value="${esc(v.phone ? S.fmtPhone(v.phone) : '')}" /></label>
        <label class="field"><span>Email</span><input type="email" name="email" value="${esc(v.email || '')}" /></label>
        <label class="field"><span>Website</span><input type="text" name="website" value="${esc(v.website || '')}" /></label>
        <label class="field"><span>Industry</span><select name="industry"><option value="">Choose</option>${INDUSTRIES.map(i => `<option ${v.industry === i ? 'selected' : ''}>${i}</option>`).join('')}${v.industry && !INDUSTRIES.includes(v.industry) ? `<option selected>${esc(v.industry)}</option>` : ''}</select></label>
        <label class="field"><span>City</span><input type="text" name="city" value="${esc(v.city || '')}" /></label>
        <label class="field"><span>State</span><input type="text" name="state" value="${esc(v.state || '')}" maxlength="30" /></label>
        <div class="error hidden full" id="lfErr">Add at least a company, a name or a phone number.</div>
        <div class="full btn-row"><button class="btn primary" type="submit">${l ? 'Save' : 'Create lead'}</button></div>
      </form>`, { center: true });
    el.querySelector('#leadForm').addEventListener('submit', (e) => {
      e.preventDefault();
      const f = e.target; const data = {};
      FIELDS.forEach(([k]) => { data[k] = (f[k].value || '').trim(); });
      data.phone = S.toE164(data.phone) || data.phone;
      if (!data.company && !data.contactName && !data.phone) { el.querySelector('#lfErr').classList.remove('hidden'); return; }
      if (l) { S.updateLead(l.id, data); toast('Lead saved'); }
      else { const id = S.addLead(data); open(id); toast('Lead created'); }
      close(); rerender();
    });
  }

  // ---------- Saving actions ----------
  function saveLog() {
    const l = S.getLead(ui.selected); const f = ui.log;
    if (!f.outcome) { toast('Pick an outcome'); return; }
    if (f.outcome === 'appointment' && !f.appointmentAt) { toast('Add the appointment date and time'); return; }
    const patch = {};
    const next = { appointment: 'appointment', not_interested: 'not_interested' }[f.outcome];
    if (next) patch.status = next;
    else if (l.status === 'new' && f.outcome !== 'wrong_number') patch.status = f.outcome === 'talked' ? 'interested' : 'contacted';
    patch.callbackAt = fromLocalInput(f.callbackAt);
    if (f.outcome === 'appointment') patch.appointmentAt = fromLocalInput(f.appointmentAt);
    S.addLeadActivity(l.id, { type: 'call', outcome: f.outcome, text: [f.note.trim(), f.outcome === 'appointment' ? 'Appointment: ' + when(patch.appointmentAt) : '', patch.callbackAt ? 'Call back: ' + when(patch.callbackAt) : ''].filter(Boolean).join('\n') });
    S.updateLead(l.id, patch);
    ui.logging = false; ui.log = { outcome: '', note: '', callbackAt: '', appointmentAt: '' };
    toast('Call saved');
    rerender();
  }

  // ---------- Reminders ----------
  function checkReminders() {
    const now = Date.now();
    callbacks('mine').forEach(l => {
      const key = l.id + ':' + l.callbackAt;
      if (l.callbackAt <= now && l.callbackAt > now - 12 * 3600000 && !notified.has(key)) {
        notified.add(key);
        toast('Callback due: ' + (l.company || l.contactName));
      }
    });
  }
  // Don't pop reminders for callbacks that were already overdue when the page opened
  callbacks('mine').forEach(l => { if (l.callbackAt <= Date.now()) notified.add(l.id + ':' + l.callbackAt); });

  // ---------- Events ----------
  function onClick(e) {
    const b = e.target.closest('[data-ob]'); if (!b) return false;
    const d = b.dataset.ob, l = ui.selected ? S.getLead(ui.selected) : null;
    if (d === 'sec') { ui.section = b.dataset.sec; rerender(); }
    if (d === 'new') leadForm(null);
    if (d === 'open') { open(b.dataset.id); rerender(); }
    if (d === 'edit' && l) leadForm(l);
    if (d === 'dial') { ui.logging = true; setTimeout(rerender, 0); return true; } // let the tel: link go through
    if (d === 'log') { ui.logging = !ui.logging; ui.noting = false; rerender(); }
    if (d === 'note') { ui.noting = !ui.noting; ui.logging = false; rerender(); }
    if (d === 'cancel') { ui.logging = false; ui.noting = false; rerender(); }
    if (d === 'outcome') { ui.log.outcome = b.dataset.o; rerender(); }
    if (d === 'saveLog') saveLog();
    if (d === 'saveNote' && l) { if (!ui.note.trim()) return true; S.addLeadActivity(l.id, { type: 'note', text: ui.note.trim() }); ui.note = ''; ui.noting = false; toast('Note saved'); rerender(); }
    if (d === 'claim' && l) { e.preventDefault(); S.updateLead(l.id, { ownerId: agent.id, ownerName: agent.name }); rerender(); }
    if (d === 'clearCb' && l) { S.updateLead(l.id, { callbackAt: null }); rerender(); }
    if (d === 'clearAppt' && l) { S.updateLead(l.id, { appointmentAt: null }); rerender(); }
    if (d === 'csvReset') { ui.csv = null; rerender(); }
    if (d === 'csvImport') doImport();
    return true;
  }
  function onInput(e) {
    const el = e.target, k = el.dataset.obi; if (!k) return false;
    if (k === 'search') { ui.search = el.value; rerender(true); }
    if (k === 'note') ui.note = el.value;
    if (k === 'logNote') ui.log.note = el.value;
    if (k === 'logCb') ui.log.callbackAt = el.value;
    if (k === 'logAppt') ui.log.appointmentAt = el.value;
    return true;
  }
  function onChange(e) {
    const el = e.target, k = el.dataset.obi; if (!k) return false;
    const l = ui.selected ? S.getLead(ui.selected) : null;
    if (k === 'status') { ui.status = el.value; ui.selected = null; rerender(); }
    if (k === 'owner') { ui.owner = el.value; ui.selected = null; rerender(); }
    if (k === 'cbScope') { ui.cbScope = el.value; rerender(); }
    if (k === 'leadStatus' && l) { const from = STATUS[l.status]; S.updateLead(l.id, { status: el.value }); S.addLeadActivity(l.id, { type: 'status', text: from + ' to ' + STATUS[el.value] }); rerender(); }
    if (k === 'callbackAt' && l) { const t = fromLocalInput(el.value); S.updateLead(l.id, { callbackAt: t }); if (t) S.addLeadActivity(l.id, { type: 'callback', text: 'Call back ' + when(t) }); rerender(); }
    if (k === 'appointmentAt' && l) { const t = fromLocalInput(el.value); S.updateLead(l.id, { appointmentAt: t, ...(t && l.status !== 'won' ? { status: 'appointment' } : {}) }); if (t) S.addLeadActivity(l.id, { type: 'appointment', text: 'Appointment ' + when(t) }); rerender(); }
    if (k === 'map') { ui.csv.map[el.dataset.f] = el.value; rerender(); }
    if (k === 'file') loadFile(el.files[0]);
    if (k === 'logCb') ui.log.callbackAt = el.value;
    if (k === 'logAppt') ui.log.appointmentAt = el.value;
    return true;
  }
  function afterRender(root) {
    const z = root.querySelector('#dropZone');
    if (z) {
      z.addEventListener('dragover', (e) => { e.preventDefault(); z.classList.add('over'); });
      z.addEventListener('dragleave', () => z.classList.remove('over'));
      z.addEventListener('drop', (e) => { e.preventDefault(); z.classList.remove('over'); loadFile(e.dataTransfer.files[0]); });
    }
  }

  return { subbar, html, afterRender, onClick, onInput, onChange, dueCount, checkReminders };
}
