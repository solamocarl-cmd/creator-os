// Media import and measurement in the browser. Everything here is measured from the
// file itself: metadata, sampled frames, frame differences, and decoded audio levels.

import { put, putMany, uid, now, get, byIndex, del, delMany, revokeBlobUrl } from './db.js';
import { snapRate, makeRate, fps } from './time.js';
import { frameFeatures, detectCuts, refineCut } from './cuts.js';
import { probeFile } from './probe.js';
import { needsConversion, convertToH264 } from './convert.js';

const AUDIO_EXT = /\.(m4a|mp3|wav|aac|ogg|oga|flac|opus)$/i;
const AUDIO_RATE = makeRate(30); // audio-only files count positions in 1/30 s units

export function isAudioFile(file) {
  return (file.type || '').startsWith('audio/') || AUDIO_EXT.test(file.name || '');
}

function host() {
  let el = document.getElementById('media-probe-host');
  if (!el) {
    el = document.createElement('div');
    el.id = 'media-probe-host';
    el.setAttribute('aria-hidden', 'true');
    document.body.append(el);
  }
  return el;
}

function once(target, event, timeoutMs, errorMessage) {
  return new Promise((resolve, reject) => {
    const t = setTimeout(() => {
      cleanup();
      reject(new Error(errorMessage || `Timed out waiting for ${event}`));
    }, timeoutMs);
    const ok = () => {
      cleanup();
      resolve();
    };
    const bad = () => {
      cleanup();
      reject(new Error(errorMessage || 'Media error'));
    };
    function cleanup() {
      clearTimeout(t);
      target.removeEventListener(event, ok);
      target.removeEventListener('error', bad);
    }
    target.addEventListener(event, ok, { once: true });
    target.addEventListener('error', bad, { once: true });
  });
}

export async function openVideo(blob, name = 'this file') {
  const url = URL.createObjectURL(blob);
  const v = document.createElement('video');
  v.muted = true;
  v.playsInline = true;
  v.preload = 'auto';
  v.crossOrigin = 'anonymous';
  host().append(v);
  const ready = once(v, 'loadedmetadata', 20000, `This browser can't read ${name}. Try an MP4 (H.264/AAC) or WebM file.`);
  v.src = url;
  try {
    await ready;
    if (!Number.isFinite(v.duration)) {
      // Some WebM files report Infinity until the end has been seen.
      v.currentTime = 1e9;
      await once(v, 'durationchange', 8000).catch(() => {});
      v.currentTime = 0;
    }
  } catch (e) {
    closeVideo(v);
    throw e;
  }
  v._url = url;
  return v;
}

export function closeVideo(v) {
  try {
    v.pause();
    v.removeAttribute('src');
    v.load();
  } catch {}
  if (v._url) URL.revokeObjectURL(v._url);
  v.remove();
}

export async function seek(v, t) {
  const target = Math.max(0, Math.min(t, (v.duration || 0) - 0.001));
  if (Math.abs(v.currentTime - target) < 0.0005 && v.readyState >= 2) return;
  const p = once(v, 'seeked', 8000, 'The browser stopped responding while reading frames.');
  v.currentTime = target;
  await p;
}

export async function grabFrame(v, width, { type = 'image/jpeg' } = {}) {
  const ratio = v.videoHeight / v.videoWidth || 9 / 16;
  const w = Math.max(16, Math.round(width));
  const hgt = Math.max(16, Math.round(w * ratio));
  const c = document.createElement('canvas');
  c.width = w;
  c.height = hgt;
  const g = c.getContext('2d');
  g.imageSmoothingQuality = 'high'; // a sharp scale-down keeps small letters readable
  g.drawImage(v, 0, 0, w, hgt);
  const blob = await new Promise((r) => c.toBlob(r, type, 0.78));
  return { blob, width: w, height: hgt };
}

