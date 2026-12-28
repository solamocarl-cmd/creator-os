// Edits made by hand on the tracks, the way a phone editor does them: trim a clip by its
// handles, drag it, split it at the playhead, duplicate or delete it. The main track is
// magnetic: its shots always sit end to end, and what is on the other tracks during a shot
// (its captions, cutaways, animations) moves with it. Every function returns a new timeline.

import { convertFrames, secondsToFrames } from './time.js';
import { getTrack, findClip, clipEnd, sortTrack, removeMainClip, rippleMain } from './timeline.js';

// The shortest a clip can be trimmed to, in frames.
export const MIN_FRAMES = 3;

const clone = (v) => (typeof structuredClone === 'function' ? structuredClone(v) : JSON.parse(JSON.stringify(v)));
let seq = 0;
const newId = (p = 'c') => `${p}_${Date.now().toString(36)}${(seq++).toString(36)}${Math.random().toString(36).slice(2, 6)}`;

/** Frames of a source clip's asset, at the asset's own rate (Infinity when unknown). */
export function assetFrames(asset) {
  if (!asset?.durationSec || !asset.rate) return Infinity;
  return Math.max(1, secondsToFrames(asset.durationSec, asset.rate, 'floor'));
}

// Moves everything on the tracks other than main that starts at or after `from` by `delta`
// frames. What starts inside a removed part [from, from - delta) of a shot is dropped (its
// captions, cutaways and animations belonged to what was cut); other audio there moves to
// the cut. The made-for-the-edit soundtrack is left alone (it's made again for the new cut).
function shiftAfter(tl, from, delta) {
  if (!delta) return;
  const cutTo = delta < 0 ? from - delta : from;
  for (const t of tl.tracks) {
    if (t.id === 'main') continue;
    if (delta < 0 && t.id !== 'audio') t.clips = t.clips.filter((c) => c.soundtrack || !(c.start >= from && c.start < cutTo));
    for (const c of t.clips) {
      if (c.soundtrack) continue;
      if (c.start >= cutTo) c.start += delta;
      else if (delta < 0 && c.start >= from) c.start = from;
    }
    sortTrack(t);
  }
}

/**
 * Trims a clip by one of its edges. edge: 'in' (left) or 'out' (right); to: the frame on the
 * timeline that edge goes to. A video or audio clip can't be made longer than its source.
 * On the main track the shot stays in place and what follows moves up or back (ripple).
 */
export function trimClip(timeline, clipId, edge, to, { rate, assets = new Map() } = {}) {
  const tl = clone(timeline);
  const f = findClip(tl, clipId);
  if (!f) return tl;
  const { track, clip } = f;
  const a = clip.assetId ? assets.get(clip.assetId) : null;
  const ar = a?.rate || rate;
  const media = !!clip.assetId && clip.srcOut != null;
  const end = clipEnd(clip);
  // How far the source lets each edge go, in timeline frames.
  const roomBefore = media ? convertFrames(clip.srcIn, ar, rate, 'floor') : Infinity;
  const roomAfter = media ? convertFrames(Math.max(0, assetFrames(a) - clip.srcOut), ar, rate, 'floor') : Infinity;
  to = Math.round(to);
  if (edge === 'in') {
    // How many frames come off the start (negative: put back).
    let d = track.id === 'main' ? to - clip.start : to - clip.start;
    d = Math.min(d, clip.duration - MIN_FRAMES);
    d = Math.max(d, -roomBefore, track.id === 'main' ? -Infinity : -clip.start);
    if (!d) return tl;
    if (media) clip.srcIn = Math.max(0, clip.srcIn + convertFrames(d, rate, ar));
    clip.duration -= d;
    if (track.id === 'main') {
      // The shot keeps its place; the rest of the edit moves by what came off.
      for (const o of track.clips) if (o !== clip && o.start >= end) o.start -= d;
      shiftAfter(tl, clip.start, -d);
    } else {
      clip.start += d;
    }
  } else {
    let d = to - end; // positive: longer
    d = Math.max(d, MIN_FRAMES - clip.duration);
    d = Math.min(d, roomAfter);
    if (!d) return tl;
    if (media) clip.srcOut = Math.max(clip.srcIn + 1, clip.srcOut + convertFrames(d, rate, ar));
    clip.duration += d;
    if (track.id === 'main') {
      for (const o of track.clips) if (o !== clip && o.start >= end) o.start += d;
      shiftAfter(tl, end + Math.min(0, d), d);
    }
  }
  for (const t of tl.tracks) sortTrack(t);
  return tl;
}

/** Moves a clip on its own track (not the main track: see moveMainClip). */
export function moveClip(timeline, clipId, start) {
  const tl = clone(timeline);
  const f = findClip(tl, clipId);
  if (!f || f.track.id === 'main') return tl;
  f.clip.start = Math.max(0, Math.round(start));
  sortTrack(f.track);
  return tl;
}

// What sits on the other tracks during each shot of the main track, so it can move with it.
function attachments(tl) {
  const main = sortTrack(getTrack(tl, 'main'));
  const out = new Map(main.clips.map((c) => [c.id, []]));
  for (const t of tl.tracks) {
    if (t.id === 'main') continue;
    for (const c of t.clips) {
      if (c.soundtrack || t.id === 'audio') continue;
      const host = main.clips.find((m) => c.start >= m.start && c.start < clipEnd(m));
      if (host) out.get(host.id).push(c);
    }
  }
  return out;
}

