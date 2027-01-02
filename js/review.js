// The editor's notes: the app watches the whole edit the way a careful editor would and says
// what works and what to fix: the hook, the pacing, dead air, captions, sound, the ending and
// the finish. Every note points at a moment, explains itself from what was measured, and most
// come with a fix you can apply in one tap (and take back with Undo). Works on this device with
// no key and no connection; Claude can add a deeper review on top (ai-claude.js reviewEdit).
// Pure: no DOM or database (Node tests).

import { framesToSeconds, secondsToFrames, formatSeconds } from './time.js';
import { getTrack, clipEnd, sortTrack, sourceDuration, checkTimeline, editDuration, rippleMain } from './timeline.js';
import { applyAutoCaptions } from './words.js';
import { pictureOf, isNeutral, PICTURE_PRESETS, describePicture } from './picture.js';
import { captionPlace, captionMid } from './look.js';
import { styleOf, styleLook, punchTimes } from './edit-styles.js';

export const AREAS = [
  ['hook', 'Hook'],
  ['pacing', 'Pacing'],
  ['captions', 'Captions'],
  ['sound', 'Sound'],
  ['ending', 'Ending'],
  ['finish', 'Finish'],
];

// What counts as dead air, and how much breath is left around words when it is cut.
export const PAUSE_SEC = 0.6;
const LEAD = 0.1;
const TAIL = 0.15;
const LONG_SHOT_SEC = 7;
const cloneTl = (tl) => JSON.parse(JSON.stringify(tl));
const newId = () => `c${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`;
const roleOf = (c) => c.role || (c.title === 'Title card' ? 'title' : c.title === 'Call to action' ? 'cta' : 'caption');
const fps = (r) => r.num / r.den;
const round2 = (x) => Math.round(x * 100) / 100;

// ---- Timeline edits the fixes are made of ---------------------------------------------------

/**
 * Trims a media clip by whole source frames at its start ('in') or end ('out'): positive
 * `delta` shortens, negative lengthens (as far as the source allows). On the main track
 * everything after the clip moves with it, so nothing opens a gap. Returns a new timeline.
 * opts: { assetRate, rate, sourceFrames (length of the source, optional) }.
 */
export function trimClip(timeline, clipId, edge, delta, { assetRate, rate, sourceFrames = Infinity }) {
  const tl = cloneTl(timeline);
  let track = null;
  let clip = null;
  for (const t of tl.tracks) {
    const c = t.clips.find((x) => x.id === clipId);
    if (c) {
      track = t;
      clip = c;
    }
  }
  if (!clip || !Number.isInteger(clip.srcIn) || !Number.isInteger(clip.srcOut)) return tl;
  const oldEnd = clipEnd(clip);
  if (edge === 'in') clip.srcIn = Math.max(0, Math.min(clip.srcOut - 1, clip.srcIn + delta));
  else clip.srcOut = Math.min(sourceFrames, Math.max(clip.srcIn + 1, clip.srcOut - delta));
  clip.duration = sourceDuration(clip.srcIn, clip.srcOut, assetRate, rate);
  const change = clipEnd(clip) - oldEnd;
  if (track.id === 'main' && change) {
    for (const t of tl.tracks) {
      for (const c of t.clips) {
        if (c === clip || c.soundtrack) continue;
        if (c.start >= oldEnd) c.start = Math.max(0, c.start + change);
        else if (t.id !== 'main' && change < 0 && c.start >= clipEnd(clip)) c.start = clipEnd(clip);
      }
    }
    for (const t of tl.tracks) sortTrack(t);
  }
  return tl;
}

/**
 * Takes a stretch of the source (seconds, in the clip's own source time) out of a main clip:
 * the clip is split around it and everything after moves up, so there is no hole. Graphics
 * that started inside the removed stretch move to the cut. Returns { timeline, removed }
 * (frames taken out of the edit).
 */
export function cutSource(timeline, clipId, fromSec, toSec, { assetRate, rate }) {
  const tl = cloneTl(timeline);
  const main = getTrack(tl, 'main');
  const clip = main.clips.find((c) => c.id === clipId);
  if (!clip) return { timeline: tl, removed: 0 };
  const aF = fps(assetRate);
  const from = Math.max(clip.srcIn, Math.round(fromSec * aF));
  const to = Math.min(clip.srcOut, Math.round(toSec * aF));
  if (to - from < 1) return { timeline: tl, removed: 0 };
  const oldEnd = clipEnd(clip);
  const keepA = from - clip.srcIn >= 1;
  const keepB = clip.srcOut - to >= 1;
  let cutAt;
  if (keepA && keepB) {
    const b = { ...clip, id: newId(), srcIn: to, suggestionId: null };
    clip.srcOut = from;
    clip.duration = sourceDuration(clip.srcIn, from, assetRate, rate);
    b.start = clipEnd(clip);
    b.duration = sourceDuration(to, b.srcOut, assetRate, rate);
    main.clips.push(b);
    cutAt = clipEnd(clip);
    const removed = oldEnd - clipEnd(b);
    moveRest(tl, cutAt, removed, new Set([clip, b]));
    sortTrack(main);
    return { timeline: tl, removed };
  }
  if (!keepA && !keepB) return { timeline: tl, removed: 0 }; // never the whole shot
  if (!keepA) clip.srcIn = to;
  else clip.srcOut = from;
  const oldDur = clip.duration;
  clip.duration = sourceDuration(clip.srcIn, clip.srcOut, assetRate, rate);
  const removed = oldDur - clip.duration;
  cutAt = keepA ? clipEnd(clip) : clip.start;
  moveRest(tl, cutAt, removed, new Set([clip]));
  return { timeline: tl, removed };
}

// After `removed` frames came out at `cutAt`: what was after
// moves up; what started inside the removed part moves to the cut; graphics that spanned the cut
// get shorter by what they lost.
function moveRest(tl, cutAt, removed, skip) {
  const gone = cutAt + removed; // where the removed stretch used to end
  for (const t of tl.tracks) {
    for (const c of t.clips) {
      if (skip.has(c) || c.soundtrack) continue;
      if (t.id === 'main') {
        if (c.start >= cutAt) c.start -= removed;
        continue;
      }
      const end = clipEnd(c);
      if (c.start >= gone) c.start -= removed;
      else if (c.start >= cutAt) {
        c.duration = Math.max(1, end - gone);
        c.start = cutAt;
      } else if (end > cutAt && !trackIsMedia(t.id)) {
        c.duration = Math.max(1, c.duration - Math.min(removed, end - cutAt));
      }
    }
    sortTrack(t);
  }
}
const trackIsMedia = (id) => id === 'broll' || id === 'audio';

