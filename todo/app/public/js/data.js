// Lokale opslag (IndexedDB) + synchronisatie met de server.
// Alles staat op het apparaat; wijzigingen gaan via een "outbox" naar de server.

const DB_NAME = 'todo';
const DB_VERSION = 1;
let dbp = null;

function openDb() {
  if (dbp) return dbp;
  dbp = new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      for (const s of ['items', 'projects']) if (!db.objectStoreNames.contains(s)) db.createObjectStore(s, { keyPath: 'id' });
      if (!db.objectStoreNames.contains('outbox')) db.createObjectStore('outbox', { keyPath: 'key' });
      if (!db.objectStoreNames.contains('meta')) db.createObjectStore('meta', { keyPath: 'k' });
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
  return dbp;
}

async function tx(stores, mode, fn) {
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const t = db.transaction(stores, mode);
    let result;
    t.oncomplete = () => resolve(result);
    t.onerror = () => reject(t.error);
    t.onabort = () => reject(t.error);
    result = fn(...stores.map(s => t.objectStore(s)));
  });
}

const reqP = r => new Promise((res, rej) => { r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });

async function getAll(store) {
  const db = await openDb();
  return reqP(db.transaction(store).objectStore(store).getAll());
}

async function getMeta(k, dflt = null) {
  const db = await openDb();
  const r = await reqP(db.transaction('meta').objectStore('meta').get(k));
  return r ? r.v : dflt;
}
async function setMeta(k, v) {
  return tx(['meta'], 'readwrite', m => { m.put({ k, v }); });
}

export function uid() {
  if (crypto.randomUUID) return crypto.randomUUID();
  const b = crypto.getRandomValues(new Uint8Array(16));
  return Array.from(b, x => x.toString(16).padStart(2, '0')).join('');
}

// ---- toestand in het geheugen ----
export const data = {
  items: new Map(),
  projects: new Map(),
  pending: 0,
  status: 'idle', // idle | syncing | offline | error | auth
  lastSync: null,
  error: null,
  me: null,      // eigen gebruikers-id (van de server)
  people: [],    // alle gebruikers: [{id, name}]
};

const listeners = new Set();
export const onChange = fn => listeners.add(fn);
const emit = what => listeners.forEach(fn => fn(what));

export async function loadLocal() {
  const [items, projects, outbox, lastSync, me, people] = await Promise.all([getAll('items'), getAll('projects'), getAll('outbox'),
    getMeta('lastSync'), getMeta('me'), getMeta('people', [])]);
  data.me = me;
  data.people = people;
  data.items = new Map(items.map(i => [i.id, i]));
  data.projects = new Map(projects.map(p => [p.id, p]));
  data.pending = outbox.length;
  data.lastSync = lastSync;
}

// ---- wijzigen ----
export async function saveItem(item) {
  item.updated_at = Math.max(Date.now(), (item.updated_at || 0) + 1);
  data.items.set(item.id, item);
  await tx(['items', 'outbox'], 'readwrite', (is, ob) => {
    is.put(item);
    ob.put({ key: 'item:' + item.id, kind: 'item', row: item });
  });
  data.pending = await countOutbox();
  emit('local');
  scheduleSync(800);
  return item;
}

export async function saveProject(p) {
  p.updated_at = Math.max(Date.now(), (p.updated_at || 0) + 1);
  data.projects.set(p.id, p);
  await tx(['projects', 'outbox'], 'readwrite', (ps, ob) => {
    ps.put(p);
    ob.put({ key: 'project:' + p.id, kind: 'project', row: p });
  });
  data.pending = await countOutbox();
  emit('local');
  scheduleSync(800);
  return p;
}

// Veel items en projecten tegelijk opslaan (import): één transactie, één sync.
export async function saveMany(items, projects = []) {
  let t = Date.now();
  for (const p of projects) { p.updated_at = t++; data.projects.set(p.id, p); }
  for (const i of items) { i.updated_at = t++; data.items.set(i.id, i); }
  await tx(['items', 'projects', 'outbox'], 'readwrite', (is, ps, ob) => {
    for (const p of projects) { ps.put(p); ob.put({ key: 'project:' + p.id, kind: 'project', row: p }); }
    for (const i of items) { is.put(i); ob.put({ key: 'item:' + i.id, kind: 'item', row: i }); }
  });
  data.pending = await countOutbox();
  emit('local');
  scheduleSync(300);
}

export function newItem(fields) {
  const now = Date.now();
  return {
    id: uid(), project_id: null, title: '', notes: '', due_date: null, due_time: null,
    priority: 2, repeat: null, sort: now, done_at: null, archived_at: null,
    steps: [], labels: [], reminder_at: null, my_day: null, attachments: [],
    created_at: now, updated_at: now, deleted: false, ...fields,
  };
}

export function newProject(name) {
  const now = Date.now();
  const maxSort = Math.max(0, ...[...data.projects.values()].map(p => p.sort || 0));
  return { id: uid(), name, color: null, emoji: null, group_name: null, sort_mode: null, sort: maxSort + 1, archived: false, created_at: now, updated_at: now, deleted: false };
}

async function countOutbox() {
  const db = await openDb();
  return reqP(db.transaction('outbox').objectStore('outbox').count());
}

// ---- synchronisatie ----
let syncTimer = null;
let syncing = null;
let again = false;

export function scheduleSync(delay = 0) {
  clearTimeout(syncTimer);
  syncTimer = setTimeout(() => { sync(); }, delay);
}

