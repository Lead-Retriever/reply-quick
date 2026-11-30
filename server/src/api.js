// ============================================================
// Live Service 24/7 portal API
// Every route checks the caller's role and, for firm and
// receptionist accounts, only touches the firms they belong to.
// Shapes returned here match what the portal (app/js/store.js) expects.
// ============================================================
import express from 'express';
import bcrypt from 'bcryptjs';

const ms = (d) => (d ? new Date(d).getTime() : null);
const isUuid = (s) => typeof s === 'string' && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(s);
const clean = (s, max = 5000) => (s == null ? '' : String(s).slice(0, max));

export function createApi(db, auth) {
  const r = express.Router();

  const audit = (userId, action, detail, firmId = null) =>
    db.query('insert into audit_log (user_id, action, detail, firm_id) values ($1,$2,$3,$4)', [userId, action, clean(detail, 500), firmId]).catch(() => {});

  // Firms this account may see (null = all, for admin)
  async function allowedFirmIds(user) {
    if (user.role === 'admin') return null;
    if (user.role === 'firm') return [user.firmId];
    const { rows } = await db.query(
      'select af.firm_id from agent_firms af join agents a on a.id = af.agent_id where a.user_id = $1', [user.sub]);
    return rows.map(x => x.firm_id);
  }
  async function canFirm(user, firmId) {
    const ids = await allowedFirmIds(user);
    return ids === null || ids.includes(firmId);
  }
  async function myAgentId(user) {
    const { rows } = await db.query('select id from agents where user_id = $1', [user.sub]);
    return rows[0] ? rows[0].id : null;
  }

  // ---------- Row to portal shape ----------
  function firmOut(f, numbers) {
    const nums = numbers.filter(n => n.firm_id === f.id);
    return {
      id: f.id, name: f.name, practice: f.practice || '', timezone: f.timezone, address: f.address || '',
      contactName: f.contact_name || '', contactEmail: f.contact_email || '', status: f.status,
      recordingEnabled: f.recording_enabled, createdAt: ms(f.created_at),
      greeting: f.greeting, instructions: f.instructions, hours: f.hours || {}, faqs: f.faqs || [],
      directory: f.directory || [], cheatSheet: f.cheat_sheet || {}, calendars: f.calendars || {},
      rqNumber: (nums.find(n => n.kind === 'replyquick') || {}).e164 || '',
      originalNumbers: nums.filter(n => n.kind === 'original').map(n => n.e164),
    };
  }
  function callOut(c) {
    const attempts = c.transfer_attempts || [];
    return {
      id: c.id, firmId: c.firm_id, callerName: c.caller_name || '', callerPhone: c.caller_phone || '',
      callbackNumber: c.callback_number || '', startedAt: ms(c.started_at), waitSec: c.wait_seconds || 0,
      durationSec: c.duration_seconds || 0, agent: c.agent_name || '', status: c.status,
      callerType: c.caller_type || '', reason: c.reason || '', notes: c.notes || '', outcome: c.outcome || '',
      transfer: attempts.length ? attempts[attempts.length - 1] : null, transferAttempts: attempts,
      consultAt: ms(c.consult_at), stage: c.stage || null, revenue: Number(c.revenue) || 0,
      recording: c.recording, textConsent: c.text_consent,
    };
  }

  function leadOut(l, acts) {
    return {
      id: l.id, company: l.company, contactName: l.contact_name, title: l.title, phone: l.phone, email: l.email,
      website: l.website, industry: l.industry, city: l.city, state: l.state, status: l.status,
      ownerId: l.owner_agent_id, ownerName: l.owner_name, source: l.source,
      callbackAt: ms(l.callback_at), appointmentAt: ms(l.appointment_at), createdAt: ms(l.created_at), updatedAt: ms(l.updated_at),
      activities: acts,
    };
  }
  function actOut(a) { return { id: a.id, type: a.type, outcome: a.outcome || undefined, text: a.text, by: a.by_name, agentId: a.agent_id, at: ms(a.at) }; }

  // ---------- Everything the signed-in account needs, in one call ----------
  r.get('/bootstrap', auth(), async (req, res) => {
    const u = req.user;
    const ids = await allowedFirmIds(u);
    const scope = ids === null ? 'true' : 'f.id = any($1::uuid[])';
    const args = ids === null ? [] : [ids];
    const firms = (await db.query(`select f.* from firms f where ${scope} order by f.created_at`, args)).rows;
    const fids = firms.map(f => f.id);
    const numbers = (await db.query('select * from phone_numbers where firm_id = any($1::uuid[])', [fids])).rows;
    const calls = (await db.query('select * from calls where firm_id = any($1::uuid[]) order by started_at desc limit 2000', [fids])).rows;

    let agents = [], users = [], audits = [], drafts = [], conversations = [], leads = [];
    if (u.role !== 'firm') {
      const agentRows = (await db.query(
        `select a.*, us.name, us.email, coalesce(array_agg(af.firm_id) filter (where af.firm_id is not null), '{}') as firm_ids
         from agents a join users us on us.id = a.user_id left join agent_firms af on af.agent_id = a.id
         where us.active ${u.role === 'receptionist' ? 'and a.user_id = $1' : ''}
         group by a.id, us.name, us.email`, u.role === 'receptionist' ? [u.sub] : [])).rows;
      agents = agentRows.map(a => ({ id: a.id, name: a.name, email: a.email, status: a.status, firmIds: a.firm_ids, shiftStart: ms(a.shift_started_at) }));
      const convs = (await db.query('select * from conversations where firm_id = any($1::uuid[]) order by updated_at desc limit 500', [fids])).rows;
      const msgs = convs.length ? (await db.query('select * from messages where conversation_id = any($1::uuid[]) order by at', [convs.map(c => c.id)])).rows : [];
      conversations = convs.map(c => ({
        id: c.id, firmId: c.firm_id, callId: c.call_id, name: c.name, phone: c.phone, email: c.email, unread: c.unread,
        updatedAt: ms(c.updated_at),
        messages: msgs.filter(m => m.conversation_id === c.id).map(m => ({ id: m.id, channel: m.channel, dir: m.dir, subject: m.subject || undefined, body: m.body, by: m.by_name || undefined, at: ms(m.at), status: m.status })),
      }));
    }
    if (u.role !== 'firm') {
      const lr = (await db.query('select * from leads order by updated_at desc limit 5000')).rows;
      const ar = lr.length ? (await db.query('select * from lead_activities where lead_id = any($1::uuid[]) order by at', [lr.map(l => l.id)])).rows : [];
      const byLead = new Map();
      ar.forEach(a => { if (!byLead.has(a.lead_id)) byLead.set(a.lead_id, []); byLead.get(a.lead_id).push(actOut(a)); });
      leads = lr.map(l => leadOut(l, byLead.get(l.id) || []));
    }
    if (u.role === 'admin') {
      users = (await db.query(
        `select us.id, us.email, us.name, us.role, us.firm_id, a.id as agent_id from users us left join agents a on a.user_id = us.id where us.active order by us.created_at`)).rows
        .map(x => ({ id: x.id, email: x.email, name: x.name, role: x.role, firmId: x.firm_id || undefined, agentId: x.agent_id || undefined }));
      audits = (await db.query(
        `select l.*, us.name as by_name from audit_log l left join users us on us.id = l.user_id order by l.at desc limit 300`)).rows
        .map(a => ({ id: String(a.id), at: ms(a.at), by: a.by_name || 'system', action: a.action, detail: a.detail || '' }));
      drafts = (await db.query('select * from onboarding_drafts order by updated_at desc')).rows.map(d => ({ ...d.data, id: d.id }));
    }
    res.json({
      firms: firms.map(f => firmOut(f, numbers)), calls: calls.map(callOut), agents, users,
      audit: audits, onboardingDrafts: drafts, conversations, leads, tasks: [],
    });
  });

  // ---------- Passwords ----------
  r.post('/auth/password', auth(), async (req, res) => {
    const { current, next } = req.body || {};
    if (!next || String(next).length < 8) return res.status(400).json({ error: 'New password must be at least 8 characters.' });
    const { rows } = await db.query('select password_hash from users where id = $1', [req.user.sub]);
    if (!rows[0] || !(await bcrypt.compare(current || '', rows[0].password_hash))) return res.status(400).json({ error: 'Current password is wrong.' });
    await db.query('update users set password_hash = $1 where id = $2', [await bcrypt.hash(String(next), 10), req.user.sub]);
    res.json({ ok: true });
  });

  // ---------- Accounts (admin only) ----------
  r.post('/users', auth('admin'), async (req, res) => {
    const { id, email, password, name, role, firmId, agentId } = req.body || {};
    if (!email || !password || !name || !['admin', 'firm', 'receptionist'].includes(role)) return res.status(400).json({ error: 'Missing fields' });
    if (String(password).length < 8) return res.status(400).json({ error: 'Password must be at least 8 characters.' });
    if (role === 'firm' && !isUuid(firmId)) return res.status(400).json({ error: 'Pick a firm' });
    const client = await db.connect();
    try {
      await client.query('begin');
      const { rows } = await client.query(
        'insert into users (id, email, password_hash, name, role, firm_id) values (coalesce($1::uuid, gen_random_uuid()),$2,$3,$4,$5,$6) returning id',
        [isUuid(id) ? id : null, clean(email, 200).trim().toLowerCase(), await bcrypt.hash(String(password), 10), clean(name, 200), role, role === 'firm' ? firmId : null]);
      if (role === 'receptionist') {
        const a = await client.query('insert into agents (id, user_id) values (coalesce($1::uuid, gen_random_uuid()), $2) returning id', [isUuid(agentId) ? agentId : null, rows[0].id]);
        await client.query('insert into agent_firms (agent_id, firm_id) select $1, id from firms on conflict do nothing', [a.rows[0].id]);
      }
      await client.query('commit');
      audit(req.user.sub, 'Account created', email + ' (' + role + ')');
      res.json({ id: rows[0].id });
    } catch (e) {
      await client.query('rollback');
      res.status(400).json({ error: e.code === '23505' ? 'An account with that email already exists.' : 'Could not create account' });
    } finally { client.release(); }
  });

  r.delete('/users/:id', auth('admin'), async (req, res) => {
    if (req.params.id === req.user.sub) return res.status(400).json({ error: "You can't remove your own account." });
    const { rows } = await db.query('delete from users where id = $1 returning email', [req.params.id]);
    if (rows[0]) audit(req.user.sub, 'Account removed', rows[0].email);
    res.json({ ok: true });
  });

  r.post('/users/:id/password', auth('admin'), async (req, res) => {
    const pw = String((req.body || {}).password || '');
    if (pw.length < 8) return res.status(400).json({ error: 'Password must be at least 8 characters.' });
    const { rows } = await db.query('update users set password_hash = $1 where id = $2 returning email', [await bcrypt.hash(pw, 10), req.params.id]);
    if (rows[0]) audit(req.user.sub, 'Password reset', rows[0].email);
    res.json({ ok: true });
  });

  // ---------- Firms ----------
  r.post('/firms', auth('admin'), async (req, res) => {
    const f = req.body || {};
    if (!isUuid(f.id) || !f.name) return res.status(400).json({ error: 'Missing firm details' });
    const client = await db.connect();
    try {
      await client.query('begin');
      await client.query(
        `insert into firms (id, name, practice, address, timezone, contact_name, contact_email, status, greeting, instructions, hours, faqs, directory, cheat_sheet, calendars, recording_enabled)
         values ($1,$2,$3,$4,$5,$6,$7,'live',$8,$9,$10,$11,$12,$13,$14,$15)`,
        [f.id, clean(f.name, 200), clean(f.practice, 200), clean(f.address, 300), clean(f.timezone, 60) || 'America/New_York', clean(f.contactName, 200), clean(f.contactEmail, 200),
          clean(f.greeting, 1000), clean(f.instructions), JSON.stringify(f.hours || {}), JSON.stringify(f.faqs || []), JSON.stringify(f.directory || []),
          JSON.stringify(f.cheatSheet || {}), JSON.stringify(f.calendars || {}), !!f.recordingEnabled]);
      if (f.rqNumber) await client.query("insert into phone_numbers (firm_id, e164, kind) values ($1,$2,'replyquick')", [f.id, f.rqNumber]);
      for (const n of (f.originalNumbers || [])) await client.query("insert into phone_numbers (firm_id, e164, kind) values ($1,$2,'original')", [f.id, n]);
      await client.query('insert into agent_firms (agent_id, firm_id) select id, $1 from agents on conflict do nothing', [f.id]);
      await client.query('commit');
      audit(req.user.sub, 'Firm activated', f.name, f.id);
      res.json({ ok: true });
    } catch (e) {
      await client.query('rollback');
      res.status(400).json({ error: e.code === '23505' ? 'That Live Service number is already used by another firm.' : 'Could not save firm' });
    } finally { client.release(); }
  });

  const FIRM_FIELDS = { greeting: 'greeting', instructions: 'instructions', hours: 'hours', faqs: 'faqs', directory: 'directory', cheatSheet: 'cheat_sheet', recordingEnabled: 'recording_enabled', name: 'name', practice: 'practice', address: 'address', timezone: 'timezone' };
  const JSON_COLS = new Set(['hours', 'faqs', 'directory', 'cheat_sheet']);
  r.patch('/firms/:id', auth('admin'), async (req, res) => {
    const sets = [], vals = [];
    for (const [k, col] of Object.entries(FIRM_FIELDS)) {
      if (req.body && k in req.body) { vals.push(JSON_COLS.has(col) ? JSON.stringify(req.body[k]) : req.body[k]); sets.push(`${col} = $${vals.length}`); }
    }
    if (!sets.length) return res.json({ ok: true });
    vals.push(req.params.id);
    const { rows } = await db.query(`update firms set ${sets.join(', ')} where id = $${vals.length} returning name`, vals);
    if (rows[0]) audit(req.user.sub, 'recordingEnabled' in req.body && Object.keys(req.body).length <= 2 ? 'Recording ' + (req.body.recordingEnabled ? 'turned on' : 'turned off') : 'Firm settings updated', rows[0].name + (req.body._what ? ': ' + req.body._what : ''), req.params.id);
    res.json({ ok: true });
  });

  r.put('/firms/:id/calendars', auth('admin', 'firm'), async (req, res) => {
    if (!(await canFirm(req.user, req.params.id))) return res.status(403).json({ error: 'Forbidden' });
    await db.query('update firms set calendars = $1 where id = $2', [JSON.stringify((req.body || {}).calendars || {}), req.params.id]);
    audit(req.user.sub, 'Calendar settings changed', '', req.params.id);
    res.json({ ok: true });
  });

  // ---------- Receptionists ----------
  r.put('/agents/:id/status', auth('admin', 'receptionist'), async (req, res) => {
    const status = (req.body || {}).status;
    if (!['available', 'ringing', 'on_call', 'after_call', 'break', 'offline'].includes(status)) return res.status(400).json({ error: 'Bad status' });
    if (req.user.role === 'receptionist' && (await myAgentId(req.user)) !== req.params.id) return res.status(403).json({ error: 'Forbidden' });
    await db.query(
      `update agents set status = $1, updated_at = now(),
         shift_started_at = case when $1 = 'offline' then null when shift_started_at is null then now() else shift_started_at end
       where id = $2`, [status, req.params.id]);
    await db.query('insert into agent_status_log (agent_id, status) values ($1,$2)', [req.params.id, status]);
    res.json({ ok: true });
  });

  r.put('/agents/:id/firms', auth('admin'), async (req, res) => {
    const firmIds = ((req.body || {}).firmIds || []).filter(isUuid);
    const client = await db.connect();
    try {
      await client.query('begin');
      await client.query('delete from agent_firms where agent_id = $1', [req.params.id]);
      for (const f of firmIds) await client.query('insert into agent_firms (agent_id, firm_id) values ($1,$2) on conflict do nothing', [req.params.id, f]);
      await client.query('commit');
    } catch (e) { await client.query('rollback'); return res.status(400).json({ error: 'Could not save' }); } finally { client.release(); }
    audit(req.user.sub, 'Agent assignments changed', firmIds.length + ' firms');
    res.json({ ok: true });
  });

  // ---------- Calls ----------
  r.post('/calls', auth('admin', 'receptionist'), async (req, res) => {
    const c = req.body || {};
    if (!isUuid(c.firmId) || !(await canFirm(req.user, c.firmId))) return res.status(403).json({ error: 'Forbidden' });
    await db.query(
      `insert into calls (id, firm_id, caller_phone, caller_name, callback_number, caller_type, reason, notes, outcome, status, agent_id, agent_name,
         started_at, answered_at, ended_at, wait_seconds, duration_seconds, transfer_attempts, consult_at, stage, revenue, recording, simulated, text_consent)
       values (coalesce($1::uuid, gen_random_uuid()),$2,$3,$4,$5,$6,$7,$8,$9,'answered',$10,$11,
         to_timestamp($12/1000.0), to_timestamp($12/1000.0), to_timestamp(($12 + $14*1000)/1000.0), $13, $14, $15, case when $16::bigint is null then null else to_timestamp($16/1000.0) end, $17, 0, $18, $19, $20)`,
      [isUuid(c.id) ? c.id : null, c.firmId, clean(c.callerPhone, 40), clean(c.callerName, 200), clean(c.callbackNumber, 40), clean(c.callerType, 40), clean(c.reason, 1000), clean(c.notes),
        clean(c.outcome, 60), await myAgentId(req.user), clean(c.agent, 200), Number(c.startedAt) || Date.now(), Number(c.waitSec) || 0, Number(c.durationSec) || 0,
        JSON.stringify(c.transferAttempts || []), c.consultAt ? Number(c.consultAt) : null, c.stage || null, !!c.recording, c.simulated !== false, !!c.textConsent]);
    res.json({ ok: true });
  });

  r.patch('/calls/:id', auth('admin', 'firm'), async (req, res) => {
    const { rows } = await db.query('select firm_id, caller_name from calls where id = $1', [req.params.id]);
    if (!rows[0] || !(await canFirm(req.user, rows[0].firm_id))) return res.status(404).json({ error: 'Not found' });
    const b = req.body || {};
    const stage = ['inquiry', 'consult', 'retained', 'not_fit'].includes(b.stage) ? b.stage : undefined;
    await db.query('update calls set stage = coalesce($1, stage), revenue = coalesce($2, revenue) where id = $3',
      [stage || null, b.revenue == null ? null : Math.max(0, Number(b.revenue) || 0), req.params.id]);
    if (b.revenue && stage !== 'not_fit') audit(req.user.sub, 'Lead marked retained', rows[0].caller_name + ': $' + Number(b.revenue).toLocaleString('en-US'), rows[0].firm_id);
    res.json({ ok: true });
  });

  // ---------- Onboarding drafts (admin) ----------
  r.put('/drafts/:id', auth('admin'), async (req, res) => {
    if (!isUuid(req.params.id)) return res.status(400).json({ error: 'Bad id' });
    await db.query(
      `insert into onboarding_drafts (id, data, created_by) values ($1,$2,$3)
       on conflict (id) do update set data = excluded.data, updated_at = now()`, [req.params.id, JSON.stringify(req.body || {}), req.user.sub]);
    res.json({ ok: true });
  });
  r.delete('/drafts/:id', auth('admin'), async (req, res) => {
    await db.query('delete from onboarding_drafts where id = $1', [req.params.id]);
    res.json({ ok: true });
  });

  // ---------- Inbox ----------
  r.post('/conversations', auth('admin', 'receptionist'), async (req, res) => {
    const c = req.body || {};
    if (!isUuid(c.firmId) || !(await canFirm(req.user, c.firmId))) return res.status(403).json({ error: 'Forbidden' });
    await db.query('insert into conversations (id, firm_id, call_id, name, phone, email) values (coalesce($1::uuid, gen_random_uuid()),$2,$3,$4,$5,$6) on conflict (id) do nothing',
      [isUuid(c.id) ? c.id : null, c.firmId, isUuid(c.callId) ? c.callId : null, clean(c.name, 200) || 'Unknown', clean(c.phone, 40), clean(c.email, 200)]);
    res.json({ ok: true });
  });
  async function convAllowed(user, id) {
    const { rows } = await db.query('select firm_id from conversations where id = $1', [id]);
    return rows[0] && (await canFirm(user, rows[0].firm_id));
  }
  r.patch('/conversations/:id', auth('admin', 'receptionist'), async (req, res) => {
    if (!(await convAllowed(req.user, req.params.id))) return res.status(404).json({ error: 'Not found' });
    const b = req.body || {};
    await db.query('update conversations set name = coalesce($1, name), phone = coalesce($2, phone), email = coalesce($3, email), unread = coalesce($4, unread) where id = $5',
      [b.name == null ? null : clean(b.name, 200), b.phone == null ? null : clean(b.phone, 40), b.email == null ? null : clean(b.email, 200), typeof b.unread === 'boolean' ? b.unread : null, req.params.id]);
    res.json({ ok: true });
  });
  r.post('/conversations/:id/messages', auth('admin', 'receptionist'), async (req, res) => {
    if (!(await convAllowed(req.user, req.params.id))) return res.status(404).json({ error: 'Not found' });
    const m = req.body || {};
    if (!['sms', 'email'].includes(m.channel) || !['in', 'out'].includes(m.dir) || !m.body) return res.status(400).json({ error: 'Bad message' });
    // Prototype: messages are saved but not sent yet. Twilio (texts) and an email service plug in here.
    await db.query('insert into messages (id, conversation_id, channel, dir, subject, body, by_name) values (coalesce($1::uuid, gen_random_uuid()),$2,$3,$4,$5,$6,$7)',
      [isUuid(m.id) ? m.id : null, req.params.id, m.channel, m.dir, m.subject ? clean(m.subject, 300) : null, clean(m.body, 5000), m.by ? clean(m.by, 200) : null]);
    await db.query('update conversations set updated_at = now(), unread = case when $2 = \'in\' then true else unread end where id = $1', [req.params.id, m.dir]);
    res.json({ ok: true });
  });

  // ---------- Outbound leads (admin + receptionists) ----------
  const LEAD_FIELDS = { company: 'company', contactName: 'contact_name', title: 'title', phone: 'phone', email: 'email', website: 'website', industry: 'industry', city: 'city', state: 'state', status: 'status', ownerId: 'owner_agent_id', ownerName: 'owner_name', callbackAt: 'callback_at', appointmentAt: 'appointment_at' };
  const LEAD_STATUSES = ['new', 'contacted', 'interested', 'appointment', 'not_interested', 'won'];
  const TIME_COLS = new Set(['callback_at', 'appointment_at']);
  function leadVal(col, v) {
    if (TIME_COLS.has(col)) return v ? new Date(Number(v)) : null;
    if (col === 'owner_agent_id') return isUuid(v) ? v : null;
    if (col === 'status') return LEAD_STATUSES.includes(v) ? v : 'new';
    return clean(v, 500);
  }
  async function insertLead(client, l, user, agentId, source) {
    const cols = ['id', 'source', 'created_by'], vals = [isUuid(l.id) ? l.id : null, source, user.sub];
    for (const [k, col] of Object.entries(LEAD_FIELDS)) { if (k in l) { cols.push(col); vals.push(leadVal(col, l[k])); } }
    if (!('ownerId' in l)) { cols.push('owner_agent_id'); vals.push(agentId); }
    const ph = cols.map((c, i) => c === 'id' ? `coalesce($${i + 1}::uuid, gen_random_uuid())` : `$${i + 1}`);
    const { rows } = await client.query(`insert into leads (${cols.join(',')}) values (${ph.join(',')}) on conflict (id) do nothing returning id`, vals);
    return rows[0] ? rows[0].id : null;
  }
  async function insertActivity(client, leadId, a, byName, agentId) {
    await client.query('insert into lead_activities (id, lead_id, type, outcome, text, by_name, agent_id, at) values (coalesce($1::uuid, gen_random_uuid()),$2,$3,$4,$5,$6,$7, coalesce(to_timestamp($8/1000.0), now()))',
      [isUuid(a.id) ? a.id : null, leadId, clean(a.type, 30) || 'note', a.outcome ? clean(a.outcome, 30) : null, clean(a.text, 5000), clean(byName, 200), agentId, a.at ? Number(a.at) : null]);
  }
  async function nameOf(user) { const { rows } = await db.query('select name from users where id = $1', [user.sub]); return rows[0] ? rows[0].name : ''; }

  r.post('/leads', auth('admin', 'receptionist'), async (req, res) => {
    const l = req.body || {};
    const agentId = await myAgentId(req.user), by = await nameOf(req.user);
    const id = await insertLead(db, l, req.user, agentId, 'manual');
    if (id) for (const a of (l.activities || [])) await insertActivity(db, id, a, a.by || by, agentId);
    res.json({ ok: true, id });
  });

  r.post('/leads/import', auth('admin', 'receptionist'), async (req, res) => {
    const list = Array.isArray((req.body || {}).leads) ? req.body.leads.slice(0, 5000) : [];
    const agentId = await myAgentId(req.user), by = await nameOf(req.user);
    const client = await db.connect();
    let added = 0;
    try {
      await client.query('begin');
      for (const l of list) {
        const id = await insertLead(client, l, req.user, agentId, 'csv');
        if (id) { added++; await insertActivity(client, id, { type: 'import', text: 'Imported from CSV' }, by, agentId); }
      }
      await client.query('commit');
    } catch (e) { await client.query('rollback'); return res.status(400).json({ error: 'Import failed. Check the file and try again.' }); }
    finally { client.release(); }
    audit(req.user.sub, 'Leads imported', added + ' leads');
    res.json({ ok: true, added });
  });

  r.patch('/leads/:id', auth('admin', 'receptionist'), async (req, res) => {
    const sets = [], vals = [];
    for (const [k, col] of Object.entries(LEAD_FIELDS)) {
      if (req.body && k in req.body) { vals.push(leadVal(col, req.body[k])); sets.push(`${col} = $${vals.length}`); }
    }
    if (!sets.length) return res.json({ ok: true });
    vals.push(req.params.id);
    await db.query(`update leads set ${sets.join(', ')}, updated_at = now() where id = $${vals.length}`, vals);
    res.json({ ok: true });
  });

  r.post('/leads/:id/activities', auth('admin', 'receptionist'), async (req, res) => {
    const { rows } = await db.query('select id from leads where id = $1', [req.params.id]);
    if (!rows[0]) return res.status(404).json({ error: 'Lead not found' });
    const agentId = await myAgentId(req.user), by = await nameOf(req.user);
    await insertActivity(db, req.params.id, req.body || {}, by, agentId);
    await db.query('update leads set updated_at = now() where id = $1', [req.params.id]);
    res.json({ ok: true });
  });

  r.delete('/leads/:id', auth('admin'), async (req, res) => {
    await db.query('delete from leads where id = $1', [req.params.id]);
    res.json({ ok: true });
  });

  return r;
}