/**
 * Splits a main clip at a timeline frame and punches in on the second part (a slight zoom),
 * the way an editor hides a long take: the picture changes, the words run on. Returns a new
 * timeline (unchanged when the frame isn't inside a main clip).
 */
export function splitPunch(timeline, frame, { assetRate, rate, zoom = 1.12 }) {
  const tl = cloneTl(timeline);
  const main = getTrack(tl, 'main');
  const clip = main.clips.find((c) => frame > c.start && frame < clipEnd(c));
  if (!clip) return tl;
  const first = frame - clip.start;
  const b = { ...clip, id: newId(), title: `${clip.title || 'Shot'} (closer)`, start: frame, duration: clipEnd(clip) - frame, suggestionId: null };
  if (Number.isInteger(clip.srcIn)) {
    const cut = clip.srcIn + Math.round((first * fps(assetRate)) / fps(rate));
    b.srcIn = cut;
    clip.srcOut = cut;
  }
  clip.duration = first;
  b.zoom = (clip.zoom || 1) > 1 ? 1 : zoom;
  main.clips.push(b);
  sortTrack(main);
  return tl;
}

// ---- What is said where ---------------------------------------------------------------------

/**
 * The words heard on the edit, in timeline seconds, from each main clip's transcript:
 * [{ w, s, e, clipId, srcS, srcE }] in order.
 */
export function spokenWords(timeline, rate, assets, transcripts) {
  const out = [];
  const main = [...(getTrack(timeline, 'main')?.clips || [])].sort((a, b) => a.start - b.start);
  for (const c of main) {
    const a = c.assetId ? assets.get(c.assetId) : null;
    const words = c.assetId ? transcripts?.get(c.assetId) : null;
    if (!a?.rate || !words?.length || !Number.isInteger(c.srcIn)) continue;
    const inSec = framesToSeconds(c.srcIn, a.rate);
    const outSec = framesToSeconds(c.srcOut, a.rate);
    const at = framesToSeconds(c.start, rate);
    for (const w of words) {
      const mid = (w.s + w.e) / 2;
      if (mid < inSec || mid > outSec) continue;
      out.push({ w: w.w, s: at + Math.max(0, w.s - inSec), e: at + Math.min(outSec, w.e) - inSec, clipId: c.id, srcS: w.s, srcE: w.e });
    }
  }
  return out;
}

// A good place to split a long stretch near `aimSec`: the gap between two sentences (or two
// words) closest to it, in timeline seconds.
function splitPointNear(words, fromSec, toSec, aimSec) {
  let best = null;
  for (let i = 1; i < words.length; i++) {
    const t = (words[i - 1].e + words[i].s) / 2;
    if (t <= fromSec + 1.2 || t >= toSec - 1.2) continue;
    const ends = /[.!?]$/.test(words[i - 1].w) ? 0 : 1.5; // prefer the end of a sentence
    const score = Math.abs(t - aimSec) + ends;
    if (!best || score < best.score) best = { t, score };
  }
  return best ? best.t : aimSec;
}

// ---- The review -----------------------------------------------------------------------------

/**
 * Reviews an edit. Returns { score, grade, areas: [{ id, label, score, notes }], notes,
 * stats }. notes: [{ id, area, level: 'fix' | 'tip' | 'good', title, why, frame?, clipId?,
 * fix?: { kind, label, ... } }].
 * input: { timeline, project, assets: Map, transcripts: Map(assetId → words), look, dna,
 * analyses?: Map }.
 */
