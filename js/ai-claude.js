// Claude as creative director, with your own Anthropic API key. Claude reads what the app
// measured (shot lengths, pauses, loudness, evidence frames, transcripts) and answers in
// a fixed JSON shape, so every claim points back to evidence you can check. The key is
// kept in this browser's secrets store: never exported, backed up or synced.

import Anthropic from './vendor/anthropic.js';
import { get, put, del, now } from './db.js';
import { getMeta } from './store.js';
import { formatSeconds } from './time.js';
import { sentences } from './words.js';

export const CLAUDE_MODELS = [
  ['claude-opus-5-5', 'Claude Opus 5.5 (best results)'],
  ['claude-sonnet-5-5', 'Claude Sonnet 5.5 (lower cost)'],
  ['claude-haiku-5-5', 'Claude Haiku 5.5 (lowest cost)'],
];

export const DNA_KEYS = ['targetLengthSec', 'pacing', 'hookStrategy', 'hookSeconds', 'trimSilence', 'punchIns', 'brollEverySec', 'brollLengthSec', 'titleCard', 'musicBed'];

export async function hasClaudeKey() {
  return !!(await get('secrets', 'anthropicKey'))?.value;
}
export async function setClaudeKey(value) {
  const v = String(value || '').trim();
  if (!v) return del('secrets', 'anthropicKey');
  await put('secrets', { key: 'anthropicKey', value: v, savedAt: now() });
}

async function client() {
  const rec = await get('secrets', 'anthropicKey');
  if (!rec?.value) throw new Error('Add your Anthropic API key in Settings to use Claude.');
  // Calls go straight from this browser to Anthropic. The key never touches another server.
  return new Anthropic({ apiKey: rec.value, dangerouslyAllowBrowser: true, maxRetries: 2 });
}

function friendly(e) {
  if (e instanceof Anthropic.AuthenticationError) return new Error('Anthropic rejected the API key. Check it in Settings.');
  if (e instanceof Anthropic.PermissionDeniedError) return new Error('This API key is not allowed to use that model. Pick another model in Settings.');
  if (e instanceof Anthropic.RateLimitError) return new Error('Claude is rate-limited right now. Try again in a minute.');
  if (e instanceof Anthropic.BadRequestError) return new Error(`Claude could not take this request: ${e.message}`);
  if (e instanceof Anthropic.APIConnectionError) return new Error("Couldn't reach Anthropic. Check your connection.");
  if (e instanceof Anthropic.APIError) return new Error(`Anthropic error ${e.status ?? ''}: ${e.message}`);
  return e;
}

// Checks the key and model without spending tokens (reads the model's details).
export async function testClaudeKey() {
  const c = await client();
  const model = await getMeta('claudeModel', CLAUDE_MODELS[0][0]);
  try {
    const m = await c.models.retrieve(model);
    return m.display_name || m.id;
  } catch (e) {
    if (e instanceof Anthropic.NotFoundError) throw new Error(`This key can't use ${model}. Pick another model.`);
    throw friendly(e);
  }
}

// One structured request. Returns { data, model, usage }.
export async function askClaude({ system, content, schema, effort = 'medium' }) {
  const c = await client();
  const model = await getMeta('claudeModel', CLAUDE_MODELS[0][0]);
  const req = {
    model,
    max_tokens: 16000,
    system,
    thinking: { type: 'adaptive' },
    output_config: { effort, format: { type: 'json_schema', schema } },
    messages: [{ role: 'user', content }],
  };
  // If a safety check declines, the API retries on a suitable fallback model in the same call.
  if (model !== 'claude-haiku-5-5') {
    req.betas = ['server-side-fallback-2026-07-01'];
    req.fallbacks = 'default';
  }
  let res;
  try {
    res = await c.beta.messages.create(req);
  } catch (e) {
    throw friendly(e);
  }
  if (res.stop_reason === 'refusal') throw new Error('Claude declined to answer this request.');
  if (res.stop_reason === 'max_tokens') throw new Error("Claude's answer was cut off. Try again with a shorter video.");
  const text = res.content.filter((b) => b.type === 'text').map((b) => b.text).join('');
  let data;
  try {
    data = JSON.parse(text);
  } catch {
    throw new Error("Claude's answer wasn't valid JSON. Try again.");
  }
  return { data, model: res.model, usage: res.usage };
}