/** Moves a shot on the main track to another place in the order; its captions go with it. */
export function moveMainClip(timeline, clipId, toIndex) {
  const tl = clone(timeline);
  const main = sortTrack(getTrack(tl, 'main'));
  const from = main.clips.findIndex((c) => c.id === clipId);
  if (from < 0) return tl;
  toIndex = Math.max(0, Math.min(main.clips.length - 1, toIndex));
  if (toIndex === from) return tl;
  const att = attachments(tl);
  const old = new Map(main.clips.map((c) => [c.id, c.start]));
  const [moving] = main.clips.splice(from, 1);
  main.clips.splice(toIndex, 0, moving);
  let cursor = main.clips.length ? Math.min(...main.clips.map((c) => old.get(c.id))) : 0;
  for (const c of main.clips) {
    const delta = cursor - old.get(c.id);
    c.start = cursor;
    for (const x of att.get(c.id)) x.start += delta;
    cursor += c.duration;
  }
  for (const t of tl.tracks) sortTrack(t);
  return tl;
}

/** Splits a clip at a frame on the timeline. Returns { timeline, id } (id: the second part). */
export function splitClip(timeline, clipId, frame, { rate, assets = new Map() } = {}) {
  const tl = clone(timeline);
  const f = findClip(tl, clipId);
  frame = Math.round(frame);
  if (!f || !(frame > f.clip.start && frame < clipEnd(f.clip))) return { timeline: tl, id: null };
  const { track, clip } = f;
  const first = frame - clip.start;
  const second = { ...clip, id: newId(), start: frame, duration: clipEnd(clip) - frame, suggestionId: null };
  if (clip.title) second.title = clip.title.replace(/ \(\d+\)$/, '');
  if (clip.assetId && clip.srcOut != null) {
    const a = assets.get(clip.assetId);
    const cut = clip.srcIn + convertFrames(first, rate, a?.rate || rate);
    second.srcIn = cut;
    clip.srcOut = cut;
  }
  // A caption split in two keeps the words said in each part (word times are seconds from
  // the caption's start).
  if (Array.isArray(clip.words) && clip.words.length) {
    const atSec = first / (rate.num / rate.den);
    const w1 = clip.words.filter((w) => (w.a ?? 0) < atSec);
    const w2 = clip.words.filter((w) => (w.a ?? 0) >= atSec);
    if (w1.length && w2.length) {
      clip.words = w1;
      second.words = w2.map((w) => ({ ...w, a: Math.max(0, +((w.a ?? 0) - atSec).toFixed(3)), b: Math.max(0, +((w.b ?? 0) - atSec).toFixed(3)) }));
      clip.text = w1.map((w) => w.w).join(' ');
      second.text = w2.map((w) => w.w).join(' ');
    }
  }
  clip.duration = first;
  track.clips.push(second);
  sortTrack(track);
  return { timeline: tl, id: second.id };
}

/** Deletes a clip. A shot on the main track leaves no hole: the rest moves up (and its captions go). */
export function deleteClip(timeline, clipId) {
  const f = findClip(timeline, clipId);
  if (!f) return clone(timeline);
  if (f.track.id === 'main') return removeMainClip(timeline, clipId);
  const tl = clone(timeline);
  const t = getTrack(tl, f.track.id);
  t.clips = t.clips.filter((c) => c.id !== clipId);
  return tl;
}

/** Duplicates a clip right after itself. On the main track the copy (and its captions) goes in, and the rest moves back. */
export function duplicateClip(timeline, clipId) {
  const tl = clone(timeline);
  const f = findClip(tl, clipId);
  if (!f) return { timeline: tl, id: null };
  const { track, clip } = f;
  const end = clipEnd(clip);
  const copy = { ...clone(clip), id: newId(), start: end, suggestionId: null };
  if (track.id === 'main') {
    const att = attachments(tl).get(clip.id) || [];
    for (const o of track.clips) if (o.start >= end) o.start += clip.duration;
    shiftAfter(tl, end, clip.duration);
    for (const x of att) {
      const t = tl.tracks.find((tt) => tt.clips.includes(x));
      t.clips.push({ ...clone(x), id: newId(), start: x.start + clip.duration, suggestionId: null });
    }
  }
  track.clips.push(copy);
  for (const t of tl.tracks) sortTrack(t);
  return { timeline: tl, id: copy.id };
}

/** Closes the gaps on the main track (rippleMain), for a drag that left one. */
export const closeGaps = rippleMain;

/** The frames a dragged edge or clip snaps to: the playhead, the start and every clip edge. */
export function snapPoints(timeline, { exceptId = null, playhead = null } = {}) {
  const pts = new Set([0]);
  if (playhead != null) pts.add(Math.round(playhead));
  for (const t of timeline.tracks) for (const c of t.clips) {
    if (c.id === exceptId) continue;
    pts.add(c.start);
    pts.add(clipEnd(c));
  }
  return [...pts].sort((a, b) => a - b);
}

/** The nearest snap point within `tol` frames of `frame`, or null. */
export function snapTo(frame, points, tol) {
  let best = null;
  for (const p of points) if (Math.abs(p - frame) <= tol && (best == null || Math.abs(p - frame) < Math.abs(best - frame))) best = p;
  return best;
}
