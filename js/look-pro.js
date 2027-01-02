// Five designer caption styles and their full-screen pages, from edits made by motion
// designers. Each style is a type system (fonts, sizes, colours, how words come in), a frame
// for the picture (a vignette, a rounded card on black, a blue halo) and its own pages
// between the talking (a numbered list, a question, a statement, a chart, a page with a window
// onto the video). Drawn on the same canvas as every other caption (look.js drawOverlays), so
// the preview, the in-browser render and the FFmpeg worker show the same.
//
//   kinetic    Studio kinetic: small words around one big lowercase word, grey turning white,
//              in a geometric face; dark pages with fine lines, light pages with huge type.
//   glow       Podcast glow: a small line over one big glowing word in your colour (warm
//              orange); cream paper pages with charts and framed pictures.
//   serif      Red serif: small bold words over one big italic serif word in red; a red
//              question page and white pages with a grid.
//   editorial  Bold editorial: heavy italic words stacked with small serif words, the key
//              word in green, the video in a rounded card on black; split numbered blocks.
//   cosmic     Cosmic subtitle: clean subtitles, the key word in a glowing italic serif, a
//              blue halo, orbit rings; a glass checklist card and a night-sky page.

import { stackGroups, stackAt, captionKeys, wordAt, ease, revealOf, textWidth, roundRect, mixHex, STACK_SMALL, spokenCase } from './look.js';

// A rounded rectangle added to the current path (for cut-out windows: no new path).
function roundPath(ctx, x, y, w, h, r) {
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}
const clamp01 = (x) => Math.max(0, Math.min(1, x));
const HEX = /^#[0-9a-f]{6}$/i;

const KEY_ENDS = { keyEnds: true };
export const PRO_IDS = ['kinetic', 'glow', 'serif', 'editorial', 'cosmic'];
export const isPro = (id) => PRO_IDS.includes(id);

// Faces (bundled in assets/fonts, SIL Open Font License; loaded by look.js loadLookFonts).
const SANS = '"Inter", "Helvetica Neue", system-ui, -apple-system, "Segoe UI", Roboto, sans-serif';
const GEO = '"Poppins", "Inter", system-ui, sans-serif';
const DIDONE = '"Playfair Display", "Bodoni 72", Didot, Georgia, serif';
const SERIF = '"Instrument Serif", "Playfair Display", Georgia, serif';

// Each style's own colours (its accent is the reference's; your colour replaces it).
export const PRO_LOOKS = {
  kinetic: { accent: '#FFFFFF', frame: 'vignette' },
  glow: { accent: '#F4A07A', frame: 'none' },
  serif: { accent: '#D0142C', frame: 'vignette' },
  editorial: { accent: '#22C55E', frame: 'card' },
  cosmic: { accent: '#8FB6FF', frame: 'halo' },
};

/** The frame a look puts on the picture: its own, or the style's. */
export function frameOf(L) {
  if (L.frame === 'none' || L.frame === 'vignette' || L.frame === 'card' || L.frame === 'halo') return L.frame;
  return PRO_LOOKS[L.captionStyle]?.frame || 'none';
}

