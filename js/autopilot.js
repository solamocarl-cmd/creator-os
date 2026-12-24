// One tap from a recording to a finished post: transcribe, measure, edit (Claude directs when
// there's a key), approve, add captions, check, render, write the post caption, and put the
// video on the ready-to-post shelf. Each step is a job, so the Studio crew works on it and
// a failure says which step stopped and why. Steps that can't run (no transcript model
// offline, no Claude key) are skipped with a note, and the post is still made.

import { get, put, uid, now, all } from './db.js';
import { runJob } from './jobs.js';
import {
  createProject, createBlueprint, blueprintSuggestions, alignedTranscript, saveTimeline,
  saveTimelineVersion, assetsMap, getMeta, alignedTranscripts,
} from './store.js';
import { suggestionsToTimeline } from './blueprint.js';
import { buildSoundtrack } from './soundtrack-build.js';
import { MOODS } from './soundtrack.js';
import { checkTimeline } from './timeline.js';
import { analyzeAsset, grabFramesAt } from './media.js';
import { transcribeAsset, ASR_MODELS } from './ai-local.js';
import { hasClaudeKey, directEdit, directorFrameTimes, writePostCaption } from './ai-claude.js';
import { renderInBrowser, saveBrowserRender } from './render-browser.js';
import { findRetakes, joinWords, cleanWords } from './words.js';
import { formatById, formatDna, localCaption, pickSegments, shortTitle } from './posts.js';
import { slugify } from './ui.js';
import { editStats } from './edit-stats.js';
import { reviewEdit, applyFix } from './review.js';
import { styleOf, styleById, styleLook, DEFAULT_STYLE } from './edit-styles.js';

export const STEPS = [
  ['transcribe', 'Hear what you say'],
  ['measure', 'Measure pauses and loudness'],
  ['edit', 'Edit: hook, cuts, retakes'],
  ['assemble', 'Captions and timeline'],
  ['render', 'Make the video'],
  ['caption', 'Write the post caption'],
];

async function usualTags() {
  return (await getMeta('usualTags', '')).split(/[\s,]+/).filter(Boolean);
}

// Transcript and measurements, made once per recording. step(id, state, message, pct).
async function prepare(asset, step) {
  let notes = [];
  let words = await alignedTranscript(asset.id);
  if (!words && asset.hasAudio !== false) {
    step('transcribe', 'running', 'Listening (the speech model downloads once)');
    try {
      const model = await getMeta('asrModel', ASR_MODELS[0].id);
      const language = await getMeta('asrLanguage', null);
      await runJob({ station: 'script', type: 'transcribe', label: `Transcribe ${asset.title}` }, (u) => transcribeAsset(asset, { model, language }, (f, m) => {
        u(f * 100, m);
        step('transcribe', 'running', m, f);
      }).then((t) => ({ summary: `Transcribed ${t.wordCount} words` })));
    } catch (e) {
      notes.push(`No transcript (${e.message}), so cuts follow the sound level and there are no captions.`);
    }
  }
  step('transcribe', 'done', words ? 'Already transcribed' : notes.length ? 'Skipped' : 'Transcribed');
  if (!(await get('analyses', asset.id))) {
    step('measure', 'running', 'Measuring');
    try {
      await runJob({ station: 'reference', type: 'analyze', label: `Measure ${asset.title}` }, (u) => analyzeAsset(asset, (p, m) => {
        u(p, m);
        step('measure', 'running', m, p / 100);
      }));
    } catch (e) {
      notes.push(`Not measured (${e.message}).`);
    }
  }
  step('measure', 'done', 'Measured');
  words = await alignedTranscript(asset.id);
  return { words, notes };
}

// Suggestions a busy creator can take without looking: everything on a track, captions, and
// B-roll only where it was matched to what is said (or to the brief), never a random clip.
function autoApprove(s, goal = null) {
  if (s.action === 'captions') return true;
  // Music and sound effects, except when the job is only to tidy a recording up.
  if (s.action === 'soundtrack') return goal?.id !== 'tidy';
  if (!s.track) return false;
  if (s.track === 'broll') return !!s.assetId && /closest visual match|shares \d+ keyword/.test(s.rationale || '');
  if (s.track === 'audio') return !!s.assetId;
  return true;
}

/**
 * Makes one post from a recording. Returns the post record (status 'ready').
 * opts: { formatId, lengthSec, range: {start,end}|null, title, brief, action, useClaude, onStep, prepared, sound }
 * sound: false for no soundtrack, a mood id or 'asset:<id>' to choose the music, else as the blueprint says.
 * action: what viewers should do at the end (the end card), optional.
 * onStep(stepId, 'running'|'done'|'skipped', message, fraction, facts). facts, once the edit
 * is put together: editStats (what the edit did), for the live view.
 */
