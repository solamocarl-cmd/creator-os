// Background worker for on-device models (transformers.js + ONNX Runtime Web):
// Whisper speech recognition, exact word times (the MMS forced aligner), and CLIP image/text
// embeddings.
// Models download once from Hugging Face and stay in the browser cache.

import { pickLanguage } from '../asr-lang.js';
import { cleanWords } from '../words.js';
import { ALIGN_MODEL, alignSegments, timesFromLogits, mergeTimes, segmentInput, soundEdges } from '../align.js';
import { pipeline, env, AutoProcessor, AutoTokenizer, CLIPVisionModelWithProjection, CLIPTextModelWithProjection, RawImage, AutoModelForCTC, Tensor } from '../vendor/transformers.js';

env.allowLocalModels = false;
env.backends.onnx.wasm.wasmPaths = new URL('../vendor/ort/', import.meta.url).href;

const loaded = new Map();
let busy = Promise.resolve();

function progress(id, label) {
  const files = new Map();
  return (p) => {
    if (p.status === 'progress' && p.total) {
      files.set(p.file, [p.loaded, p.total]);
      let a = 0;
      let b = 0;
      for (const [l, t] of files.values()) {
        a += l;
        b += t;
      }
      self.postMessage({ id, type: 'progress', stage: 'download', fraction: b ? a / b : 0, message: `Downloading ${label} (${Math.round(b / 1e6)} MB, once)` });
    }
  };
}

async function get(key, make) {
  if (!loaded.has(key)) loaded.set(key, make().catch((e) => {
    loaded.delete(key);
    throw e;
  }));
  return loaded.get(key);
}

// 8-bit models: as accurate as 4-bit on English and Tagalog (measured), and much faster here,
// where 4-bit matrix maths is slow. q: 'q4' to ask for 4-bit (a smaller download).
const asrDtype = (q) => (q === 'q4'
  ? { encoder_model: 'q4', decoder_model_merged: 'q4' }
  : { encoder_model: 'q8', decoder_model_merged: 'q8' });
const loadAsr = (id, model, q = null) => get(`asr:${model}:${q || ''}`, () => pipeline('automatic-speech-recognition', model, { dtype: asrDtype(q), device: 'wasm', progress_callback: progress(id, 'the speech model') }));

/**
 * How likely each language is, the way Whisper itself tells: its first guess after the start
 * token, over one 30 s window. (Without this, transformers.js takes no language to mean English
 * and writes everything else out in English.) Returns { code: p } or null.
 */
async function languageOdds(asr, seg) {
  const cfg = asr.model.generation_config || {};
  const langs = cfg.lang_to_id;
  if (!cfg.is_multilingual || !langs) return null;
  const { input_features } = await asr.processor(seg);
  // (The bundled build doesn't export Tensor: the features are one, so use their class.)
  const Tensor = input_features.constructor;
  const start = new Tensor('int64', BigInt64Array.from([BigInt(cfg.decoder_start_token_id)]), [1, 1]);
  const out = await asr.model({ input_features, decoder_input_ids: start });
  const logits = out.logits.data;
  const vocab = out.logits.dims.at(-1);
  const row = logits.subarray(logits.length - vocab);
  const scores = Object.entries(langs).map(([tok, i]) => [tok.replace(/^<\|(.+)\|>$/, '$1'), row[i]]);
  const max = Math.max(...scores.map(([, v]) => v));
  const sum = scores.reduce((a, [, v]) => a + Math.exp(v - max), 0);
  return Object.fromEntries(scores.map(([c, v]) => [c, Math.exp(v - max) / sum]));
}

// The forced aligner (about 320 MB, 8-bit: on the test clips its word times are within 20 ms of
// the full-size model's for 95% of words).
const loadAligner = (id) => get('align', () => AutoModelForCTC.from_pretrained(ALIGN_MODEL, { dtype: 'q8', device: 'wasm', progress_callback: progress(id, 'the word-timing model') }));

/**
 * Lines the words up with the sound: each word's start and end where its letters are heard.
 * Returns { words, aligned } (how many words it timed), or Whisper's times with a reason if
 * the model can't be loaded (offline before it was downloaded).
 */
