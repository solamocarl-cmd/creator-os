// Motion graphics picked from what is said, like the reference creators:
//  - Big words: a short phrase that lands on a strong word gets two big lines over the chest,
//    the lead-in in white and the strong word in your colour ("STILL CREATING / BAD EDIT").
//  - Icons: a word with a picture ("idea", "protein", "sleep", "money") gets a glass tile with
//    the icon popping in as it is said, the word under it.
// Both stay clear of each other, of chapter cards and of the title, and are spaced out so the
// video doesn't turn busy. Captions step aside while one is up (the graphic says the words).

import { framesToSeconds } from './time.js';
import { wordWeight, topicWords } from './words.js';
import { iconFor } from './icons.js';

const plain = (w) => String(w || '').toLowerCase().replace(/[^\p{L}\p{N}#'-]/gu, '');
const bare = (w) => String(w || '').replace(/[^\p{L}\p{N}'’$%#-]/gu, '');
// A phrase never starts on these ("of the habits", "is the whole secret").
const LINKS = new Set(['and', 'but', 'or', 'so', 'because', 'the', 'a', 'an', 'of', 'to', 'at', 'in', 'on', 'for', 'with', 'is', 'are', 'was', 'were', 'be', 'that', 'this', 'it', 'its', "it's", 'than', 'then', 'ang', 'ng', 'sa', 'na', 'pero', 'kasi', 'ay', 'mga']);
// Strong in a caption ("every day"), but never the big coloured word.
const NOT_BIG = new Set(['every', 'each', 'all', 'more', 'most', 'just', 'really', 'very', 'only', 'bawat', 'lahat']);
const isNumber = (w) => /\d/.test(w) || /^(one|two|three|four|five|six|seven|eight|nine|ten|twenty|thirty|hundred|thousand|million|isa|dalawa|tatlo|apat|lima|anim|pito|walo|siyam|sampu|walong|limang|tatlong|dalawang|apat na)$/i.test(plain(w));

/** Words that play, in timeline seconds: [{ w, at, end, hook }]. placed: from the blueprint. */
export function spokenWords(placed, rate) {
  const out = [];
  for (const p of placed || []) {
    const t0 = framesToSeconds(p.start, rate);
    for (const w of p.words || []) {
      if (w.s < p.a - 0.01 || w.e > p.b + 0.05) continue;
      out.push({ w: w.w, at: t0 + (w.s - p.a), end: t0 + (Math.min(w.e, p.b) - p.a), hook: !!p.isHook });
    }
  }
  return out.sort((a, b) => a.at - b.at);
}

function sentencesOf(spoken) {
  const out = [];
  let cur = [];
  for (let i = 0; i < spoken.length; i++) {
    const x = spoken[i];
    const prev = cur[cur.length - 1];
    // A long pause or a jump (a cut) also ends the line.
    if (prev && (x.at - prev.end > 0.6 || x.hook !== prev.hook)) {
      out.push(cur);
      cur = [];
    }
    cur.push(x);
    if (/[.!?]["”']?$/.test(x.w)) {
      out.push(cur);
      cur = [];
    }
  }
  if (cur.length) out.push(cur);
  return out;
}

const overlaps = (a, b, pad = 0) => a.at < b.at + b.dur + pad && b.at < a.at + a.dur + pad;

/**
 * Picks the big words and icons. avoid: [{ at, dur }] (chapter cards, the title...) in seconds.
 * Returns { bigs: [{ at, dur, text, words, said }], icons: [{ at, dur, icon, label, said }] }.
 * text has a " | " where the coloured line starts; words are timed from the start of each.
 */
export function findMotionGraphics(placed, rate, { totalSec = Infinity, after = 0, avoid = [], bigWords = true, icons = true, want = null } = {}) {
  const spoken = spokenWords(placed, rate);
  if (spoken.length < 4) return { bigs: [], icons: [] };
  const topic = topicWords(spoken.map((x) => ({ w: x.w, s: x.at, e: x.end })));
  const weight = (i) => wordWeight(spoken[i].w, { topic, want, next: spoken[i + 1]?.w || null });
  const sents = sentencesOf(spoken);
  const taken = avoid.map((a) => ({ at: a.at, dur: a.dur }));
  const end = Math.min(totalSec, spoken[spoken.length - 1].end + 0.5);

  // ---- Big words: the strongest phrases first, at most one every 7 seconds.
  const bigs = [];
  if (bigWords) {
    const cands = [];
    let base = 0;
    for (const s of sents) {
      for (let k = 1; k < s.length; k++) {
        const gi = base + k;
        const v = weight(gi);
        if (v < 2.5 || s[k].hook || s[k].at < after || NOT_BIG.has(plain(s[k].w))) continue;
        // Back to at most 4 words before it, as long as they run on without a pause, and not
        // past a comma; from the start of the sentence when that is close.
        let j = k;
        while (j > 0 && k - j < 3 && s[j].at - s[j - 1].end < 0.35 && !/[,;:]$/.test(s[j - 1].w)) j--;
        // Don't start on a linking word ("and", "the", "of").
        while (j < k && LINKS.has(plain(s[j].w))) j++;
        // Start at a natural break (the sentence start, a comma, after "and"/"the"), not in the
        // middle of a phrase ("side of the habits").
        const breakAt = (i) => i === 0 || /[,;:]$/.test(s[i - 1].w) || LINKS.has(plain(s[i - 1].w)) || s[i].at - s[i - 1].end >= 0.35;
        if (!breakAt(j)) {
          let i = j + 1;
          while (i < k && !(breakAt(i) && !LINKS.has(plain(s[i].w)))) i++;
          j = i;
        }
        if (j >= k) continue;
        // A number with its unit ("3 days", "walong oras"), or a strong word pair ("biggest mistake").
        let last = k;
        const runsOn = k + 1 < s.length && s[k + 1].at - s[k].end < 0.3 && !/[,.!?;:]$/.test(s[k].w);
        if (runsOn && (isNumber(s[k].w) || (weight(gi + 1) >= 2 && !NOT_BIG.has(plain(s[k + 1].w)))) && last - j < 4) last = k + 1;
        const words = s.slice(j, last + 1);
        const at = Math.max(0, words[0].at - 0.08);
        const dur = Math.min(3.2, Math.max(1.1, words[words.length - 1].end - at + 0.45));
        const score = v + (last === s.length - 1 ? 0.6 : 0) + (k - j >= 2 ? 0.3 : 0);
        cands.push({ at, dur, words, split: k - j, score });
      }
      base += s.length;
    }
    const most = Math.max(1, Math.floor(end / 9));
    cands.sort((a, b) => b.score - a.score || a.at - b.at);
    for (const c of cands) {
      if (bigs.length >= most) break;
      if (c.at + c.dur > end) continue;
      if (taken.some((x) => overlaps(c, x, 0.5))) continue;
      if (bigs.some((x) => Math.abs(x.at - c.at) < 7)) continue;
      const ws = c.words.map((x) => bare(x.w)).filter(Boolean);
      if (ws.length < 2) continue;
      const text = [...ws.slice(0, c.split), '|', ...ws.slice(c.split)].join(' ');
      const big = {
        at: c.at,
        dur: c.dur,
        text,
        words: c.words.filter((x) => bare(x.w)).map((x) => ({ w: bare(x.w), a: Number(Math.max(0, x.at - c.at).toFixed(3)), b: Number(Math.max(0, x.end - c.at).toFixed(3)) })),
        said: c.words.map((x) => x.w).join(' '),
      };
      bigs.push(big);
      taken.push(big);
    }
    bigs.sort((a, b) => a.at - b.at);
  }

  // ---- Icons: a word with a picture, the strongest first, at most one every 4.5 seconds.
  const out = [];
  if (icons) {
    const cands = [];
    for (let i = 0; i < spoken.length; i++) {
      const id = iconFor(spoken[i].w);
      if (!id || spoken[i].at < 0.4) continue;
      const v = weight(i);
      cands.push({ i, id, at: Math.max(0, spoken[i].at - 0.08), dur: 1.5, score: 1 + v + (spoken[i].hook ? 0.3 : 0) });
    }
    const most = Math.max(1, Math.floor(end / 6) + 1);
    cands.sort((a, b) => b.score - a.score || a.at - b.at);
    for (const c of cands) {
      if (out.length >= most) break;
      if (c.at + c.dur > end) c.dur = Math.max(0.8, end - c.at);
      if (c.at + c.dur > end) continue;
      if (taken.some((x) => overlaps(c, x, 0.4))) continue;
      if (out.some((x) => Math.abs(x.at - c.at) < 4.5 || (x.icon === c.id && Math.abs(x.at - c.at) < 15))) continue;
      const label = bare(spoken[c.i].w).toLowerCase();
      const icon = { at: c.at, dur: c.dur, icon: c.id, label, said: spoken[c.i].w };
      out.push(icon);
      taken.push(icon);
    }
    out.sort((a, b) => a.at - b.at);
  }
  return { bigs, icons: out };
}

/** The two lines of big words: { top, bottom } from "still creating | bad edit". */
export function bigLines(text) {
  const t = String(text || '').trim().split(/\s+/).filter(Boolean);
  const cut = t.indexOf('|');
  const ws = t.filter((x) => x !== '|');
  if (!ws.length) return { top: [], bottom: [] };
  if (cut >= 0) return { top: ws.slice(0, cut), bottom: ws.slice(cut) };
  // No marker: the last word (two if the last is short) in colour.
  const n = ws.length > 2 && ws[ws.length - 1].length <= 3 ? 2 : 1;
  return { top: ws.slice(0, Math.max(0, ws.length - n)), bottom: ws.slice(Math.max(0, ws.length - n)) };
}