const str = { type: 'string' };
const obj = (properties) => ({ type: 'object', properties, required: Object.keys(properties), additionalProperties: false });
const arr = (items) => ({ type: 'array', items });

async function blobToBase64(blob) {
  const buf = new Uint8Array(await blob.arrayBuffer());
  let s = '';
  for (let i = 0; i < buf.length; i += 0x8000) s += String.fromCharCode(...buf.subarray(i, i + 0x8000));
  return btoa(s);
}

// ---- Reference interpretation ----------------------------------------------------------

const REF_SCHEMA = obj({
  summary: str,
  hook: obj({ description: str, technique: str }),
  pacing: str,
  visualStyle: str,
  textOnScreen: str,
  structure: arr(obj({ label: str, startSec: { type: 'number' }, endSec: { type: 'number' }, description: str })),
  claims: arr(obj({ statement: str, evidence: arr(str) })),
  dnaSuggestions: arr(obj({ setting: { type: 'string', enum: DNA_KEYS }, value: str, why: str })),
});

const REF_SYSTEM = `You are a short-form video editor helping a creator learn from a reference video.
You receive measurements taken from the file (shot boundaries, shot lengths, audio pauses, loudness), evidence frames with timestamps, and sometimes a transcript.
Describe how the reference is edited so the creator can reuse the approach with their own footage. Do not copy its content.
Rules:
- Every claim must cite evidence by name: "frame 3", "measured average shot 1.5 s", "transcript at 0:04". If something is not supported by the evidence, leave it out.
- Measurements are facts; frames are samples, so say "in the sampled frames" when you generalize from them.
- dnaSuggestions: only settings the evidence supports. Values: targetLengthSec, hookSeconds, brollEverySec, brollLengthSec are numbers in seconds; pacing is fast, balanced or slow; hookStrategy is loudest or start; trimSilence, punchIns, titleCard, musicBed are true or false.
- Plain, concrete language. No hype.`;

export async function interpretReference(asset, analysis, frames, transcriptWords = null) {
  if (!analysis) throw new Error(`Measure “${asset.title}” first, so Claude has facts to work from.`);
  const m = {
    durationSec: asset.durationSec,
    frameRate: asset.rate,
    shots: (analysis.shots || []).map((s) => ({ start: +s.start.toFixed(2), end: +s.end.toFixed(2) })),
    shotCount: analysis.shotCount,
    averageShotSec: analysis.avgShotSec,
    cutsPerMinute: analysis.cutsPerMin,
    firstCutSec: analysis.firstCutSec,
    pauses: (analysis.silences || []).map(([a, b]) => [+a.toFixed(2), +b.toFixed(2)]),
    loudestThreeSeconds: analysis.loudest || null,
    medianShotSec: analysis.medianShotSec ?? null,
    talkingShare: analysis.activeRatio ?? null,
    levelRmsDb: analysis.rmsDb ?? null,
  };
  if (analysis.method === 'tapped-cuts-v1') {
    // A pasted link: the creator tapped each cut while watching. No frames or audio.
    m.measuredBy = 'cuts tapped by hand while watching (about ±0.3 s each); no frames or audio were available';
    m.platform = asset.platform || null;
    m.caption = asset.caption || null;
  }
  const content = [{ type: 'text', text: `Reference video “${asset.title}”. Measurements (JSON):\n${JSON.stringify(m)}` }];
  const picked = frames.slice(0, 12);
  for (let i = 0; i < picked.length; i++) {
    content.push({ type: 'text', text: `Frame ${i + 1} at ${formatSeconds(picked[i].sec)}${picked[i].label ? ` (${picked[i].label})` : ''}:` });
    content.push({ type: 'image', source: { type: 'base64', media_type: 'image/jpeg', data: await blobToBase64(picked[i].blob) } });
  }
  if (transcriptWords?.length) {
    content.push({ type: 'text', text: `Transcript with start times:\n${sentences(transcriptWords).map((s) => `${formatSeconds(s.start)} ${s.text}`).join('\n')}` });
  }
  content.push({ type: 'text', text: 'Explain how this reference is edited and which Editing DNA settings would recreate its approach.' });
  const res = await askClaude({ system: REF_SYSTEM, content, schema: REF_SCHEMA });
  const rec = { id: `ref_${asset.id}`, kind: 'reference', assetId: asset.id, projectId: null, data: res.data, model: res.model, frames: picked.map((f, i) => ({ n: i + 1, sec: f.sec, frameId: f.id })), createdAt: now() };
  await put('ai', rec);
  return rec;
}