async function alignWords(id, audio, words) {
  const sr = 16000;
  const total = audio.length / sr;
  let model;
  try {
    model = await loadAligner(id);
  } catch (e) {
    return { words, aligned: 0, alignError: e?.message || String(e) };
  }
  const times = words.map(() => null);
  const segs = alignSegments(words, total);
  // Out of memory or any other failure part way: the words keep Whisper's times.
  try {
    await alignAll(id, model, audio, words, segs, times, total);
  } catch (e) {
    return { words, aligned: 0, alignError: e?.message || String(e) };
  }
  const out = mergeTimes(words, times);
  const aligned = out.filter((w) => w.a).length;
  return { words: soundEdges(out, audio).map(({ w, s, e }) => ({ w, s, e })), aligned };
}

async function alignAll(id, model, audio, words, segs, times, total) {
  const sr = 16000;
  for (let k = 0; k < segs.length; k++) {
    const seg = segs[k];
    const x = segmentInput(audio, seg);
    if (x.length < sr * 0.1) continue;
    const { logits } = await model({ input_values: new Tensor('float32', x, [1, x.length]) });
    const [, T, V] = logits.dims;
    const span = { ...seg, to: seg.from + x.length / sr };
    timesFromLogits(words.slice(seg.first, seg.last + 1), span, logits.data, T, V).forEach((t, j) => {
      times[seg.first + j] = t;
    });
    logits.dispose?.();
    self.postMessage({ id, type: 'progress', stage: 'align', fraction: (k + 1) / segs.length, message: `Lining up every word with your voice (${Math.round(seg.to)} of ${Math.round(total)} s)` });
  }
}

// Exact times for words already written (a transcript from before, with any words you fixed).
async function align(id, { audio, words }) {
  return alignWords(id, audio, cleanWords(words));
}

async function transcribe(id, { audio, model, language, q = null, exact = true }) {
  const asr = await loadAsr(id, model, q);
  const sr = 16000;
  const total = audio.length / sr;
  let detected = null;
  if (!language || language === 'tagalog' || language === 'taglish') {
    self.postMessage({ id, type: 'progress', stage: 'run', fraction: 0, message: 'Hearing which language you speak' });
    // The start, and for a long video its middle and end too (Taglish can start in English).
    const at = total > 75 ? [0, total / 2 - 15, total - 30] : [0];
    const odds = [];
    for (const t of at) {
      const o = await languageOdds(asr, audio.subarray(Math.floor(Math.max(0, t) * sr), Math.floor(Math.min(total, Math.max(0, t) + 30) * sr))).catch(() => null);
      if (o) odds.push(o);
    }
    detected = pickLanguage(odds, language);
    language = detected.code;
  }
  self.postMessage({ id, type: 'progress', stage: 'run', fraction: 0, message: 'Transcribing' });
  const words = [];
  // Whisper hears 30 s at a time. Each window starts where the last whole word of the one before
  // ended, so no word falls between two windows (fixed overlapping windows lost whole sentences
  // at the seams). A window keeps the words that end by 28.5 s; the rest are heard again whole.
  const WIN = 30;
  const KEEP = 28.5;
  // Whether someone still speaks after `from` (s): a tenth of it louder than a quiet room.
  const speechAfter = (from) => {
    const a = audio.subarray(Math.floor(from * sr));
    const n = Math.floor(sr * 0.05);
    let loud = 0;
    let frames = 0;
    for (let i = 0; i + n <= a.length; i += n) {
      let e = 0;
      for (let j = i; j < i + n; j++) e += a[j] * a[j];
      if (Math.sqrt(e / n) > 0.02) loud++;
      frames++;
    }
    return frames >= 20 && loud / frames > 0.1;
  };
  for (let start = 0; start < total;) {
    const seg = audio.subarray(Math.floor(start * sr), Math.min(audio.length, Math.floor((start + WIN) * sr)));
    if (seg.length < sr * 0.3) break;
    const out = await asr(seg, { return_timestamps: 'word', language: language || null, task: 'transcribe' });
    const last = start + WIN >= total;
    let end = 0;
    let kept = 0;
    for (const c of out.chunks || []) {
      const [s, e0] = c.timestamp;
      const e = e0 ?? s + 0.2;
      if (!last && e > KEEP) break;
      words.push({ w: c.text.trim(), s: start + s, e: start + e });
      end = e;
      kept++;
    }
    self.postMessage({ id, type: 'progress', stage: 'run', fraction: Math.min(1, (start + (last ? WIN : Math.max(1, end))) / total), message: `Transcribing ${Math.min(Math.round(start + WIN), Math.round(total))} of ${Math.round(total)} s` });
    // Whisper sometimes stops before the end of the last window: if there is still speech after
    // the last word it wrote, it listens again from there (a lost last sentence, before).
    if (last && !(kept && speechAfter(start + end + 0.3))) break;
    start += kept ? Math.max(1, end) : KEEP;
  }
  let heard = cleanWords(words);
  let timing = { aligned: 0 };
  if (exact && heard.length) {
    self.postMessage({ id, type: 'progress', stage: 'align', fraction: 0, message: 'Lining up every word with your voice' });
    timing = await alignWords(id, audio, heard);
    heard = timing.words;
  }
  return { words: heard, text: heard.map((w) => w.w).join(' '), language: language || null, detected, aligned: timing.aligned, alignError: timing.alignError || null };
}

