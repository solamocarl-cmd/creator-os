// The reference reader: how a video looks and sounds, measured on this device from its frames
// and its audio, with no AI service and nothing to pay. Pure (no DOM): it reads pixel arrays
// ({ width, height, data: RGBA }) and audio samples, so it runs in Node tests too. The browser
// side (ref-reader.js) grabs the frames and the sound.
//
// It writes the same notes as the paid reference watcher (team.js REFERENCE_SCHEMA), so a
// copied style is made the same way either way (team.js styleFromSpec), plus a few it can
// measure better than it can see: the exact caption place, the music's tempo, the
// transitions, and the feel (emotion).
//
// What it can't know, it says: it reads where text is and its colours, not the words or the
// exact font; it hears whether there's music, its pace and brightness, not the song.

import { TEMPLATES } from './templates.js';

const clamp = (x, a, b) => Math.max(a, Math.min(b, x));
const median = (xs) => {
  const s = xs.filter(Number.isFinite).sort((a, b) => a - b);
  if (!s.length) return null;
  const m = s.length >> 1;
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
};
const pct = (xs, p) => {
  const s = xs.filter(Number.isFinite).sort((a, b) => a - b);
  return s.length ? s[Math.min(s.length - 1, Math.max(0, Math.round(p * (s.length - 1))))] : null;
};
const r2 = (x) => Math.round(x * 100) / 100;
const hex = (rgb) => `#${rgb.map((v) => clamp(Math.round(v), 0, 255).toString(16).padStart(2, '0')).join('')}`.toUpperCase();
const lumaAt = (d, i) => 0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2];
function hsv(r, g, b) {
  const mx = Math.max(r, g, b);
  const mn = Math.min(r, g, b);
  const d = mx - mn;
  let h = 0;
  if (d) h = mx === r ? ((g - b) / d) % 6 : mx === g ? (b - r) / d + 2 : (r - g) / d + 4;
  return { h: (h * 60 + 360) % 360, s: mx ? d / mx : 0, v: mx / 255 };
}

/** The luma of every pixel (0..255), row by row. */
export function lumaPlane(frame) {
  const { width: w, height: h, data } = frame;
  const L = new Float32Array(w * h);
  for (let i = 0, p = 0; p < w * h; i += 4, p++) L[p] = lumaAt(data, i);
  return L;
}

const EDGE = 64; // a luma jump this big, between neighbours, is a letter's edge

// ---- Text on screen ------------------------------------------------------------------------

/**
 * Lines of text in a frame: rows crossed by many sharp light/dark edges (letters, and the
 * outline around them), much more than the picture's own rows. Returns
 * [{ y0, y1, x0, x1, h, cy, w }] in pixels, top to bottom.
 */
export function textBands(frame, L = lumaPlane(frame), { rowShare = 0.05 } = {}) {
  const { width: W, height: H } = frame;
  const rows = new Float32Array(H);
  for (let y = 0; y < H; y++) {
    let n = 0;
    const o = y * W;
    for (let x = 1; x < W; x++) if (Math.abs(L[o + x] - L[o + x - 1]) >= EDGE) n++;
    rows[y] = n;
  }
  const base = median([...rows]) || 0;
  // (rowShare: lower finds a single small word, e.g. captions burned in by an earlier edit.)
  const thr = Math.max(W * rowShare, base * 2.2 + 3);
  const gap = Math.max(1, Math.round(H * 0.004));
  const runs = [];
  let a = -1;
  let last = -1;
  for (let y = 0; y <= H; y++) {
    const on = y < H && rows[y] > thr;
    if (on) {
      if (a < 0) a = y;
      last = y;
    } else if (a >= 0 && y - last > gap) {
      runs.push([a, last + 1]);
      a = -1;
    }
  }
  // Stacked captions (small words touching one big word under them) come as one tall run:
  // split it where the text's width jumps, when both parts are dense with letters.
  const split = [];
  for (const r of runs) split.push(...splitStacked(L, W, H, r, rows));
  const out = [];
  for (const [y0, y1] of split) {
    const h = y1 - y0;
    if (h < H * 0.012 || h > H * 0.3) continue;
    // Where across: columns with edges in at least two rows of the run.
    const cols = new Uint16Array(W);
    let edges = 0;
    for (let y = y0; y < y1; y++) {
      const o = y * W;
      for (let x = 1; x < W; x++) if (Math.abs(L[o + x] - L[o + x - 1]) >= EDGE) {
        cols[x]++;
        edges++;
      }
    }
    let x0 = -1;
    let x1 = -1;
    for (let x = 0; x < W; x++) if (cols[x] >= 2) {
      if (x0 < 0) x0 = x;
      x1 = x;
    }
    if (x0 < 0 || x1 - x0 < W * 0.04) continue;
    // Letters are dense with edges; a few long straight edges (a door frame) are not.
    if (edges / ((x1 - x0 + 1) * h) < 0.06) continue;
    out.push({ y0, y1, x0, x1: x1 + 1, h, w: x1 + 1 - x0, cy: (y0 + y1) / 2 });
  }
  return out;
}

/**
 * A tall run of text rows split in two where a narrow line of small words sits on a wide line
 * of big ones (or the other way round), touching. Returns [[y0, y1], …]. Pure.
 */
export function splitStacked(L, W, H, [y0, y1], rows) {
  const h = y1 - y0;
  if (h < H * 0.045) return [[y0, y1]];
  const ext = [];
  for (let y = y0; y < y1; y++) {
    let a = -1;
    let b = -1;
    const o = y * W;
    for (let x = 1; x < W; x++) if (Math.abs(L[o + x] - L[o + x - 1]) >= EDGE) {
      if (a < 0) a = x;
      b = x;
    }
    ext.push(a < 0 ? 0 : b - a);
  }
  const cnt = Array.from({ length: h }, (_, k) => rows[y0 + k]);
  const minPart = Math.max(4, Math.round(H * 0.012));
  // Where the two parts are each most even in width (a two-step fit to the widths).
  const spread = (xs) => { const m = median(xs); return xs.reduce((a, x) => a + Math.abs(x - m), 0); };
  let best = null;
  for (let k = minPart; k <= h - minPart; k++) {
    const cost = spread(ext.slice(0, k)) + spread(ext.slice(k));
    if (!best || cost < best.cost) best = { k, cost };
  }
  if (!best) return [[y0, y1]];
  const k = best.k;
  const top = median(ext.slice(0, k));
  const bot = median(ext.slice(k));
  if (Math.abs(top - bot) / Math.max(1, top, bot) < 0.25) return [[y0, y1]];
  // Both parts are letters, not a word's tall letters over its body; one part much taller.
  const ct = median(cnt.slice(0, k)) / Math.max(1, top);
  const cb = median(cnt.slice(k)) / Math.max(1, bot);
  if (Math.min(ct, cb) < 0.4 * Math.max(ct, cb)) return [[y0, y1]];
  if (Math.max(k, h - k) < Math.min(k, h - k) * 1.6) return [[y0, y1]];
  return [[y0, y0 + k], [y0 + k, y1]];
}

/** Lines that sit together (a two-line caption) as one block: { ...box, lines, lineH }. */
export function textBlocks(bands) {
  const out = [];
  for (const b of bands) {
    const prev = out[out.length - 1];
    if (prev && b.y0 - prev.y1 < Math.max(b.h, prev.lineH) * 0.7 && Math.abs(b.h - prev.lineH) < Math.max(b.h, prev.lineH) * 0.6) {
      prev.y1 = b.y1;
      prev.x0 = Math.min(prev.x0, b.x0);
      prev.x1 = Math.max(prev.x1, b.x1);
      prev.lines++;
      prev.lineH = (prev.lineH * (prev.lines - 1) + b.h) / prev.lines;
      prev.wMax = Math.max(prev.wMax, b.w);
      prev.hs.push(b.h);
      continue;
    }
    out.push({ y0: b.y0, y1: b.y1, x0: b.x0, x1: b.x1, lines: 1, lineH: b.h, wMax: b.w, hs: [b.h] });
  }
  for (const k of out) {
    k.h = k.y1 - k.y0;
    k.cy = (k.y0 + k.y1) / 2;
  }
  return out;
}