export function reviewEdit({ timeline, project, assets, transcripts = new Map(), look = {}, dna = null, analyses = null }) {
  const r = project.rate;
  const notes = [];
  const add = (area, level, id, title, why, extra = {}) => notes.push({ id, area, level, title, why, ...extra });
  const totalF = editDuration(timeline);
  const totalSec = framesToSeconds(totalF, r);
  const tc = (sec) => formatSeconds(Math.max(0, sec));
  const main = [...(getTrack(timeline, 'main')?.clips || [])].sort((a, b) => a.start - b.start);
  const caps = getTrack(timeline, 'captions')?.clips || [];
  const broll = (getTrack(timeline, 'broll')?.clips || []).filter((c) => c.assetId);
  const fx = getTrack(timeline, 'fx')?.clips || [];
  const audio = getTrack(timeline, 'audio')?.clips || [];
  const words = spokenWords(timeline, r, assets, transcripts);
  const sec = (f) => framesToSeconds(f, r);
  const frameAt = (s) => secondsToFrames(Math.max(0, s), r);
  const rateOf = (c) => assets.get(c.assetId)?.rate;
  // Your editing style (edit-styles.js) sets the pace the edit is judged by.
  const style = styleOf(look);
  const longSec = style ? style.recipe.maxShotSec + 0.25 : LONG_SHOT_SEC;
  const pauseSec = style ? style.recipe.pauseSec : PAUSE_SEC;

  if (!main.length) {
    add('finish', 'fix', 'empty', 'There is nothing on the main track yet', 'Add your recording to the timeline (Blueprint → Send to timeline, or + Shot) and the review can start.');
    return summarize(notes, { totalSec, words: 0 });
  }

  // -- Hook: the first seconds decide whether anyone stays.
  const first = words[0];
  // In a style with a headline hook (your references: speech from the very first frame) any
  // silence before the first word goes.
  if (first && first.s > (style?.recipe.hook ? 0.15 : 0.5)) {
    const clip = main.find((c) => c.id === first.clipId);
    const fix = clip && clip.start === 0 ? { kind: 'trim-start', label: `Start on the first word (−${first.s.toFixed(1)} s)`, clipId: clip.id, toSrcSec: Math.max(0, first.srcS - LEAD) } : null;
    add('hook', first.s > 1 ? 'fix' : 'tip', 'dead-start', `It opens on ${first.s.toFixed(1)} s before you speak`, 'Viewers decide in the first second. Starting on your first word keeps them.', { frame: 0, fix });
  } else if (first) add('hook', 'good', 'quick-start', 'You speak in the first half second', `The first word, “${first.w}”, is at ${first.s.toFixed(1)} s.`);
  const early = caps.filter((c) => String(c.text || '').trim() && c.start <= frameAt(1));
  const titleCard = caps.find((c) => roleOf(c) === 'title');
  // A style with a headline hook (your reference videos) always opens on one, captions or not.
  if (!early.length || (style?.recipe.hook && !titleCard)) {
    const text = shortTitle(project.title) || shortTitle(caps.find((c) => String(c.text || '').trim())?.text);
    add('hook', words.length ? 'fix' : 'tip', 'no-early-text', 'Nothing to read in the first second', 'Most people watch with the sound off at first. A short title card says what the video promises.', {
      frame: 0, fix: text ? { kind: 'add-title', label: `Add a title card: “${text}”`, text } : null,
    });
  } else if (titleCard && titleCard.start <= frameAt(1)) add('hook', 'good', 'title', 'There is a title card on the first frames', `“${titleCard.text}”`);

  // -- Pacing: long stretches with the same picture, dead air between words, overall length.
  const changes = new Set([0, totalF]);
  for (const c of main) changes.add(c.start);
  for (const c of broll) {
    changes.add(c.start);
    changes.add(clipEnd(c));
  }
  for (const c of fx) changes.add(c.start);
  const marks = [...changes].sort((a, b) => a - b);
  const long = [];
  for (let i = 1; i < marks.length; i++) {
    const len = sec(marks[i] - marks[i - 1]);
    if (len >= longSec) long.push({ from: sec(marks[i - 1]), to: sec(marks[i]), len });
  }
  long.sort((a, b) => b.len - a.len);
  if (style && long.length) {
    // The style's pace: punch in on sentence breaks through every stretch that runs too long.
    const every = style.recipe.punchSec || style.recipe.maxShotSec;
    const ats = [];
    for (const s of long) {
      const inside = words.filter((w) => w.s >= s.from && w.e <= s.to).map((w) => ({ ...w, s: w.s - s.from, e: w.e - s.from }));
      for (const t of punchTimes(inside, s.len, every, style.recipe.maxShotSec)) {
        const at = round2(s.from + t);
        const clip = main.find((c) => frameAt(at) > c.start + 2 && frameAt(at) < clipEnd(c) - 2);
        if (clip && rateOf(clip)) ats.push(at);
      }
    }
    const worst = long[0];
    add('pacing', worst.len >= style.recipe.maxShotSec * 2 ? 'fix' : 'tip', 'style-pace', `${long.length} stretch${long.length === 1 ? '' : 'es'} run${long.length === 1 ? 's' : ''} past ${style.recipe.maxShotSec} s with the same picture`,
      `${style.name} changes the picture at least every ${style.recipe.maxShotSec} s. The longest is ${worst.len.toFixed(1)} s (${tc(worst.from)}–${tc(worst.to)}).`,
      { frame: frameAt(worst.from), fix: ats.length ? { kind: 'punches', label: `Punch in ${ats.length === 1 ? 'once' : `${ats.length} times`}, on sentence breaks`, atSecs: ats, zoom: style.recipe.zoom } : null });
  }
  for (const s of style ? [] : long.slice(0, 3)) {
    const at = splitPointNear(words, s.from, s.to, (s.from + s.to) / 2);
    const clip = main.find((c) => frameAt(at) > c.start && frameAt(at) < clipEnd(c));
    add('pacing', s.len >= 10 ? 'fix' : 'tip', `long-${Math.round(s.from * 10)}`, `${s.len.toFixed(0)} s with the same picture (${tc(s.from)}–${tc(s.to)})`,
      'On a phone, the picture should change every few seconds. A punch-in on a sentence break changes it without cutting a word.',
      { frame: frameAt(s.from), clipId: clip?.id, fix: clip && rateOf(clip) ? { kind: "split-punch", label: `Punch in at ${tc(at)}`, atSec: round2(at) } : null });
  }
  if (!long.length && totalSec > 6) add('pacing', 'good', 'moving', 'The picture keeps changing', `No stretch runs ${style ? style.recipe.maxShotSec : LONG_SHOT_SEC} s or more without a cut, a cutaway or an animation${style ? `, the ${style.name} pace` : ''}.`);

  const cuttable = pauseSec === null ? [] : pausesIn(words, pauseSec);
  if (cuttable.length) {
    const lost = cuttable.reduce((s, p) => s + (p.toSrc - p.fromSrc), 0);
    const worst = [...cuttable].sort((a, b) => b.gap - a.gap)[0];
    add('pacing', lost >= 1.5 || cuttable.length >= 3 ? 'fix' : 'tip', 'pauses', `${cuttable.length} pause${cuttable.length === 1 ? '' : 's'} with nothing said (${lost.toFixed(1)} s)`,
      `The longest is ${worst.gap.toFixed(1)} s at ${tc(worst.at)}. Cutting them, with a breath left around each word, tightens the pace without losing anything you say.`,
      { frame: frameAt(worst.at), fix: { kind: 'cut-pauses', label: `Cut ${cuttable.length === 1 ? 'it' : 'them'} (−${lost.toFixed(1)} s)`, items: cuttable.map(({ clipId, fromSrc, toSrc }) => ({ clipId, fromSrc, toSrc })) } });
  } else if (words.length > 10 && pauseSec === null) add('pacing', 'good', 'pauses-kept', 'Your pauses stay', `${style.name} lets moments breathe.`);
  else if (words.length > 10) add('pacing', 'good', 'no-dead-air', 'No dead air between your words', `Every pause is under ${pauseSec} s.`);
  const target = Number(dna?.targetLengthSec) || 0;
  if (target && totalSec > target * 1.4 && totalSec - target > 10) {
    add('pacing', 'tip', 'long-edit', `It runs ${Math.round(totalSec)} s; your usual length is ${Math.round(target)} s`, 'Shorter videos are watched to the end more often. Look for a point you make twice, or a warm-up you can drop.');
  } else if (totalSec > 75 && !target) add('pacing', 'tip', 'long-edit', `It runs ${Math.round(totalSec)} s`, 'Most short videos that hold attention are under a minute. Look for a point you make twice, or a warm-up you can drop.');
  if (words.length > 20) {
    const talk = words.reduce((s, w) => s + (w.e - w.s), 0);
    const wps = words.length / Math.max(1, totalSec);
    if (wps < 1.8 && talk / Math.max(1, totalSec) < 0.6 && pauseSec !== null) add('pacing', 'tip', 'slow-talk', `About ${wps.toFixed(1)} words a second`, 'That is slow for short video. Cutting pauses and repeats brings it up.');
  }

  // -- Captions.
  const spoken = caps.filter((c) => roleOf(c) === 'caption' && String(c.text || '').trim());
  const talkSec = words.reduce((s, w) => s + (w.e - w.s), 0);
  if (style && !style.recipe.captions && !spoken.length) {
    if (words.length >= 4) add('captions', 'good', 'few-words', 'Text kept to a minimum', `As ${style.name} wants.`);
  } else if (words.length >= 4 && !spoken.length) {
    add('captions', 'fix', 'no-captions', 'Nothing you say is captioned', 'Captions keep people who watch with the sound off, and highlight what matters.', { fix: { kind: 'auto-captions', label: 'Add captions from the transcript' } });
  } else if (words.length >= 4) {
    let covered = 0;
    for (const w of words) if (spoken.some((c) => frameAt((w.s + w.e) / 2) >= c.start && frameAt((w.s + w.e) / 2) < clipEnd(c))) covered += w.e - w.s;
    const share = covered / Math.max(0.01, talkSec);
    if (share < 0.7) add('captions', 'fix', 'caption-gaps', `Only ${Math.round(share * 100)}% of what you say has a caption`, 'Parts were probably cut or moved after the captions were made.', { fix: { kind: 'auto-captions', label: 'Make the captions again from the transcript' } });
    else add('captions', 'good', 'captioned', `${Math.round(share * 100)}% of what you say is captioned`, 'In time with your words.');
    const dense = spoken.filter((c) => {
      const n = String(c.text).split(/\s+/).filter(Boolean).length;
      return n > 9 || n / Math.max(0.3, sec(c.duration)) > 4.5;
    });
    if (dense.length) add('captions', 'tip', 'dense', `${dense.length} caption${dense.length === 1 ? ' is' : 's are'} hard to read in time`, `More than 9 words, or faster than 4.5 words a second, e.g. “${shorten(dense[0].text)}”. Split it, or shorten the words.`, { frame: dense[0].start, clipId: dense[0].id });
    if (look && look.keyWords === false && look.punchText === false) add('captions', 'tip', 'flat', 'No word stands out in the captions', 'Highlighting the key words shows what matters at a glance.', { fix: { kind: 'look', label: 'Highlight key words', patch: { keyWords: true } } });
  }
  // Words already burned into the recording (an earlier edit's captions): new ones show over them.
  const burned = burnedIn(timeline, assets);
  if (burned && spoken.length) {
    const where = `${Math.round(((burned.area.y0 + burned.area.y1) / 2) * 100)}% down`;
    if (look?.cover) add('captions', 'good', 'burned-text', 'The words already in your video are covered', `A band covers them (${where}) and your new captions sit on it. Have the recording without them? Use it instead for a clean picture.`, { fix: { kind: 'look', label: 'Show the old words again', patch: { cover: null, coverTitle: null } } });
    else add('captions', 'fix', 'burned-text', 'Your video already has words on it', `Captions from an earlier edit are in the picture (${where}), so the new captions show over them. Use the recording without them if you have it, or cover them.`, { fix: { kind: 'look', label: 'Cover the old words, new captions on top', patch: coverLook(burned.area, burned.titleArea, look?.captionStyle) } });
  }
  const place = captionPlace(look);
  if (spoken.length && place.y > 0.08 && project.aspect === '9:16') add('captions', 'tip', 'low-captions', 'Captions sit low, where the app buttons go', 'TikTok and Reels put their caption and buttons over the bottom of the video.', { fix: { kind: 'look', label: 'Move them up a little', patch: { captionY: 0 } } });

  // -- Sound.
  const music = audio.filter((c) => c.assetId);
  if (!music.length && totalSec > 5) add('sound', 'tip', 'no-music', 'No music or sound effects', 'Quiet music under your voice and a pop on the key moments make a video feel finished.', { fix: { kind: 'soundtrack', label: style ? `Make ${/^[aeiou]/.test(style.recipe.mood) ? 'an' : 'a'} ${style.recipe.mood} soundtrack` : 'Make a soundtrack', mood: style?.recipe.mood || null } });
  else if (music.some((c) => c.soundtrack)) add('sound', 'good', 'soundtrack', 'Music follows the cut', 'It is made again when the edit changes, and dips under your voice.');
  const muted = main.filter((c) => (c.volume ?? 1) < 0.2 && words.some((w) => w.clipId === c.id));
  if (muted.length) add('sound', 'fix', 'muted', `${muted.length} shot${muted.length === 1 ? ' has' : 's have'} your voice turned almost off`, `From ${tc(sec(muted[0].start))}. If that wasn't on purpose, turn it back up.`, { frame: muted[0].start, clipId: muted[0].id, fix: { kind: 'volume', label: 'Turn your voice back up', clipIds: muted.map((c) => c.id), value: 1 } });
  const loud = music.filter((c) => !c.soundtrack && (c.volume ?? 1) > 0.6);
  if (loud.length && words.length) add('sound', 'fix', 'loud-music', 'Music is as loud as your voice', 'Music you added yourself plays at full level, so it can cover your words.', { frame: loud[0].start, clipId: loud[0].id, fix: { kind: 'volume', label: 'Lower the music to 35%', clipIds: loud.map((c) => c.id), value: 0.35 } });

  // -- Ending.
  const last = words[words.length - 1];
  if (last && totalSec - last.e > 0.9) {
    const clip = main[main.length - 1];
    const fix = clip.id === last.clipId ? { kind: 'trim-end', label: `End after your last word (−${(totalSec - last.e).toFixed(1)} s)`, clipId: clip.id, toSrcSec: last.srcE + 0.3 } : null;
    add('ending', 'fix', 'dead-end', `${(totalSec - last.e).toFixed(1)} s after your last word`, 'Silence at the end makes people swipe before the loop starts again.', { frame: frameAt(last.e), fix });
  }
  const cta = caps.find((c) => roleOf(c) === 'cta');
  const action = String(project.goal?.action || '').trim();
  if (!cta && action) add('ending', 'fix', 'no-cta', 'No end card for what viewers should do', `You want viewers to: ${action}. Say it on screen at the end too.`, { frame: Math.max(0, totalF - 1), fix: { kind: 'add-cta', label: `Add an end card: “${shortTitle(action, 7)}”`, text: shortTitle(action, 7) } });
  else if (cta) add('ending', 'good', 'cta', 'It ends on what to do', `“${cta.text}”`);
  else if (totalSec > 8) add('ending', 'tip', 'no-goal', 'Say what viewers should do next', 'Set “At the end viewers should…” in the Overview, and the review will check it and offer an end card.');

  // -- Finish: the structural checks, the picture.
  const issues = checkTimeline(timeline, project, assets, { transcripts, analyses: analyses || new Map() })
    .filter((i) => i.severity !== 'info' && i.code !== 'empty' && i.code !== 'no-main');
  const seen = new Set();
  for (const i of issues) {
    if (seen.has(i.code) && i.code !== 'gap') continue;
    seen.add(i.code);
    const fix = i.code === 'gap' ? { kind: 'close-gaps', label: 'Close the gaps' } : null;
    if (i.code === 'gap' && notes.some((n) => n.id === 'gap')) continue;
    add('finish', i.severity === 'error' ? 'fix' : 'tip', i.code, firstSentence(i.message), restOf(i.message), { frame: i.frame, clipId: i.clipId, fix });
    if (notes.filter((n) => n.area === 'finish').length >= 6) break;
  }
  const pic = pictureOf(look);
  const wantLook = style && styleLook(style, look);
  const offStyle = wantLook && Object.entries(wantLook).filter(([k, v]) => k !== 'editStyle' && JSON.stringify(k === 'picture' ? pic : look?.[k] ?? null) !== JSON.stringify(k === 'picture' ? pictureOf({ picture: v }) : v));
  if (offStyle?.length) {
    const what = [...new Set(offStyle.map(([k]) => (k === 'picture' ? 'the colour' : 'the captions')))].join(' and ');
    add('finish', 'tip', 'style-look', `${what.charAt(0).toUpperCase()}${what.slice(1)} aren’t in the ${style.name} style yet`, `The style: ${describeStyleLook(wantLook)}.`, { fix: { kind: 'look', label: 'Use the style’s captions and colour', patch: wantLook } });
  } else if (style) add('finish', 'good', 'style-look', `In the ${style.name} style`, describeStyleLook(wantLook));
  else if (isNeutral(pic)) {
    const pop = PICTURE_PRESETS.find(([id]) => id === 'pop')[2];
    add('finish', 'tip', 'picture', 'The picture is as shot', 'A touch more contrast and colour makes phone footage look finished. You can tune it in Finishing touches.', { fix: { kind: 'look', label: 'Give it a little pop', patch: { picture: { ...pop } } } });
  } else add('finish', 'good', 'graded', 'The picture has a finish', describePicture(pic));
  if (!issues.length) add('finish', 'good', 'clean', 'No technical problems', 'No gaps, overlaps, missing footage or cuts in the middle of a word.');

  const out = summarize(notes, { totalSec, words: words.length, talkSec, pauses: cuttable.length });
  if (style) {
    // "Apply the style": everything the style asks of the edit, in one step Undo takes back.
    // (Its music is its own note: making a soundtrack is a step of its own.)
    // A style with a headline hook also starts on the first word and opens on its headline.
    const ids = ['style-look', 'pauses', 'style-pace', 'no-captions', 'caption-gaps', ...(style.recipe.hook ? ['dead-start', 'no-early-text'] : [])];
    out.style = { id: style.id, name: style.name, fixes: notes.filter((n) => ids.includes(n.id) && n.fix && n.level !== 'good').map((n) => (n.fix.kind === 'add-title' && style.recipe.hookSec ? { ...n.fix, sec: style.recipe.hookSec } : n.fix)) };
  }
  return out;
}

