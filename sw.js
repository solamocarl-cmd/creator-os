// App-shell service worker. Shell files are cached so the app opens offline; media lives in
// IndexedDB and never passes through here. Bump VERSION when shell files change.

const VERSION = 'creator-os-v2.0.0';
const SHELL = [
  './',
  './index.html',
  './styles.css',
  './manifest.webmanifest',
  './assets/icon.svg',
  './assets/icon-192.png',
  './assets/icon-512.png',
  './js/app.js',
  './js/state.js',
  './js/db.js',
  './js/ui.js',
  './js/time.js',
  './js/timeline.js',
  './js/blueprint.js',
  './js/media.js',
  './js/jobs.js',
  './js/zip.js',
  './js/store.js',
  './js/preview.js',
  './js/studio.js',
  './js/screens/studio.js',
  './js/screens/projects.js',
  './js/screens/project.js',
  './js/screens/reference.js',
  './js/screens/footage.js',
  './js/screens/dna.js',
  './js/screens/render.js',
];

self.addEventListener('install', (event) => {
  event.waitUntil(caches.open(VERSION).then((c) => c.addAll(SHELL)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== VERSION).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  );
});

// Network first for shell files (so updates show up), cache as the offline fallback.
self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;
  event.respondWith(
    fetch(req)
      .then((res) => {
        if (res.ok && res.type === 'basic') {
          const copy = res.clone();
          caches.open(VERSION).then((c) => c.put(req, copy));
        }
        return res;
      })
      .catch(() => caches.match(req, { ignoreSearch: true }).then((hit) => hit || (req.mode === 'navigate' ? caches.match('./index.html') : Response.error()))),
  );
});
