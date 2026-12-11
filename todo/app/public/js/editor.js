// Bewerkvensters: taak, project, menu, meldingen.
import { data, saveItem, saveProject, newItem, newProject, uid, sync, logout, isForeign, personName } from './data.js';
import { shareHtml, toggleShare, leaveShared, showUsers, showPassword } from './users.js';
import { today, ymd, addDays, mondayOf, parseYmd, dayLabel, pad } from './dates.js';
import { parseRule, ruleToString, describeRule, PRESETS, firstDue } from './repeat.js';
import { pushState, enablePush, disablePush, testPush, getSettings, putSettings, pushSupported } from './notify.js';
import { $, esc, short, isDesktop, INGRESS, ICON, COLORS, formatSize, toast } from './util.js';
import { showImport } from './importui.js';
import { showMicrosoft } from './msui.js';
import { clearEvents } from './calendar.js';

export const sheet = $('#sheet');
let hooks = { render: () => {}, toggleDone: () => {}, go: () => {}, showLogin: () => {}, me: () => null };
export function initEditor(h) { hooks = { ...hooks, ...h }; }

let editingId = null;
let draft = null; // stappen, herhaling, mijn dag, bijlagen
let commitTimer = null;
export const isEditing = () => sheet.open && !!editingId;

const projectsSorted = () => [...data.projects.values()].filter(p => !p.deleted).sort((a, b) => (a.sort - b.sort) || a.name.localeCompare(b.name));
const allLabels = () => {
  const set = new Map();
  for (const i of data.items.values()) if (!i.deleted) for (const l of i.labels || []) set.set(l.toLowerCase(), l);
  return [...set.values()].sort((a, b) => a.localeCompare(b, 'nl'));
};
const allGroups = () => [...new Set(projectsSorted().map(p => p.group_name).filter(Boolean))].sort((a, b) => a.localeCompare(b, 'nl'));

// datetime-local <-> epoch
const toLocalInput = ms => { if (!ms) return ''; const d = new Date(ms); return `${ymd(d)}T${pad(d.getHours())}:${pad(d.getMinutes())}`; };
const fromLocalInput = s => { if (!s) return null; const t = new Date(s).getTime(); return Number.isFinite(t) ? t : null; };

