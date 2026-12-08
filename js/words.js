// Word-level transcript logic: pauses, sentences, caption phrases, and mapping source
// words onto the edited timeline. Pure functions (Node tests). Words are
// { w: text, s: startSec, e: endSec } in source time.

import { framesToSeconds, secondsToFrames } from './time.js';

export function cleanWords(words) {
  return (words || [])
    .map((x) => ({ w: String(x.w ?? x.text ?? '').trim(), s: Number(x.s ?? x.timestamp?.[0]), e: Number(x.e ?? x.timestamp?.[1]) }))
    .filter((x) => x.w && Number.isFinite(x.s))
    .map((x) => ({ ...x, e: Number.isFinite(x.e) && x.e > x.s ? x.e : x.s + 0.2 }))
    .sort((a, b) => a.s - b.s);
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
  for (let i = 0; i < w.length; i++) {
    if (cur.length && (cur.length >= maxWords || w[i].e - cur[0].s > maxSec || w[i].s - cur[cur.length - 1].e > gap)) flush();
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
export function captionsFromTranscripts(timeline, projectRate, assets, transcripts, { minSec = 0.8 } = {}) {
  const main = timeline.tracks.find((t) => t.id === 'main')?.clips || [];
  const existing = (timeline.tracks.find((t) => t.id === 'captions')?.clips || []).filter((c) => !c.auto);
  const busy = existing.map((c) => [c.start, c.start + c.duration]);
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
      const timed = p.words.map((x) => ({ w: x.w, a: Math.max(0, +(x.s - at0).toFixed(3)), b: Math.max(0, +(x.e - at0).toFixed(3)) }));
      out.push({ id: `cap_${c.id}_${i}`, title: p.text.slice(0, 30), assetId: null, srcIn: null, srcOut: null, start: startF, duration: endF - startF, zoom: 1, text: p.text, volume: 1, auto: true, words: timed });
    });
  }
  return out;
}

// Replace auto captions on a timeline (hand-made captions are kept).
export function applyAutoCaptions(timeline, projectRate, assets, transcripts) {
  const tl = JSON.parse(JSON.stringify(timeline));
  const track = tl.tracks.find((t) => t.id === 'captions');
  track.clips = track.clips.filter((c) => !c.auto);
  const caps = captionsFromTranscripts(tl, projectRate, assets, transcripts);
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

const FILLER = new Set(['um', 'umm', 'uh', 'uhh', 'erm', 'er', 'ah', 'hmm', 'mm', 'uhm', 'so', 'okay', 'ok', 'yeah', 'right', 'well', 'anyway', 'like', 'and', 'but', 'oh']);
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
