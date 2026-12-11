// Todo-server: levert de web-app en de synchronisatie-API.
// Geen externe pakketten nodig: alleen Node.js (>= 22.13).
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { Store, OWNER_ID } from './db.js';
import { loadVapid, sendPush } from './push.js';
import { Microsoft } from './ms.js';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const PUBLIC_DIR = path.join(HERE, '..', 'public');
const VERSION = JSON.parse(fs.readFileSync(path.join(HERE, '..', 'package.json'), 'utf8')).version;

// ---- configuratie ----
// App-registratie "Todo-app" in Microsoft Entra (alleen persoonlijke accounts, openbare client).
// Geen geheim: een client-id mag openbaar zijn. Andere registratie? Vul microsoft_client_id in bij de add-on-opties.
const DEFAULT_MS_CLIENT_ID = 'df80e968-1f5e-4504-beee-2b791f3cc324';

function loadConfig() {
  const dataDir = process.env.TODO_DATA_DIR || path.join(HERE, '..', '..', '..', 'data');
  let options = {};
  const optFile = process.env.TODO_OPTIONS || '/data/options.json';
  try { options = JSON.parse(fs.readFileSync(optFile, 'utf8')); } catch { /* geen add-on-opties */ }
  return {
    dataDir,
    port: Number(process.env.PORT || 8099),
    password: options.password ?? process.env.TODO_PASSWORD ?? '',
    archiveAfterDays: Number(options.archive_after_days ?? process.env.TODO_ARCHIVE_DAYS ?? 7),
    timezone: validTz(process.env.TZ) || validTz(options.timezone) || 'Europe/Amsterdam',
    exportDir: process.env.TODO_EXPORT_DIR ?? (fs.existsSync('/share') ? '/share/todo' : ''),
    msClientId: String(options.microsoft_client_id || process.env.TODO_MS_CLIENT_ID || DEFAULT_MS_CLIENT_ID).trim(),
    msAuthBase: process.env.TODO_MS_AUTH_BASE || undefined, // alleen voor tests
    msGraphBase: process.env.TODO_MS_GRAPH_BASE || undefined,
  };
}

function validTz(tz) {
  if (!tz) return null;
  try { new Intl.DateTimeFormat('nl-NL', { timeZone: tz }); return tz; } catch { return null; }
}

const cfg = loadConfig();
fs.mkdirSync(cfg.dataDir, { recursive: true });
const store = new Store(path.join(cfg.dataDir, 'todo.db'));
const FILES_DIR = path.join(cfg.dataDir, 'files');
fs.mkdirSync(FILES_DIR, { recursive: true });
const vapid = loadVapid(path.join(cfg.dataDir, 'vapid.json'));
const MAX_UPLOAD = 25 * 1024 * 1024;
const FILE_ID_RE = /^[A-Za-z0-9_-]{16,64}$/;
const ms = new Microsoft({
  store, clientId: /^[0-9a-f-]{36}$/i.test(cfg.msClientId) ? cfg.msClientId : '', timezone: cfg.timezone,
  notify: (u, m) => pushToUser(u, m), authBase: cfg.msAuthBase, graphBase: cfg.msGraphBase,
});

// Lokale datum/tijd in de tijdzone van Home Assistant.
function localNow(d = new Date()) {
  const parts = Object.fromEntries(new Intl.DateTimeFormat('en-CA', {
    timeZone: cfg.timezone, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
  }).formatToParts(d).map(p => [p.type, p.value]));
  return { ymd: `${parts.year}-${parts.month}-${parts.day}`, hm: `${parts.hour}:${parts.minute}` };
}

const SALT = crypto.randomBytes(16);
const PW_HASH = cfg.password ? crypto.scryptSync(String(cfg.password), SALT, 32) : null;
const INGRESS_IP = '172.30.32.2'; // Home Assistant-zijbalk (ingress)

// ---- hulpfuncties ----
const sha256 = s => crypto.createHash('sha256').update(s).digest('hex');

function parseCookies(req) {
  const out = {};
  for (const part of (req.headers.cookie || '').split(';')) {
    const i = part.indexOf('=');
    if (i > 0) out[part.slice(0, i).trim()] = decodeURIComponent(part.slice(i + 1).trim());
  }
  return out;
}