// ================= taak bewerken =================
export function openEditor(id) {
  const it = data.items.get(id);
  if (!it) return;
  editingId = id;
  draft = {
    steps: (it.steps || []).map(s => ({ ...s })),
    repeat: it.repeat || null,
    my_day: it.my_day || null,
    attachments: (it.attachments || []).map(a => ({ ...a })),
  };
  const projOpts = projectsSorted().map(p => `<option value="${esc(p.id)}"${it.project_id === p.id ? ' selected' : ''}>${esc(p.emoji ? p.emoji + ' ' : '')}${esc(p.name)}</option>`).join('');
  const prio = n => `<label class="seg-opt p${n}"><input type="radio" name="priority" value="${n}"${it.priority === n ? ' checked' : ''}><span>${['', 'Hoog', 'Normaal', 'Laag'][n]}</span></label>`;
  const done = !!(it.done_at || it.archived_at);
  const labelList = allLabels().map(l => `<option value="${esc(l)}">`).join('');
  sheet.innerHTML = `<form class="editor" method="dialog">
    <div class="sheet-handle" aria-hidden="true"></div>
    <div class="ed-top">
      <button type="button" class="check big${done ? ' on' : ''}" data-ed="toggle" aria-label="Afvinken"><svg viewBox="0 0 24 24"><path d="M6 12.5l4 4 8-9"/></svg></button>
      <textarea name="title" class="ed-title" rows="1" maxlength="1000" aria-label="Titel">${esc(it.title)}</textarea>
    </div>
    <div class="ed-chips"><button type="button" class="toggle-chip" data-ed="myday" aria-pressed="false">${ICON.sun}<span></span></button></div>

    <div class="field">
      <span class="label">Stappen</span>
      <ul class="steps" id="ed-steps"></ul>
      <div class="step-add"><span class="step-plus">${ICON.plus}</span><input type="text" id="ed-step-new" placeholder="Stap toevoegen" maxlength="500" enterkeyhint="enter"></div>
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
      <span class="label">Herhalen</span>
      <select id="ed-repeat" aria-label="Herhalen">
        <option value="">Niet herhalen</option>
        ${PRESETS.map(p => `<option value="${p.key}">${p.label}</option>`).join('')}
        <option value="custom">Aangepast…</option>
      </select>
      <div id="ed-repeat-custom" class="repeat-custom" hidden>
        <div class="ed-row inline">Elke <input type="number" id="rc-i" min="1" max="365" value="1" aria-label="Interval">
          <select id="rc-f" aria-label="Eenheid"><option value="d">dag(en)</option><option value="w">week/weken</option><option value="m">maand(en)</option><option value="y">jaar</option></select></div>
        <div class="weekdays" id="rc-wd">${[1, 2, 3, 4, 5, 6, 0].map(d => `<label><input type="checkbox" value="${d}"><span>${['zo', 'ma', 'di', 'wo', 'do', 'vr', 'za'][d]}</span></label>`).join('')}</div>
      </div>
      <label class="checkline" id="ed-repeat-after-wrap" hidden><input type="checkbox" id="ed-repeat-after"> Volgende datum rekenen vanaf het afvinken</label>
      <p class="muted small" id="ed-repeat-desc"></p>
    </div>

    <div class="field">
      <span class="label">Herinnering</span>
      <div class="ed-row"><input type="datetime-local" name="reminder" value="${esc(toLocalInput(it.reminder_at))}" aria-label="Herinnering"></div>
      <div class="quick-dates">
        <button type="button" data-rem="due">Op tijdstip van de taak</button>
        <button type="button" data-rem="tomorrow9">Morgen 9:00</button>
        <button type="button" data-rem="none">Geen</button>
      </div>
      <p class="muted small" id="ed-rem-hint" hidden></p>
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
      <span class="label">Labels</span>
      <input type="text" name="labels" list="ed-labels" value="${esc((it.labels || []).join(', '))}" placeholder="bijv. thuis, winkel" aria-label="Labels (gescheiden door komma's)">
      <datalist id="ed-labels">${labelList}</datalist>
    </div>
    <div class="field">
      <span class="label">Notitie</span>
      <textarea name="notes" rows="4" maxlength="20000" placeholder="Details, links, stappen…">${esc(it.notes || '')}</textarea>
    </div>
    <div class="field">
      <span class="label">Bijlagen</span>
      <ul class="attachments" id="ed-att"></ul>
      <label class="file-add">${ICON.clip}<span>Bestand of foto toevoegen</span><input type="file" id="ed-file" multiple hidden></label>
    </div>
    <div class="ed-footer">
      <button type="button" class="danger" data-ed="delete">Verwijderen</button>
      <span class="ed-meta">Aangemaakt ${esc(new Date(it.created_at).toLocaleDateString('nl-NL', { day: 'numeric', month: 'short', year: 'numeric' }))}${it.done_at ? ` · afgevinkt ${esc(new Date(it.done_at).toLocaleDateString('nl-NL', { day: 'numeric', month: 'short' }))}` : ''}</span>
      <button type="submit" class="primary">Klaar</button>
    </div>
  </form>`;
  renderSteps();
  renderAttachments();
  renderMyDay();
  setRepeatUi(draft.repeat);
  updateReminderHint();
  sheet.showModal();
  autoGrow(sheet.querySelector('.ed-title'));
  if (isDesktop()) {
    const ta = sheet.querySelector('.ed-title');
    ta.focus();
    ta.setSelectionRange(ta.value.length, ta.value.length);
  } else {
    sheet.querySelector('.editor').scrollTop = 0;
  }
}

function autoGrow(el) { el.style.height = 'auto'; el.style.height = el.scrollHeight + 'px'; }

function renderSteps() {
  const ul = sheet.querySelector('#ed-steps');
  ul.innerHTML = draft.steps.map((s, idx) => `<li class="step${s.done ? ' done' : ''}" data-idx="${idx}">
    <button type="button" class="step-check" data-step="toggle" aria-label="Stap afvinken" aria-pressed="${s.done}"><svg viewBox="0 0 24 24"><path d="M6 12.5l4 4 8-9"/></svg></button>
    <input type="text" value="${esc(s.title)}" data-step="title" maxlength="500" aria-label="Stap">
    <button type="button" class="step-del" data-step="del" aria-label="Stap verwijderen">${ICON.x}</button>
  </li>`).join('');
}

function renderAttachments() {
  const ul = sheet.querySelector('#ed-att');
  ul.innerHTML = draft.attachments.map((a, idx) => {
    const isImg = /^image\/(png|jpeg|gif|webp)$/.test(a.type);
    return `<li class="att" data-idx="${idx}">
      <a href="api/files/${esc(a.id)}" target="_blank" rel="noopener">${isImg ? `<img src="api/files/${esc(a.id)}" alt="" loading="lazy">` : `<span class="att-icon">${ICON.clip}</span>`}
      <span class="att-name">${esc(a.name)}</span><span class="att-size">${esc(formatSize(a.size))}</span></a>
      <button type="button" class="step-del" data-att="del" aria-label="Bijlage verwijderen">${ICON.x}</button>
    </li>`;
  }).join('');
}

