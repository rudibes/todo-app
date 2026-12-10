// Scherm "Microsoft": koppelen (met code), agenda, meldingen bij afspraken, To Do importeren.
import { sync } from './data.js';
import { getSettings, putSettings } from './notify.js';
import { clearEvents } from './calendar.js';
import { esc, toast } from './util.js';

async function api(url, opts = {}) {
  const r = await fetch(url, {
    credentials: 'same-origin',
    ...(opts.body ? { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(opts.body) } : {}),
    ...(opts.post && !opts.body ? { method: 'POST' } : {}),
  });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(j.error || `Fout ${r.status}`);
  return j;
}

let pollTimer = null;
const stopPoll = () => { clearTimeout(pollTimer); pollTimer = null; };

const ago = ms => {
  if (!ms) return 'nog niet';
  const m = Math.round((Date.now() - ms) / 60_000);
  if (m < 1) return 'zojuist';
  if (m < 60) return `${m} min geleden`;
  return new Date(ms).toLocaleString('nl-NL', { dateStyle: 'short', timeStyle: 'short' });
};

export async function showMicrosoft(sheet, hooks) {
  stopPoll();
  const form = sheet.querySelector('form');
  form.innerHTML = `<div class="sheet-handle" aria-hidden="true"></div><h2>Microsoft</h2><p class="muted">Even kijken…</p>`;
  sheet.addEventListener('close', stopPoll, { once: true });
  let st;
  try { st = await api('api/ms/status'); } catch (e) {
    form.innerHTML += `<p class="danger-text">${esc(e.message)}</p>${footer()}`;
    return;
  }
  if (!sheet.open) return;
  if (st.pending && !st.connected) return showCode(sheet, hooks, st.pending);
  if (!st.connected) {
    form.innerHTML = `<div class="sheet-handle" aria-hidden="true"></div>
      <h2>Microsoft koppelen</h2>
      <p>Koppel je persoonlijke Outlook-account. Dan:</p>
      <ul class="ms-list">
        <li>zie je je <b>Outlook-agenda</b> in Vandaag en Komende;</li>
        <li>krijg je een <b>melding bij afspraken</b> (op het moment dat Outlook herinnert);</li>
        <li>kun je je lijsten uit <b>Microsoft To Do</b> overzetten.</li>
      </ul>
      <p class="muted small">De app kan alleen lezen: hij verandert niets in Outlook of To Do. Je logt in bij Microsoft zelf; je wachtwoord komt niet in deze app.</p>
      ${st.enabled ? '' : '<p class="danger-text">Er is geen Microsoft client-id ingesteld in de add-on.</p>'}
      <div class="ed-footer"><button type="button" class="secondary" data-close>Sluiten</button><span></span>
        <button type="button" class="primary" id="ms-connect"${st.enabled ? '' : ' disabled'}>Koppelen</button></div>`;
    bindClose(form, sheet);
    form.querySelector('#ms-connect').onclick = async e => {
      e.target.disabled = true;
      try { showCode(sheet, hooks, await api('api/ms/connect', { post: true })); } catch (err) { e.target.disabled = false; toast(err.message); }
    };
    return;
  }

  let settings = {};
  try { settings = await getSettings(); } catch { /* standaard */ }
  form.innerHTML = `<div class="sheet-handle" aria-hidden="true"></div>
    <h2>Microsoft</h2>
    <p>Gekoppeld met <b>${esc(st.name || 'je account')}</b>${st.email ? `<br><span class="muted small">${esc(st.email)}</span>` : ''}</p>
    ${st.error ? `<p class="danger-text">${esc(st.error)}</p>` : ''}
    <div class="field"><span class="label">Agenda</span>
      <p class="muted small">Bijgewerkt: ${esc(ago(st.cal_synced_at))}. Dit gebeurt elk kwartier vanzelf.</p>
      <div class="ed-row"><button type="button" class="secondary" id="ms-sync">Nu bijwerken</button></div>
      <label class="checkline"><input type="checkbox" id="ms-notify"${settings.event_notify !== '0' ? ' checked' : ''}> Melding bij afspraken (zoals ingesteld in Outlook)</label>
    </div>
    <div class="field"><span class="label">Microsoft To Do</span>
      <p class="muted small">Zet je lijsten over. Je ziet eerst wat er komt; wat al is overgezet, wordt overgeslagen.</p>
      <div class="ed-row"><button type="button" class="secondary" id="ms-todo">To Do importeren…</button></div>
    </div>
    <div class="ed-footer"><button type="button" class="secondary danger-text" id="ms-off">Ontkoppelen</button><span></span><button type="button" class="primary" data-close>Klaar</button></div>`;
  bindClose(form, sheet);
  form.querySelector('#ms-sync').onclick = async e => {
    e.target.disabled = true;
    try { const r = await api('api/ms/sync', { post: true }); toast(`${r.events} afspraken opgehaald`); hooks.updateEvents?.(true); showMicrosoft(sheet, hooks); }
    catch (err) { toast(err.message); e.target.disabled = false; }
  };
  form.querySelector('#ms-notify').onchange = async e => {
    try { await putSettings({ event_notify: e.target.checked }); toast(e.target.checked ? 'Meldingen bij afspraken aan' : 'Meldingen bij afspraken uit'); } catch (err) { toast(err.message); }
  };
  form.querySelector('#ms-todo').onclick = () => showTodoImport(sheet, hooks);
  form.querySelector('#ms-off').onclick = async () => {
    if (!confirm('Koppeling met Microsoft verwijderen? Je agenda verdwijnt uit de app. Geïmporteerde taken blijven staan.')) return;
    try { await api('api/ms/disconnect', { post: true }); clearEvents(); hooks.render(); showMicrosoft(sheet, hooks); } catch (err) { toast(err.message); }
  };
}

