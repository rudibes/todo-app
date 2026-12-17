import { data, loadLocal, saveItem, saveProject, saveMany, newItem, newProject, uid, sync, onChange, login, isForeign, personName } from './data.js';
import { parseQuick, normalize } from './parse.js';
import { today, ymd, addDays, parseYmd, mondayOf, dayLabel, longDayLabel, formatTime, pad } from './dates.js';
import { nextDue, firstDue, describeRule } from './repeat.js';
import { refreshPush } from './notify.js';
import { $, esc, short, isDesktop, INGRESS, ICON, projectIcon, toast } from './util.js';
import { sheet, initEditor, openEditor, openProjectMenu, openMenu, isEditing } from './editor.js';
import { loadCachedEvents, refreshEvents, eventsHtml, eventsOn } from './calendar.js';

const ui = {
  route: { view: 'today', id: null },
  qaIgnore: new Set(),
  showDone: false,
  showSuggest: false,
  search: { q: '', status: 'open', prio: new Set(), period: '', project: '', labels: new Set() },
  me: null,
  day: today(),
  sel: null, // Set met geselecteerde ids (selectiemodus)
  projReorder: false,
  showArchived: false,
};

const VIEWS = [
  { key: 'today', hash: 'vandaag', label: 'Vandaag', icon: ICON.today },
  { key: 'upcoming', hash: 'komende', label: 'Komende', icon: ICON.upcoming },
  { key: 'inbox', hash: 'inbox', label: 'Inbox', icon: ICON.inbox },
  { key: 'projects', hash: 'projecten', label: 'Projecten', icon: ICON.projects },
  { key: 'search', hash: 'zoeken', label: 'Zoeken', icon: ICON.search },
];

// ---------- selecties ----------
const live = () => [...data.items.values()].filter(i => !i.deleted);
const isOpen = i => !i.done_at && !i.archived_at;
const inToday = (i, t = today()) => isOpen(i) && ((i.due_date && i.due_date <= t) || i.my_day === t);
const projectsSorted = () => [...data.projects.values()].filter(p => !p.deleted && !p.archived).sort((a, b) => (a.sort - b.sort) || a.name.localeCompare(b.name));
const archivedProjects = () => [...data.projects.values()].filter(p => !p.deleted && p.archived).sort((a, b) => a.name.localeCompare(b.name, 'nl'));
const project = id => { const p = id && data.projects.get(id); return p && !p.deleted ? p : null; };
const projectName = id => project(id)?.name || null;

const byDate = (a, b) => (a.due_date || '9999').localeCompare(b.due_date || '9999') || (a.due_time || '99').localeCompare(b.due_time || '99') || a.priority - b.priority || a.sort - b.sort;
const byPrio = (a, b) => a.priority - b.priority || (a.due_time || '99').localeCompare(b.due_time || '99') || a.sort - b.sort;
const byPrioDate = (a, b) => a.priority - b.priority || (a.due_date || '9999').localeCompare(b.due_date || '9999') || a.sort - b.sort;
const SORTERS = {
  prio: byPrioDate,
  date: byDate,
  manual: (a, b) => a.sort - b.sort,
  alpha: (a, b) => a.title.localeCompare(b.title, 'nl', { sensitivity: 'base' }),
  created: (a, b) => b.created_at - a.created_at,
};

function counts() {
  const t = today();
  let todayN = 0, inboxN = 0;
  const perProject = new Map();
  for (const i of live()) {
    if (!isOpen(i)) continue;
    if (inToday(i, t)) todayN++;
    if (!i.due_date && !i.project_id && i.my_day !== t) inboxN++;
    if (i.project_id) perProject.set(i.project_id, (perProject.get(i.project_id) || 0) + 1);
  }
  return { todayN, inboxN, perProject };
}

const SHARED_GROUP = 'Gedeeld met mij';
const sharedMark = p => (isForeign(p) || (p.members || []).length) ? `<span class="shared-mark" title="${esc(sharedLabel(p))}">👥</span>` : '';
const sharedLabel = p => isForeign(p) ? `Gedeeld door ${personName(p.owner_id)}` : `Gedeeld met ${(p.members || []).map(personName).join(', ')}`;

// Projecten gegroepeerd: eerst zonder groep, dan de groepen in de volgorde van hun eerste project.
// Lijsten die iemand anders met mij deelt staan apart onderaan (die volgorde bepaalt de eigenaar).
function groupedProjects({ withShared = true } = {}) {
  const groups = new Map([['', []]]);
  const shared = [];
  for (const p of projectsSorted()) {
    if (isForeign(p)) { shared.push(p); continue; }
    const g = p.group_name || '';
    if (!groups.has(g)) groups.set(g, []);
    groups.get(g).push(p);
  }
  const out = [...groups.entries()].filter(([, ps]) => ps.length).sort(([a], [b]) => (a === '' ? -1 : b === '' ? 1 : 0));
  if (withShared && shared.length) out.push([SHARED_GROUP, shared.sort((a, b) => a.name.localeCompare(b.name, 'nl', { sensitivity: 'base' }))]);
  return out;
}

// Ingeklapte groepen (per apparaat onthouden).
const collapsed = new Set(JSON.parse(localStorage.getItem('todo-collapsed') || '[]'));
function toggleCollapsed(key) {
  collapsed.has(key) ? collapsed.delete(key) : collapsed.add(key);
  try { localStorage.setItem('todo-collapsed', JSON.stringify([...collapsed])); } catch { /* vol */ }
}