function describeStyleLook(l) {
  const parts = [`${l.captionStyle} captions`];
  if (l.keyWords) parts.push('key words highlighted');
  if (l.captionSize && l.captionSize !== 1) parts.push(`${Math.round(l.captionSize * 100)}% size`);
  parts.push(describePicture(pictureOf(l)).toLowerCase());
  return parts.join(', ');
}

// Pauses with nothing said, longer than `minSec`, that are worth cutting (a breath kept around
// each word): [{ clipId, fromSrc, toSrc, at (edit seconds), gap }].
function pausesIn(words, minSec) {
  const out = [];
  for (let i = 1; i < words.length; i++) {
    const a = words[i - 1];
    const b = words[i];
    if (a.clipId !== b.clipId) continue;
    const gap = b.s - a.e;
    if (gap >= minSec) out.push({ clipId: a.clipId, fromSrc: round2(a.srcE + TAIL), toSrc: round2(b.srcS - LEAD), at: a.e, gap });
  }
  return out.filter((p) => p.toSrc - p.fromSrc >= 0.2);
}

/** The cuttable pauses of an edit (for revisions: "cut the pauses here"). */
export function findPauses({ timeline, project, assets, transcripts = new Map(), minSec = PAUSE_SEC }) {
  return pausesIn(spokenWords(timeline, project.rate, assets, transcripts), minSec);
}

