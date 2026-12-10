// Scherm "Lijst importeren": tekst (bijv. een todo-mail) plakken, vooraf bekijken, importeren.
import { data, saveMany, newItem, newProject, uid } from './data.js';
import { dayLabel, MONTH_NAMES, parseYmd } from './dates.js';
import { parseListText, htmlToListText } from './listimport.js';
import { esc, toast } from './util.js';

const norm = s => String(s || '').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();

let state = null; // { text, parsed, rows, groups }

export function showImport(sheet, hooks) {
  const form = sheet.querySelector('form');
  form.innerHTML = `<div class="sheet-handle" aria-hidden="true"></div>
    <h2>Lijst importeren</h2>
    <p class="muted small">Plak hier een todo-lijst, bijvoorbeeld de mail die je naar jezelf stuurt.
      Kopjes met een dag of maand worden datums, opsommingen worden taken, sub-punten worden stappen.
      Je ziet eerst wat er gebeurt; er wordt nog niets opgeslagen.</p>
    <p class="muted small"><b>Tip:</b> doe dit op de laptop. Open de mail, klik in de tekst, <kbd>Ctrl+A</kbd> en <kbd>Ctrl+C</kbd>, en hier <kbd>Ctrl+V</kbd>. Dan blijven de inspringingen bewaard.</p>
    <textarea id="imp-text" class="imp-text" rows="10" placeholder="Plak hier de tekst…" spellcheck="false">${esc(state?.text || '')}</textarea>
    <div class="ed-footer"><button type="button" class="secondary" id="imp-cancel">Annuleren</button><span></span><button type="button" class="primary" id="imp-next">Bekijken</button></div>`;
  const ta = form.querySelector('#imp-text');
  ta.addEventListener('paste', e => {
    const html = e.clipboardData?.getData('text/html');
    if (!html) return;
    const doc = new DOMParser().parseFromString(html, 'text/html');
    const txt = htmlToListText(doc.body);
    if (!txt) return;
    e.preventDefault();
    const { selectionStart: a, selectionEnd: b, value } = ta;
    ta.value = value.slice(0, a) + txt + value.slice(b);
  });
  form.querySelector('#imp-cancel').onclick = () => { state = null; sheet.close(); };
  form.querySelector('#imp-next').onclick = () => {
    const text = ta.value;
    if (!text.trim()) { toast('Plak eerst een lijst'); return; }
    const parsed = parseListText(text);
    if (!parsed.items.length) { toast('Geen taken gevonden in deze tekst'); return; }
    const existing = new Set([...data.items.values()].filter(i => !i.deleted && !i.archived_at).map(i => norm(i.title)));
    const projByName = new Map([...data.projects.values()].filter(p => !p.deleted).map(p => [norm(p.name), p]));
    state = {
      text,
      rows: parsed.items.map((it, n) => ({ ...it, n, dup: existing.has(norm(it.title)), on: !existing.has(norm(it.title)) })),
      groups: parsed.projects.map(g => ({ ...g, newName: g.name, mode: 'project', exists: !!projByName.get(norm(g.name)) })),
    };
    showPreview(sheet, hooks);
  };
  setTimeout(() => ta.focus(), 50);
}

function sectionKey(r) {
  if (!r.due_date) return '~';
  return r.due_date;
}
function sectionLabel(key) {
  if (key === '~') return 'Zonder datum';
  const d = parseYmd(key);
  if (d.getDate() === 1 && key > new Date().toISOString().slice(0, 10)) {
    // eerste van een maand ver weg: toon als maand
    const diffDays = (d - new Date()) / 864e5;
    if (diffDays > 20) return `${MONTH_NAMES[d.getMonth()]} ${d.getFullYear()} (1e van de maand)`;
  }
  return dayLabel(key);
}

