// Word-level transcript logic: pauses, sentences, caption phrases, and mapping source
// words onto the edited timeline. Pure functions (Node tests). Words are
// { w: text, s: startSec, e: endSec } in source time.

import { framesToSeconds, secondsToFrames } from './time.js';
import { RECAP } from './goals.js';

export function cleanWords(words) {
  return (words || [])
    .map((x) => ({ w: String(x.w ?? x.text ?? '').trim(), s: Number(x.s ?? x.timestamp?.[0]), e: Number(x.e ?? x.timestamp?.[1]) }))
    .filter((x) => x.w && Number.isFinite(x.s))
    .map((x) => ({ ...x, e: Number.isFinite(x.e) && x.e > x.s ? x.e : x.s + 0.2 }))
    .sort((a, b) => a.s - b.s)
    .reduce(joinPieces, []);
}

// Whisper hands over the part after a hyphen ("i-capit", "mag-edit", "pagka-edit": Tagalog
// is full of them) and stray punctuation as words of their own. They belong to the word before.
function joinPieces(out, x) {
  const prev = out[out.length - 1];
  const piece = /^-\p{L}/u.test(x.w) || /^[,.;:!?…)\]"']+$/u.test(x.w);
  if (prev && piece && x.s - prev.e < 0.35 && /[\p{L}\p{N}]$/u.test(prev.w)) {
    out[out.length - 1] = { ...prev, w: prev.w + x.w, e: Math.max(prev.e, x.e) };
  } else out.push(x);
  return out;
}

// Gaps between words as [start, end] pairs, like the audio-level pauses, so the blueprint
// can use either. Includes the stretch before the first and after the last word.
export function pausesFromWords(words, durationSec, minGap = 0.3) {
  const w = cleanWords(words);
  if (!w.length) return [[0, durationSec]];
  const out = [];
  if (w[0].s >= minGap) out.push([0, w[0].s]);
  for (let i = 1; i < w.length; i++) if (w[i].s - w[i - 1].e >= minGap) out.push([w[i - 1].e, w[i].s]);
  if (durationSec - w[w.length - 1].e >= minGap) out.push([w[w.length - 1].e, durationSec]);
  return out;
}