function remoteIp(req) {
  return (req.socket.remoteAddress || '').replace(/^::ffff:/, '');
}

function isIngress(req) {
  return remoteIp(req) === INGRESS_IP && !!req.headers['x-ingress-path'];
}

function authUser(req) {
  if (isIngress(req)) return OWNER_ID;
  const token = parseCookies(req).todo_session;
  if (!token) return null;
  const s = store.getSession(sha256(token));
  return s ? s.user_id : null;
}

function send(res, status, body, headers = {}) {
  const isJson = typeof body !== 'string' && !Buffer.isBuffer(body);
  const data = isJson ? JSON.stringify(body) : body;
  res.writeHead(status, {
    'Content-Type': isJson ? 'application/json; charset=utf-8' : 'text/plain; charset=utf-8',
    'Cache-Control': 'no-store',
    ...headers,
  });
  res.end(data);
}

function readJson(req, limit = 5 * 1024 * 1024) {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    req.on('data', c => {
      size += c.length;
      if (size > limit) { reject(Object.assign(new Error('te groot'), { status: 413 })); req.destroy(); return; }
      chunks.push(c);
    });
    req.on('end', () => {
      try { resolve(chunks.length ? JSON.parse(Buffer.concat(chunks).toString('utf8')) : {}); }
      catch { reject(Object.assign(new Error('ongeldige JSON'), { status: 400 })); }
    });
    req.on('error', reject);
  });
}

// Eenvoudige rem op wachtwoord raden.
const failures = new Map();
function tooManyFailures(ip) {
  const f = failures.get(ip);
  return f && f.count >= 5 && Date.now() - f.last < 60_000;
}
function noteFailure(ip) {
  const f = failures.get(ip) || { count: 0, last: 0 };
  if (Date.now() - f.last > 60_000) f.count = 0;
  f.count++; f.last = Date.now();
  failures.set(ip, f);
}