// Estimate frame rate by watching presented frames for ~1.5 s. Browsers don't expose the
// container's rate, so this is always marked as an estimate; the render worker re-measures.
export async function estimateRate(v) {
  if (!('requestVideoFrameCallback' in HTMLVideoElement.prototype)) return null;
  const start = Math.min(1, (v.duration || 0) * 0.1);
  await seek(v, start);
  const times = [];
  const result = await new Promise((resolve) => {
    let handle = 0;
    let finished = false;
    const finish = () => {
      if (finished) return;
      finished = true;
      clearTimeout(timer);
      try {
        v.cancelVideoFrameCallback?.(handle);
      } catch {}
      v.pause();
      resolve(times);
    };
    const timer = setTimeout(finish, 2200);
    const cb = (_now, md) => {
      times.push(md.mediaTime);
      if (times.length >= 50) finish();
      else handle = v.requestVideoFrameCallback(cb);
    };
    handle = v.requestVideoFrameCallback(cb);
    v.play().catch(finish);
  });
  const deltas = [];
  for (let i = 1; i < result.length; i++) {
    const d = result[i] - result[i - 1];
    if (d > 0.001) deltas.push(d);
  }
  if (deltas.length < 6) return null;
  const sorted = [...deltas].sort((a, b) => a - b);
  const base = sorted[Math.floor(sorted.length * 0.2)];
  const rate = snapRate(1 / base);
  // Gaps that aren't whole multiples of the base interval point to a variable rate.
  const odd = deltas.filter((d) => {
    const r = d / base;
    return Math.abs(r - Math.round(r)) > 0.25;
  }).length;
  return { rate, variable: odd / deltas.length > 0.2 };
}

async function probeAudio(blob, name) {
  const url = URL.createObjectURL(blob);
  const a = new Audio();
  a.preload = 'metadata';
  const ready = once(a, 'loadedmetadata', 15000, `This browser can't read ${name}.`);
  a.src = url;
  try {
    await ready;
    return { durationSec: a.duration };
  } finally {
    a.removeAttribute('src');
    URL.revokeObjectURL(url);
  }
}

// Store a file, read its metadata, and save a few thumbnails.
// Stops before saving a file there's no room for, with a clear message, instead of failing
// halfway. Also asks the browser to keep your files (once there are any).
async function roomFor(bytes) {
  const { storageStatus, protectStorage } = await import('./safety.js');
  protectStorage().catch(() => {});
  const st = await storageStatus().catch(() => null);
  if (st?.free != null && bytes + 2e8 > st.free) {
    throw new Error(`Not enough storage for this file (${(bytes / 1e9).toFixed(1)} GB; ${(st.free / 1e9).toFixed(1)} GB free). Back up and remove old footage in Settings → Safe and ready, then try again.`);
  }
}

export async function importFile(file, { role = 'broll', title, tags = [], description = '' } = {}, onProgress = () => {}) {
  const kind = isAudioFile(file) ? 'audio' : 'video';
  const id = uid('asset');
  const blobId = uid('blob');
  await roomFor(file.size);
  onProgress(5, 'Reading metadata');
  const asset = {
    id,
    title: title || file.name.replace(/\.[^.]+$/, ''),
    filename: file.name,
    mime: file.type || (kind === 'audio' ? 'audio/*' : 'video/*'),
    kind,
    size: file.size,
    role: kind === 'audio' && role === 'broll' ? 'music' : role,
    tags,
    description,
    blobId,
    createdAt: now(),
    updatedAt: now(),
    status: 'indexed',
  };
  if (kind === 'audio') {
    const m = await probeAudio(file, file.name);
    Object.assign(asset, { durationSec: m.durationSec, rate: AUDIO_RATE, rateEstimated: false, width: null, height: null });
    await put('blobs', { id: blobId, blob: file });
    await put('assets', asset);
    onProgress(100, 'Done');
    return asset;
  }
  onProgress(10, 'Reading the container');
  let source = file;
  let probe = await probeFile(file).catch(() => null);
  // A video the browser can't show (HEVC from a phone, usually: sound but a black picture) is
  // converted to H.264 here, on this device, so it previews, plays and renders like any other.
  const need = await needsConversion(file).catch(() => ({ convert: false }));
  let converted = false;
  if (need.convert) {
    try {
      const out = await convertToH264(file, { durationSec: probe?.durationSec, name: `“${asset.title}”`, onProgress: (f, m) => onProgress(10 + f * 40, m) });
      source = new File([out], `${file.name.replace(/\.[^.]+$/, '')}.mp4`, { type: 'video/mp4' });
      asset.convertedFrom = { codec: need.codec, filename: file.name, size: file.size, at: now() };
      Object.assign(asset, { filename: source.name, mime: 'video/mp4', size: source.size });
      probe = (await probeFile(source).catch(() => null)) || probe;
      converted = true;
    } catch (e) {
      console.warn('Conversion failed', e);
      asset.convertError = e.message;
    }
  }
  if (probe) {
    asset.container = probe.container;
    asset.hasAudio = probe.hasAudio;
    asset.audioCodec = probe.audioCodec;
    if (probe.video) Object.assign(asset, { codec: probe.video.codec, rotation: probe.video.rotation });
  }
  Object.assign(asset, await readVideoFacts(source, asset, probe, (p, m) => onProgress(converted ? 50 + p / 2 : p, m)));
  // The converted video can be bigger than the file you picked: check the room again.
  if (converted) await roomFor(source.size);
  try {
    await put('blobs', { id: blobId, blob: source });
  } catch (e) {
    if (e?.name === 'QuotaExceededError' || /quota/i.test(e?.message || '')) {
      throw new Error(`There isn't room in this browser to keep “${asset.title}” (${(source.size / 1e9).toFixed(1)} GB). In a private or incognito window the browser keeps very little: open the app in a normal window. Otherwise back up and remove old footage in Settings → Safe and ready, then try again.`);
    }
    throw e;
  }
  if (asset.previewUnsupported) {
    await put('assets', asset);
    onProgress(100, asset.convertError ? 'Saved, but the picture will be black here' : 'Saved without preview');
    return asset;
  }
  const frames = asset._frames;
  delete asset._frames;
  await putMany('frames', frames);
  await put('assets', asset);
  onProgress(100, converted ? 'Converted so the picture plays' : 'Done');
  return asset;
}

