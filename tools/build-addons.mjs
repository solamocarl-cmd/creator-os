#!/usr/bin/env node
// Renders the add-on animations (tools/remotion-starter/src/addons) with Remotion and packs
// each into one WebP sheet for the app: assets/addons/<id>.webp, frames left to right, top to
// bottom, with transparent padding between them, plus js/addon-sheets.js describing them.
//
//   node tools/build-addons.mjs            all of them
//   node tools/build-addons.mjs like wow   just these (the others keep their sheets)
//   node tools/build-addons.mjs --index    only js/addon-sheets.js and the picker's stills
//
// Needs Node, FFmpeg with libwebp, and the Remotion project's packages
// (cd tools/remotion-starter && npm install, or a link to /opt/remotion-starter/node_modules).
import { execFileSync, execFile } from 'node:child_process';
import { mkdtempSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';

const run = promisify(execFile);
const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const project = join(root, 'tools/remotion-starter');
const outDir = join(root, 'assets/addons');
const addons = JSON.parse(readFileSync(join(project, 'src/addons/addons.json'), 'utf8'));
const only = process.argv.slice(2).filter((x) => !x.startsWith('--'));
const indexOnly = process.argv.includes('--index');
const PAD = 4; // transparent pixels between frames, so lossy blocks never bleed into a neighbour
const MAX_SIDE = 4096; // phones decode images up to this size on a side without trouble
const QUALITY = 82;
const THUMB = 128;

// The frame that shows an animation best when it can't move: where it settles.
export function heroFrame(a) {
  if (Number.isInteger(a.hero)) return a.hero;
  if (a.end === 'hold') return a.frames - 1;
  if (a.end === 'loop') return Math.min(a.frames - 1, (a.loopFrom ?? 0) + 3);
  return Math.floor(a.frames * 0.45);
}

export function layout(a) {
  let cols = Math.max(1, Math.ceil(Math.sqrt((a.frames * a.h) / a.w)));
  while (cols > 1 && cols * (a.w + PAD) - PAD > MAX_SIDE) cols--;
  const rows = Math.ceil(a.frames / cols);
  if (rows * (a.h + PAD) - PAD > MAX_SIDE) throw new Error(`${a.id}: ${a.frames} frames of ${a.w}×${a.h} don't fit in a ${MAX_SIDE} px sheet`);
  return { cols, rows };
}

// The layers each animation is drawn in (see Addons.tsx): under, accent (white, the app
// paints it in the accent colour), over. A layer with nothing in it gets no file.
export const LAYERS = ['under', 'accent', 'over'];
const layerFile = (id, layer) => (layer === 'under' ? `${id}.webp` : `${id}.${layer}.webp`);

// The most opaque pixel of an image (0 means there is nothing in it).
function maxAlpha(file) {
  const out = execFileSync('ffmpeg', ['-v', 'error', '-i', file, '-vf', 'format=rgba,alphaextract,signalstats,metadata=print:key=lavfi.signalstats.YMAX:file=-', '-f', 'null', '-'], { encoding: 'utf8' });
  return Math.max(0, ...[...out.matchAll(/YMAX=(\d+)/g)].map((m) => Number(m[1])));
}

async function buildLayer(a, layer, tmp) {
  const seq = join(tmp, `${a.id}-${layer}`);
  await run('npx', ['remotion', 'render', 'src/index.ts', `Addon-${a.id}`, seq, '--sequence', '--image-format=png', `--props=${JSON.stringify({ layer })}`, '--concurrency=2', '--log=error'], { cwd: project, maxBuffer: 64 << 20 });
  const files = readdirSync(seq).filter((f) => f.endsWith('.png')).sort();
  if (files.length !== a.frames) throw new Error(`${a.id} ${layer}: rendered ${files.length} frames, expected ${a.frames}`);
  const digits = files[0].match(/(\d+)\.png$/)[1].length;
  const { cols, rows } = layout(a);
  const out = join(outDir, layerFile(a.id, layer));
  await run('ffmpeg', ['-v', 'error', '-y', '-framerate', '30', '-i', join(seq, `element-%0${digits}d.png`),
    '-vf', `tile=${cols}x${rows}:padding=${PAD}:color=0x00000000`, '-frames:v', '1',
    '-c:v', 'libwebp', '-pix_fmt', 'yuva420p', '-quality', String(QUALITY), '-compression_level', '6', out]);
  rmSync(seq, { recursive: true, force: true });
  if (maxAlpha(out) < 8) {
    rmSync(out);
    return 0;
  }
  return statSync(out).size;
}

async function build(a, tmp) {
  const t0 = Date.now();
  for (const layer of LAYERS) rmSync(join(outDir, layerFile(a.id, layer)), { force: true });
  const sizes = [];
  for (const layer of LAYERS) sizes.push(await buildLayer(a, layer, tmp));
  const { cols, rows } = layout(a);
  console.log(`${a.id}: ${a.frames} frames ${a.w}×${a.h} → ${cols}×${rows} sheets, ${LAYERS.map((l, i) => `${l} ${sizes[i] ? `${(sizes[i] / 1024).toFixed(0)} KB` : 'empty'}`).join(', ')} (${((Date.now() - t0) / 1000).toFixed(1)} s)`);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  execFileSync('ffmpeg', ['-hide_banner', '-h', 'encoder=libwebp'], { stdio: 'ignore' });
  mkdirSync(outDir, { recursive: true });
  const tmp = mkdtempSync(join(tmpdir(), 'addons-'));
  const todo = indexOnly ? [] : addons.filter((a) => !only.length || only.includes(a.id));
  // The first one alone, so the parallel renders after it share Remotion's bundle cache.
  const queue = [...todo];
  if (queue.length) await build(queue.shift(), tmp);
  await Promise.all([0, 1].map(async () => {
    for (let a = queue.shift(); a; a = queue.shift()) await build(a, tmp);
  }));
  rmSync(tmp, { recursive: true, force: true });

  const sheets = addons.map((a) => {
    const files = Object.fromEntries(LAYERS.map((l) => [l, existsSync(join(outDir, layerFile(a.id, l))) ? `assets/addons/${layerFile(a.id, l)}` : null]));
    if (!files.under && !files.accent) throw new Error(`${a.id}: no sheets yet, build it first`);
    const bytes = LAYERS.reduce((n, l) => n + (files[l] ? statSync(join(root, files[l])).size : 0), 0);
    return { ...a, ...layout(a), pad: PAD, fps: 30, file: files.under, accentFile: files.accent, overFile: files.over, bytes };
  });
  // One still of each, side by side, per layer, for the picker's buttons (so they show, in
  // the accent colour, without downloading every sheet): a THUMB-px square each.
  const thumbs = {};
  for (const layer of LAYERS) {
    const inputs = [];
    const parts = [];
    sheets.forEach((a, i) => {
      const file = layer === 'under' ? a.file : layer === 'accent' ? a.accentFile : a.overFile;
      if (!file) {
        inputs.push('-f', 'lavfi', '-i', `color=c=black@0.0:s=${THUMB}x${THUMB}`);
        parts.push(`[${i}:v]format=rgba,colorchannelmixer=aa=0[t${i}]`);
        return;
      }
      const k = heroFrame(a);
      const x = (k % a.cols) * (a.w + PAD);
      const y = Math.floor(k / a.cols) * (a.h + PAD);
      inputs.push('-i', join(root, file));
      parts.push(`[${i}:v]crop=${a.w}:${a.h}:${x}:${y},format=rgba,scale=${THUMB}:${THUMB}:force_original_aspect_ratio=decrease,pad=${THUMB}:${THUMB}:(ow-iw)/2:(oh-ih)/2:color=0x00000000[t${i}]`);
    });
    const out = join(outDir, layer === 'under' ? 'thumbs.webp' : `thumbs.${layer}.webp`);
    execFileSync('ffmpeg', ['-v', 'error', '-y', ...inputs, '-filter_complex', `${parts.join(';')};${sheets.map((_, i) => `[t${i}]`).join('')}hstack=${sheets.length}`,
      '-frames:v', '1', '-c:v', 'libwebp', '-pix_fmt', 'yuva420p', '-quality', '88', out]);
    thumbs[layer] = `assets/addons/${layer === 'under' ? 'thumbs.webp' : `thumbs.${layer}.webp`}`;
  }
  writeFileSync(join(root, 'js/addon-sheets.js'), `// Made by tools/build-addons.mjs from tools/remotion-starter/src/addons/addons.json. Don't edit.
// Each sheet: frames of w×h, \`cols\` to a row with \`pad\` transparent pixels between them, at \`fps\`.
// end: 'hold' stays on the last frame, 'loop' repeats from loopFrom, 'once' is gone after the last frame.
// Drawn in three layers: file (under), accentFile (white: painted in the accent colour), overFile
// (on top); a layer with nothing in it is null.
export const ADDON_SHEETS = ${JSON.stringify(sheets, null, 1)};

// A still of each (in the order above), ${THUMB} px square, side by side, in the same three layers.
export const ADDON_THUMBS = ${JSON.stringify({ size: THUMB, file: thumbs.under, accentFile: thumbs.accent, overFile: thumbs.over })};
`);
  console.log(`js/addon-sheets.js: ${sheets.length} animations, ${(sheets.reduce((s, x) => s + x.bytes, 0) / 1048576).toFixed(1)} MB in all`);
}
