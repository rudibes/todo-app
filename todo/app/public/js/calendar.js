// Outlook-afspraken (alleen lezen), opgehaald door de server en hier bewaard voor offline gebruik.
import { today, ymd, addDays, pad } from './dates.js';
import { esc } from './util.js';

const KEY = 'todo-events-v1';
export const cal = { connected: false, events: [], at: 0, from: null, to: null };

export function loadCachedEvents() {
  try {
    const c = JSON.parse(localStorage.getItem(KEY) || 'null');
    if (c && Array.isArray(c.events)) Object.assign(cal, c);
  } catch { /* geen cache */ }
}

let busy = null;
// Haalt afspraken van gisteren t/m 60 dagen vooruit. Geeft true als er iets veranderde.
export function refreshEvents(force = false) {
  if (busy) return busy;
  if (!force && Date.now() - cal.at < 120_000) return Promise.resolve(false);
  const from = ymd(addDays(new Date(), -1));
  const to = ymd(addDays(new Date(), 60));
  busy = fetch(`api/events?from=${from}&to=${to}`, { credentials: 'same-origin' })
    .then(r => (r.ok ? r.json() : null))
    .then(j => {
      if (!j) return false;
      const before = JSON.stringify([cal.connected, cal.events]);
      Object.assign(cal, { connected: !!j.connected, events: j.events || [], at: Date.now(), from, to });
      try { localStorage.setItem(KEY, JSON.stringify(cal)); } catch { /* vol */ }
      return before !== JSON.stringify([cal.connected, cal.events]);
    })
    .catch(() => false)
    .finally(() => { busy = null; });
  return busy;
}

export function clearEvents() {
  Object.assign(cal, { connected: false, events: [], at: 0 });
  try { localStorage.removeItem(KEY); } catch { /* geen opslag */ }
}

export const eventsOn = d => cal.events.filter(e => e.start_date <= d && e.end_date >= d);

const hm = ms => { const x = new Date(ms); return `${x.getHours()}:${pad(x.getMinutes())}`; };

function timeText(e, d) {
  if (e.all_day) return e.start_date === e.end_date ? 'Hele dag' : 'Meerdaags';
  const sd = ymd(new Date(e.start_ms)), ed = ymd(new Date(e.end_ms - 1));
  if (sd === ed) return `${hm(e.start_ms)}–${hm(e.end_ms)}`;
  if (d === sd) return `vanaf ${hm(e.start_ms)}`;
  if (d === ed) return `tot ${hm(e.end_ms)}`;
  return 'Hele dag';
}

// HTML-regels voor de afspraken op dag d.
export function eventsHtml(d) {
  const list = eventsOn(d);
  if (!list.length) return '';
  const now = Date.now();
  const isToday = d === today();
  return `<ul class="events">${list.map(e => {
    const past = isToday && !e.all_day && e.end_ms < now;
    const nowOn = isToday && !e.all_day && e.start_ms <= now && e.end_ms > now;
    const tag = e.web_link ? 'a' : 'div';
    const href = e.web_link ? ` href="${esc(e.web_link)}" target="_blank" rel="noopener"` : '';
    return `<li class="event${past ? ' past' : ''}${nowOn ? ' now' : ''}${e.show_as === 'free' ? ' free' : ''}"><${tag} class="event-in"${href}>
      <span class="event-time">${esc(timeText(e, d))}</span>
      <span class="event-body"><span class="event-title">${esc(e.subject)}</span>${e.location ? `<span class="event-loc">${esc(e.location)}</span>` : ''}</span>
    </${tag}></li>`;
  }).join('')}</ul>`;
}
