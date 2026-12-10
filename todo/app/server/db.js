// Database-laag: SQLite (ingebouwd in Node, geen externe pakketten).
import { DatabaseSync } from 'node:sqlite';

const MIGRATIONS = [
  // 1: basis
  `
  CREATE TABLE users (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL UNIQUE,
    created_at INTEGER NOT NULL
  );
  CREATE TABLE sessions (
    token_hash TEXT PRIMARY KEY,
    user_id TEXT NOT NULL,
    created_at INTEGER NOT NULL,
    last_seen INTEGER NOT NULL,
    user_agent TEXT
  );
  CREATE TABLE projects (
    id TEXT PRIMARY KEY,
    owner_id TEXT NOT NULL,
    name TEXT NOT NULL,
    color TEXT,
    sort REAL NOT NULL DEFAULT 0,
    archived INTEGER NOT NULL DEFAULT 0,
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL,
    deleted INTEGER NOT NULL DEFAULT 0,
    rev INTEGER NOT NULL
  );
  -- Voor later: lijsten delen met een tweede gebruiker.
  CREATE TABLE project_members (
    project_id TEXT NOT NULL,
    user_id TEXT NOT NULL,
    role TEXT NOT NULL DEFAULT 'member',
    PRIMARY KEY (project_id, user_id)
  );
  CREATE TABLE items (
    id TEXT PRIMARY KEY,
    owner_id TEXT NOT NULL,
    project_id TEXT,
    title TEXT NOT NULL,
    notes TEXT NOT NULL DEFAULT '',
    due_date TEXT,
    due_time TEXT,
    priority INTEGER NOT NULL DEFAULT 2,
    repeat TEXT,
    sort REAL NOT NULL DEFAULT 0,
    done_at INTEGER,
    archived_at INTEGER,
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL,
    deleted INTEGER NOT NULL DEFAULT 0,
    rev INTEGER NOT NULL
  );
  CREATE INDEX items_rev ON items(rev);
  CREATE INDEX items_owner ON items(owner_id);
  CREATE INDEX projects_rev ON projects(rev);
  `,
];

export const OWNER_ID = 'u_owner';

export class Store {
  constructor(file) {
    this.db = new DatabaseSync(file);
    this.db.exec('PRAGMA journal_mode = WAL; PRAGMA busy_timeout = 5000; PRAGMA synchronous = NORMAL;');
    this.migrate();
    this.rev = this.db.prepare(
      'SELECT MAX(r) AS r FROM (SELECT MAX(rev) AS r FROM items UNION ALL SELECT MAX(rev) FROM projects)'
    ).get().r || 0;
    this.ensureOwner();
  }

  migrate() {
    const v = this.db.prepare('PRAGMA user_version').get().user_version;
    for (let i = v; i < MIGRATIONS.length; i++) {
      this.db.exec('BEGIN');
      try {
        this.db.exec(MIGRATIONS[i]);
        this.db.exec(`PRAGMA user_version = ${i + 1}`);
        this.db.exec('COMMIT');
      } catch (e) {
        this.db.exec('ROLLBACK');
        throw e;
      }
    }
  }

  ensureOwner() {
    this.db.prepare('INSERT OR IGNORE INTO users (id, name, created_at) VALUES (?, ?, ?)')
      .run(OWNER_ID, 'ik', Date.now());
  }

  nextRev() { return ++this.rev; }

  // ---- sessies ----
  createSession(tokenHash, userId, userAgent) {
    const now = Date.now();
    this.db.prepare('INSERT INTO sessions (token_hash, user_id, created_at, last_seen, user_agent) VALUES (?, ?, ?, ?, ?)')
      .run(tokenHash, userId, now, now, (userAgent || '').slice(0, 200));
  }
  getSession(tokenHash) {
    const s = this.db.prepare('SELECT * FROM sessions WHERE token_hash = ?').get(tokenHash);
    if (s && Date.now() - s.last_seen > 3600_000) {
      this.db.prepare('UPDATE sessions SET last_seen = ? WHERE token_hash = ?').run(Date.now(), tokenHash);
    }
    return s;
  }
  deleteSession(tokenHash) {
    this.db.prepare('DELETE FROM sessions WHERE token_hash = ?').run(tokenHash);
  }

