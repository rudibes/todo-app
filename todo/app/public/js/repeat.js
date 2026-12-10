// Herhaalregels.
// Opslag als JSON-tekst in item.repeat, bijv.:
//   {"f":"d","i":1}                 elke dag
//   {"f":"w","i":1,"wd":[1,2,3,4,5]} werkdagen
//   {"f":"w","i":2,"wd":[1]}         om de week op maandag
//   {"f":"m","i":1}                 elke maand (zelfde dag)
//   {"f":"y","i":1}                 elk jaar
//   "after": true                   volgende datum rekenen vanaf afvinken i.p.v. vervaldatum
import { ymd, parseYmd, addDays, mondayOf, DAY_NAMES, DAY_SHORT } from './dates.js';

export function parseRule(s) {
  if (!s) return null;
  try {
    const r = typeof s === 'string' ? JSON.parse(s) : s;
    if (!r || !['d', 'w', 'm', 'y'].includes(r.f)) return null;
    const i = Math.max(1, Math.min(365, Number(r.i) || 1));
    const wd = Array.isArray(r.wd) ? [...new Set(r.wd.map(Number).filter(n => n >= 0 && n <= 6))].sort() : [];
    return { f: r.f, i, wd: r.f === 'w' ? wd : [], after: !!r.after };
  } catch { return null; }
}

export const ruleToString = r => (r ? JSON.stringify({ f: r.f, i: r.i, ...(r.wd?.length ? { wd: r.wd } : {}), ...(r.after ? { after: true } : {}) }) : null);

function addMonthsClamped(d, n, day) {
  const y = d.getFullYear(), m = d.getMonth() + n;
  const last = new Date(y, m + 1, 0).getDate();
  return new Date(y, m, Math.min(day, last));
}

// Eén stap vooruit vanaf base (Date).
function step(r, base) {
  switch (r.f) {
    case 'd': return addDays(base, r.i);
    case 'm': return addMonthsClamped(base, r.i, base.getDate());
    case 'y': return addMonthsClamped(base, 12 * r.i, base.getDate());
    case 'w': {
      if (!r.wd.length) return addDays(base, 7 * r.i);
      // eerst: een latere dag in dezelfde week?
      const mon = mondayOf(base);
      for (let k = 1; k < 7; k++) {
        const d = addDays(base, k);
        if (mondayOf(d).getTime() !== mon.getTime()) break;
        if (r.wd.includes(d.getDay())) return d;
      }
      // anders: eerste gekozen dag in de week over i weken
      const nextMon = addDays(mon, 7 * r.i);
      for (let k = 0; k < 7; k++) {
        const d = addDays(nextMon, k);
        if (r.wd.includes(d.getDay())) return d;
      }
      return addDays(base, 7 * r.i);
    }
  }
  return addDays(base, 1);
}

/**
 * Volgende vervaldatum na afvinken.
 * @param rule regel (object of tekst)
 * @param dueYmd huidige vervaldatum of null
 * @param todayYmd vandaag
 */
export function nextDue(rule, dueYmd, todayYmd) {
  const r = parseRule(rule);
  if (!r) return null;
  const today = parseYmd(todayYmd);
  let base = r.after || !dueYmd ? today : parseYmd(dueYmd);
  let d = step(r, base);
  // Achterstallige herhaling: niet een hele achterstand opbouwen, maar door naar vandaag of later.
  let guard = 0;
  while (d < today && guard++ < 1000) d = step(r, d);
  return ymd(d);
}

// Eerste datum voor een nieuwe herhalende taak zonder datum.
export function firstDue(rule, todayYmd) {
  const r = parseRule(rule);
  if (!r) return null;
  const today = parseYmd(todayYmd);
  if (r.f === 'w' && r.wd.length && !r.wd.includes(today.getDay())) {
    for (let k = 1; k <= 7; k++) { const d = addDays(today, k); if (r.wd.includes(d.getDay())) return ymd(d); }
  }
  return todayYmd;
}

const UNIT = { d: ['dag', 'dagen'], w: ['week', 'weken'], m: ['maand', 'maanden'], y: ['jaar', 'jaar'] };

export function describeRule(rule) {
  const r = parseRule(rule);
  if (!r) return '';
  let s;
  const wd = r.wd.join(',');
  if (r.f === 'w' && wd === '1,2,3,4,5' && r.i === 1) s = 'elke werkdag';
  else if (r.f === 'd' && r.i === 1) s = 'elke dag';
  else if (r.f === 'w' && r.i === 1 && r.wd.length === 1) s = `elke ${DAY_NAMES[r.wd[0]]}`;
  else if (r.i === 1) s = r.f === 'y' ? 'elk jaar' : `elke ${UNIT[r.f][0]}`;
  else s = `elke ${r.i} ${UNIT[r.f][1]}`;
  if (r.f === 'w' && r.wd.length && !(wd === '1,2,3,4,5' && r.i === 1) && !(r.i === 1 && r.wd.length === 1)) {
    s += ` (${[1, 2, 3, 4, 5, 6, 0].filter(d => r.wd.includes(d)).map(d => DAY_SHORT[d]).join(', ')})`;
  }
  if (r.after) s += ', na afvinken';
  return s;
}

// Presets voor de keuzelijst
export const PRESETS = [
  { key: 'd', label: 'Elke dag', rule: { f: 'd', i: 1 } },
  { key: 'wd', label: 'Werkdagen (ma–vr)', rule: { f: 'w', i: 1, wd: [1, 2, 3, 4, 5] } },
  { key: 'w', label: 'Elke week', rule: { f: 'w', i: 1 } },
  { key: 'm', label: 'Elke maand', rule: { f: 'm', i: 1 } },
  { key: 'y', label: 'Elk jaar', rule: { f: 'y', i: 1 } },
];