// Size, duration, frame rate and three thumbnails of a video file. When no browser element can
// show its picture, the facts come from the container and previewUnsupported is set.
// Returns fields to merge into the asset (and _frames: thumbnails to save).
async function readVideoFacts(blob, asset, probe, onProgress) {
  const pr = probe?.video?.rate;
  const fromContainer = () => {
    if (!probe?.video) return null;
    return {
      durationSec: probe.durationSec,
      width: probe.video.width,
      height: probe.video.height,
      rate: pr?.rate || makeRate(30),
      rateEstimated: !pr?.exact,
      rateUnknown: !pr,
      rateSource: pr ? 'container' : 'unknown',
      variableRate: !!pr?.variable,
      previewUnsupported: true,
      thumbFrameId: null,
    };
  };
  let v;
  try {
    v = await openVideo(blob, asset.filename || asset.title);
  } catch (e) {
    // The browser can't open it. Keep the file anyway when the container is readable: the
    // render worker can still use it.
    const facts = fromContainer();
    if (!facts) throw e;
    return facts;
  }
  try {
    // Sound but no picture: the element opens the file but never decodes a frame.
    if (!v.videoWidth || !v.videoHeight) {
      const facts = fromContainer();
      if (facts) return facts;
      throw new Error(`This browser can't show the picture of ${asset.filename || asset.title}. Try an MP4 (H.264/AAC) file.`);
    }
    const out = { durationSec: v.duration, width: v.videoWidth, height: v.videoHeight, previewUnsupported: false };
    if (pr) {
      Object.assign(out, { rate: pr.rate, rateEstimated: !pr.exact, rateUnknown: false, rateSource: 'container', variableRate: pr.variable });
    } else {
      onProgress(25, 'Estimating frame rate');
      const est = await estimateRate(v).catch(() => null);
      Object.assign(out, { rate: est?.rate || makeRate(30), rateEstimated: true, rateUnknown: !est, rateSource: est ? 'playback' : 'unknown', variableRate: !!est?.variable });
    }
    onProgress(55, 'Saving thumbnails');
    const frames = [];
    for (const [i, frac] of [0.1, 0.5, 0.9].entries()) {
      const sec = out.durationSec * frac;
      await seek(v, sec);
      const g = await grabFrame(v, 320);
      frames.push({ id: uid('frame'), assetId: asset.id, sec, kind: 'thumb', blob: g.blob, width: g.width, height: g.height, order: i });
    }
    out.thumbFrameId = frames[1].id;
    out._frames = frames;
    return out;
  } finally {
    closeVideo(v);
  }
}