function renderMyDay() {
  const b = sheet.querySelector('[data-ed="myday"]');
  const on = draft.my_day === today();
  b.classList.toggle('on', on);
  b.setAttribute('aria-pressed', String(on));
  b.querySelector('span').textContent = on ? 'Staat in Mijn dag' : 'Toevoegen aan Mijn dag';
}

function setRepeatUi(ruleStr) {
  const r = parseRule(ruleStr);
  const sel = sheet.querySelector('#ed-repeat');
  const custom = sheet.querySelector('#ed-repeat-custom');
  let key = '';
  if (r) {
    const plain = ruleToString({ ...r, after: false });
    const preset = PRESETS.find(p => ruleToString(p.rule) === plain);
    key = preset ? preset.key : 'custom';
  }
  sel.value = key;
  custom.hidden = key !== 'custom';
  sheet.querySelector('#ed-repeat-after-wrap').hidden = !r;
  sheet.querySelector('#ed-repeat-after').checked = !!r?.after;
  if (r) {
    sheet.querySelector('#rc-i').value = r.i;
    sheet.querySelector('#rc-f').value = r.f;
    sheet.querySelectorAll('#rc-wd input').forEach(cb => { cb.checked = r.wd.includes(Number(cb.value)); });
  }
  sheet.querySelector('#rc-wd').hidden = sheet.querySelector('#rc-f').value !== 'w';
  sheet.querySelector('#ed-repeat-desc').textContent = r ? `Herhaalt ${describeRule(r)}. Na afvinken verschijnt de volgende automatisch.` : '';
}

function readRepeatUi() {
  const key = sheet.querySelector('#ed-repeat').value;
  if (!key) return null;
  let r;
  if (key === 'custom') {
    const f = sheet.querySelector('#rc-f').value;
    const wd = f === 'w' ? [...sheet.querySelectorAll('#rc-wd input:checked')].map(cb => Number(cb.value)) : [];
    r = { f, i: Number(sheet.querySelector('#rc-i').value) || 1, wd };
  } else {
    r = { ...PRESETS.find(p => p.key === key).rule };
  }
  r.after = sheet.querySelector('#ed-repeat-after').checked;
  return ruleToString(parseRule(r));
}

async function updateReminderHint() {
  const el = sheet.querySelector('#ed-rem-hint');
  if (!el) return;
  const st = await pushState();
  if (st === 'on') { el.hidden = true; return; }
  el.hidden = false;
  el.textContent = st === 'unsupported'
    ? 'Meldingen werken alleen in de geïnstalleerde app (via Tailscale/HTTPS).'
    : st === 'denied' ? 'Meldingen zijn geblokkeerd in de instellingen van je browser.'
      : 'Meldingen staan op dit apparaat nog uit: menu ⋯ → Meldingen.';
}

async function commitEditor() {
  clearTimeout(commitTimer);
  const it = data.items.get(editingId);
  const form = sheet.querySelector('form.editor');
  if (!it || !form || !draft) return;
  const f = new FormData(form);
  const title = String(f.get('title') || '').replace(/\s*\n\s*/g, ' ').trim();
  const project_id = String(f.get('project_id') || '');
  if (project_id === '__new') return;
  const labels = String(f.get('labels') || '').split(',').map(s => s.trim().replace(/^@/, '')).filter(Boolean);
  const next = {
    ...it,
    title: title || it.title,
    due_date: String(f.get('due_date') || '') || null,
    due_time: String(f.get('due_time') || '') || null,
    priority: Number(f.get('priority') || it.priority),
    project_id: project_id || null,
    notes: String(f.get('notes') || ''),
    labels: [...new Map(labels.map(l => [l.toLowerCase(), l])).values()],
    reminder_at: fromLocalInput(String(f.get('reminder') || '')),
    steps: draft.steps.filter(s => s.title.trim()).map(s => ({ ...s, title: s.title.trim() })),
    repeat: draft.repeat,
    my_day: draft.my_day,
    attachments: draft.attachments,
  };
  if (!next.due_date) next.due_time = null;
  if (next.repeat && !next.due_date) {
    next.due_date = firstDue(next.repeat, today());
    form.due_date.value = next.due_date;
  }
  const same = (a, b) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);
  const keys = ['title', 'due_date', 'due_time', 'priority', 'project_id', 'notes', 'labels', 'reminder_at', 'steps', 'repeat', 'my_day', 'attachments'];
  if (keys.some(k => !same(next[k], k === 'labels' || k === 'steps' || k === 'attachments' ? (it[k] || []) : it[k]))) await saveItem(next);
}
const commitSoon = () => { clearTimeout(commitTimer); commitTimer = setTimeout(commitEditor, 500); };