// Turn Claude's text values into typed Editing DNA values; drop anything invalid.
export function parseDnaSuggestion({ setting, value }) {
  const v = String(value).trim().toLowerCase();
  if (['targetLengthSec', 'hookSeconds', 'brollEverySec', 'brollLengthSec'].includes(setting)) {
    const n = Number.parseFloat(v);
    if (!Number.isFinite(n) || n < 0 || n > 600) return null;
    return Math.round(n * 10) / 10;
  }
  if (setting === 'pacing') return ['fast', 'balanced', 'slow'].includes(v) ? v : null;
  if (setting === 'hookStrategy') return ['loudest', 'start'].includes(v) ? v : null;
  if (['trimSilence', 'punchIns', 'titleCard', 'musicBed'].includes(setting)) return v === 'true' ? true : v === 'false' ? false : null;
  return null;
}

// ---- Directing a blueprint -------------------------------------------------------------

const DIRECT_SCHEMA = obj({
  hook: obj({ sentence: { type: 'integer' }, why: str }),
  titleCard: str,
  cut: arr(obj({ sentence: { type: 'integer' }, why: str })),
  notes: str,
});

const DIRECT_SYSTEM = `You are directing the edit of a short vertical video from the creator's own recording.
You get the transcript as numbered sentences with times, the creator's brief, their Editing DNA (preferences), and sometimes notes on a reference video.
Decide:
- hook: the one sentence that makes the strongest opening when moved to the start. It must make sense on its own. Use -1 if the recording already opens well.
- titleCard: on-screen text for the opening, at most 6 words, in the creator's voice. Empty string for none.
- cut: sentences to remove because they repeat, stall, or are filler. Keep the meaning intact. Do not cut the hook. Cut nothing if unsure.
- notes: one or two sentences for the creator about the edit.
Explain each choice in "why" with reference to the transcript text.`;

export async function directEdit({ project, source, words, brief, dna, refNotes }) {
  const list = sentences(words);
  if (list.length < 2) throw new Error('The transcript is too short for Claude to direct. Transcribe the recording first.');
  const numbered = list.map((s, i) => `${i}. [${formatSeconds(s.start)}–${formatSeconds(s.end)}] ${s.text}`).join('\n');
  const content = [{ type: 'text', text: [
    `Project: ${project.title}. Target length: ${dna.targetLengthSec} s. Pacing: ${dna.pacing}.`,
    brief ? `Brief:\n${brief}` : 'No brief.',
    refNotes ? `Reference notes:\n${refNotes}` : '',
    `Transcript of “${source.title}”:\n${numbered}`,
  ].filter(Boolean).join('\n\n') }];
  const res = await askClaude({ system: DIRECT_SYSTEM, content, schema: DIRECT_SCHEMA });
  const d = res.data;
  const ok = (i) => Number.isInteger(i) && i >= 0 && i < list.length;
  const hook = ok(d.hook?.sentence) ? { start: list[d.hook.sentence].start, end: list[d.hook.sentence].end, text: list[d.hook.sentence].text, why: d.hook.why } : null;
  const cuts = (d.cut || []).filter((c) => ok(c.sentence) && c.sentence !== d.hook?.sentence).map((c) => ({ start: list[c.sentence].start, end: list[c.sentence].end, text: list[c.sentence].text, why: c.why }));
  const out = { hook, cuts, titleCard: String(d.titleCard || '').trim().slice(0, 60), notes: d.notes || '', model: res.model };
  await put('ai', { id: `dir_${project.id}_${Date.now()}`, kind: 'direction', projectId: project.id, assetId: source.id, data: out, model: res.model, createdAt: now() });
  return out;
}
