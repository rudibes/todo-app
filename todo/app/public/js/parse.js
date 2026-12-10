// Slimme invoerregel.
// Voorbeeld: "Garage bellen morgen 9:00 !1 #auto"
//   -> titel "Garage bellen", datum morgen, tijd 09:00, prioriteit hoog, project "auto".
import { ymd, addDays, startOfDay, mondayOf, MONTH_NAMES, MONTH_SHORT, DAY_NAMES, dayLabel } from './dates.js';
import { describeRule, ruleToString } from './repeat.js';

const FULL_DAYS = Object.fromEntries(DAY_NAMES.map((n, i) => [n, i]));
// Korte dagnamen alleen na "op", "volgende", "komende", "a.s." (anders wordt "bel ma" een maandag).
const SHORT_DAYS = { zo: 0, ma: 1, di: 2, wo: 3, do: 4, vr: 5, za: 6, zon: 0, maa: 1, din: 2, woe: 3, don: 4, vrij: 5, zat: 6 };
const DAY_PREFIX = new Set(['op', 'volgende', 'komende', 'a.s.', 'as', 'aanstaande']);
const MONTHS = {};
MONTH_NAMES.forEach((n, i) => { MONTHS[n] = i; });
MONTH_SHORT.forEach((n, i) => { MONTHS[n] = i; });
Object.assign(MONTHS, { mar: 2, mrt: 2, sept: 8, oct: 9 });
const NUMBER_WORDS = { een: 1, één: 1, twee: 2, drie: 3, vier: 4, vijf: 5, zes: 6, zeven: 7, acht: 8, negen: 9, tien: 10 };
const PRIO_LABEL = { 1: 'Hoog', 2: 'Normaal', 3: 'Laag' };

export const normalize = s => s.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[_-]+/g, ' ').replace(/\s+/g, ' ').trim();

function clean(w) { return w.toLowerCase().replace(/[,;!?]+$/, ''); }

function nextWeekday(base, dow) {
  let diff = (dow - base.getDay() + 7) % 7;
  if (diff === 0) diff = 7;
  return addDays(base, diff);
}

function validDate(y, m, d) {
  const x = new Date(y, m, d);
  return x.getFullYear() === y && x.getMonth() === m && x.getDate() === d ? x : null;
}

function futureDayMonth(base, m, d, y) {
  if (y != null) {
    if (y < 100) y += 2000;
    return validDate(y, m, d);
  }
  let x = validDate(base.getFullYear(), m, d);
  if (!x) return null;
  if (x < base) x = validDate(base.getFullYear() + 1, m, d);
  return x;
}

function toNumber(w) {
  if (/^\d{1,3}$/.test(w)) return Number(w);
  return NUMBER_WORDS[w] ?? null;
}

function validTime(h, m) {
  h = Number(h); m = Number(m || 0);
  if (h > 23 || m > 59) return null;
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
}

export function findProject(name, projects) {
  const n = normalize(name);
  if (!n) return null;
  const live = projects.filter(p => !p.deleted);
  const exact = live.find(p => normalize(p.name) === n);
  if (exact) return exact;
  const prefix = live.filter(p => normalize(p.name).startsWith(n));
  if (prefix.length === 1) return prefix[0];
  const nospace = live.filter(p => normalize(p.name).replace(/ /g, '') === n.replace(/ /g, ''));
  return nospace.length === 1 ? nospace[0] : null;
}

/**
 * @param {string} input
 * @param {{projects?: Array, now?: Date, ignore?: Set<string>}} opts
 */
