// ============================================================
// Live Service 24/7 data store
// Holds what the signed-in account can see, loaded from the server.
// Views call these functions; every change is saved to the server.
// ============================================================
const listeners = new Set();
const DAY = 86400000;
const pad = (n) => String(n).padStart(2, '0');
// Ids are real UUIDs so the same records can be saved to the server database.
export const uid = (p) => (window.crypto && crypto.randomUUID) ? crypto.randomUUID() : p + '_' + Math.random().toString(36).slice(2, 11);
// ---------- Data ----------
// Everything comes from the server (API_URL) and every change is saved there.
import { API_URL } from './config.js';

const SESSION = 'ls_session';
let session = readSession();
let state;

function readSession() { try { const s = JSON.parse(localStorage.getItem(SESSION) || 'null'); return s && s.token ? s : null; } catch (e) { return null; } }
function writeSession(s) { session = s; try { if (s) localStorage.setItem(SESSION, JSON.stringify(s)); else localStorage.removeItem(SESSION); } catch (e) { /* ignore */ } }
export const isLive = () => true;

function emptyState() { return { firms: [], agents: [], users: [], calls: [], tasks: [], audit: [], onboardingDrafts: [], conversations: [], leads: [] }; }
function notify() { listeners.forEach(fn => { try { fn(); } catch (e) { console.error(e); } }); }
function save() { notify(); }
state = emptyState();
// Clear data left over from the old demo version
try { Object.keys(localStorage).filter(k => /^(rq_demo|ls_demo|rq_session)/.test(k)).forEach(k => localStorage.removeItem(k)); } catch (e) { /* ignore */ }

export function subscribe(fn) { listeners.add(fn); return () => listeners.delete(fn); }

// ---------- Server calls (live mode) ----------
let queue = Promise.resolve();
let pending = 0;
let lastWrite = 0;
let onError = (msg) => console.error(msg);
export function onApiError(fn) { onError = fn; }