const accentOf = (L, style) => (HEX.test(L.accent || '') && L.accent.toUpperCase() !== '#FFD21F' ? L.accent : PRO_LOOKS[style].accent);
const isSmall = (w) => STACK_SMALL.test(String(w).replace(/[^\p{L}\p{N}']/gu, ''));
const titleCase = (s) => String(s).replace(/(^|[\s/-])(\p{L})/gu, (m, a, b) => a + b.toUpperCase());

// ---- State: what a caption shows at t (drawn from it, and keyed from it) ------------------

/**
 * The editorial page up at t: its words with their fade-in (r), big (a strong word) or small
 * (a joining word), and key. A page holds up to three big words; words stay as more are said.
 */
export function editorialAt(it, t) {
  const ws = it.words?.length ? it.words : String(it.text || '').split(/\s+/).filter(Boolean).map((w) => ({ w, a: 0 }));
  if (!ws.length) return null;
  const timed = ws.some((w) => w.a > 0);
  const keys = captionKeys({ ...it, words: ws });
  const pages = [];
  let cur = [];
  let bigs = 0;
  ws.forEach((w, i) => {
    const big = !isSmall(w.w);
    if (big && bigs === 3) {
      // The small words just said lead into this big word: they start the next page with it.
      let k = cur.length;
      while (k > 0 && !cur[k - 1].big) k--;
      pages.push(cur.slice(0, k));
      cur = cur.slice(k);
      bigs = 0;
    }
    cur.push({ i, big });
    if (big) bigs++;
  });
  if (cur.length) pages.push(cur);
  const dur = it.dur ?? 20;
  let n = 0;
  if (timed) {
    const k = wordAt(ws, t);
    pages.forEach((p, j) => { if (p.some((x) => x.i <= k) && p[0].i <= Math.max(0, k)) n = j; });
  } else n = Math.min(pages.length - 1, Math.floor((t / Math.max(0.01, dur)) * pages.length));
  const start = timed ? 0 : (n * dur) / pages.length;
  const words = pages[n].map(({ i, big }) => ({ w: String(ws[i].w), big, key: keys.has(i), r: timed ? revealOf(ws[i], t) : clamp01((t - start - (i - pages[n][0].i) * 0.12) / 0.15) }));
  return { n, words };
}

/** One line of a subtitle at t (cosmic): up to four words, each grey until said. */
export function lineAt(it, t) {
  const ws = it.words?.length ? it.words : String(it.text || '').split(/\s+/).filter(Boolean).map((w) => ({ w, a: 0 }));
  if (!ws.length) return null;
  const keys = captionKeys({ ...it, words: ws });
  const lines = [];
  let cur = [];
  ws.forEach((w, i) => {
    cur.push(i);
    if (cur.length === 4 || /[,.;:!?…]$/.test(w.w)) {
      lines.push(cur);
      cur = [];
    }
  });
  if (cur.length) {
    if (cur.length === 1 && lines.length && lines[lines.length - 1].length < 5) lines[lines.length - 1].push(...cur);
    else lines.push(cur);
  }
  const timed = ws.some((w) => w.a > 0);
  const dur = it.dur ?? 20;
  let n = 0;
  if (timed) lines.forEach((l, j) => { if (t >= ws[l[0]].a - 0.02) n = j; });
  else n = Math.min(lines.length - 1, Math.floor((t / Math.max(0.01, dur)) * lines.length));
  const start = timed ? 0 : (n * dur) / lines.length;
  return { n, words: lines[n].map((i) => ({ w: String(ws[i].w), r: timed ? revealOf(ws[i], t) : clamp01((t - start) / 0.12), key: keys.has(i) })) };
}

/** A key string for what a designer caption looks like at t (look.js frameKey). */
export function proKey(it, t, L) {
  const q = (x, s) => Math.round(x / s);
  const st = L.captionStyle;
  if (st === 'editorial') {
    const e = editorialAt(it, t);
    return e ? `E${e.n}:${e.words.map((w) => q(w.r, 0.05)).join(',')}` : 'E-';
  }
  if (st === 'cosmic') {
    if (it.emph && it.words?.length && captionKeys(it).size) return `C!${q(clamp01(t / 0.6), 0.02)}:${q(Math.min(t, 6), 0.05)}`;
    const l = lineAt(it, t);
    return l ? `C${l.n}:${l.words.map((w) => q(w.r, 0.05)).join(',')}` : 'C-';
  }
  const s = stackAt(it, t, KEY_ENDS);
  return s ? `${st[0]}${s.n}:${s.words.map((w) => q(w.r, 0.05)).join(',')}:${q(s.glow, 0.05)}:${s.key ? 1 : 0}` : `${st[0]}-`;
}

// ---- Captions ----------------------------------------------------------------------------

function spaced(ctx, px) {
  if ('letterSpacing' in ctx) ctx.letterSpacing = `${Math.round(px)}px`;
}

// Words in a row, each its own font and colour, faded in by r: [{ w, font, fill, r, glow }].
function run(ctx, parts, x, y, align = 'center', gap = null) {
  const widths = parts.map((p) => {
    ctx.font = p.font;
    spaced(ctx, p.track || 0);
    return ctx.measureText(p.w).width;
  });
  ctx.font = parts[0]?.font || ctx.font;
  const sp = gap ?? ctx.measureText(' ').width;
  const total = widths.reduce((a, b) => a + b, 0) + sp * Math.max(0, parts.length - 1);
  let at = align === 'center' ? x - total / 2 : align === 'right' ? x - total : x;
  ctx.textAlign = 'left';
  parts.forEach((p, k) => {
    if (p.r > 0) {
      ctx.save();
      ctx.globalAlpha *= p.r;
      ctx.font = p.font;
      spaced(ctx, p.track || 0);
      if (p.glow) {
        ctx.shadowColor = p.glow;
        ctx.shadowBlur = p.blur || 20;
      } else if (p.shadow !== false) {
        ctx.shadowColor = 'rgba(0,0,0,0.55)';
        ctx.shadowBlur = p.blur || 10;
      }
      ctx.fillStyle = p.fill;
      ctx.fillText(p.w, at, y + (p.rise || 0) * (1 - ease.outCubic(p.r)));
      ctx.restore();
    }
    at += widths[k] + sp;
  });
  return { width: total, left: align === 'center' ? x - total / 2 : align === 'right' ? x - total : x };
}

// Words in rows no wider than maxW (the words not said yet count too, so nothing moves as
// they come in): [[part, ...], ...].
function wrapParts(ctx, parts, maxW) {
  const lines = [[]];
  let w = 0;
  for (const p of parts) {
    ctx.font = p.font;
    spaced(ctx, p.track || 0);
    const pw = ctx.measureText(p.w).width;
    const sp = ctx.measureText(' ').width;
    const cur = lines[lines.length - 1];
    if (cur.length && w + sp + pw > maxW) {
      lines.push([p]);
      w = pw;
    } else {
      w += (cur.length ? sp : 0) + pw;
      cur.push(p);
    }
  }
  return lines;
}

/**
 * A list page's rows, each wrapped to maxW, at the largest size (of `size`, down to 60%) whose
 * rows all fit between y0 and y1. rowsOf(size) gives each row's parts; returns
 * [{ lines, y, size }] to draw.
 */
function fitRows(ctx, rowsOf, size, maxW, y0, y1, gap = 0.95) {
  let out = null;
  for (const k of [1, 0.88, 0.76, 0.66, 0.6]) {
    const sz = Math.round(size * k);
    let y = y0;
    out = rowsOf(sz).map((parts) => {
      const lines = wrapParts(ctx, parts, maxW);
      const at = y;
      y += sz * (lines.length * 1.18 + gap);
      return { lines, y: at, size: sz };
    });
    if (y - sz * gap <= y1) break;
  }
  return out;
}

function fitSize(ctx, font, text, size, maxW, min) {
  ctx.font = font(size);
  const w = ctx.measureText(text).width;
  return w > maxW ? Math.max(min, Math.floor((size * maxW) / w)) : size;
}

/** Studio kinetic: small words around one big lowercase word, each grey, then white. */
function drawKinetic(ctx, W, H, it, t, m, L, base) {
  const st = stackAt(it, t, KEY_ENDS);
  if (!st) return;
  const accent = accentOf(L, 'kinetic');
  const word = spokenCase(st.big.w);
  const maxW = textWidth(W, H, 0.84);
  const big = fitSize(ctx, (s) => `600 ${s}px ${GEO}`, word, Math.round(base * 0.15), maxW, Math.round(base * 0.07));
  const small = Math.round(Math.max(base * 0.036, big * 0.28));
  // The words after the big one are mid-size, under it (the reference's "horizon fitness").
  const mid = Math.round(Math.max(base * 0.05, big * 0.42));
  const cy = H * (it.over ? 0.24 : 0.6) + m.dy * H;
  const grey = (r, k) => mixHex('#6E6E6E', k && accent.length === 7 ? accent : '#FFFFFF', ease.outCubic(r));
  ctx.save();
  ctx.textBaseline = 'alphabetic';
  ctx.font = `600 ${big}px ${GEO}`;
  spaced(ctx, -big * 0.04);
  const bw = ctx.measureText(word).width;
  const left = W / 2 - bw / 2;
  if (st.big.r > 0) {
    ctx.save();
    ctx.globalAlpha *= st.big.r;
    ctx.shadowColor = 'rgba(0,0,0,0.6)';
    ctx.shadowBlur = big * 0.2;
    ctx.fillStyle = grey(st.glow, st.key && L.keyWords);
    ctx.textAlign = 'left';
    ctx.fillText(word, left, cy + big * 0.32);
    ctx.restore();
  }
  // Before: small, its left edge on the big word's; after: small, at its right edge.
  const fontS = `500 ${small}px ${GEO}`;
  const parts = (ws) => ws.map((w) => ({ w: spokenCase(w.w), font: fontS, fill: grey(clamp01(w.r * 1.4 - 0.4), false), r: w.r, rise: small * 0.4, track: -small * 0.02 }));
  if (st.before.length) run(ctx, parts(st.before), left + big * 0.04, cy - big * 0.5, 'left');
  const fontM = `500 ${mid}px ${GEO}`;
  if (st.after.length) run(ctx, st.after.map((w) => ({ w: spokenCase(w.w), font: fontM, fill: grey(clamp01(w.r * 1.4 - 0.4), false), r: w.r, rise: mid * 0.3, track: -mid * 0.03 })), Math.min(W * 0.94, left + bw - big * 0.02), cy + big * 0.32 + mid * 1.05, 'right');
  ctx.restore();
}

/** Podcast glow: a small line, and the key word big in your colour with a soft glow. */
function drawGlow(ctx, W, H, it, t, m, L, base) {
  const st = stackAt(it, t, KEY_ENDS);
  if (!st) return;
  const accent = accentOf(L, 'glow');
  const cy = H * (it.over ? 0.26 : 0.57) + m.dy * H;
  const small = Math.round(base * 0.043);
  const fontS = `500 ${small}px ${SANS}`;
  const sm = (w) => ({ w: w.w, font: fontS, fill: '#FFFFFF', r: w.r, rise: small * 0.3, blur: small * 0.5 });
  ctx.save();
  ctx.textBaseline = 'alphabetic';
  // Every group has its big word in the reference, key word or not (only a group of small
  // words, "and it", stays a line).
  if (!L.keyWords || (!st.key && isSmall(st.big.w))) {
    run(ctx, st.words.map(sm), W / 2, cy, 'center');
    ctx.restore();
    return;
  }
  const word = titleCase(st.big.w.replace(/[,.;:!?…]+$/, ''));
  const big = fitSize(ctx, (s) => `800 ${s}px ${SANS}`, word, Math.round(base * 0.1), textWidth(W, H, 0.86), Math.round(base * 0.06));
  if (st.before.length) run(ctx, st.before.map(sm), W / 2, cy - big * 0.92, 'center');
  if (st.big.r > 0) {
    const s = 0.9 + 0.1 * ease.outBack(st.big.r);
    ctx.save();
    ctx.translate(W / 2, cy);
    ctx.scale(s, s);
    run(ctx, [{ w: word, font: `800 ${big}px ${SANS}`, fill: mixHex('#FFFFFF', accent, 0.25 + 0.75 * ease.outCubic(st.glow)), r: st.big.r, glow: `${accent}CC`, blur: big * 0.55, track: -big * 0.01 }], 0, 0, 'center');
    ctx.restore();
  }
  if (st.after.length) run(ctx, st.after.map(sm), W / 2, cy + small * 1.35, 'center');
  ctx.restore();
}

/** Red serif: small bold words in a line, the key word big in an italic serif, in red. */
function drawSerif(ctx, W, H, it, t, m, L, base) {
  const st = stackAt(it, t, KEY_ENDS);
  if (!st) return;
  const accent = accentOf(L, 'serif');
  const cy = H * (it.over ? 0.25 : 0.6) + m.dy * H;
  const small = Math.round(base * 0.042);
  const fontS = `700 ${small}px ${GEO}`;
  const sm = (w) => ({ w: spokenCase(w.w), font: fontS, fill: mixHex('#8F8F8F', '#FFFFFF', ease.outCubic(clamp01((w.r - 0.3) / 0.7))), r: w.r, rise: small * 0.25, blur: small * 0.4 });
  ctx.save();
  ctx.textBaseline = 'alphabetic';
  if (!L.keyWords || (!st.key && isSmall(st.big.w))) {
    run(ctx, st.words.map(sm), W / 2, cy, 'center');
    ctx.restore();
    return;
  }
  const word = spokenCase(st.big.w.replace(/[,.;:!?…]+$/, ''));
  const big = fitSize(ctx, (s) => `italic 700 ${s}px ${DIDONE}`, word, Math.round(base * 0.15), textWidth(W, H, 0.84), Math.round(base * 0.07));
  // The serif word first: the small words sit over it.
  if (st.big.r > 0) {
    ctx.save();
    ctx.translate(W / 2, cy + big * 0.22);
    const s = 1.08 - 0.08 * ease.outCubic(st.big.r);
    ctx.scale(s, s);
    run(ctx, [{ w: word, font: `italic 700 ${big}px ${DIDONE}`, fill: accent, r: st.big.r, blur: big * 0.15, track: -big * 0.02 }], 0, 0, 'center');
    ctx.restore();
  }
  if (st.before.length) run(ctx, st.before.map(sm), W / 2, cy - big * 0.42, 'center');
  if (st.after.length) run(ctx, st.after.map(sm), W / 2 - big * 0.6, cy + big * 0.4, 'center');
  ctx.restore();
}

/**
 * Bold editorial: each strong word on its own line, heavy and italic; joining words small
 * in a serif, tucked against the next big word. Alternate pages sit top right and low left.
 */
function drawEditorial(ctx, W, H, it, t, m, L, base) {
  const e = editorialAt(it, t);
  if (!e) return;
  const accent = accentOf(L, 'editorial');
  const big0 = Math.round(base * 0.135);
  const small = Math.round(base * 0.056);
  const right = e.n % 2 === 0;
  const x = right ? W * 0.86 : W * 0.12;
  const maxW = W * 0.74;
  // Lines: a big word, with the small words said before it tucked above its edge.
  const lines = [];
  let pend = [];
  for (const w of e.words) {
    if (!w.big) {
      pend.push(w);
      continue;
    }
    lines.push({ big: w, small: pend });
    pend = [];
  }
  if (pend.length) lines.push({ big: null, small: pend });
  const fontB = (s) => `italic 900 ${s}px ${SANS}`;
  const sizes = lines.map((l) => (l.big ? fitSize(ctx, fontB, l.big.w, big0, maxW, Math.round(base * 0.06)) : 0));
  const height = lines.reduce((a, l, k) => a + (l.big ? sizes[k] * 0.86 : small * 1.2), 0);
  let y = right ? H * 0.13 + m.dy * H : H * 0.84 - height + m.dy * H;
  if (it.over) y = H * 0.12;
  ctx.save();
  ctx.textBaseline = 'alphabetic';
  const align = right ? 'right' : 'left';
  lines.forEach((l, k) => {
    const fontS = `400 ${small}px ${SERIF}`;
    const sm = l.small.map((w) => ({ w: w.w.toLowerCase(), font: fontS, fill: '#FFFFFF', r: w.r, rise: small * 0.3, blur: small * 0.4 }));
    if (l.big) {
      // The joining words tucked in against the big word, small and raised ("for OTHERS").
      const s = sizes[k];
      y += s * 0.86;
      const bigPart = { w: l.big.w.replace(/[,;:…]+$/, ''), font: fontB(s), fill: l.big.key && L.keyWords ? accent : '#FFFFFF', r: l.big.r, rise: s * 0.2, blur: s * 0.18, track: -s * 0.06 };
      ctx.font = fontB(s);
      spaced(ctx, -s * 0.06);
      const bw = ctx.measureText(bigPart.w).width;
      spaced(ctx, 0);
      const gap = small * 0.35;
      if (right) {
        run(ctx, [bigPart], x, y, 'right');
        if (sm.length) run(ctx, sm, x - bw - gap, y - s * 0.32, 'right');
      } else {
        let sw = 0;
        if (sm.length) sw = run(ctx, sm, x, y - s * 0.32, 'left').width + gap;
        run(ctx, [bigPart], x + sw, y, 'left');
      }
    } else {
      y += small * 1.2;
      run(ctx, sm, x, y, align);
    }
  });
  ctx.restore();
}

/** Cosmic subtitle: a clean line, words grey until said, the key word a glowing italic serif. */
function drawCosmic(ctx, W, H, it, t, m, L, base) {
  const accent = accentOf(L, 'cosmic');
  ctx.save();
  ctx.textBaseline = 'alphabetic';
  // A line you show big: its key word huge at the top in the glowing serif, an orbit round you.
  if (it.emph && it.words?.length && captionKeys(it).size) {
    const k = [...captionKeys(it)][0];
    const word = spokenCase(String(it.words[k].w).replace(/[,.;:!?…]+$/, ''));
    const p = clamp01(t / 0.6);
    const big = fitSize(ctx, (s) => `italic 400 ${s}px ${SERIF}`, word, Math.round(base * 0.2), W * 0.92, Math.round(base * 0.09));
    orbit(ctx, W, H, base, t, accent, 1);
    run(ctx, [{ w: word, font: `italic 400 ${big}px ${SERIF}`, fill: mixHex(accent, '#FFFFFF', 0.45), r: ease.outCubic(p), glow: `${accent}EE`, blur: big * 0.35, rise: -big * 0.15 }], W / 2, H * 0.115 + big * 0.4, 'center');
    ctx.restore();
    return;
  }
  const l = lineAt(it, t);
  if (!l) {
    ctx.restore();
    return;
  }
  const size = Math.round(base * 0.052);
  const fontS = `500 ${size}px ${SANS}`;
  const fontK = `italic 400 ${Math.round(size * 1.3)}px ${SERIF}`;
  const parts = l.words.map((w) => (w.key && L.keyWords
    ? { w: w.w, font: fontK, fill: accent, r: Math.max(0.35, w.r), glow: w.r > 0.5 ? `${accent}CC` : null, blur: size * 0.6 }
    : { w: w.w, font: fontS, fill: mixHex('#7D8090', '#FFFFFF', ease.outCubic(w.r)), r: 1, blur: size * 0.4 }));
  run(ctx, parts, W / 2, H * (it.over ? 0.24 : 0.715) + m.dy * H, 'center');
  ctx.restore();
}

// Thin rings round the face, a bright dot travelling on one (cosmic).
function orbit(ctx, W, H, base, t, accent, a) {
  const cx = W / 2;
  const cy = H * 0.33;
  const r = W * 0.4;
  const p = ease.outCubic(clamp01(t / 0.9));
  ctx.save();
  ctx.globalAlpha *= a;
  ctx.strokeStyle = `${accent}AA`;
  ctx.lineWidth = Math.max(1, base * 0.003);
  ctx.shadowColor = accent;
  ctx.shadowBlur = base * 0.02;
  ctx.beginPath();
  ctx.arc(cx, cy, r, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * p);
  ctx.stroke();
  ctx.globalAlpha *= 0.5;
  ctx.beginPath();
  ctx.arc(cx, cy, r * 1.22, Math.PI * 0.2, Math.PI * 0.2 + Math.PI * 1.4 * p);
  ctx.stroke();
  const ang = -Math.PI / 2 + t * 0.9;
  ctx.globalAlpha = a;
  ctx.fillStyle = '#FFFFFF';
  ctx.shadowBlur = base * 0.04;
  ctx.beginPath();
  ctx.arc(cx + r * Math.cos(ang), cy + r * Math.sin(ang), base * 0.012, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();
}

/** Draws a designer caption (look.js drawCaption). */
export function drawPro(ctx, W, H, it, t, m, L, base) {
  const st = L.captionStyle;
  if (st === 'kinetic') drawKinetic(ctx, W, H, it, t, m, L, base);
  else if (st === 'glow') drawGlow(ctx, W, H, it, t, m, L, base);
  else if (st === 'serif') drawSerif(ctx, W, H, it, t, m, L, base);
  else if (st === 'editorial') drawEditorial(ctx, W, H, it, t, m, L, base);
  else if (st === 'cosmic') drawCosmic(ctx, W, H, it, t, m, L, base);
}

// ---- Frames on the picture ---------------------------------------------------------------

/** The style's frame on the picture, under the words (look.js drawOverlays). */
export function drawFrame(ctx, W, H, L) {
  const f = frameOf(L);
  if (f === 'none') return;
  ctx.save();
  ctx.globalAlpha = 1;
  if (f === 'vignette') {
    const g = ctx.createRadialGradient(W / 2, H * 0.42, Math.min(W, H) * 0.35, W / 2, H * 0.5, Math.max(W, H) * 0.72);
    g.addColorStop(0, 'rgba(0,0,0,0)');
    g.addColorStop(1, 'rgba(0,0,0,0.55)');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, W, H);
  } else if (f === 'card') {
    // The video in a rounded card on black.
    const [x0, y0, x1, y1] = CARD;
    ctx.beginPath();
    ctx.rect(0, 0, W, H);
    roundPath(ctx, W * x0, H * y0, W * (x1 - x0), H * (y1 - y0), Math.min(W, H) * 0.07);
    ctx.fillStyle = '#000';
    ctx.fill('evenodd');
  } else if (f === 'halo') {
    const g = ctx.createRadialGradient(W / 2, -H * 0.05, 0, W / 2, -H * 0.05, H * 0.75);
    g.addColorStop(0, 'rgba(70,90,255,0.42)');
    g.addColorStop(0.55, 'rgba(40,50,190,0.16)');
    g.addColorStop(1, 'rgba(10,10,60,0)');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, W, H);
    const v = ctx.createLinearGradient(0, H * 0.6, 0, H);
    v.addColorStop(0, 'rgba(5,6,25,0)');
    v.addColorStop(1, 'rgba(5,6,25,0.55)');
    ctx.fillStyle = v;
    ctx.fillRect(0, H * 0.6, W, H * 0.4);
  }
  ctx.restore();
}
export const CARD = [0.045, 0.135, 0.955, 0.865];

// ---- Pages between the talking -----------------------------------------------------------

export const SCENE_KINDS = ['list', 'question', 'statement', 'chart', 'window'];

/** How far in a page is (0..1): a quick wipe in, a dissolve out. */
export function sceneAlpha(it) {
  const t = it.t ?? 10;
  const dur = it.dur ?? 3;
  return Math.min(clamp01(t / 0.18), clamp01((dur - t) / 0.2));
}

// A page's words at t, each with its fade-in.
function sceneWords(it, t) {
  const ws = it.words?.length ? it.words : String(it.text || '').split(/\s+/).filter(Boolean).map((w, i) => ({ w, a: 0.1 + i * 0.12 }));
  const keys = captionKeys({ ...it, words: ws, kw: it.kw });
  return ws.map((w, i) => ({ w: String(w.w), r: clamp01((t - (Number(w.a) || 0) + 0.05) / 0.14), key: keys.has(i), small: isSmall(w.w) }));
}

/** A key for a page at t (look.js frameKey). */
export function sceneKey(it, L) {
  const q = (x, s) => Math.round(x / s);
  const t = it.t ?? 10;
  const a = sceneAlpha(it);
  if (a <= 0.004) return '';
  return ['scene', it.scene, it.text, (it.items || []).join('/'), (it.bars || []).join(','), q(a, 1 / 128), q(Math.min(t, 1.2), 0.04), sceneWords(it, t).map((w) => q(w.r, 0.05)).join(','), L.captionStyle, L.accent].join('|');
}

// Strong words in the style's big face, joining words small: as one column of lines.
function columns(words, perLine = 2) {
  const lines = [];
  let cur = [];
  let strong = 0;
  for (const w of words) {
    cur.push(w);
    if (!w.small) strong++;
    if (strong >= perLine) {
      lines.push(cur);
      cur = [];
      strong = 0;
    }
  }
  if (cur.length) lines.push(cur);
  return lines;
}

function paper(ctx, W, H, top, bottom) {
  const g = ctx.createLinearGradient(0, 0, 0, H);
  g.addColorStop(0, top);
  g.addColorStop(1, bottom);
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, W, H);
}

// A page with a window onto the video (the picture shows through the hole).
function pageWithWindow(ctx, W, H, fill, win, r = 0) {
  ctx.beginPath();
  ctx.rect(0, 0, W, H);
  const [x0, y0, x1, y1] = win;
  if (r) roundPath(ctx, W * x0, H * y0, W * (x1 - x0), H * (y1 - y0), r);
  else ctx.rect(W * x0, H * y0, W * (x1 - x0), H * (y1 - y0));
  ctx.fillStyle = fill;
  ctx.fill('evenodd');
}

function grid(ctx, W, H, step, color) {
  ctx.save();
  ctx.strokeStyle = color;
  ctx.lineWidth = 1;
  ctx.beginPath();
  for (let x = step / 2; x < W; x += step) { ctx.moveTo(x, 0); ctx.lineTo(x, H); }
  for (let y = step / 2; y < H; y += step) { ctx.moveTo(0, y); ctx.lineTo(W, y); }
  ctx.stroke();
  ctx.restore();
}

/** Draws a page (role 'scene') in the look's style. */
export function drawScene(ctx, W, H, it, L) {
  const a = sceneAlpha(it);
  if (a <= 0.004) return;
  const style = isPro(L.captionStyle) ? L.captionStyle : 'editorial';
  const t = it.t ?? 10;
  const base = Math.min(W, H);
  const accent = accentOf(L, style);
  const words = sceneWords(it, t);
  const kind = SCENE_KINDS.includes(it.scene) ? it.scene : 'statement';
  ctx.save();
  ctx.globalAlpha = a;
  ctx.textBaseline = 'alphabetic';
  const draw = SCENES[style]?.[kind] || SCENES[style].statement;
  draw(ctx, W, H, { it, t, base, accent, words, L });
  ctx.restore();
}

// Typesets a column of mixed words centred at (cx, y0): strong words big, joining words small.
function typeset(ctx, W, H, lines, cx, y0, f) {
  let y = y0;
  for (const line of lines) {
    const bigLine = line.some((w) => !w.small);
    // A line wider than the page shrinks to fit it.
    let k = 1;
    const maxW = f.maxW || W * 0.86;
    const widthAt = (q) => line.reduce((sum, w) => {
      const sz = (w.small ? f.small : f.big) * q;
      ctx.font = w.small ? f.smallFont(sz) : f.bigFont(sz);
      return sum + ctx.measureText(`${f.case ? f.case(w.w) : w.w} `).width;
    }, 0);
    const wide = widthAt(1);
    if (wide > maxW) k = maxW / wide;
    const size = (bigLine ? f.big : f.small) * k;
    y += size * (bigLine ? 0.95 : 1.15);
    const parts = line.map((w) => {
      const s = (w.small ? f.small : f.big) * k;
      return { w: f.case ? f.case(w.w) : w.w, font: w.small ? f.smallFont(s) : f.bigFont(s), fill: w.key ? f.keyFill : w.small ? f.smallFill : f.bigFill, r: w.r, rise: s * 0.25, shadow: f.shadow ?? false, glow: w.key && f.keyGlow ? f.keyGlow : null, blur: s * 0.4, track: w.small ? 0 : -s * (f.track || 0) };
    });
    run(ctx, parts, cx, y, f.align || 'center');
  }
  return y;
}

const SCENES = {
  kinetic: {
    // A dark page with fine lines and a crosshair, the words in the kinetic face.
    statement(ctx, W, H, { t, base, words }) {
      ctx.fillStyle = '#0A0A0B';
      ctx.fillRect(0, 0, W, H);
      ctx.strokeStyle = 'rgba(255,255,255,0.22)';
      ctx.lineWidth = Math.max(1, base * 0.0025);
      const p = ease.outCubic(clamp01(t / 0.5));
      ctx.beginPath();
      ctx.moveTo(W * 0.1, H * 0.06); ctx.lineTo(W * 0.1, H * 0.06 + H * 0.88 * p);
      ctx.moveTo(W * 0.9, H * 0.94); ctx.lineTo(W * 0.9, H * 0.94 - H * 0.88 * p);
      ctx.moveTo(W * 0.1, H * 0.3); ctx.lineTo(W * 0.1 + W * 0.8 * p, H * 0.3);
      ctx.moveTo(W * 0.9, H * 0.72); ctx.lineTo(W * 0.9 - W * 0.8 * p, H * 0.72);
      ctx.stroke();
      const sq = W * 0.22;
      ctx.strokeRect(W * 0.62, H * 0.08, sq, sq);
      ctx.beginPath();
      ctx.moveTo(W * 0.62 + sq / 2, H * 0.08); ctx.lineTo(W * 0.62 + sq / 2, H * 0.08 + sq);
      ctx.moveTo(W * 0.62, H * 0.08 + sq / 2); ctx.lineTo(W * 0.62 + sq, H * 0.08 + sq / 2);
      ctx.stroke();
      ctx.fillStyle = 'rgba(255,255,255,0.5)';
      ctx.font = `500 ${Math.round(base * 0.018)}px ${GEO}`;
      ctx.textAlign = 'left';
      ctx.fillText('FRAME 01  ·  4K  ·  25 FPS', W * 0.12, H * 0.045);
      ctx.textAlign = 'right';
      ctx.fillText('REC  ●', W * 0.88, H * 0.965);
      const lines = columns(words, 1);
      const big = Math.round(base * 0.09);
      typeset(ctx, W, H, lines, W / 2, H * 0.36, { big, small: Math.round(big * 0.45), bigFont: (s) => `600 ${s}px ${GEO}`, smallFont: (s) => `500 ${s}px ${GEO}`, bigFill: '#FFFFFF', smallFill: '#CFCFCF', keyFill: '#FFFFFF', case: spokenCase, track: 0.04 });
    },
    list(ctx, W, H, o) {
      SCENES.kinetic.listPage(ctx, W, H, o);
    },
    question(ctx, W, H, o) {
      SCENES.kinetic.statement(ctx, W, H, o);
    },
    // A light page, the key word huge down the side, a framed window onto the video.
    window(ctx, W, H, { it, t, base, words }) {
      const win = [0.2, 0.18, 0.8, 0.72];
      const key = (words.find((w) => w.key) || words.filter((w) => !w.small).sort((a, b) => b.w.length - a.w.length)[0] || words[0])?.w || '';
      pageWithWindow(ctx, W, H, '#E8E8E8', win);
      ctx.save();
      ctx.beginPath();
      ctx.rect(0, 0, W, H);
      ctx.rect(W * win[0], H * win[1], W * (win[2] - win[0]), H * (win[3] - win[1]));
      ctx.clip('evenodd');
      ctx.translate(W * 0.09, H * (0.02 + 0.06 * ease.outCubic(clamp01(t / 2))));
      ctx.rotate(Math.PI / 2);
      ctx.fillStyle = 'rgba(30,30,30,0.85)';
      ctx.font = `600 ${Math.round(base * 0.22)}px ${GEO}`;
      ctx.textAlign = 'left';
      ctx.fillText(spokenCase(key), 0, 0);
      ctx.restore();
      ctx.strokeStyle = '#111';
      ctx.lineWidth = Math.max(2, base * 0.006);
      ctx.strokeRect(W * win[0], H * win[1], W * (win[2] - win[0]), H * (win[3] - win[1]));
      ctx.strokeStyle = '#555';
      ctx.lineWidth = 1;
      ctx.strokeRect(W * 0.52, H * 0.8, W * 0.4, H * 0.16);
      const lines = columns(words.filter((w) => w.r > 0 || true), 2).slice(0, 2);
      typeset(ctx, W, H, lines, W * (win[0] + 0.03), H * (win[3] - 0.09), { align: 'left', big: Math.round(base * 0.05), small: Math.round(base * 0.05), bigFont: (s) => `600 ${s}px ${GEO}`, smallFont: (s) => `600 ${s}px ${GEO}`, bigFill: '#FFFFFF', smallFill: '#FFFFFF', keyFill: '#FFFFFF', case: spokenCase, shadow: true });
      ctx.save();
      ctx.translate(W * 0.83, H * 0.2);
      ctx.rotate(Math.PI / 2);
      ctx.fillStyle = '#333';
      ctx.font = `500 ${Math.round(base * 0.016)}px ${GEO}`;
      ctx.fillText(spokenCase(it.text).slice(0, 40), 0, 0);
      ctx.restore();
    },
    chart(ctx, W, H, o) {
      SCENES.kinetic.listPage(ctx, W, H, o);
    },
    listPage(ctx, W, H, { it, t, base, words }) {
      SCENES.kinetic.statement(ctx, W, H, { it, t, base, words: [] });
      const items = [...(it.items || []), it.text];
      // Each line wraps inside the page's lines (it never runs past them).
      const rows = fitRows(ctx, (size) => items.map((s, k) => {
        const cur = k === items.length - 1;
        const ws = cur ? words : String(s).split(/\s+/).map((w) => ({ w, r: 1, small: isSmall(w) }));
        return ws.map((w) => ({ w: spokenCase(w.w), font: `${w.small ? 500 : 600} ${w.small ? Math.round(size * 0.6) : size}px ${GEO}`, fill: cur ? '#FFFFFF' : '#9A9A9A', r: w.r, rise: size * 0.3, shadow: false }));
      }), Math.round(base * 0.058), W * 0.62, H * 0.4, H * 0.69, 0.92);
      rows.forEach(({ lines, y, size }, k) => {
        const r = k === items.length - 1 ? clamp01(t / 0.3) : 1;
        run(ctx, [{ w: String(k + 1).padStart(2, '0'), font: `500 ${Math.round(size * 0.5)}px ${GEO}`, fill: '#8A8A8A', r, shadow: false }], W * 0.14, y, 'left');
        lines.forEach((l, j) => run(ctx, l, W * 0.24, y + j * size * 1.18, 'left'));
      });
    },
  },

  glow: {
    // Cream paper: a small grey line and one big dark word.
    statement(ctx, W, H, { t, base, words, accent }) {
      paper(ctx, W, H, '#F4F1EC', '#E9E5DE');
      const strong = words.filter((w) => !w.small);
      const key = words.find((w) => w.key) || strong.sort((a, b) => b.w.length - a.w.length)[0];
      const ki = words.indexOf(key);
      const small = Math.round(base * 0.055);
      const big = fitSize(ctx, (s) => `800 ${s}px ${SANS}`, titleCase(String(key?.w || '')), Math.round(base * 0.15), W * 0.84, Math.round(base * 0.08));
      const lead = words.slice(0, Math.max(0, ki));
      const y0 = H * 0.4;
      run(ctx, lead.map((w) => ({ w: w.w, font: `500 ${small}px ${SANS}`, fill: '#8E8880', r: w.r, rise: small * 0.3, shadow: false })), W / 2, y0, 'center');
      if (key) run(ctx, [{ w: titleCase(key.w.replace(/[,.;:!?…]+$/, '')), font: `800 ${big}px ${SANS}`, fill: key.key ? accent : '#3A3633', r: key.r, rise: big * 0.2, shadow: false, glow: key.key ? `${accent}66` : null, blur: big * 0.3 }], W / 2, y0 + big * 1.05, 'center');
      const rest = words.slice(ki + 1);
      if (rest.length) run(ctx, rest.map((w) => ({ w: w.w, font: `500 ${small}px ${SANS}`, fill: '#8E8880', r: w.r, shadow: false })), W / 2, y0 + big * 1.05 + small * 1.6, 'center');
    },
    question(ctx, W, H, o) {
      SCENES.glow.statement(ctx, W, H, o);
    },
    list(ctx, W, H, o) {
      SCENES.glow.chart(ctx, W, H, o);
    },
    // Two bars that grow, the line written above them.
    chart(ctx, W, H, { it, t, base, words, accent }) {
      paper(ctx, W, H, '#F2F0EC', '#E4E1DC');
      const small = Math.round(base * 0.036);
      const lines = columns(words, 3);
      typeset(ctx, W, H, lines.slice(0, 2), W / 2, H * 0.2, { big: Math.round(base * 0.05), small, bigFont: (s) => `700 ${s}px ${SANS}`, smallFont: (s) => `500 ${s}px ${SANS}`, bigFill: '#3B3B3B', smallFill: '#8A8580', keyFill: accent, case: titleCase });
      const bars = (it.bars && it.bars.length === 2 ? it.bars : [0.32, 0.9]).map((v) => Math.max(0.08, Math.min(1, Number(v) || 0)));
      const p = ease.outCubic(clamp01((t - 0.25) / 0.9));
      const bw = W * 0.24;
      const top = H * 0.42;
      const hgt = H * 0.42;
      bars.forEach((v, k) => {
        const x = W / 2 + (k === 0 ? -bw - W * 0.03 : W * 0.03);
        ctx.fillStyle = 'rgba(255,255,255,0.75)';
        ctx.fillRect(x, top, bw, hgt);
        ctx.strokeStyle = 'rgba(0,0,0,0.06)';
        ctx.strokeRect(x, top, bw, hgt);
        const h = hgt * v * p;
        const g = ctx.createLinearGradient(0, top + hgt - h, 0, top + hgt);
        g.addColorStop(0, k === 1 ? accent : mixHex(accent, '#FFFFFF', 0.35));
        g.addColorStop(1, mixHex(accent, '#7A3B1E', 0.35));
        ctx.fillStyle = g;
        ctx.fillRect(x, top + hgt - h, bw, h);
      });
    },
    // A framed picture of the video on paper, outlined in your colour.
    window(ctx, W, H, { t, base, words, accent }) {
      const win = [0.16, 0.3, 0.84, 0.66];
      pageWithWindow(ctx, W, H, '#EFECE7', win);
      const p = ease.outCubic(clamp01(t / 0.5));
      ctx.strokeStyle = accent;
      ctx.lineWidth = Math.max(2, base * 0.005);
      ctx.strokeRect(W * (win[0] - 0.025), H * (win[1] - 0.015), W * (win[2] - win[0] + 0.05) * p, H * (win[3] - win[1] + 0.03));
      const small = Math.round(base * 0.04);
      run(ctx, words.map((w) => ({ w: w.key ? titleCase(w.w) : w.w, font: w.key ? `800 ${Math.round(small * 1.5)}px ${SANS}` : `500 ${small}px ${SANS}`, fill: w.key ? accent : '#6E6860', r: w.r, shadow: false })), W / 2, H * 0.22, 'center');
      const sw = base * 0.06;
      [mixHex(accent, '#000000', 0.35), accent, mixHex(accent, '#FFFFFF', 0.5)].forEach((c, k) => {
        ctx.globalAlpha = clamp01((t - 0.4 - k * 0.1) / 0.3);
        ctx.fillStyle = c;
        ctx.fillRect(W * win[0] + k * sw * 1.3, H * 0.72, sw, sw);
      });
      ctx.globalAlpha = 1;
    },
  },

  serif: {
    // A red page: strong words bold, joining words in the italic serif, a column in the middle.
    question(ctx, W, H, { it, base, words }, ask = true) {
      paper(ctx, W, H, '#B70F1E', '#8E0A16');
      ctx.save();
      ctx.globalAlpha *= 0.18;
      ctx.fillStyle = '#5A0008';
      ctx.beginPath();
      ctx.ellipse(W * 0.75, H * 0.18, W * 0.45, H * 0.12, -0.6, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
      const lines = columns(words, 1);
      const big = Math.round(base * (lines.length > 4 ? 0.105 : 0.13));
      const y = typeset(ctx, W, H, lines, W / 2, H * 0.44 - (lines.length + (ask ? 1 : 0)) * big * 0.5, { big, small: Math.round(big * 0.75), bigFont: (s) => `700 ${s}px ${GEO}`, smallFont: (s) => `italic 400 ${s}px ${DIDONE}`, bigFill: '#FFFFFF', smallFill: '#FFFFFF', keyFill: '#FFFFFF', case: spokenCase });
      if (ask) run(ctx, [{ w: '?', font: `700 ${big}px ${GEO}`, fill: '#FFFFFF', r: words[words.length - 1]?.r || 0, shadow: false }], W / 2, y + big * 1.05, 'center');
    },
    // A strong line: the red page, without the question mark.
    statement(ctx, W, H, o) {
      SCENES.serif.question(ctx, W, H, o, false);
    },
    // A white page with a grid, the words dark with the key word red; red question marks
    // around it when you ask.
    gridPage(ctx, W, H, { it, t, base, words, accent }) {
      paper(ctx, W, H, '#F6F6F6', '#E9E9E9');
      grid(ctx, W, H, W / 7, 'rgba(0,0,0,0.07)');
      const marks = /\?/.test(it.text || '') ? [[0.86, 0.1, 0.11], [0.12, 0.82, 0.16], [0.08, 0.2, 0.05]] : [];
      marks.forEach(([x, y, s], k) => {
        const p = clamp01((t - 0.15 * k) / 0.35);
        ctx.globalAlpha = p;
        ctx.fillStyle = accent;
        ctx.font = `700 ${Math.round(base * s * 2)}px ${GEO}`;
        ctx.textAlign = 'center';
        ctx.fillText('?', W * x, H * y + base * s);
      });
      ctx.globalAlpha = 1;
      const lines = columns(words, 2);
      const big = Math.round(base * 0.085);
      typeset(ctx, W, H, lines, W * 0.12, H * 0.27, { align: 'left', big, small: Math.round(big * 0.8), bigFont: (s) => `700 ${s}px ${GEO}`, smallFont: (s) => `500 ${s}px ${GEO}`, bigFill: '#1C1C1C', smallFill: '#5C5C5C', keyFill: accent, case: spokenCase });
    },
    list(ctx, W, H, o) {
      SCENES.serif.listPage(ctx, W, H, o);
    },
    chart(ctx, W, H, o) {
      SCENES.serif.gridPage(ctx, W, H, o);
    },
    // The white grid page with a window onto the video below the words.
    window(ctx, W, H, o) {
      const win = [0.18, 0.46, 0.82, 0.92];
      ctx.save();
      ctx.beginPath();
      ctx.rect(0, 0, W, H);
      ctx.rect(W * win[0], H * win[1], W * (win[2] - win[0]), H * (win[3] - win[1]));
      ctx.clip('evenodd');
      SCENES.serif.gridPage(ctx, W, H, o);
      ctx.restore();
    },
    listPage(ctx, W, H, { it, t, base, words, accent }) {
      paper(ctx, W, H, '#F6F6F6', '#E9E9E9');
      grid(ctx, W, H, W / 7, 'rgba(0,0,0,0.07)');
      const items = [...(it.items || []), it.text];
      const rows = fitRows(ctx, (size) => items.map((s, k) => {
        const cur = k === items.length - 1;
        const ws = cur ? words : String(s).split(/\s+/).map((w) => ({ w, r: 1, small: isSmall(w) }));
        return ws.map((w) => ({ w: spokenCase(w.w), font: `${w.key ? 'italic 700' : '700'} ${size}px ${w.key ? DIDONE : GEO}`, fill: w.key ? accent : cur ? '#1C1C1C' : '#8A8A8A', r: w.r, rise: size * 0.25, shadow: false }));
      }), Math.round(base * 0.06), W * 0.66, H * 0.3, H * 0.9, 1.12);
      rows.forEach(({ lines, y, size }, k) => {
        const cur = k === items.length - 1;
        run(ctx, [{ w: `${k + 1}`, font: `italic 700 ${Math.round(size * 1.6)}px ${DIDONE}`, fill: accent, r: cur ? clamp01(t / 0.25) : 1, shadow: false }], W * 0.12, y + size * 0.2, 'left');
        lines.forEach((l, j) => run(ctx, l, W * 0.24, y + j * size * 1.18, 'left'));
      });
    },
  },

  editorial: {
    // Split blocks: grey, then black, then your colour, numbered.
    list(ctx, W, H, { it, t, base, words, accent }) {
      const items = [...(it.items || []), it.text];
      const n = items.length;
      const fills = n === 1 ? ['#D9D9D9'] : n === 2 ? ['#D9D9D9', accent] : ['#D9D9D9', '#1C1C1C', accent];
      const hEach = H / Math.min(3, n);
      items.slice(-3).forEach((s, k) => {
        const cur = k === Math.min(3, n) - 1;
        const p = cur && n > 1 ? ease.outCubic(clamp01(t / 0.35)) : 1;
        const y0 = k * hEach + (1 - p) * hEach;
        ctx.fillStyle = fills[k % fills.length];
        ctx.fillRect(0, y0, W, H - y0);
        const dark = fills[k % fills.length] === '#D9D9D9';
        const ink = dark ? '#1C1C1C' : '#FFFFFF';
        const num = Math.round(base * 0.085);
        const small = Math.round(base * 0.062);
        const cy = y0 + hEach * 0.48;
        run(ctx, [{ w: `${n - Math.min(3, n) + k + 1}.`, font: `800 ${num}px ${SANS}`, fill: ink, r: 1, shadow: false }], W / 2, cy, 'center');
        const ws = cur ? words : String(s).split(/\s+/).map((w) => ({ w, r: 1 }));
        // Wrapped to the page, smaller when it would not fit its block.
        let sz = small;
        let lines;
        for (const k2 of [1, 0.85, 0.72, 0.6]) {
          sz = Math.round(small * k2);
          lines = wrapParts(ctx, ws.map((w, j) => ({ w: w.w, font: `${j === 0 ? 700 : 400} ${sz}px ${SANS}`, fill: ink, r: w.r, shadow: false })), W * 0.84);
          if (sz * (1.5 + lines.length * 1.2) <= hEach * 0.5) break;
        }
        lines.forEach((l, j) => run(ctx, l, W / 2, cy + sz * 1.5 + j * sz * 1.2, 'center'));
      });
    },
    // Black: the line in the editorial type, middle of the page.
    statement(ctx, W, H, { base, words, accent }) {
      ctx.fillStyle = '#000';
      ctx.fillRect(0, 0, W, H);
      const lines = [];
      let pend = [];
      for (const w of words) {
        if (w.small) pend.push(w);
        else {
          lines.push({ big: w, small: pend });
          pend = [];
        }
      }
      if (pend.length) lines.push({ big: null, small: pend });
      const big = Math.round(base * 0.15);
      const small = Math.round(base * 0.05);
      let y = H * 0.46 - (lines.length * big * 0.8) / 2;
      lines.slice(0, 4).forEach((l, k) => {
        const x = W / 2 + (k % 2 ? big * 0.25 : -big * 0.15);
        if (l.small.length) {
          y += small * 0.9;
          run(ctx, l.small.map((w) => ({ w: w.w.toLowerCase(), font: `400 ${small}px ${SERIF}`, fill: '#FFFFFF', r: w.r, shadow: false })), x, y, 'center');
        }
        if (l.big) {
          const s = fitSize(ctx, (q) => `italic 900 ${q}px ${SANS}`, l.big.w, big, W * 0.86, Math.round(base * 0.07));
          y += s * 0.82;
          run(ctx, [{ w: l.big.w.replace(/[,;:…]+$/, ''), font: `italic 900 ${s}px ${SANS}`, fill: k === 0 || l.big.key ? accent : '#FFFFFF', r: l.big.r, rise: s * 0.2, shadow: false, track: -s * 0.06 }], x, y, 'center');
        }
      });
    },
    question(ctx, W, H, o) {
      SCENES.editorial.statement(ctx, W, H, o);
    },
    chart(ctx, W, H, o) {
      SCENES.editorial.list(ctx, W, H, o);
    },
    // Black, a small line of the words and the video in a smaller rounded card.
    window(ctx, W, H, { base, words, accent }) {
      pageWithWindow(ctx, W, H, '#000', [0.12, 0.3, 0.88, 0.78], base * 0.06);
      const small = Math.round(base * 0.034);
      run(ctx, words.map((w) => ({ w: w.w, font: `${w.key ? 'italic 900' : '500'} ${w.key ? Math.round(small * 1.6) : small}px ${SANS}`, fill: w.key ? accent : '#FFFFFF', r: w.r, shadow: false })), W / 2, H * 0.24, 'center');
    },
  },

  cosmic: {
    // A glass checklist card over the video, its rows ticking as they are said.
    list(ctx, W, H, { it, t, base, words, accent }) {
      ctx.fillStyle = 'rgba(4,6,24,0.45)';
      ctx.fillRect(0, 0, W, H);
      const items = [...(it.items || []), it.text].slice(-4);
      const x = W * 0.12;
      const w = W * 0.76;
      const row = base * 0.11;
      const h = base * 0.16 + row * items.length;
      const y = H * 0.56 - h / 2 + (1 - ease.outCubic(clamp01(t / 0.35))) * base * 0.05;
      const g = ctx.createLinearGradient(x, y, x + w, y + h);
      g.addColorStop(0, 'rgba(40,52,120,0.92)');
      g.addColorStop(1, 'rgba(14,18,52,0.92)');
      ctx.fillStyle = g;
      roundRect(ctx, x, y, w, h, base * 0.035);
      ctx.fill();
      ctx.strokeStyle = 'rgba(160,185,255,0.35)';
      ctx.lineWidth = Math.max(1, base * 0.002);
      ctx.stroke();
      const head = Math.round(base * 0.042);
      ctx.fillStyle = accent;
      ctx.beginPath();
      ctx.arc(x + base * 0.07, y + base * 0.08, base * 0.032, 0, Math.PI * 2);
      ctx.fill();
      // A heading that fits any topic (not “Daily habits” over a fact about cardio).
      run(ctx, [{ w: it.head || (it.scene === 'list' ? 'Checklist' : 'Key point'), font: `600 ${head}px ${SANS}`, fill: '#FFFFFF', r: 1, shadow: false }], x + base * 0.125, y + base * 0.07, 'left');
      run(ctx, [{ w: `${items.length} ${items.length === 1 ? 'point' : 'points'}`, font: `500 ${Math.round(head * 0.6)}px ${SANS}`, fill: '#AFC0FF', r: 1, shadow: false }], x + base * 0.125, y + base * 0.11, 'left');
      const done = items.length - 1 + clamp01((t - 0.6) / 0.4);
      const pct = Math.round((done / items.length) * 100);
      ctx.strokeStyle = 'rgba(255,255,255,0.18)';
      ctx.lineWidth = base * 0.006;
      const rc = [x + w - base * 0.08, y + base * 0.08, base * 0.04];
      ctx.beginPath(); ctx.arc(rc[0], rc[1], rc[2], 0, Math.PI * 2); ctx.stroke();
      ctx.strokeStyle = accent;
      ctx.beginPath(); ctx.arc(rc[0], rc[1], rc[2], -Math.PI / 2, -Math.PI / 2 + (Math.PI * 2 * pct) / 100); ctx.stroke();
      run(ctx, [{ w: `${pct}%`, font: `600 ${Math.round(base * 0.02)}px ${SANS}`, fill: '#FFFFFF', r: 1, shadow: false }], rc[0], rc[1] + base * 0.007, 'center');
      items.forEach((s, k) => {
        const cy = y + base * 0.16 + row * (k + 0.5);
        const cur = k === items.length - 1;
        const label = cur ? words.map((q) => q.w).join(' ') : String(s);
        // The whole line, wrapped to two rows (three, smaller, when it is long), never cut.
        let sz = Math.round(base * 0.036);
        let lines;
        for (const k2 of [1, 0.85, 0.72, 0.6]) {
          sz = Math.round(base * 0.036 * k2);
          lines = wrapParts(ctx, label.split(/\s+/).filter(Boolean).map((q) => ({ w: q, font: `500 ${sz}px ${SANS}`, fill: '#E6EBFF', r: cur ? clamp01(t / 0.3) : 1, shadow: false })), w - base * 0.18);
          if (lines.length <= (k2 < 0.7 ? 3 : 2)) break;
        }
        lines.forEach((l, j) => run(ctx, l, x + base * 0.07, cy + base * 0.012 + (j - (lines.length - 1) / 2) * sz * 1.18, 'left'));
        const tick = cur ? clamp01((t - 0.6) / 0.3) : 1;
        ctx.strokeStyle = 'rgba(255,255,255,0.4)';
        ctx.lineWidth = Math.max(1, base * 0.003);
        ctx.beginPath(); ctx.arc(x + w - base * 0.07, cy, base * 0.022, 0, Math.PI * 2); ctx.stroke();
        if (tick > 0) {
          ctx.fillStyle = accent;
          ctx.globalAlpha *= tick;
          ctx.beginPath(); ctx.arc(x + w - base * 0.07, cy, base * 0.022, 0, Math.PI * 2); ctx.fill();
          ctx.globalAlpha /= tick;
        }
      });
    },
    // A night sky: stars, a planet's edge, an orbit, the words in the glowing serif.
    statement(ctx, W, H, { t, base, words, accent }) {
      const g = ctx.createRadialGradient(W / 2, H * 0.3, 0, W / 2, H * 0.4, H * 0.8);
      g.addColorStop(0, '#1B2A86');
      g.addColorStop(1, '#03051A');
      ctx.fillStyle = g;
      ctx.fillRect(0, 0, W, H);
      for (let k = 0; k < 60; k++) {
        const x = ((k * 7919) % 997) / 997;
        const y = ((k * 104729) % 991) / 991;
        ctx.globalAlpha = 0.3 + 0.7 * Math.abs(Math.sin(k + t * 1.5));
        ctx.fillStyle = '#CFE0FF';
        ctx.fillRect(W * x, H * y * 0.7, base * 0.004, base * 0.004);
      }
      ctx.globalAlpha = 1;
      const pg = ctx.createRadialGradient(W / 2, H * 1.25, H * 0.3, W / 2, H * 1.25, H * 0.62);
      pg.addColorStop(0, '#0A1460');
      pg.addColorStop(0.92, '#2F4FD8');
      pg.addColorStop(1, 'rgba(120,150,255,0)');
      ctx.fillStyle = pg;
      ctx.beginPath();
      ctx.arc(W / 2, H * 1.25, H * 0.62, 0, Math.PI * 2);
      ctx.fill();
      orbit(ctx, W, H, base, t, accent, 0.8);
      const size = Math.round(base * 0.055);
      const parts = words.map((w) => (w.key || (!w.small && w.w.length > 6)
        ? { w: w.w, font: `italic 400 ${Math.round(size * 1.35)}px ${SERIF}`, fill: accent, r: w.r, glow: `${accent}CC`, blur: size * 0.6 }
        : { w: w.w, font: `500 ${size}px ${SANS}`, fill: '#FFFFFF', r: w.r, shadow: false }));
      run(ctx, parts, W / 2, H * 0.72, 'center');
    },
    question(ctx, W, H, o) {
      SCENES.cosmic.statement(ctx, W, H, o);
    },
    chart(ctx, W, H, o) {
      SCENES.cosmic.list(ctx, W, H, o);
    },
    // The night sky with a round window onto you, on the planet's edge.
    window(ctx, W, H, o) {
      const { base, t } = o;
      const r = W * 0.22 * (0.8 + 0.2 * ease.outCubic(clamp01(t / 0.6)));
      ctx.save();
      ctx.beginPath();
      ctx.rect(0, 0, W, H);
      ctx.arc(W / 2, H * 0.4, r, 0, Math.PI * 2, true);
      ctx.clip('evenodd');
      SCENES.cosmic.statement(ctx, W, H, o);
      ctx.restore();
      ctx.strokeStyle = 'rgba(200,215,255,0.9)';
      ctx.lineWidth = Math.max(2, base * 0.005);
      ctx.beginPath();
      ctx.arc(W / 2, H * 0.4, r, 0, Math.PI * 2);
      ctx.stroke();
    },
  },
};