// ---- API ----
async function handleApi(req, res, url) {
  const p = url.pathname;

  if (p === '/api/health') return send(res, 200, { ok: true, version: VERSION });

  if (p === '/api/login' && req.method === 'POST') {
    const ip = remoteIp(req);
    if (tooManyFailures(ip)) return send(res, 429, { error: 'Te veel pogingen. Wacht een minuut.' });
    const body = await readJson(req, 10_000);
    const name = String(body.name || '').trim();
    const owner = store.getUser(OWNER_ID);
    // Zonder naam, of met de naam van de beheerder: het wachtwoord uit de add-on-instellingen.
    let userId = null;
    if (!name || name.toLowerCase() === String(owner?.name || '').toLowerCase()) {
      if (!PW_HASH) return send(res, 503, { error: 'Er is nog geen wachtwoord ingesteld. Stel het in bij de add-on-configuratie in Home Assistant.' });
      const given = crypto.scryptSync(String(body.password || ''), SALT, 32);
      if (crypto.timingSafeEqual(given, PW_HASH)) userId = OWNER_ID;
    } else {
      const u = store.getUserByName(name);
      if (u && u.pw_hash && checkPassword(String(body.password || ''), u)) userId = u.id;
      else crypto.scryptSync('x', SALT, 32); // zelfde tijd als een echte poging
    }
    if (!userId) {
      noteFailure(ip);
      return send(res, 401, { error: name ? 'Naam of wachtwoord klopt niet.' : 'Onjuist wachtwoord.' });
    }
    failures.delete(ip);
    const token = crypto.randomBytes(32).toString('base64url');
    store.createSession(sha256(token), userId, req.headers['user-agent']);
    const secure = req.headers['x-forwarded-proto'] === 'https' ? '; Secure' : '';
    return send(res, 200, { ok: true }, {
      'Set-Cookie': `todo_session=${token}; HttpOnly; SameSite=Lax; Path=/; Max-Age=${400 * 86400}${secure}`,
    });
  }

  const user = authUser(req);
  if (!user) return send(res, 401, { error: 'Niet ingelogd.' });

  if (p === '/api/me') {
    const u = store.getUser(user);
    return send(res, 200, { user, name: u?.name || '', admin: user === OWNER_ID, version: VERSION, ingress: isIngress(req) });
  }

  // ---- gebruikers ----
  // Iedereen: de andere gebruikers (voor delen).
  if (p === '/api/people' && req.method === 'GET') {
    return send(res, 200, { me: user, people: store.listUsers().map(u => ({ id: u.id, name: u.name })) });
  }
  // Eigen wachtwoord wijzigen (niet voor de beheerder: dat staat in de add-on-instellingen).
  if (p === '/api/me/password' && req.method === 'POST') {
    if (user === OWNER_ID) return send(res, 400, { error: 'Het wachtwoord van de beheerder wijzig je in de add-on-instellingen in Home Assistant.' });
    const body = await readJson(req, 10_000);
    const u = store.getUser(user);
    if (!checkPassword(String(body.old || ''), u)) return send(res, 400, { error: 'Huidig wachtwoord klopt niet.' });
    const err = passwordProblem(body.new);
    if (err) return send(res, 400, { error: err });
    store.updateUser(user, hashPassword(String(body.new)));
    store.deleteSessionsOf(user, sha256(parseCookies(req).todo_session || ''));
    return send(res, 200, { ok: true });
  }
  if (p.startsWith('/api/users')) {
    if (user !== OWNER_ID) return send(res, 403, { error: 'Alleen de beheerder kan gebruikers beheren.' });
    if (p === '/api/users' && req.method === 'GET') return send(res, 200, { users: store.listUsers() });
    if (p === '/api/users' && req.method === 'POST') {
      const body = await readJson(req, 10_000);
      const name = cleanName(body.name);
      if (!name) return send(res, 400, { error: 'Vul een naam in.' });
      if (store.getUserByName(name)) return send(res, 400, { error: 'Die naam bestaat al.' });
      const err = passwordProblem(body.password);
      if (err) return send(res, 400, { error: err });
      const id = 'u_' + crypto.randomBytes(6).toString('hex');
      store.createUser({ id, name, ...hashPassword(String(body.password)) });
      return send(res, 200, { id, name });
    }
    const um = p.match(/^\/api\/users\/(u_[A-Za-z0-9_]+)$/);
    if (um && req.method === 'PUT') {
      const u = store.getUser(um[1]);
      if (!u) return send(res, 404, { error: 'Onbekende gebruiker' });
      const body = await readJson(req, 10_000);
      if (body.name != null) {
        const name = cleanName(body.name);
        if (!name) return send(res, 400, { error: 'Vul een naam in.' });
        const other = store.getUserByName(name);
        if (other && other.id !== u.id) return send(res, 400, { error: 'Die naam bestaat al.' });
        store.updateUser(u.id, { name });
      }
      if (body.password) {
        if (u.id === OWNER_ID) return send(res, 400, { error: 'Het wachtwoord van de beheerder staat in de add-on-instellingen.' });
        const err = passwordProblem(body.password);
        if (err) return send(res, 400, { error: err });
        store.updateUser(u.id, hashPassword(String(body.password)));
        store.deleteSessionsOf(u.id);
      }
      return send(res, 200, { ok: true });
    }
    if (um && req.method === 'DELETE') {
      if (um[1] === OWNER_ID) return send(res, 400, { error: 'De beheerder kan niet worden verwijderd.' });
      if (!store.getUser(um[1])) return send(res, 404, { error: 'Onbekende gebruiker' });
      ms.disconnect(um[1]);
      store.deleteUser(um[1]);
      return send(res, 200, { ok: true });
    }
    return send(res, 404, { error: 'Onbekend' });
  }

  // ---- delen ----
  const sm = p.match(/^\/api\/projects\/([A-Za-z0-9_-]{6,64})\/members$/);
  if (sm) {
    const pr = store.getProject(sm[1]);
    if (!pr || pr.deleted || !store.canUseProject(user, pr)) return send(res, 404, { error: 'Project niet gevonden (is het al gesynchroniseerd?)' });
    if (req.method === 'GET') return send(res, 200, { owner: pr.owner_id, members: store.projectMembers(pr.id) });
    if (req.method === 'POST') {
      const body = await readJson(req, 10_000);
      const target = String(body.user || '');
      if (pr.owner_id !== user && target !== user) return send(res, 403, { error: 'Alleen de eigenaar kan delen.' });
      if (!store.getUser(target) || target === pr.owner_id) return send(res, 400, { error: 'Onbekende gebruiker' });
      store.setShare(pr.id, target, !!body.on);
      return send(res, 200, { owner: pr.owner_id, members: store.projectMembers(pr.id) });
    }
  }

  if (p === '/api/logout' && req.method === 'POST') {
    const token = parseCookies(req).todo_session;
    if (token) store.deleteSession(sha256(token));
    return send(res, 200, { ok: true }, { 'Set-Cookie': 'todo_session=; HttpOnly; SameSite=Lax; Path=/; Max-Age=0' });
  }

  if (p === '/api/sync' && req.method === 'POST') {
    const body = await readJson(req);
    const since = Number.isFinite(body.since) ? body.since : 0;
    const result = store.sync(user, since, body.changes || {});
    return send(res, 200, { ...result, server_time: Date.now() });
  }

  // ---- instellingen ----
  if (p === '/api/settings' && req.method === 'GET') {
    return send(res, 200, { ...defaultSettings(), ...store.getSettings(user), timezone: cfg.timezone });
  }
  if (p === '/api/settings' && req.method === 'PUT') {
    const body = await readJson(req, 10_000);
    if ('morning_time' in body) {
      const t = String(body.morning_time || '');
      store.setSetting(user, 'morning_time', /^\d{2}:\d{2}$/.test(t) ? t : '');
    }
    if ('event_notify' in body) store.setSetting(user, 'event_notify', body.event_notify ? '1' : '0');
    return send(res, 200, { ...defaultSettings(), ...store.getSettings(user), timezone: cfg.timezone });
  }

  // ---- meldingen ----
  if (p === '/api/push/key') return send(res, 200, { publicKey: vapid.publicKey });
  if (p === '/api/push/subscribe' && req.method === 'POST') {
    const body = await readJson(req, 10_000);
    const sub = body.subscription;
    if (!sub || typeof sub.endpoint !== 'string' || !/^https:\/\//.test(sub.endpoint) || !sub.keys?.p256dh || !sub.keys?.auth) {
      return send(res, 400, { error: 'Ongeldig abonnement' });
    }
    store.savePushSub(user, sub, req.headers['user-agent']);
    return send(res, 200, { ok: true });
  }
  if (p === '/api/push/unsubscribe' && req.method === 'POST') {
    const body = await readJson(req, 10_000);
    if (body.endpoint) store.deletePushSub(String(body.endpoint));
    return send(res, 200, { ok: true });
  }
  if (p === '/api/push/test' && req.method === 'POST') {
    const n = await pushToUser(user, { title: 'Todo', body: 'Meldingen werken op dit apparaat.', url: './#/vandaag', tag: 'test' });
    return send(res, 200, { sent: n });
  }

  // ---- bijlagen ----
  if (p === '/api/files' && req.method === 'POST') return handleUpload(req, res, user);
  const fm = p.match(/^\/api\/files\/([A-Za-z0-9_-]+)$/);
  if (fm && req.method === 'GET') {
    const f = store.getFile(fm[1]);
    if (!store.canReadFile(user, f)) return send(res, 404, { error: 'Niet gevonden' });
    const file = path.join(FILES_DIR, f.id);
    if (!fs.existsSync(file)) return send(res, 404, { error: 'Bestand ontbreekt' });
    const safeType = /^(image\/(png|jpeg|gif|webp)|application\/pdf|text\/plain)$/.test(f.type || '') ? f.type : 'application/octet-stream';
    const disp = url.searchParams.has('download') || safeType === 'application/octet-stream' ? 'attachment' : 'inline';
    res.writeHead(200, {
      'Content-Type': safeType,
      'Content-Length': f.size,
      'Content-Disposition': `${disp}; filename*=UTF-8''${encodeURIComponent(f.name)}`,
      'Cache-Control': 'private, max-age=86400',
      'Content-Security-Policy': "default-src 'none'; img-src 'self'; style-src 'unsafe-inline'; sandbox",
    });
    return fs.createReadStream(file).pipe(res);
  }

  // ---- Microsoft ----
  if (p === '/api/ms/status') return send(res, 200, ms.status(user));
  if (p === '/api/ms/connect' && req.method === 'POST') return send(res, 200, await ms.startLogin(user));
  if (p === '/api/ms/cancel' && req.method === 'POST') { ms.cancelLogin(user); return send(res, 200, { ok: true }); }
  if (p === '/api/ms/disconnect' && req.method === 'POST') { ms.disconnect(user); return send(res, 200, { ok: true }); }
  if (p === '/api/ms/sync' && req.method === 'POST') return send(res, 200, { events: await ms.syncCalendar(user) });
  if (p === '/api/events' && req.method === 'GET') {
    const from = url.searchParams.get('from') || localNow().ymd;
    const to = url.searchParams.get('to') || from;
    if (!/^\d{4}-\d{2}-\d{2}$/.test(from) || !/^\d{4}-\d{2}-\d{2}$/.test(to)) return send(res, 400, { error: 'Ongeldige datum' });
    const a = store.msAccount(user);
    return send(res, 200, { connected: !!a, synced_at: a?.cal_synced_at || null, events: a ? store.msEvents(user, from, to) : [] });
  }
  if (p === '/api/ms/todo/preview' && req.method === 'GET') return send(res, 200, { lists: await ms.todoPreview(user) });
  if (p === '/api/ms/todo/import' && req.method === 'POST') {
    const body = await readJson(req, 100_000);
    const result = await ms.todoImport(user, { lists: Array.isArray(body.lists) ? body.lists : [], include_completed: !!body.include_completed }, {
      sync: changes => store.sync(user, store.rev, changes),
      saveFile: (buf, name, type) => {
        if (buf.length > MAX_UPLOAD) throw new Error('bijlage te groot');
        const id = crypto.randomBytes(18).toString('base64url');
        fs.writeFileSync(path.join(FILES_DIR, id), buf);
        const f = { id, owner_id: user, name: String(name).replace(/[\\/\0\r\n]/g, '_').slice(0, 200), type: String(type).slice(0, 100), size: buf.length };
        store.addFile(f);
        return { id, name: f.name, size: f.size, type: f.type };
      },
      newId: () => crypto.randomUUID(),
    });
    return send(res, 200, result);
  }

  if (p === '/api/export' && req.method === 'GET') {
    const stamp = new Date().toISOString().slice(0, 10);
    return send(res, 200, store.exportAll(user), {
      'Content-Disposition': `attachment; filename="todo-export-${stamp}.json"`,
    });
  }

  return send(res, 404, { error: 'Onbekend' });
}

