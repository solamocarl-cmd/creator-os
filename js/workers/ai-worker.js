// Background worker for on-device models (transformers.js + ONNX Runtime Web):
// Whisper speech recognition with word timestamps, and CLIP image/text embeddings.
// Models download once from Hugging Face and stay in the browser cache.

import { pipeline, env, AutoProcessor, AutoTokenizer, CLIPVisionModelWithProjection, CLIPTextModelWithProjection, RawImage } from '../vendor/transformers.js';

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

const ASR_DTYPE = { encoder_model: 'q8', decoder_model_merged: 'q8' };

/**
 * Which language is spoken, the way Whisper itself tells: its first guess after the start
 * token, over the first 30 s. (Without this, transformers.js takes no language to mean English
 * and writes everything else out in English.) Returns { code, p } or null.
 */
async function detectLanguage(asr, audio) {
  const cfg = asr.model.generation_config || {};
  const langs = cfg.lang_to_id;
  if (!cfg.is_multilingual || !langs) return null;
  const seg = audio.subarray(0, Math.min(audio.length, 30 * 16000));
  const { input_features } = await asr.processor(seg);
  // (The bundled build doesn't export Tensor: the features are one, so use their class.)
  const Tensor = input_features.constructor;
  const start = new Tensor('int64', BigInt64Array.from([BigInt(cfg.decoder_start_token_id)]), [1, 1]);
  const out = await asr.model({ input_features, decoder_input_ids: start });
  const logits = out.logits.data;
  const vocab = out.logits.dims.at(-1);
  const row = logits.subarray(logits.length - vocab);
  let best = null;
  let sum = 0;
  const scores = Object.entries(langs).map(([tok, i]) => [tok, row[i]]);
  const max = Math.max(...scores.map(([, v]) => v));
  for (const [tok, v] of scores) {
    const e = Math.exp(v - max);
    sum += e;
    if (!best || v > best.v) best = { tok, v, e };
  }
  return { code: best.tok.replace(/^<\|(.+)\|>$/, '$1'), p: Math.round((best.e / sum) * 100) / 100 };
}

async function transcribe(id, { audio, model, language }) {
  const asr = await get(`asr:${model}`, () => pipeline('automatic-speech-recognition', model, { dtype: ASR_DTYPE, device: 'wasm', progress_callback: progress(id, 'the speech model') }));
  let detected = null;
  if (!language) {
    self.postMessage({ id, type: 'progress', stage: 'run', fraction: 0, message: 'Hearing which language you speak' });
    detected = await detectLanguage(asr, audio).catch(() => null);
    if (detected) language = detected.code;
  }
  self.postMessage({ id, type: 'progress', stage: 'run', fraction: 0, message: 'Transcribing' });
  const chunkSec = 30;
  const sr = 16000;
  const words = [];
  const texts = [];
  // Whisper reads 30 s windows. We feed overlapping windows ourselves so progress is
  // visible, and keep each window's words that start inside its own (non-overlap) span.
  const step = chunkSec - 4;
  const total = audio.length / sr;
  for (let start = 0; start < total; start += step) {
    const seg = audio.subarray(Math.floor(start * sr), Math.min(audio.length, Math.floor((start + chunkSec) * sr)));
    if (seg.length < sr * 0.3) break;
    const out = await asr(seg, { return_timestamps: 'word', language: language || null, task: 'transcribe' });
    const keepFrom = start === 0 ? 0 : 2;
    const keepTo = start + chunkSec >= total ? Infinity : step + 2;
    for (const c of out.chunks || []) {
      const [s, e] = c.timestamp;
      if (s < keepFrom || s >= keepTo) continue;
      words.push({ w: c.text.trim(), s: start + s, e: start + (e ?? s + 0.2) });
    }
    texts.push(out.text);
    self.postMessage({ id, type: 'progress', stage: 'run', fraction: Math.min(1, (start + chunkSec) / total), message: `Transcribing ${Math.min(Math.round(start + chunkSec), Math.round(total))} of ${Math.round(total)} s` });
  }
  return { words: words.filter((w) => w.w), text: words.map((w) => w.w).join(' '), language: language || null, detected };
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
  if (model) await get(`asr:${model}`, () => pipeline('automatic-speech-recognition', model, { dtype: ASR_DTYPE, device: 'wasm', progress_callback: progress(id, 'the speech model') }));
  await clipParts(id);
  return { ok: true };
}

const handlers = { transcribe, embedImages, embedTexts, prepare };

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
