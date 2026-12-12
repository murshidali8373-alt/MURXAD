import 'dotenv/config';
import express from 'express';
import helmet from 'helmet';
import cors from 'cors';
import rateLimit from 'express-rate-limit';
import Database from 'better-sqlite3';
import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';
import crypto from 'node:crypto';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const { JWT_SECRET, ENC_KEY, PUBLIC_URL = '', GEMINI_API_KEY, GEMINI_MODEL = 'gemini-2.5-flash',
  PORT = 3000, DB_PATH = './inboxy.db', CORS_ORIGINS = '' } = process.env;
if (!JWT_SECRET || !ENC_KEY || Buffer.from(ENC_KEY, 'hex').length !== 32) {
  console.error('Set JWT_SECRET and ENC_KEY (64 hex chars). See .env.example'); process.exit(1);
}
const KEY = Buffer.from(ENC_KEY, 'hex');
const enc = (t) => { const iv = crypto.randomBytes(12); const c = crypto.createCipheriv('aes-256-gcm', KEY, iv);
  const b = Buffer.concat([c.update(t, 'utf8'), c.final()]); return Buffer.concat([iv, c.getAuthTag(), b]).toString('base64'); };
const dec = (s) => { const b = Buffer.from(s, 'base64'); const d = crypto.createDecipheriv('aes-256-gcm', KEY, b.subarray(0, 12));
  d.setAuthTag(b.subarray(12, 28)); return Buffer.concat([d.update(b.subarray(28)), d.final()]).toString('utf8'); };

const db = new Database(DB_PATH);
db.pragma('journal_mode = WAL'); db.pragma('foreign_keys = ON');
db.exec(`
CREATE TABLE IF NOT EXISTS users(id INTEGER PRIMARY KEY, email TEXT UNIQUE NOT NULL, pass_hash TEXT NOT NULL, created_at INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS accounts(id INTEGER PRIMARY KEY, user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  platform TEXT NOT NULL, handle TEXT NOT NULL, secret_enc TEXT NOT NULL, meta TEXT NOT NULL DEFAULT '{}',
  status TEXT NOT NULL DEFAULT 'ok', last_sync INTEGER, created_at INTEGER NOT NULL, UNIQUE(user_id, platform, handle));
CREATE TABLE IF NOT EXISTS items(id INTEGER PRIMARY KEY, user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  account_id INTEGER NOT NULL REFERENCES accounts(id) ON DELETE CASCADE, platform TEXT NOT NULL,
  kind TEXT NOT NULL CHECK(kind IN ('post','message','notification')), ext_id TEXT NOT NULL, conv_id TEXT,
  author TEXT, author_avatar TEXT, text TEXT, url TEXT, ts INTEGER NOT NULL, outgoing INTEGER NOT NULL DEFAULT 0,
  read INTEGER NOT NULL DEFAULT 0, UNIQUE(account_id, kind, ext_id));
CREATE INDEX IF NOT EXISTS idx_items_feed ON items(user_id, kind, ts DESC, id DESC);
CREATE INDEX IF NOT EXISTS idx_items_conv ON items(account_id, conv_id, ts);
`);

// ---------- realtime (SSE) ----------
const clients = new Map(); // userId -> Set(res)
const emit = (uid, ev, data) => clients.get(uid)?.forEach((r) => r.write(`event: ${ev}\ndata: ${JSON.stringify(data)}\n\n`));
const insStmt = db.prepare(`INSERT OR IGNORE INTO items(user_id,account_id,platform,kind,ext_id,conv_id,author,author_avatar,text,url,ts,outgoing,read)
  VALUES(@user_id,@account_id,@platform,@kind,@ext_id,@conv_id,@author,@author_avatar,@text,@url,@ts,@outgoing,@read)`);
function addItem(a, it) {
  const row = { conv_id: null, author: null, author_avatar: null, text: '', url: null, outgoing: 0, read: 0, ...it,
    user_id: a.user_id, account_id: a.id, platform: a.platform };
  if (insStmt.run(row).changes) emit(a.user_id, 'item', { platform: a.platform, kind: row.kind, conv_id: row.conv_id });
}

