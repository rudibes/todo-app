// Gebruikers (beheerder), eigen wachtwoord en het delen van lijsten.
import { data, sync, personName } from './data.js';
import { esc, toast } from './util.js';

async function api(url, method = 'GET', body) {
  const r = await fetch(url, {
    method,
    credentials: 'same-origin',
    ...(body ? { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) } : {}),
  });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(j.error || `Fout ${r.status}`);
  return j;
}

const footer = (left = '') => `<div class="ed-footer"><span>${left}</span><span></span><button type="submit" class="primary">Sluiten</button></div>`;

// ---------- delen (in het projectmenu) ----------
// HTML voor het blok "Delen met" bij een eigen project.
export function shareHtml(p) {
  const others = data.people.filter(u => u.id !== data.me);
  if (!others.length) {
    return `<div class="field"><span class="label">Delen</span><p class="muted small">Nog niemand om mee te delen. De beheerder maakt in het menu bij <b>Gebruikers</b> een account aan.</p></div>`;
  }
  const members = new Set(p.members || []);
  return `<div class="field share-field"><span class="label">Delen met</span>
    ${others.map(u => `<label class="checkline"><input type="checkbox" data-share="${esc(u.id)}"${members.has(u.id) ? ' checked' : ''}> ${esc(u.name)}</label>`).join('')}
    <p class="muted small">Wie je toevoegt, ziet de lijst en kan taken toevoegen, wijzigen en afvinken. Naam, groep en delen past alleen jij aan.</p>
  </div>`;
}

// Vinkje aan/uit bij "Delen met".
export async function toggleShare(projectId, userId, on, box) {
  box.disabled = true;
  try {
    if (data.pending) await sync(); // nieuw project eerst naar de server
    const r = await api(`api/projects/${encodeURIComponent(projectId)}/members`, 'POST', { user: userId, on });
    const p = data.projects.get(projectId);
    if (p) p.members = r.members;
    toast(on ? `Gedeeld met ${personName(userId)}` : `${personName(userId)} ziet deze lijst niet meer`);
    sync();
  } catch (e) {
    box.checked = !on;
    toast(e.message);
  } finally {
    box.disabled = false;
  }
}

// Ik stop met een lijst die iemand anders met mij deelt.
export async function leaveShared(projectId) {
  await api(`api/projects/${encodeURIComponent(projectId)}/members`, 'POST', { user: data.me, on: false });
  await sync();
}

// ---------- eigen wachtwoord ----------
export function showPassword(sheet) {
  const form = sheet.querySelector('form');
  form.innerHTML = `<div class="sheet-handle" aria-hidden="true"></div>
    <h2>Wachtwoord wijzigen</h2>
    <div class="field"><span class="label">Huidig wachtwoord</span><input id="pw-old" type="password" autocomplete="current-password"></div>
    <div class="field"><span class="label">Nieuw wachtwoord (minstens 8 tekens)</span><input id="pw-new" type="password" autocomplete="new-password" minlength="8"></div>
    <div class="field"><span class="label">Nieuw wachtwoord nog een keer</span><input id="pw-new2" type="password" autocomplete="new-password"></div>
    <button type="button" class="primary" id="pw-save">Wachtwoord opslaan</button>
    <p class="error" id="pw-err" hidden></p>
    ${footer()}`;
  form.querySelector('#pw-save').addEventListener('click', async () => {
    const err = form.querySelector('#pw-err');
    err.hidden = true;
    const o = form.querySelector('#pw-old').value, n = form.querySelector('#pw-new').value;
    try {
      if (n !== form.querySelector('#pw-new2').value) throw new Error('De twee nieuwe wachtwoorden zijn niet gelijk.');
      await api('api/me/password', 'POST', { old: o, new: n });
      sheet.close();
      toast('Wachtwoord gewijzigd. Andere apparaten moeten opnieuw inloggen.');
    } catch (e) { err.textContent = e.message; err.hidden = false; }
  });
}

