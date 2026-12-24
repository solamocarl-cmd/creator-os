// Revisions: mark a part of the timeline, say what to change there, collect as many as you
// like, then apply them all in one step (one Undo takes them back). The app understands the
// common requests itself, in English or Tagalog ("cut this", "tanggalin", "zoom in", "bigger
// captions", "warmer"); Claude takes the rest, reading every revision with its time range.
// Pure: no DOM or database (Node tests).

import { PICTURE_PRESETS } from './picture.js';
import { formatSeconds } from './time.js';

const has = (s, re) => re.test(s);
const r2 = (x) => Math.round(x * 100) / 100;

/**
 * What a revision asks for, as fixes for review.applyFix (or `needsClaude`).
 * rev: { note, fromSec, toSec } (toSec may equal fromSec: a moment, not a stretch).
 * ctx: { look, totalSec, pauses: [{ clipId, fromSrc, toSrc, at }] (review's cuttable pauses,
 * with `at` in edit seconds), musicClipIds }.
 * Returns { fixes, label, needsClaude }.
 */
export function parseRevision(rev, { look = {}, totalSec = Infinity, pauses = [], musicClipIds = [] } = {}) {
  const raw = String(rev.note || '').trim();
  const s = raw.toLowerCase();
  const from = Math.max(0, Number(rev.fromSec) || 0);
  const to = Math.min(totalSec, Math.max(from, Number(rev.toSec ?? from)));
  const range = to - from >= 0.2;
  const where = range ? `${formatSeconds(from)}–${formatSeconds(to)}` : formatSeconds(from);
  const fixes = [];
  const labels = [];
  const add = (fix, label) => {
    fixes.push(fix);
    labels.push(label);
  };
  if (!s) return { fixes, label: 'Say what to change', needsClaude: false, empty: true };

  // Quoted text: "title: Stop ruining leg day" or a title in quotes.
  const quoted = (raw.match(/[“"']([^“”"']{2,60})[”"']/) || raw.match(/:\s*(.{2,60})$/) || [])[1]?.trim();

  // Remove / cut this part.
  if (has(s, /\b(cut|remove|delete|drop|trim|get rid|tanggal|tanggalin|alisin|alis|putulin|bawas)\b/) && !has(s, /\bpause|dead air|silence|hinto|patlang\b/)) {
    if (range) add({ kind: 'cut-range', fromSec: r2(from), toSec: r2(to) }, `Cut ${where}`);
    else return { fixes: [], label: 'Mark the stretch to cut (Mark in, then Mark out)', needsClaude: false, needsRange: true };
  }
  // Pauses / dead air inside the range (or everywhere when no range).
  if (has(s, /\b(pause|pauses|dead air|silence|tighter|tighten|faster|bilisan|hinto|patlang)\b/)) {
    const inside = pauses.filter((p) => !range || (p.at >= from - 0.05 && p.at <= to + 0.05));
    if (inside.length) add({ kind: 'cut-pauses', items: inside.map(({ clipId, fromSrc, toSrc }) => ({ clipId, fromSrc, toSrc })) }, `Cut ${inside.length} pause${inside.length === 1 ? '' : 's'}${range ? ` in ${where}` : ''}`);
    else labels.push(`No pauses to cut${range ? ` in ${where}` : ''}`);
  }
  // Punch in / zoom.
  if (has(s, /\b(punch|zoom|closer|push in|ilapit|lapit)\b/)) add({ kind: 'split-punch', atSec: r2(from) }, `Punch in at ${formatSeconds(from)}`);
  // Emphasis: show this line big.
  if (has(s, /\b(emphasi[sz]e|emphasis|highlight|pop|make (it|this) big|big text|punch text|idiin|bigyang diin)\b/) && !has(s, /\bcaptions?\b.*\b(bigger|smaller|higher|lower)\b/)) add({ kind: 'emphasis', atSec: r2(from + Math.min(0.3, (to - from) / 2)) }, `Big punch text at ${formatSeconds(from)}`);
  // Title and end cards.
  if (has(s, /\b(title|hook text|pamagat)\b/) && quoted) add({ kind: 'add-title', text: quoted.slice(0, 48) }, `Title card: “${quoted.slice(0, 48)}”`);
  if (has(s, /\b(end card|cta|call to action|follow|subscribe)\b/) && quoted) add({ kind: 'add-cta', text: quoted.slice(0, 48) }, `End card: “${quoted.slice(0, 48)}”`);
  // Captions: size and height.
  if (has(s, /\bcaptions?|subtitles?|text\b/)) {
    const size = Number(look.captionSize) || 1;
    const y = Number(look.captionY) || 0;
    if (has(s, /\b(bigger|larger|lakihan|palakihin|mas malaki)\b/)) add({ kind: 'look', patch: { captionSize: Math.min(1.4, r2(size + 0.15)) } }, 'Captions bigger');
    if (has(s, /\b(smaller|liitan|paliitin|mas maliit)\b/)) add({ kind: 'look', patch: { captionSize: Math.max(0.7, r2(size - 0.15)) } }, 'Captions smaller');
    if (has(s, /\b(higher|up|itaas|taasan)\b/)) add({ kind: 'look', patch: { captionY: Math.max(-0.3, r2(y - 0.08)) } }, 'Captions higher');
    if (has(s, /\b(lower|down|ibaba|babaan)\b/)) add({ kind: 'look', patch: { captionY: Math.min(0.15, r2(y + 0.08)) } }, 'Captions lower');
    if (has(s, /\bone word|word by word|isang salita\b/)) add({ kind: 'look', patch: { captionStyle: 'word' } }, 'One word captions');
  }
  // Music level.
  if (has(s, /\b(music|bgm|kanta|tugtog)\b/) && musicClipIds.length) {
    if (has(s, /\b(louder|up|more|lakasan)\b/)) add({ kind: 'volume', clipIds: musicClipIds, value: 1.25 }, 'Music louder');
    else if (has(s, /\b(quieter|softer|lower|down|less|hinaan)\b/)) add({ kind: 'volume', clipIds: musicClipIds, value: 0.6 }, 'Music quieter');
  }
  // The picture.
  const pic = has(s, /\b(black and white|b&w|bw|grayscale)\b/) ? 'bw' : has(s, /\b(warmer|warm)\b/) ? 'warm' : has(s, /\b(cooler|cool|colder)\b/) ? 'cool' : has(s, /\b(moody|dramatic|cinematic look)\b/) ? 'moody' : has(s, /\b(more colou?r|vivid|pop the colou?rs?|brighter colou?rs?)\b/) ? 'pop' : null;
  if (pic) {
    const p = PICTURE_PRESETS.find(([id]) => id === pic);
    add({ kind: 'look', patch: { picture: { ...p[2] } } }, `Picture: ${p[1]}`);
  }
  // Your colour.
  const hex = raw.match(/#[0-9a-f]{6}\b/i)?.[0];
  if (hex) add({ kind: 'look', patch: { accent: hex.toUpperCase() } }, `Colour ${hex.toUpperCase()}`);

  if (!fixes.length) return { fixes: [], label: labels[0] || 'Claude will do this one', needsClaude: !labels.length };
  return { fixes, label: labels.join(', '), needsClaude: false };
}

/** The instruction Claude gets for the revisions the app can't do itself. */
export function revisionsInstruction(revs) {
  return revs.map((r, i) => {
    const from = Number(r.fromSec) || 0;
    const to = Number(r.toSec ?? from);
    const where = to - from >= 0.2 ? `from ${from.toFixed(2)} s to ${to.toFixed(2)} s` : `at ${from.toFixed(2)} s`;
    return `${i + 1}. ${where} (timeline time): ${String(r.note).trim()}`;
  }).join('\n');
}
