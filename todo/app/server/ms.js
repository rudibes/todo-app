// Koppeling met Microsoft (persoonlijk Outlook-account) via Microsoft Graph.
//  - inloggen met een code (device code flow): geen wachtwoord in deze app, geen omleidings-URL nodig
//  - agenda ophalen (alleen lezen) en meldingen bij afspraken
//  - Microsoft To Do importeren (alleen lezen)
// Het "refresh token" wordt bewaard in de database van de add-on; daarmee haalt de server zelf nieuwe toegang op.
import crypto from 'node:crypto';

export const SCOPES = 'offline_access User.Read Calendars.Read Tasks.Read';
const DAY = 86400_000;

export class Microsoft {
  constructor({ store, clientId, timezone, notify, fetchImpl = fetch, authBase, graphBase, log = console }) {
    this.store = store;
    this.clientId = clientId;
    this.tz = timezone;
    this.notify = notify; // (userId, message) => Promise
    this.fetch = fetchImpl;
    this.authBase = authBase || 'https://login.microsoftonline.com/consumers/oauth2/v2.0';
    this.graphBase = graphBase || 'https://graph.microsoft.com/v1.0';
    this.log = log;
    this.pending = new Map(); // userId → { user_code, verification_uri, expires_at, error, timer }
    this.access = new Map(); // userId → { token, exp }
    this.todoCache = new Map(); // userId → { at, lists }
  }

  get enabled() { return !!this.clientId; }

  // ---------- inloggen ----------
  async startLogin(userId) {
    if (!this.enabled) throw httpError(503, 'Er is geen Microsoft client-id ingesteld in de add-on.');
    this.cancelLogin(userId);
    const r = await this.form(`${this.authBase}/devicecode`, { client_id: this.clientId, scope: SCOPES });
    if (!r.ok) throw httpError(502, describeAuthError(r.json, 'Microsoft gaf geen inlogcode.'));
    const d = r.json;
    const p = {
      user_code: d.user_code,
      verification_uri: d.verification_uri || 'https://microsoft.com/devicelogin',
      expires_at: Date.now() + (d.expires_in || 900) * 1000,
      interval: Math.max(2, d.interval || 5),
      device_code: d.device_code,
      error: null,
      timer: null,
    };
    this.pending.set(userId, p);
    const poll = async () => {
      if (this.pending.get(userId) !== p) return;
      if (Date.now() > p.expires_at) { p.error = 'De code is verlopen. Probeer het opnieuw.'; return; }
      try {
        const t = await this.form(`${this.authBase}/token`, {
          grant_type: 'urn:ietf:params:oauth:grant-type:device_code', client_id: this.clientId, device_code: p.device_code,
        });
        if (t.ok) {
          await this.finishLogin(userId, t.json);
          this.pending.delete(userId);
          return;
        }
        const e = t.json?.error;
        if (e === 'authorization_pending') { /* nog niet ingelogd */ }
        else if (e === 'slow_down') p.interval += 5;
        else { p.error = describeAuthError(t.json, 'Inloggen is niet gelukt.'); return; }
      } catch (err) {
        this.log.error('Microsoft-login:', err.message);
      }
      p.timer = setTimeout(poll, p.interval * 1000);
    };
    p.timer = setTimeout(poll, p.interval * 1000);
    return { user_code: p.user_code, verification_uri: p.verification_uri, expires_in: Math.round((p.expires_at - Date.now()) / 1000) };
  }

  cancelLogin(userId) {
    const p = this.pending.get(userId);
    if (p?.timer) clearTimeout(p.timer);
    this.pending.delete(userId);
  }

