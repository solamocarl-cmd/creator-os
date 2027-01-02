// Puts a soundtrack on an edit: reads the timeline (where people talk, the cuts, cutaways,
// the title and the call to action), picks music for the theme, makes it with sound effects
// in a worker, saves it as an audio file and lays it on the audio track. Re-running replaces
// the previous one.

import { get, put, uid, now, all } from './db.js';
import { getTimeline, saveTimeline, alignedTranscripts, assetsMap, activeDna } from './store.js';
import { importFile, deleteAsset } from './media.js';
import { editDuration, getTrack, sortTrack, editSignature } from './timeline.js';
import { addonById } from './addons.js';
import { isPunch, captionKeys, lookFor, KIND_MOOD, BRAND_KINDS } from './look.js';
import { framesToSeconds, secondsToFrames } from './time.js';
import { cleanWords, sentences } from './words.js';
import { lineKind } from './goals.js';
import { themeFor, planSoundtrack, MOODS, SR, hashSeed, SFX } from './soundtrack.js';

export const DEFAULT_SOUND = { music: 'auto', sfx: true };

// project.sound = { music: 'auto' | 'none' | mood id | 'asset:<id>', sfx, musicVolume }.
export function soundOf(project, prefs = {}) {
  return { ...DEFAULT_SOUND, musicVolume: prefs.musicVolume ?? 0.25, ...(project?.sound || {}) };
}

/**
 * What the sound follows, in timeline seconds. Pure apart from its inputs.
 * Returns { edit (for planSoundtrack), text (what is said), voiceWindows: [{assetId, a, b}] }.
 */
export function editFacts(tl, rate, amap, transcripts, look = null) {
  const main = [...(tl.tracks.find((t) => t.id === 'main')?.clips || [])].sort((a, b) => a.start - b.start);
  const out = [];
  const said = [];
  const voiceWindows = [];
  let ctaSpokenAt = null;
  for (const c of main) {
    const a = amap.get(c.assetId);
    const start = framesToSeconds(c.start, rate);
    const end = framesToSeconds(c.start + c.duration, rate);
    const words = a ? transcripts.get(a.id) : null;
    let speech = null;
    if (a && words?.length) {
      const inSec = framesToSeconds(c.srcIn, a.rate);
      const outSec = inSec + (end - start);
      const inside = cleanWords(words).filter((w) => w.s >= inSec - 0.05 && w.e <= outSec + 0.05);
      speech = inside.map((w) => [start + Math.max(0, w.s - inSec), start + Math.min(outSec, w.e) - inSec]);
      said.push(...inside.map((w) => w.w));
      for (const w of inside) voiceWindows.push({ assetId: a.id, a: w.s, b: w.e });
      for (const s of sentences(inside)) if (lineKind(s.text) === 'cta') ctaSpokenAt = start + Math.max(0, s.start - inSec);
    }
    out.push({ start, end, isHook: c.title === 'Hook', hasAudio: a ? a.hasAudio !== false : false, speech });
  }
  const caps = tl.tracks.find((t) => t.id === 'captions')?.clips || [];
  const role = (c) => c.role || (c.title === 'Title card' ? 'title' : c.title === 'Call to action' ? 'cta' : null);
  const title = caps.find((c) => role(c) === 'title');
  const cta = caps.find((c) => role(c) === 'cta');
  const broll = (tl.tracks.find((t) => t.id === 'broll')?.clips || []).filter((c) => c.assetId).map((c) => ({ start: framesToSeconds(c.start, rate), end: framesToSeconds(c.start + c.duration, rate) }));
  return {
    edit: {
      totalSec: framesToSeconds(editDuration(tl), rate),
      main: out,
      broll,
      titleAt: title ? framesToSeconds(title.start, rate) : null,
      ctaAt: cta ? framesToSeconds(cta.start, rate) : null,
      ctaSpokenAt,
      addons: (tl.tracks.find((t) => t.id === 'fx')?.clips || []).filter((c) => addonById(c.addon)).map((c) => ({ at: framesToSeconds(c.start, rate), id: c.addon, label: addonById(c.addon).label })),
      // Punch text: the moment its key word slams in.
      punches: (look?.punchText ?? true) ? caps.filter((c) => !role(c) && isPunch({ ...c, role: 'caption' }, { punchText: true })).map((c) => {
        const k = Math.min(...captionKeys(c));
        return { at: framesToSeconds(c.start, rate) + (c.words[k]?.a || 0), text: c.words[k]?.w || '' };
      }) : [],
    },
    text: said.join(' '),
    voiceWindows,
  };
}