function footer() { return `<div class="ed-footer"><span></span><span></span><button type="submit" class="primary">Sluiten</button></div>`; }
function bindClose(form, sheet) { form.querySelectorAll('[data-close]').forEach(b => { b.onclick = () => sheet.close(); }); }

function showCode(sheet, hooks, p) {
  const form = sheet.querySelector('form');
  const link = p.verification_uri || 'https://www.microsoft.com/link';
  form.innerHTML = `<div class="sheet-handle" aria-hidden="true"></div>
    <h2>Inloggen bij Microsoft</h2>
    <ol class="ms-steps">
      <li>Kopieer deze code:<div class="ms-code" id="ms-code">${esc(p.user_code)}</div>
        <button type="button" class="secondary small" id="ms-copy">Code kopiëren</button></li>
      <li>Open <a href="${esc(link)}" target="_blank" rel="noopener">${esc(link.replace(/^https:\/\//, ''))}</a>, plak de code en log in met je Outlook-account.</li>
      <li>Geef toestemming. Daarna gaat dit scherm vanzelf verder.</li>
    </ol>
    <p class="muted small" id="ms-wait">Wachten op inloggen… (code geldig tot ${new Date(Date.now() + (p.expires_in || 900) * 1000).toLocaleTimeString('nl-NL', { hour: '2-digit', minute: '2-digit' })})</p>
    <div class="ed-footer"><button type="button" class="secondary" id="ms-cancel">Annuleren</button><span></span>
      <a class="primary button-link" href="${esc(link)}" target="_blank" rel="noopener">Open inlogpagina</a></div>`;
  form.querySelector('#ms-copy').onclick = async () => {
    try { await navigator.clipboard.writeText(p.user_code); toast('Code gekopieerd'); } catch { toast('Kopiëren lukt niet; neem de code over'); }
  };
  form.querySelector('#ms-cancel').onclick = async () => { stopPoll(); await api('api/ms/cancel', { post: true }).catch(() => {}); showMicrosoft(sheet, hooks); };
  const poll = async () => {
    if (!sheet.open) return;
    try {
      const st = await api('api/ms/status');
      if (st.connected) {
        toast('Gekoppeld met Microsoft');
        setTimeout(() => hooks.updateEvents?.(true), 3000);
        return showMicrosoft(sheet, hooks);
      }
      if (st.pending?.error || !st.pending) {
        form.querySelector('#ms-wait').innerHTML = `<span class="danger-text">${esc(st.pending?.error || 'Inloggen is afgebroken.')}</span>`;
        form.querySelector('.ed-footer').innerHTML = '<button type="button" class="secondary" data-close>Sluiten</button><span></span><button type="button" class="primary" id="ms-retry">Opnieuw</button>';
        bindClose(form, sheet);
        form.querySelector('#ms-retry').onclick = async () => { try { showCode(sheet, hooks, await api('api/ms/connect', { post: true })); } catch (e) { toast(e.message); } };
        return;
      }
    } catch { /* even geen verbinding */ }
    pollTimer = setTimeout(poll, 3000);
  };
  stopPoll();
  pollTimer = setTimeout(poll, 3000);
}

