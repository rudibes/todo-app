import { data, loadLocal, saveItem, saveProject, newItem, newProject, sync, scheduleSync, onChange, login, logout } from './data.js';
import { parseQuick, normalize } from './parse.js';
import { today, ymd, addDays, parseYmd, mondayOf, dayLabel, longDayLabel, formatTime } from './dates.js';

const $ = s => document.querySelector(s);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const short = (s, n = 40) => (s.length > n ? s.slice(0, n - 1) + '…' : s);
const isDesktop = () => matchMedia('(min-width: 900px)').matches;
const INGRESS = location.pathname.includes('/api/hassio_ingress/');

const ui = {
  route: { view: 'today', id: null },
  qaIgnore: new Set(),
  showDone: false,
  search: { q: '', status: 'open', prio: new Set(), period: '', project: '' },
  me: null,
  day: today(),
};

// ---------- iconen ----------
const ICON = {
  today: '<svg viewBox="0 0 24 24"><rect x="3.5" y="5" width="17" height="15" rx="3"/><path d="M3.5 10h17M8 3v4M16 3v4"/><circle cx="12" cy="15" r="1.8" class="fill"/></svg>',
  upcoming: '<svg viewBox="0 0 24 24"><rect x="3.5" y="5" width="17" height="15" rx="3"/><path d="M3.5 10h17M8 3v4M16 3v4M8 14h2M14 14h2M8 17h2"/></svg>',
  inbox: '<svg viewBox="0 0 24 24"><path d="M4 13l2.5-7.5h11L20 13v5a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2z"/><path d="M4 13h4.5l1 2.5h5l1-2.5H20"/></svg>',
  projects: '<svg viewBox="0 0 24 24"><path d="M9 6h11M9 12h11M9 18h11"/><circle cx="4.5" cy="6" r="1.2" class="fill"/><circle cx="4.5" cy="12" r="1.2" class="fill"/><circle cx="4.5" cy="18" r="1.2" class="fill"/></svg>',
  search: '<svg viewBox="0 0 24 24"><circle cx="11" cy="11" r="6.5"/><path d="M16 16l4.5 4.5"/></svg>',
  notes: '<svg viewBox="0 0 24 24"><path d="M5 7h14M5 12h14M5 17h9"/></svg>',
  folder: '<svg viewBox="0 0 24 24"><path d="M3.5 7a2 2 0 0 1 2-2h4l2 2.5h7a2 2 0 0 1 2 2V17a2 2 0 0 1-2 2h-13a2 2 0 0 1-2-2z"/></svg>',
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
const projectsSorted = () => [...data.projects.values()].filter(p => !p.deleted).sort((a, b) => (a.sort - b.sort) || a.name.localeCompare(b.name));
const projectName = id => (id && data.projects.get(id) && !data.projects.get(id).deleted ? data.projects.get(id).name : null);

const byDate = (a, b) => (a.due_date || '9999').localeCompare(b.due_date || '9999') || (a.due_time || '99').localeCompare(b.due_time || '99') || a.priority - b.priority || a.sort - b.sort;
const byPrio = (a, b) => a.priority - b.priority || (a.due_time || '99').localeCompare(b.due_time || '99') || a.sort - b.sort;
const byPrioDate = (a, b) => a.priority - b.priority || (a.due_date || '9999').localeCompare(b.due_date || '9999') || a.sort - b.sort;

function counts() {
  const t = today();
  let todayN = 0, inboxN = 0;
  const perProject = new Map();
  for (const i of live()) {
    if (!isOpen(i)) continue;
    if (i.due_date && i.due_date <= t) todayN++;
    if (!i.due_date && !i.project_id) inboxN++;
    if (i.project_id) perProject.set(i.project_id, (perProject.get(i.project_id) || 0) + 1);
  }
  return { todayN, inboxN, perProject };
}

// ---------- routering ----------
function parseRoute() {
  const h = location.hash.replace(/^#\/?/, '');
  const [a, b] = h.split('/');
  if (a === 'project' && b && data.projects.has(b)) return { view: 'project', id: b };
  const v = VIEWS.find(x => x.hash === a);
  return { view: v ? v.key : 'today', id: null };
}
function go(hash) { if (location.hash !== hash) location.hash = hash; else render(); }

// ---------- weergave ----------
function itemRow(i, opt = {}) {
  const t = today();
  const meta = [];
  if (i.due_date && !opt.hideDate) {
    const cls = i.due_date < t && isOpen(i) ? 'overdue' : i.due_date === t ? 'today' : '';
    meta.push(`<span class="m-date ${cls}">${esc(dayLabel(i.due_date))}</span>`);
  }
  if (i.due_time) meta.push(`<span class="m-time">${esc(formatTime(i.due_time))}</span>`);
  const pn = projectName(i.project_id);
  if (pn && !opt.hideProject) meta.push(`<span class="m-proj">${ICON.folder}${esc(pn)}</span>`);
  if (i.notes && i.notes.trim()) meta.push(`<span class="m-notes" title="Heeft een notitie">${ICON.notes}</span>`);
  if (i.archived_at) meta.push('<span class="m-arch">archief</span>');
  const done = !!(i.done_at || i.archived_at);
  return `<li class="item prio-${i.priority}${done ? ' done' : ''}" data-id="${esc(i.id)}">
    <div class="swipe-bg"><span class="sb-left">Afvinken</span><span class="sb-right">Morgen</span></div>
    <div class="row">
      <button class="check" data-action="toggle" aria-label="${done ? 'Niet afgevinkt maken' : 'Afvinken'}" aria-pressed="${done}"><svg viewBox="0 0 24 24"><path d="M6 12.5l4 4 8-9"/></svg></button>
      <div class="body" data-action="edit" tabindex="0" role="button">
        <div class="title">${esc(i.title)}</div>
        ${meta.length ? `<div class="meta">${meta.join('')}</div>` : ''}
      </div>
    </div>
  </li>`;
}

const list = (items, opt) => `<ul class="items">${items.map(i => itemRow(i, opt)).join('')}</ul>`;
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
  const overdue = all.filter(i => isOpen(i) && i.due_date && i.due_date < t).sort(byDate);
  const todays = all.filter(i => isOpen(i) && i.due_date === t).sort(byPrio);
  const startToday = parseYmd(t).getTime();
  const doneToday = all.filter(i => i.done_at && !i.archived_at && i.done_at >= startToday && (!i.due_date || i.due_date <= t));
  let html = `<p class="date-line">${esc(longDayLabel(t))}</p>`;
  html += section('Achterstallig', overdue, {}, 'overdue-group');
  html += section('Vandaag', todays, { hideDate: true });
  if (!overdue.length && !todays.length) html += empty('Niets meer voor vandaag', 'Typ hierboven iets nieuws, of kijk in je Inbox.');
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
    if (items.length) html += section(label, items, { hideDate: true });
    else if (n < 7) html += `<section class="group empty-day"><h2 class="group-title">${label}</h2></section>`;
  }
  const later = all.filter(i => i.due_date >= horizon).sort(byDate);
  html += section('Later', later);
  return html;
}

