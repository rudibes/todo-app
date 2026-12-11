// Service worker: zorgt dat de app ook zonder verbinding opent.
// Verhoog VERSION bij elke nieuwe versie van de app.
const VERSION = '0.6.0';
const CACHE = `todo-${VERSION}`;
const SHELL = [
  './',
  'index.html',
  'app.css',
  'manifest.webmanifest',
  'js/main.js',
  'js/data.js',
  'js/parse.js',
  'js/dates.js',
  'js/repeat.js',
  'js/util.js',
  'js/editor.js', 'js/importui.js', 'js/listimport.js', 'js/msui.js', 'js/calendar.js', 'js/users.js',
  'js/notify.js',
  'icons/icon-192.png',
  'icons/icon-512.png',
];

self.addEventListener('install', e => {
  e.waitUntil(caches.open(CACHE).then(c => c.addAll(SHELL)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', e => {
  e.waitUntil(
    caches.keys()
      .then(keys => Promise.all(keys.filter(k => k.startsWith('todo-') && k !== CACHE).map(k => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', e => {
  const req = e.request;
  const url = new URL(req.url);
  if (req.method !== 'GET' || url.origin !== location.origin || url.pathname.includes('/api/')) return;
  // Pagina-navigatie (ook met ?add=1 of ?share=1): altijd de app-shell.
  if (req.mode === 'navigate') {
    e.respondWith(caches.match('index.html').then(r => r || fetch(req)));
    return;
  }
  e.respondWith(caches.match(req, { ignoreSearch: true }).then(r => r || fetch(req)));
});

// ---- pushmeldingen ----
self.addEventListener('push', e => {
  let msg = {};
  try { msg = e.data ? e.data.json() : {}; } catch { msg = { title: 'Todo', body: e.data ? e.data.text() : '' }; }
  e.waitUntil(self.registration.showNotification(msg.title || 'Todo', {
    body: msg.body || '',
    tag: msg.tag || undefined,
    icon: 'icons/icon-192.png',
    badge: 'icons/badge-96.png',
    data: { url: msg.url || './#/vandaag' },
  }));
});

self.addEventListener('notificationclick', e => {
  e.notification.close();
  const url = new URL(e.notification.data?.url || './#/vandaag', self.registration.scope).href;
  e.waitUntil((async () => {
    const wins = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    for (const w of wins) {
      if (w.url.startsWith(self.registration.scope)) {
        await w.focus();
        return w.navigate(url).catch(() => w.postMessage({ type: 'open', url }));
      }
    }
    return self.clients.openWindow(url);
  })());
});
