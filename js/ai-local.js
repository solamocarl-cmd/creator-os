// On-device AI: Whisper transcription and CLIP footage search, run in a background worker.
// Nothing leaves the device; the models download once from Hugging Face.

import { get, put, byIndex, delMany, uid, now } from './db.js';
import { cleanWords } from './words.js';

// Small is the default: on Tagalog and Taglish it gets most words right where base garbles
// them (captions, cuts and retakes all follow the words). About 3–4× slower than base.
export const ASR_MODELS = [
  { id: 'onnx-community/whisper-small_timestamped', label: 'Whisper small · about 250 MB · most accurate (best for Tagalog and Taglish)' },
  { id: 'onnx-community/whisper-base_timestamped', label: 'Whisper base · about 80 MB · faster, less accurate' },
  { id: 'onnx-community/whisper-tiny_timestamped', label: 'Whisper tiny · about 45 MB · faster on phones' },
];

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

export async function transcribeBlob(blob, { model = ASR_MODELS[0].id, language = null } = {}, onProgress = () => {}) {
  onProgress(0.02, 'Reading the sound');
  const audio = await decodeSpeech(blob, (f) => onProgress(0.02 + f * 0.13, 'Reading the sound'));
  const res = await call('transcribe', { audio, model, language }, (p) => {
    onProgress(p.stage === 'download' ? 0.15 + p.fraction * 0.25 : 0.4 + p.fraction * 0.6, p.message);
  }, [audio.buffer]);
  const words = cleanWords(res.words);
  return { words, text: words.map((w) => w.w).join(' '), language: res.language || language || null, detected: res.detected || null };
}

export async function transcribeAsset(asset, { model = ASR_MODELS[0].id, language = null } = {}, onProgress = () => {}) {
  const rec = asset.blobId ? await get('blobs', asset.blobId) : null;
  if (!rec) throw new Error(`The file for “${asset.title}” isn't stored in this browser.`);
  const { words, text, language: heard, detected } = await transcribeBlob(rec.blob, { model, language }, onProgress);
  const t = { assetId: asset.id, model, language: heard, chosen: language || null, detected, text, words, wordCount: words.length, createdAt: now() };
  await put('transcripts', t);
  return t;
}

// ---- CLIP footage search --------------------------------------------------------------

// Downloads the speech model and the footage-search model now, for offline use.
export async function prepareModels(model = ASR_MODELS[0].id, onProgress = () => {}) {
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
