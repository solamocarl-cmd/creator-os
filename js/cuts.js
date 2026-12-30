// Shot boundary detection from per-frame features. Pure functions (Node tests).
//
// Each frame is reduced to a 16×9 grid of brightness plus colour histograms. A hard cut is a
// frame whose difference from the one before stands out from the frames around it (an
// adaptive threshold, so a busy handheld shot and a still talking head both work), that is a
// local peak, and that isn't a flash (a flash differs from the frame before but the frame
// after looks like the frame before again). Dissolves and fades are found by comparing frames
// half a second apart, and kept only when the middle frame looks like a blend of the two
// ends or goes dark, so a camera pan isn't mistaken for one.

export const GRID_W = 16;
export const GRID_H = 9;
const BINS = 16;

// RGBA pixels of a small w×h image → { lum (grid), hist (3×16, each channel sums to 1), mean }.
export function frameFeatures(data, w, h) {
  const cells = GRID_W * GRID_H;
  const lum = new Float32Array(cells);
  const cnt = new Float32Array(cells);
  const hist = new Float32Array(BINS * 3);
  let total = 0;
  for (let y = 0; y < h; y++) {
    const row = Math.min(GRID_H - 1, Math.floor((y * GRID_H) / h)) * GRID_W;
    for (let x = 0; x < w; x++) {
      const k = (y * w + x) * 4;
      const r = data[k];
      const g = data[k + 1];
      const b = data[k + 2];
      const Y = (0.299 * r + 0.587 * g + 0.114 * b) / 255;
      const cell = row + Math.min(GRID_W - 1, Math.floor((x * GRID_W) / w));
      lum[cell] += Y;
      cnt[cell]++;
      total += Y;
      hist[r >> 4]++;
      hist[BINS + (g >> 4)]++;
      hist[2 * BINS + (b >> 4)]++;
    }
  }
  for (let i = 0; i < cells; i++) lum[i] = cnt[i] ? lum[i] / cnt[i] : 0;
  const n = w * h || 1;
  for (let i = 0; i < hist.length; i++) hist[i] /= n;
  return { lum, hist, mean: total / n };
}

// 0 (same picture) … 1 (completely different). Half layout (grid brightness), half colour
// (histograms): motion moves the grid but barely changes colours; a cut changes both.
export function frameDistance(a, b) {
  let p = 0;
  for (let i = 0; i < a.lum.length; i++) p += Math.abs(a.lum[i] - b.lum[i]);
  p /= a.lum.length;
  let hd = 0;
  for (let i = 0; i < a.hist.length; i++) hd += Math.abs(a.hist[i] - b.hist[i]);
  hd /= 6; // three channels, each L1 distance at most 2
  // In near-black frames colours are mostly noise, so they count for less.
  const light = Math.min(1, Math.max(a.mean, b.mean) / 0.15);
  return 0.5 * Math.min(1, p * 2.5) + 0.5 * hd * light;
}

function median(arr) {
  if (!arr.length) return 0;
  const s = [...arr].sort((x, y) => x - y);
  return s[Math.floor(s.length / 2)];
}

// Local median and median absolute deviation of xs over ±half, leaving out the centre.
function localStats(xs, i, half) {
  const win = [];
  for (let k = Math.max(1, i - half); k <= Math.min(xs.length - 1, i + half); k++) if (k !== i) win.push(xs[k]);
  const med = median(win);
  return { med, mad: median(win.map((x) => Math.abs(x - med))) };
}

/**
 * feats: frame features in time order; times: each frame's start in seconds.
 * opts.step: seconds between samples (one frame, or the sampling step when frames are skipped).
 * Returns { cuts: [{ t, kind: 'cut'|'dissolve'|'fade', score, index }], scores }.
 * A cut's t is the start of the first frame of the new shot.
 */