// Converts a stored video whose picture this browser can't show (see importFile) and puts the
// converted file in its place. The asset keeps its id, so projects, transcripts and blueprints
// that use it keep working; frames line up because the conversion keeps every frame's time.
// Measurements and the visual-search index were made from black frames, so they're redone.
export async function convertAsset(asset, onProgress = () => {}) {
  const rec = asset.blobId ? await get('blobs', asset.blobId) : null;
  if (!rec?.blob) throw new Error(`The file for “${asset.title}” isn't stored in this browser. Re-import it.`);
  const name = asset.filename || `${asset.title}.mp4`;
  const out = await convertToH264(new File([rec.blob], name, { type: rec.blob.type || asset.mime || 'video/mp4' }), {
    durationSec: asset.durationSec, name: `“${asset.title}”`, onProgress: (f, m) => onProgress(f * 80, m),
  });
  const file = new File([out], `${name.replace(/\.[^.]+$/, '')}.mp4`, { type: 'video/mp4' });
  const probe = await probeFile(file).catch(() => null);
  const facts = await readVideoFacts(file, asset, probe, (p, m) => onProgress(80 + p * 0.1, m));
  if (facts.previewUnsupported) throw new Error(`Converted “${asset.title}”, but this browser still can't show its picture.`);
  const frames = facts._frames;
  delete facts._frames;
  const blobId = uid('blob');
  await put('blobs', { id: blobId, blob: file });
  const old = await byIndex('frames', 'assetId', asset.id);
  await delMany('frames', old.filter((f) => f.kind === 'thumb').map((f) => f.id));
  await putMany('frames', frames);
  const { mediaId, convertError, ...rest } = asset; // a new file: sync uploads it under a new id
  const next = {
    ...rest,
    ...facts,
    blobId,
    filename: file.name,
    mime: 'video/mp4',
    size: file.size,
    codec: probe?.video?.codec || 'avc',
    rotation: probe?.video?.rotation ?? asset.rotation,
    convertedFrom: asset.convertedFrom || { codec: asset.codec || null, filename: asset.filename, size: asset.size, at: now() },
    updatedAt: now(),
  };
  await put('assets', next);
  revokeBlobUrl(asset.blobId);
  await del('blobs', asset.blobId);
  // Frames grabbed for visual search were black: drop them so the clip can be indexed again.
  const emb = await byIndex('embeddings', 'assetId', asset.id);
  await delMany('embeddings', emb.map((e) => e.id));
  await delMany('frames', old.filter((f) => f.kind !== 'thumb' && f.kind !== 'evidence').map((f) => f.id));
  if (await get('analyses', asset.id)) {
    onProgress(90, 'Measuring it again, now that the picture can be read');
    await analyzeAsset(next, (p, m) => onProgress(90 + p / 10, m)).catch((e) => console.warn('Re-measure failed', e));
  }
  onProgress(100, 'Converted');
  return next;
}

// Thumbnails are device-local (they aren't synced), so a file downloaded by sync gets
// new ones here. Returns the updated asset, or the same asset if the file can't be read.
export async function rebuildThumbnails(asset) {
  if (!asset.blobId || asset.kind === 'audio' || asset.previewUnsupported || !asset.width) return asset;
  const rec = await get('blobs', asset.blobId);
  if (!rec?.blob) return asset;
  let v;
  try {
    v = await openVideo(rec.blob, asset.title);
  } catch {
    return asset;
  }
  try {
    const frames = [];
    for (const [i, frac] of [0.1, 0.5, 0.9].entries()) {
      const sec = v.duration * frac;
      await seek(v, sec);
      const g = await grabFrame(v, 320);
      frames.push({ id: uid('frame'), assetId: asset.id, sec, kind: 'thumb', blob: g.blob, width: g.width, height: g.height, order: i });
    }
    await putMany('frames', frames);
    const next = { ...asset, thumbFrameId: frames[1].id };
    await put('assets', next);
    return next;
  } finally {
    closeVideo(v);
  }
}

export async function deleteAsset(asset) {
  const frames = await byIndex('frames', 'assetId', asset.id);
  await delMany('frames', frames.map((f) => f.id));
  if (asset.blobId) {
    revokeBlobUrl(asset.blobId);
    await del('blobs', asset.blobId);
  }
  await del('analyses', asset.id);
  await del('assets', asset.id);
}

// ---- Analysis --------------------------------------------------------------------------

function percentile(sorted, p) {
  if (!sorted.length) return 0;
  return sorted[Math.min(sorted.length - 1, Math.max(0, Math.floor(sorted.length * p)))];
}

