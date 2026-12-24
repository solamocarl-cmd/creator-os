// Safe zones: where TikTok, Reels and Shorts put their own buttons, description and top bar
// over a vertical video. The preview can show them as guides, and the app checks every
// caption, card, animation and your handle against them, by drawing them the way the renders
// do and looking for pixels under the app's buttons. Nothing important gets covered.

import { overlaysAt, drawOverlays, lookFor } from './look.js';
import { getTrack, editDuration } from './timeline.js';
import { framesToSeconds, formatSeconds } from './time.js';

// Fractions of a 9:16 frame: { x, y, w, h }. From each app's layout on a phone, a little
// generous so nothing sits right at the edge.
export const PLATFORMS = [
  ['tiktok', 'TikTok'],
  ['reels', 'Instagram Reels'],
  ['shorts', 'YouTube Shorts'],
];
export const SAFE_ZONES = {
  tiktok: [
    { id: 'top', label: 'Top bar', x: 0, y: 0, w: 1, h: 0.06 },
    { id: 'buttons', label: 'Buttons', x: 0.86, y: 0.4, w: 0.14, h: 0.46 },
    { id: 'description', label: 'Description', x: 0, y: 0.82, w: 1, h: 0.18 },
  ],
  reels: [
    { id: 'top', label: 'Top bar', x: 0, y: 0, w: 1, h: 0.06 },
    { id: 'buttons', label: 'Buttons', x: 0.86, y: 0.5, w: 0.14, h: 0.38 },
    { id: 'description', label: 'Description', x: 0, y: 0.84, w: 1, h: 0.16 },
  ],
  shorts: [
    { id: 'top', label: 'Top bar', x: 0, y: 0, w: 1, h: 0.06 },
    { id: 'buttons', label: 'Buttons', x: 0.85, y: 0.46, w: 0.15, h: 0.42 },
    { id: 'description', label: 'Title and channel', x: 0, y: 0.82, w: 1, h: 0.18 },
  ],
};

export const zonesFor = (platform) => SAFE_ZONES[platform] || SAFE_ZONES.tiktok;

// The moments to look at: the middle of every caption and card, every animation, and the start.
export function sampleFrames(timeline) {
  const out = new Set([Math.min(5, Math.max(0, editDuration(timeline) - 1))]);
  for (const id of ['captions', 'fx']) {
    for (const c of getTrack(timeline, id)?.clips || []) out.add(Math.round(c.start + c.duration * (id === 'fx' ? 0.5 : 0.8)));
  }
  const end = editDuration(timeline);
  return [...out].filter((f) => f >= 0 && f < Math.max(1, end)).sort((a, b) => a - b);
}

/**
 * Pixels of one drawn frame (RGBA, W×H) under each zone: the share of the zone covered by
 * graphics. Pure, for tests.
 */
export function coverage(data, W, H, zones) {
  return zones.map((z) => {
    const x0 = Math.floor(z.x * W);
    const x1 = Math.ceil((z.x + z.w) * W);
    const y0 = Math.floor(z.y * H);
    const y1 = Math.ceil((z.y + z.h) * H);
    let n = 0;
    for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) if (data[(y * W + x) * 4 + 3] > 60) n++;
    return { zone: z, share: n / Math.max(1, (x1 - x0) * (y1 - y0)), pixels: n };
  });
}

/**
 * Checks a timeline against a platform's safe zones (in the browser: draws on a small canvas).
 * Returns [{ frame, sec, zone, what, text }]: one per thing covered, at its first moment.
 */
export function checkSafeZones({ timeline, project, platform = 'tiktok', look = null }) {
  if (project.aspect && project.aspect !== '9:16') return { checked: false, hits: [] };
  const W = 180;
  const H = 320;
  const canvas = typeof OffscreenCanvas !== 'undefined' ? new OffscreenCanvas(W, H) : Object.assign(document.createElement('canvas'), { width: W, height: H });
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  const L = look || lookFor(project, timeline);
  const zones = zonesFor(platform);
  const rate = project.rate;
  const hits = [];
  const seen = new Set();
  for (const f of sampleFrames(timeline)) {
    const items = overlaysAt(timeline, f, rate);
    // Each thing on its own, so the note can say which one is covered.
    const things = [...items.map((it) => [it]), ...(String(L.handle || '').trim() ? [[]] : [])];
    for (const group of things) {
      ctx.clearRect(0, 0, W, H);
      const only = group.length ? { ...L, handle: '' } : L;
      drawOverlays(ctx, W, H, group, only);
      const data = ctx.getImageData(0, 0, W, H).data;
      for (const c of coverage(data, W, H, zones)) {
        // A few stray pixels of shadow don't count; a word or a button does.
        if (c.pixels < 12) continue;
        const it = group[0];
        const what = !it ? 'handle' : it.role === 'addon' ? 'animation' : it.role === 'title' ? 'title card' : it.role === 'cta' ? 'end card' : 'caption';
        const key = `${what}|${c.zone.id}|${it?.text || it?.addon || ''}`;
        if (seen.has(key) || (what === 'handle' && seen.has(`handle|${c.zone.id}|`))) continue;
        seen.add(key);
        hits.push({ frame: f, sec: framesToSeconds(f, rate), zone: c.zone, what, text: it?.text || '' });
      }
    }
  }
  return { checked: true, hits };
}

/** A sentence for the hits, grouped: "3 captions under the Buttons (from 0:02.10)". */
export function describeHits(hits, platformLabel) {
  if (!hits.length) return `Nothing sits under ${platformLabel}'s buttons, description or top bar.`;
  const groups = new Map();
  for (const h of hits) {
    const k = `${h.what}|${h.zone.label}`;
    if (!groups.has(k)) groups.set(k, { ...h, n: 0 });
    groups.get(k).n++;
  }
  return [...groups.values()].map((g) => `${g.n} ${g.what}${g.n === 1 ? '' : 's'} under the ${g.zone.label.toLowerCase()} (from ${formatSeconds(g.sec)})`).join('; ');
}

/** The fix for captions in the way: move them up out of the description, or make them narrower. */
export function safeFix(hits, look) {
  const caps = hits.filter((h) => h.what === 'caption');
  if (!caps.length) return null;
  const size = Number(look?.captionSize) || 1;
  const y = Number(look?.captionY) || 0;
  const low = caps.some((h) => h.zone.id === 'description');
  const side = caps.some((h) => h.zone.id === 'buttons');
  const patch = {};
  // Lowered captions go back to the usual height (clear of the description) in one go; at the
  // usual height or above, a step up.
  if (low) patch.captionY = Math.max(-0.3, Math.min(0, Math.round((y - 0.08) * 100) / 100));
  // On a vertical video captions wrap within 72% of the width around the middle: at size s
  // they reach 0.5 + 0.36 s of it, clear of the buttons (from 0.86) up to size 1.
  if (side) patch.captionSize = Math.max(0.7, Math.min(Math.round((size - 0.05) * 100) / 100, 1));
  return { patch, label: side && low ? 'Move captions up and make them a little smaller' : side ? 'Make captions a little smaller' : 'Move captions up' };
}