// ---------- routering ----------
function parseRoute() {
  const h = location.hash.replace(/^#\/?/, '');
  const [a, b] = h.split('/');
  if (a === 'project' && b && data.projects.has(b)) return { view: 'project', id: b };
  if (a === 'taak' && b) return { view: 'today', id: null, openItem: b };
  const v = VIEWS.find(x => x.hash === a);
  return { view: v ? v.key : 'today', id: null };
}
function go(hash) { if (location.hash !== hash) location.hash = hash; else render(); }

// ---------- weergave ----------
function itemRow(i, opt = {}) {
  const t = today();
  const meta = [];
  if (opt.showMyDay && i.my_day === t) meta.push(`<span class="m-myday">${ICON.sun}Mijn dag</span>`);
  if (i.due_date && !opt.hideDate) {
    const cls = i.due_date < t && isOpen(i) ? 'overdue' : i.due_date === t ? 'today' : '';
    meta.push(`<span class="m-date ${cls}">${esc(dayLabel(i.due_date))}</span>`);
  }
  if (i.due_time) meta.push(`<span class="m-time">${esc(formatTime(i.due_time))}</span>`);
  if (i.repeat) meta.push(`<span class="m-icon" title="${esc('Herhaalt ' + describeRule(i.repeat))}">${ICON.repeat}</span>`);
  if (i.reminder_at && isOpen(i) && i.reminder_at > Date.now()) {
    const d = new Date(i.reminder_at);
    const label = ymd(d) === t ? `${d.getHours()}:${pad(d.getMinutes())}` : `${dayLabel(ymd(d))} ${d.getHours()}:${pad(d.getMinutes())}`;
    meta.push(`<span class="m-rem">${ICON.bell}${esc(label)}</span>`);
  }
  const steps = i.steps || [];
  if (steps.length) meta.push(`<span class="m-steps${steps.every(s => s.done) ? ' all' : ''}">${ICON.steps}${steps.filter(s => s.done).length}/${steps.length}</span>`);
  const p = project(i.project_id);
  if (p && !opt.hideProject) meta.push(`<span class="m-proj">${projectIcon(p)}${esc(p.name)}</span>`);
  for (const l of i.labels || []) meta.push(`<span class="m-label">@${esc(l)}</span>`);
  if (i.attachments?.length) meta.push(`<span class="m-icon" title="Bijlagen">${ICON.clip}${i.attachments.length}</span>`);
  if (i.notes && i.notes.trim()) meta.push(`<span class="m-icon" title="Heeft een notitie">${ICON.notes}</span>`);
  if (i.archived_at) meta.push('<span class="m-arch">archief</span>');
  const done = !!(i.done_at || i.archived_at);
  return `<li class="item prio-${i.priority}${done ? ' done' : ''}${ui.sel?.has(i.id) ? ' selected' : ''}" data-id="${esc(i.id)}">
    <div class="swipe-bg"><span class="sb-left">Afvinken</span><span class="sb-right">Morgen</span></div>
    <div class="row">
      <button class="check" data-action="toggle" aria-label="${done ? 'Niet afgevinkt maken' : 'Afvinken'}" aria-pressed="${done}"><svg viewBox="0 0 24 24"><path d="M6 12.5l4 4 8-9"/></svg></button>
      <div class="body" data-action="edit" tabindex="0" role="button">
        <div class="title">${esc(i.title)}</div>
        ${meta.length ? `<div class="meta">${meta.join('')}</div>` : ''}
      </div>
      ${opt.suggest ? `<button class="add-today" data-action="add-today" title="Toevoegen aan Mijn dag">${ICON.sun}<span>Vandaag</span></button>` : ''}
      ${opt.drag ? `<button class="handle" aria-label="Verslepen" tabindex="-1">${ICON.handle}</button>` : ''}
    </div>
  </li>`;
}

const list = (items, opt = {}) => `<ul class="items"${opt.drag ? ' data-drag="1"' : ''}>${items.map(i => itemRow(i, opt)).join('')}</ul>`;
const section = (title, items, opt = {}, cls = '') => (items.length
  ? `<section class="group ${cls}"><h2 class="group-title">${title}<span class="group-count">${items.length}</span></h2>${list(items, opt)}</section>`
  : '');
const empty = (title, text) => `<div class="empty"><div class="empty-title">${title}</div><p>${text}</p></div>`;

function doneSection(items, opt = {}) {
  if (!items.length) return '';
  return `<section class="group done-group">
    <button class="done-toggle" data-action="toggle-done">${ui.showDone ? 'Verberg' : 'Toon'} afgevinkt (${items.length})</button>
    ${ui.showDone ? list(items.sort((a, b) => b.done_at - a.done_at), opt) : ''}
  </section>`;
}

function viewToday() {
  const t = today();
  const all = live();
  const overdue = all.filter(i => isOpen(i) && i.due_date && i.due_date < t && i.my_day !== t).sort(byDate);
  const todays = all.filter(i => isOpen(i) && (i.due_date === t || i.my_day === t)).sort(byPrio);
  const startToday = parseYmd(t).getTime();
  const doneToday = all.filter(i => i.done_at && !i.archived_at && i.done_at >= startToday);
  // Suggesties: binnenkort, of belangrijk zonder datum.
  const soon = ymd(addDays(new Date(), 3));
  const suggest = all.filter(i => isOpen(i) && !inToday(i, t) && ((i.due_date && i.due_date <= soon) || (!i.due_date && i.priority === 1)))
    .sort(byPrioDate).slice(0, 20);
  let html = `<p class="date-line">${esc(longDayLabel(t))}</p>`;
  const ev = eventsHtml(t);
  if (ev) html += `<section class="group agenda-group"><h2 class="group-title">Agenda<span class="group-count">${eventsOn(t).length}</span></h2>${ev}</section>`;
  html += section('Achterstallig', overdue, {}, 'overdue-group');
  html += section('Vandaag', todays, { hideDate: true });
  if (!overdue.length && !todays.length && !ev) html += empty('Niets meer voor vandaag', 'Typ hierboven iets nieuws, of kies uit de suggesties.');
  if (suggest.length) {
    html += `<section class="group suggest-group">
      <button class="done-toggle" data-action="toggle-suggest">${ICON.sun}${ui.showSuggest ? 'Verberg' : 'Toon'} suggesties (${suggest.length})</button>
      ${ui.showSuggest ? list(suggest, { suggest: true }) : ''}
    </section>`;
  }
  html += doneSection(doneToday, { hideDate: true });
  return html;
}

function viewUpcoming() {
  const t = today();
  const all = live().filter(i => isOpen(i) && i.due_date);
  const overdue = all.filter(i => i.due_date < t).sort(byDate);
  const horizon = ymd(addDays(new Date(), 14));
  let html = section('Achterstallig', overdue, {}, 'overdue-group');
  const byDay = new Map();
  for (const i of all.filter(i => i.due_date >= t && i.due_date < horizon)) {
    if (!byDay.has(i.due_date)) byDay.set(i.due_date, []);
    byDay.get(i.due_date).push(i);
  }
  for (let n = 0; n < 14; n++) {
    const d = ymd(addDays(new Date(), n));
    const items = (byDay.get(d) || []).sort(byPrio);
    const label = n < 2 ? `${dayLabel(d)} <span class="sub">${esc(longDayLabel(d))}</span>` : esc(longDayLabel(d));
    const ev = eventsHtml(d);
    if (items.length || ev) html += `<section class="group"><h2 class="group-title">${label}${items.length ? `<span class="group-count">${items.length}</span>` : ''}</h2>${ev}${items.length ? list(items, { hideDate: true }) : ''}</section>`;
    else if (n < 7) html += `<section class="group empty-day"><h2 class="group-title">${label}</h2></section>`;
  }
  html += section('Later', all.filter(i => i.due_date >= horizon).sort(byDate));
  return html;
}

function viewInbox() {
  const t = today();
  const items = live().filter(i => isOpen(i) && !i.due_date && !i.project_id && i.my_day !== t).sort((a, b) => a.priority - b.priority || b.created_at - a.created_at);
  if (!items.length) return empty('Inbox is leeg', 'Alles zonder datum en zonder project komt hier terecht. Geef items een dag of een #project om ze in te delen.');
  return `<p class="hint">Zonder datum en zonder project. Tik op een item om het in te delen.</p>` + list(items);
}

function viewProjects() {
  const { perProject } = counts();
  const groups = groupedProjects();
  if (ui.projReorder) return viewProjectsReorder(groupedProjects({ withShared: false }), perProject);
  const row = p => `<li><a class="proj-row" href="#/project/${esc(p.id)}">
      <span class="proj-icon">${projectIcon(p)}</span><span class="proj-name">${esc(p.name)}${sharedMark(p)}</span>
      <span class="proj-count">${perProject.get(p.id) || ''}</span></a></li>`;
  const html = groups.map(([g, ps]) => {
    if (!g) return `<ul class="projects">${ps.map(row).join('')}</ul>`;
    const shut = collapsed.has('g:' + g);
    const n = ps.reduce((k, p) => k + (perProject.get(p.id) || 0), 0);
    return `<button type="button" class="group-title proj-group collapse-btn${shut ? ' shut' : ''}" data-action="collapse" data-key="${esc('g:' + g)}" aria-expanded="${!shut}">
        <span class="chev" aria-hidden="true">▾</span>${esc(g)}<span class="group-count">${ps.length} · ${n} open</span></button>
      ${shut ? '' : `<ul class="projects">${ps.map(row).join('')}</ul>`}`;
  }).join('');
  const arch = archivedProjects();
  const archHtml = arch.length ? `<button type="button" class="group-title proj-group collapse-btn${ui.showArchived ? '' : ' shut'}" data-action="toggle-archived" aria-expanded="${!!ui.showArchived}">
      <span class="chev" aria-hidden="true">▾</span>Gearchiveerd<span class="group-count">${arch.length}</span></button>
      ${ui.showArchived ? `<ul class="projects archived">${arch.map(row).join('')}</ul>` : ''}` : '';
  const tools = groups.length ? `<div class="proj-tools">
      <button type="button" class="secondary small" data-action="proj-reorder">Volgorde en groepen</button>
      ${groups.some(([g]) => g) ? `<button type="button" class="secondary small" data-action="collapse-all">${groups.every(([g]) => !g || collapsed.has('g:' + g)) ? 'Alles uitklappen' : 'Alles inklappen'}</button>` : ''}
    </div>` : '';
  return `${tools}${groups.length ? html : empty('Nog geen projecten', 'Maak er hieronder een, of typ bij een nieuw item #naam.')}${archHtml}
    <form class="new-project" data-form="new-project">
      <input name="name" type="text" placeholder="Nieuw project…" aria-label="Naam nieuw project" maxlength="200">
      <button type="submit" class="secondary">Toevoegen</button>
    </form>`;
}

// Volgorde aanpassen: één lijst met groepskoppen; projecten verslepen (ook naar een andere groep).
function viewProjectsReorder(groups, perProject) {
  const rows = groups.map(([g, ps], gi) => `${g ? `<li class="proj-ghead" data-group="${esc(g)}"><span>${esc(g)}</span>
      <span class="ghead-btns"><button type="button" class="icon-btn small" data-action="group-up" data-group="${esc(g)}" aria-label="Groep ${esc(g)} omhoog"${gi <= 1 ? ' disabled' : ''}>↑</button>
      <button type="button" class="icon-btn small" data-action="group-down" data-group="${esc(g)}" aria-label="Groep ${esc(g)} omlaag"${gi === groups.length - 1 ? ' disabled' : ''}>↓</button></span></li>`
      : '<li class="proj-ghead" data-group=""><span>Zonder groep</span></li>'}
    ${ps.map(p => `<li class="proj-drag" data-id="${esc(p.id)}"><span class="proj-row">
      <span class="proj-icon">${projectIcon(p)}</span><span class="proj-name">${esc(p.name)}${sharedMark(p)}</span>
      <span class="proj-count">${perProject.get(p.id) || ''}</span>
      <button type="button" class="handle" aria-label="${esc(p.name)} verslepen" tabindex="-1">${ICON.handle}</button></span></li>`).join('')}`).join('');
  return `<div class="proj-tools">
      <button type="button" class="primary small" data-action="proj-reorder">Klaar</button>
      <button type="button" class="secondary small" data-action="proj-az">Sorteer A–Z</button>
    </div>
    ${groupedProjects().some(([g]) => g === SHARED_GROUP) ? '<p class="hint">Lijsten die met je gedeeld zijn, staan hier niet: die volgorde bepaalt de eigenaar.</p>' : ''}
    <p class="hint">Sleep aan de puntjes. Sleep je een project onder een andere groepskop, dan komt het in die groep. Een nieuwe groep maak je via <b>Bewerken</b> in het project.</p>
    <ul class="projects reorder" data-drag="project">${groups.some(([g]) => !g) ? '' : '<li class="proj-ghead" data-group=""><span>Zonder groep</span></li>'}${rows}</ul>`;
}

// Projectvolgorde opslaan: alle projecten opnieuw nummeren in de gegeven volgorde.
async function saveProjectOrder(order) {
  for (let k = 0; k < order.length; k++) {
    const { id, group } = order[k];
    const p = data.projects.get(id);
    if (!p) continue;
    const g = group || null;
    if (p.sort !== k + 1 || (p.group_name || null) !== g) await saveProject({ ...p, sort: k + 1, group_name: g });
  }
}
const currentOrder = () => groupedProjects({ withShared: false }).flatMap(([g, ps]) => ps.map(p => ({ id: p.id, group: g })));

async function moveGroup(g, dir) {
  const groups = groupedProjects({ withShared: false });
  const i = groups.findIndex(([x]) => x === g);
  const j = i + dir;
  if (i < 0 || j < 0 || j >= groups.length || !groups[j][0]) return;
  [groups[i], groups[j]] = [groups[j], groups[i]];
  await saveProjectOrder(groups.flatMap(([gg, ps]) => ps.map(p => ({ id: p.id, group: gg }))));
  render();
}

async function sortProjectsAZ() {
  const groups = groupedProjects({ withShared: false });
  await saveProjectOrder(groups.flatMap(([g, ps]) => [...ps].sort((a, b) => a.name.localeCompare(b.name, 'nl', { sensitivity: 'base' })).map(p => ({ id: p.id, group: g }))));
  render();
  toast('Projecten op alfabet gezet (per groep)');
}

function viewProject(id) {
  const p = project(id);
  if (!p) return empty('Project niet gevonden', '');
  const items = live().filter(i => i.project_id === id);
  const mode = p.sort_mode || 'prio';
  const open = items.filter(isOpen).sort(SORTERS[mode] || byPrioDate);
  const done = items.filter(i => i.done_at && !i.archived_at);
  const modeLabel = { prio: 'belangrijkheid', date: 'datum', manual: 'handmatig', alpha: 'alfabet', created: 'nieuwste eerst' }[mode];
  const head = sharedMark(p) ? `<span class="muted small">👥 ${esc(sharedLabel(p))}</span>`
    : p.group_name ? `<span class="muted small">${esc(p.group_name)}</span>` : '<span></span>';
  return `<div class="proj-head">
      ${head}
      <span class="proj-actions"><span class="muted small">Sortering: ${modeLabel}</span>
      <button class="secondary small" data-action="project-menu" data-id="${esc(id)}">${isForeign(p) ? 'Info' : 'Bewerken'}</button></span>
    </div>
    ${open.length ? list(open, { hideProject: true, drag: mode === 'manual' }) : empty('Lijst is leeg', `Typ hierboven om iets aan <b>${esc(p.name)}</b> toe te voegen.`)}
    ${doneSection(done, { hideProject: true })}`;
}

function allLabels() {
  const m = new Map();
  for (const i of live()) for (const l of i.labels || []) m.set(l.toLowerCase(), l);
  return [...m.values()].sort((a, b) => a.localeCompare(b, 'nl'));
}

function viewSearchShell() {
  const s = ui.search;
  const chip = (group, value, label, on) => `<button type="button" class="fchip${on ? ' on' : ''}" data-filter="${group}" data-value="${esc(value)}" aria-pressed="${on}">${esc(label)}</button>`;
  const opts = [...projectsSorted(), ...archivedProjects()].map(p => `<option value="${esc(p.id)}"${s.project === p.id ? ' selected' : ''}>${esc(p.emoji ? p.emoji + ' ' : '')}${esc(p.name)}</option>`).join('');
  const labels = allLabels();
  return `<div class="search">
    <input id="search-input" type="search" placeholder="Zoek in titels, notities, stappen en labels…" value="${esc(s.q)}" aria-label="Zoeken" enterkeyhint="search">
    <div class="filters">
      <div class="fgroup">${chip('status', 'open', 'Open', s.status === 'open')}${chip('status', 'done', 'Afgevinkt', s.status === 'done')}${chip('status', 'archive', 'Archief', s.status === 'archive')}${chip('status', 'all', 'Alles', s.status === 'all')}</div>
      <div class="fgroup">${chip('prio', '1', 'Hoog', s.prio.has(1))}${chip('prio', '2', 'Normaal', s.prio.has(2))}${chip('prio', '3', 'Laag', s.prio.has(3))}</div>
      <div class="fgroup">${chip('period', 'overdue', 'Achterstallig', s.period === 'overdue')}${chip('period', 'today', 'Vandaag', s.period === 'today')}${chip('period', 'week', 'Deze week', s.period === 'week')}${chip('period', 'nodate', 'Zonder datum', s.period === 'nodate')}${chip('period', 'repeat', 'Herhalend', s.period === 'repeat')}${chip('period', 'old', 'Ouder dan 3 mnd', s.period === 'old')}</div>
      ${labels.length ? `<div class="fgroup">${labels.map(l => chip('label', l, '@' + l, s.labels.has(l))).join('')}</div>` : ''}
      <select id="search-project" aria-label="Project">
        <option value="">Alle projecten</option><option value="none"${s.project === 'none' ? ' selected' : ''}>Zonder project</option>${opts}
      </select>
    </div>
    <div id="results"></div>
  </div>`;
}

function searchResults() {
  const s = ui.search;
  const t = today();
  const weekEnd = ymd(addDays(mondayOf(new Date()), 6));
  const oldCut = Date.now() - 90 * 86400_000;
  const terms = normalize(s.q).split(' ').filter(Boolean);
  let items = live().filter(i => {
    if (s.status === 'open' && !isOpen(i)) return false;
    if (s.status === 'done' && !(i.done_at && !i.archived_at)) return false;
    if (s.status === 'archive' && !i.archived_at) return false;
    if (s.prio.size && !s.prio.has(i.priority)) return false;
    if (s.period === 'overdue' && !(i.due_date && i.due_date < t)) return false;
    if (s.period === 'today' && !(i.due_date === t || i.my_day === t)) return false;
    if (s.period === 'week' && !(i.due_date && i.due_date <= weekEnd)) return false;
    if (s.period === 'nodate' && i.due_date) return false;
    if (s.period === 'repeat' && !i.repeat) return false;
    if (s.period === 'old' && !(i.created_at < oldCut)) return false;
    if (s.labels.size && !(i.labels || []).some(l => s.labels.has(l))) return false;
    if (s.project === 'none' && i.project_id) return false;
    if (s.project && s.project !== 'none' && i.project_id !== s.project) return false;
    if (terms.length) {
      const hay = normalize(`${i.title} ${i.notes} ${projectName(i.project_id) || ''} ${(i.labels || []).join(' ')} ${(i.steps || []).map(x => x.title).join(' ')} ${(i.attachments || []).map(a => a.name).join(' ')}`);
      if (!terms.every(w => hay.includes(w))) return false;
    }
    return true;
  });
  items = s.status === 'open' ? items.sort(byDate) : items.sort((a, b) => (b.done_at || b.updated_at) - (a.done_at || a.updated_at));
  const total = items.length;
  const shown = items.slice(0, 300);
  return `<p class="result-count">${total} ${total === 1 ? 'item' : 'items'}${total > 300 ? ' (eerste 300 getoond)' : ''}</p>${shown.length ? list(shown, { showMyDay: true }) : ''}`;
}

function renderNav() {
  const { todayN, inboxN, perProject } = counts();
  const badge = { today: todayN, inbox: inboxN };
  const active = ui.route.view === 'project' ? 'projects' : ui.route.view;
  $('#tabbar').innerHTML = VIEWS.map(v => `<a href="#/${v.hash}" class="tab${active === v.key ? ' active' : ''}" ${active === v.key ? 'aria-current="page"' : ''}>
      <span class="tab-icon">${v.icon}${badge[v.key] ? `<span class="badge">${badge[v.key]}</span>` : ''}</span><span class="tab-label">${v.label}</span></a>`).join('');
  const projLink = p => `<a href="#/project/${esc(p.id)}" class="side-link proj${ui.route.view === 'project' && ui.route.id === p.id ? ' active' : ''}">
      <span class="side-icon">${projectIcon(p)}</span><span class="side-label">${esc(p.name)}</span><span class="side-count">${perProject.get(p.id) || ''}</span></a>`;
  const projects = groupedProjects().map(([g, ps]) => {
    if (!g) return ps.map(projLink).join('');
    const shut = collapsed.has('g:' + g);
    return `<button type="button" class="side-group collapse-btn${shut ? ' shut' : ''}" data-side-collapse="${esc('g:' + g)}" aria-expanded="${!shut}"><span class="chev" aria-hidden="true">▾</span>${esc(g)}</button>${shut ? '' : ps.map(projLink).join('')}`;
  }).join('');
  $('#sidebar').innerHTML = `<div class="brand"><img src="icons/icon-192.png" alt="" width="28" height="28"><span>Todo</span></div>
    <nav class="side-nav">${VIEWS.filter(v => v.key !== 'projects').map(v => `<a href="#/${v.hash}" class="side-link${active === v.key ? ' active' : ''}">
      <span class="side-icon">${v.icon}</span><span class="side-label">${v.label}</span><span class="side-count">${badge[v.key] || ''}</span></a>`).join('')}</nav>
    <div class="side-head"><a href="#/projecten" class="${ui.route.view === 'projects' ? 'active' : ''}">Projecten</a></div>
    <nav class="side-projects">${projects || '<p class="side-empty">Nog geen projecten</p>'}</nav>
    <p class="side-keys">Sneltoetsen: <kbd>N</kbd> nieuw · <kbd>/</kbd> zoeken · <kbd>1</kbd>–<kbd>5</kbd> weergaven</p>`;
}

function renderStatus() {
  const btn = $('#sync-btn');
  let cls = 'ok', text = 'Bijgewerkt';
  if (data.status === 'syncing') { cls = 'busy'; text = 'Bezig…'; }
  else if (data.status === 'offline') {
    cls = 'warn';
    text = navigator.onLine === false ? 'Geen internet' : 'Server onbereikbaar';
    if (data.pending) text += ` · ${data.pending} wachten`;
  }
  else if (data.status === 'error') { cls = 'bad'; text = 'Syncfout'; }
  else if (data.status === 'auth') { cls = 'bad'; text = 'Inloggen'; }
  else if (data.pending) { cls = 'warn'; text = `${data.pending} wachten`; }
  btn.className = `sync ${cls}`;
  btn.querySelector('.sync-text').textContent = text;
  btn.title = data.lastSync ? `Laatst gesynchroniseerd: ${new Date(data.lastSync).toLocaleString('nl-NL')}` : 'Nog niet gesynchroniseerd';
}

function titleFor(r) {
  if (r.view === 'project') { const p = project(r.id); return p ? `${p.emoji ? p.emoji + ' ' : ''}${p.name}` : 'Project'; }
  return VIEWS.find(v => v.key === r.view)?.label || 'Todo';
}

function render() {
  if (drag) return; // niet hertekenen tijdens slepen
  const prev = ui.route;
  ui.route = parseRoute();
  const sameView = prev.view === ui.route.view && prev.id === ui.route.id;
  const main = $('#main');
  document.title = `${titleFor(ui.route)} · Todo`;
  $('#view-title').textContent = titleFor(ui.route);
  $('#back').hidden = ui.route.view !== 'project';
  $('#search-btn').hidden = ui.route.view === 'search';
  renderSelbar();
  document.body.dataset.view = ui.route.view;
  renderNav();
  renderStatus();
  updateChips();

  if (ui.route.openItem) {
    const id = ui.route.openItem;
    history.replaceState(null, '', location.pathname + location.search + '#/vandaag');
    ui.route = { view: 'today', id: null };
    setTimeout(() => { if (data.items.has(id)) openEditor(id); }, 0);
  }

  if (ui.route.view === 'search') {
    if (!sameView || !$('#search-input')) {
      main.innerHTML = viewSearchShell();
      if (isDesktop()) $('#search-input').focus();
    }
    $('#results').innerHTML = searchResults();
    return;
  }
  const scroll = sameView ? window.scrollY : 0;
  if (!sameView) { ui.showDone = false; ui.showSuggest = false; }
  let html = '';
  switch (ui.route.view) {
    case 'today': html = viewToday(); break;
    case 'upcoming': html = viewUpcoming(); break;
    case 'inbox': html = viewInbox(); break;
    case 'projects': html = viewProjects(); break;
    case 'project': html = viewProject(ui.route.id); break;
  }
  main.innerHTML = html;
  window.scrollTo(0, scroll);
}

// ---------- snel invoeren ----------
function qaContext() {
  const v = ui.route.view;
  return {
    date: v === 'today' || v === 'upcoming' ? today() : null,
    project: v === 'project' ? ui.route.id : null,
  };
}

function updateChips() {
  const input = $('#qa-input');
  const val = input.value;
  if (!val.trim()) ui.qaIgnore.clear();
  const r = parseQuick(val, { projects: [...data.projects.values()], ignore: ui.qaIgnore });
  const ctx = qaContext();
  const chips = r.tokens.map(t => `<button type="button" class="chip chip-${t.kind}" data-ignore="${esc(t.key)}" title="Tik om dit niet te herkennen">${esc(t.label)}<span aria-hidden="true">×</span></button>`);
  if (val.trim()) {
    const noPlace = !r.due_date && !r.project && !r.newProject && !r.repeat;
    if (noPlace && ctx.date) chips.push('<span class="chip ghost">Vandaag</span>');
    if (!r.project && !r.newProject && ctx.project) chips.push(`<span class="chip ghost">${esc(projectName(ctx.project) || '')}</span>`);
    if (noPlace && !ctx.date && !ctx.project) chips.push('<span class="chip ghost">Inbox</span>');
  }
  $('#qa-chips').innerHTML = chips.join('') || (document.activeElement === input ? '<span class="qa-help">Tip: <b>morgen</b>, <b>vrijdag</b>, <b>9:00</b>, <b>!1</b>, <b>#project</b>, <b>@label</b>, <b>elke week</b></span>' : '');
}

async function submitQuick() {
  const input = $('#qa-input');
  const r = parseQuick(input.value, { projects: [...data.projects.values()], ignore: ui.qaIgnore });
  if (!r.title) { input.focus(); return; }
  const ctx = qaContext();
  let project_id = r.project ? r.project.id : null;
  if (r.newProject) project_id = (await saveProject(newProject(r.newProject))).id;
  if (!project_id && !r.due_date && ctx.project) project_id = ctx.project;
  let due = r.due_date;
  if (!due && r.repeat) due = firstDue(r.repeat, today());
  if (!due && !project_id && ctx.date) due = ctx.date;
  const item = newItem({ title: r.title, due_date: due, due_time: r.due_time, priority: r.priority || 2, project_id, labels: r.labels, repeat: r.repeat });
  if (project_id && project(project_id)?.sort_mode === 'manual') {
    item.sort = Math.max(0, ...live().filter(i => i.project_id === project_id).map(i => i.sort || 0)) + 1;
  }
  await saveItem(item);
  input.value = '';
  ui.qaIgnore.clear();
  updateChips();
  input.focus();
  const where = project_id ? projectName(project_id) : due ? dayLabel(due) : 'Inbox';
  toast(`Toegevoegd · ${where}`, async () => { await saveItem({ ...item, deleted: true }); });
}

function openQuickAdd(prefill) {
  document.body.classList.add('qa-open');
  const input = $('#qa-input');
  if (prefill != null) input.value = prefill;
  input.focus();
  updateChips();
}
function closeQuickAdd() {
  document.body.classList.remove('qa-open');
  $('#qa-input').blur();
}

// ---------- acties ----------
async function toggleDone(id, rowEl) {
  const it = data.items.get(id);
  if (!it) return;
  const prev = { ...it };
  const completing = !(it.done_at || it.archived_at);
  if (completing && rowEl) {
    rowEl.classList.add('completing');
    await new Promise(r => setTimeout(r, 280));
  }
  if (completing && it.repeat) {
    // Herhalende taak: deze afvinken en de volgende aanmaken.
    const due = nextDue(it.repeat, it.due_date, today());
    const shift = it.due_date && it.reminder_at ? (parseYmd(due) - parseYmd(it.due_date)) : 0;
    const { id: _old, ...rest } = it;
    const next = await saveItem(newItem({
      ...rest, due_date: due, done_at: null, archived_at: null, my_day: null,
      reminder_at: it.reminder_at && shift ? it.reminder_at + shift : null,
      steps: (it.steps || []).map(s => ({ ...s, done: false })),
      created_at: Date.now(), updated_at: Date.now(),
    }));
    const doneRow = await saveItem({ ...it, done_at: Date.now(), archived_at: null, repeat: null });
    toast(`Afgevinkt · volgende: ${dayLabel(due)}`, async () => {
      await saveItem({ ...next, deleted: true });
      await saveItem({ ...prev, updated_at: doneRow.updated_at });
    });
    return;
  }
  const next = await saveItem({ ...it, done_at: completing ? Date.now() : null, archived_at: null });
  if (completing) toast(`Afgevinkt · ${short(it.title, 30)}`, () => saveItem({ ...prev, updated_at: next.updated_at }));
}

async function moveTomorrow(id) {
  const it = data.items.get(id);
  if (!it) return;
  const prev = { ...it };
  const next = await saveItem({ ...it, due_date: ymd(addDays(new Date(), 1)), my_day: null });
  toast(`Naar morgen · ${short(it.title, 30)}`, () => saveItem({ ...prev, updated_at: next.updated_at }));
}

async function addToMyDay(id) {
  const it = data.items.get(id);
  if (!it) return;
  const prev = { ...it };
  const next = await saveItem({ ...it, my_day: today() });
  toast(`In Mijn dag · ${short(it.title, 30)}`, () => saveItem({ ...prev, updated_at: next.updated_at }));
}

// ---------- meerdere selecteren ----------
function startSelect(id) {
  ui.sel = new Set(id ? [id] : []);
  document.body.classList.add('selecting');
  closeQuickAdd();
  render();
}
function endSelect() {
  ui.sel = null;
  document.body.classList.remove('selecting');
  render();
}
function toggleSel(id) {
  if (!ui.sel) return;
  ui.sel.has(id) ? ui.sel.delete(id) : ui.sel.add(id);
  main.querySelectorAll(`.item[data-id="${CSS.escape(id)}"]`).forEach(el => el.classList.toggle('selected', ui.sel.has(id)));
  renderSelbar();
}
function renderSelbar() {
  const bar = $('#selbar');
  if (!ui.sel) { bar.hidden = true; return; }
  const n = ui.sel.size;
  if (bar.hidden || !bar.firstElementChild) {
    bar.innerHTML = `<div class="sel-top">
        <button type="button" class="icon-btn" data-sel="close" aria-label="Selecteren stoppen">${ICON.x}</button>
        <span class="sel-count"></span>
        <button type="button" class="secondary small" data-sel="all">Alles</button>
      </div>
      <div class="sel-actions">
        <button type="button" data-sel="today">${ICON.today}<span>Vandaag</span></button>
        <button type="button" data-sel="tomorrow">${ICON.upcoming}<span>Morgen</span></button>
        <button type="button" data-sel="date"><span class="sel-ic">📅</span><span>Datum…</span></button>
        <button type="button" data-sel="nodate"><span class="sel-ic">∅</span><span>Geen datum</span></button>
        <button type="button" data-sel="project">${ICON.folder}<span>Project…</span></button>
        <button type="button" data-sel="prio"><span class="sel-ic">!</span><span>Belang…</span></button>
        <button type="button" data-sel="done"><span class="sel-ic">✓</span><span>Afvinken</span></button>
        <button type="button" data-sel="delete" class="danger-text"><span class="sel-ic">🗑</span><span>Verwijderen</span></button>
      </div>
      <input type="date" id="sel-date" tabindex="-1" aria-hidden="true">`;
  }
  bar.hidden = false;
  bar.querySelector('.sel-count').textContent = n ? `${n} geselecteerd` : 'Tik op taken om te selecteren';
  bar.querySelectorAll('.sel-actions button').forEach(b => { b.disabled = !n; });
}

const selectedItems = () => [...(ui.sel || [])].map(id => data.items.get(id)).filter(i => i && !i.deleted);

async function bulkApply(label, change) {
  const items = selectedItems();
  if (!items.length) return;
  const prev = items.map(i => ({ ...i }));
  await saveMany(items.map(i => ({ ...i, ...change(i) })));
  endSelect();
  toast(`${label} · ${items.length} ${items.length === 1 ? 'taak' : 'taken'}`, () => saveMany(prev.map(p => ({ ...p }))));
}

async function bulkComplete() {
  const items = selectedItems().filter(isOpen);
  if (!items.length) { endSelect(); return; }
  const prev = items.map(i => ({ ...i }));
  const out = [], created = [];
  const now = Date.now();
  for (const it of items) {
    if (it.repeat) {
      const due = nextDue(it.repeat, it.due_date, today());
      const { id: _old, ...rest } = it;
      const next = newItem({ ...rest, due_date: due, done_at: null, archived_at: null, my_day: null, reminder_at: null,
        steps: (it.steps || []).map(st => ({ ...st, done: false })), created_at: now, updated_at: now });
      created.push(next);
      out.push(next, { ...it, done_at: now, repeat: null });
    } else out.push({ ...it, done_at: now });
  }
  await saveMany(out);
  endSelect();
  toast(`Afgevinkt · ${items.length}`, () => saveMany([...prev.map(p => ({ ...p })), ...created.map(c => ({ ...c, deleted: true }))]));
}

function pickSheet(title, options, onPick) {
  sheet.innerHTML = `<form class="editor menu" method="dialog"><div class="sheet-handle" aria-hidden="true"></div><h2>${esc(title)}</h2>
    <div class="menu-list pick-list">${options.map((o, k) => `<button type="button" data-k="${k}">${o.html}</button>`).join('')}</div>
    <div class="ed-footer"><span></span><span></span><button type="submit" class="secondary">Annuleren</button></div></form>`;
  sheet.showModal();
  sheet.querySelector('.pick-list').addEventListener('click', e => {
    const b = e.target.closest('[data-k]');
    if (!b) return;
    sheet.close();
    onPick(options[Number(b.dataset.k)].value);
  });
}

$('#selbar').addEventListener('click', async e => {
  const b = e.target.closest('[data-sel]');
  if (!b || b.disabled) return;
  const t = today();
  switch (b.dataset.sel) {
    case 'close': endSelect(); break;
    case 'all': {
      const ids = [...main.querySelectorAll('.item[data-id]')].map(el => el.dataset.id);
      const all = ids.every(id => ui.sel.has(id));
      ids.forEach(id => (all ? ui.sel.delete(id) : ui.sel.add(id)));
      render();
      break;
    }
    case 'today': bulkApply('Naar vandaag', () => ({ due_date: t })); break;
    case 'tomorrow': bulkApply('Naar morgen', () => ({ due_date: ymd(addDays(new Date(), 1)), my_day: null })); break;
    case 'nodate': bulkApply('Datum weggehaald', () => ({ due_date: null, due_time: null, my_day: null })); break;
    case 'date': {
      const inp = $('#sel-date');
      inp.value = t;
      inp.onchange = () => { if (inp.value) bulkApply(`Naar ${dayLabel(inp.value)}`, () => ({ due_date: inp.value, my_day: null })); };
      try { inp.showPicker(); } catch { inp.focus(); inp.click(); }
      break;
    }
    case 'project': {
      const opts = [{ html: `${ICON.inbox}<span>Geen project (Inbox)</span>`, value: null },
        ...groupedProjects().flatMap(([g, ps]) => ps.map(p => ({ html: `${projectIcon(p)}<span>${esc(p.name)}${g ? ` <span class="muted small">· ${esc(g)}</span>` : ''}</span>`, value: p.id })))];
      pickSheet('Naar project', opts, v => bulkApply(v ? `Naar ${projectName(v)}` : 'Naar Inbox', () => ({ project_id: v })));
      break;
    }
    case 'prio':
      pickSheet('Belangrijkheid', [{ html: 'Hoog (!1)', value: 1 }, { html: 'Normaal', value: 2 }, { html: 'Laag (!3)', value: 3 }],
        v => bulkApply(['', 'Hoog', 'Normaal', 'Laag'][v], () => ({ priority: v })));
      break;
    case 'done': bulkComplete(); break;
    case 'delete': {
      const n = ui.sel.size;
      if (!confirm(`${n} ${n === 1 ? 'taak' : 'taken'} verwijderen?`)) return;
      bulkApply('Verwijderd', () => ({ deleted: true }));
      break;
    }
  }
});

// ---------- inloggen ----------
function showLogin() {
  const el = $('#login');
  if (!el.hidden) return;
  el.hidden = false;
  ($('#login-name').value ? $('#login-pw') : $('#login-name')).focus();
}
$('#login-form').addEventListener('submit', async e => {
  e.preventDefault();
  const err = $('#login-error');
  err.hidden = true;
  try {
    await login($('#login-name').value.trim(), $('#login-pw').value);
    $('#login').hidden = true;
    $('#login-pw').value = '';
    await sync();
    loadMe();
  } catch (ex) {
    err.textContent = ex.message;
    err.hidden = false;
  }
});

async function loadMe() {
  try {
    const r = await fetch('api/me', { credentials: 'same-origin' });
    if (r.ok) ui.me = await r.json();
  } catch { /* offline */ }
}

// ---------- vegen (telefoon) ----------
let sw = null;
let suppressClick = false;
const SWIPE_AT = 90;
const main = $('#main');
// lang indrukken: selectiemodus
let press = null;
main.addEventListener('pointerdown', e => {
  if (drag || (e.pointerType === 'mouse' && e.button !== 0)) return;
  const li = e.target.closest('.item');
  if (!li || e.target.closest('.handle')) return;
  clearTimeout(press?.timer);
  press = { x: e.clientX, y: e.clientY, id: e.pointerId, timer: setTimeout(() => {
    press = null;
    sw = null;
    suppressClick = true;
    setTimeout(() => { suppressClick = false; }, 400);
    navigator.vibrate?.(15);
    if (!ui.sel) startSelect(li.dataset.id); else toggleSel(li.dataset.id);
  }, 500) };
});
main.addEventListener('pointermove', e => {
  if (press && e.pointerId === press.id && Math.hypot(e.clientX - press.x, e.clientY - press.y) > 8) { clearTimeout(press.timer); press = null; }
});
['pointerup', 'pointercancel'].forEach(t => main.addEventListener(t, () => { clearTimeout(press?.timer); press = null; }));
main.addEventListener('contextmenu', e => {
  const li = e.target.closest('.item');
  if (!li) return;
  e.preventDefault();
  if (!ui.sel) startSelect(li.dataset.id);
});

main.addEventListener('pointerdown', e => {
  if (e.pointerType === 'mouse' || drag || ui.sel) return;
  const li = e.target.closest('.item');
  if (!li || e.target.closest('.check, .handle, .add-today')) return;
  sw = { li, row: li.querySelector('.row'), x: e.clientX, y: e.clientY, dx: 0, active: false, id: e.pointerId };
});
main.addEventListener('pointermove', e => {
  if (!sw || e.pointerId !== sw.id) return;
  const dx = e.clientX - sw.x, dy = e.clientY - sw.y;
  if (!sw.active) {
    if (Math.abs(dy) > 10 && Math.abs(dy) > Math.abs(dx)) { sw = null; return; }
    if (Math.abs(dx) > 14) {
      sw.active = true;
      sw.li.classList.add('swiping');
      try { sw.li.setPointerCapture(e.pointerId); } catch { /* ok */ }
    } else return;
  }
  sw.dx = dx;
  sw.row.style.transform = `translateX(${dx}px)`;
  sw.li.dataset.dir = dx > 0 ? 'right' : 'left';
  sw.li.classList.toggle('armed', Math.abs(dx) > SWIPE_AT);
});
function endSwipe(e) {
  if (!sw || e.pointerId !== sw.id) return;
  const { li, row, dx, active } = sw;
  sw = null;
  if (!active) return;
  suppressClick = true;
  setTimeout(() => { suppressClick = false; }, 50);
  li.classList.remove('swiping', 'armed');
  const id = li.dataset.id;
  if (dx > SWIPE_AT) { row.style.transform = 'translateX(100%)'; toggleDone(id); }
  else if (dx < -SWIPE_AT) { row.style.transform = 'translateX(-100%)'; setTimeout(() => moveTomorrow(id), 150); }
  else row.style.transform = '';
}
main.addEventListener('pointerup', endSwipe);
main.addEventListener('pointercancel', endSwipe);

// ---------- slepen om te ordenen (handmatige sortering) ----------
let drag = null;
main.addEventListener('pointerdown', e => {
  const h = e.target.closest('.handle');
  if (!h || ui.sel) return;
  e.preventDefault();
  const li = h.closest('.item, .proj-drag');
  const ul = li.parentElement;
  const r = li.getBoundingClientRect();
  drag = { li, ul, id: e.pointerId, grab: e.clientY - r.top };
  li.classList.add('dragging');
  try { h.setPointerCapture(e.pointerId); } catch { /* ok */ }
});
// Op document luisteren: bij het verplaatsen in de lijst raakt het element de "pointer capture" kwijt.
document.addEventListener('pointermove', e => {
  if (!drag || e.pointerId !== drag.id) return;
  e.preventDefault();
  const { li, ul } = drag;
  const y = e.clientY;
  const others = [...ul.children].filter(x => x !== li);
  let before = null;
  for (const o of others) {
    const r = o.getBoundingClientRect();
    if (y < r.top + r.height / 2) { before = o; break; }
  }
  if (before !== li.nextElementSibling || (!before && ul.lastElementChild !== li)) ul.insertBefore(li, before);
  li.style.transform = '';
  const natural = li.getBoundingClientRect().top;
  li.style.transform = `translateY(${y - drag.grab - natural}px)`;
});
async function endDrag(e) {
  if (!drag || e.pointerId !== drag.id) return;
  const { li, ul } = drag;
  drag = null;
  li.classList.remove('dragging');
  li.style.transform = '';
  if (ul.dataset.drag === 'project') {
    // groep = de laatste groepskop boven het project
    let group = '';
    const order = [];
    for (const el of ul.children) {
      if (el.classList.contains('proj-ghead')) group = el.dataset.group;
      else if (el.dataset.id) order.push({ id: el.dataset.id, group });
    }
    const before = JSON.stringify(currentOrder());
    if (JSON.stringify(order) !== before) await saveProjectOrder(order);
    return render();
  }
  const ids = [...ul.children].map(x => x.dataset.id);
  const idx = ids.indexOf(li.dataset.id);
  const get = id => data.items.get(id);
  const prev = idx > 0 ? get(ids[idx - 1]) : null;
  const next = idx < ids.length - 1 ? get(ids[idx + 1]) : null;
  const me = get(li.dataset.id);
  let s;
  if (prev && next) s = (prev.sort + next.sort) / 2;
  else if (prev) s = prev.sort + 1;
  else if (next) s = next.sort - 1;
  else return render();
  if ((prev && Math.abs(s - prev.sort) < 1e-6) || (next && Math.abs(s - next.sort) < 1e-6)) {
    // te weinig ruimte: hele lijst opnieuw nummeren
    for (let k = 0; k < ids.length; k++) { const it = get(ids[k]); if (it.sort !== k + 1) await saveItem({ ...it, sort: k + 1 }); }
  } else if (me.sort !== s) {
    await saveItem({ ...me, sort: s });
  }
  render();
}
document.addEventListener('pointerup', endDrag);
document.addEventListener('pointercancel', endDrag);

// ---------- klikken in de lijst ----------
main.addEventListener('click', e => {
  if (suppressClick) { e.preventDefault(); return; }
  if (ui.sel) {
    const li = e.target.closest('.item');
    if (li) { e.preventDefault(); toggleSel(li.dataset.id); return; }
  }
  const a = e.target.closest('[data-action]');
  if (a) {
    const li = a.closest('.item');
    switch (a.dataset.action) {
      case 'collapse': toggleCollapsed(a.dataset.key); render(); return;
      case 'collapse-all': {
        const gs = groupedProjects().map(([g]) => g).filter(Boolean);
        const allShut = gs.every(g => collapsed.has('g:' + g));
        for (const g of gs) if (allShut === collapsed.has('g:' + g)) toggleCollapsed('g:' + g);
        render(); return;
      }
      case 'toggle-archived': ui.showArchived = !ui.showArchived; render(); return;
      case 'proj-reorder': ui.projReorder = !ui.projReorder; render(); return;
      case 'proj-az': sortProjectsAZ(); return;
      case 'group-up': moveGroup(a.dataset.group, -1); return;
      case 'group-down': moveGroup(a.dataset.group, 1); return;
      case 'toggle': toggleDone(li.dataset.id, li); return;
      case 'edit': openEditor(li.dataset.id); return;
      case 'add-today': addToMyDay(li.dataset.id); return;
      case 'toggle-done': ui.showDone = !ui.showDone; render(); return;
      case 'toggle-suggest': ui.showSuggest = !ui.showSuggest; render(); return;
      case 'project-menu': openProjectMenu(a.dataset.id); return;
    }
  }
  const f = e.target.closest('[data-filter]');
  if (f) {
    const s = ui.search, { filter, value } = f.dataset;
    if (filter === 'status') s.status = value;
    if (filter === 'prio') { const n = Number(value); s.prio.has(n) ? s.prio.delete(n) : s.prio.add(n); }
    if (filter === 'period') s.period = s.period === value ? '' : value;
    if (filter === 'label') s.labels.has(value) ? s.labels.delete(value) : s.labels.add(value);
    main.innerHTML = viewSearchShell();
    $('#results').innerHTML = searchResults();
  }
});
main.addEventListener('keydown', e => {
  if (e.key === 'Enter' && e.target.matches('.body[data-action="edit"]')) openEditor(e.target.closest('.item').dataset.id);
});
main.addEventListener('input', e => {
  if (e.target.id === 'search-input') { ui.search.q = e.target.value; $('#results').innerHTML = searchResults(); }
});
main.addEventListener('change', e => {
  if (e.target.id === 'search-project') { ui.search.project = e.target.value; $('#results').innerHTML = searchResults(); }
});
main.addEventListener('submit', async e => {
  const form = e.target.closest('[data-form="new-project"]');
  if (!form) return;
  e.preventDefault();
  const name = form.name.value.trim();
  if (!name) return;
  await saveProject(newProject(name));
  form.name.value = '';
});

// ---------- overige knoppen ----------
$('#quickadd').addEventListener('submit', e => { e.preventDefault(); submitQuick(); });
$('#qa-input').addEventListener('input', updateChips);
$('#qa-input').addEventListener('focus', updateChips);
$('#qa-input').addEventListener('blur', () => setTimeout(updateChips, 150));
$('#qa-input').addEventListener('keydown', e => { if (e.key === 'Escape') { e.target.value = ''; closeQuickAdd(); updateChips(); } });
$('#qa-chips').addEventListener('mousedown', e => e.preventDefault());
$('#qa-chips').addEventListener('click', e => {
  const c = e.target.closest('[data-ignore]');
  if (!c) return;
  ui.qaIgnore.add(c.dataset.ignore);
  updateChips();
  $('#qa-input').focus();
});
$('#qa-close').addEventListener('click', closeQuickAdd);
$('#qa-backdrop').addEventListener('click', closeQuickAdd);
$('#fab').addEventListener('click', () => openQuickAdd());
$('#menu-btn').addEventListener('click', openMenu);
$('#search-btn').addEventListener('click', () => {
  ui.search.project = ui.route.view === 'project' ? ui.route.id : '';
  if (ui.route.view === 'project') ui.search.status = 'open';
  go('#/zoeken');
  setTimeout(() => $('#search-input')?.focus(), 0);
});
$('#sidebar').addEventListener('click', e => {
  const b = e.target.closest('[data-side-collapse]');
  if (b) { toggleCollapsed(b.dataset.sideCollapse); renderNav(); }
});
$('#sync-btn').addEventListener('click', async () => {
  if (data.status === 'auth') return showLogin();
  await sync();
  if (data.status === 'offline') showOfflineHelp();
});

// Uitleg als de server niet te bereiken is (meestal: Tailscale staat uit).
function showOfflineHelp() {
  const noNet = navigator.onLine === false;
  const steps = noNet
    ? '<p>Je telefoon of laptop heeft geen internet. Zet wifi of mobiele data aan.</p>'
    : INGRESS
      ? '<p>Home Assistant is niet te bereiken. Controleer of je thuis bent of verbinding hebt met Home Assistant.</p>'
      : `<p>Je hebt internet, maar de todo-server thuis is niet te bereiken. Meestal staat <b>Tailscale</b> uit.</p>
        <ol>
          <li>Open de <b>Tailscale</b>-app en tik op <b>Connect</b>. Vraagt hij om in te loggen, log dan in met hetzelfde account.</li>
          <li>Kom terug en tik op <b>Opnieuw proberen</b>.</li>
        </ol>
        <p class="muted small">Zodat het niet steeds gebeurt (Android): Instellingen → Netwerk en internet → VPN → tandwiel bij Tailscale → <b>Altijd-aan VPN</b>. En bij Apps → Tailscale → Batterij → <b>Onbeperkt</b>.</p>`;
  sheet.innerHTML = `<form class="editor" method="dialog">
    <div class="sheet-handle" aria-hidden="true"></div>
    <h2>${noNet ? 'Geen internet' : 'Server niet bereikbaar'}</h2>
    ${steps}
    <p class="muted small">Je kunt gewoon doorwerken. ${data.pending ? `${data.pending} wijziging(en) wachten en worden` : 'Wijzigingen worden'} verstuurd zodra er weer verbinding is.</p>
    <div class="ed-footer"><button type="submit" class="secondary">Sluiten</button><span></span><button type="button" class="primary" id="off-retry">Opnieuw proberen</button></div>
  </form>`;
  sheet.showModal();
  sheet.querySelector('#off-retry').onclick = async e => {
    e.target.disabled = true;
    e.target.textContent = 'Bezig…';
    await sync();
    if (data.status === 'offline') { e.target.disabled = false; e.target.textContent = 'Lukt nog niet · opnieuw'; return; }
    sheet.close();
    toast('Weer verbonden');
  };
}

document.addEventListener('keydown', e => {
  const typing = e.target.closest('input, textarea, select, [contenteditable]') || sheet.open;
  if (typing || e.ctrlKey || e.metaKey || e.altKey) {
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') { e.preventDefault(); go('#/zoeken'); setTimeout(() => $('#search-input')?.focus(), 0); }
    return;
  }
  if (e.key === 'Escape' && ui.sel) { endSelect(); return; }
  if (e.key === 'n' || e.key === 'N') { e.preventDefault(); openQuickAdd(); }
  else if (e.key === '/') { e.preventDefault(); go('#/zoeken'); setTimeout(() => $('#search-input')?.focus(), 0); }
  else if (/^[1-5]$/.test(e.key)) go(`#/${VIEWS[Number(e.key) - 1].hash}`);
});

window.addEventListener('hashchange', () => {
  closeQuickAdd();
  if (ui.sel) { ui.sel = null; document.body.classList.remove('selecting'); }
  if (parseRoute().view !== 'projects') ui.projReorder = false;
  render();
  if (!data.lastSync || Date.now() - data.lastSync > 10_000) sync();
  updateEvents();
});
// Agenda bijwerken (hooguit eens per 2 minuten, of meteen met force).
async function updateEvents(force = false) {
  if (data.status === 'auth') return;
  if (await refreshEvents(force)) { if (!isEditing() && !sheet.open) render(); }
}
onChange(what => {
  if (what === 'status') renderStatus();
  else if (!isEditing()) render();
  else { renderNav(); renderStatus(); }
  if (data.status === 'auth') showLogin();
});

document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') { checkDay(); sync(); updateEvents(); } });
window.addEventListener('online', () => sync());
setInterval(() => { if (document.visibilityState === 'visible') { sync(); updateEvents(); } }, 60_000);
function checkDay() { if (ui.day !== today()) { ui.day = today(); render(); } }
setInterval(checkDay, 60_000);

initEditor({ render, toggleDone, go, showLogin, me: () => ui.me, updateEvents, startSelect: () => startSelect() });

// ---------- opstarten ----------
async function start() {
  loadCachedEvents();
  await loadLocal();
  render();

  // Vanuit snelkoppeling of "Delen" in Android
  const params = new URLSearchParams(location.search);
  if (['add', 'title', 'text', 'url'].some(k => params.has(k))) {
    const shared = [params.get('title'), params.get('text'), params.get('url')].filter(Boolean).join(' ').trim();
    history.replaceState(null, '', location.pathname + location.hash);
    openQuickAdd(shared || undefined);
  }

  await sync();
  if (data.status !== 'auth') { loadMe(); updateEvents(true); }

  if ('serviceWorker' in navigator && window.isSecureContext && !INGRESS) {
    const hadController = !!navigator.serviceWorker.controller;
    navigator.serviceWorker.register('sw.js').then(() => refreshPush()).catch(() => {});
    let reloaded = false;
    navigator.serviceWorker.addEventListener('controllerchange', () => {
      if (!hadController || reloaded || sheet.open || $('#qa-input').value || !$('#login').hidden) return;
      reloaded = true;
      location.reload();
    });
  }
}
start();
