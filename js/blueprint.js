// Blueprint generator. Every suggestion comes from measured facts (audio levels, word
// timings, footage similarity scores), the user's Editing DNA, the creative direction,
// and optional AI picks passed in by the caller, each with its reason. Pure functions.

import { secondsToFrames, framesToSeconds, formatSeconds } from './time.js';
import { sourceDuration, newTimeline, rippleMain, getTrack, sortTrack } from './timeline.js';
import { cleanWords, pausesFromWords, nearestGap, applyAutoCaptions, findRetakes, wordWeight, topicWords } from './words.js';
import { headlinePhrase } from './headlines.js';
import { findMotionGraphics } from './motion-graphics.js';
import { iconById } from './icons.js';
import { planCut } from './editplan.js';
import { goalById } from './goals.js';
import { themeFor } from './soundtrack.js';

export const DEFAULT_DNA = {
  targetLengthSec: 45,
  pacing: 'balanced',
  hookStrategy: 'loudest',
  hookSeconds: 3,
  trimSilence: true,
  minSilenceSec: 0.6,
  removeRetakes: true,
  punchIns: true,
  punchInZoom: 1.12,
  keyPunch: true, // a hard punch-in as a key word (a number, a strong word) is said
  chapters: true, // a chapter card for each point when you count them off (first, second…)
  icons: true, // a glass icon tile pops in on a word with a picture (idea, protein, sleep, money…)
  bigWords: true, // big two-line words over the chest on the strongest phrases
  brollEverySec: 8,
  brollLengthSec: 2.5,
  titleCard: true,
  ctaText: '',
  musicBed: false,
  musicVolume: 0.25,
  soundtrack: true, // music made for each video, in its mood
  sfx: true, // sound effects on the title, the cut out of the hook, cutaways, the call to action
  aspect: '9:16',
};

export const PACING_SHOT_SEC = { fast: 2.5, balanced: 4, slow: 7 };

export const DIRECTIONS = [
  { id: 'match', label: 'Match the reference pacing', needsReference: true },
  { id: 'punchier', label: 'Punchier than the reference', needsReference: true },
  { id: 'calmer', label: 'Calmer than the reference', needsReference: true },
  { id: 'dna', label: 'Use my Editing DNA only', needsReference: false },
];

const STOP = new Set('the and for with that this from your you are was were have has into over under about video clip shot make more less very just like what when then than them they our out its not but can will'.split(' '));

export function tokens(text) {
  return String(text || '')
    .toLowerCase()
    .split(/[^a-z0-9À-ɏ]+/)
    .filter((w) => w.length >= 3 && !STOP.has(w));
}

// How well a music file's title and tags fit a mood (for picking your own track).
function fits(a, mood) {
  const t = `${a.title} ${(a.tags || []).join(' ')}`.toLowerCase();
  return t.includes(mood) ? 2 : 0;
}

export function rankFootage(assets, brief) {
  const want = new Set(tokens(brief));
  return assets
    .map((a) => {
      const have = tokens([a.title, a.filename, a.description, ...(a.tags || [])].join(' '));
      let score = 0;
      for (const w of have) if (want.has(w)) score += 1;
      return { asset: a, score };
    })
    .sort((x, y) => y.score - x.score || String(x.asset.createdAt).localeCompare(String(y.asset.createdAt)));
}

// Shot length the plan aims for, and a sentence saying where it came from.
export function targetShotLength(direction, dna, refMeasures) {
  const dnaShot = PACING_SHOT_SEC[dna.pacing] || PACING_SHOT_SEC.balanced;
  const ref = refMeasures && refMeasures.avgShotSec > 0 ? refMeasures.avgShotSec : null;
  let sec = dnaShot;
  let why = `your Editing DNA pacing (“${dna.pacing}”, about ${dnaShot}s per shot)`;
  if (ref && direction === 'match') {
    sec = ref;
    why = `the reference's measured average shot of ${ref.toFixed(1)}s`;
  } else if (ref && direction === 'punchier') {
    sec = ref * 0.75;
    why = `25% shorter than the reference's measured ${ref.toFixed(1)}s average shot`;
  } else if (ref && direction === 'calmer') {
    sec = ref * 1.4;
    why = `40% longer than the reference's measured ${ref.toFixed(1)}s average shot`;
  }
  sec = Math.min(12, Math.max(1.2, sec));
  return { sec, why };
}

// Speech regions = whole source minus silences, with a little padding kept around speech.
export function speechRegions(durationSec, silences, minSilenceSec, pad = 0.1) {
  const regions = [];
  let cursor = 0;
  const sorted = [...(silences || [])].filter(([a, b]) => b - a >= minSilenceSec).sort((x, y) => x[0] - y[0]);
  for (const [a, b] of sorted) {
    const cutFrom = Math.max(cursor, a + pad);
    const cutTo = Math.min(durationSec, b - pad);
    if (cutTo - cutFrom <= 0) continue;
    if (cutFrom - cursor > 0.3) regions.push({ start: cursor, end: cutFrom, after: [a, b] });
    cursor = cutTo;
  }
  if (durationSec - cursor > 0.3) regions.push({ start: cursor, end: durationSec, after: null });
  return regions;
}

function subtract(regions, cut) {
  const out = [];
  for (const r of regions) {
    if (cut.end <= r.start || cut.start >= r.end) {
      out.push(r);
      continue;
    }
    if (cut.start - r.start > 0.3) out.push({ ...r, end: cut.start });
    if (r.end - cut.end > 0.3) out.push({ ...r, start: cut.end });
  }
  return out;
}

// The quietest moment near sec, from the measured audio level (dB every `step` seconds).
// Quiet wins, but each second of distance costs 20 dB, so a cut doesn't wander far.
export function quietestPoint(levels, step, sec, lo, hi, reach = 1) {
  if (!levels?.length || !step) return sec;
  const from = Math.max(lo, sec - reach);
  const to = Math.min(hi, sec + reach);
  if (to <= from) return sec;
  let best = sec;
  let bestCost = Infinity;
  for (let k = Math.ceil(from / step); k * step <= to; k++) {
    // Average three windows (150 ms) so a single quiet sample inside a word doesn't win.
    const at = (j) => levels[Math.max(0, Math.min(levels.length - 1, j))];
    const db = (at(k - 1) + at(k) + at(k + 1)) / 3;
    const cost = db + Math.abs(k * step - sec) * 20;
    if (cost < bestCost) {
      bestCost = cost;
      best = k * step;
    }
  }
  return best;
}