/**
 * How a block of text is drawn: its letter colour, a box behind it, an outline, how heavy
 * the letters are. Returns { fills: [[r,g,b]], box: [r,g,b]|null, darkEdge, thick, stroke, gap }.
 */
export function textLook(frame, blk, L = lumaPlane(frame)) {
  const { width: W, height: H, data } = frame;
  const m = Math.max(2, Math.round(blk.lineH * 0.25));
  // Just above and below the text: a solid box is one even colour there.
  const ring = [];
  const ys = [blk.y0 - m, blk.y1 + m - 1].map((y) => clamp(y, 0, H - 1));
  for (const y of ys) for (let x = blk.x0; x < blk.x1; x += 2) ring.push(y * W + x);
  const rl = ring.map((p) => L[p]);
  const mean = rl.reduce((s, v) => s + v, 0) / Math.max(1, rl.length);
  const sd = Math.sqrt(rl.reduce((s, v) => s + (v - mean) ** 2, 0) / Math.max(1, rl.length));
  // Further out: a box stands apart from the picture around it.
  const M = Math.round(blk.lineH * 1.6);
  const outer = [];
  for (const y of [blk.y0 - M, blk.y1 + M - 1].map((v) => clamp(v, 0, H - 1))) for (let x = blk.x0; x < blk.x1; x += 2) outer.push(L[y * W + x]);
  const outerMean = outer.reduce((s, v) => s + v, 0) / Math.max(1, outer.length);
  let box = null;
  if (rl.length > 12 && sd < 20 && Math.abs(mean - outerMean) > 30) {
    const c = [0, 0, 0];
    for (const p of ring) for (let k = 0; k < 3; k++) c[k] += data[p * 4 + k];
    box = c.map((v) => v / ring.length);
  }
  const boxL = box ? 0.299 * box[0] + 0.587 * box[1] + 0.114 * box[2] : null;
  const fills = [];
  let dark = 0;
  let edges = 0;
  const darkRuns = [];
  const strokes = [];
  const gaps = [];
  for (let y = blk.y0; y < blk.y1; y++) {
    const o = y * W;
    let lastEdge = -1;
    let riseAt = -1;
    for (let x = Math.max(1, blk.x0); x < Math.min(W, blk.x1); x++) {
      const dL = L[o + x] - L[o + x - 1];
      if (Math.abs(dL) < EDGE) continue;
      edges++;
      if (lastEdge >= 0) gaps.push(x - lastEdge);
      lastEdge = x;
      // The letter side: the light side, unless the letters sit on a light box.
      const lightX = dL > 0 ? x : x - 1;
      const darkX = dL > 0 ? x - 1 : x;
      const letterX = box && boxL > 150 ? darkX : lightX;
      // A pixel in from the edge, away from the soft (antialiased) border.
      const inX = clamp(letterX + (letterX === x ? 1 : -1), 0, W - 1);
      const p = (o + inX) * 4;
      fills.push([data[p], data[p + 1], data[p + 2]]);
      if (!(box && boxL > 150) && L[o + darkX] < 50) {
        dark++;
        // How wide the dark border is (an outline), going away from the letter.
        let run = 0;
        for (let k = darkX, step = dL > 0 ? -1 : 1; k >= 0 && k < W && run < 12 && L[o + k] < 60; k += step) run++;
        darkRuns.push(run);
      }
      if (dL > 0) riseAt = x;
      else if (riseAt >= 0) {
        strokes.push(x - riseAt);
        riseAt = -1;
      }
    }
  }
  return {
    fills,
    box: box ? box.map(Math.round) : null,
    darkEdge: edges ? dark / edges : 0,
    thick: median(darkRuns) || 0,
    stroke: (median(strokes) || 0) / blk.lineH,
    gap: (median(gaps) || 0) / blk.lineH,
    edges,
  };
}

/** The letter colour and, if some words are another colour, that highlight. */
export function inkAndHighlight(fills) {
  const classes = new Map();
  for (const [r, g, b] of fills) {
    const c = hsv(r, g, b);
    const key = c.s < 0.22 ? (c.v > 0.7 ? 'white' : c.v < 0.25 ? 'black' : 'grey') : c.v > 0.45 ? `h${Math.round(c.h / 30) % 12}` : 'dark';
    const e = classes.get(key) || { n: 0, r: 0, g: 0, b: 0 };
    e.n++;
    e.r += r;
    e.g += g;
    e.b += b;
    classes.set(key, e);
  }
  const ranked = [...classes.entries()].filter(([k]) => k !== 'grey' && k !== 'dark').sort((a, b) => b[1].n - a[1].n);
  const total = fills.length || 1;
  const colour = (e) => [e.r / e.n, e.g / e.n, e.b / e.n];
  const ink = ranked[0] ? hex(colour(ranked[0][1])) : null;
  const hl = ranked.find(([k, e]) => k !== ranked[0]?.[0] && k.startsWith('h') && e.n / total >= 0.07);
  return { ink, highlight: hl ? hex(colour(hl[1])) : null, inkClass: ranked[0]?.[0] || null };
}

// Groups text blocks across frames by height on screen: the captions sit in one place.
function zones(frames) {
  const list = [];
  for (const f of frames) for (const b of f.blocks) {
    const cy = b.cy / f.height;
    let z = list.find((x) => Math.abs(x.cy - cy) < 0.07);
    if (!z) list.push((z = { cy, items: [] }));
    z.items.push({ f, b });
    z.cy = z.items.reduce((s, it) => s + it.b.cy / it.f.height, 0) / z.items.length;
  }
  for (const z of list) {
    z.frames = new Set(z.items.map((it) => it.f)).size;
    z.lineH = median(z.items.map((it) => it.b.lineH / it.f.height));
  }
  return list.sort((a, b) => b.frames - a.frames);
}

/**
 * Proof of where text was found: up to `n` items spread across the video, each the frame's
 * time and the text's box as shares of the picture ({ sec, x0, y0, x1, y1 }).
 */
export function proofOf(items, n) {
  const byFrame = new Map();
  for (const it of items) if (!byFrame.has(it.f.sec)) byFrame.set(it.f.sec, it);
  const list = [...byFrame.values()].sort((a, b) => a.f.sec - b.f.sec);
  const pick = list.length <= n ? list : Array.from({ length: n }, (_, i) => list[Math.round((i * (list.length - 1)) / Math.max(1, n - 1))]);
  return pick.map(({ f, b }) => ({ sec: f.sec, x0: r2(b.x0 / f.width), y0: r2(b.y0 / f.height), x1: r2((b.x1 + 1) / f.width), y1: r2((b.y1 + 1) / f.height) }));
}

/**
 * The letters' shape, from a sharp frame of captions (box: { x0, y0, x1, y1 }, shares of the
 * frame): how much thinner the across strokes are than the up strokes (serif faces like Georgia
 * or Playfair: a quarter to a half; sans faces like Inter, Poppins or Anton: about 0.7 or more), and how far
 * they lean (italic). Returns { contrast, slant, serif, italic, n } or null when too few letters.
 */