async function uploadFiles(files) {
  for (const file of files) {
    if (file.size > 25 * 1024 * 1024) { toast(`${short(file.name, 30)} is groter dan 25 MB`); continue; }
    toast(`Uploaden: ${short(file.name, 30)}…`);
    try {
      const r = await fetch('api/files', {
        method: 'POST', credentials: 'same-origin',
        headers: { 'Content-Type': file.type || 'application/octet-stream', 'X-Filename': encodeURIComponent(file.name) },
        body: file,
      });
      const body = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(body.error || `Fout ${r.status}`);
      if (!editingId) return;
      draft.attachments.push(body);
      renderAttachments();
      await commitEditor();
      toast('Bijlage toegevoegd');
    } catch (e) {
      toast(navigator.onLine ? `Uploaden mislukt: ${e.message}` : 'Bijlagen toevoegen kan alleen met verbinding');
    }
  }
}

sheet.addEventListener('input', e => {
  if (!editingId) return;
  const t = e.target;
  if (t.name === 'title') autoGrow(t);
  if (t.dataset.step === 'title') draft.steps[Number(t.closest('.step').dataset.idx)].title = t.value;
  if (t.id === 'ed-step-new' || t.id === 'ed-file') return;
  commitSoon();
});

sheet.addEventListener('keydown', e => {
  if (!editingId) return;
  if (e.key === 'Enter' && e.target.id === 'ed-step-new') {
    e.preventDefault();
    const v = e.target.value.trim();
    if (!v) return;
    draft.steps.push({ id: uid().slice(0, 12), title: v, done: false });
    e.target.value = '';
    renderSteps();
    commitEditor();
  } else if (e.key === 'Enter' && e.target.dataset.step === 'title') {
    e.preventDefault();
    sheet.querySelector('#ed-step-new').focus();
  }
});

sheet.addEventListener('change', async e => {
  if (!editingId) return;
  const t = e.target;
  if (t.id === 'ed-file') { const files = [...t.files]; t.value = ''; uploadFiles(files); return; }
  if (t.id === 'ed-step-new') return;
  if (t.name === 'project_id' && t.value === '__new') {
    const name = (prompt('Naam van het nieuwe project:') || '').trim();
    if (name) {
      const p = await saveProject(newProject(name));
      t.insertBefore(new Option(p.name, p.id, true, true), t.querySelector('option[value="__new"]'));
    } else {
      t.value = data.items.get(editingId)?.project_id || '';
    }
  }
  if (t.closest('#ed-repeat, #ed-repeat-custom, #ed-repeat-after')) {
    if (t.id === 'ed-repeat' && t.value === 'custom' && !parseRule(draft.repeat)) {
      // start aangepast met "elke week op de dag van de vervaldatum"
      const due = sheet.querySelector('[name=due_date]').value;
      draft.repeat = ruleToString({ f: 'w', i: 1, wd: [due ? parseYmd(due).getDay() : new Date().getDay()] });
      setRepeatUi(draft.repeat);
      sheet.querySelector('#ed-repeat').value = 'custom';
      sheet.querySelector('#ed-repeat-custom').hidden = false;
    } else {
      sheet.querySelector('#rc-wd').hidden = sheet.querySelector('#rc-f').value !== 'w';
      draft.repeat = readRepeatUi();
      const keepCustom = sheet.querySelector('#ed-repeat').value === 'custom';
      setRepeatUi(draft.repeat);
      if (keepCustom && draft.repeat) { sheet.querySelector('#ed-repeat').value = 'custom'; sheet.querySelector('#ed-repeat-custom').hidden = false; }
    }
  }
  commitEditor();
});