// ---------- helpers ----------
const strip = (h = '') => h.replace(/<br\s*\/?>/gi, '\n').replace(/<\/p>/gi, '\n').replace(/<[^>]+>/g, '').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'").trim();
async function jfetch(url, opts = {}) {
  const r = await fetch(url, { ...opts, signal: AbortSignal.timeout(15000) });
  const body = await r.json().catch(() => ({}));
  if (!r.ok) { const e = new Error(body.message || body.error || `HTTP ${r.status}`); e.status = r.status; e.body = body; throw e; }
  return body;
}

// ---------- connectors ----------
const BSKY = 'https://bsky.social/xrpc/';
const CHAT = { 'atproto-proxy': 'did:web:api.bsky.chat#bsky_chat' };
const connectors = {
  bluesky: {
    capabilities: ['posts.read', 'notifications.read', 'messages.read', 'messages.send'],
    async connect({ identifier, appPassword }) {
      if (!identifier || !appPassword) throw Object.assign(new Error('identifier and appPassword required'), { status: 400 });
      const s = await jfetch(BSKY + 'com.atproto.server.createSession', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ identifier, password: appPassword }) });
      return { handle: s.handle, secret: { did: s.did, accessJwt: s.accessJwt, refreshJwt: s.refreshJwt } };
    },
    async call(a, nsid, { params, method = 'GET', body, headers = {} } = {}) {
      const sec = JSON.parse(dec(a.secret_enc));
      const go = (jwtTok) => jfetch(BSKY + nsid + (params ? '?' + new URLSearchParams(params) : ''), { method, headers: { authorization: 'Bearer ' + jwtTok, ...(body ? { 'content-type': 'application/json' } : {}), ...headers }, body: body ? JSON.stringify(body) : undefined });
      try { return await go(sec.accessJwt); } catch (e) {
        if (!(e.status === 400 || e.status === 401) || !/expired/i.test(JSON.stringify(e.body))) throw e;
        const n = await jfetch(BSKY + 'com.atproto.server.refreshSession', { method: 'POST', headers: { authorization: 'Bearer ' + sec.refreshJwt } });
        const ns = { ...sec, accessJwt: n.accessJwt, refreshJwt: n.refreshJwt };
        db.prepare('UPDATE accounts SET secret_enc=? WHERE id=?').run(enc(JSON.stringify(ns)), a.id); a.secret_enc = enc(JSON.stringify(ns));
        return go(ns.accessJwt);
      }
    },
    async sync(a) {
      const tl = await this.call(a, 'app.bsky.feed.getTimeline', { params: { limit: '30' } });
      for (const f of tl.feed || []) { const p = f.post; const rk = p.uri.split('/').pop();
        addItem(a, { kind: 'post', ext_id: p.uri, author: p.author.displayName || p.author.handle, author_avatar: p.author.avatar, text: p.record?.text || '',
          url: `https://bsky.app/profile/${p.author.handle}/post/${rk}`, ts: Date.parse(p.record?.createdAt || p.indexedAt) || Date.now(), read: 1 }); }
      const nt = await this.call(a, 'app.bsky.notification.listNotifications', { params: { limit: '30' } });
      for (const n of nt.notifications || []) addItem(a, { kind: 'notification', ext_id: n.uri + ':' + n.reason, author: n.author.displayName || n.author.handle, author_avatar: n.author.avatar,
        text: `${n.reason}${n.record?.text ? ': ' + n.record.text : ''}`, ts: Date.parse(n.indexedAt) || Date.now(), read: n.isRead ? 1 : 0 });
      try { // DMs need an app password created with "Allow access to your direct messages"
        const cv = await this.call(a, 'chat.bsky.convo.listConvos', { params: { limit: '15' }, headers: CHAT });
        const me = JSON.parse(dec(a.secret_enc)).did;
        for (const c of cv.convos || []) {
          const other = c.members.find((m) => m.did !== me) || c.members[0];
          const ms = await this.call(a, 'chat.bsky.convo.getMessages', { params: { convoId: c.id, limit: '30' }, headers: CHAT });
          for (const m of ms.messages || []) if (m.text !== undefined) addItem(a, { kind: 'message', ext_id: m.id, conv_id: c.id, author: other.displayName || other.handle, author_avatar: other.avatar,
            text: m.text, ts: Date.parse(m.sentAt) || Date.now(), outgoing: m.sender?.did === me ? 1 : 0, read: m.sender?.did === me ? 1 : 0 });
        }
      } catch (e) { if (e.status !== 400 && e.status !== 401 && e.status !== 403) throw e; }
    },
    async send(a, convId, text) {
      const r = await this.call(a, 'chat.bsky.convo.sendMessage', { method: 'POST', headers: CHAT, body: { convoId: convId, message: { text } } });
      return { ext_id: r.id, ts: Date.parse(r.sentAt) || Date.now() };
    },
  },
  mastodon: {
    capabilities: ['posts.read', 'notifications.read'],
    async connect({ instance, token }) {
      if (!instance || !token) throw Object.assign(new Error('instance and token required'), { status: 400 });
      const host = String(instance).replace(/^https?:\/\//, '').replace(/\/.*/, '');
      if (!/^[a-z0-9.-]+\.[a-z]{2,}$/i.test(host)) throw Object.assign(new Error('invalid instance'), { status: 400 });
      const me = await jfetch(`https://${host}/api/v1/accounts/verify_credentials`, { headers: { authorization: 'Bearer ' + token } });
      return { handle: `${me.acct}@${host}`, secret: { host, token } };
    },
    async sync(a) {
      const { host, token } = JSON.parse(dec(a.secret_enc)); const h = { authorization: 'Bearer ' + token };
      const tl = await jfetch(`https://${host}/api/v1/timelines/home?limit=30`, { headers: h });
      for (const s of tl) { const st = s.reblog || s;
        addItem(a, { kind: 'post', ext_id: s.id, author: st.account.display_name || st.account.acct, author_avatar: st.account.avatar, text: strip(st.content), url: st.url, ts: Date.parse(s.created_at), read: 1 }); }
      const nt = await jfetch(`https://${host}/api/v1/notifications?limit=30`, { headers: h });
      for (const n of nt) addItem(a, { kind: 'notification', ext_id: n.id, author: n.account.display_name || n.account.acct, author_avatar: n.account.avatar,
        text: `${n.type}${n.status ? ': ' + strip(n.status.content) : ''}`, url: n.status?.url, ts: Date.parse(n.created_at) });
    },
  },
  telegram: {
    capabilities: ['messages.read', 'messages.send', 'webhooks'],
    async connect({ botToken }, ctx) {
      if (!botToken) throw Object.assign(new Error('botToken required'), { status: 400 });
      if (!PUBLIC_URL.startsWith('https://')) throw Object.assign(new Error('PUBLIC_URL must be https for Telegram webhooks'), { status: 400 });
      const me = (await jfetch(`https://api.telegram.org/bot${botToken}/getMe`)).result;
      return { handle: '@' + me.username, secret: { botToken }, meta: { webhookSecret: crypto.randomBytes(24).toString('hex') }, after: ctx };
    },
    async register(a) {
      const { botToken } = JSON.parse(dec(a.secret_enc)); const m = JSON.parse(a.meta);
      await jfetch(`https://api.telegram.org/bot${botToken}/setWebhook`, { method: 'POST', headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ url: `${PUBLIC_URL}/webhooks/telegram/${a.id}`, secret_token: m.webhookSecret, allowed_updates: ['message'] }) });
    },
    async unregister(a) { const { botToken } = JSON.parse(dec(a.secret_enc)); await jfetch(`https://api.telegram.org/bot${botToken}/deleteWebhook`).catch(() => {}); },
    async sync() {}, // push-only via webhook
    async send(a, chatId, text) {
      const { botToken } = JSON.parse(dec(a.secret_enc));
      const r = await jfetch(`https://api.telegram.org/bot${botToken}/sendMessage`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ chat_id: chatId, text }) });
      return { ext_id: 'out-' + r.result.message_id, ts: r.result.date * 1000 };
    },
  },
};

