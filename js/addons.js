// Add-on animations: stickers made in Remotion (tools/remotion-starter/src/addons), baked into
// one WebP sheet each (assets/addons, by tools/build-addons.mjs). A clip on the Animations
// track shows one: the preview, the in-browser render and the FFmpeg worker (through the baked
// overlay pictures) all draw the same frame of the same sheet, so they match exactly.
//
// clip = { addon: 'like', x, y (centre, 0..1 of the frame), size (width, share of the short
// side of the frame), flip (mirror left-right) }, plus start and duration like any clip.

import { ADDON_SHEETS, ADDON_THUMBS } from './addon-sheets.js';

export { ADDON_THUMBS };

export const ADDONS = ADDON_SHEETS;

export function addonById(id) {
  return ADDONS.find((a) => a.id === id) || null;
}

const clamp01 = (x) => Math.max(0, Math.min(1, x));

/**
 * Which frame of an animation shows t seconds after it starts, or -1 when nothing shows:
 * 'hold' stays on its last frame, 'loop' repeats from loopFrom, 'once' is gone at the end.
 */
export function addonFrame(a, t) {
  if (!a || !(t >= 0)) return -1;
  const k = Math.floor(t * a.fps + 1e-6);
  if (k < a.frames) return k;
  if (a.end === 'loop') {
    const from = Math.max(0, Math.min(a.frames - 1, a.loopFrom ?? 0));
    return from + ((k - from) % (a.frames - from));
  }
  return a.end === 'hold' ? a.frames - 1 : -1;
}

// Fades in over 0.1 s and out over the last 0.15 s of its clip.
export function addonAlpha(t, dur) {
  return Math.min(clamp01(t / 0.1), clamp01((dur - t) / 0.15));
}

// Where a clip's animation sits: its own placement, else the animation's default.
export function addonPlacement(clip) {
  const a = addonById(clip?.addon);
  const p = a?.place || { x: 0.5, y: 0.5, size: 0.4 };
  return {
    x: Number.isFinite(clip?.x) ? clip.x : p.x,
    y: Number.isFinite(clip?.y) ? clip.y : p.y,
    size: Number.isFinite(clip?.size) ? clip.size : p.size,
    flip: !!clip?.flip,
  };
}

// The box it is drawn in, in pixels of a W×H frame.
export function addonRect(a, place, W, H) {
  const w = place.size * Math.min(W, H);
  const h = (w * a.h) / a.w;
  return { x: place.x * W - w / 2, y: place.y * H - h / 2, w, h };
}

// Where frame k sits in the sheet.
export function sheetCell(a, k) {
  return { sx: (k % a.cols) * (a.w + a.pad), sy: Math.floor(k / a.cols) * (a.h + a.pad), sw: a.w, sh: a.h };
}

// ---- Sheets (browser) ---------------------------------------------------------------------

const sheets = new Map(); // id -> { image, promise, error }
const listeners = new Set();

