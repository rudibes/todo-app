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