  // ---- rechten ----
  canWriteProject(userId, projectRow) {
    if (!projectRow) return true;
    if (projectRow.owner_id === userId) return true;
    return !!this.db.prepare('SELECT 1 FROM project_members WHERE project_id = ? AND user_id = ?').get(projectRow.id, userId);
  }
  canWriteItem(userId, itemRow) {
    if (!itemRow) return true;
    if (itemRow.owner_id === userId) return true;
    if (!itemRow.project_id) return false;
    return !!this.db.prepare('SELECT 1 FROM project_members WHERE project_id = ? AND user_id = ?').get(itemRow.project_id, userId);
  }

  // ---- synchronisatie ----
  sync(userId, since, changes) {
    const forcedItems = new Set();
    const forcedProjects = new Set();
    let accepted = 0, rejected = 0;
    this.db.exec('BEGIN IMMEDIATE');
    try {
      for (const raw of changes.projects || []) {
        const p = validateProject(raw);
        if (!p) { rejected++; continue; }
        const ex = this.db.prepare('SELECT * FROM projects WHERE id = ?').get(p.id);
        if (ex && !this.canWriteProject(userId, ex)) { rejected++; continue; }
        if (ex && ex.updated_at > p.updated_at) { forcedProjects.add(p.id); continue; }
        this.db.prepare(`INSERT INTO projects (id, owner_id, name, color, sort, archived, created_at, updated_at, deleted, rev)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
          ON CONFLICT(id) DO UPDATE SET name=excluded.name, color=excluded.color, sort=excluded.sort,
            archived=excluded.archived, updated_at=excluded.updated_at, deleted=excluded.deleted, rev=excluded.rev`)
          .run(p.id, ex ? ex.owner_id : userId, p.name, p.color, p.sort, p.archived ? 1 : 0,
            ex ? ex.created_at : p.created_at, p.updated_at, p.deleted ? 1 : 0, this.nextRev());
        accepted++;
      }
      for (const raw of changes.items || []) {
        const it = validateItem(raw);
        if (!it) { rejected++; continue; }
        const ex = this.db.prepare('SELECT * FROM items WHERE id = ?').get(it.id);
        if (ex && !this.canWriteItem(userId, ex)) { rejected++; continue; }
        if (ex && ex.updated_at > it.updated_at) { forcedItems.add(it.id); continue; }
        this.db.prepare(`INSERT INTO items (id, owner_id, project_id, title, notes, due_date, due_time, priority, repeat, sort,
            done_at, archived_at, created_at, updated_at, deleted, rev)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
          ON CONFLICT(id) DO UPDATE SET project_id=excluded.project_id, title=excluded.title, notes=excluded.notes,
            due_date=excluded.due_date, due_time=excluded.due_time, priority=excluded.priority, repeat=excluded.repeat,
            sort=excluded.sort, done_at=excluded.done_at, archived_at=excluded.archived_at,
            updated_at=excluded.updated_at, deleted=excluded.deleted, rev=excluded.rev`)
          .run(it.id, ex ? ex.owner_id : userId, it.project_id, it.title, it.notes, it.due_date, it.due_time,
            it.priority, it.repeat, it.sort, it.done_at, it.archived_at,
            ex ? ex.created_at : it.created_at, it.updated_at, it.deleted ? 1 : 0, this.nextRev());
        accepted++;
      }
      this.db.exec('COMMIT');
    } catch (e) {
      this.db.exec('ROLLBACK');
      throw e;
    }

    // Klant loopt voor op de server (bv. na terugzetten van een backup): alles opnieuw sturen.
    const reset = since > this.rev;
    const from = reset ? 0 : since;
    const projects = this.db.prepare(`SELECT * FROM projects WHERE rev > ? AND (owner_id = ?
        OR id IN (SELECT project_id FROM project_members WHERE user_id = ?))`).all(from, userId, userId);
    const items = this.db.prepare(`SELECT * FROM items WHERE rev > ? AND (owner_id = ?
        OR project_id IN (SELECT project_id FROM project_members WHERE user_id = ?))`).all(from, userId, userId);
    const seenI = new Set(items.map(r => r.id));
    for (const id of forcedItems) if (!seenI.has(id)) items.push(this.db.prepare('SELECT * FROM items WHERE id = ?').get(id));
    const seenP = new Set(projects.map(r => r.id));
    for (const id of forcedProjects) if (!seenP.has(id)) projects.push(this.db.prepare('SELECT * FROM projects WHERE id = ?').get(id));

    return {
      rev: this.rev,
      reset,
      accepted,
      rejected,
      projects: projects.map(outProject),
      items: items.map(outItem),
    };
  }

