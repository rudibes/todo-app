import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Store } from '../todo/app/server/db.js';

test('archiveert afgevinkte items na X dagen', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'todo-arch-'));
  const s = new Store(path.join(dir, 't.db'));
  const now = Date.now();
  const day = 86400000;
  s.sync('u_owner', 0, { items: [
    { id: 'oldDone01', title: 'oud', done_at: now - 10 * day, updated_at: now },
    { id: 'newDone01', title: 'nieuw', done_at: now - 2 * day, updated_at: now },
    { id: 'openItem1', title: 'open', updated_at: now },
  ] });
  assert.equal(s.archiveOld(7, now), 1);
  const r = s.sync('u_owner', 0, {});
  const byId = Object.fromEntries(r.items.map(i => [i.id, i]));
  assert.ok(byId.oldDone01.archived_at);
  assert.equal(byId.newDone01.archived_at, null);
  assert.equal(byId.openItem1.archived_at, null);
  s.close();
  fs.rmSync(dir, { recursive: true, force: true });
});

test('herinneringen en ochtendoverzicht', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'todo-rem-'));
  const s = new Store(path.join(dir, 't.db'));
  const now = Date.now();
  s.sync('u_owner', 0, { items: [
    { id: 'remDue001', title: 'Nu', reminder_at: now - 1000, due_date: '2026-12-10', priority: 1, updated_at: now },
    { id: 'remLater1', title: 'Later', reminder_at: now + 3600_000, updated_at: now },
    { id: 'remDone01', title: 'Klaar', reminder_at: now - 1000, done_at: now, updated_at: now },
    { id: 'myDay0001', title: 'Mijn dag', my_day: '2026-12-10', updated_at: now },
    { id: 'overdue01', title: 'Oud', due_date: '2026-12-01', updated_at: now },
  ] });
  const due = s.dueReminders(now);
  assert.deepEqual(due.map(r => r.id), ['remDue001']);
  s.markReminderSent('remDue001', now);
  assert.equal(s.dueReminders(now).length, 0);
  // herinnering verzet naar later en weer verlopen -> opnieuw
  s.sync('u_owner', 0, { items: [{ id: 'remDue001', title: 'Nu', reminder_at: now + 5000, due_date: '2026-12-10', priority: 1, updated_at: now + 10 }] });
  assert.equal(s.dueReminders(now + 6000).length, 1);
  const sum = s.daySummary('u_owner', '2026-12-10');
  assert.equal(sum.total, 3);
  assert.equal(sum.overdue, 1);
  assert.deepEqual(sum.high, ['Nu']);
  s.close();
  fs.rmSync(dir, { recursive: true, force: true });
});
