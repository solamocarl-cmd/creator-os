// One tap from a recording to a finished post: transcribe, measure, edit (Claude directs when
// there's a key), approve, add captions, check, render, write the post caption, and put the
// video on the ready-to-post shelf. Each step is a job, so the Studio crew works on it and
// a failure says which step stopped and why. Steps that can't run (no transcript model
// offline, no Claude key) are skipped with a note, and the post is still made.

import { addScenes } from './scenes.js';
import { templateById, applyTemplate } from './templates.js';
import { checkTranscript, designEdit, reviewEditTeam, creatorAbout, wordsDid, designDid, reviewDid, storyDid } from './ai-team.js';
import { specNotes, memberById, applyDesign, editLines } from './team.js';
import { get, put, uid, now, all } from './db.js';
import { runJob } from './jobs.js';
import {
  createProject, createBlueprint, blueprintSuggestions, alignedTranscript, saveTimeline,
  saveTimelineVersion, assetsMap, getMeta, alignedTranscripts, getTimeline,
} from './store.js';
import { suggestionsToTimeline } from './blueprint.js';
import { buildSoundtrack } from './soundtrack-build.js';
import { MOODS } from './soundtrack.js';
import { checkTimeline } from './timeline.js';
import { analyzeAsset, grabFramesAt } from './media.js';
import { transcribeAsset, asrModel, staleTranscript, untimedTranscript, timeTranscript } from './ai-local.js';
import { hasClaudeKey, directEdit, directorFrameTimes, writePostCaption, writeHeadlines } from './ai-claude.js';
import { renderInBrowser, saveBrowserRender } from './render-browser.js';
import { findRetakes, joinWords, cleanWords } from './words.js';
import { formatById, formatDna, localCaption, pickSegments, shortTitle } from './posts.js';
import { slugify } from './ui.js';
import { editStats } from './edit-stats.js';
import { findFocus, focusTimes } from './face.js';
import { reviewEdit, applyFix, spokenWords, burnedIn, coverLook } from './review.js';
import { headlineOptions } from './headlines.js';
import { sentences } from './words.js';
import { styleOf, styleById, styleLook, withDesigner, DEFAULT_STYLE } from './edit-styles.js';
import { designByRules, addTransitions } from './free-design.js';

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
// Listening and measuring run at the same time: the speech model works in its own thread
// while the picture and sound are measured here, so the slower of the two sets the time
// (before, one waited for the other). The transcript is lined up with the measured pauses
// once both are done.
async function prepare(asset, step) {
  const listenNotes = [];
  const lookNotes = [];
  const listen = (async () => {
    // A transcript from the older, less accurate transcription is heard again.
    const saved = await get('transcripts', asset.id);
    const stale = staleTranscript(saved);
    let heard = null;
    let failed = null;
    let timed = false;
    // A transcript with Whisper's own word times: lined up with the sound (the words stay).
    if (!stale && untimedTranscript(saved) && asset.blobId) {
      step('transcribe', 'running', 'Lining up every word with your voice');
      try {
        await runJob({ station: 'script', type: 'transcribe', label: `Time the words of ${asset.title}` }, (u) => timeTranscript(asset, (f, m) => {
          u(f * 100, m);
          step('transcribe', 'running', m, f);
        }).then((t) => ({ summary: `Lined up ${t.aligned} of ${t.wordCount} words` })));
        timed = true;
      } catch (e) {
        listenNotes.push(`Word times are Whisper's own (they could not be lined up with your voice: ${e.message}).`);
      }
    }
    const words = stale ? null : await alignedTranscript(asset.id);
    if (!words && asset.hasAudio !== false) {
      step('transcribe', 'running', 'Listening (the speech model downloads once)');
      try {
        const model = await asrModel();
        const language = await getMeta('asrLanguage', null);
        await runJob({ station: 'script', type: 'transcribe', label: `Transcribe ${asset.title}` }, (u) => transcribeAsset(asset, { model, language }, (f, m) => {
          u(f * 100, m);
          step('transcribe', 'running', m, f);
        }).then((t) => {
          heard = t.language;
          if (t.note) listenNotes.push(t.note);
          return { summary: `Transcribed ${t.wordCount} words` };
        }));
      } catch (e) {
        failed = e.message;
        listenNotes.push(`No transcript (${e.message}), so cuts follow the sound level and there are no captions.`);
      }
    }
    const LANG = { tl: 'Tagalog / Taglish', en: 'English', es: 'Spanish' };
    step('transcribe', 'done', words ? (timed ? 'Already transcribed · every word lined up with your voice' : 'Already transcribed') : failed ? `No captions this time: ${failed}` : `Transcribed${heard ? ` (heard ${LANG[heard] || heard})` : ''}`);
  })();
  const look = (async () => {
    // The face finder's pictures come from the measuring pass when there is one.
    let pictures = null;
    if (!(await get('analyses', asset.id))) {
      step('measure', 'running', 'Measuring');
      try {
        const res = await runJob({ station: 'reference', type: 'analyze', label: `Measure ${asset.title}` }, (u) => analyzeAsset(asset, (p, m) => {
          u(p, m);
          step('measure', 'running', m, p / 100);
        }, { snapTimes: asset.focus === undefined ? focusTimes(asset.durationSec) : [] }));
        pictures = res?.snaps || null;
      } catch (e) {
        lookNotes.push(`Not measured (${e.message}).`);
      }
    }
    // Where you are in the picture, so close shots and push-ins aim at your face.
    if (asset.focus === undefined) {
      step('measure', 'running', 'Finding you in the picture');
      try {
        const focus = await findFocus(asset, { frames: pictures });
        if (focus) asset.focus = focus;
      } catch (e) {
        lookNotes.push(`Shots are centred: the face finder didn't load (${e.message}).`);
      }
    }
    step('measure', 'done', asset.focus ? 'Measured, and found you in the picture' : 'Measured');
  })();
  await Promise.all([listen, look]);
  const words = await alignedTranscript(asset.id);
  return { words, notes: [...listenNotes, ...lookNotes] };
}

