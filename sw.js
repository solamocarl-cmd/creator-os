// App-shell service worker. Shell files are cached so the app opens offline; media lives in
// IndexedDB and never passes through here. Bump VERSION when shell files change.
// The ONNX runtime WASM (about 26 MB) and AI models are not precached: they are fetched
// the first time you transcribe or index footage, then kept (WASM here, models in the
// transformers cache) so those features work offline afterwards.

const VERSION = 'creator-os-v5.6.0';

// Cross-origin isolation, so the video converter can use every CPU core (about 3x faster).
// GitHub Pages can't send these headers, so the worker adds them to the app's own responses.
// Only in Chromium 110+, which can still show the TikTok embed (iframe "credentialless");
// other browsers keep the one-thread converter and every embed. "credentialless" (not
// "require-corp") lets cross-site images and API calls load as they do now.
const ISOLATE = (() => {
  const ua = self.navigator?.userAgent || '';
  const m = /Chrom(?:e|ium)\/(\d+)/.exec(ua);
  return !!m && Number(m[1]) >= 110 && !/Firefox\//.test(ua);
})();
function isolated(res) {
  if (!ISOLATE || !res || res.type === 'opaque' || res.type === 'opaqueredirect' || res.status < 200) return res;
  const headers = new Headers(res.headers);
  headers.set('Cross-Origin-Opener-Policy', 'same-origin');
  headers.set('Cross-Origin-Embedder-Policy', 'credentialless');
  return new Response(res.body, { status: res.status, statusText: res.statusText, headers });
}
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
  './assets/fonts/anton-400.woff2',
  './assets/fonts/inter-var.woff2',
  './assets/fonts/inter-var-italic.woff2',
  './assets/fonts/poppins-500.woff2',
  './assets/fonts/poppins-600.woff2',
  './assets/fonts/poppins-700.woff2',
  './assets/fonts/playfair-italic-var.woff2',
  './assets/fonts/instrument-serif-italic.woff2',
  './js/ai-claude.js',
  './js/ai-local.js',
  './js/asr-lang.js',
  './js/align.js',
  './js/app.js',
  './js/autopilot.js',
  './js/backup.js',
  './js/review.js',
  './js/picture.js',
  './js/edit-styles.js',
  './js/safe-zones.js',
  './js/revisions.js',
  './js/edit-stats.js',
  './js/face.js',
  './js/headlines.js',
  './js/voice.js',
  './js/series.js',
  './js/results.js',
  './js/drafts.js',
  './js/looks.js',
  './js/safety.js',
  './js/version.js',
  './js/blueprint.js',
  './js/editplan.js',
  './js/goals.js',
  './js/look.js',
  './js/look-pro.js',
  './js/scenes.js',
  './js/addons.js',
  './js/addon-sheets.js',
  './assets/addons/thumbs.webp',
  './assets/addons/thumbs.accent.webp',
  './assets/addons/thumbs.over.webp',
  './js/overlay-bake.js',
  './js/soundtrack.js',
  './js/soundtrack-build.js',
  './js/workers/soundtrack-worker.js',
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
  './js/screens/make.js',
  './js/screens/more.js',
  './js/screens/claude-ui.js',
  './js/screens/convert-ui.js',
  './js/screens/dna.js',
  './js/screens/footage.js',
  './js/screens/goal-ui.js',
  './js/screens/guide.js',
  './js/screens/help.js',
  './js/screens/post-ui.js',
  './js/screens/project.js',
  './js/screens/blueprint-preview.js',
  './js/screens/link-record.js',
  './js/screens/track-view.js',
  './js/edit-ops.js',
  './js/icons.js',
  './js/motion-graphics.js',
  './js/mix.js',
  './js/templates.js',
  './js/team.js',
  './js/ref-read.js',
  './js/ref-reader.js',
  './js/screens/ref-look-ui.js',
  './js/free-design.js',
  './js/ai-team.js',
  './js/template-preview.js',
  './js/style-preview.js',
  './js/screens/templates.js',
  './js/voice-note.js',
  './js/screens/projects.js',
  './js/screens/quick.js',
  './js/screens/recorder.js',
  './js/screens/reference.js',
  './js/screens/render.js',
  './js/screens/export-ui.js',
  './js/screens/safe.js',
  './js/screens/editor-ai.js',
  './js/screens/styles-ui.js',
  './js/screens/editor-tools.js',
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
// The animation sheets (assets/addons, three layers each, 4.9 MB in all) are not precached either: each is
// fetched the first time a timeline uses it, then kept by the same handler.
// The converter engines (vendor/ffmpeg, ~31 MB each) are not precached: they are fetched the
// first time a video needs converting, then kept by the fetch handler below.
// Settings → Get ready for offline fetches all of them (and the AI models) at once.
//
// Those big files live in RUNTIME, a cache that survives app updates, so an update never
// makes you download 100 MB again before working offline. Only the old shell caches are
// removed on update; the AI models' own cache (transformers-cache) is never touched.
const RUNTIME = 'creator-os-runtime';
const BIG = /\/(js\/vendor\/(ffmpeg|ort|mediapipe)\/|assets\/addons\/)/;

// Fresh copies on install (cache: 'reload'), never the browser's possibly older HTTP copy, so a
// new version's cache holds exactly that version's files.
self.addEventListener('install', (event) => {
  event.waitUntil(caches.open(VERSION)
    .then((c) => c.addAll(SHELL.map((u) => new Request(u, { cache: 'reload' }))))
    .then(() => self.skipWaiting()));
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k.startsWith('creator-os-v') && k !== VERSION).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  );
});

// Cache first. Every file of one version is the same file, so the copy saved with this version
// is always right, and the app opens at once, with or without a connection (before, it waited
// for the network on every file, every time). A new version comes with a new sw.js (the
// browser checks it on every visit), which saves the new files and tells the page to reload.
// The big files (BIG) keep their names across versions: a vendored engine that changes gets a
// new file name, so a saved copy is never stale.
// Anything not saved yet comes from the network and is saved for next time.
self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin || url.pathname.startsWith('/__')) return;
  const big = BIG.test(url.pathname);
  const nav = req.mode === 'navigate' && /\/(index\.html)?$/.test(url.pathname);
  event.respondWith((async () => {
    const cache = await caches.open(big ? RUNTIME : VERSION);
    const hit = await cache.match(nav ? './index.html' : req, { ignoreSearch: nav });
    if (hit) return isolated(hit);
    try {
      const res = await fetch(req);
      if (res.ok && res.type === 'basic' && res.status === 200) cache.put(req, res.clone());
      return isolated(res);
    } catch (e) {
      const any = await caches.match(req, { ignoreSearch: true });
      if (any) return isolated(any);
      return req.mode === 'navigate' ? (await caches.match('./index.html')) || Response.error() : Response.error();
    }
  })());
});