sheet.addEventListener('click', async e => {
  if (e.target === sheet) { sheet.close(); return; }
  if (!editingId) return;
  const b = e.target.closest('button');
  if (!b) return;
  const form = sheet.querySelector('form.editor');
  if (b.dataset.date) {
    const d = b.dataset.date;
    form.due_date.value = d === 'today' ? today() : d === 'tomorrow' ? ymd(addDays(new Date(), 1)) : d === 'nextweek' ? ymd(addDays(mondayOf(new Date()), 7)) : '';
    if (d === 'none') form.due_time.value = '';
    commitEditor();
  } else if (b.dataset.rem) {
    const r = b.dataset.rem;
    if (r === 'none') form.reminder.value = '';
    else if (r === 'tomorrow9') form.reminder.value = `${ymd(addDays(new Date(), 1))}T09:00`;
    else if (r === 'due') {
      if (!form.due_date.value) { toast('Geef de taak eerst een datum'); return; }
      form.reminder.value = `${form.due_date.value}T${form.due_time.value || '09:00'}`;
    }
    commitEditor();
  } else if (b.dataset.step) {
    const idx = Number(b.closest('.step').dataset.idx);
    if (b.dataset.step === 'toggle') draft.steps[idx].done = !draft.steps[idx].done;
    if (b.dataset.step === 'del') draft.steps.splice(idx, 1);
    renderSteps();
    commitEditor();
  } else if (b.dataset.att === 'del') {
    const idx = Number(b.closest('.att').dataset.idx);
    if (!confirm(`Bijlage "${draft.attachments[idx].name}" verwijderen?`)) return;
    draft.attachments.splice(idx, 1);
    renderAttachments();
    commitEditor();
  } else if (b.dataset.ed === 'myday') {
    draft.my_day = draft.my_day === today() ? null : today();
    renderMyDay();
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
    hooks.toggleDone(id);
  }
});

sheet.addEventListener('close', async () => {
  if (editingId) await commitEditor();
  editingId = null;
  draft = null;
  sheet.innerHTML = '';
  hooks.render();
});

// ================= project =================
// Lijst die iemand anders met mij deelt: alleen dupliceren, afdrukken of ermee stoppen.
function openForeignProjectMenu(p) {
  sheet.innerHTML = `<form class="editor" method="dialog">
    <div class="sheet-handle" aria-hidden="true"></div>
    <h2>${esc(p.emoji ? p.emoji + ' ' : '')}${esc(p.name)}</h2>
    <p class="muted">👥 Gedeeld door ${esc(personName(p.owner_id))}. Je kunt taken toevoegen, wijzigen en afvinken; naam en instellingen past ${esc(personName(p.owner_id))} aan.</p>
    <div class="menu-list">
      <button type="button" data-pm="duplicate">Eigen kopie maken</button>
      <button type="button" data-pm="print">Lijst afdrukken</button>
      <button type="button" data-pm="leave" class="danger-text">Stoppen met deze gedeelde lijst</button>
    </div>
    <div class="ed-footer"><span></span><span></span><button type="submit" class="primary">Sluiten</button></div>
  </form>`;
  sheet.showModal();
  sheet.querySelector('.menu-list').addEventListener('click', async e => {
    const b = e.target.closest('[data-pm]');
    if (!b) return;
    if (b.dataset.pm === 'leave') {
      if (!confirm(`Stoppen met "${p.name}"?\n\nDe lijst verdwijnt bij jou; bij ${personName(p.owner_id)} blijft alles staan. ${personName(p.owner_id)} kan hem later opnieuw met je delen.`)) return;
      try { await leaveShared(p.id); } catch (ex) { toast(ex.message); return; }
      sheet.close();
      toast(`Gestopt met "${p.name}"`);
      hooks.go('#/projecten');
    } else if (b.dataset.pm === 'duplicate') duplicateProject(p);
    else if (b.dataset.pm === 'print') { sheet.close(); setTimeout(() => window.print(), 300); }
  });
}

async function duplicateProject(cur) {
  const items = [...data.items.values()].filter(i => !i.deleted && i.project_id === cur.id);
  const copy = await saveProject({ ...newProject(`${cur.name} (kopie)`), emoji: cur.emoji, color: cur.color, group_name: isForeign(cur) ? null : cur.group_name, sort_mode: cur.sort_mode });
  const open = items.filter(i => !i.done_at && !i.archived_at);
  for (const { id: _old, owner_id: _o, ...i } of open) {
    await saveItem(newItem({
      ...i, project_id: copy.id, done_at: null, archived_at: null, my_day: null, reminder_at: null,
      steps: (i.steps || []).map(s => ({ ...s, id: uid().slice(0, 12), done: false })),
      created_at: Date.now(), updated_at: Date.now(),
    }));
  }
  sheet.close();
  toast(`Gedupliceerd: ${open.length} item(s)`);
  hooks.go(`#/project/${copy.id}`);
}