// How loud the voice is (dBFS, median while talking) from the recordings' measured levels.
export function voiceLevel(windows, analyses) {
  const vals = [];
  for (const w of windows) {
    const m = analyses.get(w.assetId);
    if (!m?.levels?.length || !m.levelStepSec) continue;
    for (let k = Math.floor(w.a / m.levelStepSec); k * m.levelStepSec < w.b && k < m.levels.length; k++) if (m.levels[k] > -60) vals.push(m.levels[k]);
  }
  if (vals.length < 5) return -20;
  vals.sort((a, b) => a - b);
  return Math.max(-40, Math.min(-6, vals[Math.floor(vals.length / 2)]));
}

let worker = null;
function runWorker(job) {
  if (typeof Worker === 'undefined') return import('./workers/soundtrack-worker.js').then((m) => m.build(job));
  if (!worker) worker = new Worker(new URL('./workers/soundtrack-worker.js', import.meta.url), { type: 'module' });
  return new Promise((resolve, reject) => {
    worker.onmessage = (e) => (e.data.ok ? resolve(e.data) : reject(new Error(e.data.error)));
    worker.onerror = (e) => {
      worker = null;
      reject(new Error(e.message || 'The soundtrack worker stopped.'));
    };
    const transfer = job.music ? [job.music.L.buffer, job.music.R.buffer] : [];
    worker.postMessage(job, transfer);
  });
}

// A music file from the library, decoded at the soundtrack's sample rate.
async function decodeMusic(asset) {
  const rec = await get('blobs', asset.blobId);
  if (!rec?.blob) throw new Error(`“${asset.title}” isn't stored in this browser.`);
  const Ctx = window.OfflineAudioContext || window.webkitOfflineAudioContext;
  const ctx = new Ctx(2, SR, SR);
  const buf = await ctx.decodeAudioData(await rec.blob.arrayBuffer());
  const L = buf.getChannelData(0).slice();
  const R = buf.numberOfChannels > 1 ? buf.getChannelData(1).slice() : L.slice();
  return { L, R };
}

/**
 * Makes the soundtrack for a project's current timeline and puts it on the audio track.
 * sound: overrides of project.sound. Returns { asset, mood, why, sfx, musicTitle } or
 * { none: true } when music and sound effects are both off.
 */
