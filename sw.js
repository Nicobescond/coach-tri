// Service worker : l'application s'ouvre hors connexion. Incrémentez VERSION à chaque mise en ligne.
const VERSION = 'coach-tri-v17';
const SHELL = [
  './', 'index.html', 'manifest.json', 'css/app.css', 'tests/demo.html',
  'js/app.js', 'js/util.js', 'js/db.js', 'js/load.js', 'js/plan.js', 'js/strava.js', 'js/coach.js', 'js/config.js', 'js/sync.js', 'js/wellness.js', 'js/metrics.js', 'js/demo.js',
  'js/views/common.js', 'js/views/today.js', 'js/views/week.js', 'js/views/goals.js', 'js/views/analyse.js', 'js/views/settings.js', 'js/views/coach.js',
  'icons/coach-tri-photos-192.png', 'icons/coach-tri-photos-512.png',
  'icons/coach-tri-photos-apple.png', 'icons/coach-tri-photos-maskable.png',
  'images/swim.webp', 'images/bike.webp', 'images/run.webp',
];

self.addEventListener('install', (e) => {
  const requests = SHELL.map((path) => new Request(new URL(path, self.registration.scope), { cache: 'reload' }));
  e.waitUntil(caches.open(VERSION).then((c) => c.addAll(requests)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (e) => {
  e.waitUntil(caches.keys().then((keys) => Promise.all(keys.filter((k) => k !== VERSION).map((k) => caches.delete(k))))
    .then(() => self.clients.claim()));
});

// Réseau d'abord pour l'application (mises à jour immédiates), cache en secours hors connexion.
self.addEventListener('fetch', (e) => {
  const url = new URL(e.request.url);
  if (e.request.method !== 'GET') return;
  const sameOrigin = url.origin === location.origin;
  const isChart = url.hostname === 'cdnjs.cloudflare.com';
  if (!sameOrigin && !isChart) return; // Worker, Strava : jamais mis en cache
  e.respondWith(
    (sameOrigin ? fetch(e.request, { cache: 'no-cache' }) : fetch(e.request)).then((res) => {
      if (res.ok || res.type === 'opaque') {
        const copy = res.clone();
        caches.open(VERSION).then((c) => c.put(e.request, copy));
      }
      return res;
    }).catch(() => caches.match(e.request, { ignoreSearch: true }).then((r) => r || caches.match('index.html'))),
  );
});