export async function sync() {
  if (syncing) { again = true; return syncing; }
  syncing = doSync().finally(() => {
    syncing = null;
    if (again) { again = false; scheduleSync(300); }
  });
  return syncing;
}

async function doSync() {
  const outbox = await getAll('outbox');
  const since = await getMeta('since', 0);
  const changes = { items: [], projects: [] };
  for (const o of outbox) (o.kind === 'item' ? changes.items : changes.projects).push(o.row);

  data.status = 'syncing';
  emit('status');
  let res;
  try {
    res = await fetch('api/sync', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      credentials: 'same-origin',
      body: JSON.stringify({ since, changes }),
    });
  } catch {
    data.status = 'offline';
    emit('status');
    return false;
  }
  if (res.status === 401) { data.status = 'auth'; emit('status'); return false; }
  if (!res.ok) {
    data.status = 'error';
    data.error = `Server gaf fout ${res.status}`;
    emit('status');
    return false;
  }
  const body = await res.json();

  // Op dit apparaat is iemand anders ingelogd dan de vorige keer: lokale kopie weggooien en opnieuw ophalen.
  const prevMe = await getMeta('me');
  if (body.me && prevMe && body.me !== prevMe) {
    await wipeLocal();
    await setMeta('me', body.me);
    data.me = body.me;
    again = true;
    return false;
  }

  // Verstuurde outbox-regels opruimen (alleen als ze sindsdien niet opnieuw gewijzigd zijn).
  await tx(['outbox'], 'readwrite', ob => {
    for (const o of outbox) {
      const r = ob.get(o.key);
      r.onsuccess = () => { if (r.result && r.result.row.updated_at === o.row.updated_at) ob.delete(o.key); };
    }
  });
  const stillPending = new Map((await getAll('outbox')).map(o => [o.key, o.row.updated_at]));

  if (body.reset) {
    // Server is teruggezet: lokale kopie vervangen (behalve wat nog verstuurd moet worden).
    data.items = new Map([...data.items].filter(([id]) => stillPending.has('item:' + id)));
    data.projects = new Map([...data.projects].filter(([id]) => stillPending.has('project:' + id)));
    await tx(['items', 'projects'], 'readwrite', (is, ps) => { is.clear(); ps.clear(); });
    await tx(['items', 'projects'], 'readwrite', (is, ps) => {
      for (const i of data.items.values()) is.put(i);
      for (const p of data.projects.values()) ps.put(p);
    });
  }

  const applyRows = (rows, map, kind) => rows.filter(r => {
    const pend = stillPending.get(kind + ':' + r.id);
    const local = map.get(r.id);
    if (pend && local && local.updated_at > r.updated_at) return false;
    map.set(r.id, r);
    return true;
  });
  const items = applyRows(body.items || [], data.items, 'item');
  const projects = applyRows(body.projects || [], data.projects, 'project');

  // Niet meer gedeeld (of gebruiker verwijderd): wat je niet meer mag zien, lokaal opruimen.
  const dropItems = [], dropProjects = [];
  if (Array.isArray(body.access)) {
    const access = new Set(body.access);
    for (const p of data.projects.values()) {
      if (!access.has(p.id) && !p.deleted && !stillPending.has('project:' + p.id) && p.owner_id) dropProjects.push(p.id);
    }
    for (const i of data.items.values()) {
      if (stillPending.has('item:' + i.id) || !i.owner_id) continue;
      const ok = i.project_id ? access.has(i.project_id) || (i.owner_id === body.me && !data.projects.has(i.project_id)) : i.owner_id === body.me;
      if (!ok) dropItems.push(i.id);
    }
    for (const id of dropProjects) data.projects.delete(id);
    for (const id of dropItems) data.items.delete(id);
  }
  if (body.me) data.me = body.me;
  if (body.people) data.people = body.people;

  await tx(['items', 'projects', 'meta'], 'readwrite', (is, ps, meta) => {
    for (const i of items) is.put(i);
    for (const p of projects) ps.put(p);
    for (const id of dropItems) is.delete(id);
    for (const id of dropProjects) ps.delete(id);
    meta.put({ k: 'since', v: body.rev });
    meta.put({ k: 'lastSync', v: Date.now() });
    if (body.me) meta.put({ k: 'me', v: body.me });
    if (body.people) meta.put({ k: 'people', v: body.people });
  });

  data.pending = await countOutbox();
  data.lastSync = Date.now();
  data.status = 'idle';
  data.error = null;
  emit(items.length || projects.length || dropItems.length || dropProjects.length ? 'remote' : 'status');
  return true;
}

async function wipeLocal() {
  await tx(['items', 'projects', 'outbox', 'meta'], 'readwrite', (a, b, c, d) => { a.clear(); b.clear(); c.clear(); d.clear(); });
  data.items.clear();
  data.projects.clear();
  data.pending = 0;
  data.me = null;
  data.people = [];
  emit('remote');
}

// Naam van een gebruiker (voor "gedeeld door").
export const personName = id => (data.people.find(p => p.id === id) || {}).name || 'iemand';
// Project van een ander (met mij gedeeld)?
export const isForeign = p => !!(p && p.owner_id && data.me && p.owner_id !== data.me);

export async function login(name, password) {
  const res = await fetch('api/login', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    credentials: 'same-origin',
    body: JSON.stringify({ name, password }),
  });
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(body.error || 'Inloggen mislukt');
  return true;
}

export async function logout() {
  await fetch('api/logout', { method: 'POST', credentials: 'same-origin' }).catch(() => {});
  await wipeLocal();
}