export async function buildSoundtrack(project, { sound = null, keep = null, onProgress = () => {} } = {}) {
  const dna = await activeDna();
  const s = { ...soundOf(project, dna.prefs), ...(sound || {}) };
  let tl = await getTimeline(project.id);
  const rate = project.rate;
  const totalF = editDuration(tl);
  // The cut this soundtrack is made for (edits made while it's being made are caught after).
  const madeFor = editSignature(tl);
  if (!totalF) throw new Error('The timeline is empty. Send a blueprint to it, or add a shot, first.');
  onProgress(0.05, 'Listening to the edit');
  const amap = await assetsMap();
  const ids = [...new Set(getTrack(tl, 'main').clips.map((c) => c.assetId).filter(Boolean))];
  const transcripts = await alignedTranscripts(ids);
  const look = lookFor(project, tl, project.look);
  const facts = editFacts(tl, rate, amap, transcripts, look);
  const analyses = new Map();
  for (const id of ids) analyses.set(id, await get('analyses', id));
  const voiceDb = voiceLevel(facts.voiceWindows, analyses);

  // The music.
  let mood = null;
  let music = null;
  let musicTitle = null;
  let why = '';
  let theme = themeFor({ goal: project.goal?.id || null, text: facts.text, brief: project.notes || '' });
  // Your brand's looks come with their own music: fitness upbeat, life advice gentle,
  // motivation cinematic.
  const kind = KIND_MOOD[look.captionStyle] ? look.captionStyle : null;
  if (kind) {
    const label = MOODS.find((m) => m.id === KIND_MOOD[kind]).label;
    const name = Object.fromEntries(BRAND_KINDS)[kind].toLowerCase();
    theme = { ...theme, mood: KIND_MOOD[kind], why: `${label} music, to go with your ${name} look.` };
  }
  if (s.music === 'auto' && keep?.mood) {
    // Made again for a new cut: the same mood as before, not a new guess from what's left.
    mood = keep.mood;
    why = keep.why || `${MOODS.find((m) => m.id === mood)?.label} music, as before.`;
  } else if (s.music === 'auto') {
    mood = theme.mood;
    why = theme.why;
  } else if (MOODS.some((m) => m.id === s.music)) {
    mood = s.music;
    why = `${MOODS.find((m) => m.id === mood).label} music, as you chose.`;
  } else if (String(s.music).startsWith('asset:')) {
    const a = amap.get(s.music.slice(6));
    if (!a) throw new Error('That music file is no longer in the library. Pick another.');
    onProgress(0.15, `Reading “${a.title}”`);
    music = await decodeMusic(a);
    musicTitle = a.title;
    why = `Your track “${a.title}”, turned down while you talk.`;
  }
  const plan = planSoundtrack(facts.edit, { sfx: s.sfx !== false, mood: mood || theme.mood });
  if (!mood && !music && !plan.sfx.length) return { none: true };

  onProgress(0.3, mood ? `Making ${MOODS.find((m) => m.id === mood).label.toLowerCase()} music` : 'Mixing');
  const totalSec = facts.edit.totalSec;
  const out = await runWorker({
    totalSec,
    mood,
    seed: hashSeed(`${project.id}:${mood}`),
    music,
    speech: plan.speech,
    sfx: plan.sfx,
    drop: plan.drop,
    musicVolume: s.musicVolume,
    voiceDb,
  });

  onProgress(0.8, 'Saving the soundtrack');
  const label = mood ? `${MOODS.find((m) => m.id === mood).label} music` : musicTitle ? `“${musicTitle}”` : 'Sound effects';
  const file = new File([out.wav], `soundtrack-${project.id}.wav`, { type: 'audio/wav' });
  let asset = await importFile(file, { role: 'music', title: `Soundtrack · ${project.title}`, tags: ['soundtrack', mood || 'library'] });
  asset = { ...asset, generated: { kind: 'soundtrack', projectId: project.id, mood, musicTitle, why, sfx: plan.sfx, voiceDb, madeAt: now() } };
  await put('assets', asset);

  // Replace the previous soundtrack (and a music file under it) on the audio track.
  tl = await getTimeline(project.id);
  const audio = getTrack(tl, 'audio');
  const old = audio.clips.filter((c) => c.soundtrack || (music && amap.get(c.assetId)?.role === 'music'));
  audio.clips = audio.clips.filter((c) => !old.includes(c));
  const frames = Math.max(1, secondsToFrames(totalSec, asset.rate));
  const sfxNames = plan.sfx.map((x) => SFX[x.kind]?.label.toLowerCase()).filter(Boolean);
  audio.clips.push({
    id: uid('clip'),
    title: `Soundtrack: ${label}${plan.sfx.length ? ` + ${plan.sfx.length} sound effect${plan.sfx.length === 1 ? '' : 's'}` : ''}`,
    assetId: asset.id,
    srcIn: 0,
    srcOut: frames,
    start: 0,
    duration: totalF,
    zoom: 1,
    text: '',
    // The mixer's Music & effects level carries over to a soundtrack made again for a new cut.
    volume: Math.max(0, Math.min(2, Number(tl.mix?.music ?? 1))),
    soundtrack: true,
    // The mixer's music fades carry over too.
    ...(old.find((c) => c.soundtrack)?.fadeIn > 0 ? { fadeIn: old.find((c) => c.soundtrack).fadeIn } : {}),
    ...(old.find((c) => c.soundtrack)?.fadeOut > 0 ? { fadeOut: old.find((c) => c.soundtrack).fadeOut } : {}),
    madeFor,
    instruction: `${why}${sfxNames.length ? ` Sound effects: ${sfxNames.join(', ')}.` : ''}`,
  });
  sortTrack(audio);
  await saveTimeline(tl);
  await put('projects', { ...(await get('projects', project.id)), sound: s, updatedAt: now() });

  // Older soundtracks of this project that nothing uses any more go, to save space.
  const versions = await all('timelineVersions');
  const inUse = new Set([...versions, { timeline: tl }].flatMap((v) => (v.timeline?.tracks || []).flatMap((t) => t.clips.map((c) => c.assetId))));
  for (const a of await all('assets')) {
    if (a.generated?.kind === 'soundtrack' && a.generated.projectId === project.id && a.id !== asset.id && !inUse.has(a.id)) await deleteAsset(a).catch(() => {});
  }
  onProgress(1, 'Soundtrack ready');
  return { asset, mood, musicTitle, why, sfx: plan.sfx, voiceDb, timeline: tl };
}