const ENDS_SENTENCE = /[.!?…]["')\]]*$/;

export function sentences(words) {
  const w = cleanWords(words);
  const out = [];
  let cur = [];
  for (let i = 0; i < w.length; i++) {
    cur.push(w[i]);
    const gap = i + 1 < w.length ? w[i + 1].s - w[i].e : Infinity;
    if (ENDS_SENTENCE.test(w[i].w) || gap > 1.2) {
      out.push(cur);
      cur = [];
    }
  }
  if (cur.length) out.push(cur);
  return out.map((ws) => ({ start: ws[0].s, end: ws[ws.length - 1].e, text: joinWords(ws), words: ws }));
}

export function joinWords(ws) {
  return ws.map((x) => x.w).join(' ').replace(/\s+([,.!?;:…])/g, '$1').trim();
}

// The sentence around a moment (for hooks), or null.
export function sentenceAt(words, sec) {
  const all = sentences(words);
  return all.find((s) => sec >= s.start - 0.15 && sec <= s.end + 0.15) || all.find((s) => s.start >= sec) || null;
}

// The nearest word gap to a time, inside [lo, hi]; returns the time to cut at.
export function nearestGap(words, sec, lo, hi) {
  const w = cleanWords(words);
  let best = sec;
  let bestD = Infinity;
  for (let i = 1; i < w.length; i++) {
    const mid = (w[i - 1].e + w[i].s) / 2;
    if (mid <= lo || mid >= hi) continue;
    const d = Math.abs(mid - sec);
    if (d < bestD) {
      bestD = d;
      best = mid;
    }
  }
  // Don't move a cut more than a second; a long sentence is better cut mid-way than moved far.
  return bestD <= 1 ? best : sec;
}

// Short caption phrases: up to maxWords and maxSec, broken at punctuation and pauses.
export function phrases(words, { maxWords = 4, maxSec = 1.8, gap = 0.35 } = {}) {
  const w = cleanWords(words);
  const out = [];
  let cur = [];
  const flush = () => {
    if (cur.length) out.push({ start: cur[0].s, end: cur[cur.length - 1].e, text: joinWords(cur), words: cur });
    cur = [];
  };
  // Words that belong with the next one: a caption doesn't end on "a" or "the", or split
  // "200 | dollars".
  const holds = (prev, next) => DANGLING.has(plain(prev.w)) || ((/\d/.test(prev.w) || NUMBER_WORDS.has(plain(prev.w)) || plain(prev.w) === 'one') && UNITS.has(plain(next.w)));
  for (let i = 0; i < w.length; i++) {
    const last = cur[cur.length - 1];
    const full = cur.length > 0 && (cur.length >= maxWords || w[i].e - cur[0].s > maxSec);
    const keepGoing = full && last && cur.length < maxWords + 2 && w[i].e - cur[0].s <= maxSec + 0.7 && !/[.!?,;:…]$/.test(last.w) && holds(last, w[i]);
    if (cur.length && ((full && !keepGoing) || w[i].s - last.e > gap)) flush();
    cur.push(w[i]);
    if (/[.!?,;:…]$/.test(w[i].w)) flush();
  }
  flush();
  return out;
}

/**
 * Caption clips for a timeline from per-asset transcripts.
 * transcripts: Map(assetId -> words). Captions never cross a cut, never overlap captions
 * that are already on the track (title cards, CTAs, hand-made captions), and stay on
 * screen until the next phrase or for at least minSec.
 */
export function captionsFromTranscripts(timeline, projectRate, assets, transcripts, { minSec = 0.8, brief = '', action = '' } = {}) {
  // The words that carry the message: highlighted in the captions (k: 1 on a word).
  const allWords = [...transcripts.values()].flatMap((w) => cleanWords(w));
  const keyCtx = { topic: topicWords(allWords), want: wantedWords(brief, action) };
  const used = new Map();
  const main = timeline.tracks.find((t) => t.id === 'main')?.clips || [];
  const existing = (timeline.tracks.find((t) => t.id === 'captions')?.clips || []).filter((c) => !c.auto);
  // A title card sits at the top (a fifth of the way down) and captions two thirds down, so the
  // words said under the headline keep their captions (the hook most of all). Other hand-made
  // text (an end card, your own captions) still has the place to itself.
  // Icons, big words and pages hide the captions while they are up (they show the words), but
  // the captions stay under them, so deleting one brings its words back. The end card moves to
  // the top while words are still said under it, so those words keep their captions too.
  const busy = existing.filter((c) => !['title', 'icon', 'big', 'scene', 'cta'].includes(c.role)).map((c) => [c.start, c.start + c.duration]);
  const free = (a, b) => busy.every(([x, y]) => b <= x || a >= y);
  const out = [];
  for (const c of [...main].sort((a, b) => a.start - b.start)) {
    const words = c.assetId ? transcripts.get(c.assetId) : null;
    const a = c.assetId ? assets.get(c.assetId) : null;
    if (!words?.length || !a) continue;
    const inSec = framesToSeconds(c.srcIn, a.rate);
    const outSec = inSec + framesToSeconds(c.duration, projectRate);
    const inside = cleanWords(words).filter((x) => x.s >= inSec - 0.05 && (x.s + x.e) / 2 <= outSec);
    const ph = phrases(inside);
    const clipEndF = c.start + c.duration;
    ph.forEach((p, i) => {
      const startF = Math.max(c.start, c.start + secondsToFrames(p.start - inSec, projectRate));
      const nextF = i + 1 < ph.length ? c.start + secondsToFrames(ph[i + 1].start - inSec, projectRate) : clipEndF;
      const wantEnd = c.start + secondsToFrames(Math.max(p.end, p.start + minSec) - inSec, projectRate);
      const endF = Math.min(clipEndF, Math.max(wantEnd, Math.min(nextF, startF + secondsToFrames(minSec * 2, projectRate))), nextF);
      if (endF - startF < 2 || !free(startF, endF)) return;
      // When each word is said, in seconds from the caption's start (for the word highlight).
      const at0 = inSec + framesToSeconds(startF - c.start, projectRate);
      const { keys, score } = phraseKeys(p.words, keyCtx, used);
      const timed = p.words.map((x, k) => ({ w: x.w, a: Math.max(0, +(x.s - at0).toFixed(3)), b: Math.max(0, +(x.e - at0).toFixed(3)), ...(keys.includes(k) ? { k: 1 } : {}) }));
      out.push({ id: `cap_${c.id}_${i}`, title: p.text.slice(0, 30), assetId: null, srcIn: null, srcOut: null, start: startF, duration: endF - startF, zoom: 1, text: p.text, volume: 1, auto: true, kw: 1, words: timed, _score: score + (c.emph ? 2 : 0) });
    });
  }
  // Punch lines: the captions that carry the strongest words (a number, a word of the brief,
  // a strong word, a line Claude marked as key) are shown big. About one every 8 s, at least
  // 4 s apart, so they stay special.
  const fps = projectRate.num / projectRate.den;
  const total = Math.max(0, ...main.map((c) => c.start + c.duration)) / fps;
  const cap = Math.max(1, Math.round(total / 8));
  const chosen = [];
  for (const c of [...out].filter((x) => x._score >= 2.5 && x.words.length <= 5 && x.duration >= 0.6 * fps).sort((a, b) => b._score - a._score || a.start - b.start)) {
    if (chosen.length >= cap) break;
    if (chosen.some((x) => Math.abs(x.start - c.start) < 4 * fps)) continue;
    c.emph = true;
    chosen.push(c);
  }
  for (const c of out) delete c._score;
  return out;
}

// Replace auto captions on a timeline (hand-made captions are kept).
export function applyAutoCaptions(timeline, projectRate, assets, transcripts, opts = {}) {
  const tl = JSON.parse(JSON.stringify(timeline));
  const track = tl.tracks.find((t) => t.id === 'captions');
  track.clips = track.clips.filter((c) => !c.auto);
  const caps = captionsFromTranscripts(tl, projectRate, assets, transcripts, opts);
  track.clips.push(...caps);
  track.clips.sort((a, b) => a.start - b.start);
  return { timeline: tl, added: caps.length };
}

// Plain-text search over transcripts.
export function transcriptMatches(words, query) {
  const q = String(query || '').toLowerCase().trim();
  if (!q) return [];
  return sentences(words).filter((s) => s.text.toLowerCase().includes(q));
}

// Whisper's word edges can drift a few hundred milliseconds into pauses. Measured
// silences (from the audio level) are exact, so words are pushed out of them: words
// mostly before a pause end where it starts, words after it start where it ends.
export function alignToSilences(words, silences, minSilence = 0.3) {
  const w = cleanWords(words).map((x) => ({ ...x }));
  const gaps = (silences || []).filter(([a, b]) => b - a >= minSilence);
  for (const [a, b] of gaps) {
    const mid = (a + b) / 2;
    for (let i = 0; i < w.length; i++) {
      const x = w[i];
      if (x.e <= a || x.s >= b) continue;
      if ((x.s + x.e) / 2 < mid) {
        x.e = a;
        if (x.e - x.s < 0.08) x.s = Math.max(i ? w[i - 1].e : 0, x.e - 0.25);
      } else {
        x.s = b;
        if (x.e - x.s < 0.08) x.e = Math.min(i + 1 < w.length ? Math.max(b + 0.08, w[i + 1].s) : b + 0.25, b + 0.25);
      }
    }
  }
  return w;
}

// ---- Retakes ----------------------------------------------------------------------------
// Creators often restart a line ("So the first thing... So the first thing you need is")
// or say it twice. The earlier take is cut and the last one kept. Sentences that are only
// filler ("Um." "Okay, so.") are cut too. Returns [{ start, end, text, why, kind }].

// (With the Tagalog and Taglish ones: ano, eh, ayun, parang, tapos, kasi, yung.)
const FILLER = new Set(['um', 'umm', 'uh', 'uhh', 'erm', 'er', 'ah', 'hmm', 'mm', 'uhm', 'so', 'okay', 'ok', 'yeah', 'right', 'well', 'anyway', 'like', 'and', 'but', 'oh', 'ano', 'eh', 'ayun', 'ayon', 'parang', 'tapos', 'kasi', 'yung', 'diba']);
const normWords = (text) => String(text).toLowerCase().replace(/[’']/g, '').split(/[^a-z0-9à-ɏ]+/).filter(Boolean);
const withoutLeadingFiller = (ws) => {
  let i = 0;
  while (i < ws.length - 1 && FILLER.has(ws[i])) i++;
  return ws.slice(i);
};

export function findRetakes(words, { lookahead = 2, maxGapSec = 10 } = {}) {
  const list = sentences(words);
  const out = [];
  const short = (t) => (t.length > 60 ? `${t.slice(0, 57)}…` : t);
  for (let i = 0; i < list.length; i++) {
    const raw = normWords(list[i].text);
    if (!raw.length) continue;
    if (raw.length <= 4 && raw.every((w) => FILLER.has(w))) {
      out.push({ start: list[i].start, end: list[i].end, text: list[i].text, kind: 'filler', why: 'Only filler words.' });
      continue;
    }
    const a = withoutLeadingFiller(raw);
    for (let j = i + 1; j <= Math.min(list.length - 1, i + lookahead); j++) {
      if (list[j].start - list[i].end > maxGapSec) break;
      const b = withoutLeadingFiller(normWords(list[j].text));
      let prefix = 0;
      while (prefix < a.length && prefix < b.length && a[prefix] === b[prefix]) prefix++;
      // A restart: the later sentence begins the same way (or the earlier one is just its start).
      // The rest of the earlier sentence must be short or mostly said again, so two different
      // sentences that start alike ("I love this camera…", "I love this lens…") aren't cut.
      const rest = a.slice(prefix).filter((w) => !FILLER.has(w));
      const setB0 = new Set(b);
      const restAgain = rest.length ? rest.filter((w) => setB0.has(w)).length / rest.length : 1;
      const restart = (prefix === a.length && a.length >= 2 && b.length > a.length)
        || (prefix >= 3 && prefix >= 0.5 * a.length && (rest.length <= 1 || restAgain >= 0.6));
      // A repeat: most of the earlier sentence's words come back, at a similar length.
      const setB = new Set(b);
      const shared = a.filter((w) => setB.has(w) && !FILLER.has(w)).length;
      const content = a.filter((w) => !FILLER.has(w)).length;
      const repeat = content >= 3 && shared / content >= 0.75 && b.length >= 0.6 * a.length;
      // Said again on purpose ("Ulitin ko, …", "Again, …", "Like I said, …"): the first time is
      // the real one and stays; the restatement goes.
      if ((restart || repeat) && RECAP.test(list[j].text)) {
        if (!out.some((x) => x.start === list[j].start)) {
          out.push({
            start: list[j].start,
            end: list[j].end,
            text: list[j].text,
            kind: 'repeat',
            why: `Says again what was said at ${list[i].start.toFixed(1)}s (“${short(list[i].text)}”). The first time stays.`,
          });
        }
        break;
      }
      if (restart || repeat) {
        out.push({
          start: list[i].start,
          end: list[i].end,
          text: list[i].text,
          kind: 'retake',
          why: `${restart ? 'Restarted' : 'Said again'} at ${list[j].start.toFixed(1)}s: “${short(list[j].text)}”. The later take is kept.`,
        });
        break;
      }
    }
  }
  return out;
}

// ---- Redundant words inside a sentence ------------------------------------------------------
// What a careful editor trims from a line that stays: a stutter ("the the"), a phrase said
// twice ("I think I think"), a false start the speaker corrects ("we went to the… we drove to
// the store"), and filler phrases ("you know", "I mean", a ", like," set off by commas).
// ws: the line's words ({ w, s, e }, in order). Returns [{ from, to (word indexes, to
// exclusive), kind, why, text }], not overlapping, in order. Pure.

const plain = (w) => String(w).toLowerCase().replace(/[’]/g, "'").replace(/[^a-z0-9à-ɏ']/g, '');
// Doubled on purpose ("very very", "no no", "bye bye") or grammatical ("that that", "had had").
const DOUBLE_OK = new Set(['very', 'really', 'so', 'no', 'ha', 'haha', 'bye', 'yeah', 'yes', 'go', 'la', 'na', 'more', 'much', 'far', 'hey', 'oh', 'that', 'had', 'knock', 'tick', 'chop', 'step', 'again', 'over', 'round', 'on', 'out', 'blah', 'woo', 'wow']);
const DANGLING = new Set(['the', 'a', 'an', 'to', 'of', 'my', 'your', 'our', 'their', 'his', 'her', 'and', 'in', 'on', 'at', 'for', 'with', 'is', 'was', 'are', 'were', 'be', 'that', 'this', 'some', 'it\'s', 'i\'m', 'we\'re', 'from', 'about', 'into', 'by', 'or', 'but', 'so', 'if', 'like', 'just', 'gonna', 'want', 'have', 'can', 'will', 'would', 'should', 'could', 'i', 'we', 'you', 'they']);
const BREAK_AFTER = /[,—–…-]$|\.\.\.$/;
const FILLER_PHRASES = [
  // [words, when it is filler]
  [['you', 'know'], (ws, i) => {
    const next = plain(ws[i + 2]?.w || '');
    const prev = plain(ws[i - 1]?.w || '');
    // "you know what/how/that…" and "do you know", "if you know" are real questions or clauses.
    if (['what', 'how', 'why', 'that', 'the', 'when', 'where', 'who', 'if', 'it', 'him', 'her', 'them', 'this', 'about', 'which', 'whether', 'me', 'my', 'your', 'a'].includes(next)) return false;
    if (['do', 'did', 'don\'t', 'dont', 'if', 'as', 'would', 'will', 'should', 'might', 'all', 'now', 'already', 'probably', 'and', 'cause', 'because'].includes(prev)) return false;
    return true;
  }],
  [['i', 'mean'], (ws, i) => i === 0 || BREAK_AFTER.test(ws[i - 1].w) || /,$/.test(ws[i + 1].w)],
  [['like'], (ws, i) => i > 0 && /,$/.test(ws[i - 1].w) && /,$/.test(ws[i].w)],
  [['basically'], (ws, i) => /,$/.test(ws[i].w) || (i > 0 && /,$/.test(ws[i - 1].w) && i === ws.length - 1)],
  [['literally'], (ws, i) => /,$/.test(ws[i].w)],
  [['honestly'], (ws, i) => i > 0 && /,$/.test(ws[i].w)],
  [['or', 'whatever'], (ws, i) => i + 2 === ws.length],
  [['or', 'something'], (ws, i) => i + 2 === ws.length && /,$/.test(ws[i - 1]?.w || ',')],
  [['and', 'stuff'], (ws, i) => i + 2 === ws.length],
  [['and', 'everything'], (ws, i) => i + 2 === ws.length],
  [['like', 'i', 'said'], (ws, i) => i === 0 || BREAK_AFTER.test(ws[i - 1].w)],
  [['as', 'i', 'said'], (ws, i) => i === 0 || BREAK_AFTER.test(ws[i - 1].w)],
  [['like', 'i', 'mentioned'], (ws, i) => i === 0 || BREAK_AFTER.test(ws[i - 1].w)],
  [['as', 'i', 'mentioned'], (ws, i) => i === 0 || BREAK_AFTER.test(ws[i - 1].w)],
  [['you', 'see'], (ws, i) => /,$/.test(ws[i + 1].w) && (i === 0 || BREAK_AFTER.test(ws[i - 1].w))],
  [['kind', 'of'], (ws, i) => /,$/.test(ws[i + 1].w)],
  [['sort', 'of'], (ws, i) => /,$/.test(ws[i + 1].w)],
  // Tagalog and Taglish: "alam mo yun" (you know), "alam mo," (not "alam mo ba", a question),
  // ", ano," and "parang," (um, like), "diba" at the end, "kumbaga," (so to speak), and a
  // recap opener ("Ulitin ko," "Gaya ng sabi ko,").
  [['alam', 'mo', 'yun'], (ws, i) => i + 3 === ws.length || /,$/.test(ws[i + 2].w) || i === 0],
  [['alam', 'mo', 'yon'], (ws, i) => i + 3 === ws.length || /,$/.test(ws[i + 2].w) || i === 0],
  [['alam', 'mo'], (ws, i) => /,$/.test(ws[i + 1].w) && (i === 0 || BREAK_AFTER.test(ws[i - 1].w))],
  [['ano'], (ws, i) => /,$/.test(ws[i].w) && (i === 0 || BREAK_AFTER.test(ws[i - 1].w))],
  [['parang'], (ws, i) => /,$/.test(ws[i].w)],
  [['diba'], (ws, i) => i + 1 === ws.length || /,$/.test(ws[i].w)],
  [['di', 'ba'], (ws, i) => i + 2 === ws.length || /,$/.test(ws[i + 1].w)],
  [['kumbaga'], (ws, i) => /,$/.test(ws[i].w)],
  [['ganun'], (ws, i) => i + 1 === ws.length && i > 2],
  [['ulitin', 'ko'], (ws, i) => i === 0 && /,$/.test(ws[1].w)],
  [['ulit'], (ws, i) => i === 0 && /,$/.test(ws[0].w)],
  [['again'], (ws, i) => i === 0 && /,$/.test(ws[0].w)],
  [['gaya', 'ng', 'sabi', 'ko'], (ws, i) => i === 0],
  [['sabi', 'ko', 'nga'], (ws, i) => i === 0],
];

// The same word, or the same with the Tagalog linker -ng/-g added ("una" / "unang", "isa" /
// "isang", "sampu" / "sampung"): a speaker restarting "yung una, yung unang…" says it again.
const sameWord = (a, b) => !!a && (a === b || (a.length >= 2 && (b === `${a}ng` || a === `${b}ng` || (a.endsWith('n') && b === `${a}g`) || (b.endsWith('n') && a === `${b}g`)
  // (A transcript often drops the g: "una, unan", "yun, yung".)
  || (/[aeiou]$/.test(a) && b === `${a}n`) || (/[aeiou]$/.test(b) && a === `${b}n`))));

export function findRedundantWords(ws, { minGainSec = 0.15 } = {}) {
  const n = ws.length;
  const p = ws.map((x) => plain(x.w));
  const found = [];
  const say = (a, b) => joinWords(ws.slice(a, b));
  const pauseBefore = (j) => (j > 0 ? ws[j].s - ws[j - 1].e : 0);
  for (let i = 0; i < n; i++) {
    if (!p[i]) continue;
    // A phrase of 2–5 words said again right away, or after a few abandoned words: the
    // earlier try goes, the last one stays ("we went to the… we drove to the store" keeps
    // "we drove to the store" only when the restart begins with the same words).
    let hit = null;
    for (let L = Math.min(5, Math.floor((n - i) / 2)); L >= 2 && !hit; L--) {
      for (let j = i + L; j <= Math.min(n - L, i + L + 3); j++) {
        let same = true;
        for (let k = 0; k < L && same; k++) same = sameWord(p[i + k], p[j + k]);
        if (!same) continue;
        // Abandoned words in between need a break (a pause, a dash, a comma) to be a restart.
        if (j > i + L && !(pauseBefore(j) >= 0.2 || BREAK_AFTER.test(ws[j - 1].w))) continue;
        hit = { from: i, to: j, kind: j === i + L ? 'repeat' : 'false-start' };
        break;
      }
    }
    // A fragment broken off and started again with the same first word, saying mostly the
    // same thing: "we went to the, we drove to the store".
    if (!hit && (i === 0 || BREAK_AFTER.test(ws[i - 1].w) || pauseBefore(i) >= 0.3)) {
      for (let j = i + 2; j <= Math.min(n - 2, i + 5) && !hit; j++) {
        if (p[j] !== p[i] || !(pauseBefore(j) >= 0.2 || BREAK_AFTER.test(ws[j - 1].w))) continue;
        // Broken off unfinished ("…to the,") or with a dash or dots; "we tried it, we loved it" is two clauses.
        if (!DANGLING.has(p[j - 1]) && !/[—–…-]$|\.\.\.$/.test(ws[j - 1].w)) continue;
        const frag = p.slice(i, j);
        const again = new Set(p.slice(j, j + frag.length + 2));
        if (frag.filter((x) => again.has(x)).length / frag.length >= 0.6) hit = { from: i, to: j, kind: 'false-start' };
      }
    }
    // One word said twice: a stutter.
    // ("is is" is a stutter, but "what it is is…" and "the thing is is…" are how people talk.)
    const okIsIs = p[i] === 'is' && ['it', 'this', 'that', 'what', 'thing', 'problem', 'point', 'truth'].includes(p[i - 1]);
    if (!hit && i + 1 < n && sameWord(p[i], p[i + 1]) && !DOUBLE_OK.has(p[i]) && !okIsIs && !/^\d+$/.test(p[i]) && ws[i + 1].s - ws[i].e < 0.7) {
      hit = { from: i, to: i + 1, kind: 'stutter' };
    }
    if (!hit) {
      for (const [phrase, isFiller] of FILLER_PHRASES) {
        if (i + phrase.length > n || !phrase.every((x, k) => p[i + k] === x)) continue;
        if (phrase.length === n) continue; // never the whole line
        if (isFiller(ws, i)) {
          hit = { from: i, to: i + phrase.length, kind: 'filler' };
          break;
        }
      }
    }
    if (!hit) continue;
    // Worth a cut only when it saves time: a jump for a tenth of a second isn't.
    const gain = (hit.to < n ? ws[hit.to].s : ws[hit.to - 1].e) - ws[hit.from].s;
    if (gain < minGainSec && hit.kind !== 'stutter') continue;
    const bareText = (t) => t.replace(/[,.;:!?—–…-]+$/, '');
    const text = bareText(say(hit.from, hit.to));
    const kept = bareText(say(hit.to, Math.min(n, hit.to + (hit.to - hit.from) + 2)));
    hit.text = text;
    hit.why = hit.kind === 'stutter' ? `A stutter: “${ws[hit.from].w} ${ws[hit.from + 1].w}”.`
      : hit.kind === 'repeat' ? `Said twice: “${text}”; the second time stays.`
        : hit.kind === 'false-start' ? `A false start: “${text}”, said again as “${kept}”.`
          : `Filler: “${text}”.`;
    found.push(hit);
    i = hit.to - 1;
  }
  return found;
}

// ---- What matters: key words ---------------------------------------------------------------
// The words that carry the message, for captions that highlight them and for judging which
// lines are on topic: numbers, the words of the brief, the topic words the creator keeps
// coming back to, and strong words ("never", "secret", "free", "mistake"…).

const KEY_STOP = new Set(('the and for with that this from your you are was were have has had into over under about video clip shot make made more less very just like what when then than them they our out its not but can will i me my we us he she it is be been being do does did doing get got going gonna go goes know think want need really thing things something someone anyone people one ones there here also some any all much many way lot lots well good kind sort actually basically literally because would could should might said say says see look looking yeah okay ok right now today time times start started let lets let\'s maybe even still back down off his her him who which where while how why yes no too only both each other another such same own most few those these if or so as at by on in of to up an a am im i\'m it\'s that\'s there\'s don\'t can\'t didn\'t doesn\'t isn\'t won\'t you\'re we\'re they\'re i\'ve you\'ve i\'ll you\'ll come comes came put take took give gave try trying use using used little big new old first last next um uh like'
  // Tagalog and Taglish: articles, pronouns, linkers, "but", "so", "just", "really", fillers.
  + ' ang mga yung ung nung nang ng sa si ni ito iyan yan yun iyon to dito diyan doon dun siya niya nila sila kami namin natin tayo kayo niyo nyo ninyo ako ikaw ka ko mo kaw mong kong nating ating aming inyong akin atin amin lang din rin naman pero kasi para kung pag kapag may meron ganun ganon talaga nga lamang pala sana daw raw kay kina sina ngayon ano tapos parang diba ba po opo oo eh ay na pa at ni alam yung isang mag nag ma pinaka sobrang kailangan dapat hindi wala ganito ganyan bawat lahat iba kaya nun noon niyan nito siguro baka medyo').split(' '));
const NUMBER_WORDS = new Set(['isa', 'dalawa', 'dalawang', 'tatlo', 'tatlong', 'apat', 'lima', 'limang', 'anim', 'pito', 'pitong', 'walo', 'walong', 'siyam', 'sampu', 'sampung', 'daan', 'libo', 'libong', 'milyon', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten', 'eleven', 'twelve', 'fifteen', 'twenty', 'thirty', 'forty', 'fifty', 'hundred', 'thousand', 'million', 'billion', 'percent', 'half', 'double', 'triple', 'zero', 'dozen']);
const POWER = new Set(['never', 'always', 'best', 'worst', 'biggest', 'secret', 'secrets', 'mistake', 'mistakes', 'free', 'easy', 'easiest', 'fast', 'faster', 'fastest', 'instantly', 'every', 'everyone', 'everything', 'nobody', 'nothing', 'must', 'stop', 'huge', 'massive', 'insane', 'crazy', 'simple', 'simplest', 'proven', 'exactly', 'important', 'key', 'truth', 'wrong', 'love', 'hate', 'problem', 'results', 'money', 'save', 'cheap', 'expensive', 'worth', 'perfect', 'game-changer', 'changed', 'change', 'forever', 'guaranteed', 'only', 'real', 'fake', 'hack', 'trick', 'tip', 'rule', 'win', 'lose', 'fail', 'failed', 'success', 'amazing', 'incredible', 'unbelievable', 'dangerous', 'warning', 'avoid', 'quit', 'finally', 'shocking', 'surprising', 'ultimate',
  // Fitness, life advice and motivation.
  'strength', 'strong', 'stronger', 'muscle', 'protein', 'calories', 'burn', 'sweat', 'core', 'discipline', 'consistency', 'consistent', 'habit', 'habits', 'mindset', 'dream', 'dreams', 'believe', 'purpose', 'focus', 'pain', 'growth', 'peace', 'respect', 'trust', 'boundaries', 'lesson', 'patience', 'confidence', 'comfort', 'excuses', 'sacrifice', 'champion', 'legacy', 'unstoppable', 'relentless', 'progress', 'transformation', 'energy', 'healthy', 'health', 'intensity', 'sugar', 'fat', 'cravings', 'sleep', 'steps', 'workout', 'gym', 'diet', 'weight', 'goals', 'goal', 'selfish', 'proud', 'worth', 'deserve', 'enough', 'quit', 'win', 'winning', 'fear', 'failure', 'brave',
  // Tagalog: strongest (pinaka-), secret, mistake, enemy, important, win, fight, dream, hard work,
  // patience, discipline, self, fat, lose weight, strong, sleep, tired, don't, nobody, never.
  'pinakamalaking', 'pinakamahalaga', 'pinaka-importante', 'pinakamabilis', 'pinakamadali', 'sikreto', 'mali', 'kalaban', 'importante', 'panalo', 'laban', 'pangarap', 'sipag', 'tiyaga', 'disiplina', 'sarili', 'taba', 'pumayat', 'payat', 'lakas', 'malakas', 'lumakas', 'tulog', 'pagod', 'huwag', 'wag', 'walang', 'kailanman', 'totoo', 'katotohanan', 'bilis', 'mabilis', 'bagal', 'dahan-dahan', 'tuloy', 'sumuko', 'bumangon', 'ikumpara', 'progreso', 'resulta', 'ipon', 'pera', 'kalusugan', 'tiwala', 'respeto', 'kapayapaan']);

const UNITS = new Set(['gram', 'pound', 'kilo', 'rep', 'set', 'cup', 'cups', 'liter', 'liters', 'litro', 'glass', 'glasses', 'baso', 'serving', 'servings', 'meal', 'meals', 'kilometer', 'mile', 'step', 'dollars', 'dollar', 'bucks', 'euros', 'pounds', 'percent', 'k', 'grand', 'minutes', 'minute', 'hours', 'hour', 'days', 'day', 'weeks', 'week', 'months', 'month', 'years', 'year', 'seconds', 'times', 'steps', 'ways', 'tips', 'kilos', 'kg', 'pounds', 'miles', 'km', 'followers', 'views', 'subscribers', 'people', 'reps', 'sets', 'lbs', 'calories', 'grams', 'g', 'rounds', 'squats', 'pushups', 'push-ups', 'laps', 'pounds', 'kilograms', 'workouts']);
const stem = (t) => (t.length > 4 && t.endsWith('ies') ? `${t.slice(0, -3)}y` : t.length > 3 && t.endsWith('s') && !t.endsWith('ss') ? t.slice(0, -1) : t);

// How much a word carries the message (0 = not at all). topic: Map(stem -> count), want: Set.
export function wordWeight(w, { topic = null, want = null, next = null } = {}) {
  const raw = String(w).trim();
  const t = plain(raw);
  if (!t) return 0;
  // "one" is a number only with a unit after it ("one gram", "one rep"), not "the one thing".
  if (t === 'one' && next && UNITS.has(plain(next))) return 3;
  if (/\d/.test(raw) || /[$€£%]/.test(raw) || NUMBER_WORDS.has(t)) return 3;
  if (KEY_STOP.has(t)) return 0;
  const s = stem(t);
  if (want && (want.has(t) || want.has(s))) return 3;
  if (POWER.has(t)) return 2.5;
  if (topic && (topic.get(s) || 0) >= 2) return 2;
  return t.length >= 6 ? 0.5 : 0;
}

// The topic of a transcript: content words said in at least two different sentences.
export function topicWords(words) {
  const count = new Map();
  for (const s of sentences(words)) {
    const seen = new Set();
    for (const x of s.words) {
      const t = plain(x.w);
      if (t.length < 3 || KEY_STOP.has(t) || /\d/.test(t)) continue;
      seen.add(stem(t));
    }
    for (const t of seen) count.set(t, (count.get(t) || 0) + 1);
  }
  return count;
}

export function wantedWords(...texts) {
  const out = new Set();
  for (const text of texts) for (const t of String(text || '').toLowerCase().split(/[^a-z0-9à-ɏ']+/)) if (t.length >= 3 && !KEY_STOP.has(t)) out.add(stem(t));
  return out;
}

/**
 * The key words of a caption phrase: indexes of the 1–2 words that carry it (or none).
 * used: Map(stem -> times already highlighted), so a topic word said in every line is
 * highlighted the first couple of times only. Returns { keys: [index], score }.
 */
export function phraseKeys(ws, ctx = {}, used = null) {
  const scored = ws.map((x, i) => {
    let v = wordWeight(x.w, { ...ctx, next: ws[i + 1]?.w || null });
    const s = stem(plain(x.w));
    if (v === 2 && used && (used.get(s) || 0) >= 2) v = 1; // a topic word, highlighted enough
    return { i, v, s };
  }).filter((x) => x.v >= 2).sort((a, b) => b.v - a.v || a.i - b.i);
  if (!scored.length) return { keys: [], score: 0 };
  const keys = [scored[0].i];
  // A number goes with its unit ("50 dollars", "3 days").
  if (scored[0].v === 3 && (/\d/.test(ws[scored[0].i].w) || NUMBER_WORDS.has(plain(ws[scored[0].i].w)) || plain(ws[scored[0].i].w) === 'one')) {
    const u = scored[0].i + 1;
    if (u < ws.length && UNITS.has(plain(ws[u].w))) {
      keys.push(u);
      if (used) used.set(stem(plain(ws[scored[0].i].w)), (used.get(stem(plain(ws[scored[0].i].w))) || 0) + 1);
      return { keys, score: 3.5 };
    }
  }
  // A second word right next to the first when it belongs with it ("50 dollars", "biggest mistake").
  const second = scored.slice(1).find((x) => Math.abs(x.i - scored[0].i) === 1 && x.v >= 2);
  if (second) keys.push(second.i);
  keys.sort((a, b) => a - b);
  if (used) for (const k of keys) used.set(stem(plain(ws[k].w)), (used.get(stem(plain(ws[k].w))) || 0) + 1);
  return { keys, score: scored[0].v + (second ? 0.5 : 0) };
}
