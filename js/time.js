// Frame rates are stored as exact fractions ({ num, den }), never as rounded decimals.
// Timeline positions are whole frames at the project rate. Source positions are whole
// frames at the source asset's rate. Pure functions only: this file runs in Node tests.

export const STANDARD_RATES = [
  { num: 24000, den: 1001 },
  { num: 24, den: 1 },
  { num: 25, den: 1 },
  { num: 30000, den: 1001 },
  { num: 30, den: 1 },
  { num: 50, den: 1 },
  { num: 60000, den: 1001 },
  { num: 60, den: 1 },
];

export function makeRate(num, den = 1) {
  num = Math.round(Number(num));
  den = Math.round(Number(den));
  if (!Number.isFinite(num) || !Number.isFinite(den) || num <= 0 || den <= 0) {
    throw new Error(`Invalid frame rate ${num}/${den}`);
  }
  const g = gcd(num, den);
  return { num: num / g, den: den / g };
}

function gcd(a, b) {
  while (b) [a, b] = [b, a % b];
  return a;
}

export function rateKey(r) {
  return `${r.num}/${r.den}`;
}

export function parseRateKey(key) {
  const [num, den] = String(key).split('/');
  return makeRate(num, den || 1);
}

export function fps(r) {
  return r.num / r.den;
}

export function sameRate(a, b) {
  return a.num * b.den === b.num * a.den;
}

export function rateLabel(r) {
  const v = fps(r);
  if (Number.isInteger(v)) return `${v} fps`;
  return `${(Math.round(v * 1000) / 1000).toString()} fps`;
}

// Nominal timecode base: 30000/1001 counts frames in 30s (non-drop-frame timecode).
export function nominalBase(r) {
  return Math.round(fps(r));
}

// Snap a measured rate to a standard rate when it is within 0.6%; otherwise keep it
// as a millihertz fraction so it is still exact and reproducible.
export function snapRate(measured) {
  if (!Number.isFinite(measured) || measured <= 0) return null;
  let best = null;
  let bestErr = Infinity;
  for (const r of STANDARD_RATES) {
    const err = Math.abs(fps(r) - measured) / fps(r);
    if (err < bestErr) {
      bestErr = err;
      best = r;
    }
  }
  if (bestErr <= 0.006) return { ...best };
  return makeRate(Math.round(measured * 1000), 1000);
}

export function framesToSeconds(frames, r) {
  return (frames * r.den) / r.num;
}

export function secondsToFrames(seconds, r, mode = 'round') {
  const f = (seconds * r.num) / r.den;
  if (mode === 'floor') return Math.floor(f + 1e-7);
  if (mode === 'ceil') return Math.ceil(f - 1e-7);
  return Math.round(f);
}

// Exact conversion between two rates, rounded once at the end.
export function convertFrames(frames, from, to, mode = 'round') {
  if (sameRate(from, to)) return frames;
  const f = (frames * from.den * to.num) / (from.num * to.den);
  if (mode === 'floor') return Math.floor(f + 1e-7);
  if (mode === 'ceil') return Math.ceil(f - 1e-7);
  return Math.round(f);
}

const pad = (n, w = 2) => String(n).padStart(w, '0');

// HH:MM:SS:FF, non-drop-frame.
export function formatTimecode(frames, r) {
  const base = nominalBase(r);
  const sign = frames < 0 ? '-' : '';
  let f = Math.abs(Math.round(frames));
  const ff = f % base;
  f = (f - ff) / base;
  const ss = f % 60;
  f = (f - ss) / 60;
  const mm = f % 60;
  const hh = (f - mm) / 60;
  return `${sign}${pad(hh)}:${pad(mm)}:${pad(ss)}:${pad(ff)}`;
}

// Short human form: 1:05.20 (minutes:seconds.hundredths) for display next to timecode.
export function formatSeconds(sec) {
  if (!Number.isFinite(sec)) return '–';
  const sign = sec < 0 ? '-' : '';
  sec = Math.abs(sec);
  const m = Math.floor(sec / 60);
  const s = sec - m * 60;
  return `${sign}${m}:${s.toFixed(2).padStart(5, '0')}`;
}

// Accepts "HH:MM:SS:FF" (four parts = timecode with frames), "MM:SS.ss", "HH:MM:SS.ss",
// or plain seconds "12.5". Returns whole frames at rate r, or null when unreadable.
export function parseTime(text, r) {
  const s = String(text ?? '').trim();
  if (!s) return null;
  const parts = s.split(':');
  if (parts.some((p) => p === '' || !/^\d+(\.\d+)?$/.test(p))) return null;
  if (parts.length === 4) {
    const [hh, mm, ss, ff] = parts.map(Number);
    const base = nominalBase(r);
    if (!Number.isInteger(ff) || ff >= base || mm >= 60 || ss >= 60) return null;
    return ((hh * 60 + mm) * 60 + ss) * base + ff;
  }
  if (parts.length > 3) return null;
  let seconds = 0;
  for (const p of parts) seconds = seconds * 60 + Number(p);
  return secondsToFrames(seconds, r);
}