// Started early: listening and measuring begin as soon as a recording is chosen (while you
// pick the format and length), and Make joins the work already under way instead of starting
// it again. One run per recording at a time; whoever waits sees its steps.
const preparing = new Map();

function startPrepare(asset) {
  const entry = { steps: new Set(), last: new Map() };
  const step = (...a) => {
    entry.last.set(a[0], a);
    for (const fn of entry.steps) fn(...a);
  };
  entry.promise = prepare({ ...asset }, step).finally(() => preparing.delete(asset.id));
  preparing.set(asset.id, entry);
  return entry;
}

/** What the early start is doing for a recording now, in a few words (or ''). */
/**
 * Reads whether a video already has words burned into it (once; kept on the asset as
 * burnedText). Never fails: a video it can't read counts as clean.
 */
export async function checkBurnedText(assetId) {
  const a = await get('assets', assetId);
  if (!a || a.kind !== 'video' || a.burnedText !== undefined) return a?.burnedText || null;
  let b = null;
  try {
    b = await (await import('./ref-reader.js')).readBurnedText(a);
  } catch { /* can't read its frames: clean */ }
  const now2 = await get('assets', assetId);
  if (now2) await put('assets', { ...now2, burnedText: b });
  return b;
}

export function preparingState(assetId) {
  const e = preparing.get(assetId);
  if (!e) return '';
  const running = [...e.last.values()].filter((a) => a[1] === 'running');
  const a = running[running.length - 1];
  if (!a) return 'getting ready';
  const msg = String(a[2] || '').replace(/\s*\(\d+%\)$/, '');
  return `${msg}${a[3] ? ` ${Math.round(a[3] * 100)}%` : ''}`.trim();
}