export function fontFeatures(frame, box, ink = null) {
  const { width: W, height: H } = frame;
  // A little room around the text (the reader's boxes hug it), so letters don't touch the edge.
  const padY = (box.y1 - box.y0) * 0.45;
  box = { x0: box.x0 - 0.03, x1: box.x1 + 0.03, y0: box.y0 - padY, y1: box.y1 + padY };
  const x0 = clamp(Math.floor(box.x0 * W), 0, W - 1);
  const x1 = clamp(Math.ceil(box.x1 * W), x0 + 1, W);
  const y0 = clamp(Math.floor(box.y0 * H), 0, H - 1);
  const y1 = clamp(Math.ceil(box.y1 * H), y0 + 1, H);
  const w = x1 - x0;
  const h = y1 - y0;
  if (w < 20 || h < 12) return null;
  // The letters: pixels of the captions' colour (ink, as [r, g, b]; white when not known), in
  // shapes that don't touch the edge of the box (the picture behind runs off it; letters don't).
  const [ir, ig, ib] = ink || [255, 255, 255];
  const { data } = frame;
  const m = new Uint8Array(w * h);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const o = ((y0 + y) * W + x0 + x) * 4;
    const d = Math.abs(data[o] - ir) + Math.abs(data[o + 1] - ig) + Math.abs(data[o + 2] - ib);
    m[y * w + x] = d < 110 ? 1 : 0;
  }
  const seenPx = new Uint8Array(w * h);
  const stack = [];
  for (let start = 0; start < w * h; start++) {
    if (!m[start] || seenPx[start]) continue;
    const comp = [];
    let edge = false;
    stack.push(start);
    seenPx[start] = 1;
    while (stack.length) {
      const p0 = stack.pop();
      comp.push(p0);
      const x = p0 % w;
      const y = (p0 / w) | 0;
      if (x === 0 || y === 0 || x === w - 1 || y === h - 1) edge = true;
      const next = [x > 0 ? p0 - 1 : -1, x < w - 1 ? p0 + 1 : -1, p0 - w, p0 + w];
      for (const q0 of next) {
        if (q0 < 0 || q0 >= w * h || seenPx[q0] || !m[q0]) continue;
        seenPx[q0] = 1;
        stack.push(q0);
      }
    }
    if (edge || comp.length < 6) for (const p0 of comp) m[p0] = 0;
  }
  // Up strokes: how wide the letters' runs are across a row. Across strokes: how tall they are
  // down a column (the long runs down a stem are left out).
  const across = [];
  const down = [];
  for (let y = 0; y < h; y++) {
    let r = 0;
    for (let x = 0; x <= w; x++) {
      if (x < w && m[y * w + x]) r++;
      else { if (r >= 1 && r < h * 0.5) across.push(r); r = 0; }
    }
  }
  for (let x = 0; x < w; x++) {
    let r = 0;
    for (let y = 0; y <= h; y++) {
      if (y < h && m[y * w + x]) r++;
      else { if (r >= 1 && r < h * 0.3) down.push(r); r = 0; }
    }
  }
  if (across.length < 30 || down.length < 30) return null;
  const q = (xs, p) => { const v = [...xs].sort((a, b) => a - b); return v[Math.min(v.length - 1, Math.floor(p * v.length))]; };
  const stem = q(across, 0.6);
  const bar = q(down, 0.3);
  const contrast = r2(bar / Math.max(1, stem));
  // The lean: the shear that lines the letters' strokes up best in columns.
  let bestS = 0;
  let bestScore = -1;
  for (let k = -6; k <= 6; k++) {
    const sh = k * 0.05;
    const col = new Float64Array(w + h);
    for (let y = 0; y < h; y++) {
      const dx = Math.round(sh * (h / 2 - y));
      for (let x = 0; x < w; x++) if (m[y * w + x]) col[x + dx + Math.floor(h / 2)]++;
    }
    let score = 0;
    for (const c of col) score += c * c;
    if (score > bestScore) { bestScore = score; bestS = sh; }
  }
  const italic = Math.abs(bestS) >= 0.15;
  // (A light italic serif has thinner stems, so less contrast shows: its lean says it too.)
  return { contrast, slant: r2(bestS), serif: stem >= 3 && (contrast <= 0.5 || (italic && contrast <= 0.62)), italic, n: across.length };
}

/** The area text takes over the video, from its boxes: the middle 90% of each edge. */
export function textArea(items) {
  if (!items.length) return null;
  const q = (xs, p) => { const v = [...xs].sort((x, y) => x - y); return v[Math.min(v.length - 1, Math.max(0, Math.round(p * (v.length - 1))))]; };
  const sh = items.map(({ f, b }) => ({ x0: b.x0 / f.width, y0: b.y0 / f.height, x1: (b.x1 + 1) / f.width, y1: (b.y1 + 1) / f.height }));
  return { x0: r2(q(sh.map((s) => s.x0), 0.05)), y0: r2(q(sh.map((s) => s.y0), 0.05)), x1: r2(q(sh.map((s) => s.x1), 0.95)), y1: r2(q(sh.map((s) => s.y1), 0.95)) };
}

/** The share of looks (frame to next frame) where the text's width or lines changed. */
export function textChanges(items) {
  const byFrame = new Map();
  for (const it of items) {
    const k = it.f.sec;
    const w = (it.b.x1 - it.b.x0) / it.f.width;
    byFrame.set(k, Math.max(byFrame.get(k) || 0, w + (it.b.lines || 1) * 10));
  }
  const ws = [...byFrame.entries()].sort((a, b) => a[0] - b[0]).map((e) => e[1]);
  if (ws.length < 2) return 0;
  let n = 0;
  for (let i = 1; i < ws.length; i++) if (Math.abs(ws[i] - ws[i - 1]) > 0.04) n++;
  return r2(n / (ws.length - 1));
}

const CAPTION_CENTRE = 0.66; // look.js: captions sit at 66% of the height, moved by captionY

/**
 * Captions, headline and big words, from frames [{ sec, width, height, data }].
 * appLineH(style, font): the height the app's own caption line has at size 1, as a share of
 * the frame (measured by drawing it, ref-reader.js); without it, a typical value.
 */
