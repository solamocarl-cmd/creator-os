// Claude as creative director, with your own Anthropic API key. Claude reads what the app
// measured (shot lengths, pauses, loudness, evidence frames, transcripts) and answers in
// a fixed JSON shape, so every claim points back to evidence you can check. The key is
// kept in this browser's secrets store: never exported, backed up or synced.

// The SDK (about 400 KB) loads the first time Claude is asked, not when the app opens.
let SDK = null;
const loadSdk = async () => (SDK ||= (await import('./vendor/anthropic.js')).default);
import { get, put, del, now } from './db.js';
import { getMeta } from './store.js';
import { formatSeconds } from './time.js';
import { sentences } from './words.js';
import { goalById } from './goals.js';
import { AREAS, ACTIONS } from './review.js';

export const CLAUDE_MODELS = [
  ['claude-opus-5-5', 'Claude Opus 5.5 (best results)'],
  ['claude-sonnet-5-5', 'Claude Sonnet 5.5 (lower cost)'],
  ['claude-haiku-5-5', 'Claude Haiku 5.5 (lowest cost)'],
];

export const DNA_KEYS = ['targetLengthSec', 'pacing', 'hookStrategy', 'hookSeconds', 'trimSilence', 'removeRetakes', 'punchIns', 'brollEverySec', 'brollLengthSec', 'titleCard', 'musicBed'];

// A key Anthropic refused (wrong, revoked, no credit) is remembered: until you save a new one
// or Test says it works again, the app edits on its own instead of failing on every video.
/** True when there is a key to use (saved, and not refused by Anthropic). */
export async function hasClaudeKey() {
  const rec = await get('secrets', 'anthropicKey');
  return !!rec?.value && !rec.refusedAt;
}
/** 'none' (no key saved), 'refused' (Anthropic said no last time) or 'ok'. */
export async function claudeKeyState() {
  const rec = await get('secrets', 'anthropicKey');
  return !rec?.value ? 'none' : rec.refusedAt ? 'refused' : 'ok';
}
async function markKey(refused) {
  const rec = await get('secrets', 'anthropicKey');
  if (!rec?.value || !!rec.refusedAt === refused) return;
  await put('secrets', { ...rec, refusedAt: refused ? now() : null });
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
  const Anthropic = await loadSdk();
  return new Anthropic({ apiKey: rec.value, dangerouslyAllowBrowser: true, maxRetries: 2 });
}

function friendly(e) {
  if (!SDK) return e;
  if (e instanceof SDK.AuthenticationError) {
    markKey(true).catch(() => {});
    return Object.assign(new Error('Anthropic rejected the API key. Check it in Settings.'), { keyRefused: true });
  }
  if (e instanceof SDK.PermissionDeniedError) return new Error('This API key is not allowed to use that model. Pick another model in Settings.');
  if (e instanceof SDK.RateLimitError) return new Error('Claude is rate-limited right now. Try again in a minute.');
  if (e instanceof SDK.BadRequestError) return new Error(`Claude could not take this request: ${e.message}`);
  if (e instanceof SDK.APIConnectionError) return new Error("Couldn't reach Anthropic. Check your connection.");
  if (e instanceof SDK.APIError) return new Error(`Anthropic error ${e.status ?? ''}: ${e.message}`);
  return e;
}