// ---- wachtwoorden van extra gebruikers ----
function hashPassword(pw) {
  const salt = crypto.randomBytes(16).toString('hex');
  return { pw_salt: salt, pw_hash: crypto.scryptSync(pw, salt, 32).toString('hex') };
}
function checkPassword(pw, u) {
  if (!u?.pw_hash || !u.pw_salt) return false;
  const a = crypto.scryptSync(pw, u.pw_salt, 32);
  const b = Buffer.from(u.pw_hash, 'hex');
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}
function passwordProblem(pw) {
  if (typeof pw !== 'string' || pw.length < 8) return 'Kies een wachtwoord van minstens 8 tekens.';
  if (pw.length > 200) return 'Wachtwoord is te lang.';
  return null;
}
const cleanName = n => String(n || '').replace(/[\u0000-\u001f]/g, '').trim().slice(0, 40);

function defaultSettings() {
  return { morning_time: '07:30', event_notify: '1' };
}

async function handleUpload(req, res, user) {
  const len = Number(req.headers['content-length'] || 0);
  if (len > MAX_UPLOAD) return send(res, 413, { error: 'Bestand is groter dan 25 MB.' });
  let name = 'bestand';
  try { name = decodeURIComponent(String(req.headers['x-filename'] || 'bestand')); } catch { /* standaardnaam */ }
  name = name.replace(/[\\/\0\r\n]/g, '_').slice(0, 200) || 'bestand';
  const type = String(req.headers['content-type'] || 'application/octet-stream').split(';')[0].slice(0, 100);
  const id = crypto.randomBytes(18).toString('base64url');
  const tmp = path.join(FILES_DIR, `${id}.tmp`);
  let size = 0;
  await new Promise((resolve, reject) => {
    const out = fs.createWriteStream(tmp);
    req.on('data', chunk => {
      size += chunk.length;
      if (size > MAX_UPLOAD) { req.destroy(); out.destroy(); reject(Object.assign(new Error('Bestand is groter dan 25 MB.'), { status: 413 })); }
    });
    req.pipe(out);
    out.on('finish', resolve);
    out.on('error', reject);
    req.on('error', reject);
  }).catch(e => { fs.rmSync(tmp, { force: true }); throw e; });
  fs.renameSync(tmp, path.join(FILES_DIR, id));
  store.addFile({ id, owner_id: user, name, type, size });
  return send(res, 200, { id, name, size, type });
}