export function readText(frames, { appLineH = null, minShare = 0.25, rowShare = 0.05 } = {}) {
  const read = frames.map((f) => {
    const L = lumaPlane(f);
    const blocks = textBlocks(textBands(f, L, { rowShare }));
    return { ...f, L, blocks };
  });
  const n = read.length || 1;
  const all = zones(read);
  // The headline: text high up over the opening seconds.
  const early = read.filter((f) => f.sec < 3.2);
  const head = all.find((z) => z.cy < 0.42 && early.length && z.items.filter((it) => it.f.sec < 3.2).length >= Math.max(1, early.length * 0.5));
  const capZone = all.find((z) => z !== head && z.cy > 0.2 && z.frames >= Math.max(2, n * minShare)) || null;
  const out = { captions: { onScreen: false }, headline: { onScreen: !!head, evidence: head ? `text near the top (${Math.round(head.cy * 100)}% down) over the first seconds` : 'no text at the top at the start', proof: head ? proofOf(head.items, 1) : [] }, bigWords: 0, notes: [] };
  if (capZone) {
    const items = capZone.items;
    const looks = items.slice(0, 16).map(({ f, b }) => ({ ...textLook(f, b, f.L), b, f }));
    const fills = looks.flatMap((l) => l.fills);
    const { ink, highlight, inkClass } = inkAndHighlight(fills);
    const boxes = looks.filter((l) => l.box);
    const boxShare = boxes.length / Math.max(1, looks.length);
    const box = boxShare >= 0.5 ? boxes[0].box : null;
    const boxLight = box ? 0.299 * box[0] + 0.587 * box[1] + 0.114 * box[2] > 150 : false;
    const darkEdge = median(looks.map((l) => l.darkEdge)) || 0;
    const thickPx = median(looks.map((l) => l.thick)) || 0;
    const stroke = median(looks.map((l) => l.stroke)) || 0;
    const gap = median(looks.map((l) => l.gap)) || 0;
    const lineH = capZone.lineH;
    const lines = median(items.map((it) => it.b.lines)) || 1;
    const widthShare = median(items.map((it) => it.b.wMax / it.f.width)) || 0;
    // About how many words are up at once, from how wide the text is for its height.
    const chars = (widthShare * read[0].width) / Math.max(1, lineH * read[0].height * 0.62);
    const words = clamp(Math.round(((chars + 1) / 5.6) * lines * 10) / 10, 1, 14);
    const fw = read[0].width / read[0].height; // the frame's width per height
    const heavy = stroke > 0.17;
    const narrow = gap > 0 && gap < 0.2;
    const font = heavy && narrow ? 'condensed' : stroke > 0 && stroke < 0.1 && !heavy ? 'clean' : '';
    const outline = box ? 'none' : darkEdge > 0.55 && thickPx >= Math.max(2, lineH * read[0].height * 0.07) ? 'thick' : darkEdge < 0.2 ? 'none' : 'default';
    // Stacked: in most caption frames, a line of big words touches a line of small ones (at
    // least 1.6 times shorter), like "and I'm" over OBSESSED.
    const stackOf = (f) => {
      const near = f.blocks.filter((b) => Math.abs(b.cy / f.height - capZone.cy) < 0.12);
      let bigH = 0;
      for (const b of near) {
        const hs = b.hs || [b.lineH];
        if (hs.length >= 2 && Math.max(...hs) >= 1.6 * Math.min(...hs)) bigH = Math.max(bigH, Math.max(...hs));
      }
      for (let i = 0; i < near.length; i++) for (let j = 0; j < near.length; j++) {
        const [a, b] = [near[i], near[j]];
        if (i === j || b.y0 < a.y1) continue;
        if (b.y0 - a.y1 < Math.max(a.lineH, b.lineH) * 0.7 && Math.max(a.lineH, b.lineH) >= 1.6 * Math.min(a.lineH, b.lineH)) bigH = Math.max(bigH, a.lineH, b.lineH);
      }
      return bigH;
    };
    const capFrames = [...new Set(items.map((it) => it.f))];
    const stackH = capFrames.map(stackOf).filter((x) => x > 0);
    const stacked = !box && stackH.length >= Math.max(2, capFrames.length * 0.35);
    let style = 'bold';
    if (stacked) style = 'stack';
    else if (box && boxLight && words <= 2.4) style = 'word';
    else if (box) style = 'boxed';
    else if (words <= 2.4 && lineH * fw > 0.075) style = 'motivation';
    else if (!highlight && !heavy && darkEdge < 0.35) style = 'clean';
    const appH = (typeof appLineH === 'function' ? appLineH(style, font) : appLineH) || 0.058 * fw;
    const measured = stacked ? median(stackH) / read[0].height : lineH;
    const size = r2(clamp(measured / appH, 0.7, 1.4));
    const y = r2(clamp(capZone.cy - CAPTION_CENTRE, -0.3, 0.15));
    const POS = { top: -0.3, upper: -0.24, middle: -0.16, lower: 0, bottom: 0.12 };
    const position = Object.entries(POS).sort((a, b) => Math.abs(a[1] - y) - Math.abs(b[1] - y))[0][0];
    out.captions = {
      onScreen: true, style, font: stacked ? '' : font, size, position, y,
      ink: ink && inkClass !== 'black' ? ink : boxLight ? '#111111' : '#FFFFFF',
      highlight: highlight || '',
      outline, keyWords: !!highlight, box: box ? hex(box) : null, words, lines,
      evidence: `text ${Math.round(capZone.cy * 100)}% down in ${capZone.frames} of ${n} frames, about ${words} words at a time${box ? ', on a box' : ''}${stacked ? `, small words over a big one in ${stackH.length} of them` : ''}${highlight ? `, some words in ${highlight}` : ''}`,
      proof: proofOf(items, 3),
      // Where the caption text sits over the whole video (shares of the picture; the middle 90%
      // of its boxes), and how often it changes from one look to the next (captions do, a sign
      // on a wall doesn't).
      area: textArea(items),
      changes: textChanges(items),
    };
    // Big words: much taller text than the captions, away from the headline. (In stacked
    // captions the big words are the captions themselves.)
    const big = new Set();
    if (!stacked) for (const f of read) for (const b of f.blocks) {
      if (head && Math.abs(b.cy / f.height - head.cy) < 0.07 && f.sec < 3.2) continue;
      if (b.lineH / f.height >= lineH * 1.9 && b.cy / f.height > 0.15 && b.cy / f.height < 0.85) big.add(f.sec);
    }
    out.bigWords = big.size;
  } else {
    out.captions.evidence = 'no text in the same place across the video';
  }
  out.read = read;
  return out;
}

// ---- Graphics -----------------------------------------------------------------------------

/** A progress bar: a strip at the top or bottom edge that grows through the video. */
export function progressBarOf(frames) {
  if (frames.length < 4) return false;
  const lengths = { top: [], bottom: [] };
  for (const f of frames) {
    const { width: W, height: H, data } = f;
    for (const [edge, ys] of [['top', [0, 1, 2, 3, 4, 5, 6].map((k) => Math.round(k * H * 0.004))], ['bottom', [0, 1, 2, 3, 4, 5, 6].map((k) => H - 1 - Math.round(k * H * 0.004))]]) {
      let best = 0;
      for (const y of ys) {
        let run = 0;
        const o = y * W;
        const p0 = o * 4;
        const c0 = hsv(data[p0], data[p0 + 1], data[p0 + 2]);
        if (!(c0.s > 0.4 && c0.v > 0.5) && !(c0.v > 0.85 && c0.s < 0.2)) continue;
        for (let x = 0; x < W; x++) {
          const p = (o + x) * 4;
          if (Math.abs(data[p] - data[p0]) + Math.abs(data[p + 1] - data[p0 + 1]) + Math.abs(data[p + 2] - data[p0 + 2]) > 60) break;
          run++;
        }
        best = Math.max(best, run / W);
      }
      lengths[edge].push({ sec: f.sec, l: best });
    }
  }
  return Object.values(lengths).some((ls) => {
    const a = ls.slice(0, Math.ceil(ls.length / 3)).map((x) => x.l);
    const b = ls.slice(-Math.ceil(ls.length / 3)).map((x) => x.l);
    const grows = ls.filter((x, i) => i === 0 || x.l >= ls[i - 1].l - 0.02).length / ls.length;
    return (median(b) || 0) - (median(a) || 0) > 0.25 && (median(b) || 0) < 1.01 && grows > 0.8;
  });
}

/**
 * Stickers, icons and pop-ups: a bright, strongly coloured patch that appears in one frame
 * and isn't there in the frames either side. Counts them.
 */
export function popupsOf(read) {
  const G = 10;
  const grids = read.map((f) => {
    const { width: W, height: H, data } = f;
    const cells = new Float32Array(G * G * 2);
    const textRow = new Uint8Array(H);
    for (const b of f.blocks) for (let y = Math.max(0, b.y0 - 2); y < Math.min(H, b.y1 + 2); y++) textRow[y] = 1;
    for (let y = 0; y < H; y += 2) {
      if (textRow[y]) continue;
      for (let x = 0; x < W; x += 2) {
        const p = (y * W + x) * 4;
        const c = hsv(data[p], data[p + 1], data[p + 2]);
        const gx = Math.min(G - 1, Math.floor((x / W) * G));
        const gy = Math.min(G * 2 - 1, Math.floor((y / H) * G * 2));
        if (c.s > 0.6 && c.v > 0.6) cells[gy * G + gx]++;
      }
    }
    const per = (W / G / 2) * (H / G / 2 / 2);
    return cells.map((v) => v / per);
  });
  let n = 0;
  for (let i = 1; i < grids.length - 1; i++) {
    let hit = false;
    for (let k = 0; k < grids[i].length && !hit; k++) hit = grids[i][k] > 0.45 && grids[i - 1][k] < 0.08 && grids[i + 1][k] < 0.08;
    if (hit) n++;
  }
  return n;
}

