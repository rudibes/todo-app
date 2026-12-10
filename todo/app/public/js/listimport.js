// Een todo-lijst uit platte tekst (bijv. een mail aan jezelf) omzetten naar taken.
//
// Herkent:
//  - kopjes met een dag:   "10 December donderdag", "19 december"
//  - kopjes met een maand: "Januari 2027:", "Februari / maart 2027", "November 2027"
//  - kopjes met een jaar:  "2029"  (taken als "2029 Juli …" krijgen die maand)
//  - opsommingen (*, •, -, o, ▪, 1.) met inspringing (tabs of spaties)
//  - een opsomming die eindigt op ":" en sub-punten heeft:
//      bovenaan → project, met de sub-punten als losse taken
//      dieper   → taak met de sub-punten als stappen
//  - andere sub-punten → stappen van de taak erboven
//  - een tijd of datum aan het begin: "13:20 Bloeddoneren", "27 dec.: betalen", "26 jan 13:25 Tandarts"
// Bij een dag in de toekomst horen alleen de punten tot de eerste grote witruimte (2+ lege regels)
// bij die dag; wat daarna komt is "ooit" (geen datum).
import { ymd, pad, MONTH_NAMES, MONTH_SHORT } from './dates.js';

const MONTHS = {};
MONTH_NAMES.forEach((n, i) => { MONTHS[n] = i; });
MONTH_SHORT.forEach((n, i) => { MONTHS[n] = i; });
Object.assign(MONTHS, { mar: 2, mrt: 2, sept: 8, oct: 9, may: 4, june: 5, july: 6, march: 2, january: 0, february: 1, october: 9, august: 7 });
const MONTH_RE = `(${Object.keys(MONTHS).sort((a, b) => b.length - a.length).join('|')})\\.?`;
const DAYNAME_RE = '(maandag|dinsdag|woensdag|donderdag|vrijdag|zaterdag|zondag|ma|di|wo|do|vr|za|zo)';

const RE_DAY = new RegExp(`^(?:${DAYNAME_RE}\\s+)?(\\d{1,2})\\s+${MONTH_RE}(?:\\s+(20\\d\\d))?(?:\\s+${DAYNAME_RE})?\\s*:?$`, 'i');
const RE_MONTH = new RegExp(`^${MONTH_RE}(?:\\s*(?:/|-|en|t/m)\\s*${MONTH_RE})*(?:\\s+(20\\d\\d))?\\s*:?$`, 'i');
const RE_YEAR = /^(20\d\d)\s*:?$/;
const RE_BULLET = /^([*•\-–o▪◦·‣■□➢>]|\d{1,2}[.)])(\s+|$)/;
const RE_FILLER = /^[.…·_\-\s]*$/;

// ---- tekst opschonen ----
function cleanText(s) {
  return s
    // "tekst <https://…>" uit Outlook: als de tekst zelf de link is, één keer houden
    .replace(/(\S+)\s*<((?:https?|mailto):[^>\s]+)>/gi, (m, txt, url) => {
      const u = url.replace(/^mailto:/i, '');
      if (txt === u || txt === url || url.startsWith(txt) || decodeURI(url).startsWith(txt)) return txt.startsWith('http') || txt.includes('@') ? txt : url;
      if (/^(link|hier|klik|url)$/i.test(txt)) return url;
      return `${txt} ${url}`;
    })
    .replace(/ /g, ' ')
    .replace(/[ \t]{2,}/g, ' ')
    .trim();
}

const URL_RE = /\b(?:https?:\/\/|www\.)\S+/gi;