// Output size with a 1080px short edge: 9:16 -> 1080x1920, 1:1 -> 1080x1080, 4:5 -> 1080x1350.
export function aspectSize(aspect, shortEdge = 1080) {
  const a = parseAspect(aspect);
  if (!a) return { width: 1080, height: 1920 };
  const { w, h } = a;
  const longEdge = Math.round((shortEdge * Math.max(w, h)) / Math.min(w, h) / 2) * 2;
  return w >= h ? { width: longEdge, height: shortEdge } : { width: shortEdge, height: longEdge };
}

// The widest and tallest frames a project can have (3:1 and 1:3): beyond that, phones and
// video encoders struggle, and nobody posts it.
export const ASPECT_LIMIT = 3;

/**
 * Reads a frame ratio typed any common way: "4:5", "4x5", "4/5", "1.91:1", or a size such as
 * "1080x1350" (reduced to 4:5). Returns { w, h, key: "4:5", ratio } or null if it isn't one,
 * or is wider or taller than 3:1.
 */
export function parseAspect(text) {
  const m = /^\s*(\d+(?:\.\d+)?)\s*[:x×/]\s*(\d+(?:\.\d+)?)\s*$/i.exec(String(text ?? ''));
  if (!m) return null;
  let w = Number(m[1]);
  let h = Number(m[2]);
  if (!(w > 0 && h > 0)) return null;
  const ratio = w / h;
  if (ratio > ASPECT_LIMIT + 1e-9 || ratio < 1 / ASPECT_LIMIT - 1e-9) return null;
  if (Number.isInteger(w) && Number.isInteger(h)) {
    const g = gcd(w, h);
    w /= g;
    h /= g;
  }
  return { w, h, key: `${w}:${h}`, ratio };
}

// A video's own ratio as a project format: exact when it reduces to something short
// (1920×1080 → 16:9), otherwise rounded to two decimals ("1.85:1").
export function aspectOfSize(width, height) {
  if (!(width > 0 && height > 0)) return null;
  const exact = parseAspect(`${Math.round(width)}:${Math.round(height)}`);
  if (exact && Math.max(exact.w, exact.h) <= 32) return exact.key;
  const r = width / height;
  const key = r >= 1 ? `${Number(r.toFixed(2))}:1` : `1:${Number((1 / r).toFixed(2))}`;
  return parseAspect(key)?.key || null;
}

/**
 * Where a picture of srcW×srcH goes in a W×H frame. Returns { x, y, w, h } in frame pixels.
 * fit: 'fill' covers the frame (cropping the overflow), 'fit' and 'blur' show the whole
 * picture (bars, or a blurred copy behind it). zoom ≥ 1 punches in. panX/panY (-1..1) choose
 * which part of an overflowing picture shows: -1 the left/top edge, 1 the right/bottom.
 */
export function placeRect(srcW, srcH, W, H, { fit = 'fill', zoom = 1, panX = 0, panY = 0 } = {}) {
  const z = Math.max(1, Number(zoom) || 1);
  const s = (fit === 'fill' ? Math.max(W / srcW, H / srcH) : Math.min(W / srcW, H / srcH)) * z;
  const w = srcW * s;
  const h = srcH * s;
  const clamp = (v) => Math.max(-1, Math.min(1, Number(v) || 0));
  const ox = Math.max(0, (w - W) / 2);
  const oy = Math.max(0, (h - H) / 2);
  return { x: (W - w) / 2 - clamp(panX) * ox, y: (H - h) / 2 - clamp(panY) * oy, w, h };
}

// Where a face is put in the frame when a shot is aimed at it: centred across, a little above
// the middle (headroom, like a camera operator frames a close shot).
export const FOCUS_AT = { x: 0.5, y: 0.42 };

/**
 * Frames a picture on a person: the pan that puts the focus point (0..1 of the source, e.g.
 * the face) at FOCUS_AT, as far as the picture reaches. A pan you set yourself is kept.
 * Returns { fit, zoom, panX, panY }.
 */
export function aimFraming(srcW, srcH, W, H, framing, focus) {
  const f = { fit: 'fill', zoom: 1, panX: 0, panY: 0, ...framing };
  if (!focus || f.fit !== 'fill' || f.panX || f.panY || !srcW || !srcH) return f;
  const r = placeRect(srcW, srcH, W, H, { ...f, panX: 0, panY: 0 });
  const ox = Math.max(0, (r.w - W) / 2);
  const oy = Math.max(0, (r.h - H) / 2);
  const clamp = (v) => Math.max(-1, Math.min(1, v));
  // x = (W - w)/2 - panX·ox, and the focus lands at x + fx·w.
  const panX = ox > 0.5 ? clamp((r.x + focus.x * r.w - FOCUS_AT.x * W) / ox) : 0;
  const panY = oy > 0.5 ? clamp((r.y + focus.y * r.h - FOCUS_AT.y * H) / oy) : 0;
  return { ...f, panX: Math.round(panX * 1000) / 1000, panY: Math.round(panY * 1000) / 1000 };
}

