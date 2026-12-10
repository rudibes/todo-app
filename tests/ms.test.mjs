import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { startFakeMs } from './fake-ms.mjs';
import { graphDate, mapRecurrence, splitEmoji, parseGraphTime, localYmd, Microsoft } from '../todo/app/server/ms.js';

const TZ = 'Europe/Amsterdam';
const today = localYmd(Date.now(), TZ);
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'todo-ms-'));
const PORT = 18199, FAKE = 18198;
const base = `http://127.0.0.1:${PORT}`;
let proc, fake;

test.before(async () => {
  fake = await startFakeMs(FAKE, { today });
  proc = spawn(process.execPath, ['--disable-warning=ExperimentalWarning', 'todo/app/server/index.js'], {
    env: { ...process.env, TZ, TODO_DATA_DIR: dir, PORT: String(PORT), TODO_PASSWORD: 'geheim', TODO_OPTIONS: '/nonexistent',
      TODO_MS_AUTH_BASE: `${fake.base}/auth`, TODO_MS_GRAPH_BASE: `${fake.base}/graph`, TODO_EXPORT_DIR: '' },
    stdio: ['ignore', 'ignore', 'inherit'],
  });
  for (let i = 0; i < 50; i++) {
    try { if ((await fetch(base + '/api/health')).ok) return; } catch {}
    await new Promise(r => setTimeout(r, 100));
  }
  throw new Error('server start niet');
});
test.after(() => { proc?.kill(); fake?.server.close(); fs.rmSync(dir, { recursive: true, force: true }); });

let cookie;
const api = async (p, body) => {
  if (!cookie) {
    const r = await fetch(base + '/api/login', { method: 'POST', body: JSON.stringify({ password: 'geheim' }) });
    cookie = r.headers.get('set-cookie').split(';')[0];
  }
  const r = await fetch(base + p, body === undefined ? { headers: { cookie } } : { method: 'POST', headers: { cookie, 'content-type': 'application/json' }, body: JSON.stringify(body) });
  return { status: r.status, json: await r.json() };
};
const waitFor = async (fn, ms = 10_000) => {
  const end = Date.now() + ms;
  while (Date.now() < end) { const v = await fn(); if (v) return v; await new Promise(r => setTimeout(r, 250)); }
  throw new Error('timeout');
};

test('helpers', () => {
  assert.equal(graphDate({ dateTime: '2026-12-14T23:00:00.0000000', timeZone: 'UTC' }, TZ), '2026-12-15');
  assert.equal(graphDate({ dateTime: '2026-07-14T22:00:00.0000000', timeZone: 'UTC' }, TZ), '2026-07-15', 'zomertijd');
  assert.equal(graphDate({ dateTime: '2026-12-15T00:00:00.0000000', timeZone: 'W. Europe Standard Time' }, TZ), '2026-12-15');
  assert.equal(mapRecurrence({ pattern: { type: 'weekly', interval: 2, daysOfWeek: ['monday', 'friday'] } }), '{"f":"w","i":2,"wd":[1,5]}');
  assert.equal(mapRecurrence({ pattern: { type: 'absoluteYearly', interval: 1 } }), '{"f":"y","i":1}');
  assert.equal(mapRecurrence(null), null);
  assert.deepEqual(splitEmoji('🏠 Huis'), { emoji: '🏠', name: 'Huis' });
  assert.deepEqual(splitEmoji('👨‍👩‍👧 Gezin'), { emoji: '👨‍👩‍👧', name: 'Gezin' });
  assert.deepEqual(splitEmoji('Boodschappen'), { emoji: null, name: 'Boodschappen' });
  assert.equal(parseGraphTime({ dateTime: '2026-12-15T12:20:00.0000000', timeZone: 'UTC' }), Date.UTC(2026, 11, 15, 12, 20));
  assert.equal(parseGraphTime({ dateTime: '2026-12-15T13:20:00.0000000', timeZone: 'Europe/Amsterdam' }), Date.UTC(2026, 11, 15, 12, 20));
});

test('event reminders: on time, not too late, respects setting', async () => {
  const now = Date.UTC(2026, 11, 15, 12, 10);
  const rows = [
    { user_id: 'u1', id: 'a', subject: 'Tandarts', start_ms: now + 10 * 60_000, end_ms: now + 50 * 60_000, all_day: 0, reminder_at: now - 5 * 60_000, location: 'Dorp' },
    { user_id: 'u1', id: 'b', subject: 'Te laat', start_ms: now - 3600_000, end_ms: now, all_day: 0, reminder_at: now - 2 * 3600_000 },
    { user_id: 'u2', id: 'c', subject: 'Uitgezet', start_ms: now + 600_000, end_ms: now + 1200_000, all_day: 0, reminder_at: now - 60_000 },
  ];
  const marked = [];
  const sent = [];
  const store = { msDueEventReminders: () => rows, msMarkEventReminder: (u, id) => marked.push(id) };
  const ms = new Microsoft({ store, clientId: 'x', timezone: TZ, notify: async (u, m) => sent.push([u, m]) });
  const n = await ms.eventReminders(now, u => u !== 'u2');
  assert.equal(n, 1);
  assert.deepEqual(marked, ['a', 'b', 'c']);
  assert.equal(sent[0][1].title, 'Tandarts');
  assert.match(sent[0][1].body, /^13:20–14:00 \(over 10 min\) · Dorp$/);
});