/**
 * The mood the soundtrack will be made in for 'auto' music: your brand look's music when it has
 * one (fitness upbeat, life advice gentle, motivation cinematic), else the mood the blueprint
 * heard in what you say. said: the words of the edit. Returns { mood, why }.
 */
export function autoMood(project, { said = '', mood = null, why = '' } = {}) {
  const look = lookFor(project, { tracks: [{ id: 'captions', clips: [{ text: said }] }] }, project?.look);
  const kind = KIND_MOOD[look.captionStyle] ? look.captionStyle : null;
  if (kind) {
    const label = MOODS.find((m) => m.id === KIND_MOOD[kind]).label;
    const name = Object.fromEntries(BRAND_KINDS)[kind].toLowerCase();
    return { mood: KIND_MOOD[kind], why: `${label} music, to go with your ${name} look.` };
  }
  const t = mood ? null : themeFor({ goal: project?.goal?.id || null, text: said, brief: project?.notes || '' });
  return { mood: mood || t.mood, why: why || t?.why || '' };
}

const previews = new Map();
/**
 * Music to listen to before it's on the timeline: the same piece the soundtrack is made from
 * (same mood, same seed, the video's length), without your voice and sound effects. music:
 * a mood id, or 'asset:<id>' for a track from your library. Returns an object URL.
 */
export async function previewMusic(project, music, totalSec) {
  if (String(music).startsWith('asset:')) {
    const a = await get('assets', music.slice(6));
    const rec = a?.blobId ? await get('blobs', a.blobId) : null;
    if (!rec?.blob) throw new Error('That music file is no longer in this browser.');
    return URL.createObjectURL(rec.blob);
  }
  const mood = MOODS.some((m) => m.id === music) ? music : 'chill';
  const sec = Math.max(6, Math.min(180, Math.round(totalSec || 30)));
  const key = `${project.id}:${mood}:${sec}`;
  if (!previews.has(key)) {
    previews.set(key, runWorker({ totalSec: sec, mood, seed: hashSeed(`${project.id}:${mood}`), music: null, speech: [], sfx: [], drop: null, musicVolume: 0.9, voiceDb: -16 })
      .then((out) => URL.createObjectURL(new Blob([out.wav], { type: 'audio/wav' })))
      .catch((e) => {
        previews.delete(key);
        throw e;
      }));
  }
  return previews.get(key);
}

// The project's soundtrack clip, if it has one.
export function soundtrackClip(tl) {
  return getTrack(tl, 'audio').clips.find((c) => c.soundtrack) || null;
}

// True when the timeline has a soundtrack made for a different cut than the one it has now.
export function soundtrackStale(tl) {
  const c = soundtrackClip(tl);
  return !!c && (c.madeFor !== editSignature(tl) || c.duration !== editDuration(tl) || c.start !== 0);
}

/**
 * Keeps the soundtrack in step with the cut: when the edit changed after it was made (a
 * shot moved, trimmed, added or removed), it's made again with the same choices, so the
 * music never stops early, runs past the end or puts a sound effect on a cut that moved.
 * Returns the result of buildSoundtrack, or null when nothing needed doing. Runs again if
 * the cut changed while it was being made.
 */
export async function freshSoundtrack(project, { onProgress = () => {} } = {}) {
  for (let tries = 0; tries < 3; tries++) {
    const tl = await getTimeline(project.id);
    if (!soundtrackStale(tl) || !editDuration(tl)) return tries ? { updated: true } : null;
    const c = soundtrackClip(tl);
    const a = (await assetsMap()).get(c.assetId);
    const music = project.sound?.music || (a?.generated?.mood ? a.generated.mood : 'auto');
    const sfx = project.sound?.sfx ?? (a?.generated ? a.generated.sfx?.length > 0 : true);
    onProgress(0, 'Updating the soundtrack to the new cut');
    const keep = a?.generated?.mood ? { mood: a.generated.mood, why: a.generated.why } : null;
    const res = await buildSoundtrack(project, { sound: { music, sfx }, keep, onProgress });
    if (res.none) return res;
  }
  return { updated: true };
}