  async finishLogin(userId, tok) {
    if (!tok.refresh_token) throw new Error('geen refresh token ontvangen');
    this.access.set(userId, { token: tok.access_token, exp: Date.now() + (tok.expires_in || 3600) * 1000 - 120_000 });
    let me = {};
    try { me = await this.graph(userId, '/me?$select=displayName,mail,userPrincipalName', { token: tok.access_token }); } catch { /* naam is optioneel */ }
    this.store.msSaveAccount(userId, { refresh_token: tok.refresh_token, name: me.displayName, email: me.mail || me.userPrincipalName });
    this.log.log('Microsoft-account gekoppeld');
    this.syncCalendar(userId).catch(e => this.log.error('Agenda ophalen mislukt:', e.message));
  }

  disconnect(userId) {
    this.cancelLogin(userId);
    this.access.delete(userId);
    this.todoCache.delete(userId);
    this.store.msDeleteAccount(userId);
  }

  status(userId) {
    const a = this.store.msAccount(userId);
    const p = this.pending.get(userId);
    return {
      enabled: this.enabled,
      connected: !!a,
      name: a?.name || null,
      email: a?.email || null,
      cal_synced_at: a?.cal_synced_at || null,
      error: a?.error || null,
      pending: p ? { user_code: p.user_code, verification_uri: p.verification_uri, expires_in: Math.max(0, Math.round((p.expires_at - Date.now()) / 1000)), error: p.error } : null,
    };
  }

  // ---------- toegang ----------
  async token(userId) {
    const c = this.access.get(userId);
    if (c && c.exp > Date.now()) return c.token;
    const a = this.store.msAccount(userId);
    if (!a) throw httpError(409, 'Niet gekoppeld met Microsoft.');
    const r = await this.form(`${this.authBase}/token`, {
      grant_type: 'refresh_token', client_id: this.clientId, refresh_token: a.refresh_token, scope: SCOPES,
    });
    if (!r.ok) {
      const msg = describeAuthError(r.json, 'Toegang tot Microsoft is verlopen.');
      if (r.json?.error === 'invalid_grant') this.store.msSetError(userId, 'De koppeling is verlopen of ingetrokken. Koppel opnieuw.');
      throw httpError(502, msg);
    }
    if (r.json.refresh_token && r.json.refresh_token !== a.refresh_token) this.store.msUpdateToken(userId, r.json.refresh_token);
    this.access.set(userId, { token: r.json.access_token, exp: Date.now() + (r.json.expires_in || 3600) * 1000 - 120_000 });
    return r.json.access_token;
  }

  async graph(userId, pathOrUrl, { token, raw = false } = {}) {
    const url = pathOrUrl.startsWith('http') ? pathOrUrl : this.graphBase + pathOrUrl;
    if (!url.startsWith(this.graphBase)) throw new Error('onverwachte Graph-URL');
    for (let attempt = 0; ; attempt++) {
      const res = await this.fetch(url, { headers: { Authorization: `Bearer ${token || await this.token(userId)}` } });
      if ((res.status === 429 || res.status === 503) && attempt < 3) {
        const wait = Math.min(30, Number(res.headers.get('retry-after')) || 2 * (attempt + 1));
        await new Promise(r => setTimeout(r, wait * 1000));
        continue;
      }
      if (res.status === 401 && !token && attempt === 0) { this.access.delete(userId); continue; }
      if (!res.ok) {
        let j = null; try { j = await res.json(); } catch { /* geen JSON */ }
        throw httpError(res.status === 404 ? 404 : 502, `Microsoft: ${j?.error?.message || res.status}`, j?.error?.code);
      }
      return raw ? Buffer.from(await res.arrayBuffer()) : res.json();
    }
  }

  async graphAll(userId, path, max = 5000) {
    const out = [];
    let next = path;
    while (next && out.length < max) {
      const j = await this.graph(userId, next);
      out.push(...(j.value || []));
      next = j['@odata.nextLink'] || null;
    }
    return out;
  }

