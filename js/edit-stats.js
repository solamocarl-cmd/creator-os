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
    // Motion graphics on the captions track: icons, big words, chapter cards.
    graphics: caps.filter((c) => c.role === 'icon' || c.role === 'big' || c.role === 'chapter').length,
    animations: fx.length,
    sfx: sfx || 0,
    mood: mood || '',
    // What the editor understood and took out (from the sentence plan).
    about: summary?.focus?.about || [],
    goal: summary?.focus?.goal || null,
    message: summary?.focus?.message?.text || null,
    wordCuts: summary?.wordCuts || null,
    leftOut: leftOut(summary?.dropped),
  };
}

// The lines left out, by why: { intro: 1, outro: 1, aside: 2, repeat: 1, … }.
function leftOut(dropped) {
  const out = {};
  for (const d of dropped || []) if (d?.reason) out[d.reason] = (out[d.reason] || 0) + 1;
  return out;
}

const a = (k, one, many) => (k === 1 ? one : `${k} ${many}`);
const join = (xs) => (xs.length <= 1 ? xs.join('') : `${xs.slice(0, -1).join(', ')} and ${xs[xs.length - 1]}`);

/** What the edit took out of the lines that stay: "Cut 6 filler words, 2 stutters and a false start". */
export function wordCutLine(w) {
  if (!w) return '';
  const parts = [];
  if (w.filler) parts.push(a(w.filler, 'a filler word', 'filler words'));
  if (w.stutter) parts.push(a(w.stutter, 'a stutter', 'stutters'));
  if (w.repeat) parts.push(a(w.repeat, 'a phrase said twice', 'phrases said twice'));
  if (w.falseStart) parts.push(a(w.falseStart, 'a false start', 'false starts'));
  return parts.length ? `Cut ${join(parts)}` : '';
}

/** The lines left out, by why: "Left out the greeting, a sign-off, an aside and a repeat". */
export function leftOutLine(l, total = 0) {
  if (!l) return '';
  const names = { intro: ['the greeting', 'greetings and announcements'], outro: ['a sign-off', 'sign-offs'], stall: ['a restart', 'restarts'], retake: ['a retake', 'retakes'], filler: ['a filler-only line', 'filler-only lines'], aside: ['an aside', 'asides'], repeat: ['a repeat', 'repeats'], length: ['a line to fit the length', 'lines to fit the length'], claude: ['a line Claude cut', 'lines Claude cut'] };
  const parts = [];
  for (const [k, [one, many]] of Object.entries(names)) if (l[k]) parts.push(l[k] === 1 ? one : `${l[k]} ${many}`);
  const other = total - Object.entries(l).filter(([k]) => names[k]).reduce((x, [, v]) => x + v, 0);
  if (other > 0) parts.push(other === 1 ? 'another line' : `${other} other lines`);
  return parts.length ? `Left out ${join(parts)}` : '';
}

const n = (k, one, many = `${one}s`) => `${k} ${k === 1 ? one : many}`;
const times = (k) => (k === 1 ? 'once' : k === 2 ? 'twice' : `${k} times`);

/** The edit, as the lines of a log: what was done, in the order an editor would say it. */
const TEAM_NAMES = { words: 'Word checker', story: 'Story editor', design: 'Graphics designer', review: 'Reviewer' };

export function editLog(s) {
  if (!s) return [];
  const out = [];
  // What each AI specialist did (ai-team.js), first: they are the ones who looked at it.
  for (const t of s.team || []) out.push(`${TEAM_NAMES[t.id] || t.id}: ${t.did}`);
  if (s.style) out.push(`Edited in the ${s.style} style`);
  if (s.about?.length) out.push(`About ${join(s.about.map((x) => `“${x}”`))}${s.goal ? `, cut to ${s.goal.toLowerCase()}` : ''}`);
  if (s.hook) out.push('Opened on the strongest line');
  if (s.retakes && !s.leftOut?.retake) out.push(`Removed ${n(s.retakes, 'retake')}`);
  if (s.leftOut && Object.keys(s.leftOut).length) out.push(leftOutLine(s.leftOut, s.linesLeft));
  else if (s.linesLeft) out.push(`Left out ${n(s.linesLeft, 'line')} that didn’t serve the post`);
  const wc = wordCutLine(s.wordCuts);
  if (wc) out.push(wc);
  if (s.fromSec > s.toSec + 0.4) out.push(`Cut ${(s.fromSec - s.toSec).toFixed(1)} s of pauses, repeats and warm-up`);
  if (s.punchIns) out.push(`Punched in ${times(s.punchIns)} on sentence breaks`);
  if (s.broll) out.push(`Cut to B-roll ${times(s.broll)}`);
  if (s.captions) out.push(`Wrote ${n(s.captions, 'caption')}`);
  if (s.cards) out.push(s.cards > 1 ? 'Added a title card and an end card' : 'Added a card');
  if (s.graphics) out.push(`Added ${n(s.graphics, 'motion graphic')} (icons, big words, chapter cards)`);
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