/** Chapter cards: the top half goes dark with text on it while the bottom half stays lit. */
export function chapterCardsOf(read) {
  let n = 0;
  for (const f of read) {
    const { width: W, height: H, L } = f;
    let top = 0;
    let bottom = 0;
    for (let y = 0; y < H; y += 3) for (let x = 0; x < W; x += 3) (y < H * 0.45 ? (top += L[y * W + x]) : y > H * 0.55 ? (bottom += L[y * W + x]) : 0);
    const cells = Math.ceil(W / 3) * Math.ceil((H * 0.45) / 3);
    const t = top / cells;
    const b = bottom / cells;
    if (t < 55 && b > t + 30 && f.blocks.some((k) => k.cy < H * 0.45)) n++;
  }
  return n;
}

// ---- Camera ---------------------------------------------------------------------------------

/** A small luma picture (w × h) of a frame, for comparing framings. */
export function thumbLuma(frame, w = 48) {
  const h = Math.max(8, Math.round((w * frame.height) / frame.width));
  const L = lumaPlane(frame);
  const out = new Float32Array(w * h);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    out[y * w + x] = L[Math.min(frame.height - 1, Math.floor(((y + 0.5) * frame.height) / h)) * frame.width + Math.min(frame.width - 1, Math.floor(((x + 0.5) * frame.width) / w))];
  }
  return { w, h, L: out };
}

// How different b is from a seen s times closer (about the centre), over the middle of the frame.
function zoomError(a, b, s) {
  let e = 0;
  let n = 0;
  for (let y = Math.round(b.h * 0.15); y < b.h * 0.85; y++) for (let x = Math.round(b.w * 0.15); x < b.w * 0.85; x++) {
    const ax = (x - b.w / 2) / s + a.w / 2;
    const ay = (y - b.h / 2) / s + a.h / 2;
    const v = a.L[clamp(Math.round(ay), 0, a.h - 1) * a.w + clamp(Math.round(ax), 0, a.w - 1)];
    e += (v - b.L[y * b.w + x]) ** 2;
    n++;
  }
  return e / Math.max(1, n);
}

/** How much closer b is than a (1 = the same framing). { scale, better } (better: 0..1). */
export function zoomBetween(a, b) {
  const flat = zoomError(a, b, 1);
  let best = { scale: 1, err: flat };
  for (let s = 1.04; s <= 1.45; s += 0.03) {
    const e = zoomError(a, b, s);
    if (e < best.err) best = { scale: s, err: e };
  }
  return { scale: r2(best.scale), better: flat > 0 ? 1 - best.err / flat : 0 };
}

/**
 * Zoom-ins: at a cut, the shot after is the shot before seen closer (a punch-in, the jump-cut
 * zoom), and within a shot, the picture closes in slowly (a push-in).
 * cutPairs: [{ before, after }] thumbs either side of each cut; shotPairs: [{ a, b }] thumbs
 * from the same shot, a while apart.
 */
export function cameraOf(cutPairs, shotPairs, durationSec) {
  const punches = [];
  for (const { before, after } of cutPairs) {
    const z = zoomBetween(before, after);
    const back = zoomBetween(after, before);
    if (z.scale >= 1.07 && z.better > 0.35) punches.push(z.scale);
    else if (back.scale >= 1.07 && back.better > 0.35) punches.push(-back.scale);
  }
  const pushes = shotPairs.map(({ a, b }) => zoomBetween(a, b)).filter((z) => z.scale >= 1.04 && z.better > 0.2).length;
  const ins = punches.filter((s) => s > 0);
  const perMin = (punches.length / Math.max(1, durationSec)) * 60;
  return {
    zoomIns: !punches.length ? 'none' : perMin >= 6 || punches.length >= Math.max(2, cutPairs.length * 0.4) ? 'often' : 'some',
    zoom: ins.length ? r2(median(ins)) : 1,
    slowPush: shotPairs.length >= 2 && pushes >= Math.max(2, shotPairs.length * 0.4),
    punches: punches.length,
    evidence: `${punches.length} of ${cutPairs.length} cuts jump closer or wider${pushes ? `; ${pushes} slow push-in${pushes === 1 ? '' : 's'} within shots` : ''}`,
  };
}

// ---- Transitions ----------------------------------------------------------------------------

function meanLuma(t) {
  let s = 0;
  for (const v of t.L) s += v;
  return s / t.L.length;
}
function edgeRatio(t) {
  let gx = 0;
  let gy = 0;
  for (let y = 1; y < t.h; y++) for (let x = 1; x < t.w; x++) {
    gx += Math.abs(t.L[y * t.w + x] - t.L[y * t.w + x - 1]);
    gy += Math.abs(t.L[y * t.w + x] - t.L[(y - 1) * t.w + x]);
  }
  return gy ? gx / gy : 1;
}

/**
 * What happens at the cuts: a white flash, a dip to black, a whip (the picture smeared
 * sideways), from thumbs just around each cut: [{ outer: [a, b], inner: [c, d] }] (outer a
 * little before and after, inner right at it). kinds: the analysis' cut kinds (fade, dissolve).
 */
export function transitionsOf(cuts, kinds = []) {
  const seen = { flash: 0, dip: 0, whip: 0, dissolve: kinds.filter((k) => k === 'dissolve' || k === 'fade').length };
  for (const { outer, inner } of cuts) {
    const o = outer.map(meanLuma);
    const i = inner.map(meanLuma);
    if (Math.max(...i) > Math.max(...o) + 45 && Math.max(...i) > 175) seen.flash++;
    else if (Math.min(...i) < 28 && Math.min(...o) > 55) seen.dip++;
    else {
      const eo = Math.min(...outer.map(edgeRatio));
      const ei = Math.min(...inner.map(edgeRatio));
      if (ei < eo * 0.5) seen.whip++;
    }
  }
  const n = Math.max(1, cuts.length);
  const kind = seen.flash >= Math.max(1, n * 0.2) && seen.flash >= seen.dip ? 'flash' : seen.dip >= Math.max(1, n * 0.2) ? 'dip' : null;
  return { kind, share: kind ? r2(seen[kind] / n) : 0, seen, cuts: cuts.length };
}

// ---- Colour ---------------------------------------------------------------------------------

/** The picture's grade, from the frames: one of the app's picture presets. */
export function pictureOf(frames) {
  let n = 0;
  let luma = 0;
  let sat = 0;
  let warm = 0;
  const lumas = [];
  for (const f of frames) for (let i = 0; i < f.data.length; i += 4 * 7) {
    const d = f.data;
    const mx = Math.max(d[i], d[i + 1], d[i + 2]);
    const mn = Math.min(d[i], d[i + 1], d[i + 2]);
    const l = lumaAt(d, i) / 255;
    luma += l;
    lumas.push(l);
    sat += mx ? (mx - mn) / mx : 0;
    warm += (d[i] - d[i + 2]) / 255;
    n++;
  }
  if (!n) return { preset: 'natural', evidence: 'no frames' };
  luma /= n;
  sat /= n;
  warm /= n;
  const contrast = (pct(lumas, 0.9) || 0) - (pct(lumas, 0.1) || 0);
  const preset = sat < 0.06 ? 'bw' : luma < 0.34 && contrast > 0.45 ? 'moody' : warm > 0.12 ? 'warm' : warm < -0.08 ? 'cool' : sat > 0.42 && luma > 0.42 ? 'pop' : 'natural';
  return { preset, evidence: `brightness ${r2(luma)}, colour ${r2(sat)}, warmth ${r2(warm)}, contrast ${r2(contrast)}`, luma: r2(luma), sat: r2(sat), warm: r2(warm), contrast: r2(contrast) };
}