function summarize(notes, stats) {
  const areas = AREAS.map(([id, label]) => {
    const mine = notes.filter((n) => n.area === id);
    const fixes = mine.filter((n) => n.level === 'fix').length;
    const tips = mine.filter((n) => n.level === 'tip').length;
    return { id, label, score: Math.max(0, Math.min(100, 100 - 30 * fixes - 8 * tips)), notes: mine };
  });
  const score = Math.round(areas.reduce((s, a) => s + a.score, 0) / areas.length);
  const grade = score >= 90 ? 'Ready to post' : score >= 75 ? 'Nearly there' : score >= 55 ? 'Needs a few fixes' : 'Needs work';
  const order = { fix: 0, tip: 1, good: 2 };
  const sorted = [...notes].sort((a, b) => order[a.level] - order[b.level]);
  return { score, grade, areas, notes: sorted, stats };
}

function shortTitle(text, max = 6) {
  const w = String(text || '').replace(/[“”"]/g, '').trim().split(/\s+/).filter(Boolean);
  if (!w.length) return '';
  const out = w.slice(0, max).join(' ');
  return w.length > max ? out.replace(/[,;:.!?]+$/, '') : out;
}
const shorten = (t) => (String(t).length > 50 ? `${String(t).slice(0, 47)}…` : String(t));
function firstSentence(msg) {
  const m = String(msg).match(/^(.+?[.!?])(\s|$)/);
  return (m ? m[1] : msg).replace(/\.$/, '');
}
function restOf(msg) {
  const f = String(msg).match(/^(.+?[.!?])(\s|$)/);
  return f ? String(msg).slice(f[0].length).trim() : '';
}

// ---- Applying a fix -------------------------------------------------------------------------

/**
 * Applies one fix (or several, in one go). Returns { timeline, lookPatch, ui, message,
 * changed }: a new timeline, a change to the look, or `ui` for a fix the screen carries out
 * itself ('soundtrack'). Every place a fix names is pinned to the footage first (which take,
 * which second of it), so fixes applied together don't shift each other. Captions made from the
 * transcript are made again after anything that moves what is said, so they stay in time.
 * ctx: { timeline, project, assets: Map, transcripts: Map }.
 */
export function applyFix(fixes, { timeline, project, assets, transcripts = new Map() }) {
  const r = project.rate;
  const src = cloneTl(timeline);
  const mainOf = (tl) => getTrack(tl, 'main').clips;
  const rateOfAsset = (id) => assets.get(id)?.rate || null;
  // A moment of the edit (timeline seconds) as a point in the footage: { assetId, srcSec }.
  const anchor = (sec) => {
    const f = secondsToFrames(sec, r);
    const c = mainOf(src).find((x) => f >= x.start && f < clipEnd(x) && x.assetId);
    const aRate = c && rateOfAsset(c.assetId);
    if (!aRate || !Number.isInteger(c.srcIn)) return null;
    return { assetId: c.assetId, srcSec: framesToSeconds(c.srcIn, aRate) + framesToSeconds(f - c.start, r) };
  };
  const assetOfClip = (id) => mainOf(src).find((c) => c.id === id)?.assetId || null;
  // 1. Pin every place to the footage.
  const list = [];
  const flat = (Array.isArray(fixes) ? fixes : [fixes]).filter(Boolean)
    .flatMap((f) => (f.kind === 'punches' ? (f.atSecs || []).map((atSec) => ({ kind: 'split-punch', atSec, zoom: f.zoom })) : [f]));
  for (const fx of flat) {
    const f = { ...fx };
    if (f.kind === 'cut-range') {
      const from = secondsToFrames(f.fromSec, r);
      const to = secondsToFrames(f.toSec, r);
      f.items = mainOf(src).filter((c) => c.start < to && clipEnd(c) > from && c.assetId && rateOfAsset(c.assetId)).map((c) => {
        const aRate = rateOfAsset(c.assetId);
        const at = (fr) => framesToSeconds(c.srcIn, aRate) + framesToSeconds(fr - c.start, r);
        return { assetId: c.assetId, fromSrc: at(Math.max(from, c.start)), toSrc: at(Math.min(to, clipEnd(c))) };
      });
    } else if (f.kind === 'cut-pauses') f.items = (f.items || []).map((it) => ({ ...it, assetId: it.assetId || assetOfClip(it.clipId) }));
    else if (f.kind === 'trim-start' || f.kind === 'trim-end') f.assetId ||= assetOfClip(f.clipId);
    else if ((f.kind === 'split-punch' || f.kind === 'emphasis') && !f.at) f.at = anchor(f.atSec);
    list.push(f);
  }
  // 2. Cuts first, then trims, then punch-ins; cards last, so they sit on the final length.
  const ORDER = ['cut-pauses', 'cut-range', 'trim-start', 'trim-end', 'split-punch', 'close-gaps', 'volume', 'auto-captions', 'add-title', 'add-cta', 'emphasis', 'look', 'soundtrack'];
  list.sort((a, b) => ORDER.indexOf(a.kind) - ORDER.indexOf(b.kind));
  let tl = src;
  let lookPatch = null;
  let ui = null;
  let moved = false;
  let wantCaptions = false;
  const done = [];
  const cardLen = secondsToFrames(2.5, r);
  const cuts = list.filter((f) => f.kind === 'cut-pauses' || f.kind === 'cut-range').flatMap((f) => f.items || []);
  if (cuts.length) {
    // From the last to the first, so earlier cuts don't move later ones.
    let n = 0;
    let lost = 0;
    for (const it of cuts.sort((a, b) => b.fromSrc - a.fromSrc)) {
      const aRate = rateOfAsset(it.assetId);
      const c = aRate && holding(tl, it.assetId, it.fromSrc + 0.5 / fps(aRate), aRate);
      if (!c) continue;
      const res = cutSource(tl, c.id, it.fromSrc, it.toSrc, { assetRate: aRate, rate: r });
      if (res.removed > 0) {
        n++;
        lost += res.removed;
      }
      tl = res.timeline;
    }
    if (n) {
      moved = true;
      done.push(`cut ${n === 1 ? '1 stretch' : `${n} stretches`} (−${framesToSeconds(lost, r).toFixed(1)} s)`);
    }
  }
  for (const fix of list) {
    switch (fix.kind) {
      case 'trim-start':
      case 'trim-end': {
        const aRate = rateOfAsset(fix.assetId);
        if (!aRate) break;
        const want = Math.round(fix.toSrcSec * fps(aRate));
        const start = fix.kind === 'trim-start';
        const c = holding(tl, fix.assetId, start ? fix.toSrcSec : fix.toSrcSec - 1 / fps(aRate), aRate)
          || mainOf(tl).find((x) => x.assetId === fix.assetId && (start ? x.srcIn <= want : x.srcOut >= want));
        if (!c) break;
        if (start && want > c.srcIn) tl = trimClip(tl, c.id, 'in', want - c.srcIn, { assetRate: aRate, rate: r });
        else if (!start && want < c.srcOut) tl = trimClip(tl, c.id, 'out', c.srcOut - want, { assetRate: aRate, rate: r });
        else break;
        moved = true;
        done.push(start ? 'starts on your first word' : 'ends after your last word');
        break;
      }
      case 'split-punch': {
        const at = fix.at;
        const aRate = at && rateOfAsset(at.assetId);
        const c = aRate && holding(tl, at.assetId, at.srcSec, aRate);
        if (!c) break;
        const f = c.start + Math.round(((at.srcSec - framesToSeconds(c.srcIn, aRate)) * fps(r)));
        // Right next to a cut (a pause cut there, say), the picture changes already.
        const near = secondsToFrames(0.6, r);
        if (f - c.start < near || clipEnd(c) - f < near) break;
        const before = mainOf(tl).length;
        tl = splitPunch(tl, f, { assetRate: aRate, rate: r, zoom: fix.zoom || 1.12 });
        if (mainOf(tl).length > before) done.push(`punch-in at ${formatSeconds(framesToSeconds(f, r))}`);
        break;
      }
      case 'close-gaps':
        tl = rippleMain(tl);
        done.push('gaps closed');
        break;
      case 'volume':
        for (const t of tl.tracks) for (const c of t.clips) if ((fix.clipIds || []).includes(c.id)) c.volume = fix.value;
        done.push(fix.value >= 1 ? 'voice turned back up' : `music at ${Math.round(fix.value * 100)}%`);
        break;
      case 'auto-captions':
        wantCaptions = true;
        break;
      case 'add-title':
      case 'add-cta': {
        tl = captionsInTime(tl);
        const caps = getTrack(tl, 'captions');
        const role = fix.kind === 'add-title' ? 'title' : 'cta';
        const end = editDuration(tl);
        const len = Math.min(fix.sec ? secondsToFrames(fix.sec, r) : cardLen, Math.max(1, end));
        caps.clips = caps.clips.filter((c) => roleOf(c) !== role);
        caps.clips.push({ id: newId(), title: role === 'title' ? 'Title card' : 'Call to action', role, assetId: null, srcIn: null, srcOut: null,
          start: role === 'title' ? 0 : Math.max(0, end - len), duration: len, zoom: 1, text: String(fix.text || '').trim(), volume: 1 });
        sortTrack(caps);
        done.push(role === 'title' ? 'title card added' : 'end card added');
        break;
      }
      case 'emphasis': {
        tl = captionsInTime(tl);
        const at = fix.at;
        const aRate = at && rateOfAsset(at.assetId);
        const m = aRate && holding(tl, at.assetId, at.srcSec, aRate);
        if (!m) break;
        const f = m.start + Math.round((at.srcSec - framesToSeconds(m.srcIn, aRate)) * fps(r));
        const c = getTrack(tl, 'captions').clips.find((x) => roleOf(x) === 'caption' && f >= x.start && f < clipEnd(x));
        if (c) {
          c.emph = true;
          done.push('punch text added');
        }
        break;
      }
      case 'look':
        lookPatch = { ...(lookPatch || {}), ...fix.patch };
        done.push(fix.label ? fix.label.charAt(0).toLowerCase() + fix.label.slice(1) : 'look changed');
        break;
      case 'soundtrack':
        ui = 'soundtrack';
        break;
      default:
        break;
    }
  }
  tl = captionsInTime(tl);
  for (const t of tl.tracks) sortTrack(t);
  const message = done.length ? `${done[0].charAt(0).toUpperCase()}${done.join(', ').slice(1)}` : ui ? '' : 'Nothing to change';
  return { timeline: tl, lookPatch, ui, message, changed: done.length > 0 };

  // Captions from the transcript, made again once (after the cuts) if they were asked for or
  // if what is said moved under existing ones.
  function captionsInTime(t) {
    const hadAuto = getTrack(t, 'captions').clips.some((c) => c.auto);
    if (!(wantCaptions || (moved && hadAuto))) return t;
    const ask = wantCaptions;
    wantCaptions = false;
    moved = false;
    if (!transcripts?.size) {
      if (ask) done.push('no transcript yet, so no captions');
      return t;
    }
    const res = applyAutoCaptions(t, r, assets, transcripts, { brief: project.notes || '', action: project.goal?.action || '' });
    done.push(ask ? `${res.added} captions from the transcript` : 'captions kept in time');
    return res.timeline;
  }
}

// The main clip that holds a moment of a take (seconds in the take), or null.
function holding(tl, assetId, srcSec, aRate) {
  const f = Math.floor(srcSec * fps(aRate) + 1e-6);
  return getTrack(tl, 'main').clips.find((c) => c.assetId === assetId && Number.isInteger(c.srcIn) && f >= c.srcIn && f < c.srcOut) || null;
}

// ---- Claude's part: what it reads, and what it may do --------------------------------------

// The things Claude may ask for. Each becomes one or more of the fixes above, so whatever it
// suggests goes through the same checked edits and is undone with one Undo.
export const ACTIONS = ['cut', 'punch_in', 'emphasis', 'title_card', 'end_card', 'remove_pauses', 'tighten_ends', 'captions_from_transcript', 'caption_style', 'caption_size', 'caption_position', 'accent', 'picture', 'soundtrack'];
const STYLE_IDS = ['bold', 'boxed', 'clean', 'word', 'brand', 'fitness', 'advice', 'motivation'];

/**
 * Turns Claude's actions into fixes, dropping anything invalid. report: the local review (for
 * the pause and start/end fixes it already measured). totalSec: the edit's length.
 * Returns [{ fix, label, why }].
 */
export function actionsToFixes(actions, { report = null, totalSec = Infinity } = {}) {
  const out = [];
  const t = (x) => (Number.isFinite(Number(x)) ? Math.max(0, Math.min(totalSec, Number(x))) : null);
  const words = (s, n) => String(s || '').replace(/\s+/g, ' ').trim().split(' ').slice(0, n).join(' ');
  const local = (id) => report?.notes.find((n) => n.id === id)?.fix || null;
  for (const a of actions || []) {
    const why = String(a.why || '').trim();
    const push = (fix, label) => fix && out.push({ fix, label, why, type: a.type });
    switch (a.type) {
      case 'cut': {
        const from = t(a.atSec);
        const to = t(a.toSec);
        if (from === null || to === null || to - from < 0.1 || to - from > totalSec * 0.6) break;
        push({ kind: 'cut-range', fromSec: from, toSec: to }, `Cut ${formatSeconds(from)}–${formatSeconds(to)}`);
        break;
      }
      case 'punch_in': {
        const at = t(a.atSec);
        if (at !== null && at > 0.3) push({ kind: 'split-punch', atSec: at }, `Punch in at ${formatSeconds(at)}`);
        break;
      }
      case 'emphasis': {
        const at = t(a.atSec);
        if (at !== null) push({ kind: 'emphasis', atSec: at }, `Big punch text at ${formatSeconds(at)}`);
        break;
      }
      case 'title_card':
      case 'end_card': {
        const text = words(a.text, a.type === 'title_card' ? 7 : 8);
        if (text) push({ kind: a.type === 'title_card' ? 'add-title' : 'add-cta', text }, `${a.type === 'title_card' ? 'Title card' : 'End card'}: “${text}”`);
        break;
      }
      case 'remove_pauses':
        push(local('pauses'), 'Cut the pauses');
        break;
      case 'tighten_ends':
        push(local('dead-start'), 'Start on the first word');
        push(local('dead-end'), 'End after the last word');
        break;
      case 'captions_from_transcript':
        push({ kind: 'auto-captions' }, 'Captions from the transcript');
        break;
      case 'caption_style': {
        const v = String(a.value || '').toLowerCase().trim();
        if (STYLE_IDS.includes(v)) push({ kind: 'look', patch: { captionStyle: v } }, `Caption style: ${v}`);
        break;
      }
      case 'caption_size': {
        const v = Number.parseFloat(a.value);
        if (Number.isFinite(v) && v >= 0.7 && v <= 1.4) push({ kind: 'look', patch: { captionSize: Math.round(v * 100) / 100 } }, `Captions at ${Math.round(v * 100)}% size`);
        break;
      }
      case 'caption_position': {
        const v = String(a.value || '').toLowerCase();
        const y = v.includes('high') || v.includes('up') ? -0.12 : v.includes('low') || v.includes('down') ? 0.06 : v.includes('default') || v.includes('middle') ? 0 : Number.parseFloat(v);
        if (Number.isFinite(y) && y >= -0.3 && y <= 0.15) push({ kind: 'look', patch: { captionY: y } }, y < 0 ? 'Captions higher' : y > 0 ? 'Captions lower' : 'Captions in their usual place');
        break;
      }
      case 'accent': {
        const v = String(a.value || '').trim();
        if (/^#[0-9a-f]{6}$/i.test(v)) push({ kind: 'look', patch: { accent: v.toUpperCase() } }, `Colour ${v.toUpperCase()}`);
        break;
      }
      case 'picture': {
        const p = PICTURE_PRESETS.find(([id, label]) => id === String(a.value || '').toLowerCase().trim() || label.toLowerCase() === String(a.value || '').toLowerCase().trim());
        if (p) push({ kind: 'look', patch: { picture: { ...p[2] } } }, `Picture: ${p[1]}`);
        break;
      }
      case 'soundtrack':
        push({ kind: 'soundtrack', mood: String(a.value || '').toLowerCase().trim() || null }, a.value ? `Soundtrack: ${a.value}` : 'Make a soundtrack');
        break;
      default:
        break;
    }
  }
  return out;
}

/**
 * The edit as text, for Claude: what plays when, what is said when (timeline seconds), the
 * captions, the look and sound, and what the app measured. Pure.
 */
export function editSheet({ timeline, project, assets, transcripts = new Map(), look = {}, report = null }) {
  const r = project.rate;
  const s = (f) => framesToSeconds(f, r).toFixed(2);
  const lines = [];
  const total = editDuration(timeline);
  lines.push(`Edit length: ${s(total)} s. Format ${project.aspect}. Caption style: ${look.captionStyle || 'bold'}${look.brandKind ? ` (${look.brandKind})` : ''}, colour ${look.accent || '#FFD21F'}, key words ${look.keyWords === false ? 'off' : 'on'}, punch text ${look.punchText === false ? 'off' : 'on'}, caption size ${captionPlace(look).size}, caption offset ${captionPlace(look).y}. Picture: ${describePicture(pictureOf(look))}.`);
  const main = [...getTrack(timeline, 'main').clips].sort((a, b) => a.start - b.start);
  lines.push('Shots on the main track (timeline seconds):');
  for (const c of main) lines.push(`- ${s(c.start)}–${s(clipEnd(c))}: ${c.title || assets.get(c.assetId)?.title || 'shot'}${(c.zoom || 1) > 1 ? ', punched in' : ''}${(c.volume ?? 1) !== 1 ? `, volume ${Math.round((c.volume ?? 1) * 100)}%` : ''}`);
  const broll = getTrack(timeline, 'broll').clips.filter((c) => c.assetId);
  if (broll.length) lines.push(`Cutaways (B-roll): ${broll.map((c) => `${s(c.start)}–${s(clipEnd(c))}`).join(', ')}`);
  const fx = getTrack(timeline, 'fx')?.clips || [];
  if (fx.length) lines.push(`Animations: ${fx.map((c) => `${c.addon || 'animation'} at ${s(c.start)}`).join(', ')}`);
  const caps = getTrack(timeline, 'captions').clips.filter((c) => String(c.text || '').trim());
  if (caps.length) {
    lines.push('On-screen text:');
    for (const c of caps) lines.push(`- ${s(c.start)}–${s(clipEnd(c))} [${roleOf(c)}${c.emph ? ', punch' : ''}] ${c.text}`);
  } else lines.push('On-screen text: none.');
  const audio = getTrack(timeline, 'audio').clips.filter((c) => c.assetId);
  lines.push(audio.length ? `Audio: ${audio.map((c) => `${c.soundtrack ? 'soundtrack' : c.title || 'audio'} ${s(c.start)}–${s(clipEnd(c))} at ${Math.round((c.volume ?? 1) * 100)}%`).join('; ')}` : 'Audio: only the recording, no music.');
  const words = spokenWords(timeline, r, assets, transcripts);
  if (words.length) {
    lines.push('What is said, as heard in the edit (timeline seconds):');
    let cur = null;
    for (const w of words) {
      if (!cur || cur.n >= 14 || /[.!?]$/.test(cur.last)) {
        if (cur) lines.push(`[${cur.a.toFixed(2)}–${cur.b.toFixed(2)}] ${cur.text}`);
        cur = { a: w.s, b: w.e, text: w.w, n: 1, last: w.w };
      } else {
        cur.b = w.e;
        cur.text += ` ${w.w}`;
        cur.n++;
        cur.last = w.w;
      }
    }
    if (cur) lines.push(`[${cur.a.toFixed(2)}–${cur.b.toFixed(2)}] ${cur.text}`);
  } else lines.push('No transcript: what is said is unknown.');
  if (report) {
    lines.push(`The app's own review (score ${report.score}/100):`);
    for (const n of report.notes) lines.push(`- ${n.level} · ${n.area}: ${n.title}${n.why ? `. ${n.why}` : ''}`);
  }
  return lines.join('\n');
}

/**
 * The burned-in captions of the recording the edit is cut from (asset.burnedText, read by
 * ref-reader.js readBurnedText), or null. Only a recording that fills most of the edit counts.
 */
export function burnedIn(timeline, assets) {
  const main = getTrack(timeline, 'main')?.clips || [];
  const total = main.reduce((s, c) => s + c.duration, 0) || 1;
  const by = new Map();
  for (const c of main) if (c.assetId) by.set(c.assetId, (by.get(c.assetId) || 0) + c.duration);
  for (const [id, n] of [...by.entries()].sort((a, b) => b[1] - a[1])) {
    const b = assets.get(id)?.burnedText;
    if (b?.captions && b.area && n / total >= 0.5) return b;
  }
  return null;
}

/**
 * The look that covers burned-in words: a band over their area, and the new captions on it.
 * area: { x0, y0, x1, y1 } as shares of the picture.
 */
export function coverLook(area, titleArea = null, style = '') {
  const padY = Math.max(0.012, (area.y1 - area.y0) * 0.25);
  const cover = { x0: 0, x1: 1, y0: Math.max(0, +(area.y0 - padY).toFixed(3)), y1: Math.min(1, +(area.y1 + padY).toFixed(3)) };
  // Narrow text gets a box of its own, not a band across the picture.
  if (area.x1 - area.x0 < 0.4) Object.assign(cover, { x0: Math.max(0, +(area.x0 - 0.04).toFixed(3)), x1: Math.min(1, +(area.x1 + 0.04).toFixed(3)) });
  const mid = (cover.y0 + cover.y1) / 2;
  // A title burned in at the top is covered while the new title card is up.
  // (Up to the top edge: a punch-in moves the old title up.)
  const coverTitle = titleArea ? { x0: Math.max(0, +(titleArea.x0 - 0.03).toFixed(3)), x1: Math.min(1, +(titleArea.x1 + 0.03).toFixed(3)), y0: 0, y1: Math.min(1, +(titleArea.y1 + 0.015).toFixed(3)) } : null;
  // The new captions move onto the band, from where their style puts them.
  return { cover, coverTitle, captionY: Math.round(Math.max(-0.3, Math.min(0.15, mid - captionMid(style))) * 100) / 100 };
}
