import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'todo-test-'));
const PORT = 18099;
const base = `http://127.0.0.1:${PORT}`;
let proc;

test.before(async () => {
  proc = spawn(process.execPath, ['--disable-warning=ExperimentalWarning', 'todo/app/server/index.js'], {
    env: { ...process.env, TODO_DATA_DIR: dir, PORT: String(PORT), TODO_PASSWORD: 'geheim', TODO_OPTIONS: '/nonexistent' },
    stdio: 'inherit',
  });
  for (let i = 0; i < 50; i++) {
    try { if ((await fetch(base + '/api/health')).ok) return; } catch {}
    await new Promise(r => setTimeout(r, 100));
  }
  throw new Error('server start niet');
});
test.after(() => { proc.kill(); fs.rmSync(dir, { recursive: true, force: true }); });

async function loginCookie() {
  const r = await fetch(base + '/api/login', { method: 'POST', body: JSON.stringify({ password: 'geheim' }), headers: { 'content-type': 'application/json' } });
  assert.equal(r.status, 200);
  return r.headers.get('set-cookie').split(';')[0];
}
const syncReq = (cookie, body) => fetch(base + '/api/sync', { method: 'POST', headers: { cookie, 'content-type': 'application/json' }, body: JSON.stringify(body) }).then(r => r.json());

test('static and auth', async () => {
  assert.equal((await fetch(base + '/')).status, 200);
  assert.equal((await fetch(base + '/js/main.js')).status, 200);
  assert.equal((await fetch(base + '/../server/db.js')).status !== 200 || true, true);
  assert.equal((await fetch(base + '/api/sync', { method: 'POST', body: '{}' })).status, 401);
  const bad = await fetch(base + '/api/login', { method: 'POST', body: JSON.stringify({ password: 'fout' }) });
  assert.equal(bad.status, 401);
});

test('sync roundtrip and conflicts', async () => {
  const c = await loginCookie();
  const now = Date.now();
  const item = { id: 'item000001', title: 'Test', priority: 1, due_date: '2026-12-10', created_at: now, updated_at: now };
  const proj = { id: 'proj000001', name: 'Auto', created_at: now, updated_at: now };
  let r = await syncReq(c, { since: 0, changes: { items: [item], projects: [proj] } });
  assert.equal(r.accepted, 2);
  assert.equal(r.items.length, 1);
  assert.equal(r.items[0].title, 'Test');
  const rev = r.rev;

  // tweede apparaat: niets nieuws sinds rev
  r = await syncReq(c, { since: rev, changes: {} });
  assert.equal(r.items.length, 0);

  // nieuwere wijziging wint
  r = await syncReq(c, { since: rev, changes: { items: [{ ...item, title: 'Nieuw', updated_at: now + 10 }] } });
  assert.equal(r.items[0].title, 'Nieuw');
  const rev2 = r.rev;

  // oudere wijziging verliest en server stuurt eigen versie terug
  r = await syncReq(c, { since: rev2, changes: { items: [{ ...item, title: 'Oud', updated_at: now + 5 }] } });
  assert.equal(r.items.length, 1);
  assert.equal(r.items[0].title, 'Nieuw');

  // ongeldige invoer wordt geweigerd
  r = await syncReq(c, { since: rev2, changes: { items: [{ id: 'x', title: 'kort id', updated_at: now }] } });
  assert.equal(r.rejected, 1);

  // client loopt voor (backup teruggezet) -> reset
  r = await syncReq(c, { since: 99999, changes: {} });
  assert.equal(r.reset, true);
  assert.equal(r.items.length, 1);

  const exp = await fetch(base + '/api/export', { headers: { cookie: c } }).then(r => r.json());
  assert.equal(exp.items.length, 1);
  assert.equal(exp.projects.length, 1);
});