const CLIP_MODEL = 'Xenova/clip-vit-base-patch32';

async function clipParts(id) {
  return get('clip', async () => {
    const cb = progress(id, 'the footage-search model');
    const [processor, tokenizer, vision, text] = await Promise.all([
      AutoProcessor.from_pretrained(CLIP_MODEL, { progress_callback: cb }),
      AutoTokenizer.from_pretrained(CLIP_MODEL, { progress_callback: cb }),
      CLIPVisionModelWithProjection.from_pretrained(CLIP_MODEL, { dtype: 'q8', device: 'wasm', progress_callback: cb }),
      CLIPTextModelWithProjection.from_pretrained(CLIP_MODEL, { dtype: 'q8', device: 'wasm', progress_callback: cb }),
    ]);
    return { processor, tokenizer, vision, text };
  });
}

const unit = (data) => {
  let n = 0;
  for (const v of data) n += v * v;
  n = Math.sqrt(n) || 1;
  return Array.from(data, (v) => v / n);
};

async function embedImages(id, { images }) {
  const m = await clipParts(id);
  const out = [];
  for (let i = 0; i < images.length; i++) {
    const img = await RawImage.fromBlob(images[i]);
    const inputs = await m.processor(img);
    const { image_embeds } = await m.vision(inputs);
    out.push(unit(image_embeds.data));
    self.postMessage({ id, type: 'progress', stage: 'run', fraction: (i + 1) / images.length, message: `Looking at frame ${i + 1} of ${images.length}` });
  }
  return { vectors: out, model: CLIP_MODEL };
}

async function embedTexts(id, { texts }) {
  const m = await clipParts(id);
  const inputs = m.tokenizer(texts, { padding: true, truncation: true });
  const { text_embeds } = await m.text(inputs);
  const dim = text_embeds.dims[1];
  const vectors = [];
  for (let i = 0; i < texts.length; i++) vectors.push(unit(text_embeds.data.subarray(i * dim, (i + 1) * dim)));
  return { vectors, model: CLIP_MODEL };
}

// Downloads the models now (and keeps them), so transcription and footage search work
// offline later. Loads them too, which proves the download is whole.
async function prepare(id, { model }) {
  if (model) await loadAsr(id, model);
  await loadAligner(id);
  await clipParts(id);
  return { ok: true };
}

const handlers = { transcribe, align, embedImages, embedTexts, prepare };

self.onmessage = (e) => {
  const { id, op, args } = e.data;
  // One job at a time keeps memory predictable on phones.
  busy = busy.then(async () => {
    try {
      const result = await handlers[op](id, args);
      self.postMessage({ id, type: 'done', result });
    } catch (err) {
      self.postMessage({ id, type: 'error', message: err?.message || String(err) });
    }
  });
};
