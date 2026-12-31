// On-device AI: Whisper transcription and CLIP footage search, run in a background worker.
// Nothing leaves the device; the models download once from Hugging Face.

import { get, put, byIndex, delMany, uid, now } from './db.js';
import { getMeta, setMeta } from './store.js';
import { cleanWords } from './words.js';

// Large turbo is the default. Measured on Filipino speech (Google's FLEURS) and Filipino-accented
// English: about 12% of words wrong, against 30% for small (which wrote "wala you win" for
// "so whether you win"). Captions, cuts and retakes all follow the words.
export const ASR_BEST = 'onnx-community/whisper-large-v3-turbo_timestamped';
export const ASR_LIGHT = 'onnx-community/whisper-small_timestamped';
export const ASR_MODELS = [
  { id: ASR_BEST, label: 'Whisper large turbo · about 1.1 GB, once · most accurate (English, Tagalog, Taglish), slower' },
  { id: ASR_LIGHT, label: 'Whisper small · about 250 MB · about 4× faster, gets more words wrong (accented English, Tagalog)' },
  { id: 'onnx-community/whisper-base_timestamped', label: 'Whisper base · about 80 MB · faster, less accurate' },
  { id: 'onnx-community/whisper-tiny_timestamped', label: 'Whisper tiny · about 45 MB · faster on phones' },
];

// The transcription version: transcripts from before it (the small model, windows that could
// drop a sentence at a seam) are heard again the next time a video is made.
export const ASR_V = 2;

/** The speech model to use: the one chosen in Settings, with the old default moved up once. */
// A computer (not a phone or tablet) with the memory for the large model (about 1.1 GB).
export function bigDevice(nav = globalThis.navigator) {
  if (!nav) return true;
  const mobile = nav.userAgentData?.mobile ?? /Android|iPhone|iPad|iPod|Mobile/i.test(nav.userAgent || '');
  return !mobile && (nav.deviceMemory ?? 8) >= 6;
}

/** The speech model to use: the one you chose, else the large one on a computer, small on a phone. */
export async function asrModel() {
  const saved = await getMeta('asrModel', null);
  const best = bigDevice() ? ASR_BEST : ASR_LIGHT;
  // Had the old default (small) on a computer: moved up once (you can choose small again).
  if (saved === ASR_LIGHT && best === ASR_BEST && !(await getMeta('asrModelMoved', false))) {
    await setMeta('asrModelMoved', true);
    await setMeta('asrModel', ASR_BEST);
    return ASR_BEST;
  }
  return ASR_MODELS.some((m) => m.id === saved) ? saved : best;
}

// The word-timing version: transcripts without it have Whisper's own word times (typically
// 150 ms late, up to 1.5 s) and are lined up with the sound the next time a video is made
// (quick: the words, and any you fixed, stay as they are).
export const ALIGN_V = 1;

/** Whether a saved transcript's words still have Whisper's own times (not lined up with the sound). */
export function untimedTranscript(t) {
  return !!t?.words?.length && !(t.exact >= ALIGN_V);
}

/** Whether a saved transcript is from the older, less accurate transcription (and nobody fixed it since). */
export function staleTranscript(t) {
  return !!t?.words?.length && !(t.asrV >= ASR_V) && !t.checked && !t.fixed;
}

let worker = null;
let seq = 0;
const pending = new Map();

function aiWorker() {
  if (worker) return worker;
  worker = new Worker(new URL('./workers/ai-worker.js', import.meta.url), { type: 'module' });
  worker.onmessage = (e) => {
    const { id, type } = e.data;
    const p = pending.get(id);
    if (!p) return;
    if (type === 'progress') p.onProgress(e.data);
    else {
      pending.delete(id);
      if (type === 'done') p.resolve(e.data.result);
      else p.reject(new Error(e.data.message));
    }
  };
  worker.onerror = (e) => {
    for (const p of pending.values()) p.reject(new Error(e.message || 'The AI worker stopped.'));
    pending.clear();
    worker = null;
  };
  return worker;
}

function call(op, args, onProgress = () => {}, transfer = []) {
  return new Promise((resolve, reject) => {
    const id = ++seq;
    pending.set(id, { resolve, reject, onProgress });
    aiWorker().postMessage({ id, op, args }, transfer);
  });
}