  async form(url, fields) {
    const res = await this.fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams(fields).toString(),
    });
    let json = null;
    try { json = await res.json(); } catch { /* leeg */ }
    return { ok: res.ok, status: res.status, json };
  }

  // ---------- agenda ----------
  async syncCalendar(userId, now = Date.now()) {
    const from = now - 7 * DAY;
    const to = now + 120 * DAY;
    const q = new URLSearchParams({
      startDateTime: new Date(from).toISOString(),
      endDateTime: new Date(to).toISOString(),
      $select: 'id,subject,start,end,isAllDay,location,showAs,isCancelled,isReminderOn,reminderMinutesBeforeStart,webLink',
      $orderby: 'start/dateTime',
      $top: '200',
    });
    let raw;
    try {
      raw = await this.graphAll(userId, `/me/calendarView?${q}`, 3000);
    } catch (e) {
      this.store.msSetError(userId, `Agenda ophalen lukt niet: ${e.message}`);
      throw e;
    }
    const events = raw.filter(e => !e.isCancelled).map(e => this.mapEvent(e)).filter(Boolean);
    this.store.msReplaceEvents(userId, from, to, events);
    return events.length;
  }

  mapEvent(e) {
    const s = parseGraphTime(e.start), en = parseGraphTime(e.end);
    if (s == null || en == null) return null;
    let start_date, end_date;
    if (e.isAllDay) {
      // hele dag: datum zoals in Outlook, einddatum is exclusief
      start_date = String(e.start.dateTime).slice(0, 10);
      end_date = ymdAdd(String(e.end.dateTime).slice(0, 10), -1);
      if (end_date < start_date) end_date = start_date;
    } else {
      start_date = localYmd(s, this.tz);
      end_date = localYmd(Math.max(s, en - 1), this.tz);
    }
    const startMs = e.isAllDay ? localMidnight(start_date, this.tz) : s;
    return {
      id: String(e.id).slice(0, 300),
      subject: String(e.subject || '(geen onderwerp)').slice(0, 500),
      start_ms: startMs,
      end_ms: e.isAllDay ? localMidnight(ymdAdd(end_date, 1), this.tz) : en,
      all_day: !!e.isAllDay,
      start_date,
      end_date,
      location: e.location?.displayName ? String(e.location.displayName).slice(0, 300) : null,
      show_as: e.showAs || null,
      reminder_at: e.isReminderOn ? startMs - (Number(e.reminderMinutesBeforeStart) || 0) * 60_000 : null,
      web_link: typeof e.webLink === 'string' && e.webLink.startsWith('https://') ? e.webLink : null,
    };
  }

  // Elke halve minuut aangeroepen: meldingen bij afspraken.
  async eventReminders(now = Date.now(), enabledFor = () => true) {
    let sent = 0;
    for (const e of this.store.msDueEventReminders(now)) {
      this.store.msMarkEventReminder(e.user_id, e.id, e.start_ms);
      if (now - e.reminder_at > 30 * 60_000) continue; // te laat (server stond uit)
      if (e.start_ms < now - 60_000 && !e.all_day) continue; // al begonnen
      if (!enabledFor(e.user_id)) continue;
      const when = e.all_day ? 'Hele dag' : `${formatTime(e.start_ms, this.tz)}–${formatTime(e.end_ms, this.tz)}`;
      const mins = Math.round((e.start_ms - now) / 60_000);
      const soon = !e.all_day && mins > 0 && mins <= 120 ? ` (over ${mins} min)` : '';
      await this.notify(e.user_id, {
        title: e.subject,
        body: `${when}${soon}${e.location ? ` · ${e.location}` : ''}`,
        url: './#/vandaag',
        tag: `ev-${crypto.createHash('sha1').update(e.id + e.start_ms).digest('hex').slice(0, 16)}`,
      });
      sent++;
    }
    return sent;
  }

  // ---------- Microsoft To Do ----------
  async todoLoad(userId, fresh = false) {
    const c = this.todoCache.get(userId);
    if (c && !fresh && Date.now() - c.at < 15 * 60_000) return c.lists;
    const lists = await this.graphAll(userId, '/me/todo/lists?$top=100');
    for (const l of lists) {
      let tasks;
      try {
        tasks = await this.graphAll(userId, `/me/todo/lists/${encodeURIComponent(l.id)}/tasks?$top=100&$expand=checklistItems`);
      } catch (e) {
        // sommige lijsten (bv. gemarkeerde e-mail) ondersteunen geen uitbreiding
        tasks = await this.graphAll(userId, `/me/todo/lists/${encodeURIComponent(l.id)}/tasks?$top=100`);
      }
      l.tasks = tasks;
    }
    this.todoCache.set(userId, { at: Date.now(), lists });
    return lists;
  }

  async todoPreview(userId) {
    const lists = await this.todoLoad(userId, true);
    const done = this.store.msImported(userId);
    const projects = this.store.projectsOf(userId);
    return lists.map(l => {
      const open = l.tasks.filter(t => t.status !== 'completed');
      const { emoji, name } = splitEmoji(l.displayName || 'Lijst');
      return {
        id: l.id,
        name,
        emoji,
        kind: l.wellknownListName || 'none', // defaultList | flaggedEmails | none
        shared: !!l.isShared,
        open: open.length,
        completed: l.tasks.length - open.length,
        already: l.tasks.filter(t => done.has(t.id)).length,
        steps: l.tasks.reduce((n, t) => n + (t.checklistItems?.length || 0), 0),
        attachments: l.tasks.filter(t => t.hasAttachments).length,
        sample: open.slice(0, 4).map(t => String(t.title || '').slice(0, 80)),
        exists: projects.some(p => p.name.toLowerCase() === name.toLowerCase()),
      };
    });
  }

  // opts: { lists: [{ id, target: 'project'|'inbox' }], include_completed }
  // saveFile(buffer, name, type) => { id, name, size, type }  (bijlagen)
  async todoImport(userId, opts, { sync, saveFile, newId }) {
    const lists = await this.todoLoad(userId);
    const imported = this.store.msImported(userId);
    const projects = this.store.projectsOf(userId);
    const byName = new Map(projects.map(p => [p.name.toLowerCase(), p]));
    let maxSort = Math.max(0, ...projects.map(p => p.sort || 0));
    const now = Date.now();
    let t = now;
    const newProjects = [];
    const items = [];
    const pairs = [];
    let skipped = 0, attachFailed = 0;
    const want = new Map((opts.lists || []).map(x => [x.id, x.target === 'inbox' ? 'inbox' : 'project']));
    for (const l of lists) {
      if (!want.has(l.id)) continue;
      let projectId = null;
      if (want.get(l.id) === 'project') {
        const { emoji, name } = splitEmoji(l.displayName || 'Lijst');
        let p = byName.get(name.toLowerCase());
        if (!p) {
          p = { id: newId(), name, emoji: emoji || null, color: null, group_name: null, sort_mode: null, sort: ++maxSort, archived: false, created_at: now, updated_at: t++, deleted: false };
          byName.set(name.toLowerCase(), p);
          newProjects.push(p);
        }
        projectId = p.id;
      }
      let sort = now;
      for (const task of l.tasks) {
        if (imported.has(task.id)) { skipped++; continue; }
        const completed = task.status === 'completed';
        if (completed && !opts.include_completed) continue;
        const item = this.mapTask(task, { projectId, id: newId(), sort: sort++, updated_at: t++ });
        if (task.hasAttachments && saveFile) {
          try {
            const atts = await this.graphAll(userId, `/me/todo/lists/${encodeURIComponent(l.id)}/tasks/${encodeURIComponent(task.id)}/attachments`);
            for (const a of atts.slice(0, 20)) {
              let buf = a.contentBytes ? Buffer.from(a.contentBytes, 'base64') : null;
              if (!buf) buf = await this.graph(userId, `/me/todo/lists/${encodeURIComponent(l.id)}/tasks/${encodeURIComponent(task.id)}/attachments/${encodeURIComponent(a.id)}/$value`, { raw: true });
              item.attachments.push(await saveFile(buf, a.name || 'bijlage', a.contentType || 'application/octet-stream'));
            }
          } catch (e) { attachFailed++; this.log.error('Bijlage ophalen mislukt:', e.message); }
        }
        items.push(item);
        pairs.push([task.id, item.id]);
      }
    }
    const res = sync({ projects: newProjects, items });
    this.store.msMapImport(userId, pairs);
    return { imported: items.length, projects: newProjects.length, skipped, attach_failed: attachFailed, rejected: res.rejected };
  }

  mapTask(task, { projectId, id, sort, updated_at }) {
    const notesParts = [];
    const body = task.body?.content ? (task.body.contentType === 'html' ? htmlToText(task.body.content) : task.body.content).trim() : '';
    if (body) notesParts.push(body);
    for (const r of task.linkedResources || []) if (r.webUrl) notesParts.push(`${r.displayName || 'Link'}: ${r.webUrl}`);
    const due = graphDate(task.dueDateTime, this.tz);
    const created = Date.parse(task.createdDateTime) || updated_at;
    const reminder = task.isReminderOn && task.reminderDateTime ? parseGraphTime(task.reminderDateTime) : null;
    return {
      id,
      project_id: projectId,
      title: String(task.title || '(zonder titel)').trim().slice(0, 1000) || '(zonder titel)',
      notes: notesParts.join('\n\n').slice(0, 20000),
      due_date: due,
      due_time: null,
      priority: task.importance === 'high' ? 1 : task.importance === 'low' ? 3 : 2,
      repeat: mapRecurrence(task.recurrence),
      sort,
      done_at: task.status === 'completed' ? (parseGraphTime(task.completedDateTime) || updated_at) : null,
      archived_at: null,
      created_at: created,
      updated_at,
      deleted: false,
      steps: (task.checklistItems || []).map(c => ({ id: crypto.randomBytes(6).toString('hex'), title: String(c.displayName || '').slice(0, 500), done: !!c.isChecked })).filter(s => s.title),
      labels: (task.categories || []).map(String),
      reminder_at: reminder,
      my_day: null,
      attachments: [],
    };
  }
}