// Called with the id of each sheet that finishes loading (the preview draws again).
export function onAddonReady(fn) {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

export function addonUrl(a) {
  return new URL(`../${a.file}`, import.meta.url).href;
}

export function loadAddon(id) {
  const a = addonById(id);
  if (!a) return Promise.resolve(null);
  let s = sheets.get(id);
  if (!s) {
    s = { image: null, error: null, promise: null };
    sheets.set(id, s);
    s.promise = (async () => {
      const res = await fetch(addonUrl(a));
      if (!res.ok) throw new Error(`The “${a.label}” animation didn't load (${res.status}).`);
      const blob = await res.blob();
      if (typeof createImageBitmap === 'function') return createImageBitmap(blob);
      const img = new Image();
      img.src = URL.createObjectURL(blob);
      await img.decode();
      return img;
    })().then((image) => {
      s.image = image;
      for (const fn of listeners) fn(id);
      return image;
    }, (e) => {
      s.error = e;
      sheets.delete(id); // try again next time
      throw e;
    });
  }
  return s.promise;
}

// The animations a timeline (or a render snapshot) uses.
export function addonsIn(timeline) {
  const ids = new Set();
  for (const t of timeline?.tracks || []) for (const c of t.clips || []) if (c.addon && addonById(c.addon)) ids.add(c.addon);
  return [...ids];
}

// Loads every sheet a timeline uses. Renders wait for this so no frame misses its animation.
export async function preloadAddons(timeline) {
  await Promise.all(addonsIn(timeline).map(loadAddon));
}

/**
 * Draws an animation item (from overlaysAt: { addon, t, dur, x, y, size, flip }) at its frame.
 * Returns false when its sheet isn't loaded yet (it starts loading; onAddonReady says when).
 */
export function drawAddon(ctx, W, H, it) {
  const a = addonById(it.addon);
  const k = addonFrame(a, it.t);
  if (k < 0) return true;
  const alpha = addonAlpha(it.t, it.dur ?? Infinity);
  if (alpha <= 0.001) return true;
  const s = sheets.get(a.id);
  if (!s?.image) {
    loadAddon(a.id).catch(() => {});
    return false;
  }
  const place = addonPlacement(it);
  const r = addonRect(a, place, W, H);
  const c = sheetCell(a, k);
  ctx.save();
  ctx.globalAlpha *= alpha;
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  if (place.flip) {
    ctx.translate(r.x + r.w / 2, 0);
    ctx.scale(-1, 1);
    ctx.translate(-(r.x + r.w / 2), 0);
  }
  ctx.drawImage(s.image, c.sx, c.sy, c.sw, c.sh, r.x, r.y, r.w, r.h);
  ctx.restore();
  return true;
}

// ---- Placing them for you -----------------------------------------------------------------

/**
 * Animations for what is said: a heart when you say love, a tick on "right", a cross on
 * "mistake", Follow with the call to action… captions: [{ start, duration, text, role }] in
 * frames. Returns clips (without ids), at most one every `gapSec` seconds, none on the title
 * card, and the same animation never twice in a row. Pure.
 */
export function suggestAddons(captions, rate, { gapSec = 3.5, max = 6, existing = [] } = {}) {
  const fps = rate.num / rate.den;
  const out = [];
  const taken = existing.map((c) => c.start);
  const free = (f) => taken.every((s) => Math.abs(s - f) >= gapSec * fps);
  const matchers = ADDONS.filter((a) => a.words).map((a) => [a, new RegExp(`\\b(${a.words})\\b`, 'i')]);
  const sorted = [...captions].sort((x, y) => x.start - y.start);
  const cta = sorted.find((c) => c.role === 'cta');
  const add = (a, start, why) => {
    const dur = Math.round(a.sec * fps);
    out.push({ addon: a.id, title: a.label, start, duration: dur, instruction: why });
    taken.push(start);
  };
  if (cta && free(cta.start)) add(addonById('follow'), cta.start, 'Your call to action, with a Follow tap.');
  let last = null;
  for (const c of sorted) {
    if (out.length >= max) break;
    if (c.role === 'title' || c.role === 'cta') continue;
    const text = String(c.text || '');
    const hit = matchers.find(([a, re]) => a.id !== 'follow' && a.id !== last && re.test(text));
    if (!hit) continue;
    const [a, re] = hit;
    // Starts on the word that asks for it when the caption has word timings.
    const word = text.match(re)[0].toLowerCase();
    const w = c.words?.find((x) => x.w.toLowerCase().replace(/[^a-z']/g, '').startsWith(word.split(' ')[0].replace(/[^a-z']/g, '')));
    const start = c.start + (w ? Math.round(w.a * fps) : 0);
    if (!free(start)) continue;
    add(a, start, `You say “${word}”.`);
    last = a.id;
  }
  return out.sort((x, y) => x.start - y.start);
}