// Checks the key and model without spending tokens (reads the model's details).
export async function testClaudeKey() {
  const c = await client();
  const model = await getMeta('claudeModel', CLAUDE_MODELS[0][0]);
  try {
    const m = await c.models.retrieve(model);
    await markKey(false);
    return m.display_name || m.id;
  } catch (e) {
    if (e instanceof SDK.NotFoundError) throw new Error(`This key can't use ${model}. Pick another model.`);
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
  if (res.stop_reason === 'schema_enforcement_failed') throw new Error("Claude's answer didn't come out in the expected shape. Try again.");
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

export async function blobToBase64(blob) {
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
- dnaSuggestions: only settings the evidence supports. Values: targetLengthSec, hookSeconds, brollEverySec, brollLengthSec are numbers in seconds; pacing is fast, balanced or slow; hookStrategy is loudest or start; trimSilence, removeRetakes, punchIns, titleCard, musicBed are true or false.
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
  if (['trimSilence', 'removeRetakes', 'punchIns', 'titleCard', 'musicBed'].includes(setting)) return v === 'true' ? true : v === 'false' ? false : null;
  return null;
}

// ---- Directing a blueprint -------------------------------------------------------------

const DIRECT_SCHEMA = obj({
  hook: obj({ sentence: { type: 'integer' }, why: str }),
  titleCard: str,
  cut: arr(obj({ sentence: { type: 'integer' }, reason: { type: 'string', enum: ['retake', 'repeat', 'filler', 'stall', 'off-topic', 'mistake', 'intro', 'outro', 'length'] }, why: str })),
  trim: arr(obj({ sentence: { type: 'integer' }, words: str, why: str })),
  emphasis: arr(obj({ sentence: { type: 'integer' }, why: str })),
  visualNotes: arr(obj({ atSec: { type: 'number' }, note: str })),
  notes: str,
});

const DIRECT_SYSTEM = `You are an experienced short-form video editor cutting the creator's own recording into a tight vertical video.
You get: the transcript as numbered sentences, each with its time, speaking speed, loudness and the pause before it; frames sampled from the video with their times; what the video is for (its goal, who it is for and what viewers should do at the end), the creator's brief and Editing DNA with a target length; likely retakes the app found by comparing sentences; and sometimes notes on a reference video.
Edit the way a careful professional editor would, toward the goal:
- Teach: open on the problem or the promise, keep every step in order, cut warm-up and asides. Tell a story: open on the moment of tension without giving the ending away, keep time order. Sell or promote: open on the problem or the result, keep the benefits and the offer, end on what to do. Opinion: open on the boldest line, keep the reasons. News: open on the news itself. Entertain: keep the punchline last. Just tidy: keep everything in order, cut only retakes and stumbles.
- Work in whole sentences: never leave a sentence half said, and never keep a sentence whose meaning depends on one you cut.
- Fit the target length: if the kept sentences run clearly longer, cut the ones that add least to the goal (reason "length"), until it fits. Never cut the hook or the call to action for length.
- Cut greetings and channel housekeeping before the point (reason "intro") and sign-offs after it (reason "outro"); the video starts on substance and ends on its last point or the call to action.
- hook: the one sentence that makes the strongest opening for this goal when moved to the start. It must make sense on its own, without what comes before. Use -1 if the recording already opens well.
- titleCard: on-screen text for the opening, at most 6 words, in the creator's voice, that states the promise of the video for this audience. Empty string for none.
- cut: whole sentences to remove. A retake (a line restarted or said again: keep the LAST complete take, cut the earlier ones), a repeat of a point already made anywhere earlier (keep the clearest telling), filler, a stall, an off-topic aside, or a mistake the speaker corrects. Keep the meaning and the order of the argument intact. Never cut the hook. When unsure, keep it.
- trim: words to remove inside a sentence that is otherwise kept: a stumble, a false start ("So, um, basically", "we went to the, we drove to the store" loses "we went to the"), a word or phrase said twice, filler that adds nothing ("you know", "I mean", "kind of", "like"), a trailing "or whatever". Keep every word that carries the point. Copy the words exactly as they appear in the transcript, consecutive, and only remove what a viewer won't miss. Leave it empty when nothing needs trimming.
- emphasis: up to one sentence in five where a punch-in (a slight zoom) would land the key point or the punchline.
- visualNotes: anything in the frames that matters to the edit: blur, bad framing, a frame where the speaker looks away or is cut off, something on screen to cover with B-roll. Use the frame's time. Leave it empty if the frames look fine. Only describe what the frames show.
- notes: one or two sentences for the creator about the edit.
Explain each choice in "why" by pointing at the transcript text, the measured numbers or a frame time.`;

// What the video is for, as Claude reads it.
function goalText(goal) {
  const g = goal?.id ? goalById(goal.id) : null;
  if (!g) return 'Goal: not set. Tidy and tighten without changing the order unless the opening is weak.';
  return [`Goal: ${g.label}. ${g.hint}`, goal.audience ? `For: ${goal.audience}.` : '', goal.action ? `At the end viewers should: ${goal.action}. If the creator says this (or something close), that line goes last.` : ''].filter(Boolean).join('\n');
}

// Per-sentence facts from the measurements: speed, loudness, the pause before it.
function sentenceFacts(list, measures) {
  const lv = measures?.levels;
  const step = measures?.levelStepSec || 0.05;
  return list.map((x, i) => {
    const dur = Math.max(0.01, x.end - x.start);
    const facts = [`${(x.words.length / dur).toFixed(1)} words/s`];
    if (lv?.length) {
      const a = Math.floor(x.start / step);
      const b = Math.max(a + 1, Math.ceil(x.end / step));
      let p = 0;
      for (let k = a; k < b && k < lv.length; k++) p += 10 ** (lv[k] / 10);
      facts.push(`${(10 * Math.log10(p / (b - a) || 1e-12)).toFixed(0)} dB`);
    }
    if (i > 0) facts.push(`pause before ${(x.start - list[i - 1].end).toFixed(1)}s`);
    return facts.join(', ');
  });
}

const normTok = (w) => String(w).toLowerCase().replace(/[^a-z0-9à-ɏ']/g, '');

// Finds Claude's quoted words inside a sentence's words. Returns { start, end } or null.
export function locateWords(sentenceWords, quoted) {
  const want = String(quoted).split(/\s+/).map(normTok).filter(Boolean);
  if (!want.length || want.length >= sentenceWords.length) return null; // never the whole sentence
  const have = sentenceWords.map((w) => normTok(w.w));
  for (let i = 0; i + want.length <= have.length; i++) {
    if (want.every((t, k) => have[i + k] === t)) return { start: sentenceWords[i].s, end: sentenceWords[i + want.length - 1].e };
  }
  return null;
}

/**
 * Claude directs the edit. frames: [{ sec, blob }] sampled from the recording (optional);
 * measures: the recording's analysis (levels, silences), optional; hints: likely retakes.
 */
export async function directEdit({ project, source, words, brief, goal = null, dna, refNotes, frames = [], measures = null, hints = [] }) {
  const list = sentences(words);
  if (list.length < 2) throw new Error('The transcript is too short for Claude to direct. Transcribe the recording first.');
  const facts = sentenceFacts(list, measures);
  const numbered = list.map((x, i) => `${i}. [${formatSeconds(x.start)}–${formatSeconds(x.end)}; ${facts[i]}] ${x.text}`).join('\n');
  const content = [{ type: 'text', text: [
    `Project: ${project.title}. Recording: “${source.title}”, ${formatSeconds(source.durationSec)} long. Target length: ${dna.targetLengthSec} s. Pacing: ${dna.pacing}.`,
    goalText(goal),
    brief ? `Brief:\n${brief}` : 'No brief.',
    refNotes ? `Reference notes:\n${refNotes}` : '',
    hints.length ? `Likely retakes found by comparing sentences (check them):\n${hints.map((x) => `- [${formatSeconds(x.start)}] “${x.text}”: ${x.why}`).join('\n')}` : '',
    `Transcript, numbered sentences:\n${numbered}`,
  ].filter(Boolean).join('\n\n') }];
  for (const f of frames) {
    content.push({ type: 'text', text: `Frame at ${formatSeconds(f.sec)} (${f.sec.toFixed(1)} s):` });
    content.push({ type: 'image', source: { type: 'base64', media_type: 'image/jpeg', data: await blobToBase64(f.blob) } });
  }
  content.push({ type: 'text', text: 'Direct the edit.' });
  const res = await askClaude({ system: DIRECT_SYSTEM, content, schema: DIRECT_SCHEMA, effort: 'high' });
  const d = res.data;
  const ok = (i) => Number.isInteger(i) && i >= 0 && i < list.length;
  const hookIdx = ok(d.hook?.sentence) ? d.hook.sentence : -1;
  const hook = hookIdx >= 0 ? { start: list[hookIdx].start, end: list[hookIdx].end, text: list[hookIdx].text, why: d.hook.why } : null;
  const cutIdx = new Set();
  const cuts = (d.cut || []).filter((c) => ok(c.sentence) && c.sentence !== hookIdx && !cutIdx.has(c.sentence) && cutIdx.add(c.sentence))
    .map((c) => ({ start: list[c.sentence].start, end: list[c.sentence].end, text: list[c.sentence].text, why: c.why, reason: c.reason }));
  const trims = (d.trim || []).filter((t) => ok(t.sentence) && !cutIdx.has(t.sentence)).map((t) => {
    const at = locateWords(list[t.sentence].words, t.words);
    return at ? { ...at, text: String(t.words).trim(), sentence: list[t.sentence].text, why: t.why } : null;
  }).filter(Boolean);
  const emphasis = (d.emphasis || []).filter((e) => ok(e.sentence) && !cutIdx.has(e.sentence))
    .map((e) => ({ start: list[e.sentence].start, end: list[e.sentence].end, text: list[e.sentence].text, why: e.why }));
  const visualNotes = (d.visualNotes || []).filter((n) => Number.isFinite(n.atSec) && n.note).map((n) => ({ sec: Math.max(0, Math.min(source.durationSec || n.atSec, n.atSec)), note: n.note }));
  const out = { hook, cuts, trims, emphasis, visualNotes, titleCard: String(d.titleCard || '').trim().slice(0, 60), notes: d.notes || '', model: res.model, framesSeen: frames.length };
  await put('ai', { id: `dir_${project.id}_${Date.now()}`, kind: 'direction', projectId: project.id, assetId: source.id, data: out, model: res.model, createdAt: now() });
  return out;
}

// Times to show Claude: the middle of sentences spread over the recording, at most `max`.
export function directorFrameTimes(words, durationSec, max = 16) {
  const list = sentences(words);
  if (!list.length) return Array.from({ length: Math.min(max, 8) }, (_, i) => (durationSec * (i + 0.5)) / Math.min(max, 8));
  const pick = list.length <= max ? list : Array.from({ length: max }, (_, i) => list[Math.floor((i * list.length) / max)]);
  return pick.map((x) => Number(((x.start + x.end) / 2).toFixed(2)));
}

const CAPTION_SCHEMA = obj({ title: str, caption: str, hashtags: arr(str) });

// A social post caption for a finished video, written from what is said in it.
export async function writePostCaption({ title, text, usualTags = [], formatLabel = '' }) {
  const res = await askClaude({
    system: 'You write captions for short vertical videos (TikTok, Instagram Reels, YouTube Shorts) for a busy creator. Write in the creator\'s own voice, from what they actually say. The first line must make someone stop scrolling and must be true to the video. Then one or two short lines. No emojis unless the creator uses them. No made-up claims. 3 to 6 hashtags, specific to the topic, without the # sign; include the creator\'s usual hashtags if given. Title: up to 8 words, for the creator\'s own list.',
    content: [{ type: 'text', text: [
      `Working title: ${title || 'none'}`,
      formatLabel ? `Format: ${formatLabel}` : '',
      usualTags.length ? `Usual hashtags: ${usualTags.join(', ')}` : '',
      `What is said in the video:\n${String(text).slice(0, 6000)}`,
    ].filter(Boolean).join('\n\n') }],
    schema: CAPTION_SCHEMA,
    effort: 'low',
  });
  const hashtags = (res.data.hashtags || []).map((t) => String(t).replace(/^#+/, '').replace(/\s+/g, '')).filter(Boolean).slice(0, 8);
  return { title: String(res.data.title || title).slice(0, 80), caption: String(res.data.caption || '').trim(), hashtags, model: res.model };
}

const HEADLINE_SCHEMA = obj({ headlines: arr(obj({ text: str, why: str })) });

/**
 * Three headlines for the top of a short vertical video (the hook), in the creator's own
 * language. Returns [{ text, why, by: 'claude' }].
 */
export async function writeHeadlines({ text, title = '', brief = '' }) {
  const res = await askClaude({
    system: 'You write the headline that sits at the top of a short vertical video for its first seconds (TikTok, Reels, Shorts): the hook. Write 3 different ones. Each 3 to 7 words, so it fits on two lines. Write in the same language the creator speaks in the video, mixing Tagalog and English the way they do if they do (Taglish), never translating them. True to what is said: no made-up claims, no clickbait the video does not deliver. Lead with a promise, a problem, a number or a warning. No emojis, hashtags or quote marks; no full stop at the end (a question mark is fine). For each, why it hooks, in a few words.',
    content: [{ type: 'text', text: [
      title ? `Working title: ${title}` : '',
      brief ? `What the creator wants: ${brief}` : '',
      `What is said in the video:\n${String(text).slice(0, 6000)}`,
    ].filter(Boolean).join('\n\n') }],
    schema: HEADLINE_SCHEMA,
    effort: 'low',
  });
  return (res.data.headlines || [])
    .map((x) => ({ text: String(x.text || '').trim().replace(/^["“']|["”']$/g, '').replace(/[.…]+$/, ''), why: String(x.why || '').trim(), by: 'claude' }))
    .filter((x) => x.text && x.text.split(/\s+/).length <= 9)
    .slice(0, 3);
}

// ---- Reviewing a finished edit, and taking instructions -------------------------------------

const REVIEW_SCHEMA = obj({
  summary: str,
  score: { type: 'integer' },
  notes: arr(obj({ area: { type: 'string', enum: AREAS.map(([id]) => id) }, level: { type: 'string', enum: ['fix', 'tip', 'good'] }, title: str, why: str, atSec: { type: 'number' } })),
  actions: arr(obj({ type: { type: 'string', enum: ACTIONS }, atSec: { type: 'number' }, toSec: { type: 'number' }, text: str, value: str, why: str })),
  reply: str,
});

const REVIEW_SYSTEM = `You are a senior short-form video editor reviewing a creator's edit before it is posted (TikTok, Reels, Shorts). You get the edit as text: every shot with its timeline time, every caption and card, the audio, what is said with timeline times, the look, and the app's own measured review. Sometimes frames of the edit, with their times. Sometimes the creator asks for something in their own words.
Judge it as a whole, toward what the video is for:
- Hook: does the first 1–2 seconds give a reason to stay (a promise, a problem, tension), in words and on screen?
- Pacing: dead air, repeats, slow stretches, a picture that doesn't change for too long, the length for the goal.
- Clarity: is the point made, in order, without anything that leans on something that was cut?
- Captions and text: readable, in time, the key words standing out, nothing covering the face.
- Sound: voice clear and on top, music fitting the mood, effects on the moments that carry it.
- Ending: ends on the last point or on what viewers should do, with no tail.
- Finish: picture, framing, brand consistency, technical problems.
notes: what works ("good") and what to change ("fix" for things that clearly hurt the video, "tip" for improvements), most important first, at most 10. Point at the time (atSec, timeline seconds, -1 for the whole video) and say why, quoting what is said or the numbers. Don't repeat the app's notes unless you add something; you may disagree with them and say why.
actions: concrete edits the app can make, each with "why". Types: cut (atSec to toSec, timeline seconds: a stretch to remove, on word boundaries from the transcript times, never half a sentence), punch_in (atSec: a slight zoom from that moment, best on a sentence break in a long shot), emphasis (atSec: show that caption big), title_card (text: at most 6 words, the promise, in the creator's voice), end_card (text: what viewers should do), remove_pauses, tighten_ends (start on the first word and end after the last), captions_from_transcript, caption_style (value: bold, boxed, clean, word (one word at a time on a white box), brand, fitness, advice or motivation), caption_size (value: 0.7 to 1.4), caption_position (value: higher, lower or default), accent (value: a #RRGGBB colour), picture (value: natural, pop, warm, cool, moody or bw), soundtrack (value: chill, upbeat, cinematic, tension, playful, bright, gentle or none). Unused fields: -1 for numbers, "" for text. Only suggest actions that clearly improve the video; an edit that is already good needs none.
When the creator asks for something, do that: give the actions that carry it out and say in "reply" what you did, or why you can't. Without a request, "reply" is "".
score: 0–100, how ready it is to post. summary: two sentences for the creator, plain and specific. No hype.`;

/**
 * Claude reviews the whole edit (or carries out an instruction). sheet: editSheet() text;
 * frames: [{ sec, blob }] of the edit (optional). Returns { summary, score, notes, actions,
 * reply, model }.
 */
export async function reviewWithClaude({ sheet, goal = null, brief = '', title = '', frames = [], instruction = '' }) {
  const content = [{ type: 'text', text: [
    `Video: ${title || 'untitled'}.`,
    goalText(goal),
    brief ? `Brief:\n${brief}` : '',
    sheet,
  ].filter(Boolean).join('\n\n') }];
  for (const f of frames.slice(0, 8)) {
    content.push({ type: 'text', text: `Frame of the edit at ${f.sec.toFixed(1)} s:` });
    content.push({ type: 'image', source: { type: 'base64', media_type: 'image/jpeg', data: await blobToBase64(f.blob) } });
  }
  content.push({ type: 'text', text: instruction ? `The creator asks: ${String(instruction).slice(0, 1000)}` : 'Review this edit.' });
  const res = await askClaude({ system: REVIEW_SYSTEM, content, schema: REVIEW_SCHEMA, effort: instruction ? 'medium' : 'high' });
  const d = res.data;
  const notes = (d.notes || []).filter((n) => n.title).slice(0, 12).map((n) => ({ ...n, atSec: Number.isFinite(n.atSec) && n.atSec >= 0 ? n.atSec : null }));
  const out = { summary: String(d.summary || ''), score: Math.max(0, Math.min(100, Math.round(Number(d.score) || 0))), notes, actions: d.actions || [], reply: String(d.reply || ''), model: res.model };
  return out;
}
