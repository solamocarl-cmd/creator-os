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
  const [w, h] = String(aspect).split(':').map(Number);
  if (!w || !h) return { width: 1080, height: 1920 };
  const longEdge = Math.round((shortEdge * Math.max(w, h)) / Math.min(w, h) / 2) * 2;
  return w >= h ? { width: longEdge, height: shortEdge } : { width: shortEdge, height: longEdge };
}