// Lange tekst → korte titel + volledige tekst als notitie.
export function splitTitle(text, max = 110) {
  const plain = text.replace(URL_RE, '').replace(/\(\s*(zie|link)?\s*\)/gi, '').replace(/\s*\b(link|zie)\s*$/i, '').replace(/\s{2,}/g, ' ').replace(/[\s(/,:;&-]+$/, '').trim() || text;
  if (plain.length <= max && plain === text) return { title: text, notes: '' };
  if (plain.length <= max) return { title: plain, notes: text };
  let cut = -1;
  for (const sep of [' -> ', ' // ', '. ', '? ', ' – ', ': ', ' (']) {
    const i = plain.indexOf(sep);
    if (i >= 20 && i <= max && (cut < 0 || i < cut)) cut = i + (sep.trim() === '?' ? 1 : 0);
  }
  let title;
  if (cut > 0) title = plain.slice(0, cut).trim();
  else {
    const sp = plain.lastIndexOf(' ', max - 1);
    title = plain.slice(0, sp > 40 ? sp : max - 1).trim() + '…';
  }
  return { title, notes: text };
}

// ---- regels lezen ----
function readLines(text) {
  const out = [];
  for (const raw of text.replace(/\r\n?/g, '\n').split('\n')) {
    const m = raw.match(/^([ \t]*)(.*)$/);
    const ws = m[1];
    let body = m[2].replace(/\s+$/, '');
    // inspringing: tab = 1, 4 spaties = 1 (2 spaties als dat de stijl is)
    const indent = (ws.match(/\t/g) || []).length + Math.floor(ws.replace(/\t/g, '').length / 2) / 2;
    const b = body.match(RE_BULLET);
    let bullet = false;
    if (b && !(b[1] === '-' && /^-\d/.test(body)) && !(b[1] === 'o' && b[2] === '' )) {
      // 'o' alleen als opsommingsteken als er een spatie/tab op volgt
      if (b[1] !== 'o' || /^o[\t ]/.test(body)) {
        bullet = true;
        body = body.slice(b[0].length);
      }
    }
    out.push({ indent, bullet, text: body.trim(), raw });
  }
  return out;
}

function monthIndex(word) { return MONTHS[word.toLowerCase().replace(/\.$/, '')]; }

// ---- hoofdfunctie ----
// Geeft { items: [...], projects: [{ name, header }, …] }.
// item: { title, notes, due_date, due_time, project (naam|null), steps: [{title}], section (kop), line }
export function parseListText(text, { now = new Date() } = {}) {
  const todayStr = ymd(now);
  const lines = readLines(text);
  let year = now.getFullYear();
  let yearSet = false;
  let ctx = { kind: 'none', date: null, label: null, future: false };
  let blanks = 0;
  let detached = false; // na grote witruimte onder een toekomstige dag
  const items = [];
  const stack = []; // { level, node, type: 'project'|'item' }
  const groups = new Map(); // projectnaam → oorspronkelijke kop
  let curProject = null; // { name, level }

  const dateFor = (y, m, d) => `${y}-${pad(m + 1)}-${pad(d)}`;
  const guessYear = m => {
    if (yearSet) return year;
    // zonder jaartal: een maand die al ruim voorbij is, valt volgend jaar
    return m < now.getMonth() - 1 ? now.getFullYear() + 1 : now.getFullYear();
  };
  const setCtx = c => { ctx = c; stack.length = 0; curProject = null; detached = false; blanks = 0; };

  for (let li = 0; li < lines.length; li++) {
    const ln = lines[li];
    const t = ln.text;
    if (!t || (RE_FILLER.test(t) && !/\w/.test(t))) {
      if (!t) blanks++;
      continue;
    }
    // grote witruimte onder een dag in de toekomst: daarna geen datum meer
    if (blanks >= 2 && ctx.kind === 'day' && ctx.future && !detached) {
      detached = true;
      stack.length = 0;
      curProject = null;
    }
    const gap = blanks;
    blanks = 0;

    if (!ln.bullet) {
      let m;
      if ((m = t.match(RE_YEAR))) {
        year = Number(m[1]); yearSet = true;
        setCtx({ kind: 'year', date: `${year}-01-01`, label: String(year), year });
        continue;
      }
      if ((m = t.match(RE_DAY)) && monthIndex(m[3]) != null) {
        const mi = monthIndex(m[3]);
        let y = m[4] ? Number(m[4]) : guessYear(mi);
        const d = Number(m[2]);
        const date = dateFor(y, mi, d);
        if (new Date(y, mi, d).getMonth() !== mi) { /* ongeldige datum: gewoon tekst */ } else {
          setCtx({ kind: 'day', date, label: t.replace(/:$/, ''), future: date > todayStr });
          continue;
        }
      }
      if ((m = t.match(RE_MONTH)) && monthIndex(m[1]) != null) {
        const mi = monthIndex(m[1]);
        const yr = t.match(/(20\d\d)/);
        let y = yr ? Number(yr[1]) : guessYear(mi);
        if (yr) { year = y; yearSet = true; }
        setCtx({ kind: 'month', date: dateFor(y, mi, 1), label: t.replace(/:$/, ''), year: y });
        continue;
      }
    }

    // een gewone regel of opsomming
    const level = ln.bullet ? ln.indent : (gap > 0 || !stack.length ? 0 : ln.indent);
    while (stack.length && stack[stack.length - 1].level >= level) stack.pop();
    if (curProject && level <= curProject.level) curProject = null;

    const raw = cleanText(t);
    if (!raw || RE_FILLER.test(raw)) continue;
    const parent = stack[stack.length - 1];

    // sub-punt van een taak → stap
    if (parent && parent.type === 'item') {
      const root = parent.node;
      root.steps.push({ title: cleanText(raw).replace(/:$/, '') });
      stack.push({ level, node: root, type: 'item' });
      continue;
    }

    // bovenaan en eindigt op ":" en heeft sub-punten → project
    const next = nextContent(lines, li);
    const hasChildren = next && next.bullet && next.indent > level;
    if (/:$/.test(raw) && hasChildren && !parent) {
      const name = projectName(raw);
      curProject = { name, level, header: raw.replace(/:$/, '') };
      groups.set(name, groups.get(name) || curProject.header);
      stack.push({ level, node: null, type: 'project' });
      continue;
    }

    const item = makeItem(raw, { ctx, detached, year, guessYear, dateFor });
    item.project = curProject ? curProject.name : null;
    item.section = detached ? null : ctx.label;
    item.line = li + 1;
    if (/:$/.test(item.title) && hasChildren) item.title = item.title.replace(/:$/, '');
    items.push(item);
    stack.push({ level, node: item, type: 'item' });
  }

  for (const it of items) {
    // stappen netjes maken; een te lange stap wordt ingekort, de volledige tekst komt in de notitie
    const extra = [];
    it.steps = it.steps.filter(s => s.title && !RE_FILLER.test(s.title)).map(s => {
      const sp = splitTitle(s.title, 140);
      if (sp.notes) extra.push(`• ${sp.notes}`);
      return { title: sp.title };
    });
    if (extra.length) it.notes = [it.notes, ...extra].filter(Boolean).join('\n');
  }
  const projects = [...new Set(items.map(i => i.project).filter(Boolean))].map(name => ({ name, header: groups.get(name) || name }));
  return { items, projects };
}

function nextContent(lines, i) {
  for (let j = i + 1; j < lines.length; j++) {
    const t = lines[j].text;
    if (!t || RE_FILLER.test(t)) continue;
    return lines[j];
  }
  return null;
}

function projectName(raw) {
  let s = raw.replace(/:$/, '').trim();
  const cut = s.search(/\s+(–|-|->|\/\/)\s+|,\s/);
  if (cut > 1) s = s.slice(0, cut);
  s = s.replace(/[:\s]+$/, '');
  return s.charAt(0).toUpperCase() + s.slice(1);
}

function makeItem(raw, { ctx, detached, year, guessYear, dateFor }) {
  let text = raw;
  let due_date = detached ? null : ctx.date;
  let due_time = null;
  let m;
  // "2029 Juli …" onder een jaartal-kop
  if ((m = text.match(new RegExp(`^(20\\d\\d)\\s+${MONTH_RE}\\b[:\\s]*`, 'i'))) && monthIndex(m[2]) != null) {
    due_date = dateFor(Number(m[1]), monthIndex(m[2]), 1);
    text = text.slice(m[0].length);
  } else if ((m = text.match(new RegExp(`^(\\d{1,2})(?:\\s*-\\s*\\d{1,2})?\\s+${MONTH_RE}(?:\\s+(20\\d\\d))?(?=[\\s:])(\\s*:\\s*|\\s+(?=\\d{1,2}[:.u]\\d{2}\\b))`, 'i'))) && monthIndex(m[2]) != null) {
    // "27 dec.: …" of "26 jan 13:25 …": alleen met dubbele punt of tijd erachter
    const mi = monthIndex(m[2]);
    const y = m[3] ? Number(m[3]) : (ctx.kind === 'month' || ctx.kind === 'year' ? (ctx.year ?? year) : guessYear(mi));
    const d = Number(m[1]);
    if (new Date(y, mi, d).getMonth() === mi) {
      due_date = dateFor(y, mi, d);
      text = text.slice(m[0].length);
    }
  }
  if ((m = text.match(/^(\d{1,2})[:.u](\d{2})\b\s*:?\s*/)) && Number(m[1]) < 24 && Number(m[2]) < 60) {
    due_time = `${pad(Number(m[1]))}:${m[2]}`;
    text = text.slice(m[0].length);
  }
  text = text.trim() || raw;
  if (text !== raw) text = text.charAt(0).toUpperCase() + text.slice(1);
  const { title, notes } = splitTitle(text);
  return { title, notes, due_date, due_time, project: null, steps: [], section: null };
}

// ---- HTML (uit het klembord) → tekst met inspringing en opsommingstekens ----
// Werkt met een DOM-Node (in de browser).
export function htmlToListText(root) {
  const out = [];
  let line = '';
  const flush = () => { if (line.trim()) out.push(line.replace(/\s+$/, '')); else if (out.length && out[out.length - 1] !== '') out.push(''); line = ''; };
  const BLOCK = /^(P|DIV|H[1-6]|TR|TABLE|BLOCKQUOTE|SECTION|ARTICLE|HEADER|FOOTER|PRE)$/;
  function walk(node, depth) {
    for (const n of node.childNodes) {
      if (n.nodeType === 3) { line += n.nodeValue.replace(/\s+/g, ' '); continue; }
      if (n.nodeType !== 1) continue;
      const tag = n.tagName;
      if (tag === 'STYLE' || tag === 'SCRIPT' || tag === 'HEAD' || tag === 'TITLE') continue;
      if (tag === 'BR') { flush(); continue; }
      if (tag === 'A') {
        const href = n.getAttribute('href') || '';
        const txt = n.textContent.trim();
        line += /^https?:/i.test(href) && txt !== href && !href.startsWith(txt) ? `${txt} <${href}>` : txt;
        continue;
      }
      if (tag === 'UL' || tag === 'OL') { if (line.trim()) flush(); walk(n, depth + 1); continue; }
      if (tag === 'LI') {
        if (line.trim()) flush();
        line = '\t'.repeat(Math.max(0, depth - 1)) + '* ';
        walk(n, depth);
        if (line.trim() && line.trim() !== '*') flush(); else line = '';
        continue;
      }
      if (BLOCK.test(tag)) {
        if (line.trim()) flush();
        // Outlook-lijsten zonder <ul>: <p class=MsoListParagraph style="margin-left:…">· tekst
        const cls = n.getAttribute('class') || '';
        if (/MsoList/i.test(cls)) {
          const ml = parseFloat((n.getAttribute('style') || '').match(/margin-left:\s*([\d.]+)/)?.[1] || '36');
          line = '\t'.repeat(Math.max(0, Math.round(ml / 36) - 1)) + '* ';
          walk(n, depth);
          line = line.replace(/^(\t*\* )[·o§•▪\s]+/, '$1');
          flush();
          continue;
        }
        walk(n, depth);
        flush();
        continue;
      }
      walk(n, depth);
    }
  }
  walk(root, 0);
  flush();
  return out.join('\n').replace(/\n{4,}/g, '\n\n\n').trim();
}
