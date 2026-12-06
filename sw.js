// App-shell service worker. Shell files are cached so the app opens offline; media lives in
// IndexedDB and never passes through here. Bump VERSION when shell files change.
// The ONNX runtime WASM (about 26 MB) and AI models are not precached: they are fetched
// the first time you transcribe or index footage, then kept (WASM here, models in the
// transformers cache) so those features work offline afterwards.

const VERSION = 'creator-os-v3.0.0';
const SHELL = [
  './',
  './index.html',
  './styles.css',
  './manifest.webmanifest',
  './assets/icon.svg',
  './assets/icon-192.png',
  './assets/icon-512.png',
  './assets/fonts/silkscreen-400.woff2',
  './assets/fonts/silkscreen-700.woff2',
  './js/ai-claude.js',
  './js/ai-local.js',
  './js/app.js',
  './js/autopilot.js',
  './js/blueprint.js',
  './js/cloud.js',
  './js/convert.js',
  './js/cuts.js',
  './js/db.js',
  './js/jobs.js',
  './js/links.js',
  './js/loudness.js',
  './js/media.js',
  './js/posts.js',
  './js/preview.js',
  './js/probe.js',
  './js/render-browser.js',
  './js/semantic.js',
  './js/state.js',
  './js/motion.js',
  './js/store.js',
  './js/studio.js',
  './js/sync.js',
  './js/time.js',
  './js/timeline.js',
  './js/ui.js',
  './js/words.js',
  './js/zip.js',
  './js/screens/add.js',
  './js/screens/claude-ui.js',
  './js/screens/convert-ui.js',
  './js/screens/dna.js',
  './js/screens/footage.js',
  './js/screens/guide.js',
  './js/screens/help.js',
  './js/screens/post-ui.js',
  './js/screens/project.js',
  './js/screens/projects.js',
  './js/screens/quick.js',
  './js/screens/recorder.js',
  './js/screens/reference.js',
  './js/screens/render.js',
  './js/screens/settings.js',
  './js/screens/studio.js',
  './js/screens/tapper.js',
  './js/screens/today.js',
  './js/workers/ai-worker.js',
  './js/vendor/anthropic.js',
  './js/vendor/mediabunny.js',
  './js/vendor/supabase.js',
  './js/vendor/transformers.js',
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