/**
 * Puts a fresh Quick Post cut in an editing style and saves the style's look on the project.
 * Returns { timeline, style }.
 */
async function finishInStyle(proj, tl, assets, transcripts) {
  const chosen = styleOf(proj.look);
  const style = chosen || styleById(DEFAULT_STYLE);
  // A style you chose keeps your brand caption face; the default takes the reference look whole.
  const look = { ...(proj.look || {}), ...styleLook(style, chosen ? proj.look : null) };
  const project = { ...proj, look };
  const report = reviewEdit({ timeline: tl, project, assets, transcripts, look });
  const fixes = report.style?.fixes || [];
  let out = tl;
  let patch = null;
  if (fixes.length) {
    const res = applyFix(fixes, { timeline: tl, project, assets, transcripts });
    if (res.changed) {
      out = res.timeline;
      patch = res.lookPatch;
    }
  }
  // Close shots as close as the style's (the cut's own punch-ins included).
  if (style.recipe.zoom > 1) {
    out = structuredClone(out);
    for (const c of out.tracks.find((t) => t.id === 'main')?.clips || []) if ((c.zoom || 1) > 1) c.zoom = style.recipe.zoom;
  }
  await put('projects', { ...(await get('projects', proj.id)), look: { ...look, ...(patch || {}) } });
  return { timeline: out, style };
}