// ---- Cut detection ---------------------------------------------------------------------
// Every frame is decoded (WebCodecs, at a tiny size) and compared with the one before, so
// cuts land on the exact frame. If this browser can only play the file in a <video> element,
// frames are sampled by seeking and each cut is then narrowed down to its exact frame.

const FEAT_W = 48;

function featureSize(w, h) {
  const fh = Math.max(12, Math.min(96, Math.round((FEAT_W * (h || 9)) / (w || 16))));
  return [FEAT_W, fh];
}

// snapTimes: seconds to keep a picture of (SNAP_W wide, JPEG) while every frame goes by, for
// the evidence samples and the face finder, so they don't seek through the video again after
// (each seek took about half a second).
const SNAP_W = 320;
async function cutsFromEveryFrame(blob, onProgress, snapTimes = []) {
  const M = await import('./vendor/mediabunny.js');
  const input = new M.Input({ source: new M.BlobSource(blob), formats: M.ALL_FORMATS });
  try {
    const track = await input.getPrimaryVideoTrack();
    if (!track || !(await track.canDecode())) return null;
    const base = await track.getFirstTimestamp(); // the video's own clock, as a <video> element shows it
    const duration = Math.max(0.001, (await input.computeDuration()) - base);
    const dw = await track.getDisplayWidth();
    const dh = await track.getDisplayHeight();
    const [fw, fh] = featureSize(dw, dh);
    const want = [...snapTimes].sort((a, b) => a - b);
    const sw = want.length ? SNAP_W : fw;
    const sh = want.length ? Math.max(16, Math.round((SNAP_W * (dh || 9)) / (dw || 16) / 2) * 2) : fh;
    const sink = new M.CanvasSink(track, { width: sw, height: sh, fit: 'fill', poolSize: 1 });
    const c = new OffscreenCanvas(fw, fh);
    const ctx = c.getContext('2d', { willReadFrequently: true });
    const feats = [];
    const times = [];
    const snaps = [];
    let next = 0;
    for await (const w of sink.canvases()) {
      ctx.drawImage(w.canvas, 0, 0, fw, fh);
      feats.push(frameFeatures(ctx.getImageData(0, 0, fw, fh).data, fw, fh));
      const t = Math.max(0, w.timestamp - base);
      times.push(t);
      while (next < want.length && t + 1e-3 >= want[next]) {
        const pic = w.canvas.convertToBlob ? await w.canvas.convertToBlob({ type: 'image/jpeg', quality: 0.78 }) : await new Promise((r) => w.canvas.toBlob(r, 'image/jpeg', 0.78));
        snaps.push({ sec: want[next], at: t, blob: pic, width: sw, height: sh });
        next++;
      }
      if (feats.length % 30 === 0) onProgress(Math.min(1, times[times.length - 1] / duration));
    }
    if (feats.length < 2) return null;
    const deltas = [];
    for (let i = 1; i < times.length; i++) if (times[i] > times[i - 1]) deltas.push(times[i] - times[i - 1]);
    deltas.sort((a, b) => a - b);
    const step = deltas[Math.floor(deltas.length / 2)] || 1 / 30;
    const { cuts, scores } = detectCuts(feats, times, { step });
    return { cuts, scores: Array.from(scores), step, frameExact: true, framesChecked: feats.length, snaps };
  } finally {
    input.dispose();
  }
}

async function cutsBySeeking(v, durationSec, rate, onProgress) {
  const fd = 1 / (fps(rate) || 30);
  const step = Math.max(fd * 3, durationSec / 900);
  const [fw, fh] = featureSize(v.videoWidth, v.videoHeight);
  const c = document.createElement('canvas');
  c.width = fw;
  c.height = fh;
  const ctx = c.getContext('2d', { willReadFrequently: true });
  const frameAt = async (sec) => {
    await seek(v, sec);
    ctx.drawImage(v, 0, 0, fw, fh);
    return frameFeatures(ctx.getImageData(0, 0, fw, fh).data, fw, fh);
  };
  const feats = [];
  const times = [];
  const total = Math.floor((durationSec - fd) / step);
  for (let i = 0; i <= total; i++) {
    // The middle of a frame, so seeking never lands on the frame before.
    const t = Math.floor((i * step) / fd) * fd + fd / 2;
    feats.push(await frameAt(t));
    times.push(t);
    if (i % 10 === 0) onProgress((0.85 * i) / Math.max(1, total));
  }
  const { cuts, scores } = detectCuts(feats, times, { step });
  const exact = [];
  for (const [n, cut] of cuts.entries()) {
    onProgress(0.85 + (0.15 * n) / Math.max(1, cuts.length));
    if (cut.kind !== 'cut') {
      exact.push(cut);
      continue;
    }
    const k = cut.index;
    const t = await refineCut(frameAt, times[k - 1], times[k], feats[k - 1], feats[k], fd);
    exact.push({ ...cut, t });
  }
  return { cuts: exact, scores: Array.from(scores), step, frameExact: true, framesChecked: feats.length, sampled: true };
}