async function pushToUser(userId, message) {
  let sent = 0;
  for (const sub of store.pushSubs(userId)) {
    const r = await sendPush(sub, message, vapid);
    if (r === 'gone') store.deletePushSub(sub.endpoint);
    if (r === 'ok') sent++;
  }
  return sent;
}

// ---- statische bestanden ----
const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.webmanifest': 'application/manifest+json',
  '.png': 'image/png',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
};

function serveStatic(req, res, url) {
  let rel = decodeURIComponent(url.pathname);
  if (rel === '/' || !path.extname(rel)) rel = '/index.html';
  const file = path.normalize(path.join(PUBLIC_DIR, rel));
  if (!file.startsWith(PUBLIC_DIR + path.sep)) return send(res, 403, 'Verboden');
  fs.stat(file, (err, st) => {
    if (err || !st.isFile()) return send(res, 404, 'Niet gevonden');
    const etag = `"${st.size.toString(16)}-${st.mtimeMs.toString(16)}"`;
    const headers = {
      'Content-Type': MIME[path.extname(file)] || 'application/octet-stream',
      'Cache-Control': 'no-cache',
      ETag: etag,
    };
    if (path.basename(file) === 'sw.js') headers['Service-Worker-Allowed'] = './';
    if (req.headers['if-none-match'] === etag) { res.writeHead(304, headers); return res.end(); }
    res.writeHead(200, headers);
    if (req.method === 'HEAD') return res.end();
    fs.createReadStream(file).pipe(res);
  });
}

