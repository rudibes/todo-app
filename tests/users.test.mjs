// Twee gebruikers en gedeelde lijsten.
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'todo-users-'));
const PORT = 18097;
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

async function login(name, password) {
  const r = await fetch(base + '/api/login', { method: 'POST', body: JSON.stringify({ name, password }), headers: { 'content-type': 'application/json' } });
  return r.status === 200 ? r.headers.get('set-cookie').split(';')[0] : r.status;
}
const call = (cookie, url, method = 'GET', body) => fetch(base + url, {
  method, headers: { cookie, 'content-type': 'application/json' }, ...(body ? { body: JSON.stringify(body) } : {}),
}).then(async r => ({ status: r.status, ...(await r.json().catch(() => ({}))) }));
const syncReq = (cookie, since, changes = {}) => call(cookie, '/api/sync', 'POST', { since, changes });

test('twee gebruikers met een gedeelde lijst', async () => {
  const admin = await login('', 'geheim');
  assert.equal(typeof admin, 'string');
  assert.equal(typeof await login('IK', 'geheim'), 'string', 'naam van beheerder, hoofdletterongevoelig');

  // beheerder maakt een account
  assert.equal((await call(admin, '/api/users', 'POST', { name: 'Anna', password: 'kort' })).status, 400);
  const made = await call(admin, '/api/users', 'POST', { name: 'Anna', password: 'welkom123' });
  assert.equal(made.status, 200);
  assert.equal((await call(admin, '/api/users', 'POST', { name: 'anna', password: 'welkom123' })).status, 400, 'naam uniek');
  const annaId = made.id;

  assert.equal(await login('Anna', 'fout-wachtwoord'), 401);
  const anna = await login('anna', 'welkom123');
  assert.equal(typeof anna, 'string');
  const me = await call(anna, '/api/me');
  assert.equal(me.name, 'Anna');
  assert.equal(me.admin, false);
  assert.equal((await call(anna, '/api/users')).status, 403, 'alleen beheerder');

  // ieder eigen gegevens
  const now = Date.now();
  await syncReq(admin, 0, {
    projects: [{ id: 'projBoodsch', name: 'Boodschappen', created_at: now, updated_at: now }, { id: 'projPrive01', name: 'Prive', created_at: now, updated_at: now }],
    items: [{ id: 'itemMelk001', title: 'Melk', project_id: 'projBoodsch', created_at: now, updated_at: now },
      { id: 'itemGeheim1', title: 'Cadeau Anna', project_id: 'projPrive01', created_at: now, updated_at: now },
      { id: 'itemInbox01', title: 'Losse taak', created_at: now, updated_at: now }],
  });
  let r = await syncReq(anna, 0);
  assert.equal(r.me, annaId);
  assert.equal(r.items.length, 0);
  assert.equal(r.projects.length, 0);
  assert.deepEqual(r.people.map(p => p.name).sort(), ['Anna', 'ik']);

  // delen: alleen de eigenaar
  assert.equal((await call(anna, '/api/projects/projBoodsch/members', 'POST', { user: annaId, on: true })).status, 404);
  const sh = await call(admin, '/api/projects/projBoodsch/members', 'POST', { user: annaId, on: true });
  assert.deepEqual(sh.members, [annaId]);

  r = await syncReq(anna, r.rev);
  assert.deepEqual(r.projects.map(p => p.id), ['projBoodsch']);
  assert.deepEqual(r.projects[0].members, [annaId]);
  assert.deepEqual(r.items.map(i => i.title), ['Melk']);
  assert.deepEqual(r.access, ['projBoodsch']);
  let rev = r.rev;

  // Anna voegt toe en vinkt af; de beheerder ziet het
  r = await syncReq(anna, rev, { items: [
    { id: 'itemBrood01', title: 'Brood', project_id: 'projBoodsch', created_at: now, updated_at: now + 1 },
    { id: 'itemMelk001', title: 'Melk', project_id: 'projBoodsch', done_at: now, created_at: now, updated_at: now + 2 },
    { id: 'itemEigen01', title: 'Eigen taak Anna', created_at: now, updated_at: now + 1 },
  ] });
  assert.equal(r.accepted, 3);
  rev = r.rev;
  const a = await syncReq(admin, 0);
  const brood = a.items.find(i => i.id === 'itemBrood01');
  assert.ok(brood, 'beheerder ziet item van Anna in gedeelde lijst');
  assert.notEqual(brood.owner_id, annaId);
  assert.ok(a.items.find(i => i.id === 'itemMelk001').done_at);
  assert.ok(!a.items.find(i => i.id === 'itemEigen01'), 'eigen taak van Anna blijft privé');

  // Anna mag geen privé-lijst van de ander gebruiken of project wijzigen
  r = await syncReq(anna, rev, {
    items: [{ id: 'itemSneaky1', title: 'x', project_id: 'projPrive01', created_at: now, updated_at: now + 3 },
      { id: 'itemGeheim1', title: 'overschreven', created_at: now, updated_at: now + 9 }],
    projects: [{ id: 'projBoodsch', name: 'Gekaapt', created_at: now, updated_at: now + 9 }],
  });
  assert.equal(r.accepted, 0);
  assert.equal(r.projects.find(p => p.id === 'projBoodsch').name, 'Boodschappen', 'project teruggezet');
  const a2 = await syncReq(admin, 0);
  assert.equal(a2.items.find(i => i.id === 'itemGeheim1').title, 'Cadeau Anna');
  assert.ok(!a2.items.find(i => i.id === 'itemSneaky1'));

  // Anna verplaatst een item uit de gedeelde lijst naar haar eigen inbox: wordt van haar
  r = await syncReq(anna, r.rev, { items: [{ id: 'itemBrood01', title: 'Brood', project_id: null, created_at: now, updated_at: now + 20 }] });
  assert.equal(r.accepted, 1);
  const a3 = await syncReq(admin, 0);
  assert.ok(!a3.items.find(i => i.id === 'itemBrood01' && !i.deleted && i.project_id === null && i.owner_id !== annaId));

  // delen stoppen: Anna ziet de lijst niet meer
  await call(admin, '/api/projects/projBoodsch/members', 'POST', { user: annaId, on: false });
  r = await syncReq(anna, r.rev);
  assert.deepEqual(r.access, []);
  r = await syncReq(anna, 0);
  assert.deepEqual(r.items.map(i => i.id).sort(), ['itemBrood01', 'itemEigen01']);

  // Anna stopt zelf met een lijst
  await call(admin, '/api/projects/projBoodsch/members', 'POST', { user: annaId, on: true });
  assert.equal((await call(anna, '/api/projects/projBoodsch/members', 'POST', { user: annaId, on: false })).status, 200);
  assert.deepEqual((await syncReq(anna, 0)).access, []);

  // eigen wachtwoord wijzigen
  assert.equal((await call(anna, '/api/me/password', 'POST', { old: 'fout', new: 'nieuwwachtwoord' })).status, 400);
  assert.equal((await call(anna, '/api/me/password', 'POST', { old: 'welkom123', new: 'nieuwwachtwoord' })).status, 200);
  assert.equal(await login('Anna', 'welkom123'), 401);
  const anna2 = await login('Anna', 'nieuwwachtwoord');
  assert.equal(typeof anna2, 'string');
  assert.equal((await call(anna, '/api/me')).status, 200, 'huidige sessie blijft');

  // beheerder: reset en hernoemen
  assert.equal((await call(admin, `/api/users/${annaId}`, 'PUT', { password: 'resetreset', name: 'Annabel' })).status, 200);
  assert.equal((await call(anna2, '/api/me')).status, 401, 'na reset overal uitgelogd');
  const anna3 = await login('Annabel', 'resetreset');
  assert.equal(typeof anna3, 'string');
  assert.equal((await call(admin, '/api/users/u_owner', 'DELETE')).status, 400);

  // verwijderen
  assert.equal((await call(admin, `/api/users/${annaId}`, 'DELETE')).status, 200);
  assert.equal((await call(anna3, '/api/me')).status, 401);
  assert.equal(await login('Annabel', 'resetreset'), 401);
  const users = await call(admin, '/api/users');
  assert.equal(users.users.length, 1);
});