function downsample(arr, n) {
  if (arr.length <= n) return arr.map((x) => Number(x.toFixed(4)));
  const out = [];
  for (let i = 0; i < n; i++) {
    const a = Math.floor((i * arr.length) / n);
    const b = Math.floor(((i + 1) * arr.length) / n);
    let m = 0;
    for (let k = a; k < b; k++) m = Math.max(m, arr[k]);
    out.push(Number(m.toFixed(4)));
  }
  return out;
}

async function measureAudio(blob) {
  if (blob.size > 400e6) return { hasAudio: null, note: 'Audio not measured: file is larger than 400 MB.' };
  let buf;
  try {
    const data = await blob.arrayBuffer();
    const Ctx = window.OfflineAudioContext || window.webkitOfflineAudioContext;
    const ctx = new Ctx(1, 1, 22050);
    buf = await ctx.decodeAudioData(data);
  } catch {
    return { hasAudio: false, note: 'No audio track found, or this browser cannot decode it.' };
  }
  const sr = buf.sampleRate;
  const win = Math.round(sr * 0.05);
  const chans = Array.from({ length: buf.numberOfChannels }, (_, i) => buf.getChannelData(i));
  const n = Math.floor(buf.length / win);
  const levels = new Float32Array(n);
  let peak = 0;
  for (let w = 0; w < n; w++) {
    let sum = 0;
    for (let k = w * win; k < (w + 1) * win; k++) {
      let s = 0;
      for (const ch of chans) s += ch[k];
      s /= chans.length;
      sum += s * s;
      const a = Math.abs(s);
      if (a > peak) peak = a;
    }
    levels[w] = sum / win;
  }
  const db = Array.from(levels, (p) => (p > 0 ? 10 * Math.log10(p) : -120));
  const sortedDb = [...db].sort((a, b) => a - b);
  const p95 = percentile(sortedDb, 0.95);
  if (p95 < -60) return { hasAudio: true, silentTrack: true, note: 'The audio track is silent.', silences: [], loudest: null, energy: [] };
  const thr = Math.max(-55, p95 - 32);
  const silences = [];
  let runStart = null;
  for (let w = 0; w <= n; w++) {
    const silent = w < n && db[w] < thr;
    if (silent && runStart === null) runStart = w;
    if (!silent && runStart !== null) {
      const a = runStart * 0.05;
      const b = w * 0.05;
      if (b - a >= 0.3) silences.push([Number(a.toFixed(2)), Number(b.toFixed(2))]);
      runStart = null;
    }
  }
  // Loudest 3-second window by mean power.
  const span = Math.min(n, 60);
  let best = -1;
  let bestAt = 0;
  let acc = 0;
  for (let w = 0; w < n; w++) {
    acc += levels[w];
    if (w >= span) acc -= levels[w - span];
    if (w >= span - 1 && acc > best) {
      best = acc;
      bestAt = w - span + 1;
    }
  }
  const active = levels.filter((_, i) => db[i] >= thr);
  const activePower = active.reduce((s, x) => s + x, 0) / Math.max(1, active.length);
  return {
    hasAudio: true,
    silences,
    loudest: n >= span ? { start: Number((bestAt * 0.05).toFixed(2)), end: Number(((bestAt + span) * 0.05).toFixed(2)) } : null,
    rmsDb: Number((10 * Math.log10(activePower || 1e-12)).toFixed(1)),
    peakDb: Number((20 * Math.log10(peak || 1e-6)).toFixed(1)),
    activeRatio: Number((active.length / Math.max(1, n)).toFixed(3)),
    silenceThresholdDb: Number(thr.toFixed(1)),
    energy: downsample(db.map((d) => Math.max(0, (d + 60) / 60)), 200),
    // The full level curve (dB every 50 ms), so the editor can cut at the quietest moment.
    levels: db.map((d) => Math.round(Math.max(-100, d) * 10) / 10),
    levelStepSec: 0.05,
  };
}

