// The AI team at work: asks each specialist (team.js) with your Claude key and puts its work
// on the video. Each is its own request with its own instructions, so each does one job well.
// Every one is optional: when one fails (no connection, a refusal), the edit goes on without it
// and says so.

import { askClaude, blobToBase64 } from './ai-claude.js';
import { get, put, now } from './db.js';
import { getMeta } from './store.js';
import { formatSeconds, secondsToFrames, framesToSeconds } from './time.js';
import { sentences } from './words.js';
import { spokenWords } from './review.js';
import { timelineDuration } from './timeline.js';
import {
  DEFAULT_ABOUT, WORDS_SYSTEM, WORDS_SCHEMA, wordsRequest, applyWordFixes,
  REFERENCE_SYSTEM, REFERENCE_SCHEMA, DESIGN_SYSTEM, DESIGN_SCHEMA, designRequest, applyDesign, editLines,
  REVIEW_SYSTEM, REVIEW_SCHEMA, onScreenItems, reviewRequest, applyReview, reviewTimes,
} from './team.js';

/** What your videos are about (Settings → Claude), for every specialist. */
export async function creatorAbout() {
  const v = String((await getMeta('creatorAbout', DEFAULT_ABOUT)) ?? '').trim();
  return v || DEFAULT_ABOUT;
}

const images = async (frames, label) => {
  const out = [];
  for (let i = 0; i < frames.length; i++) {
    out.push({ type: 'text', text: label(frames[i], i) });
    out.push({ type: 'image', source: { type: 'base64', media_type: 'image/jpeg', data: await blobToBase64(frames[i].blob) } });
  }
  return out;
};

// ---- Word checker ------------------------------------------------------------------------

/**
 * Checks a recording's transcript once and saves the fixed words on it (the words as heard
 * are kept, under checked.original). Returns { applied, skipped, already }.
 */
export async function checkTranscript(asset, { title = '' } = {}) {
  const t = await get('transcripts', asset.id);
  if (!t?.words?.length) throw new Error('No transcript to check.');
  if (t.checked) return { applied: t.checked.fixes || [], skipped: [], already: true };
  const { list, text } = wordsRequest(t.words, { about: await creatorAbout(), title: title || asset.title });
  if (!list.length) throw new Error('No sentences to check.');
  const res = await askClaude({ system: WORDS_SYSTEM, content: [{ type: 'text', text }], schema: WORDS_SCHEMA, effort: 'low' });
  const fx = applyWordFixes(t.words, res.data.fixes);
  // Fixed words have the old words' times (spread out when the count changed): the transcript
  // is lined up with the sound again (timeTranscript) before captions are made.
  const { exact, aligned, ...base } = t;
  await put('transcripts', {
    ...(fx.applied.length ? base : t),
    words: fx.words,
    text: fx.text,
    wordCount: fx.words.length,
    checked: { by: 'claude', model: res.model, at: now(), fixes: fx.applied, skipped: fx.skipped, language: String(res.data.language || ''), original: t.words },
  });
  return { applied: fx.applied, skipped: fx.skipped, already: false };
}

/** Puts back the words as heard (undoes the word checker for a recording). */
export async function uncheckTranscript(assetId) {
  const t = await get('transcripts', assetId);
  if (!t?.checked?.original) return false;
  const { checked, ...rest } = t;
  await put('transcripts', { ...rest, words: checked.original, text: checked.original.map((w) => w.w).join(' '), wordCount: checked.original.length });
  return true;
}

// ---- Reference watcher -------------------------------------------------------------------

/** When to look at a reference: spread over it, and just after its first cuts. At most `max`. */
export function referenceTimes(durationSec, analysis = null, max = 12) {
  const d = Math.max(0.5, Number(durationSec) || 0);
  const out = [0.6, 1.8];
  for (const s of (analysis?.shots || []).slice(1, 6)) out.push(s.start + 0.4);
  const n = Math.max(4, max - out.length);
  for (let i = 0; i < n; i++) out.push(((i + 0.5) * d) / n);
  const kept = [];
  for (const t of out.filter((x) => x > 0 && x < d - 0.05).sort((a, b) => a - b)) if (kept.every((k) => Math.abs(k - t) > 0.8)) kept.push(Number(t.toFixed(2)));
  return kept.slice(0, max);
}