// ---- Sound ----------------------------------------------------------------------------------

/**
 * The sound: music under the voice (and its tempo and brightness), sound effects on the cuts,
 * how much the voice moves. samples: mono Float32Array; cuts: seconds.
 */
export function soundOf(samples, rate, cuts = []) {
  const hop = Math.round(rate * 0.01);
  const n = Math.floor(samples.length / hop);
  if (n < 50) return { music: 'none', hasMusic: false, soundEffects: false, evidence: 'too short to hear' };
  const db = new Float32Array(n);
  const hf = new Float32Array(n);
  for (let k = 0; k < n; k++) {
    let e = 0;
    let d = 0;
    for (let i = k * hop + 1; i < (k + 1) * hop; i++) {
      e += samples[i] * samples[i];
      d += (samples[i] - samples[i - 1]) ** 2;
    }
    db[k] = e > 0 ? 10 * Math.log10(e / hop) : -120;
    hf[k] = e > 0 ? d / e : 0;
  }
  const inner = [...db.slice(30, n - 30)];
  const p90 = pct(inner, 0.9);
  const p10 = pct(inner, 0.1);
  if (p90 < -60) return { music: 'none', hasMusic: false, soundEffects: false, evidence: 'silent' };
  // A bed of music: the sound never drops away between words.
  const hasMusic = p10 > -52 && p90 - p10 < 22;
  const loud = [...hf].filter((_, k) => db[k] > p90 - 20);
  const bright = median(loud) || 0;
  // Tempo: how the level's rises repeat (60 to 180 beats a minute). The level is measured over
  // 40 ms every 10 ms, its rises smoothed, and read at four sub-steps and added together: the
  // same song then reads the same tempo wherever the recording happens to start (a file and a
  // recording of it can start a few ms apart, and 10 ms blocks alone read 80 or 140 from that).
  let bpm = null;
  let beat = 0;
  if (hasMusic) {
    const sq = new Float64Array(samples.length + 1);
    for (let i = 0; i < samples.length; i++) sq[i + 1] = sq[i] + samples[i] * samples[i];
    const w = Math.round(rate * 0.04);
    const step = rate * 0.01;
    const lag0 = Math.round(6000 / 180);
    const lag1 = Math.round(6000 / 60);
    const score = new Array(lag1 - lag0 + 1).fill(0);
    for (const ph of [0, 0.25, 0.5, 0.75]) {
      const m = Math.floor((samples.length - w - ph * step) / step);
      if (m < lag1 + 3) continue;
      const lv = new Float32Array(m);
      for (let k = 0; k < m; k++) {
        const i0 = Math.round(ph * step + k * step);
        const e = (sq[i0 + w] - sq[i0]) / w;
        lv[k] = e > 0 ? 10 * Math.log10(e) : -120;
      }
      const rise = new Float32Array(m);
      for (let k = 1; k < m; k++) rise[k] = Math.max(0, lv[k] - lv[k - 1]);
      const on = new Float32Array(m);
      for (let k = 1; k < m - 1; k++) on[k] = (rise[k - 1] + 2 * rise[k] + rise[k + 1]) / 4;
      const mean = on.reduce((t, v) => t + v, 0) / m;
      for (let lag = lag0; lag <= lag1; lag++) {
        let x = 0;
        for (let k = lag; k < m; k++) x += (on[k] - mean) * (on[k - lag] - mean);
        score[lag - lag0] += x;
      }
    }
    let best = 0;
    let bestLag = 0;
    score.forEach((v, i) => {
      if (v > best) {
        best = v;
        bestLag = lag0 + i;
      }
    });
    const avg = score.reduce((s, v) => s + Math.max(0, v), 0) / score.length;
    beat = avg > 0 ? best / avg : 0;
    // The beat, not a slower multiple of it (half time): while half the period still repeats
    // strongly, take it.
    const at = (lag) => score[lag - lag0] ?? -Infinity;
    // It must be the beat doubled (its period half of this one's, within a step), not another
    // rhythm that happens to be near: that one decides nothing.
    const halfOf = (lag) => [Math.floor(lag / 2), Math.ceil(lag / 2)].reduce((a, b) => (at(b) > at(a) ? b : a));
    for (let half = halfOf(bestLag); half >= lag0 && Math.abs(half * 2 - bestLag) <= 1 && at(half) >= best * 0.5; half = halfOf(half)) {
      bestLag = half;
      if (half / 2 < lag0) break;
    }
    if (beat > 1.8 && bestLag) bpm = Math.round(6000 / bestLag);
  }
  // Sound effects: a sudden, hissy burst right on a cut (a whoosh, a pop), not a word starting.
  const hfMed = median([...hf].filter((_, k) => db[k] > p90 - 20)) || 0;
  let fxAt = 0;
  for (const c of cuts) {
    const k0 = Math.round(c * 100);
    const win = (a, b) => [...db.slice(Math.max(0, k0 + a), Math.max(0, Math.min(n, k0 + b)))];
    const peakK = (() => {
      let bk = -1;
      for (let k = Math.max(0, k0 - 10); k < Math.min(n, k0 + 15); k++) if (bk < 0 || db[k] > db[bk]) bk = k;
      return bk;
    })();
    if (peakK < 0) continue;
    const around = median([...win(-60, -15), ...win(25, 60)]);
    if (around !== null && db[peakK] - around >= 8 && hf[peakK] >= hfMed * 1.6) fxAt++;
  }
  const active = inner.filter((v) => v > p90 - 25);
  const meanA = active.reduce((s, v) => s + v, 0) / Math.max(1, active.length);
  const dynamics = Math.sqrt(active.reduce((s, v) => s + (v - meanA) ** 2, 0) / Math.max(1, active.length));
  const isBright = bright > 0.35;
  let mood = 'none';
  if (hasMusic) {
    if (bpm && bpm >= 118) mood = isBright ? 'upbeat' : 'tension';
    else if (bpm && bpm >= 98) mood = isBright ? 'bright' : 'chill';
    else mood = isBright ? 'gentle' : 'cinematic';
  }
  return {
    music: mood, hasMusic, bpm, bright: r2(bright), beat: r2(beat),
    soundEffects: cuts.length ? fxAt >= Math.max(2, cuts.length * 0.3) : false, effects: fxAt,
    dynamics: r2(dynamics),
    evidence: hasMusic
      ? `music under the voice all the way${bpm ? `, about ${bpm} beats a minute` : ''}, ${isBright ? 'bright' : 'dark'}`
      : 'the sound drops away between words: no music bed',
  };
}

/** The feel of the video, from its pace and its sound: calm, warm, intense or hype. */
export function emotionOf({ cutsPerMin = 0, sound = {} }) {
  if (cutsPerMin >= 30 || (sound.bpm && sound.bpm >= 125 && sound.hasMusic)) return 'hype';
  if (sound.music === 'tension' || (sound.dynamics > 9 && cutsPerMin >= 18)) return 'intense';
  if (cutsPerMin < 10 && ((!sound.hasMusic && sound.hasMusic !== null) || ['gentle', 'chill', 'cinematic'].includes(sound.music))) return 'calm';
  return 'warm';
}

