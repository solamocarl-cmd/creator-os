// The reference reader in the browser: grabs a reference video's frames and sound and hands
// them to ref-read.js, which measures how it looks and sounds. Free and on this device: no
// AI service, nothing sent anywhere.

import { get } from './db.js';
import { grabFramesAt } from './media.js';
import { drawOverlays, loadLookFonts, fontFace } from './look.js';
import { readReference, readText, textBands, textBlocks, thumbLuma, fontFeatures } from './ref-read.js';

// Frames are taken at twice the size they're read at (or the video's own, if smaller) and
// shrunk here.
const grabW = (asset, w) => Math.max(w, Math.min(2 * w, asset?.width || 2 * w));
const TEXT_W = 270; // frames this wide are plenty to see where text is and its colours
const THUMB_W = 96;

async function pixels(blob, width) {
  const bmp = await createImageBitmap(blob);
  const w = width || bmp.width;
  const h = Math.round((w * bmp.height) / bmp.width);
  const c = new OffscreenCanvas(bmp.width, bmp.height);
  const ctx = c.getContext('2d', { willReadFrequently: true });
  ctx.drawImage(bmp, 0, 0);
  const full = ctx.getImageData(0, 0, bmp.width, bmp.height);
  bmp.close?.();
  if (w === full.width) return { width: w, height: h, data: full.data };
  return { width: w, height: h, data: shrink(full, w, h) };
}

// An exact area average (the browser's own scale-down blurs thin letters away).
function shrink({ data, width: W, height: H }, w, h) {
  const out = new Uint8ClampedArray(w * h * 4);
  const sx = W / w;
  const sy = H / h;
  for (let y = 0; y < h; y++) {
    const y0 = y * sy;
    const y1 = y0 + sy;
    for (let x = 0; x < w; x++) {
      const x0 = x * sx;
      const x1 = x0 + sx;
      let r = 0, g = 0, b = 0, a = 0, n = 0;
      for (let yy = Math.floor(y0); yy < Math.min(H, Math.ceil(y1)); yy++) {
        const wy = Math.min(y1, yy + 1) - Math.max(y0, yy);
        for (let xx = Math.floor(x0); xx < Math.min(W, Math.ceil(x1)); xx++) {
          const k = wy * (Math.min(x1, xx + 1) - Math.max(x0, xx));
          const o = (yy * W + xx) * 4;
          r += data[o] * k; g += data[o + 1] * k; b += data[o + 2] * k; a += data[o + 3] * k; n += k;
        }
      }
      const o = (y * w + x) * 4;
      out[o] = r / n; out[o + 1] = g / n; out[o + 2] = b / n; out[o + 3] = a / n;
    }
  }
  return out;
}

// The times to look at: every half second (spread out over a long video), and around the cuts.
export function readerTimes(durationSec, analysis = {}) {
  const dur = Math.max(0.5, durationSec || analysis.durationSec || 0);
  const n = Math.min(60, Math.max(4, Math.floor(dur / 0.5)));
  const text = Array.from({ length: n }, (_, i) => Number((0.15 + (i * (dur - 0.3)) / Math.max(1, n - 1)).toFixed(3)));
  const cuts = (analysis.cuts || []).filter((t) => t > 0.3 && t < dur - 0.3).slice(0, 16);
  const shots = (analysis.shots || [{ start: 0, end: dur }]).filter((s) => s.end - s.start >= 2).slice(0, 6);
  return { text, cuts, shots };
}

// How tall the app's own caption line is, as a share of the frame, for each caption style and
// font, drawn and measured the same way the reference is: so "size 1.2" means 1.2 × the app's.
async function appLineHeights(width, height) {
  await loadLookFonts().catch(() => {});
  const c = new OffscreenCanvas(width, height);
  const ctx = c.getContext('2d', { willReadFrequently: true });
  const out = new Map();
  for (const style of ['bold', 'boxed', 'word', 'motivation', 'clean', 'stack']) {
    for (const font of ['', 'condensed', 'clean']) {
      ctx.fillStyle = '#5a6470';
      ctx.fillRect(0, 0, width, height);
      // One line of capitals, as most creator captions are: its height is the letters' full height.
      // (Stacked: its big word, lower case as those edits are; the reader measures its body.)
      const text = style === 'stack' ? 'success' : style === 'word' || style === 'motivation' ? 'TRAIN' : 'TRAIN HARD';
      const look = { captionStyle: style, accent: '#FFD400', keyWords: false, punchText: false, emojis: false, captionFont: font || null, face: font ? fontFace(font) : null };
      drawOverlays(ctx, width, height, [{ text, role: 'caption', t: 1.2, dur: 3, words: text.split(' ').map((w, i) => ({ w, a: i * 0.05 })) }], look);
      const f = { width, height, data: ctx.getImageData(0, 0, width, height).data };
      const b = textBlocks(textBands(f));
      const best = b.sort((x, y) => y.lineH - x.lineH)[0];
      if (best) out.set(`${style}|${font}`, best.lineH / height);
    }
  }
  return (style, font) => out.get(`${style}|${font || ''}`) || out.get(`${style}|`) || out.get('bold|') || null;
}