/** Starts listening to and measuring a recording now, in the background. */
export function prepareAhead(asset) {
  if (!asset?.id || asset.kind !== 'video' || !asset.blobId || preparing.has(asset.id)) return;
  startPrepare(asset).promise.catch(() => {});
}

async function prepared(asset, step) {
  const entry = preparing.get(asset.id) || startPrepare(asset);
  for (const a of entry.last.values()) step(...a);
  entry.steps.add(step);
  try {
    const out = await entry.promise;
    // What the run found about the recording (your face, whether it has sound) is saved
    // with it; this copy of the recording gets it too.
    const fresh = await get('assets', asset.id);
    if (fresh) {
      if (fresh.focus !== undefined) asset.focus = fresh.focus;
      if (fresh.hasAudio !== undefined) asset.hasAudio = fresh.hasAudio;
    }
    return out;
  } finally {
    entry.steps.delete(step);
  }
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
async function finishInStyle(proj, tl, assets, transcripts, { useClaude = false, brief = '' } = {}) {
  const chosen = styleOf(proj.look);
  const style = chosen || styleById(DEFAULT_STYLE);
  // A style you chose keeps your brand caption face; the default takes the reference look whole.
  const look = { ...(proj.look || {}), ...styleLook(style, chosen ? proj.look : null) };
  const project = { ...proj, look };
  const report = reviewEdit({ timeline: tl, project, assets, transcripts, look });
  // The headline: three choices from what is kept in the cut (Claude's when your key is set),
  // the best one on the video, the others kept to switch to in the editor.
  const heard = spokenWords(tl, proj.rate, assets, transcripts);
  let headlines = headlineOptions(sentences(heard), { title: proj.title });
  if (useClaude && heard.length >= 6 && (await hasClaudeKey())) {
    try {
      const mine = await writeHeadlines({ text: heard.map((w) => w.w).join(' '), title: proj.title, brief });
      if (mine.length) headlines = [...mine, ...headlines].slice(0, 3);
    } catch {}
  }
  // The opening title you typed is the headline.
  const typed = String(brief || '').split('\n')[0].trim().replace(/[.…]+$/, '');
  if (typed) headlines = [{ text: typed, why: 'yours' }, ...headlines.filter((x) => x.text.toLowerCase() !== typed.toLowerCase())].slice(0, 3);
  const fixes = (report.style?.fixes || []).map((f) => (f.kind === 'add-title' && headlines[0] ? { ...f, text: headlines[0].text, label: `Add a title card: “${headlines[0].text}”` } : f));
  let out = tl;
  let patch = null;
  if (fixes.length) {
    const res = applyFix(fixes, { timeline: tl, project, assets, transcripts });
    if (res.changed) {
      out = res.timeline;
      patch = res.lookPatch;
      // The style's own look fix carries its caption face; the face already settled above
      // (yours, or the one the look you picked sets) stays.
      if (patch?.captionStyle && look.captionStyle && patch.captionStyle !== look.captionStyle) {
        patch = { ...patch };
        delete patch.captionStyle;
      }
    }
  }
  // A title card the cut already had shows the best headline too (not a line cut off with “…”).
  if (headlines[0]) {
    const card = out.tracks.find((t) => t.id === 'captions')?.clips.find((c) => c.role === 'title');
    if (card && card.text !== headlines[0].text) {
      out = structuredClone(out);
      out.tracks.find((t) => t.id === 'captions').clips.find((c) => c.id === card.id).text = headlines[0].text;
    }
  }
  // Close shots as close as the style's (the cut's own punch-ins included), and its slow push-in.
  if (style.recipe.zoom > 1 || style.recipe.push > 0) {
    out = structuredClone(out);
    for (const c of out.tracks.find((t) => t.id === 'main')?.clips || []) {
      // A key word's punch-in stays harder than the others.
      if (style.recipe.zoom > 1 && (c.zoom || 1) > 1) c.zoom = c.keyPunch ? Number(Math.min(1.45, style.recipe.zoom + 0.12).toFixed(2)) : style.recipe.zoom;
      if (style.recipe.push > 0 && c.assetId && c.push == null) c.push = style.recipe.push;
    }
  }
  // A style that keeps the picture clean (a documentary, a silent vlog) has no icons or big words.
  if (style.recipe.graphics === false) {
    out = structuredClone(out);
    const caps = out.tracks.find((t) => t.id === 'captions');
    // A designer look has no title box either: its pages and captions carry the words.
    if (caps) caps.clips = caps.clips.filter((c) => c.role !== 'icon' && c.role !== 'big' && !(style.recipe.scenes && c.role === 'title'));
  }
  // A style copied by the reference watcher says which graphics the reference has.
  const drop = new Set([style.recipe.bigWords === false && 'big', style.recipe.icons === false && 'icon', style.recipe.chapters === false && 'chapter'].filter(Boolean));
  if (drop.size) {
    out = structuredClone(out);
    const caps = out.tracks.find((t) => t.id === 'captions');
    if (caps) caps.clips = caps.clips.filter((c) => !drop.has(c.role));
  }
  // The reference's transitions on the cuts (a flash, a dip to black), as often as it has them.
  if (style.recipe.transitions?.kind) out = addTransitions(out, style.recipe.transitions, proj.rate);
  // A designer style's full-screen pages (a list, a question, a chart…), from what you say.
  // (From the words as they are now: the style's fixes above can tighten the cut.)
  if (style.recipe.scenes && heard.length >= 6) out = addScenes(out, spokenWords(out, proj.rate, assets, transcripts), proj.rate).timeline;
  // Words already burned into the recording (an earlier edit's captions): covered with a band,
  // the new captions on it, so the two never show over each other.
  const burned = burnedIn(out, assets);
  const cover = burned && !look.cover && look.cover !== null ? coverLook(burned.area, burned.titleArea, patch?.captionStyle || look.captionStyle) : null;
  await put('projects', { ...(await get('projects', proj.id)), look: { ...look, ...(patch || {}), ...(cover || {}) }, headlines });
  return { timeline: out, style, headlines };
}

/**
 * A recording in, a post out: transcribe, measure, cut, caption and style it, then make the MP4
 * and write the caption. watchFirst: stop once the edit is made (the project keeps a draft) so
 * you can watch it; finishPost(projectId) makes the video when you say so. styleId: the editing
 * style to cut in (else yours, else the default). seriesId: the series this post is part of.
 */
export async function makePost(asset, { formatId = 'tip', lengthSec = null, range = null, title = '', brief = '', action = '', useClaude = true, onStep = () => {}, prepared: ready = null, sound = null, watchFirst = false, styleId = null, seriesId = null, look: lookPatch = null, style: givenStyle = null, template: templateId = null } = {}) {
  // A template (templates.js): its cards and animations go on the edit once it is styled.
  // A copied reference that follows a template (its "myth… fact…") brings it along.
  const tplId = templateId || (givenStyle || (styleId ? styleById(styleId) : null))?.template || null;
  const tpl = tplId ? templateById(tplId) || null : null;
  if (!asset?.blobId) throw new Error('That recording isn\'t stored in this browser. Import it first.');
  if (asset.kind !== 'video') throw new Error('Pick a video recording.');
  const format = formatById(formatId);
  // The format says what the video is for; the edit is cut toward that goal.
  const goal = format.goal ? { id: format.goal, action: format.goal === 'tidy' ? '' : String(action || '').trim(), audience: '' } : null;
  const step = (id, st, msg, f, facts) => onStep(id, st, msg, f, facts);
  let { words, notes } = ready || await prepared(asset, step);
  const notesOut = [...notes];
  // The AI team (ai-team.js), with your Claude key: each specialist its own request.
  const team = useClaude && words?.length >= 6 && (await hasClaudeKey());
  const teamDid = [];
  const did = (id, text, failed = false) => {
    teamDid.push({ id, did: text, failed });
    if (failed) notesOut.push(`${memberById(id).name} ${text}.`);
  };
  if (team) {
    try {
      step('edit', 'running', 'Word checker is reading what you said');
      const r = await runJob({ station: 'script', type: 'team-words', label: `Word checker: ${asset.title}` }, async () => {
        const out = await checkTranscript(asset, { title });
        return { ...out, summary: wordsDid(out) };
      });
      did('words', wordsDid(r));
      // The fixed words, timed from the sound too.
      if (r.applied?.length && !r.already && asset.blobId) {
        step('edit', 'running', 'Lining up the fixed words with your voice');
        await timeTranscript(asset).catch((e) => notesOut.push(`The fixed words keep the old words' times (${e.message}).`));
      }
      words = (await alignedTranscript(asset.id)) || words;
    } catch (e) {
      did('words', `didn't run (${e.message})`, true);
    }
  }
  const inRange = range && words ? words.filter((w) => w.s >= range.start - 0.05 && w.e <= range.end + 0.05) : words;

  // Edit.
  step('edit', 'running', 'Choosing the hook and cuts');
  const created = await createProject({ title: title || shortTitle(inRange?.length ? joinWords(cleanWords(inRange).slice(0, 12)) : asset.title) || asset.title, rate: asset.rate });
  // The series' style (or the one picked), on the project before the cut is styled.
  // style: a style object (one copied from a video you dropped), else the library's by id.
  const pickStyle = withDesigner(givenStyle || (styleId ? styleById(styleId) : null));
  let startLook = pickStyle ? { ...(created.look || {}), ...styleLook(pickStyle, created.look) } : created.look;
  // look: what the chosen look card sets on top (a caption face, its colour).
  if (lookPatch) startLook = { ...(startLook || {}), ...lookPatch };
  // (Everything below saves this copy back, so it carries the look: a stale copy lost it.)
  const project = { ...created, look: startLook, goal, quick: { formatId, lengthSec, range, seriesId, templateId: tpl?.id || null, createdAt: now() }, ...(tpl ? { template: tpl.id } : {}) };
  await put('projects', project);
  let ai = null;
  const dnaOverrides = formatDna(formatId, lengthSec);
  // What the reference watcher saw in the video you copied, for the story editor and designer.
  const spec = pickStyle?.spec || styleOf(startLook)?.spec || null;
  if (useClaude && inRange?.length >= 6 && (await hasClaudeKey())) {
    try {
      step('edit', 'running', 'Story editor is watching and reading the recording');
      const frames = await grabFramesAt(asset, directorFrameTimes(inRange, asset.durationSec, 12).filter((t) => !range || (t >= range.start && t <= range.end)), 384).catch(() => []);
      const refNotes = [
        `Format: ${format.label}. ${format.hint}`,
        `About the creator: ${await creatorAbout()}`,
        spec ? `The video they want theirs to look like: ${specNotes(spec)}` : '',
        tpl ? `Template: ${tpl.name}. ${tpl.what} Keep its structure: ${tpl.script.join(' / ')}` : '',
      ].filter(Boolean).join('\n');
      ai = await runJob({ station: 'director', type: 'team-story', label: `Story editor: ${project.title}`, projectId: project.id }, async () => {
        const d = await directEdit({ project, source: asset, words: inRange, brief, goal, dna: { ...dnaOverrides }, refNotes, frames, measures: await get('analyses', asset.id), hints: findRetakes(inRange) });
        return { ...d, summary: storyDid(d) };
      });
      did('story', storyDid(ai));
    } catch (e) {
      did('story', `didn't run (${e.message}); the app's own rules cut it`, true);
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
  let headlines = [];
  const { version, timeline } = await runJob({ station: 'editor', type: 'assemble', label: `Assemble ${project.title}`, projectId: project.id }, async () => {
    const ids = suggestions.filter((x) => x.track === 'main' && x.assetId).map((x) => x.assetId);
    // Words already burned into the recording (read once, kept on it): covered in the style step.
    for (const id of new Set(ids)) await checkBurnedText(id);
    const captions = { projectRate: proj.rate, assets: await assetsMap(), transcripts: await alignedTranscripts(ids), brief: [brief, title].filter(Boolean).join(' '), action };
    let tl = suggestionsToTimeline(proj.id, suggestions, null, { captions });
    // Finished in your editing style: the one in your Editing DNA, or else the talking-head
    // style measured from your reference videos (tight pauses, close and wide in turn, one
    // word captions, a headline hook). Before the soundtrack, so the music follows this cut.
    try {
      step('assemble', 'running', 'Editing in your style');
      const styled = await finishInStyle(proj, tl, captions.assets, captions.transcripts, { useClaude, brief });
      tl = styled.timeline;
      styleName = styled.style.name;
      headlines = styled.headlines || [];
      // The style's look is on the project now: the soundtrack and the render use it.
      proj = await get('projects', proj.id);
      // A name the app made up (the first words said, often a hello) becomes the headline.
      if (!title && headlines[0]?.text) {
        proj = { ...proj, title: shortTitle(headlines[0].text) || proj.title };
        await put('projects', proj);
      }
    } catch (e) {
      notesOut.push(`The editing style wasn't applied (${e.message}).`);
    }
    // The template: its look back on top of the style's, its cards and animations on the edit.
    if (tpl) {
      const res = applyTemplate(tl, tpl, proj.rate);
      tl = res.timeline;
      proj = { ...(await get('projects', proj.id)) };
      proj.look = { ...(proj.look || {}), ...(lookPatch || {}), template: tpl.id };
      await put('projects', proj);
      notesOut.push(`${tpl.name} template: ${res.added.cards ? `${res.added.cards} card${res.added.cards === 1 ? '' : 's'} from what you said, ` : ''}${res.added.animations} animation${res.added.animations === 1 ? '' : 's'}.`);
    }
    // The graphics designer: the headline and, line by line, the graphics, from what you say.
    if (team) {
      try {
        step('assemble', 'running', 'Graphics designer is designing it');
        const fresh = await get('projects', proj.id);
        const d = await runJob({ station: 'editor', type: 'team-design', label: `Graphics designer: ${fresh.title}`, projectId: proj.id }, async () => {
          const out = await designEdit({ project: fresh, timeline: tl, assets: captions.assets, transcripts: captions.transcripts, template: tpl, spec });
          return { ...out, summary: designDid(out) };
        });
        tl = d.timeline;
        proj = { ...fresh, look: { ...(fresh.look || {}), ...(d.lookPatch || {}) } };
        if (d.headline) {
          headlines = [{ text: d.headline, why: 'Graphics designer', by: 'claude' }, ...headlines.filter((x) => x.text !== d.headline)].slice(0, 3);
          proj.headlines = headlines;
          if (!title) proj.title = shortTitle(d.headline) || proj.title;
        }
        await put('projects', proj);
        did('design', designDid(d));
      } catch (e) {
        did('design', `didn't run (${e.message}); the app's own graphics are on`, true);
      }
    } else if (spec && styleOf(proj.look)?.recipe.graphics !== false) {
      // No key: the app's own designer, as much as the copied video has, from what you say.
      try {
        const heard = spokenWords(tl, proj.rate, captions.assets, captions.transcripts);
        const lines = editLines(heard);
        if (lines.length >= 2) {
          const design = designByRules(lines, { spec, template: tpl });
          const out = applyDesign(tl, design, lines, proj.rate, { template: tpl, spoken: heard });
          tl = out.timeline;
          const a = out.added;
          const bits = [a.card && `${a.card} card${a.card === 1 ? '' : 's'}`, a.big && `${a.big} big word${a.big === 1 ? '' : 's'}`, a.icon && `${a.icon} icon${a.icon === 1 ? '' : 's'}`, a.animation && `${a.animation} animation${a.animation === 1 ? '' : 's'}`].filter(Boolean);
          if (bits.length) notesOut.push(`Graphics like the video you copied: ${bits.join(', ')}, from what you said.`);
          proj = { ...(await get('projects', proj.id)) };
          if (out.lookPatch?.keyWords) proj.look = { ...(proj.look || {}), keyWords: true };
          // What it placed and what its checks refused, as the paid designer keeps.
          proj.freeDesign = { added: out.added, rejected: out.rejected.slice(0, 20), at: Date.now() };
          await put('projects', proj);
        }
      } catch (e) {
        notesOut.push(`The app's designer didn't run (${e.message}).`);
      }
    }
    // A style with a clean picture (a designer look, a documentary) keeps it clean: whatever
    // the designers added on top of it (icons, big words, cards) comes off again.
    const kept = styleOf((await get('projects', proj.id))?.look);
    if (kept?.recipe.graphics === false) {
      const caps = tl.tracks.find((t) => t.id === 'captions');
      const off = new Set(['icon', 'big', 'chapter', ...(kept.recipe.scenes ? ['title'] : [])]);
      if (caps?.clips.some((c) => off.has(c.role))) {
        tl = structuredClone(tl);
        const c2 = tl.tracks.find((t) => t.id === 'captions');
        c2.clips = c2.clips.filter((c) => !off.has(c.role));
      }
      if (kept.recipe.scenes) {
        const p2 = await get('projects', proj.id);
        await put('projects', { ...p2, look: { ...(p2.look || {}), punchText: kept.recipe.look.punchText, emojis: false, titleLook: null } });
        proj = { ...(await get('projects', proj.id)) };
      }
    }
    await saveTimeline(tl);
    await put('blueprints', { ...bp, status: 'applied' });
    // Music in the mood of the video and sound effects, made for this exact cut.
    const st = suggestions.find((x) => x.action === 'soundtrack' && x.status === 'approved');
    // A reference with no music: none here either, unless you chose some.
    const noMusic = styleOf((await get('projects', proj.id))?.look)?.recipe.music === false && typeof sound !== 'string';
    if (noMusic) notesOut.push('No music: the video you copied has none.');
    if (st && sound !== false && !noMusic) {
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
    // The reviewer watches the finished edit and fixes text on screen.
    if (team) {
      try {
        step('assemble', 'running', 'Reviewer is watching the edit');
        const fresh = await get('projects', proj.id);
        const r = await runJob({ station: 'qa', type: 'team-review', label: `Reviewer: ${fresh.title}`, projectId: proj.id }, async () => {
          const out = await reviewEditTeam({ project: fresh, timeline: tl, assets: captions.assets, transcripts: captions.transcripts, spec });
          return { ...out, summary: reviewDid(out), said: out.summary };
        });
        tl = r.timeline;
        proj = { ...fresh, look: { ...(fresh.look || {}), ...(r.lookPatch || {}) }, teamReview: { score: r.score, summary: r.said, notes: r.notes, applied: r.applied, at: r.at } };
        await put('projects', proj);
        await saveTimeline(tl);
        did('review', reviewDid({ ...r, summary: r.said }));
      } catch (e) {
        did('review', `didn't run (${e.message})`, true);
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
  stats.team = teamDid;
  const onVideo = timeline.tracks.find((t) => t.id === 'captions')?.clips.find((c) => c.role === 'title')?.text || null;
  stats.headline = onVideo;
  stats.headlines = headlines.map((x) => x.text).filter((x) => x !== onVideo).slice(0, 2);
  step('assemble', 'done', `${styleName ? `${styleName}. ` : ''}${capCount ? `${capCount} captions` : 'No captions (no transcript)'}${soundNote ? `, ${soundNote}` : ''}`, 1, stats);

  const draft = { sourceAssetId: asset.id, range, formatId, title, useClaude, notes: notesOut, edit: stats, seriesId, createdAt: now() };
  if (watchFirst) {
    // Stop here: the edit is saved and you watch it before the video file is made.
    await put('projects', { ...(await get('projects', proj.id)), quickDraft: draft });
    step('render', 'waiting', 'Waiting for you to watch the edit');
    return { draft: true, projectId: proj.id, edit: stats, title: proj.title };
  }
  return finishPost(proj.id, { onStep, draft });
}

/** The edits Quick Post made that are waiting for you to watch them (newest first). */
export { waitingDrafts } from './drafts.js';

/**
 * Makes the video of an edit Quick Post made (as it is now: with anything you fine-tuned),
 * writes the caption and puts the post on your shelf.
 */
export async function finishPost(projectId, { onStep = () => {}, draft = null } = {}) {
  const step = (id, st, msg, f, facts) => onStep(id, st, msg, f, facts);
  let proj = await get('projects', projectId);
  if (!proj) throw new Error('That edit is gone.');
  draft ||= proj.quickDraft;
  if (!draft) throw new Error('That edit was already made into a video.');
  const asset = await get('assets', draft.sourceAssetId);
  if (!asset) throw new Error('The recording for this edit is gone.');
  const { range, formatId, title, useClaude, edit: stats } = draft;
  const format = formatById(formatId);
  const notesOut = [...(draft.notes || [])];
  const words = await alignedTranscript(asset.id);
  const inRange = range && words ? words.filter((w) => w.s >= range.start - 0.05 && w.e <= range.end + 0.05) : words;
  const timeline = await getTimeline(proj.id);
  const amap = await assetsMap();
  const errors = checkTimeline(timeline, proj, amap).filter((i) => i.severity === 'error');
  if (errors.length) throw Object.assign(new Error(`The edit needs a fix before it can be made: ${errors[0].message}`), { projectId: proj.id });
  const { version } = await saveTimelineVersion(proj, timeline, 'Made by Quick Post');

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
    seriesId: draft.seriesId || null,
    edit: stats,
    status: 'ready',
    notes: notesOut,
    createdAt: now(),
    updatedAt: now(),
  };
  await put('posts', post);
  const { quickDraft: _done, ...rest } = await get('projects', proj.id);
  await put('projects', { ...rest, ...(cap.title && cap.title !== proj.title ? { title: cap.title } : {}), updatedAt: now() });
  return post;
}

/**
 * Several posts from one long recording: the strongest parts (whole sentences, no retakes),
 * each edited, captioned and rendered onto the shelf. onPart(i, n, seg) before each one.
 */
export async function makeShorts(asset, { count = 3, formatId = 'tip', lengthSec = 40, action = '', useClaude = true, sound = null, styleId = null, seriesId = null, onStep = () => {}, onPart = () => {} } = {}) {
  const done = await prepared(asset, onStep);
  if (!done.words?.length) throw new Error(`Making several shorts needs a transcript of “${asset.title}”, to find where each part starts and ends. ${done.notes[0] || ''}`.trim());
  const used = (await all('posts')).filter((p) => p.sourceAssetId === asset.id && p.range).map((p) => p.range);
  const skip = [...findRetakes(done.words), ...used];
  const segs = pickSegments(done.words, { count, targetSec: lengthSec, minSec: Math.min(12, lengthSec * 0.5), maxSec: Math.max(lengthSec * 1.8, 30), skip });
  if (!segs.length) throw new Error(`“${asset.title}” has no unused part long enough for a ${lengthSec} s post.`);
  const posts = [];
  for (const [i, seg] of segs.entries()) {
    onPart(i, segs.length, seg);
    posts.push(await makePost(asset, { formatId, lengthSec, range: { start: Math.max(0, seg.start - 0.15), end: Math.min(asset.durationSec, seg.end + 0.3) }, title: seg.title, action, useClaude, sound, styleId, seriesId, onStep, prepared: done }));
  }
  return posts;
}

// How many shorts a recording could make, for the button label.
export function shortsAvailable(asset, lengthSec = 40) {
  return Math.max(0, Math.min(5, Math.floor((asset?.durationSec || 0) / (lengthSec * 1.2))));
}