// ---------- hulpjes ----------
function httpError(status, message, code) { return Object.assign(new Error(message), { status, code }); }

function describeAuthError(j, fallback) {
  const e = j?.error;
  const d = String(j?.error_description || '');
  if (e === 'authorization_declined') return 'Je hebt het inloggen geweigerd.';
  if (e === 'expired_token') return 'De code is verlopen. Probeer het opnieuw.';
  if (e === 'invalid_grant') return 'De koppeling is verlopen of ingetrokken. Koppel opnieuw.';
  if (/AADSTS7000218|AADSTS70002/.test(d)) return 'In Azure staat "Openbare clientstromen toestaan" nog uit. Zet die op Ja (App-registratie → Verificatie) en probeer opnieuw.';
  if (/AADSTS700016/.test(d)) return 'Microsoft kent deze client-id niet. Controleer de client-id in de add-on-configuratie.';
  if (/AADSTS50059|AADSTS90072|AADSTS50020/.test(d)) return 'Dit account kan niet inloggen bij deze app. Gebruik een persoonlijk Microsoft-account (outlook.com/hotmail/live).';
  return d ? `${fallback} (${d.split('\n')[0].slice(0, 200)})` : fallback;
}

// Graph geeft { dateTime: '2026-12-15T12:20:00.0000000', timeZone: 'UTC' }
export function parseGraphTime(v) {
  if (!v) return null;
  if (typeof v === 'string') { const t = Date.parse(v); return Number.isFinite(t) ? t : null; }
  if (!v.dateTime) return null;
  const s = String(v.dateTime).replace(/(\.\d{3})\d*$/, '$1');
  const tz = v.timeZone || 'UTC';
  if (/^(UTC|Etc\/UTC|GMT)$/i.test(tz)) { const t = Date.parse(s + 'Z'); return Number.isFinite(t) ? t : null; }
  // andere tijdzone: als lokale tijd in die zone lezen (IANA), anders als UTC
  try { return zonedToUtc(s, tz); } catch { const t = Date.parse(s + 'Z'); return Number.isFinite(t) ? t : null; }
}