/**
 * The reference watcher looks at frames of a video you want to copy (frames: [{ sec, blob }])
 * with its measurements, and writes down its style (team.js REFERENCE_SCHEMA).
 */
export async function watchReference(asset, analysis, frames, transcriptWords = null) {
  const m = analysis ? {
    durationSec: asset.durationSec,
    shotCount: analysis.shotCount,
    averageShotSec: analysis.avgShotSec,
    medianShotSec: analysis.medianShotSec ?? null,
    cutsPerMinute: analysis.cutsPerMin,
    firstCutSec: analysis.firstCutSec,
    talkingShare: analysis.activeRatio ?? null,
    pauses: (analysis.silences || []).slice(0, 20).map(([a, b]) => [+a.toFixed(2), +b.toFixed(2)]),
  } : { durationSec: asset.durationSec };
  const content = [{ type: 'text', text: `About the creator who wants to copy it: ${await creatorAbout()}\n\nReference video “${asset.title}”. Measurements (JSON):\n${JSON.stringify(m)}` }];
  content.push(...(await images(frames.slice(0, 12), (f, i) => `Frame ${i + 1} at ${formatSeconds(f.sec)}:`)));
  if (transcriptWords?.length) content.push({ type: 'text', text: `Its transcript:\n${sentences(transcriptWords).map((s) => `${formatSeconds(s.start)} ${s.text}`).join('\n')}` });
  content.push({ type: 'text', text: 'Write down its style.' });
  const res = await askClaude({ system: REFERENCE_SYSTEM, content, schema: REFERENCE_SCHEMA, effort: 'high' });
  await put('ai', { id: `watch_${asset.id}`, kind: 'watch', assetId: asset.id, projectId: null, data: res.data, model: res.model, frames: frames.map((f) => f.sec), createdAt: now() });
  return { ...res.data, model: res.model, framesSeen: Math.min(12, frames.length) };
}

// ---- Graphics designer --------------------------------------------------------------------

/**
 * The graphics designer designs a finished cut. Returns applyDesign's result plus { model }.
 * project: with its rate and look; assets: Map; transcripts: Map(assetId → words).
 */
export async function designEdit({ project, timeline, assets, transcripts, template = null, spec = null }) {
  const spoken = spokenWords(timeline, project.rate, assets, transcripts);
  const lines = editLines(spoken);
  if (lines.length < 2) throw new Error('too little is said to design');
  const onScreen = onScreenItems(timeline, project.rate).filter((x) => x.role !== 'caption');
  const text = designRequest(lines, { about: await creatorAbout(), title: project.title, spec, template, onScreen, look: project.look || {} });
  const res = await askClaude({ system: DESIGN_SYSTEM, content: [{ type: 'text', text }], schema: DESIGN_SCHEMA, effort: 'medium' });
  const out = applyDesign(timeline, res.data, lines, project.rate, { template, spoken });
  await put('ai', { id: `design_${project.id}_${Date.now()}`, kind: 'design', projectId: project.id, data: res.data, rejected: out.rejected, model: res.model, createdAt: now() });
  return { ...out, model: res.model };
}

// ---- Reviewer -----------------------------------------------------------------------------

/** Pictures of the edit as it will look (footage, grade, captions, graphics), at these times. */
export async function editFrames(project, timeline, assets, times, width = 384) {
  if (typeof document === 'undefined' || !times.length) return [];
  const { TimelinePlayer } = await import('./preview.js');
  const canvas = document.createElement('canvas');
  const player = new TimelinePlayer({ canvas, project, timeline, assets });
  player.setSize(width);
  const out = [];
  try {
    await player.load();
    for (const sec of times) {
      await player.seek(secondsToFrames(sec, project.rate));
      const blob = await new Promise((res) => canvas.toBlob(res, 'image/jpeg', 0.82));
      if (blob) out.push({ sec, blob });
    }
  } finally {
    player.destroy();
  }
  return out;
}

/**
 * The reviewer watches the finished edit and fixes text on screen. Returns applyReview's
 * result plus { score, summary, notes, model, framesSeen }.
 */