export function detectCuts(feats, times, { step, minShotSec = 0.2, minScore = 0.06 } = {}) {
  const n = feats.length;
  const scores = new Float32Array(n);
  for (let i = 1; i < n; i++) scores[i] = frameDistance(feats[i - 1], feats[i]);
  if (n < 3) return { cuts: [], scores };
  const dt = step || (times[n - 1] - times[0]) / Math.max(1, n - 1) || 1 / 30;
  const half = Math.max(8, Math.round(1 / dt)); // about a second each side
  const peakSpan = Math.max(1, Math.round(minShotSec / dt));
  const hard = [];
  const thr = new Float32Array(n);
  for (let i = 1; i < n; i++) {
    const { med, mad } = localStats(scores, i, half);
    thr[i] = Math.max(minScore, med + Math.max(0.04, 6 * mad), med * 3);
    const s = scores[i];
    if (s <= thr[i]) continue;
    let peak = true;
    for (let k = Math.max(1, i - peakSpan); k <= Math.min(n - 1, i + peakSpan); k++) {
      if (k !== i && (scores[k] > s || (scores[k] === s && k < i))) peak = false;
    }
    if (!peak) continue;
    // A cut is a lone spike; a fade or a whip pan climbs over several frames.
    let next = 0;
    for (let k = Math.max(1, i - 2); k <= Math.min(n - 1, i + 2); k++) if (k !== i) next = Math.max(next, scores[k]);
    if (s < 1.5 * next) continue;
    // A flash: a frame just before and one just after look alike, so only a few frames in
    // between changed. Checked from both edges: going into the flash and coming out of it.
    let flash = false;
    const reach = Math.min(4, peakSpan + 2);
    for (let a = 1; a <= reach && !flash; a++) {
      for (let b = 0; a + b <= reach && !flash; b++) {
        if (i - a < 0 || i + b >= n || (a === 1 && b === 0)) continue;
        // (Alike in itself too, not only next to a bright flash: a flash on a cut, a common
        // transition, still hides a change of shot.)
        const d = frameDistance(feats[i - a], feats[i + b]);
        if (d < 0.4 * s && d < thr[i]) flash = true;
      }
    }
    if (flash) continue;
    hard.push({ t: times[i], kind: 'cut', score: Number(s.toFixed(4)), index: i });
  }

  // Gradual transitions, from frames about half a second either side of each frame.
  const w = Math.max(2, Math.round(0.5 / dt));
  const soft = [];
  const nearHard = (lo, hi) => hard.some((c) => c.index > lo && c.index <= hi);
  const fadeSpans = [];
  // Fades through black: a dark dip with a different picture on each side.
  const far = Math.max(w, Math.round(2 / dt));
  for (let i = 1; i < n - 1; i++) {
    const m = feats[i].mean;
    if (m >= 0.08) continue;
    let darkest = true;
    for (let k = Math.max(0, i - w); k <= Math.min(n - 1, i + w); k++) if (k !== i && (feats[k].mean < m || (feats[k].mean === m && k < i))) darkest = false;
    if (!darkest) continue;
    let lo = i;
    while (lo > 0 && i - lo < far && feats[lo].mean < m + 0.08) lo--;
    let hi = i;
    while (hi < n - 1 && hi - i < far && feats[hi].mean < m + 0.08) hi++;
    if (feats[lo].mean < m + 0.08 || feats[hi].mean < m + 0.08) continue; // fades out (or in) but not both
    if (nearHard(lo, hi)) continue; // cut to black and back: those cuts already count
    const d = frameDistance(feats[lo], feats[hi]);
    if (d < 0.15) continue; // the same shot after a dip
    soft.push({ t: times[i], kind: 'fade', score: Number(d.toFixed(4)), index: i });
    fadeSpans.push([lo, hi]);
  }

  // Dissolves: the middle frame of a dissolve is a mix of the pictures before and after it.
  // blendRatio is 0 for a perfect mix, about 0.5 for a hard change, higher for motion or pans.
  const cands = [];
  for (let i = w; i < n - w; i++) {
    const a = feats[i - w];
    const b = feats[i + w];
    const d = frameDistance(a, b);
    // A dissolve into or out of black is half of a fade, handled below.
    if (fadeSpans.some(([lo, hi]) => i + w >= lo && i - w <= hi)) continue;
    if (d < 0.2 || a.mean < 0.08 || b.mean < 0.08 || feats[i].mean < 0.08 || nearHard(i - w, i + w)) continue;
    const m = feats[i];
    let blend = 0;
    let ab = 0;
    for (let k = 0; k < m.lum.length; k++) {
      blend += Math.abs(m.lum[k] - (a.lum[k] + b.lum[k]) / 2);
      ab += Math.abs(a.lum[k] - b.lum[k]);
    }
    const ratio = ab > 0 ? blend / ab : 1;
    // The middle must also differ from both ends: otherwise nothing changed around it.
    if (ratio < 0.25 && frameDistance(m, a) > 0.25 * d && frameDistance(m, b) > 0.25 * d) cands.push({ i, ratio, d });
  }
  for (let k = 0; k < cands.length;) {
    let best = cands[k];
    let j = k;
    while (j + 1 < cands.length && cands[j + 1].i - cands[j].i <= w) {
      j++;
      if (cands[j].ratio < best.ratio) best = cands[j];
    }
    soft.push({ t: times[best.i], kind: 'dissolve', score: Number(best.d.toFixed(4)), index: best.i });
    k = j + 1;
  }
  // Merge, then keep shots at least minShotSec long (the stronger boundary wins).
  const all = [...hard, ...soft].sort((x, y) => x.t - y.t);
  const out = [];
  for (const c of all) {
    const last = out[out.length - 1];
    if (last && c.t - last.t < minShotSec) {
      if (c.score > last.score) out[out.length - 1] = c;
      continue;
    }
    if (c.t - times[0] < minShotSec / 2) continue; // not a cut: the very start
    out.push(c);
  }
  return { cuts: out, scores };
}

// Narrows a cut between two sampled times down to one frame, by bisection over frame numbers.
// frameAt(sec) → features of the frame shown at sec (it's asked for the middle of a frame).
// before/after: features of the frames at t0 and t1. Returns the new shot's first-frame start.
export async function refineCut(frameAt, t0, t1, before, after, frameDur) {
  let lo = Math.floor(t0 / frameDur + 1e-6); // last frame known to be in the old shot
  let hi = Math.max(lo + 1, Math.floor(t1 / frameDur + 1e-6)); // first frame known to be in the new shot
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1;
    const f = await frameAt((mid + 0.5) * frameDur);
    if (frameDistance(f, before) <= frameDistance(f, after)) lo = mid;
    else hi = mid;
  }
  return hi * frameDur;
}
