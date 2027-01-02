// The reference reader in the browser: grabs a reference video's frames and sound and hands
// them to ref-read.js, which measures how it looks and sounds. Free and on this device: no
// AI service, nothing sent anywhere.

import { get } from './db.js';
import { grabFramesAt } from './media.js';
import { drawOverlays, loadLookFonts, fontFace } from './look.js';
import { readReference, textBands, textBlocks, thumbLuma } from './ref-read.js';

const TEXT_W = 270; // frames this wide are plenty to see where text is and its colours
const THUMB_W = 96;

async function pixels(blob, width) {
  const bmp = await createImageBitmap(blob);
  const w = width || bmp.width;
  const h = Math.round((w * bmp.height) / bmp.width);
  const c = new OffscreenCanvas(w, h);
  const ctx = c.getContext('2d', { willReadFrequently: true });
  ctx.drawImage(bmp, 0, 0, w, h);
  bmp.close?.();
  const d = ctx.getImageData(0, 0, w, h);
  return { width: w, height: h, data: d.data };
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
  const textJpgs = await grabFramesAt(asset, text, TEXT_W);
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
  return readReference({ frames, cutPairs, shotPairs, cutThumbs, kinds, audio, analysis: { ...analysis, durationSec: asset.durationSec || analysis.durationSec }, appLineH, transcript: tr?.text || '' });
}