async function showTodoImport(sheet, hooks) {
  const form = sheet.querySelector('form');
  form.innerHTML = `<div class="sheet-handle" aria-hidden="true"></div><h2>To Do importeren</h2>
    <p class="muted">Lijsten ophalen bij Microsoft… Dit kan even duren bij veel taken.</p>`;
  let lists;
  try { ({ lists } = await api('api/ms/todo/preview')); } catch (e) {
    form.innerHTML += `<p class="danger-text">${esc(e.message)}</p><div class="ed-footer"><button type="button" class="secondary" id="ms-back">Terug</button><span></span><span></span></div>`;
    form.querySelector('#ms-back').onclick = () => showMicrosoft(sheet, hooks);
    return;
  }
  if (!sheet.open) return;
  const sel = new Map(lists.map(l => [l.id, {
    on: l.kind !== 'flaggedEmails' && (l.open - l.already > 0 || l.completed > 0),
    target: l.kind === 'defaultList' ? 'inbox' : 'project',
  }]));
  const totalOpen = lists.reduce((n, l) => n + l.open, 0);
  form.innerHTML = `<div class="sheet-handle" aria-hidden="true"></div>
    <h2>To Do importeren</h2>
    <p class="muted">${lists.length} lijsten, ${totalOpen} open taken. Kies wat je wilt overzetten. Elke lijst wordt een project (met dezelfde naam en emoji), of gaat naar de Inbox.</p>
    <div class="imp-list">${lists.map(l => {
      const s = sel.get(l.id);
      const extra = [
        `${l.open} open`, l.completed ? `${l.completed} afgerond` : '', l.steps ? `${l.steps} stappen` : '',
        l.attachments ? `${l.attachments} met bijlage` : '', l.already ? `<span class="imp-dup">${l.already} al overgezet</span>` : '',
        l.kind === 'flaggedEmails' ? 'gemarkeerde e-mail' : '', l.shared ? 'gedeeld' : '',
      ].filter(Boolean).join(' · ');
      return `<div class="imp-row${s.on ? '' : ' off'}">
        <label class="imp-check"><input type="checkbox" data-l="${esc(l.id)}"${s.on ? ' checked' : ''} aria-label="Lijst ${esc(l.name)} importeren"></label>
        <div class="imp-main"><div class="imp-title">${l.emoji ? esc(l.emoji) + ' ' : ''}<b>${esc(l.name)}</b></div>
          <div class="imp-meta muted small">${extra}</div>
          ${l.sample.length ? `<div class="imp-meta muted small">${l.sample.map(esc).join(' · ')}${l.open > l.sample.length ? ' …' : ''}</div>` : ''}</div>
        <select data-t="${esc(l.id)}" aria-label="Bestemming voor ${esc(l.name)}">
          <option value="project"${s.target === 'project' ? ' selected' : ''}>${l.exists ? 'Bij bestaand project' : 'Nieuw project'}</option>
          <option value="inbox"${s.target === 'inbox' ? ' selected' : ''}>Inbox / geen project</option>
        </select></div>`;
    }).join('')}</div>
    <label class="checkline"><input type="checkbox" id="ms-done"> Ook afgeronde taken overzetten (die gaan meteen naar het archief)</label>
    <p class="muted small">Overgezet worden: titel, notitie, vervaldatum, belangrijkheid, herhaling, herinnering, stappen, categorieën (als labels) en bijlagen. "Mijn dag" en lijstgroepen kan Microsoft niet doorgeven.</p>
    <div class="ed-footer"><button type="button" class="secondary" id="ms-back">Terug</button><span></span><button type="button" class="primary" id="ms-go"></button></div>`;
  const go = form.querySelector('#ms-go');
  const doneBox = form.querySelector('#ms-done');
  const count = () => {
    let n = 0;
    for (const l of lists) if (sel.get(l.id).on) n += l.open - Math.min(l.open, l.already) + (doneBox.checked ? l.completed : 0);
    go.textContent = `Importeer ± ${n} ${n === 1 ? 'taak' : 'taken'}`;
    go.disabled = ![...sel.values()].some(s => s.on);
  };
  count();
  form.addEventListener('change', e => {
    const t = e.target;
    if (t.dataset.l) { sel.get(t.dataset.l).on = t.checked; t.closest('.imp-row').classList.toggle('off', !t.checked); }
    if (t.dataset.t) sel.get(t.dataset.t).target = t.value;
    count();
  });
  form.querySelector('#ms-back').onclick = () => showMicrosoft(sheet, hooks);
  go.onclick = async () => {
    go.disabled = true;
    go.textContent = 'Bezig…';
    try {
      const body = { include_completed: doneBox.checked, lists: lists.filter(l => sel.get(l.id).on).map(l => ({ id: l.id, target: sel.get(l.id).target })) };
      const r = await api('api/ms/todo/import', { body });
      await sync();
      hooks.render();
      sheet.close();
      toast(`${r.imported} taken overgezet${r.projects ? `, ${r.projects} nieuwe projecten` : ''}${r.skipped ? ` (${r.skipped} al eerder)` : ''}${r.attach_failed ? ` · ${r.attach_failed} bijlage(n) mislukt` : ''}`);
    } catch (e) { toast(e.message); count(); }
  };
}
