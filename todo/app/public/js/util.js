// Gedeelde hulpjes voor de schermen.
export const $ = s => document.querySelector(s);
export const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
export const short = (s, n = 40) => (s.length > n ? s.slice(0, n - 1) + '…' : s);
export const isDesktop = () => matchMedia('(min-width: 900px)').matches;
export const INGRESS = location.pathname.includes('/api/hassio_ingress/');

export const COLORS = [
  { key: 'blue', label: 'Blauw', css: '#2f6fed' },
  { key: 'green', label: 'Groen', css: '#1f9d55' },
  { key: 'teal', label: 'Turquoise', css: '#0f9fa8' },
  { key: 'purple', label: 'Paars', css: '#7c4ddb' },
  { key: 'pink', label: 'Roze', css: '#d6409f' },
  { key: 'red', label: 'Rood', css: '#d93a3f' },
  { key: 'orange', label: 'Oranje', css: '#e07b12' },
  { key: 'yellow', label: 'Geel', css: '#c9a100' },
  { key: 'gray', label: 'Grijs', css: '#7d8594' },
];
export const colorCss = key => COLORS.find(c => c.key === key)?.css || null;

export const ICON = {
  today: '<svg viewBox="0 0 24 24"><rect x="3.5" y="5" width="17" height="15" rx="3"/><path d="M3.5 10h17M8 3v4M16 3v4"/><circle cx="12" cy="15" r="1.8" class="fill"/></svg>',
  upcoming: '<svg viewBox="0 0 24 24"><rect x="3.5" y="5" width="17" height="15" rx="3"/><path d="M3.5 10h17M8 3v4M16 3v4M8 14h2M14 14h2M8 17h2"/></svg>',
  inbox: '<svg viewBox="0 0 24 24"><path d="M4 13l2.5-7.5h11L20 13v5a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2z"/><path d="M4 13h4.5l1 2.5h5l1-2.5H20"/></svg>',
  projects: '<svg viewBox="0 0 24 24"><path d="M9 6h11M9 12h11M9 18h11"/><circle cx="4.5" cy="6" r="1.2" class="fill"/><circle cx="4.5" cy="12" r="1.2" class="fill"/><circle cx="4.5" cy="18" r="1.2" class="fill"/></svg>',
  search: '<svg viewBox="0 0 24 24"><circle cx="11" cy="11" r="6.5"/><path d="M16 16l4.5 4.5"/></svg>',
  notes: '<svg viewBox="0 0 24 24"><path d="M5 7h14M5 12h14M5 17h9"/></svg>',
  folder: '<svg viewBox="0 0 24 24"><path d="M3.5 7a2 2 0 0 1 2-2h4l2 2.5h7a2 2 0 0 1 2 2V17a2 2 0 0 1-2 2h-13a2 2 0 0 1-2-2z"/></svg>',
  sun: '<svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="4"/><path d="M12 2.5v2M12 19.5v2M2.5 12h2M19.5 12h2M5.3 5.3l1.4 1.4M17.3 17.3l1.4 1.4M5.3 18.7l1.4-1.4M17.3 6.7l1.4-1.4"/></svg>',
  repeat: '<svg viewBox="0 0 24 24"><path d="M17 3l3 3-3 3"/><path d="M4 11V9a3 3 0 0 1 3-3h13"/><path d="M7 21l-3-3 3-3"/><path d="M20 13v2a3 3 0 0 1-3 3H4"/></svg>',
  bell: '<svg viewBox="0 0 24 24"><path d="M6 16V11a6 6 0 0 1 12 0v5l1.5 2h-15z"/><path d="M10 20.5a2 2 0 0 0 4 0"/></svg>',
  steps: '<svg viewBox="0 0 24 24"><rect x="3.5" y="4" width="6" height="6" rx="1.5"/><path d="M5 7l1.2 1.2L8.5 6"/><path d="M13 7h7.5M13 17h7.5"/><rect x="3.5" y="14" width="6" height="6" rx="1.5"/></svg>',
  clip: '<svg viewBox="0 0 24 24"><path d="M20 11.5l-7.8 7.8a5 5 0 0 1-7-7l8-8a3.3 3.3 0 0 1 4.7 4.7l-8 8a1.7 1.7 0 0 1-2.4-2.4l7.4-7.4"/></svg>',
  handle: '<svg viewBox="0 0 24 24"><circle cx="9" cy="6" r="1.4" class="fill"/><circle cx="15" cy="6" r="1.4" class="fill"/><circle cx="9" cy="12" r="1.4" class="fill"/><circle cx="15" cy="12" r="1.4" class="fill"/><circle cx="9" cy="18" r="1.4" class="fill"/><circle cx="15" cy="18" r="1.4" class="fill"/></svg>',
  plus: '<svg viewBox="0 0 24 24"><path d="M12 5v14M5 12h14"/></svg>',
  x: '<svg viewBox="0 0 24 24"><path d="M6 6l12 12M18 6L6 18"/></svg>',
};

export function projectIcon(p) {
  if (p?.emoji) return `<span class="emoji">${esc(p.emoji)}</span>`;
  const c = colorCss(p?.color);
  return c ? ICON.folder.replace('<svg ', `<svg style="color:${c}" `) : ICON.folder;
}

export function formatSize(n) {
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${Math.round(n / 102.4) / 10} kB`;
  return `${Math.round(n / 104857.6) / 10} MB`;
}

// ---- melding onderin ----
let toastTimer = null;
export function toast(msg, undo) {
  const el = $('#toast');
  el.innerHTML = `<span>${esc(msg)}</span>${undo ? '<button type="button">Ongedaan maken</button>' : ''}`;
  el.hidden = false;
  requestAnimationFrame(() => el.classList.add('show'));
  clearTimeout(toastTimer);
  if (undo) el.querySelector('button').onclick = () => { undo(); hideToast(); };
  toastTimer = setTimeout(hideToast, undo ? 5000 : 2500);
}
export function hideToast() {
  const el = $('#toast');
  el.classList.remove('show');
  setTimeout(() => { if (!el.classList.contains('show')) el.hidden = true; }, 250);
}