async function monoAudio(asset, maxSec = 90) {
  // Recorded from a player without its sound: there is nothing to hear.
  if (asset?.recordedFromPlayer && !asset.recordedSound) return null;
  const rec = asset?.blobId ? await get('blobs', asset.blobId) : null;
  if (!rec?.blob || rec.blob.size > 400e6) return null;
  try {
    const Ctx = window.OfflineAudioContext || window.webkitOfflineAudioContext;
    const buf = await new Ctx(1, 1, 22050).decodeAudioData(await rec.blob.arrayBuffer());
    const n = Math.min(buf.length, Math.round(buf.sampleRate * maxSec));
    const chans = Array.from({ length: buf.numberOfChannels }, (_, i) => buf.getChannelData(i));
    const samples = new Float32Array(n);
    for (let i = 0; i < n; i++) {
      let s = 0;
      for (const ch of chans) s += ch[i];
      samples[i] = s / chans.length;
    }
    return { samples, rate: buf.sampleRate };
  } catch {
    return null;
  }
}

/**
 * Reads a reference video: its notes in the reference watcher's shape (by: 'app').
 * analysis: its media.js analysis (cuts, shots, pace). onStep(text): progress for the screen.
 */
export async function readReferenceOnDevice(asset, analysis, { onStep = () => {} } = {}) {
  const { text, cuts, shots } = readerTimes(asset.durationSec, analysis);
  onStep(`Looking at ${text.length} frames of it…`);
  const textJpgs = await grabFramesAt(asset, text, grabW(asset, TEXT_W), { type: 'image/png' });
  const frames = [];
  for (const j of textJpgs) if (j.blob) frames.push({ sec: j.sec, ...(await pixels(j.blob, TEXT_W)) });
  if (!frames.length) throw new Error('its frames could not be read in this browser');

  onStep('Checking its cuts, zooms and transitions…');
  const around = [];
  for (const t of cuts) around.push(t - 0.25, t - 0.12, t - 0.04, t + 0.04, t + 0.12, t + 0.25);
  for (const s of shots) around.push(s.start + 0.3, s.end - 0.3);
  const thumbJpgs = around.length ? await grabFramesAt(asset, around, THUMB_W) : [];
  const thumbs = [];
  for (const j of thumbJpgs) thumbs.push(j.blob ? thumbLuma(await pixels(j.blob, THUMB_W), 48) : null);
  const at = (i) => thumbs[i];
  const cutPairs = [];
  const cutThumbs = [];
  cuts.forEach((_, k) => {
    const [o0, b, i0, i1, a, o1] = [0, 1, 2, 3, 4, 5].map((x) => at(k * 6 + x));
    if (b && a) cutPairs.push({ before: b, after: a });
    if (o0 && o1 && i0 && i1) cutThumbs.push({ outer: [o0, o1], inner: [i0, i1] });
  });
  const shotPairs = [];
  shots.forEach((_, k) => {
    const a = at(cuts.length * 6 + k * 2);
    const b = at(cuts.length * 6 + k * 2 + 1);
    if (a && b) shotPairs.push({ a, b });
  });

  onStep('Listening to its music and sound…');
  const audio = await monoAudio(asset);
  const appLineH = await appLineHeights(frames[0].width, frames[0].height).catch(() => null);
  // What it says (if it was transcribed): whether it follows a template.
  const tr = await get('transcripts', asset.id).catch(() => null);
  const kinds = (analysis.cutDetails || []).map((c) => c.kind);
  const notes = readReference({ frames, cutPairs, shotPairs, cutThumbs, kinds, audio, analysis: { ...analysis, durationSec: asset.durationSec || analysis.durationSec }, appLineH, transcript: tr?.text || '' });
  onStep('Looking closely at its letters…');
  await readFont(asset, notes.captions).catch(() => {});
  return notes;
}

const FONT_W = 720; // sharp enough to see thin strokes and serifs

/**
 * The captions' letters, read from sharp frames where the reader found them: a serif face
 * (thin across strokes, like Georgia or Playfair) sets the serif caption font. Changes
 * captions in place.
 */
