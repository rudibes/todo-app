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
  // 2: stappen, labels, herinneringen, Mijn dag, bijlagen, projectgroepen, meldingen
  `
  ALTER TABLE items ADD COLUMN steps TEXT NOT NULL DEFAULT '[]';
  ALTER TABLE items ADD COLUMN labels TEXT NOT NULL DEFAULT '[]';
  ALTER TABLE items ADD COLUMN reminder_at INTEGER;
  ALTER TABLE items ADD COLUMN reminder_sent_at INTEGER;
  ALTER TABLE items ADD COLUMN my_day TEXT;
  ALTER TABLE items ADD COLUMN attachments TEXT NOT NULL DEFAULT '[]';
  ALTER TABLE projects ADD COLUMN group_name TEXT;
  ALTER TABLE projects ADD COLUMN emoji TEXT;
  ALTER TABLE projects ADD COLUMN sort_mode TEXT;
  CREATE INDEX items_reminder ON items(reminder_at) WHERE reminder_at IS NOT NULL;
  CREATE TABLE push_subs (
    endpoint TEXT PRIMARY KEY,
    user_id TEXT NOT NULL,
    p256dh TEXT NOT NULL,
    auth TEXT NOT NULL,
    user_agent TEXT,
    created_at INTEGER NOT NULL
  );
  CREATE TABLE user_settings (
    user_id TEXT NOT NULL,
    key TEXT NOT NULL,
    value TEXT,
    PRIMARY KEY (user_id, key)
  );
  CREATE TABLE files (
    id TEXT PRIMARY KEY,
    owner_id TEXT NOT NULL,
    name TEXT NOT NULL,
    type TEXT,
    size INTEGER NOT NULL,
    created_at INTEGER NOT NULL
  );
  `,
  // 3: Microsoft-koppeling (agenda, To Do-import)
  `
  CREATE TABLE ms_accounts (
    user_id TEXT PRIMARY KEY,
    refresh_token TEXT NOT NULL,
    name TEXT,
    email TEXT,
    connected_at INTEGER NOT NULL,
    cal_synced_at INTEGER,
    error TEXT
  );
  CREATE TABLE ms_events (
    user_id TEXT NOT NULL,
    id TEXT NOT NULL,
    subject TEXT NOT NULL,
    start_ms INTEGER NOT NULL,
    end_ms INTEGER NOT NULL,
    all_day INTEGER NOT NULL DEFAULT 0,
    start_date TEXT NOT NULL,
    end_date TEXT NOT NULL,
    location TEXT,
    show_as TEXT,
    reminder_at INTEGER,
    reminder_sent INTEGER NOT NULL DEFAULT 0,
    web_link TEXT,
    PRIMARY KEY (user_id, id, start_ms)
  );
  CREATE INDEX ms_events_reminder ON ms_events(reminder_at) WHERE reminder_sent = 0;
  CREATE TABLE ms_import_map (
    user_id TEXT NOT NULL,
    ms_id TEXT NOT NULL,
    item_id TEXT NOT NULL,
    PRIMARY KEY (user_id, ms_id)
  );
  `,
  // 4: meerdere gebruikers
  `
  ALTER TABLE users ADD COLUMN pw_hash TEXT;
  ALTER TABLE users ADD COLUMN pw_salt TEXT;
  ALTER TABLE users ADD COLUMN role TEXT NOT NULL DEFAULT 'member';
  UPDATE users SET role = 'admin' WHERE id = 'u_owner';
  CREATE INDEX project_members_user ON project_members(user_id);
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
    this.db.prepare("UPDATE users SET role = 'admin' WHERE id = ?").run(OWNER_ID);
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

  // ---- gebruikers ----
  listUsers() { return this.db.prepare('SELECT id, name, role, created_at, pw_hash IS NOT NULL AS has_pw FROM users ORDER BY created_at').all(); }
  getUser(id) { return this.db.prepare('SELECT * FROM users WHERE id = ?').get(id) || null; }
  getUserByName(name) { return this.db.prepare('SELECT * FROM users WHERE name = ? COLLATE NOCASE').get(String(name).trim()) || null; }
  createUser(u) {
    this.db.prepare('INSERT INTO users (id, name, created_at, pw_hash, pw_salt, role) VALUES (?, ?, ?, ?, ?, ?)')
      .run(u.id, u.name, Date.now(), u.pw_hash, u.pw_salt, u.role || 'member');
  }
  updateUser(id, f) {
    if (f.name != null) this.db.prepare('UPDATE users SET name = ? WHERE id = ?').run(f.name, id);
    if (f.pw_hash) this.db.prepare('UPDATE users SET pw_hash = ?, pw_salt = ? WHERE id = ?').run(f.pw_hash, f.pw_salt, id);
  }
  deleteSessionsOf(userId, exceptHash = '') {
    this.db.prepare('DELETE FROM sessions WHERE user_id = ? AND token_hash != ?').run(userId, exceptHash);
  }
  // Gebruiker en al zijn gegevens weg; zijn gedeelde lijsten verdwijnen ook bij de anderen.
  deleteUser(id) {
    this.db.exec('BEGIN IMMEDIATE');
    try {
      const now = Date.now();
      for (const r of this.db.prepare('SELECT id FROM projects WHERE owner_id = ? AND deleted = 0').all(id)) {
        this.db.prepare('UPDATE projects SET deleted = 1, updated_at = ?, rev = ? WHERE id = ?').run(now, this.nextRev(), r.id);
      }
      for (const r of this.db.prepare('SELECT id FROM items WHERE owner_id = ? AND deleted = 0').all(id)) {
        this.db.prepare('UPDATE items SET deleted = 1, updated_at = ?, rev = ? WHERE id = ?').run(now, this.nextRev(), r.id);
      }
      for (const t of ['sessions', 'push_subs', 'user_settings', 'ms_accounts', 'ms_events', 'ms_import_map', 'project_members']) {
        this.db.prepare(`DELETE FROM ${t} WHERE user_id = ?`).run(id);
      }
      this.db.prepare('DELETE FROM users WHERE id = ?').run(id);
      this.db.exec('COMMIT');
    } catch (e) { this.db.exec('ROLLBACK'); throw e; }
  }

  // ---- delen ----
  projectMembers(projectId) {
    return this.db.prepare('SELECT user_id FROM project_members WHERE project_id = ?').all(projectId).map(r => r.user_id);
  }
  accessibleProjectIds(userId) {
    return this.db.prepare(`SELECT id FROM projects WHERE deleted = 0 AND (owner_id = ?
      OR id IN (SELECT project_id FROM project_members WHERE user_id = ?))`).all(userId, userId).map(r => r.id);
  }
  // Iemand toevoegen/verwijderen; project en items krijgen een nieuwe rev zodat de ander ze (opnieuw) ontvangt.
  setShare(projectId, userId, on) {
    this.db.exec('BEGIN IMMEDIATE');
    try {
      if (on) this.db.prepare('INSERT OR IGNORE INTO project_members (project_id, user_id, role) VALUES (?, ?, ?)').run(projectId, userId, 'member');
      else this.db.prepare('DELETE FROM project_members WHERE project_id = ? AND user_id = ?').run(projectId, userId);
      this.db.prepare('UPDATE projects SET rev = ? WHERE id = ?').run(this.nextRev(), projectId);
      for (const r of this.db.prepare('SELECT id FROM items WHERE project_id = ?').all(projectId)) {
        this.db.prepare('UPDATE items SET rev = ? WHERE id = ?').run(this.nextRev(), r.id);
      }
      this.db.exec('COMMIT');
    } catch (e) { this.db.exec('ROLLBACK'); throw e; }
  }
  getProject(id) { return this.db.prepare('SELECT * FROM projects WHERE id = ?').get(id) || null; }
  // Voor herinneringen in gedeelde lijsten: eigenaar en leden.
  itemAudience(item) {
    const set = new Set([item.owner_id]);
    if (item.project_id) for (const u of this.projectMembers(item.project_id)) set.add(u);
    return [...set];
  }

  // ---- rechten ----
  // Projecten (naam, groep, delen) wijzigt alleen de eigenaar.
  canWriteProject(userId, projectRow) {
    if (!projectRow) return true;
    return projectRow.owner_id === userId;
  }
  canUseProject(userId, projectRow) {
    if (!projectRow) return false;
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
        if (ex && !this.canWriteProject(userId, ex)) { rejected++; forcedProjects.add(p.id); continue; }
        if (ex && ex.updated_at > p.updated_at) { forcedProjects.add(p.id); continue; }
        keepMissing(p, raw, ex, ['group_name', 'emoji', 'sort_mode', 'color']);
        this.db.prepare(`INSERT INTO projects (id, owner_id, name, color, sort, archived, created_at, updated_at, deleted,
            group_name, emoji, sort_mode, rev)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
          ON CONFLICT(id) DO UPDATE SET name=excluded.name, color=excluded.color, sort=excluded.sort,
            archived=excluded.archived, updated_at=excluded.updated_at, deleted=excluded.deleted,
            group_name=excluded.group_name, emoji=excluded.emoji, sort_mode=excluded.sort_mode, rev=excluded.rev`)
          .run(p.id, ex ? ex.owner_id : userId, p.name, p.color, p.sort, p.archived ? 1 : 0,
            ex ? ex.created_at : p.created_at, p.updated_at, p.deleted ? 1 : 0,
            p.group_name, p.emoji, p.sort_mode, this.nextRev());
        accepted++;
      }
      for (const raw of changes.items || []) {
        const it = validateItem(raw);
        if (!it) { rejected++; continue; }
        const ex = this.db.prepare('SELECT * FROM items WHERE id = ?').get(it.id);
        if (ex && !this.canWriteItem(userId, ex)) { rejected++; continue; }
        if (ex && ex.updated_at > it.updated_at) { forcedItems.add(it.id); continue; }
        // Items horen bij de eigenaar van hun project (zo ziet iedereen in een gedeelde lijst ze); zonder project bij wie het wijzigt.
        let owner = ex ? ex.owner_id : userId;
        if (it.project_id) {
          const pr = this.getProject(it.project_id);
          if (pr && !this.canUseProject(userId, pr)) { rejected++; if (ex) forcedItems.add(it.id); continue; }
          if (pr) owner = pr.owner_id;
        } else if (!ex || ex.project_id) owner = userId;
        // Oudere app-versies kennen nieuwe velden niet: dan de bestaande waarde houden.
        keepMissing(it, raw, ex, ['steps', 'labels', 'reminder_at', 'my_day', 'attachments', 'repeat'], true);
        this.db.prepare(`INSERT INTO items (id, owner_id, project_id, title, notes, due_date, due_time, priority, repeat, sort,
            done_at, archived_at, created_at, updated_at, deleted, steps, labels, reminder_at, my_day, attachments, rev)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
          ON CONFLICT(id) DO UPDATE SET owner_id=excluded.owner_id, project_id=excluded.project_id, title=excluded.title, notes=excluded.notes,
            due_date=excluded.due_date, due_time=excluded.due_time, priority=excluded.priority, repeat=excluded.repeat,
            sort=excluded.sort, done_at=excluded.done_at, archived_at=excluded.archived_at,
            updated_at=excluded.updated_at, deleted=excluded.deleted, steps=excluded.steps, labels=excluded.labels,
            reminder_at=excluded.reminder_at, my_day=excluded.my_day, attachments=excluded.attachments, rev=excluded.rev`)
          .run(it.id, owner, it.project_id, it.title, it.notes, it.due_date, it.due_time,
            it.priority, it.repeat, it.sort, it.done_at, it.archived_at,
            ex ? ex.created_at : it.created_at, it.updated_at, it.deleted ? 1 : 0,
            it.steps, it.labels, it.reminder_at, it.my_day, it.attachments, this.nextRev());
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
      me: userId,
      access: this.accessibleProjectIds(userId),
      reset,
      accepted,
      rejected,
      people: this.db.prepare('SELECT id, name FROM users ORDER BY created_at').all(),
      projects: projects.map(r => ({ ...outProject(r), members: this.projectMembers(r.id) })),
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

  // ---- meldingen (web push) ----
  savePushSub(userId, sub, userAgent) {
    this.db.prepare(`INSERT INTO push_subs (endpoint, user_id, p256dh, auth, user_agent, created_at) VALUES (?, ?, ?, ?, ?, ?)
      ON CONFLICT(endpoint) DO UPDATE SET user_id=excluded.user_id, p256dh=excluded.p256dh, auth=excluded.auth`)
      .run(sub.endpoint, userId, sub.keys.p256dh, sub.keys.auth, (userAgent || '').slice(0, 200), Date.now());
  }
  deletePushSub(endpoint) { this.db.prepare('DELETE FROM push_subs WHERE endpoint = ?').run(endpoint); }
  pushSubs(userId) { return this.db.prepare('SELECT * FROM push_subs WHERE user_id = ?').all(userId); }
  allUserIds() { return this.db.prepare('SELECT id FROM users').all().map(r => r.id); }

  // Herinneringen die nu verstuurd moeten worden.
  dueReminders(now = Date.now()) {
    return this.db.prepare(`SELECT id, owner_id, project_id, title, reminder_at, due_date, due_time FROM items
      WHERE reminder_at IS NOT NULL AND reminder_at <= ? AND deleted = 0 AND done_at IS NULL AND archived_at IS NULL
        AND (reminder_sent_at IS NULL OR reminder_sent_at < reminder_at)`).all(now);
  }
  markReminderSent(id, now = Date.now()) {
    this.db.prepare('UPDATE items SET reminder_sent_at = ? WHERE id = ?').run(now, id);
  }

  // Gegevens voor het ochtendoverzicht.
  daySummary(userId, todayYmd) {
    const open = this.db.prepare(`SELECT title, priority, due_date, due_time, my_day FROM items
      WHERE (owner_id = ? OR project_id IN (SELECT project_id FROM project_members WHERE user_id = ?))
        AND deleted = 0 AND done_at IS NULL AND archived_at IS NULL
        AND ((due_date IS NOT NULL AND due_date <= ?) OR my_day = ?)
      ORDER BY priority, due_time`).all(userId, userId, todayYmd, todayYmd);
    const overdue = open.filter(i => i.due_date && i.due_date < todayYmd).length;
    return { total: open.length, overdue, high: open.filter(i => i.priority === 1).map(i => i.title), items: open };
  }

  // ---- instellingen per gebruiker ----
  getSettings(userId) {
    const out = {};
    for (const r of this.db.prepare('SELECT key, value FROM user_settings WHERE user_id = ?').all(userId)) out[r.key] = r.value;
    return out;
  }
  setSetting(userId, key, value) {
    this.db.prepare(`INSERT INTO user_settings (user_id, key, value) VALUES (?, ?, ?)
      ON CONFLICT(user_id, key) DO UPDATE SET value = excluded.value`).run(userId, key, value == null ? null : String(value));
  }

  // ---- bijlagen ----
  addFile(f) {
    this.db.prepare('INSERT INTO files (id, owner_id, name, type, size, created_at) VALUES (?, ?, ?, ?, ?, ?)')
      .run(f.id, f.owner_id, f.name, f.type, f.size, Date.now());
  }
  getFile(id) { return this.db.prepare('SELECT * FROM files WHERE id = ?').get(id); }
  canReadFile(userId, file) {
    if (!file) return false;
    if (file.owner_id === userId) return true;
    // Gedeelde lijst: bijlage hoort bij een item dat de gebruiker mag zien.
    const rows = this.db.prepare(`SELECT 1 FROM items WHERE attachments LIKE ? AND (owner_id = ? OR project_id IN
      (SELECT project_id FROM project_members WHERE user_id = ?)) LIMIT 1`).get(`%"${file.id}"%`, userId, userId);
    return !!rows;
  }
  // Bestanden waar geen enkel item (meer) naar verwijst.
  orphanFiles(olderThan) {
    const used = new Set();
    for (const r of this.db.prepare("SELECT attachments FROM items WHERE attachments != '[]'").all()) {
      for (const a of parseJson(r.attachments, [])) used.add(a.id);
    }
    return this.db.prepare('SELECT id FROM files WHERE created_at < ?').all(olderThan).map(r => r.id).filter(id => !used.has(id));
  }
  deleteFile(id) { this.db.prepare('DELETE FROM files WHERE id = ?').run(id); }

  // ---- Microsoft-koppeling ----
  msAccount(userId) { return this.db.prepare('SELECT * FROM ms_accounts WHERE user_id = ?').get(userId) || null; }
  msAccounts() { return this.db.prepare('SELECT * FROM ms_accounts').all(); }
  msSaveAccount(userId, a) {
    this.db.prepare(`INSERT INTO ms_accounts (user_id, refresh_token, name, email, connected_at) VALUES (?, ?, ?, ?, ?)
      ON CONFLICT(user_id) DO UPDATE SET refresh_token=excluded.refresh_token, name=excluded.name, email=excluded.email,
        connected_at=excluded.connected_at, error=NULL`).run(userId, a.refresh_token, a.name || null, a.email || null, Date.now());
  }
  msUpdateToken(userId, refreshToken) {
    this.db.prepare('UPDATE ms_accounts SET refresh_token = ?, error = NULL WHERE user_id = ?').run(refreshToken, userId);
  }
  msSetError(userId, error) { this.db.prepare('UPDATE ms_accounts SET error = ? WHERE user_id = ?').run(error, userId); }
  msDeleteAccount(userId) {
    this.db.prepare('DELETE FROM ms_accounts WHERE user_id = ?').run(userId);
    this.db.prepare('DELETE FROM ms_events WHERE user_id = ?').run(userId);
  }
  // Vervangt de afspraken in [fromMs, toMs); al verstuurde meldingen blijven verstuurd.
  msReplaceEvents(userId, fromMs, toMs, events) {
    this.db.exec('BEGIN IMMEDIATE');
    try {
      const sent = new Set(this.db.prepare('SELECT id, start_ms FROM ms_events WHERE user_id = ? AND reminder_sent = 1')
        .all(userId).map(r => `${r.id}|${r.start_ms}`));
      this.db.prepare('DELETE FROM ms_events WHERE user_id = ? AND end_ms > ? AND start_ms < ?').run(userId, fromMs, toMs);
      const ins = this.db.prepare(`INSERT OR REPLACE INTO ms_events (user_id, id, subject, start_ms, end_ms, all_day, start_date, end_date,
          location, show_as, reminder_at, reminder_sent, web_link) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`);
      for (const e of events) {
        ins.run(userId, e.id, e.subject, e.start_ms, e.end_ms, e.all_day ? 1 : 0, e.start_date, e.end_date,
          e.location || null, e.show_as || null, e.reminder_at ?? null, sent.has(`${e.id}|${e.start_ms}`) ? 1 : 0, e.web_link || null);
      }
      this.db.prepare('UPDATE ms_accounts SET cal_synced_at = ?, error = NULL WHERE user_id = ?').run(Date.now(), userId);
      // oude afspraken opruimen
      this.db.prepare('DELETE FROM ms_events WHERE user_id = ? AND end_ms < ?').run(userId, Date.now() - 30 * 86400_000);
      this.db.exec('COMMIT');
    } catch (e) { this.db.exec('ROLLBACK'); throw e; }
  }
  msEvents(userId, fromDate, toDate) {
    return this.db.prepare(`SELECT id, subject, start_ms, end_ms, all_day, start_date, end_date, location, show_as, web_link
      FROM ms_events WHERE user_id = ? AND end_date >= ? AND start_date <= ? ORDER BY all_day DESC, start_ms`)
      .all(userId, fromDate, toDate).map(e => ({ ...e, all_day: !!e.all_day }));
  }
  msDueEventReminders(now = Date.now()) {
    return this.db.prepare('SELECT * FROM ms_events WHERE reminder_sent = 0 AND reminder_at IS NOT NULL AND reminder_at <= ?').all(now);
  }
  msMarkEventReminder(userId, id, startMs) {
    this.db.prepare('UPDATE ms_events SET reminder_sent = 1 WHERE user_id = ? AND id = ? AND start_ms = ?').run(userId, id, startMs);
  }
  msImported(userId) {
    return new Set(this.db.prepare('SELECT ms_id FROM ms_import_map WHERE user_id = ?').all(userId).map(r => r.ms_id));
  }
  msMapImport(userId, pairs) {
    const ins = this.db.prepare('INSERT OR REPLACE INTO ms_import_map (user_id, ms_id, item_id) VALUES (?, ?, ?)');
    for (const [msId, itemId] of pairs) ins.run(userId, msId, itemId);
  }
  projectsOf(userId) {
    return this.db.prepare('SELECT id, name, sort FROM projects WHERE owner_id = ? AND deleted = 0').all(userId);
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
    steps: JSON.stringify(cleanSteps(r.steps)),
    labels: JSON.stringify(cleanLabels(r.labels)),
    reminder_at: ts(r.reminder_at),
    my_day: typeof r.my_day === 'string' && DATE_RE.test(r.my_day) ? r.my_day : null,
    attachments: JSON.stringify(cleanAttachments(r.attachments)),
  };
}

function cleanSteps(v) {
  if (!Array.isArray(v)) return [];
  return v.slice(0, 200).filter(s => s && typeof s === 'object' && typeof s.title === 'string')
    .map(s => ({ id: typeof s.id === 'string' ? s.id.slice(0, 64) : Math.random().toString(36).slice(2), title: s.title.slice(0, 500), done: !!s.done }));
}
function cleanLabels(v) {
  if (!Array.isArray(v)) return [];
  const out = [];
  for (const l of v) {
    if (typeof l !== 'string') continue;
    const t = l.trim().replace(/^@/, '').slice(0, 40);
    if (t && !out.some(x => x.toLowerCase() === t.toLowerCase())) out.push(t);
    if (out.length >= 30) break;
  }
  return out;
}
function cleanAttachments(v) {
  if (!Array.isArray(v)) return [];
  return v.slice(0, 50).filter(a => a && typeof a === 'object' && ID_RE.test(a.id || ''))
    .map(a => ({ id: a.id, name: String(a.name || 'bestand').slice(0, 200), size: Number(a.size) || 0, type: String(a.type || '').slice(0, 100) }));
}

// Veld niet meegestuurd (oudere app-versie)? Dan bestaande waarde behouden.
function keepMissing(row, raw, ex, fields) {
  if (!ex) return;
  for (const f of fields) if (raw[f] === undefined) row[f] = ex[f];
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
    group_name: typeof r.group_name === 'string' && r.group_name.trim() ? r.group_name.trim().slice(0, 100) : null,
    emoji: typeof r.emoji === 'string' && r.emoji.trim() ? r.emoji.trim().slice(0, 16) : null,
    sort_mode: ['manual', 'prio', 'date', 'alpha', 'created'].includes(r.sort_mode) ? r.sort_mode : null,
  };
}

const parseJson = (v, d) => { try { return v ? JSON.parse(v) : d; } catch { return d; } };
function outItem(r) {
  const { reminder_sent_at, ...rest } = r;
  return {
    ...rest,
    deleted: !!r.deleted,
    steps: parseJson(r.steps, []),
    labels: parseJson(r.labels, []),
    attachments: parseJson(r.attachments, []),
  };
}
function outProject(r) {
  return { ...r, archived: !!r.archived, deleted: !!r.deleted };
}
