// Media import and measurement in the browser. Everything here is measured from the
// file itself: metadata, sampled frames, frame differences, and decoded audio levels.

import { put, putMany, uid, now, get, byIndex, del, delMany, revokeBlobUrl } from './db.js';
import { snapRate, makeRate } from './time.js';
import { probeFile } from './probe.js';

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

export async function grabFrame(v, width) {
  const ratio = v.videoHeight / v.videoWidth || 9 / 16;
  const w = Math.max(16, Math.round(width));
  const hgt = Math.max(16, Math.round(w * ratio));
  const c = document.createElement('canvas');
  c.width = w;
  c.height = hgt;
  c.getContext('2d').drawImage(v, 0, 0, w, hgt);
  const blob = await new Promise((r) => c.toBlob(r, 'image/jpeg', 0.78));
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
export async function importFile(file, { role = 'broll', title, tags = [], description = '' } = {}, onProgress = () => {}) {
  const kind = isAudioFile(file) ? 'audio' : 'video';
  const id = uid('asset');
  const blobId = uid('blob');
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
  const probe = await probeFile(file).catch(() => null);
  if (probe) {
    asset.container = probe.container;
    asset.hasAudio = probe.hasAudio;
    asset.audioCodec = probe.audioCodec;
    if (probe.video) Object.assign(asset, { codec: probe.video.codec, rotation: probe.video.rotation });
  }
  const pr = probe?.video?.rate;
  let v;
  try {
    v = await openVideo(file, file.name);
  } catch (e) {
    // The browser can't play it (for example HEVC on some desktops). Keep the file anyway
    // when the container is readable: the render worker can still use it.
    if (!probe?.video) throw e;
    Object.assign(asset, {
      durationSec: probe.durationSec,
      width: probe.video.width,
      height: probe.video.height,
      rate: pr?.rate || makeRate(30),
      rateEstimated: !pr?.exact,
      rateUnknown: !pr,
      rateSource: pr ? 'container' : 'unknown',
      variableRate: !!pr?.variable,
      previewUnsupported: true,
    });
    await put('blobs', { id: blobId, blob: file });
    await put('assets', asset);
    onProgress(100, 'Saved without preview');
    return asset;
  }
  try {
    asset.durationSec = v.duration;
    asset.width = v.videoWidth;
    asset.height = v.videoHeight;
    if (pr) {
      Object.assign(asset, { rate: pr.rate, rateEstimated: !pr.exact, rateUnknown: false, rateSource: 'container', variableRate: pr.variable });
    } else {
      onProgress(25, 'Estimating frame rate');
      const est = await estimateRate(v).catch(() => null);
      asset.rate = est?.rate || makeRate(30);
      asset.rateEstimated = true;
      asset.rateUnknown = !est;
      asset.rateSource = est ? 'playback' : 'unknown';
      asset.variableRate = !!est?.variable;
    }
    onProgress(55, 'Saving thumbnails');
    const frames = [];
    for (const [i, frac] of [0.1, 0.5, 0.9].entries()) {
      const sec = asset.durationSec * frac;
      await seek(v, sec);
      const g = await grabFrame(v, 320);
      frames.push({ id: uid('frame'), assetId: id, sec, kind: 'thumb', blob: g.blob, width: g.width, height: g.height, order: i });
    }
    asset.thumbFrameId = frames[1].id;
    await put('blobs', { id: blobId, blob: file });
    await putMany('frames', frames);
    await put('assets', asset);
    onProgress(100, 'Done');
    return asset;
  } finally {
    closeVideo(v);
  }
}

// Thumbnails are device-local (they aren't synced), so a file downloaded by sync gets
// new ones here. Returns the updated asset, or the same asset if the file can't be read.
export async function rebuildThumbnails(asset) {
  if (!asset.blobId || asset.kind === 'audio' || asset.previewUnsupported) return asset;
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

// Cut detection from frame differences on a small grid.
async function measureCuts(v, durationSec, onProgress) {
  const step = Math.max(0.2, durationSec / 400);
  const W = 32;
  const H = 18;
  const c = document.createElement('canvas');
  c.width = W;
  c.height = H;
  const ctx = c.getContext('2d', { willReadFrequently: true });
  let prev = null;
  const diffs = [];
  const times = [];
  const total = Math.floor(durationSec / step);
  for (let i = 0; i <= total; i++) {
    const t = Math.min(durationSec - 0.01, i * step);
    await seek(v, t);
    ctx.drawImage(v, 0, 0, W, H);
    const px = ctx.getImageData(0, 0, W, H).data;
    if (prev) {
      let sum = 0;
      for (let k = 0; k < px.length; k += 4) {
        sum += Math.abs(px[k] - prev[k]) + Math.abs(px[k + 1] - prev[k + 1]) + Math.abs(px[k + 2] - prev[k + 2]);
      }
      diffs.push(sum / ((px.length / 4) * 3 * 255));
      times.push(t);
    }
    prev = px;
    if (i % 5 === 0) onProgress(i / total);
  }
  const sorted = [...diffs].sort((a, b) => a - b);
  const med = percentile(sorted, 0.5);
  const mad = percentile([...diffs.map((d) => Math.abs(d - med))].sort((a, b) => a - b), 0.5);
  const threshold = Math.max(0.09, med + 8 * mad);
  const cuts = [];
  for (let i = 0; i < diffs.length; i++) {
    const isPeak = diffs[i] > threshold && (i === 0 || diffs[i] >= diffs[i - 1]) && (i === diffs.length - 1 || diffs[i] >= diffs[i + 1]);
    if (!isPeak) continue;
    // The cut happened between the previous sample and this one.
    const at = times[i] - step / 2;
    if (!cuts.length || at - cuts[cuts.length - 1] > 0.3) cuts.push(Number(at.toFixed(3)));
  }
  return { cuts, step, threshold, diffs: downsample(diffs, 200) };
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
  };
}

export async function analyzeAsset(asset, onProgress = () => {}) {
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
  if (asset.kind === 'video') {
    const v = await openVideo(blob, asset.filename);
    try {
      onProgress(2, 'Sampling frames for cuts');
      const cutData = await measureCuts(v, asset.durationSec, (f) => onProgress(2 + f * 68, 'Sampling frames for cuts'));
      const bounds = [0, ...cutData.cuts, asset.durationSec];
      const shots = [];
      for (let i = 1; i < bounds.length; i++) shots.push({ start: bounds[i - 1], end: bounds[i] });
      const lens = shots.map((s) => s.end - s.start).sort((a, b) => a - b);
      Object.assign(result, {
        cuts: cutData.cuts,
        shots,
        shotCount: shots.length,
        avgShotSec: Number((asset.durationSec / shots.length).toFixed(2)),
        medianShotSec: Number(percentile(lens, 0.5).toFixed(2)),
        shortestShotSec: Number(lens[0].toFixed(2)),
        longestShotSec: Number(lens[lens.length - 1].toFixed(2)),
        cutsPerMin: Number(((cutData.cuts.length / asset.durationSec) * 60).toFixed(1)),
        firstCutSec: cutData.cuts[0] ?? null,
        sampleStepSec: Number(cutData.step.toFixed(3)),
        diffCurve: cutData.diffs,
        width: asset.width,
        height: asset.height,
        aspect: asset.width && asset.height ? `${asset.width}:${asset.height}` : null,
      });
      onProgress(72, 'Saving evidence frames');
      const evidenceTimes = [
        ...cutData.cuts.slice(0, 24).map((t) => ({ sec: Math.min(asset.durationSec - 0.05, t + cutData.step / 2 + 0.02), label: `Cut at ${t.toFixed(2)}s` })),
      ];
      const even = 6;
      for (let i = 0; i < even; i++) {
        const sec = (asset.durationSec * (i + 0.5)) / even;
        evidenceTimes.push({ sec, label: `Sample at ${sec.toFixed(2)}s` });
      }
      evidenceTimes.sort((a, b) => a.sec - b.sec);
      const old = (await byIndex('frames', 'assetId', asset.id)).filter((f) => f.kind === 'evidence');
      await delMany('frames', old.map((f) => f.id));
      const frames = [];
      for (const e of evidenceTimes) {
        await seek(v, e.sec);
        const g = await grabFrame(v, 240);
        const f = { id: uid('frame'), assetId: asset.id, sec: e.sec, kind: 'evidence', blob: g.blob, width: g.width, height: g.height };
        frames.push(f);
        result.evidence.push({ frameId: f.id, sec: e.sec, label: e.label });
      }
      await putMany('frames', frames);
    } finally {
      closeVideo(v);
    }
    result.notes.push(`Cuts are found by comparing frames every ${result.sampleStepSec}s. Dissolves and very fast motion can be missed or miscounted.`);
  }
  onProgress(80, 'Measuring audio');
  const audio = await measureAudio(blob);
  Object.assign(result, audio);
  if (audio.note) result.notes.push(audio.note);
  if (audio.hasAudio && !audio.silentTrack) {
    result.notes.push('Audio levels are RMS in dBFS, not LUFS. The render worker measures true loudness.');
  }
  await put('analyses', result);
  if (asset.hasAudio !== audio.hasAudio) {
    await put('assets', { ...asset, hasAudio: audio.hasAudio, updatedAt: now() });
  }
  onProgress(100, 'Done');
  return result;
}
