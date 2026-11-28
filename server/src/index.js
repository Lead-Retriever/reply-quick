// ============================================================
// ReplyQuick server (SKELETON)
// Runs on Render (paid starter plan so it never sleeps).
// Phase 1 (now): health check, login, role checks, firm-scoped reads.
// Phase 3: Twilio inbound calls, TaskRouter queue, browser agent tokens.
// ============================================================
import express from 'express';
import cors from 'cors';
import pg from 'pg';
import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';
import twilio from 'twilio';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createApi } from './api.js';

const {
  PORT = 3000, DATABASE_URL, JWT_SECRET = 'dev-only-secret', APP_ORIGIN = '*', PUBLIC_URL = '',
  TWILIO_AUTH_TOKEN, ADMIN_EMAIL, ADMIN_PASSWORD, ADMIN_NAME = 'Live Service Admin',
} = process.env;

const db = new pg.Pool({ connectionString: DATABASE_URL, ssl: DATABASE_URL && !DATABASE_URL.includes('localhost') ? { rejectUnauthorized: false } : false });
const app = express();
app.use(cors({ origin: APP_ORIGIN === '*' ? true : APP_ORIGIN.split(',').map(s => s.trim()) }));
app.use(express.json());
app.use(express.urlencoded({ extended: false })); // Twilio posts form-encoded

app.get('/', (_req, res) => res.send('Live Service 24/7 server is running. Health check: /health'));

// ---------- Health (Render health check + uptime monitor) ----------
app.get('/health', async (_req, res) => {
  try { await db.query('select 1'); res.json({ ok: true, db: true }); }
  catch { res.status(500).json({ ok: false, db: false }); }
});

// ---------- Auth ----------
// Simple brute-force guard: 10 failed logins per IP per 15 minutes.
const fails = new Map();
function tooMany(ip) {
  const now = Date.now(); const f = fails.get(ip);
  if (!f || now - f.first > 15 * 60 * 1000) return false;
  return f.count >= 10;
}
function noteFail(ip) {
  const now = Date.now(); const f = fails.get(ip);
  if (!f || now - f.first > 15 * 60 * 1000) fails.set(ip, { first: now, count: 1 }); else f.count++;
}

app.post('/api/auth/login', async (req, res) => {
  const ip = req.headers['x-forwarded-for']?.split(',')[0].trim() || req.socket.remoteAddress;
  if (tooMany(ip)) return res.status(429).json({ error: 'Too many attempts. Try again in 15 minutes.' });
  const { email, password } = req.body || {};
  const { rows } = await db.query(
    'select us.*, a.id as agent_id from users us left join agents a on a.user_id = us.id where lower(us.email) = lower($1) and us.active', [String(email || '').trim()]);
  const u = rows[0];
  if (!u || !(await bcrypt.compare(password || '', u.password_hash))) { noteFail(ip); return res.status(401).json({ error: 'Invalid email or password' }); }
  fails.delete(ip);
  const token = jwt.sign({ sub: u.id, role: u.role, firmId: u.firm_id }, JWT_SECRET, { expiresIn: '12h' });
  res.json({ token, user: { id: u.id, name: u.name, email: u.email, role: u.role, firmId: u.firm_id || undefined, agentId: u.agent_id || undefined } });
});

function auth(...roles) {
  return (req, res, next) => {
    try {
      const token = (req.headers.authorization || '').replace(/^Bearer /, '');
      req.user = jwt.verify(token, JWT_SECRET);
      if (roles.length && !roles.includes(req.user.role)) return res.status(403).json({ error: 'Forbidden' });
      next();
    } catch { res.status(401).json({ error: 'Not signed in' }); }
  };
}

// Tenant rule: firm accounts are locked to their own firm_id, whatever the request asks for.
function firmScope(req) {
  if (req.user.role === 'firm') return req.user.firmId;
  return req.query.firmId || null; // admin may filter; null = all firms
}

app.get('/api/me', auth(), async (req, res) => {
  const { rows } = await db.query('select id, name, email, role, firm_id from users where id = $1', [req.user.sub]);
  res.json(rows[0] || null);
});



app.use('/api', createApi(db, auth));

// ---------- Twilio inbound (Phase 3) ----------
// Every ReplyQuick number's Voice webhook points here: POST {PUBLIC_URL}/twilio/voice
function twilioOnly(req, res, next) {
  if (!TWILIO_AUTH_TOKEN) return next(); // local dev without Twilio
  const ok = twilio.validateRequest(TWILIO_AUTH_TOKEN, req.headers['x-twilio-signature'] || '', PUBLIC_URL + req.originalUrl, req.body);
  return ok ? next() : res.status(403).send('Bad signature');
}

app.post('/twilio/voice', twilioOnly, async (req, res) => {
  const vr = new twilio.twiml.VoiceResponse();
  const { rows } = await db.query(
    `select f.* from phone_numbers p join firms f on f.id = p.firm_id where p.e164 = $1 and p.kind = 'replyquick'`, [req.body.To]);
  const firm = rows[0];
  if (!firm) { vr.say('This number is not in service.'); return res.type('text/xml').send(vr.toString()); }

  const call = await db.query(
    `insert into calls (firm_id, twilio_call_sid, caller_phone, status) values ($1,$2,$3,'queued')
     on conflict (twilio_call_sid) do update set status = excluded.status returning id`,
    [firm.id, req.body.CallSid, req.body.From]);

  // TODO Phase 3: hand the call to TaskRouter so the next available receptionist
  // assigned to this firm rings in the browser with the firm's context.
  // vr.enqueue({ workflowSid: process.env.TWILIO_WORKFLOW_SID })
  //   .task({}, JSON.stringify({ firmId: firm.id, callId: call.rows[0].id, from: req.body.From }));
  vr.say('Thank you for calling ' + firm.name + '. Connecting you now.');
  res.type('text/xml').send(vr.toString());
});

// ---------- Startup: create tables and the first admin login ----------
// Safe to run on every start: every table uses CREATE ... IF NOT EXISTS.
async function setup() {
  const here = path.dirname(fileURLToPath(import.meta.url));
  const schema = fs.readFileSync(path.join(here, '..', 'db', 'schema.sql'), 'utf8');
  await db.query(schema);
  console.log('Database tables ready');
  if (ADMIN_EMAIL && ADMIN_PASSWORD) {
    const { rows } = await db.query("select id from users where role = 'admin' limit 1");
    if (!rows.length) {
      await db.query('insert into users (email, password_hash, name, role) values ($1,$2,$3,$4)',
        [ADMIN_EMAIL, await bcrypt.hash(ADMIN_PASSWORD, 10), ADMIN_NAME, 'admin']);
      console.log('First admin login created for ' + ADMIN_EMAIL);
    }
  }
}

if (!process.env.JWT_SECRET) console.warn('WARNING: JWT_SECRET is not set. Set it in Render > Environment.');
if (!DATABASE_URL) { console.error('DATABASE_URL is missing. Add it in Render > Environment.'); process.exit(1); }
setup()
  .then(() => app.listen(PORT, () => console.log('Live Service 24/7 server listening on ' + PORT)))
  .catch((e) => { console.error('Startup failed:', e.message); process.exit(1); });
