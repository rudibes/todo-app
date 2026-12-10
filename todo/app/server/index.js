// Todo-server: levert de web-app en de synchronisatie-API.
// Geen externe pakketten nodig: alleen Node.js (>= 22.13).
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { Store, OWNER_ID } from './db.js';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const PUBLIC_DIR = path.join(HERE, '..', 'public');
const VERSION = JSON.parse(fs.readFileSync(path.join(HERE, '..', 'package.json'), 'utf8')).version;

// ---- configuratie ----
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
  };
}

const cfg = loadConfig();
fs.mkdirSync(cfg.dataDir, { recursive: true });
const store = new Store(path.join(cfg.dataDir, 'todo.db'));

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
    if (!PW_HASH) return send(res, 503, { error: 'Er is nog geen wachtwoord ingesteld. Stel het in bij de add-on-configuratie in Home Assistant.' });
    const body = await readJson(req, 10_000);
    const given = crypto.scryptSync(String(body.password || ''), SALT, 32);
    if (!crypto.timingSafeEqual(given, PW_HASH)) {
      noteFailure(ip);
      return send(res, 401, { error: 'Onjuist wachtwoord.' });
    }
    failures.delete(ip);
    const token = crypto.randomBytes(32).toString('base64url');
    store.createSession(sha256(token), OWNER_ID, req.headers['user-agent']);
    const secure = req.headers['x-forwarded-proto'] === 'https' ? '; Secure' : '';
    return send(res, 200, { ok: true }, {
      'Set-Cookie': `todo_session=${token}; HttpOnly; SameSite=Lax; Path=/; Max-Age=${400 * 86400}${secure}`,
    });
  }

  const user = authUser(req);
  if (!user) return send(res, 401, { error: 'Niet ingelogd.' });

  if (p === '/api/me') return send(res, 200, { user, version: VERSION, ingress: isIngress(req) });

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

  if (p === '/api/export' && req.method === 'GET') {
    const stamp = new Date().toISOString().slice(0, 10);
    return send(res, 200, store.exportAll(user), {
      'Content-Disposition': `attachment; filename="todo-export-${stamp}.json"`,
    });
  }

  return send(res, 404, { error: 'Onbekend' });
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
  } catch (e) { console.error('Onderhoud mislukt:', e); }
}
housekeeping();
const timer = setInterval(housekeeping, 3600_000);

server.listen(cfg.port, () => {
  console.log(`Todo ${VERSION} luistert op poort ${cfg.port} (data: ${cfg.dataDir})`);
  if (!PW_HASH) console.warn('LET OP: geen wachtwoord ingesteld. Inloggen via de telefoon kan pas na het instellen ervan.');
});

function shutdown() {
  clearInterval(timer);
  server.close();
  try { store.close(); } catch { /* al dicht */ }
  process.exit(0);
}
process.on('SIGTERM', shutdown);
process.on('SIGINT', shutdown);
