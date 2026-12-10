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