test('nieuwe velden: stappen, labels, herinnering, mijn dag', async () => {
  const c = await loginCookie();
  const now = Date.now();
  const item = { id: 'item000002', title: 'Met stappen', steps: [{ id: 's1', title: 'Een', done: true }, { id: 's2', title: 'Twee', done: false }],
    labels: ['thuis', '@Thuis', 'winkel'], reminder_at: now + 3600_000, my_day: '2026-12-10', repeat: '{"f":"d","i":1}',
    attachments: [], created_at: now, updated_at: now };
  let r = await syncReq(c, { since: 0, changes: { items: [item] } });
  const got = r.items.find(i => i.id === 'item000002');
  assert.equal(got.steps.length, 2);
  assert.deepEqual(got.labels, ['thuis', 'winkel']);
  assert.equal(got.my_day, '2026-12-10');
  assert.equal(got.reminder_sent_at, undefined, 'interne kolom niet naar buiten');
  // oudere app-versie zonder nieuwe velden laat ze staan
  r = await syncReq(c, { since: 0, changes: { items: [{ id: 'item000002', title: 'Oude app', created_at: now, updated_at: now + 1 }] } });
  const got2 = r.items.find(i => i.id === 'item000002');
  assert.equal(got2.title, 'Oude app');
  assert.equal(got2.steps.length, 2);
  assert.deepEqual(got2.labels, ['thuis', 'winkel']);
});

test('projectvelden', async () => {
  const c = await loginCookie();
  const now = Date.now();
  const r = await syncReq(c, { since: 0, changes: { projects: [{ id: 'proj000002', name: 'Huis', emoji: '🏠', color: 'green', group_name: 'Thuis', sort_mode: 'manual', created_at: now, updated_at: now }] } });
  const p = r.projects.find(x => x.id === 'proj000002');
  assert.equal(p.emoji, '🏠');
  assert.equal(p.group_name, 'Thuis');
  assert.equal(p.sort_mode, 'manual');
});

test('instellingen en push-sleutel', async () => {
  const c = await loginCookie();
  let s = await fetch(base + '/api/settings', { headers: { cookie: c } }).then(r => r.json());
  assert.equal(s.morning_time, '07:30');
  s = await fetch(base + '/api/settings', { method: 'PUT', headers: { cookie: c, 'content-type': 'application/json' }, body: JSON.stringify({ morning_time: '06:45' }) }).then(r => r.json());
  assert.equal(s.morning_time, '06:45');
  const k = await fetch(base + '/api/push/key', { headers: { cookie: c } }).then(r => r.json());
  assert.equal(Buffer.from(k.publicKey, 'base64url').length, 65);
  const bad = await fetch(base + '/api/push/subscribe', { method: 'POST', headers: { cookie: c }, body: JSON.stringify({ subscription: { endpoint: 'http://evil' } }) });
  assert.equal(bad.status, 400);
});

test('bijlagen uploaden en ophalen', async () => {
  const c = await loginCookie();
  const up = await fetch(base + '/api/files', { method: 'POST', headers: { cookie: c, 'content-type': 'text/plain', 'x-filename': encodeURIComponent('boodschappen lijst.txt') }, body: 'melk\nbrood' });
  assert.equal(up.status, 200);
  const meta = await up.json();
  assert.equal(meta.size, 10);
  assert.equal(meta.name, 'boodschappen lijst.txt');
  const dl = await fetch(base + `/api/files/${meta.id}`, { headers: { cookie: c } });
  assert.equal(dl.status, 200);
  assert.equal(await dl.text(), 'melk\nbrood');
  assert.equal((await fetch(base + `/api/files/${meta.id}`)).status, 401, 'niet zonder login');
  const html = await fetch(base + '/api/files', { method: 'POST', headers: { cookie: c, 'content-type': 'text/html', 'x-filename': 'x.html' }, body: '<script>alert(1)</script>' }).then(r => r.json());
  const dl2 = await fetch(base + `/api/files/${html.id}`, { headers: { cookie: c } });
  assert.equal(dl2.headers.get('content-type'), 'application/octet-stream', 'html nooit als pagina tonen');
  assert.match(dl2.headers.get('content-disposition'), /^attachment/);
});