/**
 * A slow push-in: how much closer the shot is at a point through it (0..1), 1 → 1 + push.
 * Eased so it starts and settles gently.
 */
export function pushScale(push, progress) {
  const p = Math.max(0, Math.min(1, Number(progress) || 0));
  const k = Math.max(0, Math.min(0.3, Number(push) || 0));
  return 1 + k * (p * p * (3 - 2 * p));
}

/**
 * A placed picture (a rect in frame pixels) pushed in by s about the focus point: the face
 * stays where it is on screen and grows. Only for a picture that fills the frame (no bars).
 * point: the frame pixel to push toward ({x, y}).
 */
export function pushRect(r, s, point) {
  if (!(s > 1)) return r;
  return { x: (r.x - point.x) * s + point.x, y: (r.y - point.y) * s + point.y, w: r.w * s, h: r.h * s };
}

/**
 * How one shot sits in the W×H frame, the same in the preview, the browser render and the
 * FFmpeg worker: the project's fit, the clip's punch-in, aimed at the person (asset.focus,
 * found once per recording) unless you panned it yourself, and its push-in.
 * Returns { fit, zoom, panX, panY, push, point } (point: the frame position, 0..1, that the
 * push-in closes in on).
 */
export function shotFraming(fit, clip, asset, W, H) {
  const base = { fit: fit || 'fill', zoom: clip?.zoom || 1, panX: clip?.panX || 0, panY: clip?.panY || 0 };
  const sw = Number(asset?.width) || 0;
  const sh = Number(asset?.height) || 0;
  const focus = asset?.focus && Number.isFinite(asset.focus.x) && Number.isFinite(asset.focus.y) ? asset.focus : null;
  const f = sw && sh ? aimFraming(sw, sh, W, H, base, focus) : base;
  const push = f.fit === 'fill' ? Math.max(0, Math.min(0.3, Number(clip?.push) || 0)) : 0;
  let point = { x: 0.5, y: 0.5 };
  if (sw && sh && focus) {
    const p = focusPoint(placeRect(sw, sh, W, H, f), W, H, focus);
    point = { x: Math.round((p.x / W) * 1000) / 1000, y: Math.round((p.y / H) * 1000) / 1000 };
  }
  return { ...f, push, point };
}

/** Where the focus point lands in the frame for a placed picture (rect r), or the centre. */
export function focusPoint(r, W, H, focus) {
  if (!focus) return { x: W / 2, y: H / 2 };
  return { x: Math.max(0, Math.min(W, r.x + focus.x * r.w)), y: Math.max(0, Math.min(H, r.y + focus.y * r.h)) };
}

/**
 * The part of a srcW×srcH picture that shows in the frame, for decoding no more than needed.
 * Returns { crop: {left, top, width, height} in source pixels, size: {width, height} to scale
 * that part to, rect: {x, y, w, h} where it goes in the frame }.
 */
export function visiblePart(srcW, srcH, W, H, framing) {
  const r = placeRect(srcW, srcH, W, H, framing);
  const x0 = Math.max(0, r.x);
  const y0 = Math.max(0, r.y);
  const x1 = Math.min(W, r.x + r.w);
  const y1 = Math.min(H, r.y + r.h);
  const k = srcW / r.w;
  const left = Math.max(0, Math.floor((x0 - r.x) * k));
  const top = Math.max(0, Math.floor((y0 - r.y) * k));
  const crop = { left, top, width: Math.max(1, Math.min(srcW - left, Math.ceil((x1 - x0) * k))), height: Math.max(1, Math.min(srcH - top, Math.ceil((y1 - y0) * k))) };
  const size = { width: Math.max(2, Math.round(x1 - x0)), height: Math.max(2, Math.round(y1 - y0)) };
  return { crop, size, rect: { x: x0, y: y0, w: x1 - x0, h: y1 - y0 } };
}

export const FIT_MODES = [
  ['fill', 'Fill (crop the edges)'],
  ['fit', 'Whole picture, black bars'],
  ['blur', 'Whole picture, blurred bars'],
];

// ---- Split screen ---------------------------------------------------------------------------
// A B-roll clip with layout 'split' shows in the top half while you stay in the bottom half: your
// usual full-frame shot, cut to the half around your face (same size, so nothing jumps).
// Only in a tall frame (9:16, 4:5), and only while there is a main clip under it.

/** Height of the top (B-roll) half, even. */
export function splitHeight(H) {
  return Math.max(2, Math.round(H / 4) * 2);
}

/** Whether this B-roll clip shows as a split in a W×H frame. */
export function isSplit(clip, W, H) {
  return clip?.layout === 'split' && H > W * 1.1;
}

/** Where your half is cut from the full frame: the top edge, keeping your face centred in it. */
export function splitTop(point, H) {
  const PH = splitHeight(H);
  const below = H - PH;
  const y = (point?.y ?? FOCUS_AT.y) * H - below / 2;
  return Math.round(Math.max(0, Math.min(H - below, y)) / 2) * 2;
}