async function request(method, path, body) {
  const res = await fetch(API_URL + path, {
    method, headers: { 'Content-Type': 'application/json', ...(session && session.token ? { Authorization: 'Bearer ' + session.token } : {}) },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  let data = null; try { data = await res.json(); } catch (e) { /* empty */ }
  if (res.status === 401 && session) { writeSession(null); location.hash = '#/login'; location.reload(); }
  if (!res.ok) throw new Error((data && data.error) || 'Something went wrong. Please try again.');
  return data;
}
// Writes run one at a time, in order, so e.g. a new firm exists before its owner login is created.
function send(method, path, body) {
  pending++; lastWrite = Date.now();
  const p = queue.then(() => request(method, path, body)).catch((e) => { onError(e.message); refresh(); }).finally(() => { pending--; lastWrite = Date.now(); });
  queue = p;
  return p;
}

// Merge fresh server data into the existing objects so open screens keep working.
function mergeList(oldList, newList) {
  const byId = new Map(oldList.map(o => [o.id, o]));
  return newList.map(n => { const o = byId.get(n.id); if (o) { Object.keys(o).forEach(k => { if (!(k in n)) delete o[k]; }); return Object.assign(o, n); } return n; });
}
async function refresh() {
  if (!session) return;
  const data = await request('GET', '/api/bootstrap');
  for (const k of Object.keys(emptyState())) state[k] = mergeList(state[k] || [], data[k] || []);
  notify();
}
let poller = null;
function startPolling() {
  clearInterval(poller);
  poller = setInterval(() => { if (session && !pending && Date.now() - lastWrite > 4000 && !document.hidden) refresh().catch(() => {}); }, 20000);
}

// Call once before the first screen draws.
export async function init() {
  if (session) {
    try { await refresh(); startPolling(); }
    catch (e) { writeSession(null); state = emptyState(); }
  }
}

// ---------- Auth ----------
export async function login(email, password) {
  try {
    const data = await request('POST', '/api/auth/login', { email, password });
    writeSession({ token: data.token, user: data.user });
    state = emptyState();
    await refresh(); startPolling();
    return { user: data.user };
  } catch (e) {
    return { error: e.message === 'Failed to fetch' ? "Can't reach the server. Check your connection and try again." : e.message };
  }
}
export function logout() { writeSession(null); clearInterval(poller); state = emptyState(); }
export function currentUser() { return session ? session.user : null; }
export async function changePassword(current, next) {
  try { await request('POST', '/api/auth/password', { current, next }); return { ok: true }; } catch (e) { return { error: e.message }; }
}
export async function resetPassword(userId, password) {
  try { await request('POST', '/api/users/' + userId + '/password', { password }); return { ok: true }; } catch (e) { return { error: e.message }; }
}

// ---------- Reads ----------
export const getFirms = () => state.firms;
export const getFirm = (id) => state.firms.find(f => f.id === id);
export const getAgents = () => state.agents;
export const getAgent = (id) => state.agents.find(a => a.id === id);
export const getUsers = () => state.users;
export const getCalls = (firmId) => firmId ? state.calls.filter(c => c.firmId === firmId) : state.calls;
export const getTasks = (firmId) => firmId ? state.tasks.filter(t => t.firmId === firmId) : state.tasks;
export const getAudit = () => state.audit;

// Estimated share of calls a firm answers on its own without Live Service 24/7.
// Used for the "without us" comparison on the firm overview. Change it here.
export const BASELINE_ANSWER_RATE = 0.7;
export const getDrafts = () => state.onboardingDrafts;
export const getConversations = (firmIds) => (state.conversations || []).filter(c => !firmIds || firmIds.includes(c.firmId)).sort((a, b) => b.updatedAt - a.updatedAt);
export const getConversation = (id) => (state.conversations || []).find(c => c.id === id);

// ---------- Writes (update the screen now, then save to the server in live mode) ----------
export function audit(action, detail) {
  const u = currentUser();
  state.audit.unshift({ id: uid('aud'), at: Date.now(), by: u ? u.name : 'system', action, detail });
  state.audit = state.audit.slice(0, 300);
}
export function updateFirm(id, patch) {
  const f = getFirm(id); if (!f) return;
  const what = patch._what; const clean = { ...patch }; delete clean._what;
  Object.assign(f, clean); audit('Firm settings updated', f.name + (what ? ': ' + what : '')); save();
  send('PATCH', '/api/firms/' + id, { ...clean, _what: what });
}
export function setAgentStatus(agentId, status) {
  const a = getAgent(agentId); if (!a) return;
  a.status = status;
  if (status === 'offline') a.shiftStart = null;
  else if (!a.shiftStart) a.shiftStart = Date.now();
  save();
  send('PUT', '/api/agents/' + agentId + '/status', { status });
}
export function updateCall(id, patch, logText) {
  const c = state.calls.find(x => x.id === id); if (!c) return;
  Object.assign(c, patch); if (logText) audit(logText[0], logText[1]); save();
  send('PATCH', '/api/calls/' + id, patch);
}
export function setCalendar(firmId, provider, account) {
  const f = getFirm(firmId); if (!f) return;
  f.calendars = f.calendars || {}; f.calendars[provider] = account;
  audit(account ? 'Calendar connected' : 'Calendar disconnected', f.name + ': ' + (provider === 'google' ? 'Google' : 'Outlook') + (account ? ' (' + account + ')' : '')); save();
  send('PUT', '/api/firms/' + firmId + '/calendars', { calendars: f.calendars });
}
export function startConversation({ firmId, name, phone, email, callId }) {
  state.conversations = state.conversations || [];
  const existing = state.conversations.find(c => c.firmId === firmId && ((phone && c.phone === phone) || (email && c.email === email)));
  if (existing) return existing.id;
  const conv = { id: uid('conv'), firmId, callId: callId || null, name: name || 'Unknown', phone: phone || '', email: email || '', unread: false, messages: [], updatedAt: Date.now() };
  state.conversations.push(conv); save();
  send('POST', '/api/conversations', conv);
  return conv.id;
}
export function updateConversation(id, patch) {
  const c = getConversation(id); if (!c) return;
  Object.assign(c, patch); save();
  send('PATCH', '/api/conversations/' + id, patch);
}
export function addMessage(convId, msg) {
  const c = getConversation(convId); if (!c) return;
  const m = { id: uid('msg'), at: Date.now(), ...msg };
  c.messages.push(m);
  c.updatedAt = Date.now(); if (msg.dir === 'in') c.unread = true;
  save();
  send('POST', '/api/conversations/' + convId + '/messages', m);
}
export function logCall(call) {
  state.calls.unshift(call); save();
  send('POST', '/api/calls', { ...call, simulated: true });
}
export function addTask(task) { state.tasks.unshift(task); save(); }
export function toggleTask(id) { const t = state.tasks.find(x => x.id === id); if (t) { t.done = !t.done; save(); } }
export function addUser(user) {
  if (state.users.some(u => u.email.toLowerCase() === user.email.toLowerCase())) return 'An account with that email already exists.';
  if (String(user.password || '').length < 8) return 'Password must be at least 8 characters.';
  const id = uid('u');
  if (user.role === 'receptionist') {
    const agent = { id: uid('agent'), name: user.name, email: user.email, status: 'offline', firmIds: state.firms.map(f => f.id), shiftStart: null };
    state.agents.push(agent); user.agentId = agent.id;
  }
  const local = { id, ...user };
  delete local.password;
  state.users.push(local); audit('Account created', user.email + ' (' + user.role + ')'); save();
  send('POST', '/api/users', { id, ...user });
  return null;
}
export function removeUser(id) {
  const u = state.users.find(x => x.id === id); if (!u) return;
  state.users = state.users.filter(x => x.id !== id);
  if (u.agentId) state.agents = state.agents.filter(a => a.id !== u.agentId);
  audit('Account removed', u.email); save();
  send('DELETE', '/api/users/' + id);
}
export function setAgentFirms(agentId, firmIds) {
  const a = getAgent(agentId); if (!a) return;
  a.firmIds = firmIds; audit('Agent assignments changed', a.name); save();
  send('PUT', '/api/agents/' + agentId + '/firms', { firmIds });
}
export function addFirm(firm) {
  state.firms.push(firm);
  state.agents.forEach(a => { if (!a.firmIds.includes(firm.id)) a.firmIds.push(firm.id); });
  audit('Firm activated', firm.name); save();
  send('POST', '/api/firms', firm);
}
export function saveDraft(draft) {
  const i = state.onboardingDrafts.findIndex(d => d.id === draft.id);
  if (i >= 0) state.onboardingDrafts[i] = draft; else state.onboardingDrafts.unshift(draft);
  save();
  // The temporary password is not stored on the server with the draft.
  send('PUT', '/api/drafts/' + draft.id, { ...draft, login: { ...(draft.login || {}), password: '' } });
}
export function deleteDraft(id) {
  state.onboardingDrafts = state.onboardingDrafts.filter(d => d.id !== id); save();
  send('DELETE', '/api/drafts/' + id);
}

// ---------- Helpers ----------
export function fmtPhone(e164) {
  const d = String(e164 || '').replace(/\D/g, '').replace(/^1(?=\d{10}$)/, '');
  if (d.length !== 10) return e164 || '';
  return '(' + d.slice(0, 3) + ') ' + d.slice(3, 6) + '-' + d.slice(6);
}
export function toE164(input) {
  let d = String(input || '').replace(/\D/g, '');
  if (d.length === 11 && d[0] === '1') d = d.slice(1);
  return d.length === 10 ? '+1' + d : null;
}
export function fmtTime(ts) { const d = new Date(ts); let h = d.getHours(); const ap = h >= 12 ? 'PM' : 'AM'; h = h % 12 || 12; return h + ':' + pad(d.getMinutes()) + ' ' + ap; }
export function fmtDay(ts) {
  const d = new Date(ts); const today = new Date(); const y = new Date(Date.now() - DAY);
  if (d.toDateString() === today.toDateString()) return 'Today';
  if (d.toDateString() === y.toDateString()) return 'Yesterday';
  return d.toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
}
export function fmtShift(sec) { sec = Math.max(0, Math.round(sec || 0)); return Math.floor(sec / 3600) + 'h ' + pad(Math.floor(sec % 3600 / 60)) + 'm'; }
export function fmtDur(sec) { sec = Math.max(0, Math.round(sec || 0)); return Math.floor(sec / 60) + ':' + pad(sec % 60); }
export function isToday(ts) { return new Date(ts).toDateString() === new Date().toDateString(); }

// Is the firm's office open at a given moment (in the firm's own time zone)?
export function officeOpenAt(firm, when) {
  const parts = new Intl.DateTimeFormat('en-US', { timeZone: firm.timezone, weekday: 'short', hour: '2-digit', minute: '2-digit', hour12: false }).formatToParts(new Date(when));
  const get = (t) => (parts.find(p => p.type === t) || {}).value;
  const day = get('weekday').toLowerCase().slice(0, 3);
  const hm = get('hour').replace('24', '00') + ':' + get('minute');
  const h = firm.hours[day];
  return !!(h && hm >= h.open && hm < h.close);
}
export function officeOpenNow(firm) { return officeOpenAt(firm, Date.now()); }
export function fmtMoney(n) { return '$' + Math.round(n || 0).toLocaleString('en-US'); }
export function firmLocalTime(firm) {
  return new Intl.DateTimeFormat('en-US', { timeZone: firm.timezone, weekday: 'short', hour: 'numeric', minute: '2-digit' }).format(new Date());
}

// ---------- Outbound leads ----------
export const LEAD_STATUSES = [
  ['new', 'New'], ['contacted', 'Contacted'], ['interested', 'Interested'],
  ['appointment', 'Appointment set'], ['not_interested', 'Not interested'], ['won', 'Client won'],
];
export const CALL_OUTCOMES = [
  ['no_answer', 'No answer'], ['voicemail', 'Left voicemail'], ['talked', 'Talked'],
  ['appointment', 'Appointment set'], ['not_interested', 'Not interested'], ['wrong_number', 'Wrong number'],
];
export const getLeads = () => state.leads || [];
export const getLead = (id) => (state.leads || []).find(l => l.id === id);

export function addLead(lead) {
  const u = currentUser();
  const l = {
    id: uid('lead'), company: '', contactName: '', title: '', phone: '', email: '', website: '', industry: '', city: '', state: '',
    status: 'new', ownerId: u && u.agentId ? u.agentId : null, ownerName: u ? u.name : '', source: 'manual',
    callbackAt: null, appointmentAt: null, createdAt: Date.now(), updatedAt: Date.now(), ...lead,
  };
  l.activities = [{ id: uid('act'), type: 'created', text: 'Lead created', by: u ? u.name : '', at: Date.now() }];
  state.leads = state.leads || []; state.leads.unshift(l); save();
  const body = { ...l }; delete body.createdAt; delete body.updatedAt;
  send('POST', '/api/leads', body);
  return l.id;
}
export function updateLead(id, patch) {
  const l = getLead(id); if (!l) return;
  Object.assign(l, patch, { updatedAt: Date.now() }); save();
  send('PATCH', '/api/leads/' + id, patch);
}
export function addLeadActivity(id, act) {
  const l = getLead(id); if (!l) return;
  const u = currentUser();
  const a = { id: uid('act'), at: Date.now(), by: u ? u.name : '', agentId: u ? u.agentId : null, ...act };
  l.activities = l.activities || []; l.activities.push(a); l.updatedAt = Date.now(); save();
  send('POST', '/api/leads/' + id + '/activities', a);
}
export function importLeads(list) {
  const u = currentUser();
  const now = Date.now();
  const rows = list.map(x => ({
    id: uid('lead'), company: '', contactName: '', title: '', phone: '', email: '', website: '', industry: '', city: '', state: '',
    status: 'new', ownerId: u && u.agentId ? u.agentId : null, ownerName: u ? u.name : '', source: 'csv', callbackAt: null, appointmentAt: null, ...x,
  }));
  state.leads = state.leads || [];
  rows.forEach(r => state.leads.unshift({ ...r, createdAt: now, updatedAt: now, activities: [{ id: uid('act'), type: 'import', text: 'Imported from CSV', by: u ? u.name : '', at: now }] }));
  audit('Leads imported', rows.length + ' leads'); save();
  return send('POST', '/api/leads/import', { leads: rows });
}
export function deleteLead(id) {
  state.leads = (state.leads || []).filter(l => l.id !== id); save();
  send('DELETE', '/api/leads/' + id);
}
