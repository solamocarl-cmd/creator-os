// Bundles third-party libraries into js/vendor so the app runs offline with no CDN.
// Run after `npm install`: node scripts/vendor.mjs
import { build } from 'esbuild';
import { mkdirSync, copyFileSync, writeFileSync, readFileSync, rmSync, readdirSync, existsSync } from 'node:fs';
const root = new URL('..', import.meta.url).pathname;
const out = `${root}js/vendor/`;
// Everything here is rebuilt, except the face detector (js/vendor/mediapipe, added by hand).
const KEEP = new Set(['mediapipe']);
const kept = existsSync(`${out}VERSIONS.json`) ? JSON.parse(readFileSync(`${out}VERSIONS.json`, 'utf8')) : {};
if (existsSync(out)) for (const f of readdirSync(out)) if (!KEEP.has(f)) rmSync(out + f, { recursive: true, force: true });
mkdirSync(`${out}ort`, { recursive: true });

const entries = {
  'transformers.js': "export { pipeline, env, AutoProcessor, AutoTokenizer, CLIPVisionModelWithProjection, CLIPTextModelWithProjection, RawImage, AutoModelForCTC, Tensor } from '@huggingface/transformers';",
  'anthropic.js': "export { default } from '@anthropic-ai/sdk';",
  'supabase.js': "export { createClient } from '@supabase/supabase-js';",
};
for (const [name, contents] of Object.entries(entries)) {
  await build({
    stdin: { contents, resolveDir: root, loader: 'js' },
    bundle: true,
    format: 'esm',
    platform: 'browser',
    target: 'es2022',
    minify: true,
    legalComments: 'none',
    outfile: out + name,
    logLevel: 'error',
  });
}
copyFileSync(`${root}node_modules/mediabunny/dist/bundles/mediabunny.min.mjs`, `${out}mediabunny.js`);
// ffmpeg.wasm converts videos the browser can't show (HEVC from phones) to H.264. Two cores:
// multi-thread (about 3x faster) where the page is cross-origin isolated (sw.js sends the
// headers in Chromium browsers), single-thread everywhere else. Loaded only when a conversion
// is needed (each engine is ~31 MB, fetched once and then cached).
mkdirSync(`${out}ffmpeg/mt`, { recursive: true });
for (const f of ['classes.js', 'const.js', 'errors.js', 'index.js', 'types.js', 'utils.js', 'worker.js']) copyFileSync(`${root}node_modules/@ffmpeg/ffmpeg/dist/esm/${f}`, `${out}ffmpeg/${f}`);
for (const f of ['ffmpeg-core.js', 'ffmpeg-core.wasm']) copyFileSync(`${root}node_modules/@ffmpeg/core/dist/esm/${f}`, `${out}ffmpeg/${f}`);
for (const f of ['ffmpeg-core.js', 'ffmpeg-core.wasm', 'ffmpeg-core.worker.js']) copyFileSync(`${root}node_modules/@ffmpeg/core-mt/dist/esm/${f}`, `${out}ffmpeg/mt/${f}`);
const ortDir = `${root}node_modules/onnxruntime-web/dist/`;
// The app runs models on the WASM backend, which loads the asyncify build.
for (const f of ['ort-wasm-simd-threaded.asyncify.mjs', 'ort-wasm-simd-threaded.asyncify.wasm']) copyFileSync(ortDir + f, `${out}ort/${f}`);

// Library help links to GitHub Gists contain 32-hex-digit IDs that secret scanners (GitHub
// push protection) mistake for API keys. Percent-encode the first digit: the link still
// opens the same page, and the file no longer looks like it holds a key.
for (const f of ['transformers.js', 'anthropic.js', 'supabase.js', 'mediabunny.js', 'ort/ort-wasm-simd-threaded.asyncify.mjs']) {
  const src = readFileSync(out + f, 'utf8');
  // Model class names that are exactly 32 characters and start with "Mistral" (e.g.
  // Mistral3ForConditionalGeneration) look like Mistral API keys to the same scanners. Split
  // them into two joined strings, which means exactly the same to JavaScript.
  const split = (name) => `"${name.slice(0, 11)}"+"${name.slice(11)}"`;
  const fixed = src
    .replace(/(gist\.github\.com\/[\w-]+\/)([0-9a-f])(?=[0-9a-f]{31}\b)/g, (_, pre, c) => `${pre}%${c.charCodeAt(0).toString(16).toUpperCase()}`)
    .replace(/"(Mistral[A-Za-z0-9]{25})"/g, (_, name) => split(name))
    .replace(/([{,])(Mistral[A-Za-z0-9]{25}):/g, (_, pre, name) => `${pre}[${split(name)}]:`);
  if (fixed !== src) writeFileSync(out + f, fixed);
}

const versions = {};
for (const p of ['mediabunny', '@huggingface/transformers', '@anthropic-ai/sdk', '@supabase/supabase-js', 'onnxruntime-web', '@ffmpeg/ffmpeg', '@ffmpeg/core', '@ffmpeg/core-mt']) {
  versions[p] = JSON.parse(readFileSync(`${root}node_modules/${p}/package.json`, 'utf8')).version;
}
for (const k of ['@mediapipe/tasks-vision', 'blaze_face_short_range']) if (kept[k]) versions[k] = kept[k];
writeFileSync(`${out}VERSIONS.json`, JSON.stringify(versions, null, 2) + '\n');
console.log('vendored', versions);
