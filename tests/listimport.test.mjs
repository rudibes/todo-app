import test from 'node:test';
import assert from 'node:assert/strict';
import { parseListText, splitTitle } from '../todo/app/public/js/listimport.js';

// Donderdag 10 december 2026
const now = new Date(2026, 11, 10, 9, 0);
const P = t => parseListText(t, { now });

// Verzonnen voorbeeld in dezelfde vorm als een todo-mail aan jezelf (platte tekst uit Outlook).
const MAIL = `10 December donderdag

*\tSchuur opruimen?
*\tBoek terugbrengen



*\tKlusjes:

\t*\tLamp vervangen
\t*\tKast ophangen,

\t\t*\tpluggen kopen
\t\t*\tboor lenen

*\tReactie – doorlopen en checken:

\t*\tPakket ontvangen?
\t*\tOfferte schilder

11 December vrijdag

*\tTerugbetaling ontvangen? zie mail

12 December zaterdag

*\t.....

15 December dinsdag

*\t13:20 Tandarts

16 December woensdag

*\t……

30 December

*\tAbonnement verlengen







*\tGordijnen meten
*\tReactie, anders opvolgen:

\t*\tMail van de buren beantwoorden

*\tKopen:

\t*\tLampjes link <https://example.com/lampjes>
\t*\tFietsbel



2027

Januari 2027:

*\t26 jan 13:25 Afspraak controle
*\tBelasting voorbereiden:

\t*\tJaaropgaven verzamelen

Februari / maart 2027:

*\tAuto onderhoud
*\t27 feb.: Verjaardag oom

2029

*\t2029 Juli Hypotheek rente aanbod?
`;

test('day headers become dates, in order', () => {
  const r = P(MAIL);
  const by = t => r.items.find(i => i.title === t);
  assert.equal(by('Schuur opruimen?').due_date, '2026-12-10');
  assert.equal(by('Boek terugbrengen').due_date, '2026-12-10');
  assert.equal(by('Terugbetaling ontvangen? zie mail').due_date, '2026-12-11');
  assert.equal(by('Abonnement verlengen').due_date, '2026-12-30');
});

test('fillers are skipped and times are read', () => {
  const r = P(MAIL);
  assert.ok(!r.items.some(i => /^[.…]+$/.test(i.title)));
  const t = r.items.find(i => i.title === 'Tandarts');
  assert.equal(t.due_date, '2026-12-15');
  assert.equal(t.due_time, '13:20');
});

test('top-level "Kop:" with sub-items becomes a project; deeper sub-items become steps', () => {
  const r = P(MAIL);
  assert.deepEqual(r.projects.map(p => p.name), ['Klusjes', 'Reactie', 'Kopen', 'Belasting voorbereiden']);
  const lamp = r.items.find(i => i.title === 'Lamp vervangen');
  assert.equal(lamp.project, 'Klusjes');
  assert.equal(lamp.due_date, '2026-12-10');
  const kast = r.items.find(i => i.title.startsWith('Kast ophangen'));
  assert.deepEqual(kast.steps.map(s => s.title), ['pluggen kopen', 'boor lenen']);
  // twee "Reactie"-koppen worden één project
  assert.equal(r.items.filter(i => i.project === 'Reactie').length, 3);
  assert.equal(r.projects.find(p => p.name === 'Reactie').header, 'Reactie – doorlopen en checken');
});

test('after a big gap under a future day, items have no date', () => {
  const r = P(MAIL);
  assert.equal(r.items.find(i => i.title === 'Gordijnen meten').due_date, null);
  assert.equal(r.items.find(i => i.title === 'Mail van de buren beantwoorden').due_date, null);
  assert.equal(r.items.find(i => i.title === 'Fietsbel').project, 'Kopen');
});

test('month and year headers', () => {
  const r = P(MAIL);
  const by = t => r.items.find(i => i.title === t);
  assert.equal(by('Afspraak controle').due_date, '2027-01-26');
  assert.equal(by('Afspraak controle').due_time, '13:25');
  assert.equal(by('Jaaropgaven verzamelen').due_date, '2027-01-01');
  assert.equal(by('Jaaropgaven verzamelen').project, 'Belasting voorbereiden');
  assert.equal(by('Auto onderhoud').due_date, '2027-02-01');
  assert.equal(by('Verjaardag oom').due_date, '2027-02-27');
  assert.equal(by('Hypotheek rente aanbod?').due_date, '2029-07-01');
});

test('links: Outlook "tekst <url>" is cleaned, url kept in notes', () => {
  const r = P(MAIL);
  const l = r.items.find(i => i.title.startsWith('Lampjes'));
  assert.equal(l.title, 'Lampjes');
  assert.match(l.notes, /https:\/\/example\.com\/lampjes/);
});

test('long text gets a short title and full notes', () => {
  const long = 'Kozijnen offerte aanvragen -> glasdikte bepalen en afspraak met leverancier maken, zie email 29 april, verder gaan met exacte offerte inclusief montage en horren';
  const s = splitTitle(long);
  assert.equal(s.title, 'Kozijnen offerte aanvragen');
  assert.equal(s.notes, long);
  assert.deepEqual(splitTitle('Kort'), { title: 'Kort', notes: '' });
});

test('plain lines without bullets and without headers', () => {
  const r = P('Melk kopen\nBrood\n\nGarage bellen');
  assert.deepEqual(r.items.map(i => i.title), ['Melk kopen', 'Brood', 'Garage bellen']);
  assert.ok(r.items.every(i => i.due_date === null));
});

test('month without year in the past rolls to next year', () => {
  const r = P('5 januari\n* Iets doen');
  assert.equal(r.items[0].due_date, '2027-01-05');
});