// ---------- gebruikers beheren (alleen beheerder) ----------
export async function showUsers(sheet, hooks) {
  const form = sheet.querySelector('form');
  form.innerHTML = `<div class="sheet-handle" aria-hidden="true"></div><h2>Gebruikers</h2><p class="muted">Even kijken…</p>`;
  let users;
  try { ({ users } = await api('api/users')); } catch (e) {
    form.innerHTML += `<p class="error">${esc(e.message)}</p>${footer()}`;
    return;
  }
  if (!sheet.open) return;
  const admin = users.find(u => u.role === 'admin');
  const row = u => `<li class="user-row" data-id="${esc(u.id)}">
      <span class="user-name">${esc(u.name)}${u.role === 'admin' ? ' <span class="muted small">· beheerder</span>' : ''}</span>
      <span class="user-btns">
        <button type="button" class="secondary small" data-u="rename">Naam</button>
        ${u.role === 'admin' ? '' : `<button type="button" class="secondary small" data-u="reset">Nieuw wachtwoord</button>
        <button type="button" class="secondary small danger-text" data-u="delete">Verwijderen</button>`}
      </span></li>`;
  form.innerHTML = `<div class="sheet-handle" aria-hidden="true"></div>
    <h2>Gebruikers</h2>
    <p class="muted">Iedereen heeft eigen taken en lijsten. Een lijst deel je via <b>Bewerken</b> in het project.</p>
    ${admin?.name === 'ik' ? `<div class="notice"><b>Geef jezelf eerst een naam.</b> Anderen zien anders "gedeeld door ik".
      <div class="ed-row"><input id="own-name" type="text" maxlength="40" placeholder="Jouw naam, bijv. Jan" class="grow"><button type="button" class="primary small" id="own-save">Opslaan</button></div></div>` : ''}
    <ul class="user-list">${users.map(row).join('')}</ul>
    <h3>Nieuwe gebruiker</h3>
    <div class="field"><span class="label">Naam (hiermee logt diegene in)</span><input id="nu-name" type="text" maxlength="40" autocomplete="off" placeholder="bijv. Anna"></div>
    <div class="field"><span class="label">Wachtwoord (minstens 8 tekens; zelf later te wijzigen)</span><input id="nu-pw" type="text" autocomplete="off" minlength="8"></div>
    <button type="button" class="primary" id="nu-add">Gebruiker toevoegen</button>
    <p class="error" id="nu-err" hidden></p>
    <p class="muted small">Jij logt in met naam <b>${esc(admin?.name || '')}</b> (of zonder naam) en het wachtwoord uit de add-on-instellingen.</p>
    ${footer()}`;
  const err = form.querySelector('#nu-err');
  const fail = e => { err.textContent = e.message; err.hidden = false; };
  form.querySelector('#own-save')?.addEventListener('click', async () => {
    err.hidden = true;
    try {
      await api(`api/users/${admin.id}`, 'PUT', { name: form.querySelector('#own-name').value });
      if (hooks.me()) hooks.me().name = form.querySelector('#own-name').value.trim();
      await sync();
      showUsers(sheet, hooks);
    } catch (e) { fail(e); }
  });
  form.querySelector('#nu-add').addEventListener('click', async () => {
    err.hidden = true;
    try {
      const u = await api('api/users', 'POST', { name: form.querySelector('#nu-name').value, password: form.querySelector('#nu-pw').value });
      toast(`${u.name} toegevoegd`);
      await sync();
      showUsers(sheet, hooks);
    } catch (e) { fail(e); }
  });
  form.querySelector('.user-list').addEventListener('click', async e => {
    const b = e.target.closest('[data-u]');
    if (!b) return;
    const id = b.closest('.user-row').dataset.id;
    const u = users.find(x => x.id === id);
    err.hidden = true;
    try {
      if (b.dataset.u === 'rename') {
        const name = prompt('Nieuwe naam (hiermee wordt ingelogd):', u.name);
        if (!name || name.trim() === u.name) return;
        await api(`api/users/${id}`, 'PUT', { name });
        toast('Naam gewijzigd');
      } else if (b.dataset.u === 'reset') {
        const pw = prompt(`Nieuw wachtwoord voor ${u.name} (minstens 8 tekens). ${u.name} wordt overal uitgelogd.`);
        if (!pw) return;
        await api(`api/users/${id}`, 'PUT', { password: pw });
        toast(`Nieuw wachtwoord voor ${u.name} ingesteld`);
      } else if (b.dataset.u === 'delete') {
        if (!confirm(`${u.name} verwijderen?\n\nAlle taken en lijsten van ${u.name} worden gewist (ook lijsten die ${u.name} met anderen deelt). Dit kan niet ongedaan worden.`)) return;
        await api(`api/users/${id}`, 'DELETE');
        toast(`${u.name} verwijderd`);
      }
      await sync();
      showUsers(sheet, hooks);
    } catch (ex) { fail(ex); }
  });
}