const SECURITY_HEADERS = {
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'no-referrer',
  'Content-Security-Policy': "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; connect-src 'self'; manifest-src 'self'; worker-src 'self'; base-uri 'self'; form-action 'self'",
};

const server = http.createServer(async (req, res) => {
  for (const [k, v] of Object.entries(SECURITY_HEADERS)) res.setHeader(k, v);
  const url = new URL(req.url, 'http://localhost');
  try {
    if (url.pathname.startsWith('/api/')) return await handleApi(req, res, url);
    if (req.method !== 'GET' && req.method !== 'HEAD') return send(res, 405, 'Niet toegestaan');
    return serveStatic(req, res, url);
  } catch (e) {
    console.error(e);
    if (!res.headersSent) send(res, e.status || 500, { error: e.status ? e.message : 'Serverfout' });
  }
});

// ---- periodieke taken ----
function housekeeping() {
  try {
    const n = store.archiveOld(cfg.archiveAfterDays);
    if (n) console.log(`${n} afgevinkte item(s) gearchiveerd`);
    store.purgeDeleted();
    for (const id of store.orphanFiles(Date.now() - 86400_000)) {
      fs.rmSync(path.join(FILES_DIR, id), { force: true });
      store.deleteFile(id);
    }
  } catch (e) { console.error('Onderhoud mislukt:', e); }
}
housekeeping();
const timer = setInterval(housekeeping, 3600_000);

