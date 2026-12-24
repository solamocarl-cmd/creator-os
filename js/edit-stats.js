// What an automatic edit did, counted from its timeline: for Quick Post's live view and its
// "Edit done" card, and kept on the post. Pure (Node tests).

import { getTrack, timelineDuration } from './timeline.js';
import { framesToSeconds } from './time.js';

/**
 * stats of an edit. opts: { rate, fromSec (length of the recording or the part used),
 * summary (the blueprint's: retakes, dropped, hook), sfx (count), mood (label) }.
 */
export function editStats(timeline, { rate, fromSec = 0, summary = {}, sfx = 0, mood = '' } = {}) {
  const main = (getTrack(timeline, 'main')?.clips || []).filter((c) => c.assetId);
  const broll = (getTrack(timeline, 'broll')?.clips || []).filter((c) => c.assetId);
  const caps = getTrack(timeline, 'captions')?.clips || [];
  const fx = getTrack(timeline, 'fx')?.clips || [];
  const toSec = Math.round(framesToSeconds(timelineDuration(timeline), rate) * 10) / 10;
  return {
    fromSec: Math.round((fromSec || 0) * 10) / 10,
    toSec,
    cuts: Math.max(0, main.length - 1) + broll.length,
    punchIns: main.filter((c) => (c.zoom || 1) > 1.001).length,
    broll: broll.length,
    retakes: summary?.retakes || 0,
    linesLeft: summary?.dropped?.length || 0,
    hook: !!summary?.hook,
    captions: caps.filter((c) => !c.role || c.role === 'caption').length,
    cards: caps.filter((c) => c.role === 'title' || c.role === 'cta').length,
    animations: fx.length,
    sfx: sfx || 0,
    mood: mood || '',
  };
}

const n = (k, one, many = `${one}s`) => `${k} ${k === 1 ? one : many}`;
const times = (k) => (k === 1 ? 'once' : k === 2 ? 'twice' : `${k} times`);

/** The edit, as the lines of a log: what was done, in the order an editor would say it. */
export function editLog(s) {
  if (!s) return [];
  const out = [];
  if (s.style) out.push(`Edited in the ${s.style} style`);
  if (s.hook) out.push('Opened on the strongest line');
  if (s.retakes) out.push(`Removed ${n(s.retakes, 'retake')}`);
  if (s.linesLeft) out.push(`Left out ${n(s.linesLeft, 'line')} that didn’t serve the post`);
  if (s.fromSec > s.toSec + 0.4) out.push(`Cut ${(s.fromSec - s.toSec).toFixed(1)} s of pauses, repeats and warm-up`);
  if (s.punchIns) out.push(`Punched in ${times(s.punchIns)} on sentence breaks`);
  if (s.broll) out.push(`Cut to B-roll ${times(s.broll)}`);
  if (s.captions) out.push(`Wrote ${n(s.captions, 'caption')}`);
  if (s.cards) out.push(s.cards > 1 ? 'Added a title card and an end card' : 'Added a card');
  if (s.animations) out.push(`Added ${n(s.animations, 'animation')}`);
  if (s.mood) out.push(`Music: ${s.mood}`);
  if (s.sfx) out.push(`Placed ${n(s.sfx, 'sound effect')} on the cuts`);
  return out;
}

/** "26.8 s → 10.7 s", and how much shorter. */
export function lengthChange(s) {
  if (!s?.fromSec) return { text: `${(s?.toSec || 0).toFixed(1)} s`, shorter: 0 };
  const shorter = s.fromSec > 0 ? Math.max(0, Math.round((1 - s.toSec / s.fromSec) * 100)) : 0;
  return { text: `${s.fromSec.toFixed(1)} s → ${s.toSec.toFixed(1)} s`, shorter };
}