async function readFont(asset, captions) {
  if (!captions?.onScreen || !captions.proof?.length || captions.style === 'stack') return;
  const jpgs = await grabFramesAt(asset, captions.proof.map((p) => p.sec), FONT_W, { type: 'image/png' });
  const hexInk = /^#[0-9a-f]{6}$/i.test(captions.ink || '') ? captions.ink : '#FFFFFF';
  const ink = [1, 3, 5].map((k) => parseInt(hexInk.slice(k, k + 2), 16));
  const seen = [];
  for (let i = 0; i < jpgs.length; i++) {
    if (!jpgs[i].blob) continue;
    const p = captions.proof[i];
    const f = fontFeatures(await pixels(jpgs[i].blob, FONT_W), p, ink);
    if (f) seen.push(f);
  }
  if (!seen.length) return;
  const serif = seen.filter((f) => f.serif).length > seen.length / 2;
  const italic = seen.filter((f) => f.italic).length > seen.length / 2;
  const contrast = seen.map((f) => f.contrast).sort((a, b) => a - b)[seen.length >> 1];
  captions.letters = { serif, italic, contrast };
  if (serif) captions.font = 'serif';
  captions.evidence += `; ${serif ? 'serif' : 'sans-serif'} letters${italic ? ', leaning (italic)' : ''} (across strokes ${Math.round(contrast * 100)}% of the up strokes)`;
}

/**
 * Words already burned into one of your videos (captions or a title from an earlier edit):
 * new captions would show over them. Looks at up to 12 frames. Returns
 * { captions, headline, area: { x0, y0, x1, y1 } (shares of the picture), evidence, at } or null.
 */
export async function readBurnedText(asset) {
  const dur = asset?.durationSec || 0;
  if (!dur || asset.kind !== 'video') return null;
  const W = 360; // small captions need a sharper look than a reference's
  const n = Math.min(24, Math.max(6, Math.floor(dur / 0.8)));
  const times = Array.from({ length: n }, (_, i) => Number((0.3 + (i * Math.max(0, dur - 0.6)) / Math.max(1, n - 1)).toFixed(3)));
  const jpgs = await grabFramesAt(asset, times, grabW(asset, W), { type: 'image/png' });
  const frames = [];
  for (const j of jpgs) if (j.blob) frames.push({ sec: j.sec, ...(await pixels(j.blob, W)) });
  if (frames.length < 3) return null;
  // (Small captions are caught in fewer frames than a reference's big ones.)
  const t = readText(frames, { minShare: 0.12, rowShare: 0.03 });
  const c = t.captions;
  let area = null;
  if (c.onScreen) {
    // Everything written near the caption line: the captions and any big words beside them.
    const cy = ((c.area?.y0 ?? 0.6) + (c.area?.y1 ?? 0.7)) / 2;
    const near = [];
    for (const f of t.read) for (const b of f.blocks) {
      const y = (b.y0 + b.y1) / 2 / f.height;
      if (Math.abs(y - cy) < 0.09) near.push({ x0: b.x0 / f.width, y0: b.y0 / f.height, x1: (b.x1 + 1) / f.width, y1: (b.y1 + 1) / f.height });
    }
    const q = (xs, p) => { const v = [...xs].sort((a, b) => a - b); return v[Math.min(v.length - 1, Math.max(0, Math.round(p * (v.length - 1))))]; };
    if (near.length) area = { x0: q(near.map((b) => b.x0), 0.02), y0: q(near.map((b) => b.y0), 0.02), x1: q(near.map((b) => b.x1), 0.98), y1: q(near.map((b) => b.y1), 0.98) };
  }
  // A title burned in over the opening (high up, in the first seconds).
  let titleArea = null;
  if (t.headline.onScreen) {
    const top = [];
    for (const f of t.read) if (f.sec < 3.5) for (const b of f.blocks) {
      if ((b.y0 + b.y1) / 2 / f.height < 0.42) top.push({ x0: b.x0 / f.width, y0: b.y0 / f.height, x1: (b.x1 + 1) / f.width, y1: (b.y1 + 1) / f.height });
    }
    if (top.length) titleArea = { x0: Math.min(...top.map((b) => b.x0)), y0: Math.min(...top.map((b) => b.y0)), x1: Math.max(...top.map((b) => b.x1)), y1: Math.max(...top.map((b) => b.y1)) };
    if (titleArea && titleArea.y1 - titleArea.y0 > 0.3) titleArea = null;
  }
  // Captions: text that changes as you talk (a sign on a wall doesn't), a few words at a time, on
  // a band (not a picture full of edges, like a test pattern).
  const captions = !!c.onScreen && (c.changes ?? 0) >= 0.2 && (c.words ?? 0) <= 10 && !!area && area.y1 - area.y0 <= 0.2;
  return {
    captions,
    headline: !!t.headline.onScreen,
    area: captions ? Object.fromEntries(Object.entries(area).map(([k, v]) => [k, Math.round(v * 1000) / 1000])) : null,
    titleArea: titleArea ? Object.fromEntries(Object.entries(titleArea).map(([k, v]) => [k, Math.round(v * 1000) / 1000])) : null,
    evidence: captions ? c.evidence : c.onScreen ? `text that doesn't look like captions (${c.evidence})` : t.headline.evidence,
    at: Date.now(),
  };
}