  // Afgevinkte items na X dagen naar het archief.
  archiveOld(days, now = Date.now()) {
    const cutoff = now - days * 86400_000;
    const rows = this.db.prepare('SELECT id FROM items WHERE done_at IS NOT NULL AND archived_at IS NULL AND deleted = 0 AND done_at < ?').all(cutoff);
    if (!rows.length) return 0;
    this.db.exec('BEGIN IMMEDIATE');
    try {
      const st = this.db.prepare('UPDATE items SET archived_at = ?, updated_at = ?, rev = ? WHERE id = ?');
      for (const r of rows) st.run(now, now, this.nextRev(), r.id);
      this.db.exec('COMMIT');
    } catch (e) {
      this.db.exec('ROLLBACK');
      throw e;
    }
    return rows.length;
  }

  // Verwijderde items na 60 dagen echt opruimen.
  purgeDeleted(now = Date.now()) {
    const cutoff = now - 60 * 86400_000;
    this.db.prepare('DELETE FROM items WHERE deleted = 1 AND updated_at < ?').run(cutoff);
    this.db.prepare('DELETE FROM projects WHERE deleted = 1 AND updated_at < ?').run(cutoff);
  }

  exportAll(userId) {
    const projects = this.db.prepare('SELECT * FROM projects WHERE deleted = 0 AND owner_id = ? ORDER BY sort, name').all(userId).map(outProject);
    const items = this.db.prepare('SELECT * FROM items WHERE deleted = 0 AND owner_id = ? ORDER BY created_at').all(userId).map(outItem);
    return { format: 'todo-export', version: 1, exported_at: new Date().toISOString(), projects, items };
  }

  close() { this.db.close(); }
}

// ---- validatie ----
const ID_RE = /^[A-Za-z0-9_-]{6,64}$/;
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const TIME_RE = /^\d{2}:\d{2}$/;
const num = (v, d = 0) => (typeof v === 'number' && Number.isFinite(v) ? v : d);
const ts = v => (typeof v === 'number' && Number.isFinite(v) && v > 0 ? Math.round(v) : null);
const str = (v, max) => (typeof v === 'string' ? v.slice(0, max) : '');

export function validateItem(r) {
  if (!r || typeof r !== 'object' || !ID_RE.test(r.id || '')) return null;
  const updated_at = ts(r.updated_at);
  if (!updated_at) return null;
  const title = str(r.title, 1000).trim();
  if (!title && !r.deleted) return null;
  const priority = [1, 2, 3].includes(r.priority) ? r.priority : 2;
  return {
    id: r.id,
    project_id: typeof r.project_id === 'string' && ID_RE.test(r.project_id) ? r.project_id : null,
    title: title || '(verwijderd)',
    notes: str(r.notes, 20000),
    due_date: typeof r.due_date === 'string' && DATE_RE.test(r.due_date) ? r.due_date : null,
    due_time: typeof r.due_time === 'string' && TIME_RE.test(r.due_time) ? r.due_time : null,
    priority,
    repeat: typeof r.repeat === 'string' && r.repeat ? r.repeat.slice(0, 100) : null,
    sort: num(r.sort),
    done_at: ts(r.done_at),
    archived_at: ts(r.archived_at),
    created_at: ts(r.created_at) || updated_at,
    updated_at,
    deleted: !!r.deleted,
  };
}

export function validateProject(r) {
  if (!r || typeof r !== 'object' || !ID_RE.test(r.id || '')) return null;
  const updated_at = ts(r.updated_at);
  if (!updated_at) return null;
  const name = str(r.name, 200).trim();
  if (!name && !r.deleted) return null;
  return {
    id: r.id,
    name: name || '(verwijderd)',
    color: typeof r.color === 'string' ? r.color.slice(0, 20) : null,
    sort: num(r.sort),
    archived: !!r.archived,
    created_at: ts(r.created_at) || updated_at,
    updated_at,
    deleted: !!r.deleted,
  };
}

function outItem(r) {
  return { ...r, deleted: !!r.deleted };
}
function outProject(r) {
  return { ...r, archived: !!r.archived, deleted: !!r.deleted };
}