// Decode a file's sound to 16 kHz mono, a chunk at a time so long files fit in memory.
export async function decodeSpeech(blob, onProgress = () => {}) {
  const { Input, BlobSource, ALL_FORMATS, AudioBufferSink } = await import('./vendor/mediabunny.js');
  const input = new Input({ source: new BlobSource(blob), formats: ALL_FORMATS });
  try {
    const track = await input.getPrimaryAudioTrack();
    if (!track) throw new Error('This file has no sound to transcribe.');
    if (!(await track.canDecode())) throw new Error("This browser can't decode this file's sound.");
    const total = await input.computeDuration();
    const parts = [];
    let pend = [];
    let pendLen = 0;
    let sr = 0;
    const flush = async () => {
      if (!pendLen) return;
      const buf = new AudioBuffer({ length: pendLen, sampleRate: sr, numberOfChannels: 1 });
      const ch = buf.getChannelData(0);
      let o = 0;
      for (const p of pend) {
        ch.set(p, o);
        o += p.length;
      }
      const ctx = new OfflineAudioContext(1, Math.max(1, Math.ceil((pendLen * 16000) / sr)), 16000);
      const node = new AudioBufferSourceNode(ctx, { buffer: buf });
      node.connect(ctx.destination);
      node.start();
      parts.push((await ctx.startRendering()).getChannelData(0));
      pend = [];
      pendLen = 0;
    };
    for await (const w of new AudioBufferSink(track).buffers()) {
      const b = w.buffer;
      sr = b.sampleRate;
      const mono = new Float32Array(b.length);
      for (let c = 0; c < b.numberOfChannels; c++) {
        const d = b.getChannelData(c);
        for (let i = 0; i < d.length; i++) mono[i] += d[i] / b.numberOfChannels;
      }
      pend.push(mono);
      pendLen += mono.length;
      if (pendLen >= sr * 20) {
        await flush();
        onProgress(Math.min(1, w.timestamp / total));
      }
    }
    await flush();
    const len = parts.reduce((s, p) => s + p.length, 0);
    const out = new Float32Array(len);
    let o = 0;
    for (const p of parts) {
      out.set(p, o);
      o += p.length;
    }
    return out;
  } finally {
    input.dispose();
  }
}

export async function getTranscript(assetId) {
  return assetId ? get('transcripts', assetId) : null;
}

export async function transcriptsFor(assetIds) {
  const m = new Map();
  for (const id of new Set(assetIds)) {
    const t = await getTranscript(id);
    if (t?.words?.length) m.set(id, t.words);
  }
  return m;
}

// Progress over the steps of a transcription: reading the sound, downloading the speech model,
// hearing the words, then (downloading the word-timing model and) lining them up.
function stepProgress(onProgress) {
  let heard = false;
  return (p) => {
    if (p.stage !== 'download') heard = true;
    const f = p.stage === 'download' ? (heard ? 0.9 + p.fraction * 0.04 : 0.15 + p.fraction * 0.25)
      : p.stage === 'align' ? 0.94 + p.fraction * 0.06
        : 0.4 + p.fraction * 0.5;
    onProgress(f, p.message);
  };
}

export async function transcribeBlob(blob, { model = ASR_BEST, language = null, q = null, exact = true } = {}, onProgress = () => {}) {
  onProgress(0.02, 'Reading the sound');
  const audio = await decodeSpeech(blob, (f) => onProgress(0.02 + f * 0.13, 'Reading the sound'));
  const run = (m, a) => call('transcribe', { audio: a, model: m, language, q, exact }, stepProgress(onProgress), [a.buffer]);
  let res;
  let used = model;
  let note = null;
  try {
    res = await run(model, model === ASR_LIGHT ? audio : audio.slice());
  } catch (e) {
    // A phone without the memory for the large model: the lighter one instead, said so.
    if (model === ASR_LIGHT || !/memory|alloc|abort|stopped|worker|wasm/i.test(e.message || '')) throw e;
    if (worker) worker.terminate();
    worker = null;
    used = ASR_LIGHT;
    note = 'This device ran out of memory for the large speech model, so the lighter one was used (more Tagalog words may be wrong). Check the captions.';
    res = await run(ASR_LIGHT, audio);
  }
  const words = cleanWords(res.words);
  if (exact && !res.aligned && res.alignError) note = [note, `Word times are Whisper's own this time (the word-timing model didn't load: ${res.alignError}).`].filter(Boolean).join(' ');
  return { words, text: words.map((w) => w.w).join(' '), language: res.language || language || null, detected: res.detected || null, model: used, note, aligned: res.aligned || 0 };
}