test('connect with code, calendar, To Do import, disconnect', async () => {
  let r = await api('/api/ms/status');
  assert.equal(r.json.enabled, true);
  assert.equal(r.json.connected, false);

  r = await api('/api/ms/connect', {});
  assert.equal(r.status, 200);
  assert.equal(r.json.user_code, 'ABCD-EFGH');
  r = await api('/api/ms/status');
  assert.equal(r.json.pending.user_code, 'ABCD-EFGH');

  fake.state.approved = true;
  const st = await waitFor(async () => { const s = (await api('/api/ms/status')).json; return s.connected && s; });
  assert.equal(st.name, 'Test Gebruiker');
  assert.equal(st.email, 'test@example.com');
  assert.equal(st.pending, null);

  // agenda wordt na het koppelen opgehaald (met paginering, zonder afgezegde afspraak)
  const ev = await waitFor(async () => { const e = (await api(`/api/events?from=${today}&to=${today}`)).json; return e.events.length === 2 && e; });
  assert.equal(ev.connected, true);
  const allDay = ev.events.find(e => e.id === 'e2');
  const timed = ev.events.find(e => e.id === 'e1');
  assert.equal(allDay.all_day, true);
  assert.equal(allDay.start_date, today);
  assert.equal(allDay.end_date, today);
  assert.equal(timed.subject, 'Tandarts');
  assert.equal(timed.location, 'Dorpsstraat 1');
  assert.equal(timed.start_date, today);
  assert.equal(ev.events[0].id, 'e2', 'hele dag eerst');

  // To Do: vooraf bekijken
  r = await api('/api/ms/todo/preview');
  assert.equal(r.status, 200);
  const [l1, l2, l3] = r.json.lists;
  assert.deepEqual([l1.name, l1.emoji, l1.open, l1.completed, l1.steps, l1.attachments], ['Huis', '🏠', 2, 1, 2, 1]);
  assert.equal(l2.kind, 'defaultList');
  assert.equal(l3.kind, 'flaggedEmails');
  assert.equal(l3.open, 0, 'lijst zonder $expand-ondersteuning werkt ook');

  r = await api('/api/ms/todo/import', { lists: [{ id: 'L1', target: 'project' }, { id: 'L2', target: 'inbox' }], include_completed: false });
  assert.equal(r.status, 200);
  assert.deepEqual([r.json.imported, r.json.projects, r.json.skipped, r.json.attach_failed], [3, 1, 0, 0]);

  const s = (await api('/api/sync', { since: 0, changes: {} })).json;
  const proj = s.projects.find(p => p.name === 'Huis');
  assert.equal(proj.emoji, '🏠');
  const t1 = s.items.find(i => i.title === 'Dakgoot schoonmaken');
  assert.equal(t1.project_id, proj.id);
  assert.equal(t1.due_date, '2026-12-15');
  assert.equal(t1.priority, 1);
  assert.equal(t1.notes, 'Ladder lenen');
  assert.equal(t1.repeat, '{"f":"w","i":1,"wd":[1]}');
  assert.deepEqual(t1.labels, ['Thuis']);
  assert.deepEqual(t1.steps.map(x => [x.title, x.done]), [['Ladder', true], ['Emmer', false]]);
  assert.equal(t1.reminder_at, Date.UTC(2026, 11, 15, 8, 0));
  const t3 = s.items.find(i => i.title === 'Bon bewaren');
  assert.equal(t3.priority, 3);
  assert.equal(t3.attachments.length, 1);
  const file = await fetch(`${base}/api/files/${t3.attachments[0].id}`, { headers: { cookie } });
  assert.equal(await file.text(), 'kassabon 12,50');
  const t4 = s.items.find(i => i.title === 'Bellen met garage');
  assert.equal(t4.project_id, null);
  assert.match(t4.notes, /Nummer: 0612/);
  assert.match(t4.notes, /• apk/);
  assert.ok(!s.items.some(i => i.title === 'Oude taak'), 'afgerond niet meegenomen');

  // nog eens: niets dubbel
  r = await api('/api/ms/todo/import', { lists: [{ id: 'L1', target: 'project' }, { id: 'L2', target: 'inbox' }], include_completed: true });
  assert.deepEqual([r.json.imported, r.json.skipped, r.json.projects], [1, 3, 0], 'alleen de afgeronde taak komt erbij');
  const s2 = (await api('/api/sync', { since: 0, changes: {} })).json;
  assert.ok(s2.items.find(i => i.title === 'Oude taak').done_at);

  // ontkoppelen
  r = await api('/api/ms/disconnect', {});
  assert.equal(r.status, 200);
  assert.equal((await api('/api/ms/status')).json.connected, false);
  assert.equal((await api(`/api/events?from=${today}&to=${today}`)).json.events.length, 0);
});

test('Microsoft endpoints need login', async () => {
  assert.equal((await fetch(base + '/api/ms/status')).status, 401);
  assert.equal((await fetch(base + '/api/events')).status, 401);
});

test('refresh token is used and rotated; revoked grant asks to reconnect', async () => {
  let saved = null, err = null, rt = 'rt-old';
  const store = { msAccount: () => ({ refresh_token: rt }), msUpdateToken: (u, t) => { saved = t; }, msSetError: (u, e) => { err = e; } };
  let reply = { ok: true, json: { access_token: 'A', refresh_token: 'rt-new', expires_in: 3600 } };
  const fetchImpl = async () => ({ ok: reply.ok, status: reply.ok ? 200 : 400, json: async () => reply.json });
  const ms = new Microsoft({ store, clientId: 'x', timezone: TZ, notify: async () => {}, fetchImpl });
  assert.equal(await ms.token('u1'), 'A');
  assert.equal(saved, 'rt-new');
  assert.equal(await ms.token('u1'), 'A', 'uit geheugen');
  ms.access.clear();
  reply = { ok: false, json: { error: 'invalid_grant', error_description: 'AADSTS70000: revoked' } };
  await assert.rejects(ms.token('u1'), /Koppel opnieuw/);
  assert.match(err, /Koppel opnieuw/);
});