async function syncAccount(a) {
  const c = connectors[a.platform];
  try { await c.sync(a); db.prepare("UPDATE accounts SET last_sync=?, status='ok' WHERE id=?").run(Date.now(), a.id); }
  catch (e) { const st = e.status === 401 ? 'needs_reauth' : 'error';
    db.prepare('UPDATE accounts SET status=?, meta=json_set(meta,\'$.last_error\',?) WHERE id=?').run(st, String(e.message).slice(0, 200), a.id); }
}
let syncing = false;
setInterval(async () => { if (syncing) return; syncing = true;
  try { for (const a of db.prepare("SELECT * FROM accounts WHERE status!='needs_reauth' AND platform IN ('bluesky','mastodon')").all()) await syncAccount(a); } finally { syncing = false; }
}, 60_000);

// ---------- app ----------
const app = express();
app.set('trust proxy', 1);
app.use(helmet({ contentSecurityPolicy: false }));
app.use(cors({ origin: CORS_ORIGINS ? CORS_ORIGINS.split(',') : false }));
app.use(express.json({ limit: '100kb' }));
app.use('/api', rateLimit({ windowMs: 15 * 60_000, limit: 600 }));
const authLimit = rateLimit({ windowMs: 15 * 60_000, limit: 20 });
const wrap = (fn) => (req, res) => Promise.resolve(fn(req, res)).catch((e) => { if (!e.status || e.status >= 500) console.error(e.message);
  res.status(e.status && e.status < 500 ? e.status : 502).json({ error: e.message }); });