/** A template whose words the reference says ("myth… fact…"), if it follows one. */
export function templateFromWords(text) {
  const said = String(text || '').toLowerCase();
  let best = null;
  for (const t of TEMPLATES) {
    if (!t.markers?.length) continue;
    const hits = t.markers.map((m) => (said.match(new RegExp(`\\b(${m.words})\\b`, 'gi')) || []).length);
    const kinds = hits.filter((h) => h > 0).length;
    const total = hits.reduce((s, h) => s + h, 0);
    if (kinds >= Math.min(2, t.markers.length) && total >= 2 && (!best || total > best.total)) best = { id: t.id, name: t.name, total };
  }
  return best;
}

// ---- All of it ------------------------------------------------------------------------------

/**
 * The reference, read. Returns notes in the shape of the reference watcher's
 * (team.js REFERENCE_SCHEMA) with `by: 'app'`, plus `captions.y`, `transitions`, `emotion`,
 * `template`, `sound.bpm`.
 */
// ---- Cutaways ---------------------------------------------------------------------------

/**
 * Cutaways: shots that are not the main shot (B-roll, film clips, photos between the talking).
 * Each shot is a small grey picture from a frame in it, with the places captions go left out;
 * the look most shots share is the main shot, and a shot far from all of those is a cutaway.
 * frames: [{ sec, width, height, data }], shots: [{ start, end }]. Returns
 * { share, count, shots, evidence }. Pure.
 */
export function cutawaysOf(frames, shots) {
  const list = (shots || []).filter((s) => s.end - s.start > 0.15);
  if (list.length < 3 || !frames.length) return { share: 0, count: 0, shots: list.length, evidence: 'too few shots to tell' };
  const thumbs = list.map((s) => {
    const mid = (s.start + s.end) / 2;
    const inside = frames.filter((f) => f.sec > s.start + 0.05 && f.sec < s.end - 0.05);
    const f = (inside.length ? inside : frames).reduce((a, b) => (Math.abs(b.sec - mid) < Math.abs(a.sec - mid) ? b : a));
    return inside.length ? thumbLuma(f, 24) : null;
  });
  const keep = (y, h) => { const r = y / h; return !(r > 0.5 && r < 0.82) && !(r > 0.06 && r < 0.24); };
  const dist = (a, b) => {
    let e = 0;
    let n = 0;
    for (let y = 0; y < a.h; y++) {
      if (!keep(y, a.h)) continue;
      for (let x = 0; x < a.w; x++) {
        e += Math.abs(a.L[y * a.w + x] - b.L[y * b.w + x]);
        n++;
      }
    }
    return n ? e / n / 255 : 1;
  };
  const idx = thumbs.map((t, i) => (t ? i : -1)).filter((i) => i >= 0);
  if (idx.length < 3) return { share: 0, count: 0, shots: list.length, evidence: 'too few shots to tell' };
  const NEAR = 0.1;
  const D = idx.map((i) => idx.map((j) => dist(thumbs[i], thumbs[j])));
  const near = D.map((row) => row.filter((d) => d < NEAR).length);
  const main = near.indexOf(Math.max(...near));
  const inMain = D[main].map((d) => d < NEAR);
  const away = idx.filter((_, k) => !inMain[k] && !D[k].some((d, m) => inMain[m] && d < NEAR)).length;
  const share = r2(away / idx.length);
  return { share, count: away, shots: idx.length, evidence: `${away} of ${idx.length} shots look nothing like the main shot` };
}

// ---- Design: colour, pages, frame ---------------------------------------------------------

const HUES = [['red', 345, 15], ['orange', 15, 42], ['yellow', 42, 70], ['green', 85, 165], ['blue', 190, 255], ['purple', 255, 300], ['pink', 300, 345]];
const hueName = (h) => (HUES.find(([, a, b]) => (a > b ? h >= a || h < b : h >= a && h < b)) || [null])[0];

/**
 * How the video is designed, beyond its captions: the colour of its letters and graphics (the
 * saturated pixels on sharp edges: letters and shapes, not skin or lights), how often a flat
 * full-screen page covers the picture (and its colours), whether the picture sits in a card
 * with black margins, and a blue tint. Returns { accent, accentHex, accentShare, pages,
 * pageColors, card, tint, evidence }.
 */
export function designOf(frames) {
  if (!frames.length) return { accent: null, accentHex: '', accentShare: 0, pages: 0, pageColors: [], card: 0, tint: null, evidence: 'no frames' };
  const hue = new Map();
  let edgePx = 0;
  let pageN = 0;
  let cardN = 0;
  let blue = 0;
  let px = 0;
  const pageCols = new Map();
  for (const f of frames) {
    const { width: W, height: H, data: d } = f;
    // Coloured edges.
    for (let y = 1; y < H - 1; y += 2) {
      for (let x = 1; x < W - 1; x++) {
        const i = (y * W + x) * 4;
        const l = lumaAt(d, i);
        const dl = Math.max(Math.abs(l - lumaAt(d, i - 4)), Math.abs(l - lumaAt(d, i + 4)));
        if (dl < 48) continue;
        edgePx++;
        // The coloured side of the edge, a pixel in.
        const c0 = hsv(d[i], d[i + 1], d[i + 2]);
        const j = lumaAt(d, i - 4) > lumaAt(d, i + 4) ? i - 8 : i + 8;
        const c1 = hsv(d[j], d[j + 1], d[j + 2]);
        const c = c0.s * c0.v >= c1.s * c1.v ? c0 : c1;
        if (c.s < 0.42 || c.v < 0.5) continue;
        const n = hueName(c.h);
        const e = hue.get(n) || { n: 0, w: 0, r: 0, g: 0, b: 0 };
        const k = c === c0 ? i : j;
        e.n++;
        // Graphics are pure colour; a wall or skin is duller: the purer, the more it counts.
        e.w += (c.s - 0.3) ** 2 * c.v;
        if (c.s >= 0.75 && c.v >= 0.55) e.pure = (e.pure || 0) + 1;
        e.r += d[k];
        e.g += d[k + 1];
        e.b += d[k + 2];
        hue.set(n, e);
      }
    }
    // A flat page: most of the frame one even colour.
    const bins = new Map();
    let n = 0;
    for (let y = 0; y < H; y += 6) for (let x = 0; x < W; x += 6) {
      const i = (y * W + x) * 4;
      const key = `${d[i] >> 4},${d[i + 1] >> 4},${d[i + 2] >> 4}`;
      bins.set(key, (bins.get(key) || 0) + 1);
      n++;
      blue += (d[i + 2] - d[i]) / 255;
      px++;
    }
    let top = null;
    let topN = 0;
    for (const [k, v] of bins) if (v > topN) { top = k; topN = v; }
    // Neighbouring colour bins count too (a soft gradient on paper).
    const [tr, tg, tb] = top.split(',').map(Number);
    let near = 0;
    for (const [k, v] of bins) {
      const [r, g, b] = k.split(',').map(Number);
      if (Math.abs(r - tr) <= 1 && Math.abs(g - tg) <= 1 && Math.abs(b - tb) <= 1) near += v;
    }
    const col = [tr * 16 + 8, tg * 16 + 8, tb * 16 + 8];
    const cl = 0.299 * col[0] + 0.587 * col[1] + 0.114 * col[2];
    if (near / n >= 0.6 && cl > 40) {
      pageN++;
      const c = hsv(...col);
      const name = c.s < 0.2 ? (cl > 200 ? 'white' : cl > 120 ? 'grey' : 'black') : hueName(c.h);
      pageCols.set(name, (pageCols.get(name) || 0) + 1);
    } else if (near / n >= 0.85 && cl <= 22) {
      pageN++;
      pageCols.set('black', (pageCols.get('black') || 0) + 1);
    }
    // A card: black side margins and top band, with a picture in the middle.
    const dark = (x0, x1, y0, y1) => {
      let k = 0;
      let all = 0;
      for (let y = Math.floor(y0 * H); y < Math.floor(y1 * H); y += 3) for (let x = Math.floor(x0 * W); x < Math.max(Math.floor(x0 * W) + 1, Math.floor(x1 * W)); x++) {
        all++;
        if (lumaAt(d, (y * W + x) * 4) < 16) k++;
      }
      return all ? k / all : 0;
    };
    let mid = 0;
    let midN = 0;
    for (let y = Math.floor(H * 0.3); y < H * 0.7; y += 8) for (let x = Math.floor(W * 0.3); x < W * 0.7; x += 8) { mid += lumaAt(d, (y * W + x) * 4); midN++; }
    if (dark(0, 0.025, 0.2, 0.8) > 0.92 && dark(0.975, 1, 0.2, 0.8) > 0.92 && dark(0.3, 0.7, 0, 0.08) > 0.9 && mid / midN > 30) cardN++;
  }
  // Pure colour first (graphics and coloured words are; a lit wall or skin isn't), else softer.
  const pure = [...hue.entries()].filter(([, e]) => (e.pure || 0) / frames.length >= 4).sort((a, b) => b[1].pure - a[1].pure);
  const ranked = pure.length ? pure : [...hue.entries()].sort((a, b) => b[1].w - a[1].w);
  const best = ranked[0];
  const share = best && edgePx ? best[1].n / edgePx : 0;
  // (A soft colour needs more of the edges than a pure one: warm light on a wall is soft.)
  const accent = best && share >= (pure.length ? 0.02 : 0.024) && best[1].n / frames.length >= 6 ? best[0] : null;
  const accentHex = accent ? hex([best[1].r / best[1].n, best[1].g / best[1].n, best[1].b / best[1].n]) : '';
  const pages = r2(pageN / frames.length);
  const card = r2(cardN / frames.length);
  const tint = blue / px > 0.07 ? 'blue' : null;
  const pageColors = [...pageCols.entries()].sort((a, b) => b[1] - a[1]).map(([k]) => k).slice(0, 3);
  const evidence = [
    accent ? `${accent} letters and shapes (${Math.round(share * 100)}% of the sharp edges)` : 'no colour on its letters',
    pages >= 0.05 ? `full-screen pages in ${Math.round(pages * 100)}% of the frames (${pageColors.join(', ')})` : 'no full-screen pages',
    card >= 0.3 ? `the picture in a card with black margins in ${Math.round(card * 100)}% of the frames` : '',
    tint ? 'a blue tint' : '',
  ].filter(Boolean).join('; ');
  return { accent, accentHex, accentShare: r2(share), pages, pageColors, card, tint, evidence };
}