export function parseQuick(input, { projects = [], now = new Date(), ignore = new Set() } = {}) {
  const base = startOfDay(now);
  const words = [];
  const re = /\S+/g;
  let m;
  while ((m = re.exec(input))) words.push({ raw: m[0], lc: clean(m[0]), start: m.index, end: m.index + m[0].length });
  const used = new Array(words.length).fill(false);
  const tokens = [];
  const out = { title: '', due_date: null, due_time: null, priority: null, project: null, newProject: null, labels: [], repeat: null, tokens };

  const span = (i, n) => words.slice(i, i + n).map(w => w.raw).join(' ');
  const free = (i, n) => { for (let k = i; k < i + n; k++) if (k >= words.length || used[k]) return false; return true; };
  const take = (i, n, kind, label) => {
    const key = `${kind}:${span(i, n).toLowerCase()}`;
    if (ignore.has(key)) return false;
    for (let k = i; k < i + n; k++) used[k] = true;
    tokens.push({ kind, label, key, text: span(i, n) });
    return true;
  };
  const setDate = (d, i, n) => {
    if (!d || out.due_date) return false;
    // "op" / "voor" vóór een datum hoort bij de datum.
    let s = i, len = n;
    if (s > 0 && !used[s - 1] && ['op', 'voor', 'per'].includes(words[s - 1].lc)) { s--; len++; }
    if (!take(s, len, 'date', dayLabel(ymd(d), now))) return false;
    out.due_date = ymd(d);
    return true;
  };
  const setTime = (t, i, n) => {
    if (!t || out.due_time) return false;
    let s = i, len = n;
    if (s > 0 && !used[s - 1] && words[s - 1].lc === 'om') { s--; len++; }
    if (!take(s, len, 'time', t.replace(/^0/, ''))) return false;
    out.due_time = t;
    return true;
  };

  for (let i = 0; i < words.length; i++) {
    if (used[i]) continue;
    const w = words[i].lc;
    const w1 = words[i + 1]?.lc;
    const w2 = words[i + 2]?.lc;

    // #project
    if (/^#[^\s#]+$/.test(words[i].raw) && !out.project && !out.newProject) {
      const name = words[i].raw.slice(1).replace(/[,;.]+$/, '');
      const p = findProject(name, projects);
      const raw = name.replace(/_/g, ' ');
      const label = p ? p.name : raw.charAt(0).toUpperCase() + raw.slice(1);
      if (take(i, 1, 'project', p ? label : `Nieuw: ${label}`)) {
        if (p) out.project = p; else out.newProject = label;
      }
      continue;
    }

    // @label (meerdere mogelijk)
    if (/^@[^\s@]+$/.test(words[i].raw)) {
      const name = words[i].raw.slice(1).replace(/[,;.]+$/, '').replace(/_/g, ' ');
      if (name && !out.labels.some(l => l.toLowerCase() === name.toLowerCase()) && take(i, 1, 'label', '@' + name)) out.labels.push(name);
      continue;
    }

    // Herhalen: "elke dag", "elke werkdag", "elke maandag", "elke 2 weken", "dagelijks", "om de week" …
    if (!out.repeat) {
      let rule = null, n = 0;
      const SIMPLE = { dagelijks: { f: 'd', i: 1 }, wekelijks: { f: 'w', i: 1 }, maandelijks: { f: 'm', i: 1 }, jaarlijks: { f: 'y', i: 1 } };
      const UNIT = { dag: 'd', dagen: 'd', week: 'w', weken: 'w', maand: 'm', maanden: 'm', jaar: 'y' };
      if (SIMPLE[w]) { rule = SIMPLE[w]; n = 1; }
      else if ((w === 'elke' || w === 'elk') && w1 != null) {
        if (w1 === 'werkdag' || w1 === 'werkdagen') { rule = { f: 'w', i: 1, wd: [1, 2, 3, 4, 5] }; n = 2; }
        else if (UNIT[w1]) { rule = { f: UNIT[w1], i: 1 }; n = 2; }
        else if (FULL_DAYS[w1] != null || SHORT_DAYS[w1] != null) { rule = { f: 'w', i: 1, wd: [FULL_DAYS[w1] ?? SHORT_DAYS[w1]] }; n = 2; }
        else if (toNumber(w1) != null && w2 != null && UNIT[w2]) { rule = { f: UNIT[w2], i: toNumber(w1) }; n = 3; }
      } else if (w === 'om' && w1 === 'de' && w2 != null && (w2 === 'dag' || w2 === 'week' || w2 === 'maand')) {
        rule = { f: UNIT[w2], i: 2 }; n = 3;
      }
      if (rule && take(i, n, 'repeat', '↻ ' + describeRule(rule))) {
        out.repeat = ruleToString(rule);
        i += n - 1;
        continue;
      }
    }

    // !1 !2 !3 / ! / !! / !hoog / !laag
    const rawLc = words[i].raw.toLowerCase().replace(/[,;]+$/, '');
    if (/^!+(1|2|3|hoog|normaal|laag)?$/.test(rawLc) && out.priority == null) {
      const v = rawLc.replace(/^!+/, '');
      const prio = v === '1' || v === 'hoog' || v === '' ? 1 : v === '3' || v === 'laag' ? 3 : 2;
      if (take(i, 1, 'prio', PRIO_LABEL[prio])) out.priority = prio;
      continue;
    }

    if (!out.due_date) {
      if (w === 'vandaag' && setDate(base, i, 1)) continue;
      if (w === 'morgen' && setDate(addDays(base, 1), i, 1)) continue;
      if (w === 'overmorgen' && setDate(addDays(base, 2), i, 1)) continue;
      if (w === 'gisteren' && setDate(addDays(base, -1), i, 1)) continue;
      if ((w === 'weekend' || (w === 'dit' && w1 === 'weekend'))) {
        const sat = base.getDay() === 6 ? base : base.getDay() === 0 ? base : nextWeekday(base, 6);
        if (setDate(sat, i, w === 'dit' ? 2 : 1)) continue;
      }
      if (w === 'volgende' && w1 === 'week' && setDate(addDays(mondayOf(base), 7), i, 2)) continue;
      if (w === 'volgende' && w1 === 'maand' && setDate(new Date(base.getFullYear(), base.getMonth() + 1, 1), i, 2)) continue;
      // "volgende maandag" / "komende vr"
      if (DAY_PREFIX.has(w) && w1 != null && (FULL_DAYS[w1] != null || SHORT_DAYS[w1] != null)) {
        const dow = FULL_DAYS[w1] ?? SHORT_DAYS[w1];
        let d = nextWeekday(base, dow);
        if (w === 'volgende' && d < addDays(mondayOf(base), 7)) d = addDays(d, 7);
        if (setDate(d, i, 2)) { i++; continue; }
      }
      if (FULL_DAYS[w] != null && setDate(nextWeekday(base, FULL_DAYS[w]), i, 1)) continue;
      // "over 3 dagen", "over een week", "over 2 weken", "over 1 maand"
      if (w === 'over' && w1 != null && w2 != null) {
        const n = toNumber(w1);
        if (n != null) {
          let d = null;
          if (/^dag(en)?$/.test(w2)) d = addDays(base, n);
          else if (/^(week|weken)$/.test(w2)) d = addDays(base, 7 * n);
          else if (/^maand(en)?$/.test(w2)) d = new Date(base.getFullYear(), base.getMonth() + n, base.getDate());
          if (d && setDate(d, i, 3)) { i += 2; continue; }
        }
      }
      // 12/12, 12-12, 12/12/2027, 12-12-27
      const dm = w.match(/^(\d{1,2})[/-](\d{1,2})(?:[/-](\d{2}|\d{4}))?$/);
      if (dm) {
        const d = futureDayMonth(base, Number(dm[2]) - 1, Number(dm[1]), dm[3] ? Number(dm[3]) : null);
        if (setDate(d, i, 1)) continue;
      }
      // 12 dec / 12 december (2027)
      if (/^\d{1,2}$/.test(w) && w1 != null && MONTHS[w1.replace(/\.$/, '')] != null) {
        const y = w2 && /^\d{4}$/.test(w2) ? Number(w2) : null;
        const d = futureDayMonth(base, MONTHS[w1.replace(/\.$/, '')], Number(w), y);
        const n = y != null ? 3 : 2;
        if (setDate(d, i, n)) { i += n - 1; continue; }
      }
    }

    if (!out.due_time) {
      let t = w.match(/^(\d{1,2}):(\d{2})$/);
      if (t && setTime(validTime(t[1], t[2]), i, 1)) continue;
      t = w.match(/^(\d{1,2})u(\d{2})?$/);
      if (t && setTime(validTime(t[1], t[2]), i, 1)) continue;
      // "om 9", "om 9.30", "om 14 uur"
      if (w === 'om' && w1 != null) {
        t = w1.match(/^(\d{1,2})(?:[.:](\d{2}))?$/);
        if (t) {
          const n = w2 === 'uur' ? 3 : 2;
          if (setTime(validTime(t[1], t[2]), i, n)) { i += n - 1; continue; }
        }
      }
    }
  }

  // Tweede ronde: korte dagnaam na "op" (bv. "bel garage op vr").
  if (!out.due_date) {
    for (let i = 1; i < words.length; i++) {
      if (used[i] || used[i - 1]) continue;
      const w = words[i].lc;
      if (SHORT_DAYS[w] != null && DAY_PREFIX.has(words[i - 1].lc)) {
        if (free(i - 1, 2) && setDate(nextWeekday(base, SHORT_DAYS[w]), i, 1)) break;
      }
    }
  }

  out.title = words.filter((_, i) => !used[i]).map(w => w.raw).join(' ').trim();
  return out;
}