export function openProjectMenu(id) {
  const p = data.projects.get(id);
  if (!p) return;
  editingId = null;
  if (isForeign(p)) return openForeignProjectMenu(p);
  const sortOpts = [['prio', 'Belangrijkheid, dan datum'], ['date', 'Datum'], ['manual', 'Handmatig (slepen)'], ['alpha', 'Alfabetisch'], ['created', 'Nieuwste eerst']]
    .map(([v, l]) => `<option value="${v}"${(p.sort_mode || 'prio') === v ? ' selected' : ''}>${l}</option>`).join('');
  const colors = `<label class="swatch none"><input type="radio" name="color" value=""${!p.color ? ' checked' : ''}><span title="Geen kleur"></span></label>` +
    COLORS.map(c => `<label class="swatch"><input type="radio" name="color" value="${c.key}"${p.color === c.key ? ' checked' : ''}><span style="background:${c.css}" title="${c.label}"></span></label>`).join('');
  sheet.innerHTML = `<form class="editor" method="dialog">
    <div class="sheet-handle" aria-hidden="true"></div>
    <div class="ed-row">
      <div class="field emoji-field"><span class="label">Emoji</span><input name="emoji" type="text" value="${esc(p.emoji || '')}" maxlength="8" aria-label="Emoji" placeholder="📁"></div>
      <div class="field grow"><span class="label">Naam</span><input name="name" type="text" value="${esc(p.name)}" maxlength="200" aria-label="Projectnaam"></div>
    </div>
    <div class="field"><span class="label">Kleur</span><div class="swatches">${colors}</div></div>
    <div class="field"><span class="label">Groep</span>
      <input name="group_name" type="text" list="pm-groups" value="${esc(p.group_name || '')}" maxlength="100" placeholder="bijv. Thuis, Werk (leeg = geen groep)">
      <datalist id="pm-groups">${allGroups().map(g => `<option value="${esc(g)}">`).join('')}</datalist>
    </div>
    <div class="field"><span class="label">Sortering</span><select name="sort_mode">${sortOpts}</select></div>
    ${shareHtml(p)}
    <div class="menu-list">
      <button type="button" data-pm="archive">${p.archived ? 'Uit het archief halen' : 'Project archiveren (verbergen)'}</button>
      <button type="button" data-pm="duplicate">Lijst dupliceren</button>
      <button type="button" data-pm="print">Lijst afdrukken</button>
      <button type="button" data-pm="delete" class="danger-text">Project verwijderen</button>
    </div>
    <div class="ed-footer"><span></span><span class="ed-meta"></span><button type="submit" class="primary">Opslaan</button></div>
  </form>`;
  sheet.showModal();
  const form = sheet.querySelector('form');
  const save = async () => {
    const cur = data.projects.get(id);
    const next = {
      ...cur,
      name: form.name.value.trim() || cur.name,
      emoji: form.emoji.value.trim() || null,
      color: form.color.value || null,
      group_name: form.group_name.value.trim() || null,
      sort_mode: form.sort_mode.value,
    };
    if (['name', 'emoji', 'color', 'group_name', 'sort_mode'].some(k => (next[k] ?? null) !== (cur[k] ?? null))) await saveProject(next);
  };
  form.addEventListener('change', e => {
    const box = e.target.closest('[data-share]');
    if (box) { toggleShare(id, box.dataset.share, box.checked, box); return; }
    save();
  });
  form.addEventListener('submit', save);
  form.querySelector('.menu-list').addEventListener('click', async e => {
    const b = e.target.closest('[data-pm]');
    if (!b) return;
    await save();
    const cur = data.projects.get(id);
    const items = [...data.items.values()].filter(i => !i.deleted && i.project_id === id);
    if (b.dataset.pm === 'delete') {
      const open = items.filter(i => !i.done_at && !i.archived_at).length;
      const shared = (cur.members || []).length ? `\n\nDe lijst verdwijnt ook bij ${cur.members.map(personName).join(', ')}.` : '';
      if (!confirm(`Project "${cur.name}" verwijderen?${open ? `\n\nDe ${open} open item(s) gaan naar jouw Inbox.` : ''}${shared}`)) return;
      for (const i of items) await saveItem({ ...i, project_id: null });
      await saveProject({ ...cur, deleted: true });
      sheet.close();
      hooks.go('#/projecten');
    } else if (b.dataset.pm === 'archive') {
      const open = items.filter(i => !i.done_at && !i.archived_at).length;
      if (!cur.archived && open && !confirm(`"${cur.name}" archiveren?\n\nHet project verdwijnt uit de lijsten. De ${open} open taak/taken blijven bestaan (met datum zie je ze nog in Vandaag en Komende). Terughalen kan onderaan bij Projecten → Gearchiveerd.`)) return;
      await saveProject({ ...cur, archived: !cur.archived });
      sheet.close();
      toast(cur.archived ? `"${cur.name}" teruggezet` : `"${cur.name}" gearchiveerd`);
      hooks.go('#/projecten');
    } else if (b.dataset.pm === 'duplicate') {
      duplicateProject(cur);
    } else if (b.dataset.pm === 'print') {
      sheet.close();
      setTimeout(() => window.print(), 300);
    }
  });
}