function viewInbox() {
  const items = live().filter(i => isOpen(i) && !i.due_date && !i.project_id).sort((a, b) => a.priority - b.priority || b.created_at - a.created_at);
  if (!items.length) return empty('Inbox is leeg', 'Alles zonder datum en zonder project komt hier terecht. Geef items een dag of een #project om ze in te delen.');
  return `<p class="hint">Zonder datum en zonder project. Tik op een item om het in te delen.</p>` + list(items);
}

function viewProjects() {
  const { perProject } = counts();
  const ps = projectsSorted();
  const rows = ps.map(p => `<li><a class="proj-row" href="#/project/${esc(p.id)}">
      <span class="proj-icon">${ICON.folder}</span><span class="proj-name">${esc(p.name)}</span>
      <span class="proj-count">${perProject.get(p.id) || ''}</span></a></li>`).join('');
  return `${ps.length ? `<ul class="projects">${rows}</ul>` : empty('Nog geen projecten', 'Maak er hieronder een, of typ bij een nieuw item #naam.')}
    <form class="new-project" data-form="new-project">
      <input name="name" type="text" placeholder="Nieuw project…" aria-label="Naam nieuw project" maxlength="200">
      <button type="submit" class="secondary">Toevoegen</button>
    </form>`;
}

function viewProject(id) {
  const p = data.projects.get(id);
  if (!p || p.deleted) return empty('Project niet gevonden', '');
  const items = live().filter(i => i.project_id === id);
  const open = items.filter(isOpen).sort(byPrioDate);
  const done = items.filter(i => i.done_at && !i.archived_at);
  return `<div class="proj-head"><button class="secondary small" data-action="project-menu" data-id="${esc(id)}">Project bewerken</button></div>
    ${open.length ? list(open, { hideProject: true }) : empty('Lijst is leeg', `Typ hierboven om iets aan <b>${esc(p.name)}</b> toe te voegen.`)}
    ${doneSection(done, { hideProject: true })}`;
}