const sign = (u) => jwt.sign({ uid: u.id }, JWT_SECRET, { expiresIn: '30d' });
function auth(req, res, next) {
  const t = (req.headers.authorization || '').replace('Bearer ', '') || req.query.token;
  try { req.uid = jwt.verify(t, JWT_SECRET).uid; if (!db.prepare('SELECT 1 FROM users WHERE id=?').get(req.uid)) throw 0; next(); }
  catch { res.status(401).json({ error: 'unauthorized' }); }
}
const mine = (req) => { const a = db.prepare('SELECT * FROM accounts WHERE id=? AND user_id=?').get(req.params.id ?? req.body.accountId, req.uid);
  if (!a) throw Object.assign(new Error('account not found'), { status: 404 }); return a; };
const pub = ({ id, platform, handle, status, last_sync, meta }) => ({ id, platform, handle, status, last_sync, last_error: JSON.parse(meta).last_error || null, capabilities: connectors[platform].capabilities });

app.get('/health', (_, res) => res.json({ ok: true }));
app.get('/api/platforms', (_, res) => res.json(Object.entries(connectors).map(([id, c]) => ({ id, capabilities: c.capabilities }))));

app.post('/api/auth/register', authLimit, wrap(async (req, res) => {
  const { email, password } = req.body || {};
  if (!/^\S+@\S+\.\S+$/.test(email || '') || (password || '').length < 8) return res.status(400).json({ error: 'valid email and 8+ char password required' });
  try { const r = db.prepare('INSERT INTO users(email,pass_hash,created_at) VALUES(?,?,?)').run(email.toLowerCase(), await bcrypt.hash(password, 11), Date.now());
    res.json({ token: sign({ id: r.lastInsertRowid }) }); } catch { res.status(409).json({ error: 'email already registered' }); }
}));
app.post('/api/auth/login', authLimit, wrap(async (req, res) => {
  const { email = '', password = '' } = req.body || {}; const u = db.prepare('SELECT * FROM users WHERE email=?').get(email.toLowerCase());
  if (!u || !(await bcrypt.compare(password, u.pass_hash))) return res.status(401).json({ error: 'wrong email or password' });
  res.json({ token: sign(u) });
}));