// JPEG frames straight from the file (for when a <video> element can't play it).
async function frameGrabber(blob, width, type = 'image/jpeg') {
  const M = await import('./vendor/mediabunny.js');
  const input = new M.Input({ source: new M.BlobSource(blob), formats: M.ALL_FORMATS });
  const track = await input.getPrimaryVideoTrack();
  const base = await track.getFirstTimestamp();
  const dw = await track.getDisplayWidth();
  const dh = await track.getDisplayHeight();
  const w = Math.max(16, Math.round(width));
  const h = Math.max(16, Math.round((w * dh) / dw));
  const sink = new M.CanvasSink(track, { width: w, height: h, fit: 'fill' });
  const grab = async (sec) => {
    const r = await sink.getCanvas(base + sec);
    const c = new OffscreenCanvas(w, h);
    if (r) c.getContext('2d').drawImage(r.canvas, 0, 0, w, h);
    return { blob: await c.convertToBlob({ type, quality: 0.78 }), width: w, height: h };
  };
  grab.close = () => input.dispose();
  return grab;
}

// JPEG frames of a video at the given times (seconds), for Claude to look at.
// Uses a <video> element when the browser can play the file, otherwise decodes directly.
// { type: 'image/png' } keeps every edge exact (for reading small, thin text).
export async function grabFramesAt(asset, secs, width = 384, { type = 'image/jpeg' } = {}) {
  const rec = asset?.blobId ? await get('blobs', asset.blobId) : null;
  if (!rec?.blob || asset.kind !== 'video') return [];
  let v = null;
  try {
    v = await openVideo(rec.blob, asset.title);
  } catch {}
  const grab = v ? async (sec) => {
    await seek(v, sec);
    return grabFrame(v, width, { type });
  } : await frameGrabber(rec.blob, width, type);
  try {
    const out = [];
    for (const sec of secs) out.push({ sec, ...(await grab(Math.max(0, Math.min(sec, (asset.durationSec || sec) - 0.05)))) });
    return out;
  } finally {
    if (v) closeVideo(v);
    else await grab.close?.();
  }
}

/**
 * Measures a recording (cuts, pace, sound). opts.snapTimes: seconds to also keep pictures of
 * from the same pass (returned as result.snaps, not saved), e.g. for the face finder.
 */