/**
 * Lines a saved transcript up with the sound (its words, and any you fixed, stay). Much quicker
 * than transcribing again. Returns the saved transcript.
 */
export async function timeTranscript(asset, onProgress = () => {}) {
  const t = await get('transcripts', asset.id);
  if (!t?.words?.length) return t;
  const rec = asset.blobId ? await get('blobs', asset.blobId) : null;
  if (!rec) throw new Error(`The file for “${asset.title}” isn't stored in this browser.`);
  onProgress(0.02, 'Reading the sound');
  const audio = await decodeSpeech(rec.blob, (f) => onProgress(0.02 + f * 0.13, 'Reading the sound'));
  const res = await call('align', { audio, words: t.words }, (p) => onProgress(p.stage === 'download' ? 0.15 + p.fraction * 0.35 : 0.5 + p.fraction * 0.5, p.message), [audio.buffer]);
  if (!res.aligned) throw new Error(res.alignError || 'No word could be lined up with the sound.');
  const words = cleanWords(res.words);
  const next = { ...t, words, text: words.map((w) => w.w).join(' '), wordCount: words.length, exact: ALIGN_V, aligned: res.aligned, timedAt: now() };
  await put('transcripts', next);
  return next;
}

export async function transcribeAsset(asset, { model = ASR_BEST, language = null } = {}, onProgress = () => {}) {
  const rec = asset.blobId ? await get('blobs', asset.blobId) : null;
  if (!rec) throw new Error(`The file for “${asset.title}” isn't stored in this browser.`);
  const { words, text, language: heard, detected, model: used, note, aligned } = await transcribeBlob(rec.blob, { model, language }, onProgress);
  const t = { assetId: asset.id, model: used, asrV: ASR_V, language: heard, chosen: language || null, detected, text, words, wordCount: words.length, createdAt: now(), ...(aligned ? { exact: ALIGN_V, aligned } : {}), ...(note ? { note } : {}) };
  await put('transcripts', t);
  return t;
}

// ---- CLIP footage search --------------------------------------------------------------

// Downloads the speech model, the word-timing model and the footage-search model now, for offline use.
export async function prepareModels(model = ASR_BEST, onProgress = () => {}) {
  return call('prepare', { model }, onProgress);
}

export async function embedTexts(texts, onProgress) {
  if (!texts.length) return [];
  return (await call('embedTexts', { texts }, onProgress)).vectors;
}

export async function embedImages(blobs, onProgress) {
  if (!blobs.length) return [];
  return (await call('embedImages', { images: blobs }, onProgress)).vectors;
}

// One vector per sampled frame of a B-roll clip (its thumbnails and measured shots).
export async function indexAssetFrames(asset, onProgress = () => {}) {
  const frames = (await byIndex('frames', 'assetId', asset.id)).filter((f) => f.blob).sort((a, b) => a.sec - b.sec);
  if (!frames.length) throw new Error(`“${asset.title}” has no saved frames to look at. Re-import it.`);
  const { vectors, model } = await call('embedImages', { images: frames.map((f) => f.blob) }, (p) => onProgress(p.fraction, p.message));
  const old = await byIndex('embeddings', 'assetId', asset.id);
  await delMany('embeddings', old.map((e) => e.id));
  for (let i = 0; i < frames.length; i++) await put('embeddings', { id: uid('emb'), assetId: asset.id, frameId: frames[i].id, sec: frames[i].sec, model, vector: vectors[i], createdAt: now() });
  return vectors.length;
}

export async function assetEmbeddings() {
  const { all } = await import('./db.js');
  const m = new Map();
  for (const e of await all('embeddings')) {
    if (!m.has(e.assetId)) m.set(e.assetId, []);
    m.get(e.assetId).push(e);
  }
  return m;
}