// Nachtelijke export als leesbaar JSON-bestand (extra vangnet naast de HA-backup).
function nightlyExport() {
  if (!cfg.exportDir) return;
  try {
    fs.mkdirSync(cfg.exportDir, { recursive: true });
    const { ymd } = localNow();
    for (const uid of store.allUserIds()) {
      const file = path.join(cfg.exportDir, `todo-${uid === OWNER_ID ? 'export' : uid.replace(/[^A-Za-z0-9_]/g, '')}-${ymd}.json`);
      fs.writeFileSync(file, JSON.stringify(store.exportAll(uid), null, 1));
    }
    const files = fs.readdirSync(cfg.exportDir).filter(f => /^todo-.*\d{4}-\d{2}-\d{2}\.json$/.test(f)).sort();
    const byUser = new Map();
    for (const f of files) {
      const k = f.replace(/-\d{4}-\d{2}-\d{2}\.json$/, '');
      if (!byUser.has(k)) byUser.set(k, []);
      byUser.get(k).push(f);
    }
    for (const list of byUser.values()) for (const f of list.slice(0, -30)) fs.rmSync(path.join(cfg.exportDir, f), { force: true });
    console.log(`Export gemaakt in ${cfg.exportDir}`);
  } catch (e) { console.error('Export mislukt:', e.message); }
}

// Elke 30 seconden: herinneringen en ochtendoverzicht.
let lastExportDay = null;
let lastCalSync = 0;
async function scheduler() {
  const now = Date.now();
  try {
    for (const r of store.dueReminders(now)) {
      store.markReminderSent(r.id, now);
      if (now - r.reminder_at > 6 * 3600_000) continue; // te oud (bv. na import of lange storing)
      const when = r.due_time ? `om ${r.due_time.replace(/^0/, '')}` : '';
      for (const u of store.itemAudience(r)) {
        await pushToUser(u, { title: r.title, body: `Herinnering ${when}`.trim(), url: `./#/taak/${r.id}`, tag: `rem-${r.id}` });
      }
    }
    await ms.eventReminders(now, uid => (store.getSettings(uid).event_notify ?? '1') !== '0');
    if (ms.enabled && now - lastCalSync > 15 * 60_000) {
      lastCalSync = now;
      for (const a of store.msAccounts()) {
        if (a.error && /opnieuw/.test(a.error)) continue; // eerst opnieuw koppelen
        ms.syncCalendar(a.user_id).catch(e => console.error('Agenda ophalen mislukt:', e.message));
      }
    }
    const { ymd, hm } = localNow();
    for (const uid of store.allUserIds()) {
      const s = { ...defaultSettings(), ...store.getSettings(uid) };
      if (!s.morning_time || hm < s.morning_time || s.morning_last === ymd) continue;
      store.setSetting(uid, 'morning_last', ymd);
      if (hm > addMinutes(s.morning_time, 60)) continue; // server stond uit: niet alsnog midden op de dag
      const d = store.daySummary(uid, ymd);
      if (!d.total) continue;
      const parts = [`${d.total} ${d.total === 1 ? 'taak' : 'taken'} vandaag`];
      if (d.overdue) parts.push(`${d.overdue} achterstallig`);
      const top = d.high.slice(0, 3).join(', ');
      await pushToUser(uid, { title: 'Goedemorgen', body: parts.join(' · ') + (top ? `\nBelangrijk: ${top}` : ''), url: './#/vandaag', tag: 'morning' });
    }
    if (hm >= '03:00' && lastExportDay !== ymd) { lastExportDay = ymd; nightlyExport(); }
  } catch (e) { console.error('Planner-fout:', e); }
}
function addMinutes(hm, n) {
  const [h, m] = hm.split(':').map(Number);
  const t = Math.min(23 * 60 + 59, h * 60 + m + n);
  return `${String(Math.floor(t / 60)).padStart(2, '0')}:${String(t % 60).padStart(2, '0')}`;
}
const schedTimer = setInterval(scheduler, 30_000);
setTimeout(scheduler, 5_000);

server.listen(cfg.port, () => {
  console.log(`Todo ${VERSION} luistert op poort ${cfg.port} (data: ${cfg.dataDir}, tijdzone: ${cfg.timezone})`);
  if (!PW_HASH) console.warn('LET OP: geen wachtwoord ingesteld. Inloggen via de telefoon kan pas na het instellen ervan.');
});

function shutdown() {
  clearInterval(timer);
  clearInterval(schedTimer);
  server.close();
  try { store.close(); } catch { /* al dicht */ }
  process.exit(0);
}
process.on('SIGTERM', shutdown);
process.on('SIGINT', shutdown);