// Where you count your points off. A sentence that opens on an ordinal ("First,", "The second
// mistake is…", "Number three:", "Pangalawa,") starts a point; "next", "finally" count once
// there are real ordinals. The card shows what comes after the marker, said short.
const ORDINAL = /^(first|firstly|second|secondly|third|thirdly|fourth|fifth|una|pangalawa|ikalawa|pangatlo|ikatlo|ikaapat|pang-apat|panglima|ikalima)$/;
const SOFT_ORDINAL = /^(next|finally|lastly|last|panghuli|huli)$/;
const NUM = /^(one|two|three|four|five|isa|dalawa|tatlo|apat|lima|[1-9]|#[1-9])$/;
const LEAD = /^(and|so|okay|ok|now|the|my|at|tapos|so,|ang|yung|'yung)$/;
const COUNTED = /^(tip|step|rule|mistake|reason|way|thing|lesson|habit|sign|secret|number|hack|truth)s?$/;
const AFTER = /^(is|are|was|ay|one|thing)$/;
const SUBJECT = /^(you|we|i|ikaw|tayo|ako)$/;
export function findChapters(placed, rate, { after = 0.5, totalSec = Infinity, about = [] } = {}) {
  const spoken = [];
  for (const p of placed) {
    if (p.isHook) continue;
    for (const w of p.words || []) spoken.push({ w: w.w, at: framesToSeconds(p.start, rate) + (w.s - p.a) });
  }
  const plain = (w) => String(w || '').toLowerCase().replace(/[^\p{L}\p{N}#'-]/gu, '');
  // Sentences of what plays, in order.
  const sents = [];
  let cur = [];
  for (const x of spoken) {
    cur.push(x);
    if (/[.!?]["”']?$/.test(x.w)) {
      sents.push(cur);
      cur = [];
    }
  }
  if (cur.length) sents.push(cur);
  const found = [];
  for (const s of sents) {
    let i = 0;
    while (i < 2 && i < s.length - 1 && LEAD.test(plain(s[i].w))) i++;
    const a = plain(s[i]?.w);
    const b = plain(s[i + 1]?.w);
    let kind = null;
    let end = i;
    if (ORDINAL.test(a)) kind = 'ordinal';
    else if (a === 'number' && NUM.test(b)) { kind = 'ordinal'; end = i + 1; }
    else if (COUNTED.test(a) && NUM.test(b)) { kind = 'ordinal'; end = i + 1; }
    else if (/^#[1-9]$/.test(a)) kind = 'ordinal';
    else if (SOFT_ORDINAL.test(a) && !/^(time|year|week|night)$/.test(b)) kind = 'soft';
    if (!kind) continue;
    // What the point is: after the marker, past "mistake is", "one is", a colon or a comma.
    let rest = s.slice(end + 1);
    const cutAt = rest.slice(0, 4).findIndex((w, k) => /[:,]$/.test(w.w) || (k < 3 && AFTER.test(plain(w.w))));
    if (cutAt >= 0 && cutAt < rest.length - 2) rest = rest.slice(cutAt + 1);
    while (rest.length > 2 && (AFTER.test(plain(rest[0].w)) || COUNTED.test(plain(rest[0].w)))) rest = rest.slice(1);
    // "You skip the warm up" reads as "Skip the warm up" on a card.
    if (rest.length > 3 && SUBJECT.test(plain(rest[0].w))) rest = rest.slice(1);
    const text = headlinePhrase(rest.map((w) => w.w).join(' '), 6);
    if (!text || text.split(/\s+/).length < 2) continue;
    found.push({ kind, at: Math.max(0, s[0].at - 0.05), ends: s[s.length - 1].at + 0.3, said: s.slice(0, Math.min(s.length, end + 4)).map((w) => w.w).join(' '), text: text.replace(/[.!?]+$/, '') });
  }
  if (found.filter((f) => f.kind === 'ordinal').length < 2) return [];
  const out = [];
  for (const f0 of found) {
    // A point that starts under the opening title gets its card when the title is gone, if
    // you are still on it; else the cards would be numbered wrong, so there are none.
    const f = f0.at < after ? { ...f0, at: after } : f0;
    if (f0.at < after && f.ends - after < 1.2) return [];
    const prev = out[out.length - 1];
    // The next point comes soon: the card before it is shorter (each point keeps its card).
    if (prev && f.at < prev.at + prev.dur + 0.3) prev.dur = Math.max(0, f.at - prev.at - 0.3);
    if ((prev && prev.dur < 1.2) || f.at > totalSec - 1.4) return [];
    out.push({ ...f, dur: Math.min(2.2, totalSec - f.at - 0.1) });
  }
  if (out.length < 2) return [];
  // The bar's label is yours to set (the inspector); none is guessed.
  void about;
  return out.map((c, k) => ({ ...c, n: k + 1, of: out.length, chip: '' }));
}

// A cut between two words: the gap nearest sec, then the quietest moment inside that gap
// (Whisper's word edges can be off by a couple of hundred milliseconds).
function cutBetweenWords(words, sec, lo, hi, m) {
  const at = nearestGap(words, sec, lo, hi);
  if (!m?.levels?.length) return at;
  const w = cleanWords(words);
  const k = w.findIndex((x) => x.s >= at - 1e-6);
  if (k <= 0) return at;
  const a = Math.max(lo, w[k - 1].e - 0.05);
  const b = Math.min(hi, w[k].s + 0.05);
  return b > a ? quietestPoint(m.levels, m.levelStepSec, at, a, b, b - a) : at;
}

// The nearest measured pause edge to sec in a direction, within `within` seconds.
function pauseEdge(silences, sec, dir, within) {
  let best = null;
  for (const [a, b] of silences || []) {
    const edge = dir < 0 ? b : a; // looking back: where a pause ends; forward: where one starts
    const d = (edge - sec) * dir;
    if (d >= -0.05 && d <= within && (best === null || Math.abs(edge - sec) < Math.abs(best - sec))) best = edge;
  }
  return best;
}

/**
 * input = {
 *   project: { rate, aspect },
 *   source: asset { id, durationSec, rate, title },
 *   sourceMeasures: { silences: [[a,b]], loudest: {start,end} | null, hasAudio } | null,
 *   refMeasures: { avgShotSec, cutsPerMin, ... } | null,
 *   dna, direction, brief,
 *   broll: asset[], music: asset[],
 * }
 * returns suggestion objects without ids/blueprintId.
 */
export function generateSuggestions(input) {
  const { project, source, sourceMeasures, refMeasures, direction, brief } = input;
  const dna = { ...DEFAULT_DNA, ...(input.dna || {}) };
  const pRate = project.rate;
  const aRate = source.rate;
  const D = source.durationSec;
  const out = [];
  const push = (s) => out.push({ status: 'pending', zoom: 1, volume: 1, text: '', evidence: [], ...s });

  const words = input.transcript?.length ? cleanWords(input.transcript) : null;

  // 1. Usable regions
  let regions;
  let silenceNote = '';
  if (dna.trimSilence && words) {
    const pauses = pausesFromWords(words, D, 0.3);
    regions = speechRegions(D, pauses, dna.minSilenceSec, 0.08);
    const removed = pauses.filter(([a, b]) => b - a >= dna.minSilenceSec);
    silenceNote = `${removed.length} pause${removed.length === 1 ? '' : 's'} of ${dna.minSilenceSec}s or longer removed, timed from the transcript`;
  } else if (dna.trimSilence && sourceMeasures?.hasAudio && sourceMeasures.silences?.length) {
    regions = speechRegions(D, sourceMeasures.silences, dna.minSilenceSec);
    const removed = sourceMeasures.silences.filter(([a, b]) => b - a >= dna.minSilenceSec);
    silenceNote = `${removed.length} pause${removed.length === 1 ? '' : 's'} of ${dna.minSilenceSec}s or longer removed`;
  } else {
    regions = [{ start: 0, end: D, after: null }];
  }
  if (!regions.length) regions = [{ start: 0, end: D, after: null }];
  // Only part of the recording (one of several shorts made from it).
  const range = input.range && input.range.end > input.range.start ? { start: Math.max(0, input.range.start), end: Math.min(D, input.range.end) } : null;
  if (range) {
    regions = regions.map((r) => ({ ...r, start: Math.max(r.start, range.start), end: Math.min(r.end, range.end) })).filter((r) => r.end - r.start > 0.3);
    if (!regions.length) regions = [{ start: range.start, end: range.end, after: null }];
  }
  const inRange = (x) => !range || (x.start >= range.start - 0.05 && x.end <= range.end + 0.05);
  const aiCuts = (input.aiCuts || []).filter((c) => c.end > c.start);
  for (const c of aiCuts) regions = subtract(regions, { start: Math.max(0, c.start - 0.05), end: Math.min(D, c.end + 0.05) });
  // Retakes and filler-only lines (from the transcript), unless Claude already cut them.
  const retakes = dna.removeRetakes && words
    ? findRetakes(words).filter((r) => !aiCuts.some((c) => c.start < r.end && c.end > r.start))
    : [];
  for (const c of retakes) regions = subtract(regions, { start: Math.max(0, c.start - 0.05), end: Math.min(D, c.end + 0.05) });
  // Words Claude trimmed inside kept sentences (stumbles, false starts).
  const aiTrims = (input.aiTrims || []).filter((t) => t.end > t.start);
  for (const t of aiTrims) regions = subtract(regions, { start: Math.max(0, t.start - 0.02), end: Math.min(D, t.end + 0.02) });
  const aiEmphasis = (input.aiEmphasis || []).filter((e) => e.end > e.start);

  // 2–4. What plays, in which order, cut into shots.
  // With a transcript the edit is planned in whole sentences toward the video's goal
  // (editplan.js); without one, from the measured audio.
  const shot = targetShotLength(direction, dna, refMeasures);
  const hookSec = Math.min(dna.hookSeconds, D);
  const span = range ? range.end - range.start : D;
  const target = Math.min(dna.targetLengthSec || span, span);
  const goal = input.goal?.id ? goalById(input.goal.id) : null;
  const action = String(input.goal?.action || '').trim();
  const aiHook = input.aiHook && input.aiHook.end > input.aiHook.start ? input.aiHook : null;
  let hook = null;
  let edit = null; // the sentence plan, with a transcript
  const shots = []; // { a, b, isHook, why: [], emph, words? }
  const Z = Math.round((dna.punchInZoom - 1) * 100);
  const trimNote = (a) => aiTrims.filter((x) => Math.abs(x.end + 0.02 - a) < 0.05 || (x.end <= a + 0.05 && x.end > a - 0.4)).map((t) => `Starts right after “${t.text}”, which Claude trimmed: ${t.why}`);

  if (words) {
    edit = planCut(words, {
      goal,
      brief,
      action,
      targetSec: target,
      minSilenceSec: dna.trimSilence ? dna.minSilenceSec : 0,
      hookStrategy: dna.hookStrategy,
      range,
      durationSec: D,
      measures: sourceMeasures,
      remove: [
        ...aiCuts.map((c) => ({ start: c.start, end: c.end, reason: c.reason || 'claude', why: `Claude: ${c.why || 'cut'}` })),
        ...retakes.map((r) => ({ start: r.start, end: r.end, reason: r.kind || 'retake', why: r.why })),
      ],
      trims: aiTrims,
      aiHook: aiHook && inRange(aiHook) ? aiHook : null,
      loudest: !range ? sourceMeasures?.loudest || null : null,
    });
    // Nothing usable in the transcript (e.g. words timed past the end): cut from the sound.
    if (!edit.segments.length) edit = null;
  }
  if (edit) {
    if (edit.hook) hook = { start: edit.segments.find((s) => s.isHook)?.start ?? edit.hook.start, end: edit.segments.find((s) => s.isHook)?.end ?? edit.hook.end, text: edit.hook.text, why: edit.hook.why, ai: edit.hook.ai };
    const droppedBetween = (x, y) => edit.dropped.filter((d) => d.start >= x - 0.05 && d.end <= y + 0.05);
    let prevEnd = null;
    for (const seg of edit.segments) {
      const ws = seg.words;
      // Shot boundaries inside a segment: sentence ends first, then commas, then any gap,
      // only when the segment is clearly longer than the pacing asks for.
      const bounds = [seg.start];
      if (!seg.isHook) {
        let a = seg.start;
        while (seg.end - a > shot.sec * 1.7) {
          let best = null;
          for (let k = 1; k < ws.length; k++) {
            const t = (ws[k - 1].e + ws[k].s) / 2;
            if (t < a + shot.sec * 0.6 || t > Math.min(seg.end - 1, a + shot.sec * 1.6)) continue;
            const strong = /[.!?]["”']?$/.test(ws[k - 1].w) ? 2 : /[,;:—–-]["”']?$/.test(ws[k - 1].w) ? 1 : 0;
            if (!strong && seg.end - a < shot.sec * 2.5) continue;
            const cost = -strong * 10 + Math.abs(t - (a + shot.sec)) + (ws[k].s - ws[k - 1].e < 0.04 ? 1 : 0);
            if (!best || cost < best.cost) best = { cost, t: cutBetweenWords(words, t, ws[k - 1].e - 0.02, ws[k].s + 0.02, sourceMeasures), strong };
          }
          if (!best) break;
          bounds.push(best.t);
          a = best.t;
        }
      }
      bounds.push(seg.end);
      for (let i = 0; i + 1 < bounds.length; i++) {
        const a = bounds[i];
        const b = bounds[i + 1];
        const inShot = ws.filter((w) => w.s >= a - 0.05 && w.e <= b + 0.05);
        const text = inShot.map((w) => w.w).join(' ');
        const why = [];
        if (seg.isHook && hook?.ai) why.push(`Claude picked this line as the hook: “${hook.text}” (${formatSeconds(a)}–${formatSeconds(b)}). ${hook.why || ''}`.trim());
        else if (seg.isHook) why.push(`Opens on “${hook.text}” (${formatSeconds(a)}–${formatSeconds(b)}). ${hook.why}${/loudest/.test(hook.why) ? ' It is the loudest sentence.' : ''}`);
        else {
          why.push(`“${text.length > 90 ? `${text.slice(0, 87)}…` : text}”`);
          if (i > 0) why.push(`Cut ${/[.!?]["”']?$/.test(inShot[0] ? ws[ws.indexOf(inShot[0]) - 1]?.w || '' : '') ? 'on a sentence end' : 'between words'} to follow ${shot.why}.`);
          else if (prevEnd !== null) {
            const skipped = a > prevEnd ? droppedBetween(prevEnd, a) : [];
            const movedHook = hook && hook.start >= prevEnd - 0.3 && hook.end <= a + 0.3;
            if (skipped.length) why.push(`Jumps past ${skipped.map((d) => `“${d.text.length > 50 ? `${d.text.slice(0, 47)}…` : d.text}” (${d.reason})`).join(', ')}.`);
            if (movedHook) why.push('Picks up after the opening line, which plays first.');
            else if (!skipped.length && a - prevEnd > 0.3) why.push(`A ${(a - prevEnd).toFixed(1)} s pause before it is cut.`);
          } else if (a > (range ? range.start : 0) + 0.5) {
            const skipped = droppedBetween(range ? range.start : 0, a);
            if (skipped.length) why.push(`Starts after ${skipped.map((d) => `“${d.text.length > 50 ? `${d.text.slice(0, 47)}…` : d.text}” (${d.reason})`).join(', ')}.`);
          }
          why.push(...trimNote(a));
        }
        shots.push({ a, b, isHook: !!seg.isHook, why, words: inShot });
      }
      if (!seg.isHook) prevEnd = seg.end;
    }
  } else {
    // 2. Hook from the loudest stretch, starting and ending on pauses.
    const aiOk = aiHook && aiHook.start > (range ? range.start + 0.5 : 0.5) && inRange(aiHook);
    if (aiOk) {
      hook = { start: Math.max(0, aiHook.start - 0.05), end: Math.min(D, aiHook.end + 0.1), text: aiHook.text, why: aiHook.why, ai: true };
    } else if (dna.hookStrategy === 'loudest' && !range && sourceMeasures?.loudest && sourceMeasures.loudest.start > hookSec) {
      const s = sourceMeasures.loudest.start;
      const m = sourceMeasures;
      const from = pauseEdge(m.silences, s, -1, 1.5) ?? quietestPoint(m.levels, m.levelStepSec, s, 0, D);
      const want = from + hookSec;
      const to = pauseEdge(m.silences, want, 1, 1.5) ?? quietestPoint(m.levels, m.levelStepSec, want, from + 1, D);
      hook = { start: Math.max(0, from), end: Math.min(D, Math.max(from + 1, to)), snapped: true };
    }
    if (hook) regions = subtract(regions, hook);

    // 3. Fit to the target length. When a part must be shortened, it ends where a pause
    // starts or at the quietest moment before the limit, not in the middle of a word.
    const chosen = [];
    let total = 0;
    if (hook) {
      chosen.push({ ...hook, isHook: true });
      total += hook.end - hook.start;
    }
    for (const r of regions) {
      if (total >= target - 0.05) break;
      const len = r.end - r.start;
      let take = Math.min(len, target - total);
      if (take < len - 0.01) {
        const limit = r.start + take;
        const m = sourceMeasures;
        const edge = (m?.silences || []).map(([x]) => x).filter((x) => x > r.start + 1 && x <= limit + 0.3).pop();
        const end = edge ?? (m?.levels?.length ? quietestPoint(m.levels, m.levelStepSec, limit - 0.4, Math.max(r.start + 1, limit - 1.5), limit, 1.5) : limit);
        take = Math.max(0.3, Math.min(len, end - r.start));
      }
      if (take < 0.3) break;
      chosen.push({ ...r, end: r.start + take, trimmed: take < len - 0.01 });
      total += take;
    }

    // 4. Split into shots on the pacing, at the quietest moment near each cut.
    for (const seg of chosen) {
      const len = seg.end - seg.start;
      const pieces = seg.isHook || len < shot.sec * 1.5 ? 1 : Math.max(1, Math.round(len / shot.sec));
      const bounds = [seg.start];
      for (let i = 1; i < pieces; i++) {
        const raw = seg.start + (len * i) / pieces;
        bounds.push(quietestPoint(sourceMeasures?.levels, sourceMeasures?.levelStepSec, raw, bounds[i - 1] + 0.5, seg.end - 0.5));
      }
      bounds.push(seg.end);
      for (let i = 0; i < pieces; i++) {
        const a = bounds[i];
        const b = bounds[i + 1];
        const why = [];
        if (seg.isHook && seg.ai) why.push(`Claude picked this line as the hook: “${seg.text}” (${formatSeconds(a)}–${formatSeconds(b)}). ${seg.why || ''}`.trim());
        else if (seg.isHook) why.push(`Opens on the loudest stretch of the recording (${formatSeconds(a)}–${formatSeconds(b)}), which often carries the strongest line${seg.snapped ? ', starting and ending on pauses' : ''}. Check that it makes sense out of context.`);
        else {
          if (pieces > 1) why.push(`Split into ${pieces} shots of about ${(len / pieces).toFixed(1)}s to follow ${shot.why}${sourceMeasures?.levels?.length ? ', cutting at the quietest moment nearby' : ''}.`);
          why.push(...trimNote(a));
          if (i === pieces - 1 && seg.after) why.push(`Ends before a pause at ${formatSeconds(seg.after[0])}–${formatSeconds(seg.after[1])}.`);
          if (seg.trimmed && i === pieces - 1) why.push(`Shortened so the edit fits your ${dna.targetLengthSec}s target length, ending ${sourceMeasures?.silences?.length || sourceMeasures?.levels?.length ? 'where the voice drops' : 'at the limit'}. Transcribe the recording to cut in whole sentences instead.`);
        }
        shots.push({ a, b, isHook: !!seg.isHook, why });
      }
    }
  }

  // Key words: a hard punch-in lands on the word itself (a number, a strong word), like the
  // reference, so the picture jumps closer exactly as it is said.
  if (edit && dna.punchIns && dna.keyPunch !== false) {
    const topic = topicWords(words);
    const out = [];
    for (const sh of shots) {
      const ws = sh.words || [];
      let best = null;
      if (!sh.isHook && sh.b - sh.a >= 1.6) {
        ws.forEach((w, k) => {
          if (k === 0 || w.s < sh.a + 0.7 || w.s > sh.b - 0.5) return;
          const v = wordWeight(w.w, { topic, next: ws[k + 1]?.w });
          if (v >= 2.5 && (!best || v > best.v)) best = { k, v };
        });
      }
      const cut = best ? cutBetweenWords(words, (ws[best.k - 1].e + ws[best.k].s) / 2, ws[best.k - 1].e - 0.02, ws[best.k].s + 0.02, sourceMeasures) : null;
      if (!best || !(cut > sh.a + 0.5 && cut < sh.b - 0.4)) {
        out.push(sh);
        continue;
      }
      out.push({ ...sh, b: cut, words: ws.slice(0, best.k) });
      out.push({ a: cut, b: sh.b, isHook: false, key: ws[best.k].w.replace(/[^\p{L}\p{N}%$#'’-]/gu, ''), why: [`“${ws.slice(best.k).map((w) => w.w).join(' ')}”`], words: ws.slice(best.k) });
    }
    shots.splice(0, shots.length, ...out);
  }

  // Framing: every cut on the same camera changes the framing (punch in, then out), so no
  // cut reads as a jump. Where Claude marked a key line, the punch-in lands on it instead.
  let order = 0;
  let cursor = 0;
  let prevZoomed = true; // the first shot is wide
  const placed = []; // { a, b, start, isHook, words } source seconds -> timeline frame
  for (const sh of shots) {
    const a = Math.max(0, Math.min(sh.a, D));
    const b = Math.min(sh.b, D);
    if (b - a < 0.1) continue;
    const srcIn = secondsToFrames(a, aRate);
    const srcOut = Math.max(srcIn + 1, secondsToFrames(b, aRate));
    const duration = sourceDuration(srcIn, srcOut, aRate, pRate);
    const emph = dna.punchIns ? aiEmphasis.find((e) => a < e.end - 0.1 && b > e.start + 0.1) : null;
    let punch = false;
    if (dna.punchIns && !sh.isHook) {
      if (emph || sh.key) punch = true;
      else if (aiEmphasis.length) punch = false;
      else punch = !prevZoomed && shots.length > 1;
    }
    const why = [...sh.why];
    const keyZoom = Number(Math.min(1.45, dna.punchInZoom + 0.12).toFixed(2));
    if (punch && sh.key) why.push(`Hard punch-in of ${Math.round((keyZoom - 1) * 100)}% on “${sh.key}”, the key word, as it is said.`);
    else if (punch && emph) why.push(`Punch-in of ${Z}% for emphasis. Claude: ${emph.why}`);
    else if (punch) why.push(`Punch-in of ${Z}% so the cut from the shot before doesn't jump.`);
    if (!why.length) why.push('Kept as recorded.');
    push({
      order: order++,
      action: sh.isHook ? 'cut' : 'main_clip',
      track: 'main',
      title: sh.isHook ? 'Hook' : `Shot ${order}`,
      instruction: sh.isHook ? 'Open on this moment, then continue from the start of the recording.' : punch ? 'Punch in on this shot.' : '',
      rationale: why.join(' '),
      evidence: [{ label: 'Source in', sec: a }, { label: 'Source out', sec: b }],
      assetId: source.id,
      srcIn,
      srcOut,
      start: cursor,
      duration,
      zoom: punch ? (sh.key ? keyZoom : dna.punchInZoom) : 1,
      ...(punch && sh.key ? { keyPunch: true } : {}),
      // A line Claude marked as key: its caption is shown big.
      ...(aiEmphasis.some((e) => a < e.end - 0.1 && b > e.start + 0.1) ? { emph: true } : {}),
    });
    placed.push({ a, b, start: cursor, isHook: sh.isHook, words: sh.words || null, duration });
    prevZoomed = punch;
    cursor += duration;
  }
  const totalFrames = cursor;
  const totalSec = framesToSeconds(totalFrames, pRate);

  // 5. B-roll cutaways. With a transcript and indexed footage, cutaways go where the
  // speech describes something a clip shows (CLIP similarity); otherwise on a cadence.
  const toTimeline = (sec) => {
    const p = placed.find((x) => !x.isHook && sec >= x.a && sec < x.b);
    return p ? p.start + secondsToFrames(sec - p.a, pRate) : null;
  };
  // Cutaways stay off the hook (the face sells the opening) and off the call to action.
  const hookEndF = placed.filter((p) => p.isHook).reduce((x, p) => p.start + secondsToFrames(p.b - p.a, pRate), 0);
  const ctaSpoken = edit ? placed.find((p) => p.words?.some((w) => edit.kept.some((k) => k.kind === 'cta' && w.s >= k.start - 0.05 && w.e <= k.end + 0.05))) : null;
  const ctaCardSec = dna.ctaText || (action && !ctaSpoken) ? 2 : 0;
  const quietFromF = Math.min(totalFrames - secondsToFrames(ctaCardSec, pRate), ctaSpoken ? ctaSpoken.start : Infinity);
  const freeAt = (f, len) => f >= Math.max(hookEndF, secondsToFrames(hookSec + 0.5, pRate)) && f + len <= quietFromF;
  // Sentence starts on the timeline, so a cutaway begins with a thought rather than inside one.
  const lineStarts = [];
  if (edit) for (const p of placed) if (!p.isHook) for (const k of edit.kept) if (k.start >= p.a - 0.3 && k.start < p.b) lineStarts.push(p.start + secondsToFrames(Math.max(0, k.start - p.a), pRate));
  const plan = dna.brollEverySec > 0 ? (input.brollPlan || []) : [];
  const brollAssets = new Map((input.broll || []).map((a) => [a.id, a]));
  let planned = 0;
  let lastEnd = -Infinity;
  for (const item of plan) {
    const a = brollAssets.get(item.assetId);
    const f = toTimeline(item.start + 0.15);
    if (!a || f === null || !freeAt(f, secondsToFrames(1, pRate))) continue;
    const lenSec = Math.min(dna.brollLengthSec, Math.max(1.2, item.end - item.start + 0.3), a.durationSec);
    const duration = Math.min(secondsToFrames(lenSec, pRate), quietFromF - f - 1);
    if (duration < secondsToFrames(1, pRate) || f < lastEnd + secondsToFrames(1.5, pRate)) continue;
    const from = Math.max(0, Math.min(a.durationSec - lenSec, item.sec - lenSec / 2));
    const srcIn = secondsToFrames(from, a.rate);
    const srcOut = Math.max(srcIn + 1, secondsToFrames(from + lenSec, a.rate));
    push({
      order: order++,
      action: 'broll',
      track: 'broll',
      title: `B-roll: ${a.title}`,
      instruction: 'Cover the speaker with footage that shows what they are describing.',
      rationale: item.varied && brollAssets.has(item.varied)
        ? `While you say “${item.text}”, show “${a.title}” (similarity ${(item.score * 100).toFixed(0)}, best frame at ${formatSeconds(item.sec)}). “${brollAssets.get(item.varied).title}” fits a little better but is the cutaway just before, and the same clip twice in a row looks like a mistake.`
        : `While you say “${item.text}”, show “${a.title}”. It is the closest visual match for that sentence among your indexed B-roll (similarity ${(item.score * 100).toFixed(0)}, best frame at ${formatSeconds(item.sec)}).`,
      evidence: [{ label: 'Said at', sec: item.start }, { label: 'Clip frame', sec: item.sec }],
      // What is said under it, and the other clips that fit it (best first), to choose another.
      said: item.text,
      alts: (item.alts || [{ assetId: a.id, score: item.score, sec: item.sec }]).filter((x) => brollAssets.has(x.assetId)),
      ...(item.varied && brollAssets.has(item.varied) ? { varied: item.varied } : {}),
      assetId: a.id,
      srcIn,
      srcOut,
      start: f,
      duration: Math.min(duration, sourceDuration(srcIn, srcOut, a.rate, pRate)),
    });
    lastEnd = f + duration;
    planned++;
  }
  let brollSkipped = null;
  if (dna.brollEverySec > 0 && !planned) {
    // Without a visual match, only clips whose title or tags share words with the brief or
    // the call to action are used, each at most twice. Unrelated footage is worse than none.
    const library = input.broll || [];
    const ranked = rankFootage(library, [brief, action].join(' ')).filter((r) => r.score > 0);
    const lenSec = dna.brollLengthSec;
    const lenF = secondsToFrames(lenSec, pRate);
    const slots = [];
    for (let t = Math.max(dna.brollEverySec, hookSec + 0.5); t + lenSec <= totalSec - 0.5; t += dna.brollEverySec) {
      let f = secondsToFrames(t, pRate);
      const near = lineStarts.filter((x) => Math.abs(x - f) <= secondsToFrames(2, pRate)).sort((x, y) => Math.abs(x - f) - Math.abs(y - f))[0];
      if (near !== undefined) f = near;
      if (!freeAt(f, lenF) || slots.some((x) => Math.abs(x - f) < lenF + secondsToFrames(1.5, pRate))) continue;
      slots.push(f);
    }
    const uses = Math.min(slots.length, ranked.length * 2);
    if (library.length && !ranked.length && slots.length) {
      brollSkipped = `None of your ${library.length} B-roll clip${library.length === 1 ? '' : 's'} matches this video (no shared words with the brief, and no visual match from indexed footage), so no cutaways were added. Index your footage in the Footage Library, or tag clips, to get them.`;
    }
    const pickSlots = library.length ? slots.slice(0, uses) : slots;
    pickSlots.forEach((start, k) => {
      const pick = ranked.length ? ranked[k % ranked.length] : null;
      let assetId = null;
      let srcIn = null;
      let srcOut = null;
      let rationale = `Cutaway every ${dna.brollEverySec}s, from your Editing DNA${lineStarts.includes(start) ? ', starting with a new sentence' : ''}.`;
      if (pick) {
        const a = pick.asset;
        const ar = a.rate;
        const avail = Math.max(0, a.durationSec - lenSec);
        const use = Math.floor(k / ranked.length);
        const offset = avail > 0 ? avail * ((use * 0.5 + 0.1) % 1) : 0;
        const realLen = Math.min(lenSec, a.durationSec);
        srcIn = secondsToFrames(offset, ar);
        srcOut = Math.max(srcIn + 1, secondsToFrames(offset + realLen, ar));
        assetId = a.id;
        rationale += ` “${a.title}” shares ${pick.score} keyword${pick.score === 1 ? '' : 's'} with your brief.`;
      } else {
        rationale += ' Your library has no B-roll yet, so pick footage before rendering.';
      }
      const saying = edit ? placed.find((p) => !p.isHook && start >= p.start && start < p.start + secondsToFrames(p.b - p.a, pRate)) : null;
      if (saying?.words?.length) rationale += ` It covers “${saying.words.slice(0, 10).map((w) => w.w).join(' ')}${saying.words.length > 10 ? '…' : ''}”.`;
      push({
        order: order++,
        action: 'broll',
        track: 'broll',
        title: pick ? `B-roll: ${pick.asset.title}` : 'B-roll placeholder',
        instruction: 'Cover the speaker with footage that shows what they are describing.',
        rationale,
        evidence: [{ label: 'Timeline', sec: framesToSeconds(start, pRate) }],
        assetId,
        srcIn,
        srcOut,
        start,
        duration: Math.min(pick ? Math.min(lenF, sourceDuration(srcIn, srcOut, pick.asset.rate, pRate)) : lenF, quietFromF - start),
      });
    });
  }

  // 6. Captions and graphics
  // Title card: Claude's, else the brief's first line, else the hook line said short.
  // Whole words only, never cut off with "…": a phrase that ends well, at most six words.
  const short = (t) => {
    const w = String(t || '').replace(/[.!]+$/, '').split(/\s+/).filter(Boolean);
    if (w.length <= 6) return w.join(' ');
    return headlinePhrase(w.join(' '), 6) || w.slice(0, 6).join(' ').replace(/[,;:]+$/, '');
  };
  const briefLine = String(brief || '').split('\n').map((x) => x.trim()).find(Boolean);
  const opening = hook?.text?.split(/(?<=[.!?])\s/)[0] || edit?.kept[0]?.text;
  const hookLine = input.aiTitle || briefLine || (opening && goal && !goal.noHook ? short(opening) : null);
  if (dna.titleCard && hookLine) {
    push({
      order: order++,
      action: 'caption',
      track: 'captions',
      title: 'Title card',
      role: 'title',
      instruction: 'On-screen hook text over the opening.',
      rationale: input.aiTitle ? 'Title written by Claude for this hook. Your Editing DNA has title cards on.' : briefLine ? 'First line of your brief, shown for the hook. Your Editing DNA has title cards on.' : 'The opening line, shortened, so people watching without sound get the hook too. Your Editing DNA has title cards on.',
      start: 0,
      duration: Math.min(totalFrames, secondsToFrames(hookSec, pRate)),
      text: hookLine.slice(0, 80),
    });
  }
  // Chapter cards: when you count your points off ("first…", "second…", "pangalawa…"), each
  // point gets an "IN THIS VIDEO · 01 / 03" card with the point in two lines, like the reference.
  const chapterSpans = [];
  if (edit && dna.chapters !== false) {
    for (const c of findChapters(placed, pRate, { after: dna.titleCard && hookLine ? hookSec : 0.5, totalSec, about: edit.focus?.about || [] })) {
      push({
        order: order++,
        action: 'graphic',
        track: 'captions',
        title: `Chapter ${c.n}`,
        role: 'chapter',
        instruction: 'Chapter card: the point on top, you below.',
        rationale: `You start point ${c.n} of ${c.of} here (“${c.said}”), so it gets a chapter card with “${c.text}” on it.`,
        start: secondsToFrames(c.at, pRate),
        duration: secondsToFrames(c.dur, pRate),
        text: c.text,
        chip: c.chip,
      });
      chapterSpans.push({ at: c.at, dur: c.dur });
    }
  }
  // Motion graphics, like the reference creators: big words on the strongest phrases and glass
  // icon tiles on words with a picture, spaced out and clear of the chapter cards.
  if (edit && words && (dna.icons !== false || dna.bigWords !== false)) {
    const titleSec = dna.titleCard && hookLine ? hookSec : 0;
    const mg = findMotionGraphics(placed, pRate, { totalSec, after: titleSec + 0.3, avoid: chapterSpans, icons: dna.icons !== false, bigWords: dna.bigWords !== false });
    for (const b of mg.bigs) {
      push({
        order: order++,
        action: 'graphic',
        track: 'captions',
        title: 'Big words',
        role: 'big',
        instruction: 'Big words over the chest: the lead-in in white, the strong word in your colour.',
        rationale: `“${b.said}” lands on a strong word, so it gets big words that rise in as you say them.`,
        start: secondsToFrames(b.at, pRate),
        duration: secondsToFrames(b.dur, pRate),
        text: b.text,
        words: b.words,
      });
    }
    for (const ic of mg.icons) {
      push({
        order: order++,
        action: 'graphic',
        track: 'captions',
        title: `Icon: ${iconById(ic.icon)?.name || ic.icon}`,
        role: 'icon',
        icon: ic.icon,
        instruction: 'A glass icon tile that pops in as the word is said.',
        rationale: `You say “${ic.said}”, so a ${iconById(ic.icon)?.name.toLowerCase() || 'icon'} pops in with it.`,
        start: secondsToFrames(ic.at, pRate),
        duration: secondsToFrames(ic.dur, pRate),
        text: ic.label,
      });
    }
  }
  // A call to action from the goal gets an end card only when it isn't said: when it is,
  // its captions already show it (a card would hide them).
  const ctaText = dna.ctaText || (ctaSpoken ? '' : action);
  if (ctaText && totalSec > 4) {
    // The last 2 seconds, so the words before it keep their captions.
    const at = Math.max(0, totalFrames - secondsToFrames(2, pRate));
    push({
      order: order++,
      action: 'graphic',
      track: 'captions',
      title: 'Call to action',
      role: 'cta',
      instruction: 'End card text.',
      rationale: `${dna.ctaText ? 'Call-to-action text from your Editing DNA' : 'What you want viewers to do, from the goal of this video (you don\'t say it in the recording)'}, over the last 2 seconds.`,
      start: at,
      duration: totalFrames - at,
      text: ctaText.slice(0, 80),
    });
  }
  if (edit) {
    const kept = edit.kept.length;
    const all = edit.lines.length;
    const lines = [];
    if (goal) lines.push(`Goal: ${goal.label}. ${goal.hint}`);
    if (edit.hook) lines.push(`Opening: “${edit.hook.text}”. ${edit.hook.ai ? `Claude: ${edit.hook.why}` : edit.hook.why}`);
    else lines.push(`Opening: as recorded, on “${edit.kept[0]?.text || ''}”${goal?.noHook ? '' : '. No other line made a clearly stronger start'}.`);
    for (const d of edit.dropped) lines.push(`Left out “${d.text}” (${formatSeconds(d.start)}): ${d.why}`);
    if (edit.cutWords.length) {
      const n = (kinds) => edit.cutWords.filter((c) => kinds.includes(c.kind || 'hesitation')).length;
      const parts = [
        [n(['hesitation']), 'hesitation', 'hesitations'],
        [n(['stutter', 'repeat']), 'stutter or repeated phrase', 'stutters and repeated phrases'],
        [n(['false-start']), 'false start', 'false starts'],
        [n(['filler']), 'filler phrase', 'filler phrases'],
      ].filter(([k]) => k).map(([k, one, many]) => `${k} ${k === 1 ? one : many}`);
      lines.push(`Inside kept lines, cut: ${parts.join(', ')} (${edit.cutWords.slice(0, 6).map((c) => `“${c.text}”`).join(', ')}${edit.cutWords.length > 6 ? '…' : ''}).`);
    }
    if (edit.endsOn) lines.push(`Ends on ${edit.endsOn.kind === 'cta' ? 'your call to action' : 'a finished sentence'}: “${edit.endsOn.text}”.`);
    push({
      order: order++,
      action: 'note',
      track: null,
      title: `Edit: ${kept} of ${all} line${all === 1 ? '' : 's'} kept, ${totalSec.toFixed(0)} s${dna.targetLengthSec ? ` (target ${dna.targetLengthSec} s)` : ''}`,
      instruction: lines.join('\n'),
      rationale: `Cut in whole sentences, never in the middle of one, toward ${goal ? `the goal (${goal.label.toLowerCase()})` : 'your brief'}. Each cut sits in the pause between words, with a little air kept so no word is clipped. To bring a line back, add a shot for it on the timeline.`,
      evidence: edit.dropped.map((d) => ({ label: d.reason, sec: d.start })),
      start: 0,
      duration: 0,
    });
  }
  if (brollSkipped) {
    push({ order: order++, action: 'note', track: null, title: 'No cutaways added', instruction: brollSkipped, rationale: 'B-roll that has nothing to do with what you say distracts more than it helps.', start: 0, duration: 0 });
  }
  if (retakes.length) {
    const n = retakes.filter((r) => r.kind === 'retake').length;
    const f = retakes.length - n;
    push({
      order: order++,
      action: 'note',
      track: null,
      title: [n ? `Removed ${n} retake${n === 1 ? '' : 's'}` : '', f ? `${f} filler line${f === 1 ? '' : 's'}` : ''].filter(Boolean).join(' and '),
      instruction: retakes.map((c) => `“${c.text}” (${formatSeconds(c.start)}): ${c.why}`).join('\n'),
      rationale: 'Found in the transcript: lines you restarted or said twice keep only the last take. To keep one, add a shot for it on the timeline, or turn off Remove retakes in Editing DNA.',
      evidence: retakes.map((c) => ({ label: c.kind === 'retake' ? 'Retake' : 'Filler', sec: c.start })),
      start: 0,
      duration: 0,
    });
  }
  const visual = (input.aiVisualNotes || []);
  if (visual.length) {
    push({
      order: order++,
      action: 'note',
      track: null,
      title: `Claude looked at the footage: ${visual.length} note${visual.length === 1 ? '' : 's'}`,
      instruction: visual.map((n) => `${formatSeconds(n.sec)}: ${n.note}`).join('\n'),
      rationale: 'From frames sampled across your recording. Check these moments before rendering.',
      evidence: visual.map((n) => ({ label: 'Frame', sec: n.sec })),
      start: 0,
      duration: 0,
    });
  }
  if (aiCuts.length) {
    push({
      order: order++,
      action: 'note',
      track: null,
      title: `Claude cut ${aiCuts.length} sentence${aiCuts.length === 1 ? '' : 's'}`,
      instruction: aiCuts.map((c) => `“${c.text}” (${formatSeconds(c.start)}${c.reason ? `, ${c.reason}` : ''}): ${c.why}`).join('\n'),
      rationale: 'These lines are left out of the shots above. To keep one, add a shot for it on the timeline.',
      evidence: aiCuts.map((c) => ({ label: 'Cut', sec: c.start })),
      start: 0,
      duration: 0,
    });
  }
  if (words) {
    push({
      order: order++,
      action: 'captions',
      track: null,
      title: 'Captions from transcript',
      instruction: 'Word-timed captions, up to 4 words at a time, added when this blueprint goes to the timeline. They skip the title card and call to action.',
      rationale: `The recording is transcribed (${words.length} words), so captions follow the speech exactly. Edit any caption afterwards on the timeline.`,
      start: 0,
      duration: 0,
    });
  } else {
    push({
      order: order++,
      action: 'note',
      track: null,
      title: 'Transcribe for captions',
      instruction: 'Transcribe the recording in the Footage Library, then make a new blueprint to get word-timed captions, cuts between words and a sentence-length hook.',
      rationale: 'Shown so missing captions are a known gap rather than a surprise.',
      start: 0,
      duration: 0,
    });
  }

  // 7. Soundtrack: music in the mood of the video (made by the app, or your own track) and
  // sound effects on the moments that carry the edit, turned down while you talk. It is made
  // when the blueprint goes to the timeline, because it follows the final cut.
  if (dna.soundtrack !== false || dna.musicBed) {
    const said = edit ? edit.kept.map((k) => k.text).join(' ') : '';
    const theme = themeFor({ goal: goal?.id || null, text: said, brief });
    const library = (input.music || []).filter((m) => !m.generated);
    // Your own music when Editing DNA asks for a music bed and the library has some: the
    // track whose title or tags fit the mood best, else the newest.
    const own = dna.musicBed && library.length
      ? [...library].sort((x, y) => fits(y, theme.mood) - fits(x, theme.mood))[0]
      : null;
    const sfxOn = dna.sfx !== false;
    const musicOn = dna.soundtrack !== false || !!own;
    push({
      order: order++,
      action: 'soundtrack',
      track: null,
      title: own ? `Soundtrack: “${own.title}”${sfxOn ? ' + sound effects' : ''}` : `Soundtrack: ${theme.mood[0].toUpperCase()}${theme.mood.slice(1)} music${sfxOn ? ' + sound effects' : ''}`,
      instruction: `${own ? `Your track “${own.title}”` : theme.why} It plays under the whole video and drops while you talk, so every word stays clear.${sfxOn ? ' Sound effects: a pop when the title appears, a whoosh out of the opening line, a swish on each cutaway, a chime on the call to action.' : ''}`,
      rationale: `Made when this goes to the timeline, to fit the final cut exactly. ${musicOn ? `Music level follows your voice (Editing DNA music volume ${Math.round((dna.musicVolume ?? 0.25) * 100)}%).` : ''} Change the music or turn it off under Look & sound, next to the preview.`.trim(),
      music: own ? `asset:${own.id}` : musicOn ? 'auto' : 'none',
      sfx: sfxOn,
      mood: own ? null : theme.mood,
      start: 0,
      duration: 0,
    });
  }

  const summary = {
    shotSec: shot.sec,
    shotWhy: shot.why,
    totalSec,
    silenceNote,
    hook: hook ? { start: hook.start, end: hook.end, text: hook.text || null, ai: !!hook.ai, why: hook.why || null } : null,
    goal: goal ? goal.id : null,
    kept: edit ? edit.kept.length : null,
    dropped: edit ? edit.dropped.map((d) => ({ text: d.text, reason: d.reason, start: d.start })) : null,
    focus: edit?.focus || null,
    wordCuts: edit?.wordCuts || null,
    targetSec: dna.targetLengthSec || null,
    aiCuts: aiCuts.length,
    retakes: retakes.length,
    aiTrims: aiTrims.length,
    aiEmphasis: aiEmphasis.length,
    transcribed: !!words,
    range,
  };
  return { suggestions: out, summary };
}

// Build a timeline from approved/modified suggestions. Rejected main shots leave gaps,
// which are closed while keeping overlays attached to the shot they covered.
export function suggestionsToTimeline(projectId, suggestions, existing = null, { replace = true, captions = null } = {}) {
  let tl = existing && !replace ? JSON.parse(JSON.stringify(existing)) : newTimeline(projectId);
  const take = suggestions
    .filter((s) => (s.status === 'approved' || s.status === 'modified') && s.track && s.duration > 0)
    .sort((a, b) => a.order - b.order);
  for (const s of take) {
    const t = getTrack(tl, s.track);
    if (!t) continue;
    t.clips.push({
      id: `c_${s.id}`,
      title: s.title,
      assetId: s.assetId || null,
      srcIn: s.srcIn ?? null,
      srcOut: s.srcOut ?? null,
      start: s.start,
      duration: s.duration,
      zoom: s.zoom || 1,
      text: s.text || '',
      volume: s.volume ?? 1,
      instruction: s.instruction || '',
      suggestionId: s.id,
      ...(s.role ? { role: s.role } : {}),
      ...(s.emph ? { emph: true } : {}),
      ...(s.chip ? { chip: s.chip } : {}),
      ...(s.keyPunch ? { keyPunch: true } : {}),
      ...(s.icon ? { icon: s.icon } : {}),
      ...(s.role === 'big' && s.words?.length ? { words: s.words } : {}),
    });
  }
  for (const t of tl.tracks) sortTrack(t);
  tl = rippleMain(tl);
  // captions = { projectRate, assets, transcripts } when an approved "Captions from transcript" exists.
  if (captions && suggestions.some((s) => s.action === 'captions' && (s.status === 'approved' || s.status === 'modified'))) {
    tl = applyAutoCaptions(tl, captions.projectRate, captions.assets, captions.transcripts, { brief: captions.brief || '', action: captions.action || '' }).timeline;
  }
  tl.updatedAt = new Date().toISOString();
  return tl;
}