function showPreview(sheet, hooks) {
  const form = sheet.querySelector('form');
  const { rows, groups } = state;
  const order = [...new Set(rows.map(sectionKey))].sort((a, b) => (a === '~') - (b === '~') || a.localeCompare(b));
  const dupCount = rows.filter(r => r.dup).length;
  const datedCount = rows.filter(r => r.due_date).length;

  const groupHtml = groups.length ? `<div class="field"><span class="label">Groepen in je lijst</span>
    <p class="muted small">Een kop met een dubbele punt en sub-punten wordt een project. Je kunt de naam aanpassen, of er één taak met stappen van maken.</p>
    ${groups.map((g, gi) => `<div class="imp-group">
      <input type="text" data-g="${gi}" value="${esc(g.newName)}" aria-label="Naam van groep ${esc(g.name)}">
      <select data-gm="${gi}" aria-label="Wat te doen met ${esc(g.name)}">
        <option value="project"${g.mode === 'project' ? ' selected' : ''}>${g.exists ? 'Toevoegen aan bestaand project' : 'Nieuw project'}</option>
        <option value="task"${g.mode === 'task' ? ' selected' : ''}>Eén taak met stappen</option>
        <option value="none"${g.mode === 'none' ? ' selected' : ''}>Losse taken, geen project</option>
      </select>
      <span class="muted small">${rows.filter(r => r.project === g.name).length} punten</span>
    </div>`).join('')}</div>` : '';

  form.innerHTML = `<div class="sheet-handle" aria-hidden="true"></div>
    <h2>Vooraf bekijken</h2>
    <p class="muted"><b>${rows.length}</b> taken gevonden, ${datedCount} met een datum${groups.length ? `, ${groups.length} groep(en)` : ''}.
      ${dupCount ? `<br>${dupCount} staan er al in (zelfde titel) en zijn uitgevinkt.` : ''}</p>
    ${groupHtml}
    <div class="ed-row inline"><button type="button" class="secondary small" id="imp-all">Alles aan</button><button type="button" class="secondary small" id="imp-none">Alles uit</button></div>
    <div class="imp-list">
      ${order.map(key => `<h3 class="imp-sec">${esc(sectionLabel(key))}</h3>
        ${rows.filter(r => sectionKey(r) === key).map(r => `<div class="imp-row${r.on ? '' : ' off'}" data-n="${r.n}">
          <label class="imp-check"><input type="checkbox" data-on="${r.n}"${r.on ? ' checked' : ''} aria-label="Importeren: ${esc(r.title)}"></label>
          <div class="imp-main">
            <div class="imp-title">${r.due_time ? `<b>${esc(r.due_time)}</b> ` : ''}${esc(r.title)}</div>
            <div class="imp-meta muted small">${[
              r.project ? `# ${esc(r.project)}` : '',
              r.steps.length ? `${r.steps.length} stap${r.steps.length > 1 ? 'pen' : ''}` : '',
              r.notes ? 'notitie' : '',
              r.dup ? '<span class="imp-dup">staat er al</span>' : '',
            ].filter(Boolean).join(' · ')}</div>
          </div>
          <input type="date" data-d="${r.n}" value="${esc(r.due_date || '')}" aria-label="Datum voor ${esc(r.title)}">
        </div>`).join('')}`).join('')}
    </div>
    <div class="ed-footer"><button type="button" class="secondary" id="imp-back">Terug</button><span></span><button type="button" class="primary" id="imp-go"></button></div>`;

  const goBtn = form.querySelector('#imp-go');
  const updateCount = () => {
    const n = rows.filter(r => r.on).length;
    goBtn.textContent = `Importeer ${n} ${n === 1 ? 'taak' : 'taken'}`;
    goBtn.disabled = !n;
  };
  updateCount();

  form.addEventListener('change', e => {
    const t = e.target;
    if (t.dataset.on != null) {
      const r = rows[Number(t.dataset.on)];
      r.on = t.checked;
      t.closest('.imp-row').classList.toggle('off', !r.on);
      updateCount();
    } else if (t.dataset.d != null) {
      rows[Number(t.dataset.d)].due_date = t.value || null;
    } else if (t.dataset.gm != null) {
      groups[Number(t.dataset.gm)].mode = t.value;
    }
  });
  form.addEventListener('input', e => {
    if (e.target.dataset.g != null) groups[Number(e.target.dataset.g)].newName = e.target.value;
  });
  form.querySelector('#imp-all').onclick = () => { rows.forEach(r => { r.on = true; }); showPreview(sheet, hooks); };
  form.querySelector('#imp-none').onclick = () => { rows.forEach(r => { r.on = false; }); showPreview(sheet, hooks); };
  form.querySelector('#imp-back').onclick = () => showImport(sheet, hooks);
  goBtn.onclick = async () => {
    goBtn.disabled = true;
    try {
      const n = await doImport();
      state = null;
      sheet.close();
      toast(`${n} ${n === 1 ? 'taak' : 'taken'} geïmporteerd`);
      hooks.render();
    } catch (e) {
      goBtn.disabled = false;
      toast('Importeren mislukt: ' + e.message);
    }
  };
}

async function doImport() {
  const { rows, groups } = state;
  const projByName = new Map([...data.projects.values()].filter(p => !p.deleted).map(p => [norm(p.name), p]));
  const newProjects = [];
  const projectFor = name => {
    const key = norm(name);
    if (!key) return null;
    let p = projByName.get(key);
    if (!p) {
      p = newProject(name.trim());
      p.sort += newProjects.length;
      projByName.set(key, p);
      newProjects.push(p);
    }
    return p.id;
  };
  const groupBy = new Map(groups.map(g => [g.name, g]));
  const out = [];
  const asTask = new Map(); // groepnaam → item
  let sort = Date.now();
  for (const r of rows) {
    if (!r.on) continue;
    const g = r.project ? groupBy.get(r.project) : null;
    if (g && g.mode === 'task') {
      let t = asTask.get(g.name);
      if (!t) {
        t = newItem({ title: g.newName.trim() || g.name, notes: g.header !== g.name ? g.header : '', due_date: r.due_date, sort: sort++ });
        asTask.set(g.name, t);
        out.push(t);
      }
      t.steps.push({ id: uid().slice(0, 12), title: r.title, done: false });
      for (const s of r.steps) t.steps.push({ id: uid().slice(0, 12), title: `${r.title}: ${s.title}`, done: false });
      if (r.notes) t.notes = [t.notes, `• ${r.notes}`].filter(Boolean).join('\n');
      continue;
    }
    const project_id = g && g.mode === 'project' ? projectFor(g.newName || g.name) : null;
    out.push(newItem({
      title: r.title,
      notes: r.notes || '',
      due_date: r.due_date || null,
      due_time: r.due_date ? r.due_time : null,
      project_id,
      steps: r.steps.map(s => ({ id: uid().slice(0, 12), title: s.title, done: false })),
      sort: sort++,
    }));
  }
  await saveMany(out, newProjects);
  return out.length;
}