export async function makePost(asset, { formatId = 'tip', lengthSec = null, range = null, title = '', brief = '', action = '', useClaude = true, onStep = () => {}, prepared = null, sound = null } = {}) {
  if (!asset?.blobId) throw new Error('That recording isn\'t stored in this browser. Import it first.');
  if (asset.kind !== 'video') throw new Error('Pick a video recording.');
  const format = formatById(formatId);
  // The format says what the video is for; the edit is cut toward that goal.
  const goal = format.goal ? { id: format.goal, action: format.goal === 'tidy' ? '' : String(action || '').trim(), audience: '' } : null;
  const step = (id, st, msg, f, facts) => onStep(id, st, msg, f, facts);
  const { words, notes } = prepared || await prepare(asset, step);
  const notesOut = [...notes];
  const inRange = range && words ? words.filter((w) => w.s >= range.start - 0.05 && w.e <= range.end + 0.05) : words;

  // Edit.
  step('edit', 'running', 'Choosing the hook and cuts');
  const project = await createProject({ title: title || shortTitle(inRange?.length ? joinWords(cleanWords(inRange).slice(0, 12)) : asset.title) || asset.title, rate: asset.rate });
  await put('projects', { ...project, goal, quick: { formatId, lengthSec, range, createdAt: now() } });
  let ai = null;
  const dnaOverrides = formatDna(formatId, lengthSec);
  if (useClaude && inRange?.length >= 6 && (await hasClaudeKey())) {
    try {
      step('edit', 'running', 'Claude is watching and reading the recording');
      const frames = await grabFramesAt(asset, directorFrameTimes(inRange, asset.durationSec, 12).filter((t) => !range || (t >= range.start && t <= range.end)), 384).catch(() => []);
      ai = await directEdit({ project, source: asset, words: inRange, brief, goal, dna: { ...dnaOverrides }, refNotes: `Format: ${format.label}. ${format.hint}`, frames, measures: await get('analyses', asset.id), hints: findRetakes(inRange) });
    } catch (e) {
      notesOut.push(`Claude didn't direct this one (${e.message}); the app's own rules edited it.`);
    }
  }
  const bp = await runJob({ station: 'director', type: 'blueprint', label: `Blueprint for ${project.title}`, projectId: project.id }, async () => {
    const b = await createBlueprint({ ...project, goal }, { source: asset, direction: 'dna', brief, ai, range, dnaOverrides, goal });
    return { ...b, summary: `Blueprint v${b.version}` };
  });
  const left = bp.summary.dropped?.length || 0;
  step('edit', 'done', `${bp.summary.kept != null ? `${bp.summary.kept} line${bp.summary.kept === 1 ? '' : 's'} kept${left ? `, ${left} left out` : ''}. ` : ''}${bp.summary.retakes ? `${bp.summary.retakes} retake${bp.summary.retakes === 1 ? '' : 's'} removed. ` : ''}${bp.summary.hook ? 'Opens on the strongest line.' : 'Kept in order.'}`);

  // Approve and assemble.
  step('assemble', 'running', 'Putting it together');
  const suggestions = await blueprintSuggestions(bp.id);
  for (const s of suggestions) {
    s.status = autoApprove(s, goal) || (s.action === 'soundtrack' && typeof sound === 'string') ? 'approved' : 'rejected';
    await put('suggestions', s);
  }
  let proj = await get('projects', project.id);
  let soundNote = '';
  let sfxCount = 0;
  let moodLabel = '';
  let styleName = '';
  const { version, timeline } = await runJob({ station: 'editor', type: 'assemble', label: `Assemble ${project.title}`, projectId: project.id }, async () => {
    const ids = suggestions.filter((x) => x.track === 'main' && x.assetId).map((x) => x.assetId);
    const captions = { projectRate: proj.rate, assets: await assetsMap(), transcripts: await alignedTranscripts(ids), brief: [brief, title].filter(Boolean).join(' '), action };
    let tl = suggestionsToTimeline(proj.id, suggestions, null, { captions });
    // Finished in your editing style: the one in your Editing DNA, or else the talking-head
    // style measured from your reference videos (tight pauses, close and wide in turn, one
    // word captions, a headline hook). Before the soundtrack, so the music follows this cut.
    try {
      step('assemble', 'running', 'Editing in your style');
      const styled = await finishInStyle(proj, tl, captions.assets, captions.transcripts);
      tl = styled.timeline;
      styleName = styled.style.name;
      // The style's look is on the project now: the soundtrack and the render use it.
      proj = await get('projects', proj.id);
    } catch (e) {
      notesOut.push(`The editing style wasn't applied (${e.message}).`);
    }
    await saveTimeline(tl);
    await put('blueprints', { ...bp, status: 'applied' });
    // Music in the mood of the video and sound effects, made for this exact cut.
    const st = suggestions.find((x) => x.action === 'soundtrack' && x.status === 'approved');
    if (st && sound !== false) {
      try {
        step('assemble', 'running', 'Making the music and sound effects');
        const r = await buildSoundtrack(proj, { sound: { music: typeof sound === 'string' ? sound : st.music || 'auto', sfx: st.sfx !== false } });
        if (r.timeline) tl = r.timeline;
        sfxCount = r.sfx?.length || 0;
        moodLabel = r.mood ? MOODS.find((m) => m.id === r.mood)?.label || r.mood : r.musicTitle || '';
        if (!r.none) soundNote = `${r.mood ? `${MOODS.find((m) => m.id === r.mood)?.label || r.mood} music` : r.musicTitle ? `“${r.musicTitle}”` : 'Sound'}${r.sfx.length ? ` + ${r.sfx.length} sound effect${r.sfx.length === 1 ? '' : 's'}` : ''}`;
      } catch (e) {
        notesOut.push(`No soundtrack this time (${e.message}).`);
      }
    }
    const saved = await saveTimelineVersion(await get('projects', proj.id), tl, 'Made by Quick Post');
    return { ...saved, timeline: tl, summary: `Timeline v${saved.version.version}` };
  });
  const amap = await assetsMap();
  const issues = checkTimeline(timeline, proj, amap);
  const errors = issues.filter((i) => i.severity === 'error');
  if (errors.length) throw Object.assign(new Error(`The edit needs a fix before it can be made: ${errors[0].message}`), { projectId: proj.id });
  const capCount = timeline.tracks.find((t) => t.id === 'captions')?.clips.length || 0;
  const stats = editStats(timeline, { rate: proj.rate, fromSec: range ? range.end - range.start : asset.durationSec, summary: bp.summary, sfx: sfxCount, mood: moodLabel });
  stats.style = styleName;
  step('assemble', 'done', `${styleName ? `${styleName}. ` : ''}${capCount ? `${capCount} captions` : 'No captions (no transcript)'}${soundNote ? `, ${soundNote}` : ''}`, 1, stats);

  // Render.
  step('render', 'running', 'Starting');
  const filename = `${slugify(proj.title) || 'post'}.mp4`;
  const out = await runJob({ station: 'render', type: 'browser-render', label: `Render ${proj.title}`, projectId: proj.id }, async (u) => {
    const r = await renderInBrowser({ project: proj, timeline: version.snapshot, assets: amap, settings: { timelineVersion: version, filename }, onProgress: (f, m) => {
      u(f * 100, m);
      step('render', 'running', m, f);
    } });
    await saveBrowserRender(proj, r.report);
    return { ...r, summary: `${r.report.verified ? 'Verified' : 'Unverified'} MP4` };
  });
  step('render', 'done', `${out.report.output.durationSec.toFixed(1)} s video${out.report.verified ? ', checked' : ''}`);

  // Caption.
  step('caption', 'running', 'Writing');
  // What is actually said in the finished edit, in the order it plays (not the lines cut out).
  const toSec = (f) => (f * asset.rate.den) / asset.rate.num;
  const played = words?.length ? (timeline.tracks.find((t) => t.id === 'main')?.clips || [])
    .filter((c) => c.assetId === asset.id)
    .flatMap((c) => cleanWords(words).filter((w) => w.s >= toSec(c.srcIn) - 0.05 && w.e <= toSec(c.srcOut) + 0.05)) : [];
  const spoken = played.length ? joinWords(played) : inRange?.length ? joinWords(cleanWords(inRange)) : '';
  const tags = await usualTags();
  // The title: yours if you gave one, otherwise the strongest line said (not just the first).
  let cap = localCaption({ text: spoken || proj.title, title: title || (spoken ? '' : proj.title), usualTags: tags });
  let captionBy = 'app';
  if (useClaude && spoken && (await hasClaudeKey())) {
    try {
      const c = await writePostCaption({ title: proj.title, text: spoken, usualTags: tags, formatLabel: format.label });
      if (c.caption) {
        cap = { caption: c.hashtags.length && !/#\w/.test(c.caption) ? `${c.caption}\n\n${c.hashtags.map((t) => `#${t}`).join(' ')}` : c.caption, hashtags: c.hashtags, title: title || c.title || cap.title };
        captionBy = 'claude';
      }
    } catch (e) {
      notesOut.push(`Caption written by the app: Claude was unavailable (${e.message}).`);
    }
  }
  step('caption', 'done', captionBy === 'claude' ? 'Written by Claude' : 'Written from what you said');

  // Save to the shelf.
  const blobId = uid('blob');
  await put('blobs', { id: blobId, blob: out.blob });
  const post = {
    id: uid('post'),
    title: cap.title || proj.title,
    caption: cap.caption,
    hashtags: cap.hashtags,
    captionBy,
    blobId,
    filename,
    size: out.blob.size,
    durationSec: out.report.output.durationSec,
    audioCodec: out.report.output.audioCodec,
    verified: out.report.verified,
    projectId: proj.id,
    sourceAssetId: asset.id,
    range,
    formatId,
    edit: stats,
    status: 'ready',
    notes: notesOut,
    createdAt: now(),
    updatedAt: now(),
  };
  await put('posts', post);
  if (cap.title && cap.title !== proj.title) await put('projects', { ...(await get('projects', proj.id)), title: cap.title, updatedAt: now() });
  return post;
}

/**
 * Several posts from one long recording: the strongest parts (whole sentences, no retakes),
 * each edited, captioned and rendered onto the shelf. onPart(i, n, seg) before each one.
 */
export async function makeShorts(asset, { count = 3, formatId = 'tip', lengthSec = 40, action = '', useClaude = true, sound = null, onStep = () => {}, onPart = () => {} } = {}) {
  const prepared = await prepare(asset, onStep);
  if (!prepared.words?.length) throw new Error(`Making several shorts needs a transcript of “${asset.title}”, to find where each part starts and ends. ${prepared.notes[0] || ''}`.trim());
  const used = (await all('posts')).filter((p) => p.sourceAssetId === asset.id && p.range).map((p) => p.range);
  const skip = [...findRetakes(prepared.words), ...used];
  const segs = pickSegments(prepared.words, { count, targetSec: lengthSec, minSec: Math.min(12, lengthSec * 0.5), maxSec: Math.max(lengthSec * 1.8, 30), skip });
  if (!segs.length) throw new Error(`“${asset.title}” has no unused part long enough for a ${lengthSec} s post.`);
  const posts = [];
  for (const [i, seg] of segs.entries()) {
    onPart(i, segs.length, seg);
    posts.push(await makePost(asset, { formatId, lengthSec, range: { start: Math.max(0, seg.start - 0.15), end: Math.min(asset.durationSec, seg.end + 0.3) }, title: seg.title, action, useClaude, sound, onStep, prepared }));
  }
  return posts;
}

// How many shorts a recording could make, for the button label.
export function shortsAvailable(asset, lengthSec = 40) {
  return Math.max(0, Math.min(5, Math.floor((asset?.durationSec || 0) / (lengthSec * 1.2))));
}