export async function analyzeAsset(asset, onProgress = () => {}, { snapTimes = [] } = {}) {
  const blobRec = await get('blobs', asset.blobId);
  if (!blobRec) throw new Error(`The file for “${asset.title}” isn't stored in this browser. Re-import it in the Footage Library.`);
  const blob = blobRec.blob;
  const result = {
    assetId: asset.id,
    createdAt: now(),
    method: 'browser-measurement-v1',
    durationSec: asset.durationSec,
    notes: [],
    evidence: [],
  };
  let cutSnaps = [];
  if (asset.kind === 'video') {
    let v = null;
    let playError = null;
    try {
      v = await openVideo(blob, asset.filename);
    } catch (e) {
      playError = e;
    }
    try {
      onProgress(2, 'Checking every frame for cuts');
      const even = 6;
      const evenTimes = Array.from({ length: even }, (_, i) => (asset.durationSec * (i + 0.5)) / even);
      let cutData = await cutsFromEveryFrame(blob, (f) => onProgress(2 + f * 66, 'Checking every frame for cuts'), [...evenTimes, ...snapTimes]).catch((e) => {
        console.warn('Frame-by-frame decoding failed; sampling instead', e);
        return null;
      });
      if (!cutData) {
        if (!v) throw playError || new Error(`This browser can't read the video in “${asset.title}”.`);
        cutData = await cutsBySeeking(v, asset.durationSec, asset.rate, (f) => onProgress(2 + f * 66, 'Sampling frames for cuts'));
      }
      cutSnaps = cutData.snaps || [];
      const cutTimes = cutData.cuts.map((c) => Number(c.t.toFixed(3)));
      const bounds = [0, ...cutTimes, asset.durationSec];
      const shots = [];
      for (let i = 1; i < bounds.length; i++) shots.push({ start: bounds[i - 1], end: bounds[i] });
      const lens = shots.map((s) => s.end - s.start).sort((a, b) => a - b);
      Object.assign(result, {
        method: 'browser-measurement-v2',
        cuts: cutTimes,
        cutDetails: cutData.cuts.map((c) => ({ t: Number(c.t.toFixed(3)), kind: c.kind, score: c.score })),
        shots,
        shotCount: shots.length,
        avgShotSec: Number((asset.durationSec / shots.length).toFixed(2)),
        medianShotSec: Number(percentile(lens, 0.5).toFixed(2)),
        shortestShotSec: Number(lens[0].toFixed(2)),
        longestShotSec: Number(lens[lens.length - 1].toFixed(2)),
        cutsPerMin: Number(((cutTimes.length / asset.durationSec) * 60).toFixed(1)),
        firstCutSec: cutTimes[0] ?? null,
        sampleStepSec: Number(cutData.step.toFixed(4)),
        frameExact: cutData.frameExact,
        framesChecked: cutData.framesChecked,
        diffCurve: downsample(cutData.scores, 200),
        width: asset.width,
        height: asset.height,
        aspect: asset.width && asset.height ? `${asset.width}:${asset.height}` : null,
      });
      onProgress(70, 'Saving evidence frames');
      const fd = 1 / (fps(asset.rate) || 30);
      const evidenceTimes = cutData.cuts.slice(0, 24).map((c) => ({
        sec: Math.min(asset.durationSec - 0.05, c.t + fd / 2),
        label: `${c.kind === 'cut' ? 'Cut' : c.kind === 'fade' ? 'Fade' : 'Dissolve'} at ${c.t.toFixed(2)}s`,
      }));
      for (const sec of evenTimes) evidenceTimes.push({ sec, label: `Sample at ${sec.toFixed(2)}s` });
      evidenceTimes.sort((a, b) => a.sec - b.sec);
      const old = (await byIndex('frames', 'assetId', asset.id)).filter((f) => f.kind === 'evidence');
      await delMany('frames', old.map((f) => f.id));
      // Pictures the pass already kept are used as they are; only the frames at the cuts
      // (unknown until the pass ended) are fetched by seeking.
      const kept = cutData.snaps || [];
      const keptAt = (sec) => kept.find((x) => Math.abs(x.sec - sec) < 1e-6);
      let grabber = null;
      const grab = async (sec) => {
        const k = keptAt(sec);
        if (k) return k;
        if (v) {
          await seek(v, sec);
          return grabFrame(v, 240);
        }
        grabber ||= await frameGrabber(blob, 240);
        return grabber(sec);
      };
      grab.close = () => grabber?.close?.();
      const frames = [];
      for (const e of evidenceTimes) {
        const g = await grab(e.sec);
        const f = { id: uid('frame'), assetId: asset.id, sec: e.sec, kind: 'evidence', blob: g.blob, width: g.width, height: g.height };
        frames.push(f);
        result.evidence.push({ frameId: f.id, sec: e.sec, label: e.label });
      }
      await grab.close?.();
      await putMany('frames', frames);
      result.notes.push(cutData.sampled
        ? `This browser can't decode the file frame by frame, so frames were sampled every ${cutData.step.toFixed(2)}s and each cut was then narrowed down to its exact frame. Very short shots (under ${cutData.step.toFixed(2)}s) can be missed.`
        : `Every frame (${cutData.framesChecked}) was compared with the one before, so cuts are frame-exact. Flashes are ignored; dissolves and fades are marked at their middle.`);
    } finally {
      if (v) closeVideo(v);
    }
  }
  onProgress(80, 'Measuring audio');
  const audio = await measureAudio(blob);
  Object.assign(result, audio);
  if (audio.note) result.notes.push(audio.note);
  if (audio.hasAudio && !audio.silentTrack) {
    result.notes.push('Audio levels are RMS in dBFS, not LUFS. The render worker measures true loudness.');
  }
  await put('analyses', result);
  // The extra pictures asked for (not saved with the measurements).
  if (snapTimes.length && cutSnaps.length) result.snaps = cutSnaps.filter((x) => snapTimes.some((t) => Math.abs(t - x.sec) < 1e-6));
  if (asset.hasAudio !== audio.hasAudio) {
    await put('assets', { ...asset, hasAudio: audio.hasAudio, updatedAt: now() });
  }
  onProgress(100, 'Done');
  return result;
}