// ================= menu =================
export function openMenu() {
  editingId = null;
  const last = data.lastSync ? new Date(data.lastSync).toLocaleString('nl-NL', { dateStyle: 'short', timeStyle: 'short' }) : 'nog niet';
  sheet.innerHTML = `<form class="editor menu" method="dialog">
    <div class="sheet-handle" aria-hidden="true"></div>
    <h2>Todo</h2>
    ${hooks.me()?.name ? `<p class="muted">Ingelogd als <b>${esc(hooks.me().name)}</b></p>` : ''}
    <p class="muted">Laatst gesynchroniseerd: ${esc(last)}${data.pending ? ` · ${data.pending} wijziging(en) wachten` : ''}${data.error ? `<br>${esc(data.error)}` : ''}</p>
    <div class="menu-list">
      <button type="button" data-menu="notify">Meldingen en ochtendoverzicht</button>
      <button type="button" data-menu="ms">Microsoft: agenda en To Do</button>
      <button type="button" data-menu="select">Meerdere taken selecteren</button>
      <button type="button" data-menu="sync">Nu synchroniseren</button>
      <button type="button" data-menu="print">Deze weergave afdrukken</button>
      <button type="button" data-menu="import">Lijst importeren (uit mail of tekst)</button>
      <a href="api/export" download>Exporteren (JSON-bestand)</a>
      <button type="button" data-menu="help">Hulp bij snel invoeren</button>
      ${hooks.me()?.admin ? '<button type="button" data-menu="users">Gebruikers (account voor iemand anders)</button>' : ''}
      ${hooks.me() && !hooks.me().admin ? '<button type="button" data-menu="password">Wachtwoord wijzigen</button>' : ''}
      ${INGRESS ? '' : '<button type="button" data-menu="logout" class="danger-text">Uitloggen op dit apparaat</button>'}
    </div>
    <p class="muted small">Versie ${esc(hooks.me()?.version || '?')}</p>
    <div class="ed-footer"><span></span><span></span><button type="submit" class="primary">Sluiten</button></div>
  </form>`;
  sheet.showModal();
  sheet.querySelector('.menu-list').addEventListener('click', async e => {
    const b = e.target.closest('[data-menu]');
    if (!b) return;
    const m = b.dataset.menu;
    if (m === 'sync') { sheet.close(); await sync(); toast(data.status === 'idle' ? 'Bijgewerkt' : 'Synchroniseren lukt nu niet'); }
    if (m === 'help') showHelp();
    if (m === 'select') { sheet.close(); hooks.startSelect?.(); }
    if (m === 'import') showImport(sheet, hooks);
    if (m === 'ms') showMicrosoft(sheet, hooks);
    if (m === 'notify') showNotify();
    if (m === 'users') showUsers(sheet, hooks);
    if (m === 'password') showPassword(sheet);
    if (m === 'print') { sheet.close(); setTimeout(() => window.print(), 300); }
    if (m === 'logout') {
      if (data.pending && !confirm(`Er zijn nog ${data.pending} wijziging(en) die niet verstuurd zijn. Toch uitloggen?`)) return;
      await disablePush().catch(() => {});
      sheet.close();
      await logout();
      clearEvents();
      hooks.render();
      hooks.showLogin();
    }
  });
}

