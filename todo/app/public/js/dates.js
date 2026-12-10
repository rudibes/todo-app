// Datumhulpjes. Datums worden opgeslagen als 'YYYY-MM-DD' (lokale tijd).
export const pad = n => String(n).padStart(2, '0');
export const ymd = d => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
export const parseYmd = s => { const [y, m, d] = s.split('-').map(Number); return new Date(y, m - 1, d); };
export const startOfDay = d => new Date(d.getFullYear(), d.getMonth(), d.getDate());
export const addDays = (d, n) => { const x = new Date(d.getFullYear(), d.getMonth(), d.getDate()); x.setDate(x.getDate() + n); return x; };
export const today = () => ymd(new Date());
export const daysBetween = (a, b) => Math.round((Date.UTC(b.getFullYear(), b.getMonth(), b.getDate()) - Date.UTC(a.getFullYear(), a.getMonth(), a.getDate())) / 86400000);

export const DAY_NAMES = ['zondag', 'maandag', 'dinsdag', 'woensdag', 'donderdag', 'vrijdag', 'zaterdag'];
export const DAY_SHORT = ['zo', 'ma', 'di', 'wo', 'do', 'vr', 'za'];
export const MONTH_SHORT = ['jan', 'feb', 'mrt', 'apr', 'mei', 'jun', 'jul', 'aug', 'sep', 'okt', 'nov', 'dec'];
export const MONTH_NAMES = ['januari', 'februari', 'maart', 'april', 'mei', 'juni', 'juli', 'augustus', 'september', 'oktober', 'november', 'december'];

// Maandag van de week waarin d valt.
export const mondayOf = d => addDays(d, -((d.getDay() + 6) % 7));

// Korte label: "Vandaag", "Morgen", "Gisteren", "vrijdag", "vr 12 dec", "vr 12 dec 2027"
export function dayLabel(s, now = new Date()) {
  const d = parseYmd(s);
  const diff = daysBetween(now, d);
  if (diff === 0) return 'Vandaag';
  if (diff === 1) return 'Morgen';
  if (diff === -1) return 'Gisteren';
  if (diff > 1 && diff < 7) return DAY_NAMES[d.getDay()];
  const base = `${DAY_SHORT[d.getDay()]} ${d.getDate()} ${MONTH_SHORT[d.getMonth()]}`;
  return d.getFullYear() === now.getFullYear() ? base : `${base} ${d.getFullYear()}`;
}

// Lange label voor kopjes: "vrijdag 12 december"
export function longDayLabel(s, now = new Date()) {
  const d = parseYmd(s);
  const base = `${DAY_NAMES[d.getDay()]} ${d.getDate()} ${MONTH_NAMES[d.getMonth()]}`;
  return d.getFullYear() === now.getFullYear() ? base : `${base} ${d.getFullYear()}`;
}

export const formatTime = t => (t ? t.replace(/^0(\d)/, '$1') : '');
