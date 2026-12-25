import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

// Every module the app loads (followed from js/app.js through its static and dynamic imports)
// is in the service worker's offline list, or under a folder it caches on first use; else the
// app breaks offline.
test('every app module is cached for offline use', () => {
  const root = path.resolve('.');
  const sw = fs.readFileSync(path.join(root, 'sw.js'), 'utf8');
  const shell = new Set([...sw.matchAll(/'\.\/([^']+\.(?:js|mjs))'/g)].map((m) => m[1]));
  const big = /\/(js\/vendor\/(ffmpeg|ort|mediapipe)\/|assets\/addons\/)/;
  const seen = new Set();
  const walk = (rel) => {
    if (seen.has(rel)) return;
    seen.add(rel);
    const src = fs.readFileSync(path.join(root, rel), 'utf8');
    for (const m of src.matchAll(/(?:import\s[^'"]*?from\s*|import\s*\(\s*|new Worker\(\s*new URL\(\s*)['"](\.{1,2}\/[^'"]+)['"]/g)) {
      const next = path.normalize(path.join(path.dirname(rel), m[1])).replace(/\\/g, '/');
      if (!/\.m?js$/.test(next) || !fs.existsSync(path.join(root, next))) continue;
      walk(next);
    }
  };
  walk('js/app.js');
  const missing = [...seen].filter((f) => !shell.has(f) && !big.test(`/${f}`));
  assert.deepEqual(missing, [], `not cached for offline: ${missing.join(', ')}`);
  assert.ok(seen.size > 40, `followed ${seen.size} modules`);
});

// The service worker serves the saved copy of each file first, so a release only reaches people
// when its cache name changes: it has to follow the app's version.
test('the offline cache is named after the app version', () => {
  const sw = fs.readFileSync('sw.js', 'utf8');
  const pkg = JSON.parse(fs.readFileSync('package.json', 'utf8')).version;
  const app = /APP_VERSION = '([^']+)'/.exec(fs.readFileSync('js/version.js', 'utf8'))[1];
  assert.equal(/const VERSION = 'creator-os-v([^']+)'/.exec(sw)[1], pkg);
  assert.equal(app, pkg);
});
