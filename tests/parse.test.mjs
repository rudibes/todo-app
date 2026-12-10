import test from 'node:test';
import assert from 'node:assert/strict';
import { parseQuick } from '../todo/app/public/js/parse.js';

// Donderdag 10 december 2026
const now = new Date(2026, 11, 10, 9, 0);
const P = s => parseQuick(s, { now, projects: [{ id: 'p_auto01', name: 'Auto' }, { id: 'p_verb01', name: 'Verbouwing keuken' }] });

test('plain text', () => {
  const r = P('Melk kopen');
  assert.equal(r.title, 'Melk kopen');
  assert.equal(r.due_date, null);
  assert.equal(r.priority, null);
});
test('all tokens', () => {
  const r = P('Garage bellen morgen 9:00 !1 #auto');
  assert.equal(r.title, 'Garage bellen');
  assert.equal(r.due_date, '2026-12-11');
  assert.equal(r.due_time, '09:00');
  assert.equal(r.priority, 1);
  assert.equal(r.project.id, 'p_auto01');
});
test('weekday names', () => {
  assert.equal(P('iets vrijdag').due_date, '2026-12-11');
  assert.equal(P('iets donderdag').due_date, '2026-12-17');
  assert.equal(P('iets op vr').due_date, '2026-12-11');
  assert.equal(P('iets op vr').title, 'iets');
  assert.equal(P('bel ma').due_date, null, '"ma" alleen is geen datum');
  assert.equal(P('iets volgende maandag').due_date, '2026-12-14');
  assert.equal(P('iets volgende vrijdag').due_date, '2026-12-18');
});
test('numeric dates', () => {
  assert.equal(P('x 12/12').due_date, '2026-12-12');
  assert.equal(P('x 5-1').due_date, '2027-01-05');
  assert.equal(P('x 1/2/2027').due_date, '2027-02-01');
  assert.equal(P('x 31/2').due_date, null);
  assert.equal(P('x 24 dec').due_date, '2026-12-24');
  assert.equal(P('x 3 januari').due_date, '2027-01-03');
  assert.equal(P('x 3 januari').title, 'x');
});
test('relative', () => {
  assert.equal(P('x over 3 dagen').due_date, '2026-12-13');
  assert.equal(P('x over een week').due_date, '2026-12-17');
  assert.equal(P('x volgende week').due_date, '2026-12-14');
  assert.equal(P('x weekend').due_date, '2026-12-12');
  assert.equal(P('x overmorgen').due_date, '2026-12-12');
  assert.equal(P('x vandaag').due_date, '2026-12-10');
});
test('times', () => {
  assert.equal(P('x om 9').due_time, '09:00');
  assert.equal(P('x om 9').title, 'x');
  assert.equal(P('x 14u30').due_time, '14:30');
  assert.equal(P('x om 14.15 uur').due_time, '14:15');
  assert.equal(P('x 25:00').due_time, null);
});
test('priority', () => {
  assert.equal(P('x !').priority, 1);
  assert.equal(P('x !3').priority, 3);
  assert.equal(P('x !laag').priority, 3);
});
test('projects', () => {
  assert.equal(P('x #verbouwing').project.id, 'p_verb01');
  assert.equal(P('x #verbouwing_keuken').project.id, 'p_verb01');
  assert.equal(P('x #Tuin').newProject, 'Tuin');
  assert.equal(P('x #nieuw_huis').newProject, 'Nieuw huis');
});
test('ignore token', () => {
  const r = parseQuick('Boek lezen morgen', { now, ignore: new Set(['date:morgen']) });
  assert.equal(r.title, 'Boek lezen morgen');
  assert.equal(r.due_date, null);
});
test('op connects to date', () => {
  const r = P('Afspraak tandarts op 12/12');
  assert.equal(r.title, 'Afspraak tandarts');
});

test('labels', () => {
  const r = P('Lamp kopen @thuis @winkel');
  assert.equal(r.title, 'Lamp kopen');
  assert.deepEqual(r.labels, ['thuis', 'winkel']);
  assert.equal(P('mail naar jan@example.nl').labels.length, 0);
});
test('repeat', () => {
  assert.equal(P('x elke dag').repeat, '{"f":"d","i":1}');
  assert.equal(P('x elke werkdag').repeat, '{"f":"w","i":1,"wd":[1,2,3,4,5]}');
  const r = P('Vuilnis buiten zetten elke maandag');
  assert.equal(r.repeat, '{"f":"w","i":1,"wd":[1]}');
  assert.equal(r.due_date, null, 'maandag hoort bij de herhaling');
  assert.equal(r.title, 'Vuilnis buiten zetten');
  assert.equal(P('x elke 2 weken').repeat, '{"f":"w","i":2}');
  assert.equal(P('x maandelijks').repeat, '{"f":"m","i":1}');
  assert.equal(P('x om de week').repeat, '{"f":"w","i":2}');
});