function viewSearchShell() {
  const s = ui.search;
  const chip = (group, value, label, on) => `<button type="button" class="fchip${on ? ' on' : ''}" data-filter="${group}" data-value="${value}" aria-pressed="${on}">${label}</button>`;
  const opts = projectsSorted().map(p => `<option value="${esc(p.id)}"${s.project === p.id ? ' selected' : ''}>${esc(p.name)}</option>`).join('');
  return `<div class="search">
    <input id="search-input" type="search" placeholder="Zoek in titels, notities en projecten…" value="${esc(s.q)}" aria-label="Zoeken" enterkeyhint="search">
    <div class="filters">
      <div class="fgroup">${chip('status', 'open', 'Open', s.status === 'open')}${chip('status', 'done', 'Afgevinkt', s.status === 'done')}${chip('status', 'archive', 'Archief', s.status === 'archive')}${chip('status', 'all', 'Alles', s.status === 'all')}</div>
      <div class="fgroup">${chip('prio', '1', 'Hoog', s.prio.has(1))}${chip('prio', '2', 'Normaal', s.prio.has(2))}${chip('prio', '3', 'Laag', s.prio.has(3))}</div>
      <div class="fgroup">${chip('period', 'overdue', 'Achterstallig', s.period === 'overdue')}${chip('period', 'today', 'Vandaag', s.period === 'today')}${chip('period', 'week', 'Deze week', s.period === 'week')}${chip('period', 'nodate', 'Zonder datum', s.period === 'nodate')}</div>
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
  const terms = normalize(s.q).split(' ').filter(Boolean);
  let items = live().filter(i => {
    if (s.status === 'open' && !isOpen(i)) return false;
    if (s.status === 'done' && !(i.done_at && !i.archived_at)) return false;
    if (s.status === 'archive' && !i.archived_at) return false;
    if (s.prio.size && !s.prio.has(i.priority)) return false;
    if (s.period === 'overdue' && !(i.due_date && i.due_date < t)) return false;
    if (s.period === 'today' && i.due_date !== t) return false;
    if (s.period === 'week' && !(i.due_date && i.due_date <= weekEnd)) return false;
    if (s.period === 'nodate' && i.due_date) return false;
    if (s.project === 'none' && i.project_id) return false;
    if (s.project && s.project !== 'none' && i.project_id !== s.project) return false;
    if (terms.length) {
      const hay = normalize(`${i.title} ${i.notes} ${projectName(i.project_id) || ''}`);
      if (!terms.every(w => hay.includes(w))) return false;
    }
    return true;
  });
  items = s.status === 'open' ? items.sort(byDate) : items.sort((a, b) => (b.done_at || b.updated_at) - (a.done_at || a.updated_at));
  const total = items.length;
  const shown = items.slice(0, 300);
  return `<p class="result-count">${total} ${total === 1 ? 'item' : 'items'}${total > 300 ? ' (eerste 300 getoond)' : ''}</p>${shown.length ? list(shown) : ''}`;
}

function renderNav() {
  const { todayN, inboxN, perProject } = counts();
  const badge = { today: todayN, inbox: inboxN };
  const active = ui.route.view === 'project' ? 'projects' : ui.route.view;
  $('#tabbar').innerHTML = VIEWS.map(v => `<a href="#/${v.hash}" class="tab${active === v.key ? ' active' : ''}" ${active === v.key ? 'aria-current="page"' : ''}>
      <span class="tab-icon">${v.icon}${badge[v.key] ? `<span class="badge">${badge[v.key]}</span>` : ''}</span><span class="tab-label">${v.label}</span></a>`).join('');
  const projects = projectsSorted().map(p => `<a href="#/project/${esc(p.id)}" class="side-link proj${ui.route.view === 'project' && ui.route.id === p.id ? ' active' : ''}">
      <span class="side-icon">${ICON.folder}</span><span class="side-label">${esc(p.name)}</span><span class="side-count">${perProject.get(p.id) || ''}</span></a>`).join('');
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
  else if (data.status === 'offline') { cls = 'warn'; text = data.pending ? `Offline · ${data.pending} wachten` : 'Offline'; }
  else if (data.status === 'error') { cls = 'bad'; text = 'Syncfout'; }
  else if (data.status === 'auth') { cls = 'bad'; text = 'Inloggen'; }
  else if (data.pending) { cls = 'warn'; text = `${data.pending} wachten`; }
  btn.className = `sync ${cls}`;
  btn.querySelector('.sync-text').textContent = text;
  btn.title = data.lastSync ? `Laatst gesynchroniseerd: ${new Date(data.lastSync).toLocaleString('nl-NL')}` : 'Nog niet gesynchroniseerd';
}

function titleFor(r) {
  if (r.view === 'project') return projectName(r.id) || 'Project';
  return VIEWS.find(v => v.key === r.view)?.label || 'Todo';
}

function render() {
  const prev = ui.route;
  ui.route = parseRoute();
  const sameView = prev.view === ui.route.view && prev.id === ui.route.id;
  const main = $('#main');
  document.title = `${titleFor(ui.route)} · Todo`;
  $('#view-title').textContent = titleFor(ui.route);
  $('#back').hidden = ui.route.view !== 'project';
  document.body.dataset.view = ui.route.view;
  renderNav();
  renderStatus();
  updateChips();

  if (ui.route.view === 'search') {
    if (!sameView || !$('#search-input')) {
      main.innerHTML = viewSearchShell();
      if (isDesktop()) $('#search-input').focus();
    }
    $('#results').innerHTML = searchResults();
    return;
  }
  const scroll = sameView ? window.scrollY : 0;
  if (!sameView) ui.showDone = false;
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
    if (!r.due_date && !r.project && !r.newProject && ctx.date) chips.push('<span class="chip ghost">Vandaag</span>');
    if (!r.project && !r.newProject && ctx.project) chips.push(`<span class="chip ghost">${esc(projectName(ctx.project) || '')}</span>`);
    if (!r.due_date && !r.project && !r.newProject && !ctx.date && !ctx.project) chips.push('<span class="chip ghost">Inbox</span>');
  }
  $('#qa-chips').innerHTML = chips.join('') || (document.activeElement === input ? '<span class="qa-help">Tip: <b>morgen</b>, <b>vrijdag</b>, <b>12/12</b>, <b>9:00</b>, <b>!1</b> (hoog), <b>#project</b></span>' : '');
}

async function submitQuick() {
  const input = $('#qa-input');
  const r = parseQuick(input.value, { projects: [...data.projects.values()], ignore: ui.qaIgnore });
  if (!r.title) { input.focus(); return; }
  const ctx = qaContext();
  let project_id = r.project ? r.project.id : null;
  if (r.newProject) {
    const p = await saveProject(newProject(r.newProject));
    project_id = p.id;
  }
  if (!project_id && !r.due_date && ctx.project) project_id = ctx.project;
  let due = r.due_date;
  if (!due && !project_id && ctx.date) due = ctx.date;
  const item = newItem({ title: r.title, due_date: due, due_time: r.due_time, priority: r.priority || 2, project_id });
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
  const next = await saveItem({ ...it, done_at: completing ? Date.now() : null, archived_at: null });
  if (completing) toast(`Afgevinkt · ${short(it.title, 30)}`, () => saveItem({ ...prev, updated_at: next.updated_at }));
}

async function moveTomorrow(id) {
  const it = data.items.get(id);
  if (!it) return;
  const prev = { ...it };
  const next = await saveItem({ ...it, due_date: ymd(addDays(new Date(), 1)) });
  toast(`Naar morgen · ${short(it.title, 30)}`, () => saveItem({ ...prev, updated_at: next.updated_at }));
}

// ---------- bewerken ----------
const sheet = $('#sheet');
let editingId = null;
let commitTimer = null;

function openEditor(id) {
  const it = data.items.get(id);
  if (!it) return;
  editingId = id;
  const projOpts = projectsSorted().map(p => `<option value="${esc(p.id)}"${it.project_id === p.id ? ' selected' : ''}>${esc(p.name)}</option>`).join('');
  const prio = n => `<label class="seg-opt p${n}"><input type="radio" name="priority" value="${n}"${it.priority === n ? ' checked' : ''}><span>${['', 'Hoog', 'Normaal', 'Laag'][n]}</span></label>`;
  const done = !!(it.done_at || it.archived_at);
  sheet.innerHTML = `<form class="editor" method="dialog">
    <div class="sheet-handle" aria-hidden="true"></div>
    <div class="ed-top">
      <button type="button" class="check big${done ? ' on' : ''}" data-ed="toggle" aria-label="Afvinken"><svg viewBox="0 0 24 24"><path d="M6 12.5l4 4 8-9"/></svg></button>
      <textarea name="title" class="ed-title" rows="1" maxlength="1000" aria-label="Titel">${esc(it.title)}</textarea>
    </div>
    <div class="field">
      <span class="label">Datum</span>
      <div class="ed-row">
        <input type="date" name="due_date" value="${esc(it.due_date || '')}" aria-label="Datum">
        <input type="time" name="due_time" value="${esc(it.due_time || '')}" aria-label="Tijd">
      </div>
      <div class="quick-dates">
        <button type="button" data-date="today">Vandaag</button>
        <button type="button" data-date="tomorrow">Morgen</button>
        <button type="button" data-date="nextweek">Volgende week</button>
        <button type="button" data-date="none">Geen datum</button>
      </div>
    </div>
    <div class="field">
      <span class="label">Belangrijkheid</span>
      <div class="seg">${prio(1)}${prio(2)}${prio(3)}</div>
    </div>
    <div class="field">
      <span class="label">Project</span>
      <select name="project_id" aria-label="Project">
        <option value="">Geen project</option>${projOpts}<option value="__new">+ Nieuw project…</option>
      </select>
    </div>
    <div class="field">
      <span class="label">Notitie</span>
      <textarea name="notes" rows="4" maxlength="20000" placeholder="Details, links, stappen…">${esc(it.notes || '')}</textarea>
    </div>
    <div class="ed-footer">
      <button type="button" class="danger" data-ed="delete">Verwijderen</button>
      <span class="ed-meta">Aangemaakt ${esc(new Date(it.created_at).toLocaleDateString('nl-NL', { day: 'numeric', month: 'short', year: 'numeric' }))}${it.done_at ? ` · afgevinkt ${esc(new Date(it.done_at).toLocaleDateString('nl-NL', { day: 'numeric', month: 'short' }))}` : ''}</span>
      <button type="submit" class="primary">Klaar</button>
    </div>
  </form>`;
  sheet.showModal();
  autoGrow(sheet.querySelector('.ed-title'));
  if (isDesktop()) {
    const ta = sheet.querySelector('.ed-title');
    ta.focus();
    ta.setSelectionRange(ta.value.length, ta.value.length);
  }
}

function autoGrow(el) { el.style.height = 'auto'; el.style.height = el.scrollHeight + 'px'; }

async function commitEditor() {
  clearTimeout(commitTimer);
  const it = data.items.get(editingId);
  const form = sheet.querySelector('form.editor');
  if (!it || !form) return;
  const f = new FormData(form);
  const title = String(f.get('title') || '').replace(/\s*\n\s*/g, ' ').trim();
  let project_id = String(f.get('project_id') || '');
  if (project_id === '__new') return; // wordt apart afgehandeld
  const next = {
    ...it,
    title: title || it.title,
    due_date: String(f.get('due_date') || '') || null,
    due_time: String(f.get('due_time') || '') || null,
    priority: Number(f.get('priority') || it.priority),
    project_id: project_id || null,
    notes: String(f.get('notes') || ''),
  };
  if (!next.due_date) next.due_time = null;
  const changed = ['title', 'due_date', 'due_time', 'priority', 'project_id', 'notes'].some(k => (next[k] ?? null) !== (it[k] ?? null));
  if (changed) await saveItem(next);
}

sheet.addEventListener('input', e => {
  if (!editingId) return;
  if (e.target.name === 'title') autoGrow(e.target);
  clearTimeout(commitTimer);
  commitTimer = setTimeout(commitEditor, 500);
});
sheet.addEventListener('change', async e => {
  if (!editingId) return;
  if (e.target.name === 'project_id' && e.target.value === '__new') {
    const name = (prompt('Naam van het nieuwe project:') || '').trim();
    if (name) {
      const p = await saveProject(newProject(name));
      const opt = new Option(p.name, p.id, true, true);
      e.target.insertBefore(opt, e.target.querySelector('option[value="__new"]'));
    } else {
      e.target.value = data.items.get(editingId)?.project_id || '';
    }
  }
  commitEditor();
});
sheet.addEventListener('click', async e => {
  if (e.target === sheet) { sheet.close(); return; } // klik naast het venster
  const b = e.target.closest('button');
  if (!b || !editingId) return;
  const form = sheet.querySelector('form.editor');
  if (b.dataset.date) {
    const d = b.dataset.date;
    form.due_date.value = d === 'today' ? today() : d === 'tomorrow' ? ymd(addDays(new Date(), 1)) : d === 'nextweek' ? ymd(addDays(mondayOf(new Date()), 7)) : '';
    if (d === 'none') form.due_time.value = '';
    commitEditor();
  } else if (b.dataset.ed === 'delete') {
    const it = data.items.get(editingId);
    const next = await saveItem({ ...it, deleted: true });
    sheet.close();
    toast(`Verwijderd · ${short(it.title, 30)}`, () => saveItem({ ...it, deleted: false, updated_at: next.updated_at }));
  } else if (b.dataset.ed === 'toggle') {
    await commitEditor();
    const id = editingId;
    sheet.close();
    toggleDone(id);
  }
});
sheet.addEventListener('close', async () => {
  if (editingId) await commitEditor();
  editingId = null;
  sheet.innerHTML = '';
});

// ---------- project bewerken ----------
function openProjectMenu(id) {
  const p = data.projects.get(id);
  if (!p) return;
  editingId = null;
  sheet.innerHTML = `<form class="editor" method="dialog" data-project="${esc(id)}">
    <div class="sheet-handle" aria-hidden="true"></div>
    <div class="field"><span class="label">Naam</span><input name="name" type="text" value="${esc(p.name)}" maxlength="200" aria-label="Projectnaam"></div>
    <div class="ed-footer">
      <button type="button" class="danger" data-pm="delete">Project verwijderen</button>
      <span class="ed-meta"></span>
      <button type="submit" class="primary">Opslaan</button>
    </div>
  </form>`;
  sheet.showModal();
  const form = sheet.querySelector('form');
  form.addEventListener('submit', async () => {
    const name = form.name.value.trim();
    if (name && name !== p.name) await saveProject({ ...p, name });
  });
  form.querySelector('[data-pm="delete"]').addEventListener('click', async () => {
    const items = live().filter(i => i.project_id === id);
    const open = items.filter(isOpen).length;
    if (!confirm(`Project "${p.name}" verwijderen?${open ? `\n\nDe ${open} open item(s) gaan naar de Inbox.` : ''}`)) return;
    for (const i of items) await saveItem({ ...i, project_id: null });
    await saveProject({ ...p, deleted: true });
    sheet.close();
    go('#/projecten');
  });
}

// ---------- menu ----------
function openMenu() {
  editingId = null;
  const last = data.lastSync ? new Date(data.lastSync).toLocaleString('nl-NL', { dateStyle: 'short', timeStyle: 'short' }) : 'nog niet';
  sheet.innerHTML = `<form class="editor menu" method="dialog">
    <div class="sheet-handle" aria-hidden="true"></div>
    <h2>Todo</h2>
    <p class="muted">Laatst gesynchroniseerd: ${esc(last)}${data.pending ? ` · ${data.pending} wijziging(en) wachten` : ''}${data.error ? `<br>${esc(data.error)}` : ''}</p>
    <div class="menu-list">
      <button type="button" data-menu="sync">Nu synchroniseren</button>
      <a href="api/export" download>Exporteren (JSON-bestand)</a>
      <button type="button" data-menu="help">Hulp bij snel invoeren</button>
      ${INGRESS ? '' : '<button type="button" data-menu="logout" class="danger-text">Uitloggen op dit apparaat</button>'}
    </div>
    <p class="muted small">Versie ${esc(ui.me?.version || '?')}</p>
    <div class="ed-footer"><span></span><span></span><button type="submit" class="primary">Sluiten</button></div>
  </form>`;
  sheet.showModal();
  sheet.querySelector('.menu-list').addEventListener('click', async e => {
    const b = e.target.closest('[data-menu]');
    if (!b) return;
    if (b.dataset.menu === 'sync') { sheet.close(); await sync(); toast(data.status === 'idle' ? 'Bijgewerkt' : 'Synchroniseren lukt nu niet'); }
    if (b.dataset.menu === 'help') showHelp();
    if (b.dataset.menu === 'logout') {
      if (data.pending && !confirm(`Er zijn nog ${data.pending} wijziging(en) die niet verstuurd zijn. Toch uitloggen?`)) return;
      sheet.close();
      await logout();
      render();
      showLogin();
    }
  });
}

function showHelp() {
  sheet.querySelector('form').innerHTML = `<div class="sheet-handle" aria-hidden="true"></div>
    <h2>Snel invoeren</h2>
    <table class="help">
      <tr><td><code>morgen</code>, <code>overmorgen</code>, <code>vandaag</code></td><td>Datum</td></tr>
      <tr><td><code>vrijdag</code>, <code>op vr</code>, <code>volgende maandag</code></td><td>Eerstvolgende dag</td></tr>
      <tr><td><code>12/12</code>, <code>12-12-2027</code>, <code>12 dec</code></td><td>Vaste datum</td></tr>
      <tr><td><code>over 3 dagen</code>, <code>over 2 weken</code>, <code>volgende week</code>, <code>weekend</code></td><td>Relatief</td></tr>
      <tr><td><code>9:00</code>, <code>14u30</code>, <code>om 9</code></td><td>Tijd</td></tr>
      <tr><td><code>!1</code> of <code>!</code> · <code>!2</code> · <code>!3</code></td><td>Hoog · normaal · laag</td></tr>
      <tr><td><code>#auto</code>, <code>#verbouwing_keuken</code></td><td>Project (bestaand of nieuw)</td></tr>
    </table>
    <p class="muted">Wordt iets ten onrechte herkend? Tik op het label onder het invoerveld, dan blijft het gewoon tekst.</p>
    <p class="muted">Zonder datum of project: in <b>Vandaag</b> en <b>Komende</b> krijgt het item de datum van vandaag, in een project komt het in dat project, anders in de <b>Inbox</b>.</p>
    <div class="ed-footer"><span></span><span></span><button type="submit" class="primary">Sluiten</button></div>`;
}

// ---------- melding onderin ----------
let toastTimer = null;
function toast(msg, undo) {
  const el = $('#toast');
  el.innerHTML = `<span>${esc(msg)}</span>${undo ? '<button type="button">Ongedaan maken</button>' : ''}`;
  el.hidden = false;
  el.classList.add('show');
  clearTimeout(toastTimer);
  if (undo) el.querySelector('button').onclick = () => { undo(); hideToast(); };
  toastTimer = setTimeout(hideToast, undo ? 5000 : 2200);
}
function hideToast() { const el = $('#toast'); el.classList.remove('show'); setTimeout(() => { if (!el.classList.contains('show')) el.hidden = true; }, 250); }

// ---------- inloggen ----------
function showLogin() {
  const el = $('#login');
  if (!el.hidden) return;
  el.hidden = false;
  $('#login-pw').focus();
}
$('#login-form').addEventListener('submit', async e => {
  e.preventDefault();
  const err = $('#login-error');
  err.hidden = true;
  try {
    await login($('#login-pw').value);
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
main.addEventListener('pointerdown', e => {
  if (e.pointerType === 'mouse') return;
  const li = e.target.closest('.item');
  if (!li || e.target.closest('.check')) return;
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

// ---------- klikken in de lijst ----------
main.addEventListener('click', e => {
  if (suppressClick) { e.preventDefault(); return; }
  const a = e.target.closest('[data-action]');
  if (a) {
    const li = a.closest('.item');
    switch (a.dataset.action) {
      case 'toggle': toggleDone(li.dataset.id, li); return;
      case 'edit': openEditor(li.dataset.id); return;
      case 'toggle-done': ui.showDone = !ui.showDone; render(); return;
      case 'project-menu': openProjectMenu(a.dataset.id); return;
    }
  }
  const f = e.target.closest('[data-filter]');
  if (f) {
    const s = ui.search, { filter, value } = f.dataset;
    if (filter === 'status') s.status = value;
    if (filter === 'prio') { const n = Number(value); s.prio.has(n) ? s.prio.delete(n) : s.prio.add(n); }
    if (filter === 'period') s.period = s.period === value ? '' : value;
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
$('#qa-chips').addEventListener('mousedown', e => e.preventDefault()); // focus in het invoerveld houden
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
$('#sync-btn').addEventListener('click', () => { if (data.status === 'auth') showLogin(); else sync(); });

document.addEventListener('keydown', e => {
  const typing = e.target.closest('input, textarea, select, [contenteditable]') || sheet.open;
  if (typing || e.ctrlKey || e.metaKey || e.altKey) {
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') { e.preventDefault(); go('#/zoeken'); setTimeout(() => $('#search-input')?.focus(), 0); }
    return;
  }
  if (e.key === 'n' || e.key === 'N') { e.preventDefault(); openQuickAdd(); }
  else if (e.key === '/') { e.preventDefault(); go('#/zoeken'); setTimeout(() => $('#search-input')?.focus(), 0); }
  else if (/^[1-5]$/.test(e.key)) go(`#/${VIEWS[Number(e.key) - 1].hash}`);
});