app.get('/api/accounts', auth, (req, res) => res.json(db.prepare('SELECT * FROM accounts WHERE user_id=?').all(req.uid).map(pub)));
app.post('/api/accounts/:platform', auth, wrap(async (req, res) => {
  const c = connectors[req.params.platform]; if (!c) return res.status(404).json({ error: 'unsupported platform' });
  const r = await c.connect(req.body || {});
  const info = db.prepare('INSERT INTO accounts(user_id,platform,handle,secret_enc,meta,created_at) VALUES(?,?,?,?,?,?) ON CONFLICT(user_id,platform,handle) DO UPDATE SET secret_enc=excluded.secret_enc, status=\'ok\' RETURNING id')
    .get(req.uid, req.params.platform, r.handle, enc(JSON.stringify(r.secret)), JSON.stringify(r.meta || {}), Date.now());
  const a = db.prepare('SELECT * FROM accounts WHERE id=?').get(info.id);
  if (c.register) await c.register(a);
  syncAccount(a); // background first sync
  res.status(201).json(pub(a));
}));
app.delete('/api/accounts/:id', auth, wrap(async (req, res) => {
  const a = mine(req); await connectors[a.platform].unregister?.(a); db.prepare('DELETE FROM accounts WHERE id=?').run(a.id); res.json({ ok: true });
}));
app.post('/api/sync', auth, wrap(async (req, res) => {
  for (const a of db.prepare('SELECT * FROM accounts WHERE user_id=?').all(req.uid)) await syncAccount(a); res.json({ ok: true });
}));

app.get('/api/feed', auth, (req, res) => {
  const { kind = 'post', platform, before } = req.query; const limit = Math.min(+req.query.limit || 30, 100);
  if (!['post', 'notification'].includes(kind)) return res.status(400).json({ error: 'kind must be post or notification' });
  const rows = db.prepare(`SELECT id,platform,account_id,kind,author,author_avatar,text,url,ts,read FROM items WHERE user_id=@u AND kind=@kind
    AND (@platform IS NULL OR platform=@platform) AND (@before IS NULL OR ts<@before) ORDER BY ts DESC, id DESC LIMIT @limit`)
    .all({ u: req.uid, kind, platform: platform || null, before: before ? +before : null, limit });
  res.json({ items: rows, next: rows.length === limit ? rows.at(-1).ts : null });
});
app.post('/api/notifications/read', auth, (req, res) => { db.prepare("UPDATE items SET read=1 WHERE user_id=? AND kind='notification'").run(req.uid); res.json({ ok: true }); });