function zonedToUtc(s, tz) {
  const guess = Date.parse(s + 'Z');
  const off = tzOffset(guess, tz);
  return guess - off;
}
function tzOffset(ms, tz) {
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-CA', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23' })
    .formatToParts(new Date(ms)).map(x => [x.type, x.value]));
  return Date.UTC(+p.year, +p.month - 1, +p.day, +p.hour, +p.minute, +p.second) - Math.floor(ms / 1000) * 1000;
}

export function localYmd(ms, tz) {
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-CA', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit' })
    .formatToParts(new Date(ms)).map(x => [x.type, x.value]));
  return `${p.year}-${p.month}-${p.day}`;
}
function localMidnight(ymd, tz) { return zonedToUtc(`${ymd}T00:00:00.000`, tz); }
function formatTime(ms, tz) {
  return new Intl.DateTimeFormat('nl-NL', { timeZone: tz, hour: 'numeric', minute: '2-digit' }).format(new Date(ms));
}
function ymdAdd(ymd, n) {
  const [y, m, d] = ymd.split('-').map(Number);
  const x = new Date(Date.UTC(y, m - 1, d + n));
  return x.toISOString().slice(0, 10);
}

// Vervaldatum van een To Do-taak: middernacht in de tijdzone van de gebruiker, soms als UTC opgeslagen.
export function graphDate(v, tz) {
  if (!v?.dateTime) return null;
  const tzName = v.timeZone || 'UTC';
  if (/^(UTC|Etc\/UTC|GMT)$/i.test(tzName)) {
    const ms = parseGraphTime(v);
    if (ms == null) return null;
    // 23:00 UTC = middernacht in NL; gewoon de lokale datum nemen
    return localYmd(ms, tz);
  }
  return String(v.dateTime).slice(0, 10);
}