export async function reviewEditTeam({ project, timeline, assets, transcripts, spec = null }) {
  const rate = project.rate;
  const items = onScreenItems(timeline, rate);
  const lines = sentences(spokenWords(timeline, rate, assets, transcripts));
  if (!items.length || !lines.length) throw new Error('nothing on screen to review');
  const total = framesToSeconds(timelineDuration(timeline), rate);
  const frames = await editFrames(project, timeline, assets, reviewTimes(items, total, 8)).catch(() => []);
  const content = [{ type: 'text', text: reviewRequest(items, lines, { about: await creatorAbout(), title: project.title, spec }) }];
  content.push(...(await images(frames, (f) => `Frame of the edit at ${f.sec.toFixed(1)} s:`)));
  content.push({ type: 'text', text: 'Review it.' });
  const res = await askClaude({ system: REVIEW_SYSTEM, content, schema: REVIEW_SCHEMA, effort: 'medium' });
  const d = res.data;
  const out = applyReview(timeline, d, items, lines, rate);
  const score = Math.max(0, Math.min(100, Math.round(Number(d.score) || 0)));
  const notes = (d.notes || []).filter((n) => n?.title).slice(0, 6).map((n) => ({ level: n.level, title: String(n.title), why: String(n.why || ''), atSec: Number(n.atSec) >= 0 ? Number(n.atSec) : null }));
  const rec = { score, summary: String(d.summary || ''), notes, applied: out.applied, skipped: out.skipped, model: res.model, framesSeen: frames.length, at: now() };
  await put('ai', { id: `review_${project.id}_${Date.now()}`, kind: 'team-review', projectId: project.id, data: d, ...rec, createdAt: now() });
  return { ...out, ...rec };
}

// ---- What each did, in plain words ----------------------------------------------------------

const plural = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

export function wordsDid(r) {
  if (r.already) return r.applied.length ? `Already checked: ${plural(r.applied.length, 'word')} fixed before` : 'Already checked';
  if (!r.applied.length) return 'Found no misheard words';
  const shown = r.applied.slice(0, 3).map((f) => `“${f.heard}” → “${f.meant}”`).join(', ');
  return `Fixed ${plural(r.applied.length, 'misheard word')}: ${shown}${r.applied.length > 3 ? '…' : ''}`;
}

export function designDid(d) {
  const a = d.added;
  const parts = [
    d.headline ? `headline “${d.headline}”` : '',
    a.card ? plural(a.card, 'card') : '',
    a.big ? `${plural(a.big, 'big-word moment')}` : '',
    a.icon ? plural(a.icon, 'icon') : '',
    a.animation ? plural(a.animation, 'animation') : '',
    a.keyWords ? `key words in ${plural(a.keyWords, 'caption')}` : '',
  ].filter(Boolean);
  const left = d.rejected.length ? ` (${plural(d.rejected.length, 'idea')} left out: not said, or no room)` : '';
  return `${parts.length ? `Designed ${parts.join(', ')}` : 'Kept the design as it was'}${left}`;
}

export function reviewDid(r) {
  const fixes = r.applied.map((f) => (f.to ? `“${f.from}” → “${f.to}”` : `removed “${f.from}”`));
  return `Scored it ${r.score}/100${fixes.length ? `, fixed ${plural(fixes.length, 'thing')} on screen: ${fixes.slice(0, 3).join(', ')}${fixes.length > 3 ? '…' : ''}` : ', nothing on screen to fix'}. ${r.summary}`.trim();
}

export function storyDid(ai) {
  if (!ai) return '';
  const parts = [ai.hook ? `opens on “${ai.hook.text.slice(0, 60)}${ai.hook.text.length > 60 ? '…' : ''}”` : 'kept your opening', ai.cuts.length ? `cut ${plural(ai.cuts.length, 'line')}` : '', ai.trims.length ? `trimmed ${plural(ai.trims.length, 'stumble')}` : ''].filter(Boolean);
  return `${parts.join(', ')}${ai.framesSeen ? ` (watched ${ai.framesSeen} frames)` : ''}`.replace(/^./, (c) => c.toUpperCase());
}