app.get('/api/conversations', auth, (req, res) => {
  const rows = db.prepare(`SELECT i.account_id, i.platform, i.conv_id, i.author, i.author_avatar, i.text AS last_text, i.ts AS last_ts,
    (SELECT COUNT(*) FROM items x WHERE x.account_id=i.account_id AND x.conv_id=i.conv_id AND x.kind='message' AND x.outgoing=0 AND x.read=0) AS unread
    FROM items i WHERE i.user_id=? AND i.kind='message' AND i.id=(SELECT id FROM items y WHERE y.account_id=i.account_id AND y.conv_id=i.conv_id AND y.kind='message' ORDER BY ts DESC, id DESC LIMIT 1)
    ORDER BY i.ts DESC LIMIT 200`).all(req.uid);
  res.json(rows.map((r) => ({ ...r, can_reply: connectors[r.platform].capabilities.includes('messages.send') })));
});
app.get('/api/conversations/:accountId/:convId', auth, (req, res) => {
  const a = db.prepare('SELECT id FROM accounts WHERE id=? AND user_id=?').get(req.params.accountId, req.uid); if (!a) return res.status(404).json({ error: 'not found' });
  db.prepare("UPDATE items SET read=1 WHERE account_id=? AND conv_id=? AND kind='message'").run(a.id, req.params.convId);
  res.json(db.prepare("SELECT id,author,text,ts,outgoing FROM items WHERE account_id=? AND conv_id=? AND kind='message' ORDER BY ts, id").all(a.id, req.params.convId));
});
// Sending always needs an explicit user action: confirm:true is required (AI drafts can never set it).
app.post('/api/messages/send', auth, wrap(async (req, res) => {
  const a = mine(req); const { convId, text, confirm } = req.body;
  if (confirm !== true) return res.status(400).json({ error: 'explicit user confirmation required' });
  if (!connectors[a.platform].send) return res.status(422).json({ error: `${a.platform} does not support replying from INBOXY`, open_original: true });
  if (!convId || !text?.trim() || text.length > 4000) return res.status(400).json({ error: 'convId and text (max 4000) required' });
  const r = await connectors[a.platform].send(a, convId, text.trim());
  addItem(a, { kind: 'message', ext_id: r.ext_id, conv_id: convId, author: 'You', text: text.trim(), ts: r.ts, outgoing: 1, read: 1 });
  res.json({ ok: true });
}));
app.post('/api/ai/draft', auth, wrap(async (req, res) => {
  if (!GEMINI_API_KEY) return res.status(501).json({ error: 'AI not configured (set GEMINI_API_KEY)' });
  const a = mine(req); const msgs = db.prepare("SELECT outgoing,text FROM items WHERE account_id=? AND conv_id=? AND kind='message' ORDER BY ts DESC LIMIT 10").all(a.id, req.body.convId).reverse();
  const convo = msgs.map((m) => `${m.outgoing ? 'Me' : 'Them'}: ${m.text}`).join('\n');
  const r = await jfetch(`https://generativelanguage.googleapis.com/v1beta/models/${GEMINI_MODEL}:generateContent`, { method: 'POST',
    headers: { 'content-type': 'application/json', 'x-goog-api-key': GEMINI_API_KEY },
    body: JSON.stringify({ contents: [{ parts: [{ text: `Write a short, polite reply to the last message. Same language as the customer. Reply text only.\n\n${convo}` }] }] }) });
  res.json({ draft: r.candidates?.[0]?.content?.parts?.[0]?.text?.trim() || '', sent: false });
}));

app.get('/api/events', auth, (req, res) => {
  res.set({ 'content-type': 'text/event-stream', 'cache-control': 'no-cache', connection: 'keep-alive' }); res.flushHeaders();
  if (!clients.has(req.uid)) clients.set(req.uid, new Set()); clients.get(req.uid).add(res);
  const ping = setInterval(() => res.write(': ping\n\n'), 25000);
  req.on('close', () => { clearInterval(ping); clients.get(req.uid)?.delete(res); });
});
app.get('/api/export', auth, (req, res) => res.json({ accounts: db.prepare('SELECT * FROM accounts WHERE user_id=?').all(req.uid).map(pub), items: db.prepare('SELECT * FROM items WHERE user_id=?').all(req.uid) }));
app.delete('/api/me', auth, wrap(async (req, res) => {
  for (const a of db.prepare('SELECT * FROM accounts WHERE user_id=?').all(req.uid)) await connectors[a.platform].unregister?.(a);
  db.prepare('DELETE FROM users WHERE id=?').run(req.uid); res.json({ ok: true });
}));

// Telegram webhook (public, verified by secret header)
app.post('/webhooks/telegram/:id', (req, res) => {
  const a = db.prepare("SELECT * FROM accounts WHERE id=? AND platform='telegram'").get(req.params.id);
  const given = Buffer.from(req.get('x-telegram-bot-api-secret-token') || ''); const want = Buffer.from(a ? JSON.parse(a.meta).webhookSecret : 'x');
  if (!a || given.length !== want.length || !crypto.timingSafeEqual(given, want)) return res.sendStatus(403);
  res.sendStatus(200); // ack fast, then store
  const m = req.body?.message; if (!m?.text) return;
  addItem(a, { kind: 'message', ext_id: `${m.chat.id}:${m.message_id}`, conv_id: String(m.chat.id), author: m.chat.title || [m.from?.first_name, m.from?.last_name].filter(Boolean).join(' ') || 'Telegram user',
    text: m.text, ts: m.date * 1000 });
});

const dir = path.dirname(fileURLToPath(import.meta.url));
app.use(express.static(path.join(dir, 'public')));
app.listen(PORT, () => console.log(`INBOXY API on :${PORT}`));
export { app };