const WD = { sunday: 0, monday: 1, tuesday: 2, wednesday: 3, thursday: 4, friday: 5, saturday: 6 };
export function mapRecurrence(rec) {
  const p = rec?.pattern;
  if (!p?.type) return null;
  const i = Math.max(1, Math.min(365, Number(p.interval) || 1));
  switch (p.type) {
    case 'daily': return JSON.stringify({ f: 'd', i });
    case 'weekly': {
      const wd = [...new Set((p.daysOfWeek || []).map(d => WD[String(d).toLowerCase()]).filter(n => n != null))].sort();
      return JSON.stringify(wd.length ? { f: 'w', i, wd } : { f: 'w', i });
    }
    case 'absoluteMonthly': case 'relativeMonthly': return JSON.stringify({ f: 'm', i });
    case 'absoluteYearly': case 'relativeYearly': return JSON.stringify({ f: 'y', i });
    default: return null;
  }
}

// "🏠 Huis" → { emoji: '🏠', name: 'Huis' }
export function splitEmoji(s) {
  const m = String(s).trim().match(/^((?:\p{Extended_Pictographic}|\p{Emoji_Presentation})(?:️|‍|\p{Extended_Pictographic}|\p{Emoji_Modifier})*)\s*(.*)$/u);
  if (m && m[2]) return { emoji: m[1], name: m[2].slice(0, 200) };
  return { emoji: null, name: String(s).trim().slice(0, 200) || 'Lijst' };
}

function htmlToText(h) {
  return String(h)
    .replace(/<(br|\/p|\/div|\/li|\/h\d)\s*\/?>/gi, '\n')
    .replace(/<li[^>]*>/gi, '• ')
    .replace(/<[^>]+>/g, '')
    .replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'")
    .replace(/\n{3,}/g, '\n\n');
}