export function readReference({ frames, cutPairs = [], shotPairs = [], cutThumbs = [], kinds = [], audio = null, analysis = {}, appLineH = null, transcript = '' }) {
  const text = readText(frames, { appLineH });
  const read = text.read;
  const popups = popupsOf(read);
  const cards = chapterCardsOf(read);
  const bar = progressBarOf(frames);
  const dur = analysis.durationSec || (frames.length ? frames[frames.length - 1].sec : 0) || 1;
  const camera = cameraOf(cutPairs, shotPairs, dur);
  const trans = transitionsOf(cutThumbs, kinds);
  const picture = pictureOf(frames);
  const cutaways = cutawaysOf(frames, analysis.shots || []);
  const design = designOf(frames);
  // No sound to read (a recording made without its sound): its music is unknown, not “none”,
  // so a copy keeps your own music choice instead of turning music off.
  const sound = audio ? soundOf(audio.samples, audio.rate, analysis.cuts || []) : { music: 'unknown', hasMusic: null, soundEffects: false, evidence: 'no sound read' };
  const emotion = emotionOf({ cutsPerMin: analysis.cutsPerMin || 0, sound });
  const tpl = transcript ? templateFromWords(transcript) : null;
  const events = text.bigWords + popups + cards;
  const per10 = (events / dur) * 10;
  const amount = events === 0 ? 'none' : per10 >= 2 ? 'heavy' : 'light';
  const cannot = [];
  if (trans.seen.whip) cannot.push('whip transitions between shots');
  if (trans.seen.dissolve) cannot.push('dissolves between shots');
  if (cutaways.share >= 0.2) cannot.push('its cutaway clips themselves (add your own B-roll to the Footage library: the app puts it on the words it matches)');
  if (popups) cannot.push('its exact stickers (the app puts its own icons on your key words)');
  if (design.pages >= 0.12) cannot.push('the photos, 3D objects, cut-out people and mockups on its pages (the app draws its own pages in the same colours, with your words)');
  const c = text.captions;
  const feel = { calm: 'calm', warm: 'warm', intense: 'intense', hype: 'high-energy' }[emotion];
  const summary = [
    `${/^[aeiou]/.test(feel) ? 'An' : 'A'} ${feel} video`,
    c.onScreen ? `with ${c.words <= 2.4 ? 'a word or two' : `about ${Math.round(c.words)} words`} of ${c.style} captions ${c.position === 'lower' ? 'low' : c.position === 'bottom' ? 'at the bottom' : c.position === 'middle' ? 'in the middle' : 'high'} on screen${c.highlight ? ', key words in its colour' : ''}` : 'with no captions',
    text.headline.onScreen ? 'a headline over the opening' : '',
    amount !== 'none' ? `${amount === 'heavy' ? 'lots of' : 'some'} graphics` : '',
    camera.zoomIns !== 'none' ? `${camera.zoomIns === 'often' ? 'frequent' : 'some'} zoom-ins` : '',
    trans.kind ? `${trans.kind === 'flash' ? 'flash' : 'dip-to-black'} transitions` : '',
    cutaways.share >= 0.2 ? 'cutaways away from the speaker' : '',
    design.accent ? `${design.accent} words and shapes` : '',
    design.pages >= 0.12 ? 'full-screen pages' : '',
    design.card >= 0.25 ? 'the video in a rounded card' : '',
    sound.hasMusic ? `${sound.music} music${sound.bpm ? ` (${sound.bpm} bpm)` : ''}` : sound.hasMusic === null ? '' : 'no music',
    sound.soundEffects ? 'sound effects on the cuts' : '',
  ].filter(Boolean).join(', ').replace(/, ([^,]*)$/, ' and $1');
  return {
    by: 'app',
    summary: `${summary}.`,
    captions: { onScreen: !!c.onScreen, style: c.style || 'bold', font: c.font || '', size: c.size || 1, position: c.position || 'lower', y: c.y ?? 0, ink: c.ink || '#FFFFFF', highlight: c.highlight || '', outline: c.outline || 'default', keyWords: !!c.keyWords, box: c.box || null, words: c.words || null, evidence: c.evidence || '', proof: c.proof || [] },
    headline: text.headline,
    graphics: { amount, bigWords: text.bigWords > 0, icons: popups >= 2, emojis: false, chapterCards: cards > 0, progressBar: bar, animations: [], evidence: `${text.bigWords} big-word moments, ${popups} pop-ups, ${cards} chapter cards${bar ? ', a progress bar' : ''}`, counts: { bigWords: text.bigWords, popups, cards } },
    camera,
    picture,
    sound: { music: sound.music, soundEffects: !!sound.soundEffects, bpm: sound.bpm ?? null, evidence: sound.evidence },
    transitions: trans,
    cutaways,
    design,
    emotion,
    template: tpl?.id || null,
    cannotCopy: cannot,
  };
}
