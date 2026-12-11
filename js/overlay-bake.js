// Draws the animated captions, cards, emoji and add-on animations of a timeline version as transparent PNG
// pictures, once per distinct picture, plus an FFmpeg concat list that says how long each
// one stays up. Goes into the render package, so the FFmpeg worker lays exactly what the app
// draws over the video: the word-by-word highlight, the bouncing title, the emoji pops.
// The progress bar is left to the worker (it moves every frame).

import { overlaysAt, frameKey, drawOverlays, DEFAULT_LOOK, loadLookFonts } from './look.js';
import { timelineDuration } from './timeline.js';
import { preloadAddons } from './addons.js';

const pad = (n) => String(n).padStart(5, '0');

/**
 * A plan of runs: consecutive frames with the same picture. Pure.
 * Returns { runs: [{ key, from, frames, items }], keys: Map(key -> index) }.
 */
export function overlayRuns(snapshot, rate, look) {
  const total = timelineDuration(snapshot);
  const runs = [];
  for (let f = 0; f < total; f++) {
    const items = overlaysAt(snapshot, f, rate);
    const key = frameKey(items, look);
    const last = runs[runs.length - 1];
    if (last && last.key === key) last.frames++;
    else runs.push({ key, from: f, frames: 1, items });
  }
  return runs;
}

/**
 * The FFmpeg concat list for runs, where files[i] is the picture of runs[i].
 * Durations are exact frame counts at the project rate.
 */
export function concatList(runs, files, rate) {
  const lines = ['ffconcat version 1.0'];
  runs.forEach((r, i) => {
    lines.push(`file ${files[i]}`, `duration ${((r.frames * rate.den) / rate.num).toFixed(9)}`);
  });
  // The concat demuxer only uses the last duration when the file is listed once more.
  if (runs.length) lines.push(`file ${files[files.length - 1]}`);
  return `${lines.join('\n')}\n`;
}

/**
 * Bakes the overlays of a timeline version (its snapshot) at W×H.
 * Returns { entries: [{ name, data }], list (concat text), pictures, runs } with names
 * relative to the overlay folder, or null when there is nothing to draw.
 */
export async function bakeOverlays(snapshot, project, { onProgress = () => {} } = {}) {
  const rate = snapshot.rate || project.rate;
  const W = project.width;
  const H = project.height;
  const look = { ...DEFAULT_LOOK, ...(snapshot.look || project.look || {}), progressBar: false };
  const runs = overlayRuns(snapshot, rate, look);
  if (!runs.some((r) => r.key)) return null;
  await preloadAddons(snapshot);
  await loadLookFonts();
  const canvas = document.createElement('canvas');
  canvas.width = W;
  canvas.height = H;
  const ctx = canvas.getContext('2d');
  const byKey = new Map();
  const entries = [];
  const files = [];
  const toPng = () => new Promise((resolve, reject) => canvas.toBlob((b) => (b ? resolve(b) : reject(new Error('The browser could not save a caption picture.'))), 'image/png'));
  let i = 0;
  for (const r of runs) {
    let name = byKey.get(r.key);
    if (!name) {
      name = `${pad(byKey.size)}.png`;
      ctx.clearRect(0, 0, W, H);
      if (r.key) drawOverlays(ctx, W, H, r.items, look);
      entries.push({ name, data: await toPng() });
      byKey.set(r.key, name);
    }
    files.push(name);
    if (++i % 20 === 0) onProgress(i / runs.length, `Drawing captions ${Math.round((i / runs.length) * 100)}%`);
  }
  const list = concatList(runs, files, rate);
  return { entries, list, pictures: entries.length, runs: runs.length };
}