window.addEventListener('hashchange', () => {
  closeQuickAdd();
  render();
  if (!data.lastSync || Date.now() - data.lastSync > 10_000) sync();
});
onChange(what => {
  if (what === 'status') renderStatus();
  else if (!sheet.open || !editingId) render();
  else { renderNav(); renderStatus(); }
  if (data.status === 'auth') showLogin();
});
sheet.addEventListener('close', () => render());

document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') { checkDay(); sync(); } });
window.addEventListener('online', () => sync());
setInterval(() => { if (document.visibilityState === 'visible') sync(); }, 60_000);
function checkDay() { if (ui.day !== today()) { ui.day = today(); render(); } }
setInterval(checkDay, 60_000);

// ---------- opstarten ----------
async function start() {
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
  if (data.status !== 'auth') loadMe();

  if ('serviceWorker' in navigator && window.isSecureContext && !INGRESS) {
    // Alleen herladen bij een update, niet bij de allereerste installatie.
    const hadController = !!navigator.serviceWorker.controller;
    navigator.serviceWorker.register('sw.js').catch(() => {});
    let reloaded = false;
    navigator.serviceWorker.addEventListener('controllerchange', () => {
      if (!hadController || reloaded || sheet.open || $('#qa-input').value || !$('#login').hidden) return;
      reloaded = true;
      location.reload();
    });
  }
}
start();