async function showNotify() {
  const form = sheet.querySelector('form');
  form.innerHTML = `<div class="sheet-handle" aria-hidden="true"></div>
    <h2>Meldingen</h2>
    <div class="field"><span class="label">Op dit apparaat</span><p id="nt-state" class="muted">Even kijken…</p>
      <div class="ed-row"><button type="button" class="secondary" id="nt-toggle" hidden></button><button type="button" class="secondary" id="nt-test" hidden>Testmelding sturen</button></div></div>
    <div class="field"><span class="label">Ochtendoverzicht</span>
      <p class="muted small">Eén melding per dag met het aantal taken voor vandaag, achterstallige taken en wat belangrijk is.</p>
      <div class="ed-row inline"><label class="checkline"><input type="checkbox" id="nt-morning-on"> Aan, om</label><input type="time" id="nt-morning" value="07:30" aria-label="Tijd ochtendoverzicht"></div></div>
    <p class="muted small">Herinneringen stel je per taak in. Meldingen bij Outlook-afspraken zet je aan of uit onder Menu → Microsoft.</p>
    <div class="ed-footer"><span></span><span></span><button type="submit" class="primary">Klaar</button></div>`;
  const stEl = form.querySelector('#nt-state');
  const tgl = form.querySelector('#nt-toggle');
  const tst = form.querySelector('#nt-test');
  const refresh = async () => {
    const st = await pushState();
    const txt = {
      on: 'Meldingen staan aan op dit apparaat.',
      off: 'Meldingen staan uit op dit apparaat.',
      denied: 'Meldingen zijn geblokkeerd. Zet ze aan via de site-instellingen van Chrome (slotje of ⋮ → Instellingen → Meldingen).',
      unsupported: pushSupported() ? 'Even geduld: de app wordt nog klaargezet. Probeer het zo opnieuw.' : 'Dit kan alleen in de geïnstalleerde app via Tailscale (https://…ts.net), niet via de Home Assistant-zijbalk.',
    }[st];
    stEl.textContent = txt;
    tgl.hidden = !(st === 'on' || st === 'off');
    tgl.textContent = st === 'on' ? 'Uitzetten' : 'Aanzetten';
    tst.hidden = st !== 'on';
  };
  refresh();
  tgl.addEventListener('click', async () => {
    try {
      if (tgl.textContent === 'Aanzetten') await enablePush(); else await disablePush();
    } catch (e) { toast(e.message); }
    refresh();
  });
  tst.addEventListener('click', async () => {
    try { const r = await testPush(); toast(r.sent ? 'Testmelding verstuurd' : 'Geen melding verstuurd (geen apparaat gevonden)'); } catch (e) { toast(e.message); }
  });
  const on = form.querySelector('#nt-morning-on');
  const time = form.querySelector('#nt-morning');
  try {
    const s = await getSettings();
    on.checked = !!s.morning_time;
    time.value = s.morning_time || '07:30';
  } catch { on.disabled = true; time.disabled = true; }
  const saveMorning = async () => {
    try { await putSettings({ morning_time: on.checked ? time.value : '' }); toast(on.checked ? `Ochtendoverzicht om ${time.value}` : 'Ochtendoverzicht uit'); } catch (e) { toast(e.message); }
  };
  on.addEventListener('change', saveMorning);
  time.addEventListener('change', () => { if (on.checked) saveMorning(); });
}

function showHelp() {
  sheet.querySelector('form').innerHTML = `<div class="sheet-handle" aria-hidden="true"></div>
    <h2>Snel invoeren</h2>
    <table class="help">
      <tr><td><code>morgen</code>, <code>overmorgen</code>, <code>vandaag</code></td><td>Datum</td></tr>
      <tr><td><code>vrijdag</code>, <code>op vr</code>, <code>volgende maandag</code></td><td>Eerstvolgende dag</td></tr>
      <tr><td><code>12/12</code>, <code>12-12-2027</code>, <code>12 dec</code></td><td>Vaste datum</td></tr>
      <tr><td><code>over 3 dagen</code>, <code>volgende week</code>, <code>weekend</code></td><td>Relatief</td></tr>
      <tr><td><code>9:00</code>, <code>14u30</code>, <code>om 9</code></td><td>Tijd</td></tr>
      <tr><td><code>!1</code> of <code>!</code> · <code>!2</code> · <code>!3</code></td><td>Hoog · normaal · laag</td></tr>
      <tr><td><code>#auto</code>, <code>#verbouwing_keuken</code></td><td>Project (bestaand of nieuw)</td></tr>
      <tr><td><code>@thuis</code>, <code>@winkel</code></td><td>Labels</td></tr>
      <tr><td><code>elke dag</code>, <code>elke werkdag</code>, <code>elke maandag</code>, <code>elke 2 weken</code>, <code>maandelijks</code>, <code>om de week</code></td><td>Herhalen</td></tr>
    </table>
    <p class="muted">Wordt iets ten onrechte herkend? Tik op het label onder het invoerveld, dan blijft het gewoon tekst.</p>
    <p class="muted">Zonder datum of project: in <b>Vandaag</b> en <b>Komende</b> krijgt het item de datum van vandaag, in een project komt het in dat project, anders in de <b>Inbox</b>.</p>
    <div class="ed-footer"><span></span><span></span><button type="submit" class="primary">Sluiten</button></div>`;
}
